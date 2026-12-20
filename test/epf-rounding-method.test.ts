/**
 * Board e742b5d2 — the EPF Contribution Rounding Method (Round by Table / Round to Next Ringgit) for the entered-
 * percentage EPF categories, as pure arithmetic through the MY pack's own calculators. Every expected figure is
 * worked by hand below from the KWSP rule, never read off the code under test:
 *   Round by Table       the wage goes up to its RM20 (up to RM5,000), RM100 (up to RM20,000) or RM1 step, the rate
 *                        is applied, and the contribution goes up to the next RM1;
 *   Round to Next Ringgit the rate is applied to the actual wage and the contribution goes up to the next RM1.
 * Auto (statutory), Exempt and Manual amount never read the setting: the sweep at the end proves their results are
 * deep-equal whatever the setting says. Undefined is Round by Table (every company until it chooses).
 */
import { describe, expect, it } from 'vitest';
import { epf, epfContribution, statutory, type EpfCitizenship, type EpfElection } from '../localization/my/payroll';
import { MY_EPF_THIRD_SCHEDULE_PART_A } from '../localization/my/statutory-tables';
import { explainStatutory } from '../core/statutory-explain';
import { epfWorkingRows } from '../app/payroll/statutory-detail/epf-working';

type Rounding = 'table' | 'next_ringgit';
const manual = (employeeRate: number, employerRate: number, rounding?: Rounding): EpfElection =>
  ({ mode: 'manual_percentage', employeeRate, employerRate, ...(rounding ? { rounding } : {}) });
const topup = (employeeRate: number | null, employerRate: number | null, rounding?: Rounding): EpfElection =>
  ({ mode: 'topup_percentage', employeeRate, employerRate, ...(rounding ? { rounding } : {}) });
const semiAuto = (employeeRate: number, rounding?: Rounding): EpfElection =>
  ({ mode: 'voluntary_excess', employeeRate, employerRate: null, ...(rounding ? { rounding } : {}) });
const legacy = (employeeRate: number | null, employerRate: number | null, rounding?: Rounding): EpfElection =>
  ({ mode: 'voluntary_excess', employeeRate, employerRate, ...(rounding ? { rounding } : {}) });

const A = { age: 30, citizenship: 'citizen' as const };
const C = { age: 65, citizenship: 'pr' as const };
const E = { age: 65, citizenship: 'citizen' as const };
const F = { age: 30, citizenship: 'non_citizen' as const, wageMonth: '2026-01' };

