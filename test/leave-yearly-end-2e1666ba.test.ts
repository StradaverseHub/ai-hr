/**
 * 2e1666ba rev 4 — YEARLY ACCRUAL ON THE LAST DAY OF THE YEAR ('earned_yearly_end'), the arithmetic, with no database.
 *
 * The approved meaning (plan rev 4, WHAT WE'LL CHANGE 3): "Last day of the year: the full year's leave once the leave
 * year is completed." "The year" follows the Leave Cycle (Calendar Year: 31 December; Anniversary Year: the day
 * before the next one, which this engine's month-anchored anniversary cycle puts at the end of the month before the
 * hire month). "An employee who joins part-way through a year gets their share for the part of the year they are
 * employed, as today. With 'last day', it is credited on the last day of that year." Annual Leave only.
 *
 * Both granting paths reach the figure through ONE kernel, `earnedToDateFor`: the accrual sweep credits it and
 * `projectExpectedEntitlement` projects it. Every expected figure below is worked by hand in its comment; none is
 * read back from the engine. The ledger side (top-ups, reruns, carry, the cap, rounding) is in
 * test/leave-yearly-end-2e1666ba-db.test.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  EARNED_METHODS,
  YEARLY_END_ACCRUAL_METHOD,
  a2cFirstYearGrantApplies,
  earnedCycleStart,
  earnedToDateFor,
  isEarnedMethod,
  projectExpectedEntitlement,
  resolveLeaveYearCycle,
} from '../core/leave';
import type { LeaveTypeRules, ServiceBand } from '../core/leave-compute';

const BAND: ServiceBand = { fromYears: 0, toYears: null, days: 16 };

/** The kernel as both granting paths call it, over the cycle `earnedCycleStart` resolves for `asOf`. */
const yearEnd = (p: {
  hiredOn: string;
  asOf: string;
  cycle: 'calendar' | 'anniversary';
  annualDays?: number;
  code?: string;
  override?: string | null;
  serviceEnd?: string | null;
}) =>
  earnedToDateFor({
    method: 'earned_yearly_end',
    annualDays: p.annualDays ?? 16,
    cycleStart: earnedCycleStart(p.hiredOn, p.asOf, p.cycle),
    hiredOn: p.hiredOn,
    leaveCycle: p.cycle,
    asOf: p.asOf,
    typeCode: p.code ?? 'ANNUAL',
    yearCycleOverride: p.override ?? null,
    serviceEnd: p.serviceEnd ?? null,
  });

/** The recalculation kernel, wired as its production callers wire it (override resolved by the caller). */
const project = (p: { hiredOn: string; asOf: string; override?: string | null; company?: string; rules?: LeaveTypeRules }) =>
  projectExpectedEntitlement(
    {
      hiredOn: p.hiredOn,
      leaveCycle: resolveLeaveYearCycle(p.override ?? null, p.company ?? 'calendar') ?? null,
      gradeId: null,
      companyId: 'co',
      terminatedOn: null,
    },
    'ANNUAL',
    () => 0,
    p.asOf,
    p.override ?? null,
    { accrualMethod: 'earned_yearly_end', ...p.rules },
    () => BAND,
  );

describe('earned_yearly_end is an earned method', () => {
  it('joins the earned family, so every gate that asks isEarnedMethod treats it like Monthly, Daily and Yearly', () => {
    expect(YEARLY_END_ACCRUAL_METHOD).toBe('earned_yearly_end');
    expect([...EARNED_METHODS]).toEqual(['earned_monthly', 'earned_quarterly', 'earned_daily', 'earned_yearly', 'earned_yearly_end']);
    expect(isEarnedMethod('earned_yearly_end')).toBe(true);
    // The up-front methods stay outside it: Yearly Accrual on the 1st day of the year IS leave given up front.
    for (const m of [null, 'none', 'grant_on_hire_prorated']) expect(isEarnedMethod(m)).toBe(false);
  });

  it('declines the Anniversary-to-Calendar up-front first year, like Yearly Accrual', () => {
    expect(a2cFirstYearGrantApplies('a2c', 'ANNUAL', '2026-03-15', '2026-03-15', 'earned_yearly_end')).toBe(false);
    // CONTROL: the same first year on Monthly Accrual still takes the up-front grant.
    expect(a2cFirstYearGrantApplies('a2c', 'ANNUAL', '2026-03-15', '2026-03-15', 'earned_monthly')).toBe(true);
  });
});

