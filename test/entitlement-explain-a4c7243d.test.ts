/**
 * a4c7243d stage 3 — Earned to Date explains itself, from the accrual kernel's own figures. No database.
 *
 * The working the drawer prints ("20.00 ÷ 365 × 91 days = 4.99") is the operands of `earnedToDateFor`'s own
 * branch (`earnedDailyWorking` / `earnedPeriodWorking`), and the "next credit" date is found by asking the same
 * kernel day by day (`earnedByRuleAt`). Expected values here are written out by hand from the reporter's
 * examples, never computed by the code under test.
 */
import { describe, expect, it } from 'vitest';
import {
  earnedByRuleAt,
  earnedDailyWorking,
  earnedPeriodWorking,
  earnedToDateFor,
  type EarnedToDateInput,
} from '@/core/leave';
import { earnedToDateExplanation } from '@/lib/earned-to-date-explain';

const none = { method: 'none' as const };

const daily = (over: Partial<EarnedToDateInput> = {}): EarnedToDateInput => ({
  method: 'earned_daily',
  annualDays: 20,
  cycleStart: '2026-01-01',
  hiredOn: '2026-04-01',
  leaveCycle: 'calendar',
  asOf: '2026-06-30',
  ...over,
});

describe('a4c7243d stage 3 — the daily working is the kernel’s own', () => {
  it('reporter test 4: a 1 April joiner on 30 June 2026 has 20 ÷ 365 × 91 days = 4.99', () => {
    const w = earnedDailyWorking({ cycleStart: '2026-01-01', hiredOn: '2026-04-01', leaveCycle: 'calendar', asOf: '2026-06-30' });
    expect(w).toEqual({ from: '2026-04-01', yearDays: 365, serviceDays: 91 });
    expect(earnedToDateFor(daily())).toBe(4.99);
    const r = earnedByRuleAt(daily(), none);
    expect(r).toEqual({ raw: 4.99, figure: 4.99, nextChangeOn: '2026-07-01' });
  });

  it('reporter test 6: a leap year divides by 366', () => {
    const w = earnedDailyWorking({ cycleStart: '2028-01-01', hiredOn: '2020-01-01', leaveCycle: 'calendar', asOf: '2028-12-31' });
    expect(w.yearDays).toBe(366);
    expect(w.serviceDays).toBe(366);
    expect(earnedToDateFor(daily({ cycleStart: '2028-01-01', hiredOn: '2020-01-01', asOf: '2028-07-01' }))).toBe(10.0);
  });

  it('the rounding is the engine’s Earned to Date rounding, applied after the kernel', () => {
    const r = earnedByRuleAt(daily(), { method: 'up' });
    expect(r.raw).toBe(4.99);
    expect(r.figure).toBe(5);
    // Rounded up, the figure next grows when the raw figure passes 5.00: 20 ÷ 365 × 92 = 5.04 on 1 July.
    expect(r.nextChangeOn).toBe('2026-07-01');
    const down = earnedByRuleAt(daily(), { method: 'down' });
    expect(down.figure).toBe(4);
    // Down: it next grows when the raw figure reaches 5.00 — 20 ÷ 365 × 92 = 5.04 on 1 July.
    expect(down.nextChangeOn).toBe('2026-07-01');
  });

  it('a full year has nothing more to earn: no next credit', () => {
    const r = earnedByRuleAt(daily({ hiredOn: '2020-01-01', asOf: '2026-12-31' }), none);
    expect(r.figure).toBe(20);
    expect(r.nextChangeOn).toBeNull();
  });
});

describe('a4c7243d stage 3 — monthly, quarterly, yearly and year-end each give their own rule', () => {
  const monthly = (over: Partial<EarnedToDateInput> = {}): EarnedToDateInput =>
    daily({ method: 'earned_monthly', hiredOn: '2020-01-01', accrualDay: 15, asOf: '2026-06-10', ...over });

  it('monthly before the credit day: June is not yet earned, and the next credit is 15 June', () => {
    const w = earnedPeriodWorking({ method: 'earned_monthly', accrualDay: 15, cycleStart: '2026-01-01', hiredOn: '2020-01-01', leaveCycle: 'calendar', asOf: '2026-06-10' });
    expect(w).toEqual({ from: '2026-01-01', totalPeriods: 12, periods: 5, creditDay: 15 });
    const r = earnedByRuleAt(monthly(), none);
    expect(r.raw).toBe(8.33); // 20 ÷ 12 × 5
    expect(r.nextChangeOn).toBe('2026-06-15');
  });

  it('quarterly counts quarters', () => {
    const w = earnedPeriodWorking({ method: 'earned_quarterly', cycleStart: '2026-01-01', hiredOn: '2020-01-01', leaveCycle: 'calendar', asOf: '2026-05-20' });
    expect(w.totalPeriods).toBe(4);
    expect(w.periods).toBe(2);
    expect(earnedByRuleAt(monthly({ method: 'earned_quarterly', accrualDay: null, asOf: '2026-05-20' }), none)).toEqual({ raw: 10, figure: 10, nextChangeOn: '2026-07-01' });
  });

  it('year-end earns nothing until the leave year’s last day, which is the next credit', () => {
    const r = earnedByRuleAt(daily({ method: 'earned_yearly_end', hiredOn: '2020-01-01', asOf: '2026-06-30' }), none);
    expect(r).toEqual({ raw: 0, figure: 0, nextChangeOn: '2026-12-31' });
  });

  it('yearly earns the year on the service anniversary', () => {
    const r = earnedByRuleAt(daily({ method: 'earned_yearly', hiredOn: '2020-09-15', asOf: '2026-06-30' }), none);
    expect(r).toEqual({ raw: 0, figure: 0, nextChangeOn: '2026-09-15' });
  });
});