describe('e742b5d2 Manual (by percentage): both shares, no statutory floor', () => {
  it.each([
    // wage, employee 11% table / next, employer 13% table / next
    // 4,985 → 5,000: 11% × 5,000 = 550, 13% × 5,000 = 650 | 11% × 4,985 = 548.35 → 549, 13% × 4,985 = 648.05 → 649
    [4985, 550, 549, 650, 649],
    // 4,999.99 → 5,000: 550 / 650 | 549.9989 → 550, 649.9987 → 650
    [4999.99, 550, 550, 650, 650],
    [5000, 550, 550, 650, 650],
    // 5,000.01 → 5,100 (RM100 step): 561 / 663 | 550.0011 → 551, 650.0013 → 651
    [5000.01, 561, 551, 663, 651],
    // 19,999.99 → 20,000: 2,200 / 2,600 | 2,199.9989 → 2,200, 2,599.9987 → 2,600
    [19999.99, 2200, 2200, 2600, 2600],
    // 20,000.01 → 20,001 (RM1 step above RM20,000): 2,200.11 → 2,201, 2,600.13 → 2,601 | 2,200.0011 → 2,201, 2,600.0013 → 2,601
    [20000.01, 2201, 2201, 2601, 2601],
  ])('RM%s at 11%% / 13%%', (wage, eeTable, eeNext, erTable, erNext) => {
    expect(epf(wage, 0, undefined, manual(0.11, 0.13))).toEqual({ employee: eeTable, employer: erTable });
    expect(epf(wage, 0, undefined, manual(0.11, 0.13, 'table'))).toEqual({ employee: eeTable, employer: erTable });
    expect(epf(wage, 0, undefined, manual(0.11, 0.13, 'next_ringgit'))).toEqual({ employee: eeNext, employer: erNext });
  });

  // The reporter's table, as contributions of 10% on these wages: 123.10 / 123.50 / 123.99 / 124.00 / 124.01.
  it.each([
    [1231, 124, 124], // 123.10 → 124; table: 1,240 × 10% = 124
    [1235, 124, 124], // 123.50 → 124; table: 124
    [1239.9, 124, 124], // 123.99 → 124; table: 124
    [1240, 124, 124], // 124.00 stays 124; table: 124
    [1240.1, 125, 126], // 124.01 → 125; table: 1,240.10 → 1,260 × 10% = 126
  ])('the reporter examples: RM%s at 10%% gives RM%s next-ringgit and RM%s by table', (wage, next, table) => {
    expect(epf(wage, 0, undefined, manual(0.1, 0.1, 'next_ringgit'))).toEqual({ employee: next, employer: next });
    expect(epf(wage, 0, undefined, manual(0.1, 0.1, 'table'))).toEqual({ employee: table, employer: table });
  });

  it('stays exactly at the entered percentage, below the statutory figure, under both methods (ADR-0158)', () => {
    // 9% × 4,985 = 448.65 → 449 (next); 9% × 5,000 = 450 (table). The Part A row is 550: no floor applies.
    expect(epf(4985, 0, undefined, manual(0.09, 0.09, 'next_ringgit'))).toEqual({ employee: 449, employer: 449 });
    expect(epf(4985, 0, undefined, manual(0.09, 0.09, 'table'))).toEqual({ employee: 450, employer: 450 });
  });

  it('records the method on the working: the rounded wage and its step only by table', () => {
    const next = statutory(4985, undefined, 0, 0, undefined, { epfElection: manual(0.11, 0.13, 'next_ringgit') });
    expect(next).toMatchObject({
      epfEmployee: 549, epfEmployer: 649,
      epfWorking: { actualWage: 4985, rounding: 'next_ringgit', roundedWage: 4985, employee: { method: 'entered_rate', rate: 0.11, amount: 549 } },
    });
    expect(next.epfWorking).not.toHaveProperty('increment');
    const table = statutory(4985, undefined, 0, 0, undefined, { epfElection: manual(0.11, 0.13) });
    expect(table).toMatchObject({ epfWorking: { actualWage: 4985, rounding: 'table', roundedWage: 5000, increment: 20 } });
  });

  it('keeps the bonus pair: Kt is the month less the normal wage alone, on the same method', () => {
    // 4,800 + 185 = 4,985. Next: 11% × 4,985 → 549, 11% × 4,800 = 528 → Kt 21. Table: 550 and 4,800 (its own step) 528 → 22.
    expect(epfContribution(4800, 185, undefined, manual(0.11, 0.13, 'next_ringgit'), A)).toEqual({ employee: 549, employer: 649, employeeOnBonus: 21 });
    expect(epfContribution(4800, 185, undefined, manual(0.11, 0.13, 'table'), A)).toEqual({ employee: 550, employer: 650, employeeOnBonus: 22 });
  });
});

