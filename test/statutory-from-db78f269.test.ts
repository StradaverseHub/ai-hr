/**
 * Board db78f269 — THE CONTRIBUTION TABLES START AT RM0.01, AND A MONTH WITHOUT WAGES IS CHARGED NOTHING. NO DATABASE.
 *
 * Reported: with RM0.00 of SOCSO/EIS wages the first row was charged (employee 0.10, employer 0.40, SKBBK 0.20, EIS
 * 0.05 / 0.05), because the lookup took the first row whose upper limit is not below the wage.
 *
 * EXPECTED VALUES DO NOT COME FROM THE CODE UNDER TEST. `SOCSO_EIS` and `epfRow` below are written out from the
 * published tables: PERKESO Act 4 (First and Second Category, Lindung 24 Jam) and Act 800, 64 rows to RM6,000; KWSP
 * Third Schedule Part A and Part E, RM20 steps to RM5,000 and RM100 steps to RM20,000. From RM200 up each PERKESO row
 * is its rate on the middle of the row, the total to the nearest 10 sen; the six rows below that are transcribed.
 *
 * The payroll runs (several runs in a month, employer bears, reprocess) are in statutory-from-db78f269-db.test.ts and
 * the screens in statutory-from-db78f269.dom.test.tsx and statutory-from-db78f269-rendered.test.ts.
 */
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { epfTraceRows, runTraceRows, scheduleTraceRows } from '../app/payroll/statutory-detail/statutory-trace';
import { readStatutoryTrace } from '../core/statutory-trace-explain';
import { bandFrom } from '../localization/contribution-band';
import { eis, epf, epfContribution, socso, statutory } from '../localization/my/payroll';
import { DEFAULT_MY_STATUTORY, type ContribBand, type StatutoryRuleset } from '../localization/my/statutory-tables';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import { typedCatalogues } from './helpers/message-catalogues';

// ── The published tables, written out independently ─────────────────────────────────────────────────────────────────
type PerkesoRow = { from: number; upTo: number; cat1Employer: number; cat1Employee: number; cat2Employer: number; skbbk: number; eis: number };
/** Every amount in sen. */
const SOCSO_EIS: PerkesoRow[] = [
  { from: 1, upTo: 3000, cat1Employer: 40, cat1Employee: 10, cat2Employer: 30, skbbk: 20, eis: 5 },
  { from: 3001, upTo: 5000, cat1Employer: 70, cat1Employee: 20, cat2Employer: 50, skbbk: 30, eis: 10 },
  { from: 5001, upTo: 7000, cat1Employer: 110, cat1Employee: 30, cat2Employer: 80, skbbk: 50, eis: 15 },
  { from: 7001, upTo: 10000, cat1Employer: 150, cat1Employee: 40, cat2Employer: 110, skbbk: 65, eis: 20 },
  { from: 10001, upTo: 14000, cat1Employer: 210, cat1Employee: 60, cat2Employer: 150, skbbk: 90, eis: 25 },
  { from: 14001, upTo: 20000, cat1Employer: 295, cat1Employee: 85, cat2Employer: 210, skbbk: 125, eis: 35 },
];
for (let upTo = 300; upTo <= 6000; upTo += 100) {
  const middle = upTo - 50;
  const employee = middle / 2; // 0.5%
  const firstCategory = Math.round((middle * 225) / 1000) * 10; // 2.25%, to the nearest 10 sen
  const secondCategory = Math.round((middle * 125) / 1000) * 10; // 1.25%, to the nearest 10 sen
  SOCSO_EIS.push({
    from: (upTo - 100) * 100 + 1, upTo: upTo * 100, cat1Employer: firstCategory - employee, cat1Employee: employee,
    cat2Employer: secondCategory, skbbk: secondCategory - employee, eis: middle / 5,
  });
}
/** KWSP Third Schedule, wages in sen, amounts in RM: the rate on the row's upper limit, up to the next RM1; first row nil. */
function epfRow(sen: number): { from: number; upTo: number | null; employee: number; employer: number; partE: number } {
  const ceil = (amount: number, percent: number) => Math.ceil((amount * percent) / 10000);
  if (sen <= 1000) return { from: 1, upTo: 1000, employee: 0, employer: 0, partE: 0 };
  if (sen > 2_000_000) return { from: 2_000_001, upTo: null, employee: ceil(sen, 11), employer: ceil(sen, 12), partE: ceil(sen, 4) };
  const step = sen <= 500_000 ? 2000 : 10_000;
  const upTo = Math.ceil(sen / step) * step;
  return { from: sen <= 2000 ? 1001 : upTo - step + 1, upTo, employee: ceil(upTo, 11), employer: ceil(upTo, sen <= 500_000 ? 13 : 12), partE: ceil(upTo, 4) };
}
const rm = (sen: number) => sen / 100;