describe('a4c7243d stage 3 — the explanation reads the read’s node and adds nothing', () => {
  const node = {
    asOf: '2026-06-30',
    annualDays: 20,
    raw: 4.99,
    figure: 4.99,
    nextChangeOn: '2026-07-01',
    maxBalanceDays: null,
    daily: { from: '2026-04-01', yearDays: 365, serviceDays: 91 },
    periods: null,
  };

  it('daily: the working and earned vs credited', () => {
    const e = earnedToDateExplanation('earned_daily', node, 3.33);
    expect(e?.working).toEqual({ kind: 'daily', annual: 20, yearDays: 365, serviceDays: 91, from: '2026-04-01', result: 4.99 });
    expect(e).toMatchObject({ earnedByRule: 4.99, credited: 3.33, differs: true, nextCreditOn: '2026-07-01', roundedTo: null });
  });

  it('equal figures do not differ; a rounded figure is named', () => {
    const e = earnedToDateExplanation('earned_daily', { ...node, figure: 5 }, 5);
    expect(e?.differs).toBe(false);
    expect(e?.roundedTo).toBe(5);
  });

  it('up front, no node, or a method without its working: nothing to explain', () => {
    expect(earnedToDateExplanation('up_front', node, 0)).toBeNull();
    expect(earnedToDateExplanation('earned_daily', null, 0)).toBeNull();
    expect(earnedToDateExplanation('earned_daily', undefined, 0)).toBeNull();
    expect(earnedToDateExplanation('earned_monthly', node, 0)).toBeNull();
  });
});

/**
 * a4c7243d stage 3 — THE MID-YEAR LEAVER, READ ONLY. The plan says: test first, and if earning carries on past the
 * last day of service, stopping it is a calculation change that needs the Stage 2 comparison and sign-off.
 *
 * ⚠️ THESE ASSERTIONS DOCUMENT CURRENT BEHAVIOUR, AND IT OVER-EARNS. `earnedToDateFor` takes `serviceEnd` but only
 * the year-end method (through `hireYearGrantDays`) reads it; the daily and monthly branches count to `asOf`, and
 * `accrueEarnedLeave` keeps an employment terminated inside the year in scope. So a leaver whose last day is
 * 30 June 2026 is still earned the whole year by 31 December. The figures a capped rule would give are written
 * beside them. When the leaver fix is approved and built, flip these to the capped figures.
 */
describe('a4c7243d stage 3 — a mid-year leaver on daily and monthly earning (documents current behaviour)', () => {
  const leaver = { hiredOn: '2020-01-01', serviceEnd: '2026-06-30', asOf: '2026-12-31' };

  it('daily: earns 20.00 for the year, not 20 ÷ 365 × 181 = 9.92 to the last day', () => {
    const figure = earnedToDateFor(daily({ ...leaver }));
    expect(figure).toBe(20); // CURRENT BEHAVIOUR (over-earns). Capped at the last day of service it would be 9.92.
    expect(figure).toBeGreaterThan(9.92);
  });

  it('monthly: earns 12 months (20.00), not the 6 months to June (10.00)', () => {
    const figure = earnedToDateFor(daily({ method: 'earned_monthly', ...leaver }));
    expect(figure).toBe(20); // CURRENT BEHAVIOUR (over-earns). Capped at the last day of service it would be 10.00.
    expect(figure).toBeGreaterThan(10);
  });

  it('year-end already stops at the last day for a joiner-leaver (the case the stop is in place for)', () => {
    // Hired 1 Apr 2026, left 30 Jun 2026: ANNUAL year-end credits the up-front share, which `hireYearGrantDays`
    // caps at the last day of service. Shown for contrast with the two methods above.
    const figure = earnedToDateFor(daily({ method: 'earned_yearly_end', typeCode: 'ANNUAL', hiredOn: '2026-04-01', serviceEnd: '2026-06-30', asOf: '2026-12-31' }));
    expect(figure).toBeLessThan(20);
  });
});
