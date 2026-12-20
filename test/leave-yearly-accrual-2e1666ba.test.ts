/**
 * 2e1666ba Part 2 — YEARLY ACCRUAL, the arithmetic, with no database.
 *
 * The approved meaning: "the year's entitlement is credited once the employee completes each full year of
 * service, on their joining anniversary. Nothing is credited before the first anniversary." Annual Leave
 * only; the same rounding, carry-forward and Maximum Balance rules as Monthly and Daily Accrual; credited by
 * the existing Run Earned Accrual and kept right by the existing recalculation.
 *
 * Both granting paths reach the figure through ONE kernel, `earnedToDateFor`: the accrual sweep credits it and
 * `projectExpectedEntitlement` projects it. This file pins that kernel on every Leave Cycle the type can use,
 * the 29 February joiner, the Anniversary-to-Calendar first year Yearly Accrual declines, and Daily Accrual's
 * leap-year divisor (which this item must leave exactly as it was). The ledger side — top-ups, reruns, carry
 * and the cap through the real engine — is in test/leave-yearly-accrual-2e1666ba-db.test.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  EARNED_METHODS,
  YEARLY_ACCRUAL_METHOD,
  a2cFirstYearGrantApplies,
  completedServiceYearsBetween,
  displayEntitlementFor,
  earnedAccrualStart,
  earnedCycleStart,
  earnedToDateFor,
  isA2cFirstYear,
  isEarnedMethod,
  joiningAnniversary,
  projectExpectedEntitlement,
  resolveLeaveYearCycle,
} from '../core/leave';
import type { LeaveTypeRules, ServiceBand } from '../core/leave-compute';

const BAND: ServiceBand = { fromYears: 0, toYears: null, days: 16 };
const floor = () => 0;

/** The kernel as both granting paths call it, over the cycle `earnedCycleStart` resolves for `asOf`. */
const yearly = (hiredOn: string, asOf: string, cycle: 'calendar' | 'anniversary', annualDays = 16) =>
  earnedToDateFor({
    method: 'earned_yearly',
    annualDays,
    cycleStart: earnedCycleStart(hiredOn, asOf, cycle),
    hiredOn,
    leaveCycle: cycle,
    asOf,
  });

/** The recalculation kernel, wired as its production callers wire it (override resolved by the caller). */
const project = (p: { hiredOn: string; asOf: string; override?: string | null; company?: string; rules?: LeaveTypeRules; code?: string }) =>
  projectExpectedEntitlement(
    {
      hiredOn: p.hiredOn,
      leaveCycle: resolveLeaveYearCycle(p.override ?? null, p.company ?? 'calendar') ?? null,
      gradeId: null,
      companyId: 'co',
      terminatedOn: null,
    },
    p.code ?? 'ANNUAL',
    floor,
    p.asOf,
    p.override ?? null,
    { accrualMethod: 'earned_yearly', ...p.rules },
    () => BAND,
  );

describe('2e1666ba Part 2 · Yearly Accrual is an earned method, stored as earned_yearly', () => {
  it('joins the earned family, so every gate that asks isEarnedMethod treats it like Monthly and Daily', () => {
    expect(YEARLY_ACCRUAL_METHOD).toBe('earned_yearly');
    expect(EARNED_METHODS).toContain('earned_yearly');
    expect(isEarnedMethod('earned_yearly')).toBe(true);
    // The family's other members are unchanged; rev 4 appends Yearly Accrual on the last day of the year
    // ('earned_yearly_end', pinned in test/leave-yearly-end-2e1666ba.test.ts).
    expect([...EARNED_METHODS].filter((m) => m !== 'earned_yearly')).toEqual([
      'earned_monthly',
      'earned_quarterly',
      'earned_daily',
      'earned_yearly_end',
    ]);
  });
});