describe('e742b5d2 Top-up (existing percentage election): any share with a top-up rate, never below the table', () => {
  it('the plan example: RM6,250 with a 1% employee top-up gives 750 today (next-ringgit) and 756 by table', () => {
    // Next: (11% + 1%) × 6,250 = 750. Table: 6,250 → 6,300, 12% × 6,300 = 756. Employer (no top-up): the 6,300 row,
    // 12% × 6,300 = 756, under both methods.
    expect(epfContribution(6250, 0, undefined, topup(0.01, null, 'next_ringgit'), A)).toEqual({ employee: 750, employer: 756, employeeOnBonus: 0 });
    expect(epfContribution(6250, 0, undefined, topup(0.01, null, 'table'), A)).toEqual({ employee: 756, employer: 756, employeeOnBonus: 0 });
    expect(epfContribution(6250, 0, undefined, topup(0.01, null), A)).toEqual({ employee: 756, employer: 756, employeeOnBonus: 0 });
  });

  it('never falls below the statutory table amount under Round to Next Ringgit', () => {
    // A 0.01% top-up: next 11.01% × 4,985 = 548.8485 → 549, below the 5,000 row's 550 → 550.
    // Table: 11.01% × 5,000 = 550.50 → 551.
    expect(epf(4985, 0, undefined, topup(0.0001, null, 'next_ringgit'))).toEqual({ employee: 550, employer: 650 });
    expect(epf(4985, 0, undefined, topup(0.0001, null, 'table'))).toEqual({ employee: 551, employer: 650 });
  });

  it.each([
    // Part E (citizen 65), +5% employee: next 5% × 6,250 = 312.50 → 313; table 5% × 6,300 = 315. Employer row 4% × 6,300 = 252.
    ['E', E, 6250, topup(0.05, null), 315, 313, 252, 252],
    // Part C (PR 65), +1% both: employee 6.5% × 3,010 = 195.65 → 196 | × 3,020 = 196.30 → 197;
    // employer (6.5% + 1%) × 3,010 = 225.75 → 226 | × 3,020 = 226.50 → 227.
    ['C', C, 3010, topup(0.01, 0.01), 197, 196, 227, 226],
    // Part F (non-citizen), +5% both on 2%: 7% × 4,981 = 348.67 → 349 | 7% × 5,000 = 350.
    ['F', F, 4981, topup(0.05, 0.05), 350, 349, 350, 349],
  ] as const)('Part %s', (_part, sel, wage, election, eeTable, eeNext, erTable, erNext) => {
    expect(epfContribution(wage, 0, undefined, { ...election, rounding: 'table' }, sel)).toMatchObject({ employee: eeTable, employer: erTable });
    expect(epfContribution(wage, 0, undefined, { ...election, rounding: 'next_ringgit' }, sel)).toMatchObject({ employee: eeNext, employer: erNext });
  });

  it('keeps the bonus pair on the same method', () => {
    // 6,000 + 250 = 6,250, +5% employee. Next: 16% × 6,250 = 1,000, normal 16% × 6,000 = 960 → Kt 40.
    // Table: 16% × 6,300 = 1,008, normal 6,000 (its own step) 960 → Kt 48. Employer the 6,300 row, 756.
    expect(epfContribution(6000, 250, undefined, topup(0.05, null, 'next_ringgit'), A)).toEqual({ employee: 1000, employer: 756, employeeOnBonus: 40 });
    expect(epfContribution(6000, 250, undefined, topup(0.05, null, 'table'), A)).toEqual({ employee: 1008, employer: 756, employeeOnBonus: 48 });
  });

  it('stands on the 7f5cc653 bonus note under both methods', () => {
    // Normal 4,700 + EPF Bonus 2012 1,786.83 = 6,486.83 (step 6,500). Employer statutory: 13% × 6,486.83 = 843.2879 → 844.
    // +1% employee: next 12% × 6,486.83 = 778.4196 → 779; table 12% × 6,500 = 780.
    expect(epfContribution(4700, 1786.83, undefined, topup(0.01, null, 'next_ringgit'), A)).toMatchObject({ employee: 779, employer: 844 });
    expect(epfContribution(4700, 1786.83, undefined, topup(0.01, null, 'table'), A)).toMatchObject({ employee: 780, employer: 844 });
    // +1% employer on the corrected 13%: next 14% × 6,486.83 = 908.1562 → 909; table 14% × 6,500 = 910. Employee row 715.
    expect(epfContribution(4700, 1786.83, undefined, topup(null, 0.01, 'next_ringgit'), A)).toMatchObject({ employee: 715, employer: 909 });
    expect(epfContribution(4700, 1786.83, undefined, topup(null, 0.01, 'table'), A)).toMatchObject({ employee: 715, employer: 910 });
  });
});

