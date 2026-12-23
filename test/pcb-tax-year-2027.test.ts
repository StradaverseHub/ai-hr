/**
 * 07fa93d7 — THE 2027 PCB FIGURES BESIDE THE 2026 ONES, without a database.
 *
 * Every 2027 figure is written out here a second time, straight from LHDN's "Specification for MTD Calculations Using
 * Computerised Calculation Method for 2027" (updated 1 January 2027: Table 1 on printed page 16, the reliefs on 31–33,
 * Exhibit 5 on 51–57), so a slip in the product's own table cannot agree with itself. The 2026 set is pinned by a hash
 * of the bytes it had before 2027 existed.
 *
 * Nothing here reads the clock: a tax year is always asked for by a date the test states.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { comparePcbBands, pcbYearChoice } from '../app/payroll/configuration/pcb/tax-year';
import { childReliefPrices } from '../localization/my/child-relief';
import { pcbMonth, statutory, type TaxProfile } from '../localization/my/payroll';
import { MY_STATUTORY_TAX_YEARS, pcbTaxYearOfRow, validateStatutoryRuleset } from '../localization/my/statutory-config';
import {
  builtInPcbFor,
  DEFAULT_MY_STATUTORY,
  MY_STATUTORY_2027,
  MY_TAX_YEAR_SETS,
  myStatutoryVersionAt,
  myTaxYearFigures,
  myTaxYearSetAt,
  myTaxYearSetOf,
  type StatutoryRuleset,
} from '../localization/my/statutory-tables';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Table 1 for 2027: up to P | M | R % | B, categories 1 and 3 | B, category 2. The last row is "exceeding". */
const TABLE_1_2027 = [
  [5_000, 0, 0, 0, 0],
  [20_000, 5_000, 1, -400, -800],
  [35_000, 20_000, 3, -250, -650],
  [50_000, 35_000, 6, 600, 600],
  [70_000, 50_000, 11, 1_500, 1_500],
  [100_000, 70_000, 18, 3_700, 3_700],
  [150_000, 100_000, 24, 9_100, 9_100],
  [400_000, 150_000, 25, 21_100, 21_100],
  [600_000, 400_000, 26, 83_600, 83_600],
  [1_000_000, 600_000, 28, 135_600, 135_600],
  [Infinity, 1_000_000, 30, 247_600, 247_600],
] as const;

describe('07fa93d7 · the 2027 figures', () => {
  const pcb = MY_STATUTORY_2027.pcb;

  it('Table 1 is the published one, row for row', () => {
    expect(pcb.bands.map((b) => [b.upTo, b.M, Math.round(b.R * 100), b.bCat13, b.bCat2])).toEqual(TABLE_1_2027.map((row) => [...row]));
  });

  it('each row follows from the one before it: B is the tax on the rows below, less the rebate up to RM35,000', () => {
    // LHDN folds the RM400 (category 2: RM800) rebate into B while the chargeable income is RM35,000 or less.
    const rebate = (upTo: number, amount: number) => (upTo > 5_000 && upTo <= 35_000 ? amount : 0);
    let taxBelow = 0;
    TABLE_1_2027.forEach(([upTo, M, R, b13, b2], i) => {
      if (i > 0) {
        const [prevUpTo, prevM, prevR] = TABLE_1_2027[i - 1];
        expect(M, `row ${i + 1} starts where row ${i} ends`).toBe(prevUpTo);
        taxBelow += ((M - prevM) * prevR) / 100;
      }
      expect(b13, `B, categories 1 and 3, up to ${upTo}`).toBe(taxBelow - rebate(upTo, 400));
      expect(b2, `B, category 2, up to ${upTo}`).toBe(taxBelow - rebate(upTo, 800));
    });
  });

  it('the individual relief is RM12,000 and no other compulsory relief moves', () => {
    const { individual, ...rest } = pcb.reliefs;
    const { individual: was, ...restWas } = DEFAULT_MY_STATUTORY.pcb.reliefs;
    expect([was, individual]).toEqual([9_000, 12_000]);
    expect(rest).toEqual(restWas);
    expect(rest).toMatchObject({ spouse: 4_000, perChild: 2_000, epfReliefCap: 4_000, disabledIndividual: 7_000, disabledSpouse: 6_000 });
    expect(rest.childQualificationWeights).toEqual({ under_18: 1, study_preu: 1, study_tertiary: 4, disabled: 4, disabled_study: 8 });
    expect(pcb.incentive).toEqual({ ...DEFAULT_MY_STATUTORY.pcb.incentive, rate: 0.15 });
  });

  it('names its own year and version, passes the same validation, and shares every body that has no tax year', () => {
    expect(MY_STATUTORY_2027.version).toBe('2027.1');
    expect(pcb.taxYear).toBe(2027);
    expect(validateStatutoryRuleset(MY_STATUTORY_2027)).toEqual([]);
    for (const body of ['epf', 'socso', 'eis', 'ot', 'hrdf', 'contribCeiling', 'pcbExemptions'] as const)
      expect(MY_STATUTORY_2027[body], body).toBe(DEFAULT_MY_STATUTORY[body]);
  });

  it('the child figures are still the same in every set (childReliefPrices falls back to the oldest one)', () => {
    for (const { taxYear, ruleset } of MY_TAX_YEAR_SETS) {
      expect(ruleset.pcb.reliefs.childByCategory, String(taxYear)).toEqual(MY_TAX_YEAR_SETS[0].ruleset.pcb.reliefs.childByCategory);
      expect(childReliefPrices(ruleset.pcb.reliefs), String(taxYear)).toEqual(childReliefPrices());
    }
  });
});