// ── Calls ───────────────────────────────────────────────────────────────────────────────────────────────────────────
type Opts = NonNullable<Parameters<typeof statutory>[5]>;
const CITIZEN: Opts = { epfAge: 35, epfCitizenship: 'citizen', epfWageMonth: '2026-10' };
const SENIOR: Opts = { ...CITIZEN, epfAge: 65, socsoCategory: 2 };
const month = (wage: number, opts: Opts = {}, rules?: StatutoryRuleset, additional = 0) =>
  statutory(wage, undefined, additional, 0, { month: 10 }, { ...CITIZEN, trace: {}, ...opts }, rules);
type Result = ReturnType<typeof month>;
const amounts = (r: Result) => ({
  epf: [r.epfEmployee, r.epfEmployer], socso: [r.socsoEmployee, r.socsoEmployer], skbbk: r.socsoSkbbk, eis: [r.eisEmployee, r.eisEmployer],
});
const NOTHING = { epf: [0, 0], socso: [0, 0], skbbk: 0, eis: [0, 0] };

describe('the published tables this file expects', () => {
  it('cover RM0.01 upwards without a gap, and have the 64 PERKESO rows', () => {
    expect(SOCSO_EIS).toHaveLength(64);
    expect([SOCSO_EIS[0].from, SOCSO_EIS[63].upTo]).toEqual([1, 600_000]);
    SOCSO_EIS.slice(1).forEach((row, i) => expect(row.from).toBe(SOCSO_EIS[i].upTo + 1));
    // Two rows a person can look up in the PERKESO publication.
    expect(SOCSO_EIS[13]).toMatchObject({ from: 90_001, upTo: 100_000, cat1Employer: 1665, cat1Employee: 475, cat2Employer: 1190, skbbk: 715, eis: 190 });
    expect(SOCSO_EIS[63]).toMatchObject({ cat1Employer: 10_415, cat1Employee: 2975, cat2Employer: 7440, skbbk: 4465, eis: 1190 });
  });
});