describe('e742b5d2 Semi-Auto (employee rate only): the employee share; the employer share stays on the table', () => {
  it('the plan floor: RM4,985 at 11% is 550 by table and 550 next-ringgit (548.35 → 549 is below the 550 row)', () => {
    expect(epf(4985, 0, undefined, semiAuto(0.11, 'table'))).toEqual({ employee: 550, employer: 650 });
    expect(epf(4985, 0, undefined, semiAuto(0.11, 'next_ringgit'))).toEqual({ employee: 550, employer: 650 });
    // 12%: table 12% × 5,000 = 600; next 12% × 4,985 = 598.20 → 599 (above the floor). Employer the 5,000 row, 650.
    expect(epf(4985, 0, undefined, semiAuto(0.12, 'table'))).toEqual({ employee: 600, employer: 650 });
    expect(epf(4985, 0, undefined, semiAuto(0.12, 'next_ringgit'))).toEqual({ employee: 599, employer: 650 });
  });

  it('a legacy below-11% row keeps its figure by table; next-ringgit lifts it to the statutory floor', () => {
    // 9% × 4,000 = 360 (table, unchanged); next: 360 is below the 4,000 row's 440 → 440.
    expect(epf(4000, 0, undefined, semiAuto(0.09))).toEqual({ employee: 360, employer: 520 });
    expect(epf(4000, 0, undefined, semiAuto(0.09, 'next_ringgit'))).toEqual({ employee: 440, employer: 520 });
  });

  it.each([
    // Part E (citizen 64), 10,000 + 1,530.79 = 11,530.79 (step 11,600): table 11% × 11,600 = 1,276, Kt 1,276 − 1,100 = 176;
    // next 11% × 11,530.79 = 1,268.3869 → 1,269 (Part E floor 0), Kt 1,269 − 1,100 = 169. Employer row 4% × 11,600 = 464.
    ['E', { age: 64, citizenship: 'citizen' as EpfCitizenship, wageMonth: '2025-10' }, 10000, 1530.79, 1276, 176, 1269, 169, 464],
    // Part C (PR 60), 3,250 (step 3,260): table 11% × 3,260 = 358.60 → 359; next 11% × 3,250 = 357.50 → 358 (above the
    // Part C 5.5% row, 179.30 → 180). Employer Part C row 6.5% × 3,260 = 211.90 → 212.
    ['C', { age: 60, citizenship: 'pr' as EpfCitizenship }, 3250, 0, 359, 0, 358, 0, 212],
    // Part F (non-citizen 60, from October 2025): next 1,269 (floor 2% × 11,530.79 = 230.6158 → 231); employer 231.
    ['F', { age: 60, citizenship: 'non_citizen' as EpfCitizenship, wageMonth: '2025-10' }, 11530.79, 0, 1276, 0, 1269, 0, 231],
  ] as const)('Part %s', (_part, sel, wage, bonus, eeTable, ktTable, eeNext, ktNext, employer) => {
    expect(epfContribution(wage, bonus, undefined, semiAuto(0.11, 'table'), sel)).toEqual({ employee: eeTable, employer, employeeOnBonus: ktTable });
    expect(epfContribution(wage, bonus, undefined, semiAuto(0.11, 'next_ringgit'), sel)).toEqual({ employee: eeNext, employer, employeeOnBonus: ktNext });
  });

  it('records the formula and the floor it was lifted to', () => {
    const slip = statutory(4985, undefined, 0, 0, undefined, { epfElection: semiAuto(0.11, 'next_ringgit') });
    expect(slip.epfWorking).toMatchObject({
      rounding: 'next_ringgit', roundedWage: 4985,
      employee: { method: 'entered_rate', rate: 0.11, formulaAmount: 549, statutoryAmount: 550, amount: 550 },
    });
  });
});

describe('e742b5d2 unconverted legacy Top-up (voluntary_excess with an employer rate)', () => {
  it('Part A: the elected rates on the rounded wage by table, on the actual wage next-ringgit', () => {
    // 13% / 15% elected. Table: 13% × 5,000 = 650, 15% × 5,000 = 750. Next: 13% × 4,985 = 648.05 → 649, 15% × 4,985 =
    // 747.75 → 748. Both are above the 5,000 row (550 / 650).
    expect(epf(4985, 0, undefined, legacy(0.13, 0.15, 'table'))).toEqual({ employee: 650, employer: 750 });
    expect(epf(4985, 0, undefined, legacy(0.13, 0.15))).toEqual({ employee: 650, employer: 750 });
    expect(epf(4985, 0, undefined, legacy(0.13, 0.15, 'next_ringgit'))).toEqual({ employee: 649, employer: 748 });
  });

  it('an election below the statutory floor still changes nothing under either method', () => {
    // 5% / 12% elected on 4,985: the 5,000 row (550 / 650) stands.
    for (const rounding of ['table', 'next_ringgit'] as const) {
      expect(epf(4985, 0, undefined, legacy(0.05, 0.12, rounding))).toEqual({ employee: 550, employer: 650 });
    }
  });

  it('the non-citizen flat rule: the elected rate on the rounded wage by table', () => {
    // 11% / 13% elected on the 2% flat rule. Table: 11% × 5,000 = 550, 13% × 5,000 = 650. Next: 549 / 649.
    expect(epfContribution(4985, 0, undefined, legacy(0.11, 0.13, 'table'), F)).toEqual({ employee: 550, employer: 650, employeeOnBonus: 0 });
    expect(epfContribution(4985, 0, undefined, legacy(0.11, 0.13, 'next_ringgit'), F)).toEqual({ employee: 549, employer: 649, employeeOnBonus: 0 });
  });
});

