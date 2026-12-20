/**
 * Board f9b437f4 — Auto SOCSO category for a non-citizen follows PERKESO's entry-age rule (pure half).
 *
 * The rule (localization/my/socso-category.ts): Malaysians and PRs unchanged (First Category, Second from 60); a
 * foreign worker is in the First Category when they first entered PERKESO before 55 and are under 60 today, else the
 * Second Category. The entry date is the recorded "Date first registered with PERKESO", else the employment's Group
 * Join Date (estimated); no date of birth keeps the Second Category. Money still comes only from PERKESO's band tables.
 *
 * Every expected ringgit figure below is READ BY HAND from the PERKESO tables in localization/my/statutory-tables.ts
 * (MY_SOCSO_CATEGORY1 / MY_SOCSO_CATEGORY2 / MY_SOCSO_SKBBK_PHASE1 / MY_EIS_BANDS) and written as a literal, so the test
 * does not reuse the lookup it checks. The kernel/database half is test/socso-non-citizen-entry-age-f9b437f4-db.test.ts.
 *
 * Revision 3 (15 December 2026): who is "foreign" for SOCSO and EIS is decided from the Nationality, not EPF
 * citizenship (test/socso-eis-residency-f9b437f4-r3.test.ts); the leaf now takes that residency.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { autoSocsoCategoryMY, SOCSO_FIRST_CATEGORY_AGE_LIMIT, SOCSO_NON_CITIZEN_ENTRY_AGE_LIMIT } from '../localization/my/socso-category';
import { fullYearsBetween } from '../lib/hr-date';
import { statutory, socso } from '../localization/my/payroll';
import { DEFAULT_MY_STATUTORY, MY_SOCSO_CATEGORY1, MY_SOCSO_CATEGORY2 } from '../localization/my/statutory-tables';
import { readStatutoryTrace, STATUTORY_TRACE_AMOUNT_KEYS } from '../core/statutory-trace-explain';
import { buildStatutoryTraceLines } from '../core/statutory-trace';
import { explainStatutory } from '../core/statutory-explain';
import { readPerkesoRegistrationDateMY, InvalidPerkesoRegistrationDateError } from '../localization/my/statutory';
import { myPack } from '../localization/my';

const ROOT = path.resolve(__dirname, '..');
const code = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('fullYearsBetween — the age on a day (lib/hr-date.ts)', () => {
  it('counts whole years, a birthday counting on the day itself', () => {
    expect(fullYearsBetween('1990-03-15', '2020-03-14')).toBe(29);
    expect(fullYearsBetween('1990-03-15', '2020-03-15')).toBe(30);
    expect(fullYearsBetween('1990-03-15', '2020-12-31')).toBe(30);
    expect(fullYearsBetween('2000-01-01', '2000-01-01')).toBe(0);
  });
  it('a 29 February birthday counts from 1 March in a common year, as the kernel ages people', () => {
    expect(fullYearsBetween('1972-02-29', '2027-02-28')).toBe(54);
    expect(fullYearsBetween('1972-02-29', '2027-03-01')).toBe(55);
    expect(fullYearsBetween('1972-02-29', '2028-02-29')).toBe(56);
  });
  it('never guesses: an unreal day or a later start is null', () => {
    expect(fullYearsBetween('1990-02-30', '2020-01-01')).toBeNull();
    expect(fullYearsBetween('1990-01-01', '2020-13-01')).toBeNull();
    expect(fullYearsBetween('2020-01-02', '2020-01-01')).toBeNull();
    expect(fullYearsBetween('', '2020-01-01')).toBeNull();
  });
});

describe('autoSocsoCategoryMY — Malaysians and PRs are byte-identical to the rule they had', () => {
  it('reproduces (age >= 60 ? 2 : 1) for every Malaysian and PR, with no basis recorded', () => {
    expect(SOCSO_FIRST_CATEGORY_AGE_LIMIT).toBe(60);
    for (const residency of ['malaysian', 'permanent_resident'] as const) {
      for (const age of [null, 18, 30, 54, 55, 59, 60, 61, 75]) {
        for (const recordedEntryDate of [null, '2010-01-01']) {
          const before = (age != null && age >= 60) ? 2 : 1;
          const r = autoSocsoCategoryMY({ residency, age, dateOfBirth: '1980-01-01', recordedEntryDate, groupJoinDate: '2020-01-01' });
          expect(r, `${residency} ${age}`).toEqual({ category: before, basis: null });
        }
      }
    }
  });
});

describe('autoSocsoCategoryMY — a foreign worker by the age on the PERKESO entry date', () => {
  const nc = (over: Partial<Parameters<typeof autoSocsoCategoryMY>[0]>) =>
    autoSocsoCategoryMY({ residency: 'foreign', age: 36, dateOfBirth: '1990-03-15', recordedEntryDate: null, groupJoinDate: null, ...over });

  it('entered at 30 (recorded): First Category', () => {
    expect(nc({ recordedEntryDate: '2020-06-01' })).toEqual({ category: 1,
      basis: { rule: 'non_citizen_entry_age', entrySource: 'recorded', entryDate: '2020-06-01', entryAge: 30 } });
  });

  it('entered at exactly 55: Second Category; the day before the 55th birthday: First', () => {
    expect(SOCSO_NON_CITIZEN_ENTRY_AGE_LIMIT).toBe(55);
    expect(nc({ dateOfBirth: '1970-06-01', age: 56, recordedEntryDate: '2025-06-01' })).toEqual({ category: 2,
      basis: { rule: 'non_citizen_entry_age', entrySource: 'recorded', entryDate: '2025-06-01', entryAge: 55 } });
    expect(nc({ dateOfBirth: '1970-06-01', age: 56, recordedEntryDate: '2025-05-31' }).category).toBe(1);
  });

  it('aged 60 or more (entered at 40): Second Category, whatever the entry age', () => {
    expect(nc({ dateOfBirth: '1966-01-01', age: 60, recordedEntryDate: '2006-01-01' })).toEqual({ category: 2,
      basis: { rule: 'non_citizen_entry_age', entrySource: 'recorded', entryDate: '2006-01-01', entryAge: 40 } });
    expect(nc({ dateOfBirth: '1966-01-01', age: 59, recordedEntryDate: '2006-01-01' }).category).toBe(1);
  });

  it('a blank entry date is estimated from the Group Join Date, and the basis says so', () => {
    expect(nc({ groupJoinDate: '2026-01-01' })).toEqual({ category: 1,
      basis: { rule: 'non_citizen_entry_age', entrySource: 'estimated_from_hire', entryDate: '2026-01-01', entryAge: 35 } });
    // A recorded date always wins over the estimate.
    expect(nc({ recordedEntryDate: '2046-01-01', dateOfBirth: '1990-03-15', groupJoinDate: '2026-01-01' }).basis?.entrySource).toBe('recorded');
    expect(nc({ dateOfBirth: '1960-01-01', age: 59, groupJoinDate: '2019-01-01' })).toEqual({ category: 2,
      basis: { rule: 'non_citizen_entry_age', entrySource: 'estimated_from_hire', entryDate: '2019-01-01', entryAge: 59 } });
  });

  it('no date of birth: Second Category (what Auto did before), the entry age unknown', () => {
    expect(nc({ dateOfBirth: null, age: null, recordedEntryDate: '2020-06-01' })).toEqual({ category: 2,
      basis: { rule: 'non_citizen_entry_age', entrySource: 'recorded', entryDate: '2020-06-01', entryAge: null } });
    expect(nc({ dateOfBirth: null, age: null, groupJoinDate: '2026-01-01' }).category).toBe(2);
  });

  it('no date at all, or an entry date before birth: Second Category, never guessed', () => {
    expect(nc({})).toEqual({ category: 2, basis: { rule: 'non_citizen_entry_age', entrySource: 'unknown', entryDate: null, entryAge: null } });
    expect(nc({ recordedEntryDate: '1980-01-01' })).toEqual({ category: 2,
      basis: { rule: 'non_citizen_entry_age', entrySource: 'recorded', entryDate: '1980-01-01', entryAge: null } });
  });
});

describe('the money comes only from the PERKESO tables, band by band (non-citizen, EIS off, SKBBK on)', () => {
  // [wage, First Category employer/employee, Second Category employer, SKBBK employee], read from the tables.
  const BANDS: [number, number, number, number, number][] = [
    [1000, 16.65, 4.75, 11.9, 7.15],      // row "up to 1,000"
    [1550, 27.15, 7.75, 19.4, 11.65],     // row "1,500.01–1,600"
    [2500.5, 44.65, 12.75, 31.9, 19.15],  // row "2,500.01–2,600"
    [4100, 70.85, 20.25, 50.6, 30.35],    // row "4,000.01–4,100"
    [6000, 104.15, 29.75, 74.4, 44.65],   // last row, the RM6,000 ceiling
    [8500, 104.15, 29.75, 74.4, 44.65],   // above RM6,000: the top row (PERKESO row 65)
  ];
  const run = (wage: number, category: 1 | 2) => statutory(wage, undefined, 0, 0, { month: 10 }, {
    socsoCategory: category, eisEligible: false, subjectToSocso: true, subjectToSkbbk: true, epfAge: 36, epfCitizenship: 'non_citizen',
    epfWageMonth: '2026-10', trace: { eisNotApplicable: 'non_citizen' },
  }, DEFAULT_MY_STATUTORY);

  it.each(BANDS)('wage %s: First Category charges employer and employee Invalidity; Second only the employer; SKBBK and EIS unchanged', (wage, e1, ee1, e2, skbbk) => {
    const first = run(wage, 1), second = run(wage, 2);
    expect([first.socsoEmployer, first.socsoEmployee, first.socsoSkbbk]).toEqual([e1, ee1, skbbk]);
    expect([second.socsoEmployer, second.socsoEmployee, second.socsoSkbbk]).toEqual([e2, 0, skbbk]);
    for (const r of [first, second]) expect([r.eisEmployer, r.eisEmployee]).toEqual([0, 0]);
    // SKBBK stays employee-only: the trace records no employer share in either category.
    for (const r of [first, second]) expect(r.statutoryTrace!.skbbk).toMatchObject({ employee: skbbk, employer: 0 });
  });

  it('the hand-read figures are the tables’ own rows (a guard on the literals above, not the lookup)', () => {
    expect(MY_SOCSO_CATEGORY1.find((b) => b.upTo === 4100)).toEqual({ upTo: 4100, employer: 70.85, employee: 20.25 });
    expect(MY_SOCSO_CATEGORY2.find((b) => b.upTo === 4100)).toEqual({ upTo: 4100, employer: 50.6, employee: 0 });
    expect(MY_SOCSO_CATEGORY1.at(-1)).toEqual({ upTo: 6000, employer: 104.15, employee: 29.75 });
  });

  it('SKBBK Phase 1 is the same in both categories with and without the SKBBK column (before 1 June 2026)', () => {
    // A pre-Lindung-24-Jam ruleset carries no SKBBK column: 0 in both categories; with the column, the band value.
    const noSkbbk = { ...DEFAULT_MY_STATUTORY.socso,
      category1: DEFAULT_MY_STATUTORY.socso.category1.map(({ skbbk: _s, ...b }) => b),
      category2: DEFAULT_MY_STATUTORY.socso.category2.map(({ skbbk: _s, ...b }) => b) } as typeof DEFAULT_MY_STATUTORY.socso;
    for (const category of [1, 2] as const) {
      expect(socso(4100, category, noSkbbk).skbbk).toBe(0);
      expect(socso(4100, category, DEFAULT_MY_STATUTORY.socso).skbbk).toBe(30.35);
    }
  });
});

describe('the basis is recorded in the statutory trace, and only for a non-citizen on Auto', () => {
  const basis = { rule: 'non_citizen_entry_age' as const, entrySource: 'estimated_from_hire' as const, entryDate: '2026-01-01', entryAge: 35 };
  type TraceRequest = NonNullable<NonNullable<Parameters<typeof statutory>[5]>['trace']>;
  const run = (trace: TraceRequest) => statutory(4100, undefined, 0, 0, { month: 10 }, {
    socsoCategory: 1, eisEligible: false, epfAge: 36, epfCitizenship: 'non_citizen', epfWageMonth: '2026-10', trace }, DEFAULT_MY_STATUTORY);

  it('stamps socso.categoryBasis beside the category; no arithmetic changes', () => {
    const withBasis = run({ eisNotApplicable: 'non_citizen', socsoCategoryBasis: basis });
    const without = run({ eisNotApplicable: 'non_citizen' });
    expect(withBasis.statutoryTrace!.socso.categoryBasis).toEqual(basis);
    expect(without.statutoryTrace!.socso).not.toHaveProperty('categoryBasis');
    const { statutoryTrace: _a, ...moneyWith } = withBasis;
    const { statutoryTrace: _b, ...moneyWithout } = without;
    expect(moneyWith).toEqual(moneyWithout);
    // The trace reader accepts it (and every trace written before, which has none).
    const { categoryBasis: _c, ...rest } = withBasis.statutoryTrace!.socso;
    expect(rest).toEqual(without.statutoryTrace!.socso);
  });

  it('the explanation accepts a stamped trace carrying the basis, and keeps it', () => {
    const stamp = (r: ReturnType<typeof run>) => {
      const t = r.statutoryTrace!;
      const items = buildStatutoryTraceLines({ basic: 4100, lines: [], bonus2012Codes: new Set(), ownOvertimeCharged: true, unpaid: 0,
        totals: { epfNormal: t.epf.normalWage, epfBonus: t.epf.bonusWage, socsoEis: t.socso.wage } });
      const thisRun = Object.fromEntries(STATUTORY_TRACE_AMOUNT_KEYS.map((k) => [k, r[k]]));
      return { ...r, bases: { epf: t.epf.normalWage, epfAdditional: t.epf.bonusWage, socsoEis: t.socso.wage, pcb: 4100, hrdf: 0 },
        statutoryTrace: { ...t, items, run: { kind: 'single', own: { epfAdditional: 0, socsoWageExtra: 0 }, thisRun } } };
    };
    const withBasis = explainStatutory(stamp(run({ eisNotApplicable: 'non_citizen', socsoCategoryBasis: basis })), 'regular');
    const without = explainStatutory(stamp(run({ eisNotApplicable: 'non_citizen' })), 'regular');
    expect(withBasis.traceStatus).toBe('recorded');
    expect(without.traceStatus).toBe('recorded');
    expect(withBasis.trace?.socso.categoryBasis).toEqual(basis);
    expect(without.trace?.socso.categoryBasis).toBeUndefined();
    // An unknown entry source is refused as an unreadable trace rather than shown; the same trace with a known one reads.
    const read = (b: unknown) => {
      const blob = stamp(run({ eisNotApplicable: 'non_citizen', socsoCategoryBasis: b as never }));
      return readStatutoryTrace(blob.statutoryTrace, Object.fromEntries(STATUTORY_TRACE_AMOUNT_KEYS.map((k) => [k, blob[k]])) as never).status;
    };
    expect(read(basis)).toBe('recorded');
    expect(read({ ...basis, entrySource: 'guessed' })).toBe('invalid');
  });
});

describe('the kernel and the multicycle replay read the rule through the pack', () => {
  it('the MY pack exposes the rule on its payroll seam', () => {
    expect(myPack.payroll.autoSocsoCategory).toBe(autoSocsoCategoryMY);
  });

  // The estimate is the run row's OWN Group Join Date. A minimum over the person's employments would be read under the
  // operator's company scope, so the same run could pay different SOCSO for a company-scoped operator and a group admin.
  it('core/payroll.ts asks the pack (no inline non-citizen rule) with the run row\'s own Group Join Date, no extra read', () => {
    const src = code('core/payroll.ts');
    const call = src.slice(src.indexOf('const autoSocso = pack.payroll.autoSocsoCategory('), src.indexOf('const autoSocsoCategory = autoSocso.category;'));
    expect(call.length).toBeGreaterThan(40);
    expect(call).toContain('residency: socsoEisResidency.residency, age, dateOfBirth: e.dateOfBirth,');
    expect(call).toContain('recordedEntryDate: e.perkesoFirstRegisteredOn, groupJoinDate: e.hiredOn });');
    expect(src).not.toMatch(/autoSocsoCategory = \(\(age != null && age >= 60\) \|\| /);
    expect(src).not.toContain('firstHireByPerson');
    expect(src).not.toMatch(/min\(\$\{employment\.hiredOn\}\)/);
  });

  it('localization/my/multicycle-worksheet.ts mirrors the kernel term for term', () => {
    const src = code('localization/my/multicycle-worksheet.ts');
    expect(src).toContain('autoSocsoCategoryMY({ residency, age: age ?? null, dateOfBirth: e.dateOfBirth,');
    expect(src).toContain('recordedEntryDate: e.perkesoFirstRegisteredOn, groupJoinDate: e.groupJoinDate }).category;');
    expect(src).toContain('groupJoinDate: employment.hiredOn,');
    expect(src).not.toMatch(/min\(\$\{employment\.hiredOn\}\)/);
    expect(src).not.toMatch(/autoSocsoCategory = \(\(age != null && age >= 60\) \|\| citizenship === 'non_citizen'/);
  });
});

describe('"Date first registered with PERKESO" on the statutory setter', () => {
  it('undefined is "not sent", blank clears, a real day is kept, a later-than-today day is refused', () => {
    expect(readPerkesoRegistrationDateMY(undefined, '2026-12-15')).toBeUndefined();
    expect(readPerkesoRegistrationDateMY(null, '2026-12-15')).toBeNull();
    expect(readPerkesoRegistrationDateMY('  ', '2026-12-15')).toBeNull();
    expect(readPerkesoRegistrationDateMY(' 2020-06-01 ', '2026-12-15')).toBe('2020-06-01');
    expect(readPerkesoRegistrationDateMY('2026-12-15', '2026-12-15')).toBe('2026-12-15');
    expect(() => readPerkesoRegistrationDateMY('2026-12-16', '2026-12-15')).toThrow(InvalidPerkesoRegistrationDateError);
    expect(() => readPerkesoRegistrationDateMY('2020-02-30', '2026-12-15')).toThrow(InvalidPerkesoRegistrationDateError);
    expect(() => readPerkesoRegistrationDateMY('01/06/2020', '2026-12-15')).toThrow(InvalidPerkesoRegistrationDateError);
  });

  it('a change to the EPF citizenship status, the entry date or the Permanent Resident tick marks processed runs (the recalc field list)', () => {
    const src = code('localization/my/statutory.ts');
    const list = src.slice(src.indexOf('export const STATUTORY_RECALC_FIELDS_MY'), src.indexOf('] as const;', src.indexOf('export const STATUTORY_RECALC_FIELDS_MY')));
    expect(list).toContain("'epfCitizenship'");
    expect(list).toContain("'perkesoFirstRegisteredOn'");
    expect(list).toContain("'socsoEisPermanentResident'");
  });
});