describe('from RM0.01 up, every amount is what it was before this change', () => {
  /** The lookup as it was: the first row whose upper limit is not below the wage, else the last row. */
  const before = <B extends ContribBand>(bands: B[], wage: number): B => bands.find((b) => wage <= b.upTo) ?? bands[bands.length - 1];

  it('SOCSO (both categories), SKBBK and EIS at every sen to RM6,100', () => {
    const { socso: table, eis: eisTable } = DEFAULT_MY_STATUTORY;
    const wrong: string[] = [];
    let i = 0;
    for (let sen = 1; sen <= 610_000; sen++) {
      if (sen > SOCSO_EIS[i].upTo && i < 63) i += 1;
      const row = SOCSO_EIS[i], wage = rm(sen);
      const one = socso(wage, 1), two = socso(wage, 2), e = eis(wage);
      const old1 = before(table.category1, wage), old2 = before(table.category2, wage), oldEis = before(eisTable.bands, wage);
      if (one.employer !== rm(row.cat1Employer) || one.employee !== rm(row.cat1Employee) || one.skbbk !== rm(row.skbbk)
        || two.employer !== rm(row.cat2Employer) || two.employee !== 0 || two.skbbk !== rm(row.skbbk)
        || e.employer !== rm(row.eis) || e.employee !== rm(row.eis)) wrong.push(`published table, RM${wage}`);
      if (one.employer !== old1.employer || one.employee !== old1.employee || one.skbbk !== old1.skbbk
        || two.employer !== old2.employer || two.employee !== old2.employee || two.skbbk !== old2.skbbk
        || e.employer !== oldEis.employer || e.employee !== oldEis.employee) wrong.push(`before the change, RM${wage}`);
    }
    expect(i, 'the sweep reached the last row').toBe(63);
    expect(wrong.slice(0, 5)).toEqual([]);
  }, 120_000);

  it('EPF Part A and Part E at every sen to RM20,100, past the end of the schedule', () => {
    const wrong: string[] = [];
    const senior = { age: 65, citizenship: 'citizen' as const };
    let row = epfRow(1);
    for (let sen = 1; sen <= 2_010_000; sen++) {
      if (row.upTo == null || sen > row.upTo) row = epfRow(sen);
      const wage = rm(sen), a = epf(wage), e = epfContribution(wage, 0, undefined, undefined, senior);
      if (a.employee !== row.employee || a.employer !== row.employer) wrong.push(`Part A RM${wage}: ${a.employee}/${a.employer}`);
      if (e.employee !== 0 || e.employer !== row.partE) wrong.push(`Part E RM${wage}: ${e.employee}/${e.employer}`);
    }
    expect(row.upTo, 'the sweep passed the end of the schedule').toBeNull();
    expect(wrong.slice(0, 5)).toEqual([]);
  }, 240_000);

  it('the whole payslip calculation at the first sen, the middle and the last sen of every row', () => {
    const edges = new Set<number>([600_001, 2_000_001, 2_500_000]);
    for (const row of SOCSO_EIS) [row.from, Math.floor((row.from + row.upTo) / 2), row.upTo].forEach((sen) => edges.add(sen));
    for (let sen = 1; sen <= 2_000_000;) {
      const row = epfRow(sen);
      [row.from, Math.floor((row.from + row.upTo!) / 2), row.upTo!].forEach((at) => edges.add(at));
      sen = row.upTo! + 1;
    }
    expect(edges.size).toBeGreaterThan(1200);
    for (const sen of edges) {
      const e = epfRow(sen), p = SOCSO_EIS.find((row) => sen <= row.upTo) ?? SOCSO_EIS[63];
      const r = month(rm(sen)), old = month(rm(sen), SENIOR);
      expect(amounts(r), `RM${rm(sen)}`).toEqual({
        epf: [e.employee, e.employer], socso: [rm(p.cat1Employee), rm(p.cat1Employer)], skbbk: rm(p.skbbk), eis: [rm(p.eis), rm(p.eis)],
      });
      expect(amounts(old), `RM${rm(sen)}, 65`).toEqual({
        epf: [0, e.partE], socso: [0, rm(p.cat2Employer)], skbbk: rm(p.skbbk), eis: [rm(p.eis), rm(p.eis)],
      });
      // The row the working names is the published row, From included.
      const t = r.statutoryTrace!;
      expect(t.socso.band).toMatchObject({ from: rm(p.from), upTo: rm(p.upTo) });
      expect(t.skbbk.band).toEqual(t.socso.band);
      expect(t.eis.band).toEqual(t.socso.band);
      if (e.upTo != null) expect(t.epf.band).toEqual({ from: rm(e.from), upTo: rm(e.upTo) });
      for (const s of [t.epf, t.socso, t.skbbk, t.eis]) expect(s.notApplicable).toBeUndefined();
    }
  }, 120_000);
});