describe('e742b5d2 Statutory Explanation names the method; old payslips read as they were charged', () => {
  const rows = (st: Record<string, unknown>) => {
    const ex = explainStatutory(st, 'regular');
    expect(ex.epfWorking, 'the recorded working reads').not.toBeNull();
    return { working: ex.epfWorking!, rows: epfWorkingRows(ex.epfWorking!, (k) => k, (n) => n.toFixed(2), 'en-MY') };
  };
  const stamp = (working: Record<string, unknown>, employee: number, employer: number) => ({
    epfEmployee: employee, epfEmployer: employer,
    epfWorking: { ...working, items: [{ label: 'Basic salary', amount: working.actualWage }], employeeThisRun: employee, employerThisRun: employer },
  });

  it('a Top-up payslip saved before the setting (no rounding) reads as Round to Next Ringgit', () => {
    const legacyTopup = {
      category: 'topup_percentage', actualWage: 6250, schedulePart: 'A',
      employee: { savedRate: 0.01, statutoryAmount: 693, rate: 0.12, formulaAmount: 750, amount: 750 },
      employer: { savedRate: null, statutoryAmount: 756, amount: 756 },
    };
    const { working, rows: r } = rows(stamp(legacyTopup, 750, 756));
    expect(working.rounding).toBe('next_ringgit');
    expect(r).toContainEqual({ label: 'epfRoundingMethod', value: 'epfRoundingNextRinggit' });
    expect(r).toContainEqual({ label: 'epfTopupFormula', value: '6250.00 × 12% → 750.00' });
    expect(r.map((x) => x.label)).not.toContain('epfRoundedWage');
  });

  it('an entered-rate payslip saved before the setting (no rounding) reads as Round by Table', () => {
    const legacyManual = {
      actualWage: 4985, roundedWage: 5000, increment: 20,
      employee: { method: 'entered_rate', rate: 0.11, amount: 550 },
      employer: { method: 'entered_rate', rate: 0.13, amount: 650 },
    };
    const { working, rows: r } = rows(stamp(legacyManual, 550, 650));
    expect(working.rounding).toBe('table');
    expect(r).toContainEqual({ label: 'epfRoundingMethod', value: 'epfRoundingTable' });
    expect(r).toContainEqual({ label: 'epfRoundedWage', value: '5000.00' });
  });

  it('a new Top-up payslip by table shows the rounded wage the rate was applied to', () => {
    const st = statutory(6250, undefined, 0, 0, undefined, { epfElection: topup(0.01, null), epfAge: 30, epfCitizenship: 'citizen', epfWageMonth: '2026-11' });
    const { working, rows: r } = rows(stamp(st.epfWorking as Record<string, unknown>, st.epfEmployee, st.epfEmployer));
    expect(working).toMatchObject({ rounding: 'table', roundedWage: 6300, increment: 100 });
    expect(r).toContainEqual({ label: 'epfRoundingMethod', value: 'epfRoundingTable' });
    expect(r).toContainEqual({ label: 'epfTopupFormula', value: '6300.00 × 12% → 756.00' });
  });

  it('a new next-ringgit entered working shows no wage step, and a table working without its step does not explain itself', () => {
    const st = statutory(4985, undefined, 0, 0, undefined, { epfElection: semiAuto(0.11, 'next_ringgit') });
    const { rows: r } = rows(stamp(st.epfWorking as Record<string, unknown>, st.epfEmployee, st.epfEmployer));
    expect(r).toContainEqual({ label: 'epfRoundingMethod', value: 'epfRoundingNextRinggit' });
    expect(r).toContainEqual({ label: 'epfRateFormula', value: '4985.00 × 11% → 549.00' });
    expect(r).toContainEqual({ label: 'epfStatutoryAmount', value: '550.00' });
    expect(r.map((x) => x.label)).not.toContain('epfRoundingIncrement');
    const broken = { actualWage: 4985, rounding: 'table', roundedWage: 5000, employee: { method: 'entered_rate', rate: 0.11, amount: 550 }, employer: { method: 'entered_rate', rate: 0.13, amount: 650 } };
    expect(explainStatutory(stamp(broken, 550, 650), 'regular').epfWorking).toBeNull();
  });
});