describe('07fa93d7 · the 2026 set is untouched', () => {
  it('carries the bytes it had before 2027 was added', () => {
    expect(DEFAULT_MY_STATUTORY.version).toBe('2026.11');
    expect(createHash('sha256').update(JSON.stringify(DEFAULT_MY_STATUTORY)).digest('hex'))
      .toBe('6b60e64b2bf72b14de542078b3eef13d2a8643b051f32a99b04891c725db70ab');
    expect('taxYear' in DEFAULT_MY_STATUTORY.pcb, 'a 2026 payslip snapshot must not gain a key').toBe(false);
  });
});

describe('07fa93d7 · the date decides the year', () => {
  it.each([
    ['2026-12-31', 2026], ['2027-01-01', 2027], ['2026-12', 2026], ['2027-01', 2027], ['2026', 2026], ['2027', 2027],
    ['2019-06-30', 2026], // before the oldest set: today's behaviour
    ['2031-03-31', 2027], // after the newest set: the newest set until its own year is added
    ['', 2026], ['not a date', 2026],
  ])('%s → %i', (date, year) => {
    expect(myTaxYearSetAt(date).taxYear).toBe(year);
    expect(myStatutoryVersionAt(date)).toBe(year === 2027 ? '2027.1' : '2026.11');
  });

  it('gives the shared kernel each year its own figures', () => {
    expect(myTaxYearSetOf(2026).ruleset).toBe(DEFAULT_MY_STATUTORY);
    expect(myTaxYearSetOf(2027).ruleset).toBe(MY_STATUTORY_2027);
    expect(myTaxYearFigures('2026-12')).toMatchObject({ taxYear: 2026, version: '2026.11', epfReliefCap: 4_000, taxReliefCategoryCaps: { individual: 9_000, spouse: 4_000 } });
    expect(myTaxYearFigures('2027-01')).toMatchObject({ taxYear: 2027, version: '2027.1', epfReliefCap: 4_000, taxReliefCategoryCaps: { individual: 12_000, spouse: 4_000 } });
  });

  it('a figure a stored body omits falls back to the built-in of the body’s own year', () => {
    expect(builtInPcbFor({})).toBe(DEFAULT_MY_STATUTORY.pcb);
    expect(builtInPcbFor(undefined)).toBe(DEFAULT_MY_STATUTORY.pcb);
    expect(builtInPcbFor({ taxYear: 2027 })).toBe(MY_STATUTORY_2027.pcb);
  });

  it('a saved row belongs to the year it supplies PCB for on its own date', () => {
    const stamped = MY_STATUTORY_2027.pcb, unstamped = DEFAULT_MY_STATUTORY.pcb;
    expect(pcbTaxYearOfRow({ effectiveFrom: '2026-12-31', pcb: unstamped })).toBe(2026);
    expect(pcbTaxYearOfRow({ effectiveFrom: '2027-01-01', pcb: stamped })).toBe(2027);
    expect(pcbTaxYearOfRow({ effectiveFrom: '2026-12-31', pcb: stamped }), 'a 2027 table dated in 2026 supplies nothing').toBeNull();
  });
});