// ── The reporter's six scenarios, for each contribution ─────────────────────────────────────────────────────────────
describe('RM0.00, RM0.01, RM100.00, a higher range, not eligible, eligible', () => {
  const PEOPLE = [
    { who: 'under 60: EPF Part A, SOCSO First Category', opts: CITIZEN, at: {
      '0': NOTHING,
      '0.01': { epf: [0, 0], socso: [0.1, 0.4], skbbk: 0.2, eis: [0.05, 0.05] },
      '30': { epf: [5, 6], socso: [0.1, 0.4], skbbk: 0.2, eis: [0.05, 0.05] },
      '30.01': { epf: [5, 6], socso: [0.2, 0.7], skbbk: 0.3, eis: [0.1, 0.1] },
      '100': { epf: [11, 13], socso: [0.4, 1.5], skbbk: 0.65, eis: [0.2, 0.2] },
      '5000': { epf: [550, 650], socso: [24.75, 86.65], skbbk: 37.15, eis: [9.9, 9.9] },
      '6000.01': { epf: [671, 732], socso: [29.75, 104.15], skbbk: 44.65, eis: [11.9, 11.9] },
      '20000.01': { epf: [2201, 2401], socso: [29.75, 104.15], skbbk: 44.65, eis: [11.9, 11.9] },
    } },
    { who: '60 to 74: EPF Part E, SOCSO Second Category, no EIS', opts: { ...SENIOR, eisEligible: false }, at: {
      '0': NOTHING,
      '0.01': { epf: [0, 0], socso: [0, 0.3], skbbk: 0.2, eis: [0, 0] },
      '30': { epf: [0, 2], socso: [0, 0.3], skbbk: 0.2, eis: [0, 0] },
      '30.01': { epf: [0, 2], socso: [0, 0.5], skbbk: 0.3, eis: [0, 0] },
      '100': { epf: [0, 4], socso: [0, 1.1], skbbk: 0.65, eis: [0, 0] },
      '5000': { epf: [0, 200], socso: [0, 61.9], skbbk: 37.15, eis: [0, 0] },
      '6000.01': { epf: [0, 244], socso: [0, 74.4], skbbk: 44.65, eis: [0, 0] },
      '20000.01': { epf: [0, 801], socso: [0, 74.4], skbbk: 44.65, eis: [0, 0] },
    } },
  ];
  for (const { who, opts, at } of PEOPLE) it(who, () => {
    for (const [wage, expected] of Object.entries(at)) expect(amounts(month(Number(wage), opts)), `RM${wage}`).toEqual(expected);
  });

  it('an employee who is not eligible is charged nothing at any wage, and the reason stays the eligibility', () => {
    const off: Opts = { subjectToSocso: false, subjectToSkbbk: false, eisEligible: false, epfElection: { mode: 'exempt' },
      trace: { socsoNotApplicable: 'category_none', eisNotApplicable: 'non_citizen' } };
    for (const wage of [0, 0.01, 100, 5000]) {
      const r = month(wage, off), t = r.statutoryTrace!;
      expect(amounts(r), `RM${wage}`).toEqual(NOTHING);
      expect([t.epf.notApplicable, t.socso.notApplicable, t.skbbk.notApplicable, t.eis.notApplicable], `RM${wage}`)
        .toEqual(['exempt', 'category_none', 'not_subject', 'non_citizen']);
    }
    expect(month(0, { epfAge: 76 }).statutoryTrace!.epf.notApplicable).toBe('age_75_plus');
  });

  it('each contribution is judged on its own wages', () => {
    // RM1,000 that counts for EPF only, then RM1,000 that counts for SOCSO, SKBBK and EIS only.
    const epfOnly = month(1000, { socsoWageExcluded: 1000 });
    expect(amounts(epfOnly)).toEqual({ ...NOTHING, epf: [110, 130] });
    expect(epfOnly.statutoryTrace!.epf.notApplicable).toBeUndefined();
    expect([epfOnly.statutoryTrace!.socso, epfOnly.statutoryTrace!.skbbk, epfOnly.statutoryTrace!.eis].map((s) => s.notApplicable)).toEqual(['no_wage', 'no_wage', 'no_wage']);
    const perkesoOnly = month(1000, { epfWageExcluded: 1000 });
    expect(amounts(perkesoOnly)).toEqual({ epf: [0, 0], socso: [4.75, 16.65], skbbk: 7.15, eis: [1.9, 1.9] });
    expect(perkesoOnly.statutoryTrace!.epf.notApplicable).toBe('no_wage');
    // One sen is wages: the first row is charged.
    expect(amounts(month(1000, { socsoWageExcluded: 999.99 }))).toMatchObject({ socso: [0.1, 0.4], skbbk: 0.2, eis: [0.05, 0.05] });
  });
});