describe('2e1666ba Part 2 · the joining anniversary and completed years of service', () => {
  it('an anniversary is the hire day in each later year; a 29 February joiner completes on 28 February', () => {
    expect(joiningAnniversary('2025-06-15', 2026)).toBe('2026-06-15');
    expect(joiningAnniversary('2028-02-29', 2029)).toBe('2029-02-28');
    expect(joiningAnniversary('2028-02-29', 2032)).toBe('2032-02-29');
    expect(joiningAnniversary('2024-01-31', 2025)).toBe('2025-01-31');
  });

  it('the hire date completes nothing; each anniversary completes one year', () => {
    expect(completedServiceYearsBetween('2025-06-15', '2025-01-01', '2025-12-31')).toBe(0);
    expect(completedServiceYearsBetween('2025-06-15', '2026-01-01', '2026-06-14')).toBe(0);
    expect(completedServiceYearsBetween('2025-06-15', '2026-01-01', '2026-06-15')).toBe(1);
    expect(completedServiceYearsBetween('2025-06-15', '2026-01-01', '2028-12-31')).toBe(3);
    expect(completedServiceYearsBetween('2025-06-15', '2026-07-01', '2026-06-30')).toBe(0); // empty window
  });
});

describe('2e1666ba Part 2 · nothing before the first anniversary, the full entitlement on each one', () => {
  it('calendar cycle: 0 until the first anniversary, 16 on it, and 16 again on the next year\'s', () => {
    const hired = '2025-06-15';
    // The hire year: no year of service completed, so nothing — on every day of it.
    for (const asOf of ['2025-06-15', '2025-06-16', '2025-09-30', '2025-12-31']) {
      expect(yearly(hired, asOf, 'calendar'), asOf).toBe(0);
    }
    // 2026: still nothing the day before the anniversary, the year's entitlement on it, and no more after.
    expect(yearly(hired, '2026-01-01', 'calendar')).toBe(0);
    expect(yearly(hired, '2026-06-14', 'calendar')).toBe(0);
    expect(yearly(hired, '2026-06-15', 'calendar')).toBe(16);
    expect(yearly(hired, '2026-12-31', 'calendar')).toBe(16);
    // 2027: a new leave cycle opens with nothing earned in it, and the second anniversary credits a full year.
    expect(yearly(hired, '2027-06-14', 'calendar')).toBe(0);
    expect(yearly(hired, '2027-06-15', 'calendar')).toBe(16);
  });

  it('anniversary cycle: the cycle opens on the hire month and the anniversary credits the year', () => {
    const hired = '2025-06-15';
    expect(earnedCycleStart(hired, '2026-06-15', 'anniversary')).toBe('2026-06-01');
    expect(yearly(hired, '2025-12-31', 'anniversary')).toBe(0);
    expect(yearly(hired, '2026-05-31', 'anniversary')).toBe(0); // last day of the first cycle: not yet a year
    expect(yearly(hired, '2026-06-01', 'anniversary')).toBe(0); // new cycle, anniversary not reached
    expect(yearly(hired, '2026-06-14', 'anniversary')).toBe(0);
    expect(yearly(hired, '2026-06-15', 'anniversary')).toBe(16);
    expect(yearly(hired, '2027-05-31', 'anniversary')).toBe(16);
    expect(yearly(hired, '2027-06-15', 'anniversary')).toBe(16);
  });

  it('a long-serving employee: each calendar year credits on that year\'s anniversary, never twice', () => {
    expect(yearly('2019-03-10', '2026-03-09', 'calendar')).toBe(0);
    expect(yearly('2019-03-10', '2026-03-10', 'calendar')).toBe(16);
    expect(yearly('2019-03-10', '2026-12-31', 'calendar')).toBe(16);
  });

  it('a 29 February joiner is credited on 28 February in an ordinary year and 29 February in a leap one', () => {
    expect(yearly('2028-02-29', '2028-12-31', 'calendar')).toBe(0);
    expect(yearly('2028-02-29', '2029-02-27', 'calendar')).toBe(0);
    expect(yearly('2028-02-29', '2029-02-28', 'calendar')).toBe(16);
    expect(yearly('2028-02-29', '2032-02-28', 'calendar')).toBe(0);
    expect(yearly('2028-02-29', '2032-02-29', 'calendar')).toBe(16);
  });

  it('the earned-from date it reports is the hire date for a calendar joiner, as for Daily Accrual', () => {
    expect(earnedAccrualStart({ method: 'earned_yearly', cycleStart: '2026-01-01', hiredOn: '2026-07-23', leaveCycle: 'calendar' })).toBe('2026-07-23');
    expect(earnedAccrualStart({ method: 'earned_yearly', cycleStart: '2026-01-01', hiredOn: '2019-03-10', leaveCycle: 'calendar' })).toBe('2026-01-01');
  });
});