describe('07fa93d7 · LHDN Exhibit 5, to the sen, with the formula unchanged', () => {
  // Category 3, three children, RM5,500 a month, EPF RM605. A bonus of RM8,250 (EPF RM908) in April.
  const profile: TaxProfile = { category: 3, children: 3 };
  const month = (n: number, acc: { months: number; pcbPaid: number; lpAccumulated?: number }, extra: { lpCurrent?: number; additional?: number; epfOnAdditional?: number } = {}) =>
    pcbMonth({
      monthlyWage: 5_500, epfMonthly: 605, month: n, profile, pcb: MY_STATUTORY_2027.pcb,
      acc: { netRemuneration: acc.months * (5_500 - 605), epfClaimed: acc.months * 605, pcbPaid: acc.pcbPaid, lpAccumulated: acc.lpAccumulated ?? 0 },
      ...extra,
    });

  it('January 95.00, February 95.00, March 93.20 with RM300 of optional relief', () => {
    expect(month(1, { months: 0, pcbPaid: 0 }).total).toBe(95);
    expect(month(2, { months: 1, pcbPaid: 95 }).total).toBe(95);
    expect(month(3, { months: 2, pcbPaid: 190 }, { lpCurrent: 300 }).total).toBe(93.2);
  });

  it('April: 91.20 on the salary and 577.50 on the bonus, 668.70 together', () => {
    const april = month(4, { months: 3, pcbPaid: 283.2, lpAccumulated: 300 }, { lpCurrent: 300, additional: 8_250, epfOnAdditional: 908 });
    expect({ normal: april.normal, additional: april.additional, total: april.total }).toEqual({ normal: 91.2, additional: 577.5, total: 668.7 });
    // The specification's own intermediate figures for the bonus month.
    expect(april.snapshot).toMatchObject({ reliefs: { individual: 12_000 }, trace: { totalTaxYear: 1_681.5, totalMtdYear: 1_104 } });
  });

  it.each([
    [5_500, 152.5, 125],
    [8_000, 514.2, 458.35],
  ])('January for a single employee on RM%i: RM%d with the 2026 figures, RM%d with the 2027 figures', (wage, on2026, on2027) => {
    const january = (rules: StatutoryRuleset) => statutory(wage, { category: 1, children: 0 }, 0, 0, { month: 1 }, {}, rules);
    const [before, after] = [january(DEFAULT_MY_STATUTORY), january(MY_STATUTORY_2027)];
    expect([before.pcb, after.pcb]).toEqual([on2026, on2027]);
    for (const leg of ['epfEmployee', 'epfEmployer', 'socsoEmployee', 'socsoEmployer', 'eisEmployee', 'eisEmployer'] as const)
      expect(after[leg], leg).toBe(before[leg]);
  });
});