describe('no wages: RM0.00 and below', () => {
  it('the lookups themselves charge nothing, for every caller', () => {
    for (const wage of [0, -0.01, -100]) {
      expect(socso(wage, 1)).toEqual({ employer: 0, employee: 0, skbbk: 0 });
      expect(socso(wage, 2)).toEqual({ employer: 0, employee: 0, skbbk: 0 });
      expect(eis(wage)).toEqual({ employer: 0, employee: 0 });
      expect(epf(wage)).toEqual({ employee: 0, employer: 0 });
      for (const age of [35, 65, 76]) for (const citizenship of ['citizen', 'pr', 'non_citizen'] as const)
        expect(epfContribution(wage, 0, undefined, undefined, { age, citizenship }), `${age} ${citizenship}`).toEqual({ employee: 0, employer: 0, employeeOnBonus: 0 });
    }
  });

  it('deductions larger than the wages leave no wages, and nothing is charged', () => {
    const r = month(1000, { epfWageDeduction: 5000, socsoWageDeduction: 5000 });
    expect(amounts(r)).toEqual(NOTHING);
    expect([r.statutoryTrace!.epf.base, r.statutoryTrace!.socso.wage]).toEqual([0, 0]);
  });

  it('a first EPF row a company edited to hold an amount is charged from RM0.01, never at RM0.00', () => {
    const edit = (bands: ContribBand[]) => bands.map((b, i) => (i === 0 ? { ...b, employee: 3, employer: 4 } : b));
    const rules: StatutoryRuleset = { ...DEFAULT_MY_STATUTORY, epf: {
      ...DEFAULT_MY_STATUTORY.epf, partA: edit(DEFAULT_MY_STATUTORY.epf.partA!), partE: edit(DEFAULT_MY_STATUTORY.epf.partE!),
    } };
    expect(amounts(month(0, {}, rules)).epf).toEqual([0, 0]);
    expect(amounts(month(0.01, {}, rules)).epf).toEqual([3, 4]);
    expect(amounts(month(10.01, {}, rules)).epf).toEqual([3, 3]);
    expect(amounts(month(0, SENIOR, rules)).epf).toEqual([0, 0]);
    expect(amounts(month(0.01, SENIOR, rules)).epf).toEqual([0, 4]);
    // Part E reads its row on normal wages alone, and a bonus is 4% beside it: no normal wages adds no first row.
    expect(amounts(month(0, SENIOR, rules, 500)).epf).toEqual([0, 20]);
  });

  it('a monthly EPF amount typed by HR is still charged, and its working keeps its own words', () => {
    const r = month(0, { epfElection: { mode: 'manual_amount', employeeAmount: 150, employerAmount: 180 } });
    expect(amounts(r)).toEqual({ ...NOTHING, epf: [150, 180] });
    expect(r.statutoryTrace!.epf.notApplicable).toBeUndefined();
    expect(r.statutoryTrace!.epf).toMatchObject({ manualEmployee: true, manualEmployer: true, employee: 150, employer: 180 });
  });

  it('the percentage categories charge nothing on no wages, as before', () => {
    for (const epfElection of [
      { mode: 'manual_percentage', employeeRate: 0.09, employerRate: 0.12 }, { mode: 'topup_percentage', employeeRate: 0.02, employerRate: 0.01 },
      { mode: 'voluntary_excess', employeeRate: 0.15, employerRate: 0.15 }, { mode: 'voluntary_excess', employeeRate: 0.15, employerRate: null },
    ] as const) {
      const r = month(0, { epfElection });
      expect(amounts(r), epfElection.mode).toEqual(NOTHING);
      expect(r.statutoryTrace!.epf.notApplicable, epfElection.mode).toBe('no_wage');
    }
  });

  it('a bonus with no normal wages is charged EPF on the bonus alone', () => {
    const r = month(0, {}, undefined, 500);
    expect(amounts(r)).toEqual({ ...NOTHING, epf: [55, 65] }); // the RM480.01 to RM500 row
    expect(r.statutoryTrace!.epf).toMatchObject({ employeeOnBonus: 55, band: { from: 480.01, upTo: 500 } });
  });
});