describe('2e1666ba Part 2 · the recalculation kernel projects the same figure, rounded and capped', () => {
  it('projects 0 before the first anniversary and 16 on it, on Company default, Calendar Year and Anniversary Year', () => {
    for (const cycle of [
      { override: null, company: 'calendar' },
      { override: 'c2c', company: 'anniversary' },
      { override: 'a2a', company: 'calendar' },
      { override: null, company: 'anniversary' },
    ]) {
      const label = `${cycle.override ?? 'default'}/${cycle.company}`;
      expect(project({ hiredOn: '2025-06-15', asOf: '2025-12-31', ...cycle })!.expected, label).toBe(0);
      expect(project({ hiredOn: '2025-06-15', asOf: '2026-06-14', ...cycle })!.expected, label).toBe(0);
      expect(project({ hiredOn: '2025-06-15', asOf: '2026-06-15', ...cycle })!.expected, label).toBe(16);
    }
  });

  it('applies the type\'s rounding, then its Maximum Balance — the same order as every granting engine', () => {
    const band = (days: number) => () => ({ ...BAND, days });
    const proj = (rules: LeaveTypeRules, days: number) =>
      projectExpectedEntitlement(
        { hiredOn: '2025-06-15', leaveCycle: 'calendar', gradeId: null, companyId: 'co', terminatedOn: null },
        'ANNUAL', floor, '2026-06-15', null, { accrualMethod: 'earned_yearly', ...rules }, band(days),
      )!.expected;
    expect(proj({}, 14.5)).toBe(14.5);
    expect(proj({ roundingMethod: 'up' }, 14.5)).toBe(15);
    expect(proj({ roundingMethod: 'down' }, 14.5)).toBe(14);
    expect(proj({ maxBalanceDays: 10 }, 16)).toBe(10);
    expect(proj({ roundingMethod: 'up', maxBalanceDays: 10 }, 14.5)).toBe(10);
  });

  it('Anniversary to Calendar: Yearly Accrual declines the hire-year up-front grant — nothing before the first anniversary', () => {
    // Every other method keeps the a2c first year exactly as it was (the golden pins Monthly and Daily).
    expect(isA2cFirstYear('a2c', 'ANNUAL', '2026-07-23', '2026-12-31')).toBe(true);
    expect(a2cFirstYearGrantApplies('a2c', 'ANNUAL', '2026-07-23', '2026-12-31', 'earned_monthly')).toBe(true);
    expect(a2cFirstYearGrantApplies('a2c', 'ANNUAL', '2026-07-23', '2026-12-31', 'earned_daily')).toBe(true);
    expect(a2cFirstYearGrantApplies('a2c', 'ANNUAL', '2026-07-23', '2026-12-31', 'grant_on_hire_prorated')).toBe(true);
    expect(a2cFirstYearGrantApplies('a2c', 'ANNUAL', '2026-07-23', '2026-12-31', 'earned_yearly')).toBe(false);
    // And the projection: 0 in the hire year, the full year on the first anniversary, calendar windows.
    const a2c = (asOf: string) => project({ hiredOn: '2026-07-23', asOf, override: 'a2c', company: 'anniversary' })!;
    expect(a2c('2026-12-31').expected).toBe(0);
    expect(a2c('2026-12-31').windowStart).toBe('2026-01-01');
    expect(a2c('2027-07-22').expected).toBe(0);
    expect(a2c('2027-07-23').expected).toBe(16);
    expect(a2c('2027-07-23').windowEnd).toBe('2027-12-31');
    // The same type on Monthly Accrual still gets its a2c part-year up front: 16 × 162/365 = 7.10.
    const monthly = projectExpectedEntitlement(
      { hiredOn: '2026-07-23', leaveCycle: 'calendar', gradeId: null, companyId: 'co', terminatedOn: null },
      'ANNUAL', floor, '2026-12-31', 'a2c', { accrualMethod: 'earned_monthly' }, () => BAND,
    )!;
    expect(monthly.expected).toBe(7.1);
  });

  it('a type that is not Annual Leave is projected the same (the sweep, not the kernel, keeps it Annual-only)', () => {
    expect(project({ hiredOn: '2025-06-15', asOf: '2026-06-15', code: 'MARRIAGE' })!.expected).toBe(16);
  });
});