describe('07fa93d7 · the settings page asks for a year, not for today', () => {
  const choose = (requested: string | undefined, today: string) => {
    const c = pcbYearChoice(MY_STATUTORY_TAX_YEARS, requested, today);
    return { year: c.year.taxYear, previous: c.previous?.taxYear ?? null, next: c.next?.taxYear ?? null, asOf: c.asOf };
  };

  it('opens on the tax year of the day, and reads every year on a day inside it', () => {
    expect(choose(undefined, '2026-12-31')).toEqual({ year: 2026, previous: null, next: 2027, asOf: '2026-12-31' });
    expect(choose(undefined, '2027-01-01')).toEqual({ year: 2027, previous: 2026, next: null, asOf: '2027-01-01' });
    expect(choose('2027', '2026-11-05'), 'next year, read ahead').toEqual({ year: 2027, previous: 2026, next: null, asOf: '2027-01-01' });
    expect(choose('2026', '2027-03-09'), 'last year, looked up later').toEqual({ year: 2026, previous: null, next: 2027, asOf: '2026-12-31' });
    expect(choose('2027', '2027-03-09').asOf).toBe('2027-03-09');
  });

  it.each(['2028', '1999', 'abc', '', '2027 '])('an unknown year (%j) shows the current one', (requested) => {
    expect(choose(requested, '2027-02-01').year).toBe(2027);
  });

  it('marks the rows that differ and the rates that moved', () => {
    const marks = comparePcbBands(MY_STATUTORY_2027.pcb.bands, DEFAULT_MY_STATUTORY.pcb.bands);
    expect(marks.map((m) => m.differs)).toEqual([false, false, false, false, false, true, true, true, true, true, true]);
    // 19% became 18%, 25% became 24% up to RM150,000, 28% became 30% above RM1,000,000.
    expect(MY_STATUTORY_2027.pcb.bands.filter((_, i) => marks[i].rateChanged).map((b) => b.R)).toEqual([0.18, 0.24, 0.3]);
    expect(comparePcbBands(MY_STATUTORY_2027.pcb.bands, null).some((m) => m.differs || m.rateChanged)).toBe(false);
    // A stored table comes back from jsonb with a null top row.
    expect(comparePcbBands(JSON.parse(JSON.stringify(DEFAULT_MY_STATUTORY.pcb.bands)), DEFAULT_MY_STATUTORY.pcb.bands).some((m) => m.differs)).toBe(false);
  });
});

describe('07fa93d7 · nobody takes a tax table without saying which year', () => {
  /** The pack's own files that define the sets, resolve them, or offer the 2026 set as a pure function's default. */
  const OWNERS = new Set([
    'localization/my/statutory-tables.ts', 'localization/my/statutory-config.ts', 'localization/my/index.ts',
    'localization/my/payroll.ts', 'localization/my/multicycle.ts', 'localization/my/child-relief.ts',
    'localization/my/epf-election.ts', 'localization/my/epf-topup-conversion.ts', // EPF rates only: no tax year
    'localization/my/statutory.ts',
    'scripts/statutory-pack-build-my.ts', // builds the 2026 pack
  ]);
  const files = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : files(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
  const code = (path: string) => readFileSync(join(ROOT, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
  const sources = ['app', 'components', 'core', 'lib', 'localization', 'packs', 'scripts'].flatMap(files).filter((path) => !OWNERS.has(path));

  it('no other file names the 2026 constants or a pack-wide default ruleset', () => {
    expect(sources.length).toBeGreaterThan(1_000);
    const offenders = sources.filter((path) => /\b(DEFAULT_MY_STATUTORY|MY_STATUTORY_VERSION|MY_RELIEFS|MY_PCB_BANDS|MY_STATUTORY_2027)\b|statutoryConfig\.default\b/.test(code(path)));
    expect(offenders.map((path) => relative('.', path))).toEqual([]);
  });

  it('every production call of the month calculator hands it the resolved rules', () => {
    // `rules` is the last argument of the kernel's calls, and `pcb` a member of the direct ones.
    const kernel = code('core/payroll.ts');
    const calls = kernel.split('pack.payroll.statutory(').slice(1);
    expect(calls.length).toBeGreaterThan(1);
    for (const call of calls) expect(call.slice(0, 2_500)).toMatch(/,\s*rules,?\s*\)/);
    expect(code('localization/my/reports.ts')).toMatch(/coordinatedPcbForPerson\(p\.inputs, \{[\s\S]{0,400}?\bpcb\b/);
    expect(code('localization/my/multicycle-worksheet.ts')).toMatch(/computeMonthlyRuns\(\{[^}]*\brules\b/);
  });
});