describe('From on the screens is the From the calculation used', () => {
  it('the shared rule: RM0.01, then one sen above the row before', () => {
    expect([bandFrom(), bandFrom(10), bandFrom(30), bandFrom(4980), bandFrom(5900)]).toEqual([0.01, 10.01, 30.01, 4980.01, 5900.01]);
  });
});

// ── The working a payslip stores, and how it reads ──────────────────────────────────────────────────────────────────
const catalogues = typedCatalogues({ en, ms, ta, th, vi, zh });
const LOCALES = Object.keys(catalogues) as (keyof typeof catalogues)[];
type Words = Parameters<typeof epfTraceRows>[1];
const words = (locale: keyof typeof catalogues): Words =>
  createTranslator({ locale, messages: catalogues[locale], namespace: 'payroll.statutoryDetail', onError: (e) => { throw e; } }) as unknown as Words;
const ringgit = (n: number) => `RM${n.toFixed(2)}`;
const KEYS = ['socso', 'skbbk', 'eis'] as const;
/** The working as payroll stores it on the payslip of a single run, and as the explanation reads it back. */
function stored(r: Result) {
  const thisRun = { epfEmployee: r.epfEmployee, epfEmployer: r.epfEmployer, socsoEmployee: r.socsoEmployee, socsoEmployer: r.socsoEmployer,
    socsoSkbbk: r.socsoSkbbk, eisEmployee: r.eisEmployee, eisEmployer: r.eisEmployer };
  const t = r.statutoryTrace!;
  const items = [{ kind: 'basic', epfNormal: t.epf.normalWage, epfBonus: t.epf.bonusWage, socsoEis: t.socso.wage }];
  const raw = JSON.parse(JSON.stringify({ ...t, items, run: { kind: 'single', own: { epfAdditional: 0, socsoWageExtra: 0 }, thisRun } }));
  return readStatutoryTrace(raw, thisRun);
}