describe('Calendar Year — nothing before 31 December, the year on it', () => {
  it('a full year: 0 on every day to 30 December, 16 on 31 December', () => {
    for (const asOf of ['2026-01-01', '2026-06-30', '2026-12-01', '2026-12-30']) {
      expect(yearEnd({ hiredOn: '2020-03-10', asOf, cycle: 'calendar' }), asOf).toBe(0);
    }
    expect(yearEnd({ hiredOn: '2020-03-10', asOf: '2026-12-31', cycle: 'calendar' })).toBe(16);
    // The next day opens the next year, which has earned nothing yet.
    expect(yearEnd({ hiredOn: '2020-03-10', asOf: '2027-01-01', cycle: 'calendar' })).toBe(0);
  });

  it('a joiner on 15 March: the up-front path’s months-remaining share, on 31 December', () => {
    // March to December is 10 whole months (the hire month counts): 16 × 10 ÷ 12 = 13.333… → 13.33.
    expect(yearEnd({ hiredOn: '2026-03-15', asOf: '2026-12-30', cycle: 'calendar' })).toBe(0);
    expect(yearEnd({ hiredOn: '2026-03-15', asOf: '2026-12-31', cycle: 'calendar' })).toBe(13.33);
    // From year two the whole year.
    expect(yearEnd({ hiredOn: '2026-03-15', asOf: '2027-12-31', cycle: 'calendar' })).toBe(16);
  });

  it('a joiner on 1 January has a whole first year', () => {
    expect(yearEnd({ hiredOn: '2026-01-01', asOf: '2026-12-31', cycle: 'calendar' })).toBe(16);
  });

  it('a joiner on 31 December: one month remaining, 16 ÷ 12 = 1.33, credited that same day', () => {
    expect(yearEnd({ hiredOn: '2026-12-31', asOf: '2026-12-31', cycle: 'calendar' })).toBe(1.33);
  });

  it('nothing before the hire date', () => {
    expect(yearEnd({ hiredOn: '2027-01-05', asOf: '2026-12-31', cycle: 'calendar' })).toBe(0);
  });

  it('a 29 February joiner in a leap year: March to December plus February is 11 months, 16 × 11 ÷ 12 = 14.67', () => {
    expect(yearEnd({ hiredOn: '2028-02-29', asOf: '2028-12-30', cycle: 'calendar' })).toBe(0);
    expect(yearEnd({ hiredOn: '2028-02-29', asOf: '2028-12-31', cycle: 'calendar' })).toBe(14.67);
  });

  it('Anniversary to Calendar: the a2c part-year, credited on 31 December instead of up front', () => {
    // 15 March to 31 December inclusive is 17 + 30 + 31 + 30 + 31 + 31 + 30 + 31 + 30 + 31 = 292 days:
    // 16 ÷ 365 × 292 = 12.80.
    expect(yearEnd({ hiredOn: '2026-03-15', asOf: '2026-12-30', cycle: 'calendar', override: 'a2c' })).toBe(0);
    expect(yearEnd({ hiredOn: '2026-03-15', asOf: '2026-12-31', cycle: 'calendar', override: 'a2c' })).toBe(12.8);
    // A first-year leaver on 30 June: 17 + 30 + 31 + 30 = 108 days, 16 ÷ 365 × 108 = 4.734… → 4.73.
    expect(
      yearEnd({ hiredOn: '2026-03-15', asOf: '2026-12-31', cycle: 'calendar', override: 'a2c', serviceEnd: '2026-06-30' }),
    ).toBe(4.73);
  });

  it('a type that is not ANNUAL by code is shaped as the up-front path shapes it: in full', () => {
    expect(yearEnd({ hiredOn: '2026-03-15', asOf: '2026-12-31', cycle: 'calendar', code: 'AL' })).toBe(16);
  });

  it('a fraction of a day is kept to two decimals, before any rounding rule', () => {
    // 14.5 days, joined 1 April: 9 months, 14.5 × 9 ÷ 12 = 10.875 → 10.88.
    expect(yearEnd({ hiredOn: '2026-04-01', asOf: '2026-12-31', cycle: 'calendar', annualDays: 14.5 })).toBe(10.88);
    expect(yearEnd({ hiredOn: '2026-04-01', asOf: '2026-12-31', cycle: 'calendar', annualDays: 0 })).toBe(0);
  });
});