describe('e742b5d2 Auto (statutory), Exempt and Manual amount never read the setting', () => {
  // Every Part A band ceiling (RM10, RM20 … RM5,000, RM5,100 … RM20,000), one sen either side of it, and wages past
  // the end of the schedule up to RM25,000.
  const wages = [...new Set([0, 0.01, ...MY_EPF_THIRD_SCHEDULE_PART_A.flatMap(({ upTo }) => [upTo - 0.01, upTo, upTo + 0.01]),
    20001, 20500.5, 22222.22, 24999.99, 25000].map((w) => Math.round(w * 100) / 100))].sort((a, b) => a - b);
  const parts: [string, { age: number; citizenship: EpfCitizenship; wageMonth?: string }][] = [['A', A], ['C', C], ['E', E], ['F', F]];
  const modes: EpfElection[] = [
    { mode: 'auto' },
    { mode: 'exempt' },
    { mode: 'manual_amount', employeeAmount: 500, employerAmount: null },
    { mode: 'manual_amount', employeeAmount: null, employerAmount: 600 },
  ];
  const variants = (e: EpfElection): EpfElection[] => [e, { ...e, rounding: 'table' }, { ...e, rounding: 'next_ringgit' }];

  it('sweeps the schedule (and past it): epf and epfContribution are deep-equal under undefined, table and next-ringgit', () => {
    expect(wages.length).toBeGreaterThan(1200);
    let compared = 0;
    for (const w of wages) for (const bonus of [0, 250.55]) for (const e of modes) {
      const [base, ...others] = variants(e).map((v) => epf(w, bonus, undefined, v));
      for (const o of others) expect(o, `epf ${w}+${bonus} ${JSON.stringify(e)}`).toEqual(base);
      for (const [name, sel] of parts) {
        const [cBase, ...cOthers] = variants(e).map((v) => epfContribution(w, bonus, undefined, v, sel));
        for (const o of cOthers) expect(o, `epfContribution Part ${name} ${w}+${bonus} ${JSON.stringify(e)}`).toEqual(cBase);
        compared += 1;
      }
    }
    expect(compared).toBe(wages.length * 2 * modes.length * parts.length);
  });

  it('pins Auto at the band edges independently: 4,999.99 → 550 / 650, 5,000.01 → 561 / 612, 20,000.01 → 2,201 / 2,401', () => {
    // Part A rows: 11% / 13% × 5,000 = 550 / 650; 11% / 12% × 5,100 = 561 / 612; above RM20,000 the percentage:
    // 11% × 20,000.01 = 2,200.0011 → 2,201, 12% × 20,000.01 = 2,400.0012 → 2,401.
    for (const v of variants({ mode: 'auto' })) {
      expect(epf(4999.99, 0, undefined, v)).toEqual({ employee: 550, employer: 650 });
      expect(epf(5000.01, 0, undefined, v)).toEqual({ employee: 561, employer: 612 });
      expect(epf(20000.01, 0, undefined, v)).toEqual({ employee: 2201, employer: 2401 });
    }
  });

  it('statutory() — every figure on the payslip, SOCSO, EIS and PCB included — is deep-equal under every setting', () => {
    // Every fifth wage of the sweep (still every Part, mode and both edges of RM5,000 and RM20,000).
    const sample = wages.filter((w, i) => i % 5 === 0 || [4999.99, 5000, 5000.01, 19999.99, 20000, 20000.01].includes(w));
    let compared = 0;
    // A combination the calculation itself refuses must refuse identically under every setting.
    const run = (w: number, v: EpfElection, sel: (typeof parts)[number][1]) => {
      try {
        return { value: statutory(w, undefined, 0, 0, undefined, {
          epfElection: v, epfAge: sel.age, epfCitizenship: sel.citizenship, epfWageMonth: sel.wageMonth ?? '2026-11',
        }) };
      } catch (error) {
        return { error: String(error) };
      }
    };
    for (const w of sample) for (const e of modes) for (const [, sel] of parts) {
      const [base, ...others] = variants(e).map((v) => run(w, v, sel));
      for (const o of others) expect(o, `statutory ${w} ${JSON.stringify(e)} ${JSON.stringify(sel)}`).toEqual(base);
      if ('value' in base) {
        expect(base.value).not.toHaveProperty('epfWorking');
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(1000);
  });
});