describe('the working says there were no wages', () => {
  it('no row is named, and the payslip reads it back as recorded', () => {
    const { status, trace } = stored(month(0));
    expect(status).toBe('recorded');
    for (const s of [trace!.epf, trace!.socso, trace!.skbbk, trace!.eis]) {
      expect(s.notApplicable).toBe('no_wage');
      expect(s.band).toBeUndefined();
      expect([s.employee, s.employer]).toEqual([0, 0]);
    }
  });

  it.each(LOCALES)('%s: each contribution says so, in place of the first row', (locale) => {
    const t = words(locale), { trace } = stored(month(0)), d = catalogues[locale].payroll.statutoryDetail;
    expect(d.traceNoWage.trim()).not.toBe('');
    if (locale !== 'en') expect(d.traceNoWage, 'translated').not.toBe(en.payroll.statutoryDetail.traceNoWage);
    const reason = { label: d.traceNotApplicable, value: d.traceNoWage };
    expect(epfTraceRows(trace!, t, ringgit, locale).at(-1)).toEqual(reason);
    for (const key of KEYS) {
      const rows = scheduleTraceRows(trace!, key, t, ringgit);
      expect(rows.at(-1), key).toEqual(reason);
      expect(rows.map((r) => r.value).join(' | '), key).not.toContain('RM30.00');
    }
    // No EIS wages this month does not make the person ineligible for EIS.
    expect(scheduleTraceRows(trace!, 'eis', t, ringgit)).toContainEqual({ label: d.traceEisEligibility, value: d.traceEisEligible });
  });

  it('English reads as agreed', () => {
    expect(en.payroll.statutoryDetail.traceNoWage).toBe('No wages for this contribution this month, so nothing is charged');
  });

  it('RM0.01 names the first row, from RM0.01', () => {
    const { trace } = stored(month(0.01)), t = words('en');
    expect(epfTraceRows(trace!, t, ringgit, 'en').map((r) => r.value)).toContain('RM0.01 – RM10.00');
    for (const key of KEYS) expect(scheduleTraceRows(trace!, key, t, ringgit).map((r) => r.value), key).toContain('RM0.01 – RM30.00');
  });
});

describe('a working stored before this change', () => {
  /** What payroll wrote for a month without wages before db78f269, word for word: the first row, starting at 0. */
  const OLD = {
    version: 1, rulesetVersion: '2026.3', epfScheduleEffectiveFrom: '2025-10-01',
    epf: { method: 'schedule_row', base: 0, band: { from: 0, upTo: 10 }, scheduleEmployee: 0, scheduleEmployer: 0, part: 'A', mode: 'auto',
      age: 35, citizenship: 'citizen', normalWage: 0, bonusWage: 0, employee: 0, employer: 0, employeeOnBonus: 0 },
    socso: { category: 1, wage: 0, band: { from: 0, upTo: 30 }, scheduleEmployee: 0.1, scheduleEmployer: 0.4, employee: 0.1, employer: 0.4 },
    skbbk: { wage: 0, band: { from: 0, upTo: 30 }, scheduleEmployee: 0.2, scheduleEmployer: 0, employee: 0.2, employer: 0 },
    eis: { wage: 0, band: { from: 0, upTo: 30 }, scheduleEmployee: 0.05, scheduleEmployer: 0.05, employee: 0.05, employer: 0.05 },
    items: [],
    run: { kind: 'single', own: { epfAdditional: 0, socsoWageExtra: 0 },
      thisRun: { epfEmployee: 0, epfEmployer: 0, socsoEmployee: 0.1, socsoEmployer: 0.4, socsoSkbbk: 0.2, eisEmployee: 0.05, eisEmployer: 0.05 } },
  };

  it('still opens, with the row and the amounts it recorded', () => {
    const { status, trace } = readStatutoryTrace(OLD, OLD.run.thisRun), t = words('en');
    expect(status).toBe('recorded');
    expect(epfTraceRows(trace!, t, ringgit, 'en').map((r) => r.value)).toContain('RM0.00 – RM10.00');
    const shown = { socso: ['RM0.00 – RM30.00', 'RM0.10', 'RM0.40'], skbbk: ['RM0.00 – RM30.00', 'RM0.20'], eis: ['RM0.00 – RM30.00', 'RM0.05', 'RM0.05'] };
    for (const key of KEYS) {
      const values = scheduleTraceRows(trace!, key, t, ringgit).map((r) => r.value);
      expect(values.slice(-shown[key].length), key).toEqual(shown[key]);
      expect(values, key).not.toContain(en.payroll.statutoryDetail.traceNoWage);
    }
    expect(runTraceRows(trace!, 'socso', t, ringgit).map((r) => r.value)).toEqual(['RM0.10', 'RM0.40']);
  });
});