describe('2e1666ba Part 2 · the displayed Entitlement column is never prorated for Yearly Accrual', () => {
  it('a hire-year joiner sees the year\'s 16 days (credited whole on the anniversary), not a part-year share', () => {
    const base = { type: { role: 'annual', code: 'AL' }, annualEntitlementDays: 16, hiredOn: '2026-07-23', cycleStart: '2026-01-01', asOf: '2026-12-31' };
    const yearlyView = displayEntitlementFor({ ...base, method: 'earned_yearly' });
    expect(yearlyView.prorated).toBe(false);
    expect(yearlyView.displayEntitlementDays).toBe(16);
    // Every other method keeps its proration exactly (16 × 162/365 = 7.10), with or without the new argument.
    expect(displayEntitlementFor({ ...base, method: 'earned_monthly' }).displayEntitlementDays).toBe(7.1);
    expect(displayEntitlementFor(base).displayEntitlementDays).toBe(7.1);
  });
});

describe('2e1666ba · Daily Accrual\'s leap-year rule is unchanged', () => {
  const daily = (cycleStart: string, hiredOn: string, asOf: string, leaveCycle = 'calendar') =>
    earnedToDateFor({ method: 'earned_daily', annualDays: 16, cycleStart, hiredOn, leaveCycle, asOf });

  it('divides by 366 across 2028 and a full 2028 gives exactly the entitlement', () => {
    expect(daily('2028-01-01', '2020-01-01', '2028-12-31')).toBe(16);
    expect(daily('2028-01-01', '2020-01-01', '2028-02-29')).toBe(Math.round(((16 / 366) * 60) * 100) / 100); // 2.62
    expect(daily('2028-01-01', '2020-01-01', '2028-02-29')).toBe(2.62);
    expect(daily('2028-01-01', '2020-01-01', '2028-12-30')).toBe(15.96); // 16/366 × 365
    // Day 182 is 30 June in 2028 and 1 July in 2026: the same elapsed days, a smaller slice in the leap year.
    expect(daily('2028-01-01', '2020-01-01', '2028-06-30')).toBe(7.96); // 16/366 × 182
    expect(daily('2026-01-01', '2020-01-01', '2026-07-01')).toBe(7.98); // 16/365 × 182
    expect(daily('2026-01-01', '2020-01-01', '2026-12-31')).toBe(16);
  });

  it('an anniversary cycle that spans 29 February 2028 is 366 days long and still sums to the entitlement', () => {
    // Cycle 1 June 2027 – 31 May 2028 contains 29 Feb 2028.
    expect(daily('2027-06-01', '2020-06-10', '2028-05-31', 'anniversary')).toBe(16);
    expect(daily('2027-06-01', '2020-06-10', '2028-05-30', 'anniversary')).toBe(15.96); // 16/366 × 365
  });
});