describe('Anniversary Year — the cycle opens on the 1st of the hire month and ends the day before', () => {
  it('hired 15 June 2025: the cycle runs 1 June 2025 to 31 May 2026, credited in full on 31 May', () => {
    expect(earnedCycleStart('2025-06-15', '2026-05-31', 'anniversary')).toBe('2025-06-01');
    expect(yearEnd({ hiredOn: '2025-06-15', asOf: '2026-05-30', cycle: 'anniversary' })).toBe(0);
    expect(yearEnd({ hiredOn: '2025-06-15', asOf: '2026-05-31', cycle: 'anniversary' })).toBe(16);
    // 1 June 2026 opens the second cycle, which earns nothing until 31 May 2027.
    expect(yearEnd({ hiredOn: '2025-06-15', asOf: '2026-06-01', cycle: 'anniversary' })).toBe(0);
    expect(yearEnd({ hiredOn: '2025-06-15', asOf: '2027-05-31', cycle: 'anniversary' })).toBe(16);
  });

  it('hired 29 February 2028: cycles end on 31 January (2029, then 2030)', () => {
    expect(yearEnd({ hiredOn: '2028-02-29', asOf: '2029-01-30', cycle: 'anniversary' })).toBe(0);
    expect(yearEnd({ hiredOn: '2028-02-29', asOf: '2029-01-31', cycle: 'anniversary' })).toBe(16);
    expect(yearEnd({ hiredOn: '2028-02-29', asOf: '2029-02-28', cycle: 'anniversary' })).toBe(0);
    expect(yearEnd({ hiredOn: '2028-02-29', asOf: '2030-01-31', cycle: 'anniversary' })).toBe(16);
  });
});

describe('the recalculation kernel projects the same figure', () => {
  it('Calendar Year, a full year and a March joiner, on both sides of 31 December', () => {
    expect(project({ hiredOn: '2020-03-10', asOf: '2026-12-30' })!.expected).toBe(0);
    expect(project({ hiredOn: '2020-03-10', asOf: '2026-12-31' })!.expected).toBe(16);
    expect(project({ hiredOn: '2026-03-15', asOf: '2026-12-31' })!.expected).toBe(13.33);
    expect(project({ hiredOn: '2026-03-15', asOf: '2026-12-31' })!.windowStart).toBe('2026-01-01');
  });

  it('Anniversary Year, with the window on the hire month', () => {
    const p = project({ hiredOn: '2025-06-15', asOf: '2026-05-31', override: 'a2a' })!;
    expect(p.expected).toBe(16);
    expect(p.windowStart).toBe('2025-06-01');
    expect(project({ hiredOn: '2025-06-15', asOf: '2026-05-30', override: 'a2a' })!.expected).toBe(0);
  });

  it('Anniversary to Calendar, the hire year: 12.80 on 31 December, 0 before it', () => {
    expect(project({ hiredOn: '2026-03-15', asOf: '2026-12-30', override: 'a2c' })!.expected).toBe(0);
    expect(project({ hiredOn: '2026-03-15', asOf: '2026-12-31', override: 'a2c' })!.expected).toBe(12.8);
  });

  it('the Earned to Date rounding rule (rounding_*) rounds the credited figure', () => {
    // 13.33 rounded up is 14; down is 13.
    expect(project({ hiredOn: '2026-03-15', asOf: '2026-12-31', rules: { roundingMethod: 'up' } })!.expected).toBe(14);
    expect(project({ hiredOn: '2026-03-15', asOf: '2026-12-31', rules: { roundingMethod: 'down' } })!.expected).toBe(13);
  });
});
