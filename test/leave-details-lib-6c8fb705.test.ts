/** 6c8fb705 — the pure rules of Mine > Leave Details (lib/leave-details.ts): the leave year as dates, the sum that ends on
 * Available, the order of credits and the length of a list. The figures themselves come from the balance calculation and are
 * proved against a database in test/leave-details-6c8fb705.test.ts. */
import { describe, expect, it } from 'vitest';
import { earnedCycleStart, leaveCycleEnd, resolveLeaveYearCycle } from '../core/leave';
import {
  byUsefulness, leaveBalanceLine, leaveCyclePeriod, leaveRecordsShown, replacementBalanceLine, spacedRange,
  type LeaveBalanceFigures, type ReplacementTotals,
} from '../lib/leave-details';

/** The period the page prints, from the calculation's own leave-year functions. */
const period = (hiredOn: string, asOf: string, override: string | null, company: string | null = 'calendar') => {
  const cycleStart = earnedCycleStart(hiredOn, asOf, resolveLeaveYearCycle(override, company));
  const p = leaveCyclePeriod({ cycleStart, cycleEnd: leaveCycleEnd(cycleStart), hiredOn, event: null });
  return p?.kind === 'range' ? spacedRange(p.start, p.end) : p;
};

describe('the leave cycle period', () => {
  it('is the calendar year, the anniversary year from the first of the joining month, or the first year from the join date', () => {
    expect(period('2020-01-01', '2026-12-23', null)).toBe('01 Jan 2026 – 31 Dec 2026');
    expect(period('2023-03-15', '2026-12-23', 'a2a')).toBe('01 Mar 2026 – 28 Feb 2027');
    expect(period('2023-03-15', '2026-12-23', null, 'anniversary')).toBe('01 Mar 2026 – 28 Feb 2027');
    expect(period('2023-03-15', '2026-02-28', 'a2a'), 'before this year’s anniversary').toBe('01 Mar 2025 – 28 Feb 2026');
    expect(period('2023-03-15', '2028-02-10', 'a2a'), 'the end is 29 February in a leap year').toBe('01 Mar 2027 – 29 Feb 2028');
    expect(period('2026-03-15', '2026-12-23', 'a2c'), 'Anniversary to Calendar, first year').toBe('15 Mar 2026 – 31 Dec 2026');
    expect(period('2025-03-15', '2026-12-23', 'a2c'), 'Anniversary to Calendar, second year').toBe('01 Jan 2026 – 31 Dec 2026');
    expect(period('2026-03-15', '2026-12-23', 'a2a'), 'joined in the middle of the month').toBe('15 Mar 2026 – 28 Feb 2027');
    expect(period('2024-02-29', '2024-06-01', 'c2c'), 'joined on 29 February').toBe('29 Feb 2024 – 31 Dec 2024');
    expect(period('2020-01-01', '2024-12-31', null), 'an earlier year').toBe('01 Jan 2024 – 31 Dec 2024');
  });

  it('is not a year for leave given per event, and nothing when no leave year is known', () => {
    const event = { perEvent: 3, maxEvents: 1, maxTotalDays: null };
    expect(leaveCyclePeriod({ cycleStart: '2026-01-01', cycleEnd: '2026-12-31', hiredOn: '2020-01-01', event })).toEqual({ kind: 'event', ...event });
    expect(leaveCyclePeriod({ cycleStart: null, cycleEnd: null, hiredOn: '2020-01-01', event: null })).toBeNull();
    // A date before the person joined keeps the calculation's own year.
    expect(leaveCyclePeriod({ cycleStart: '2024-01-01', cycleEnd: '2024-12-31', hiredOn: '2026-03-15', event: null })).toEqual({ kind: 'range', start: '2024-01-01', end: '2024-12-31' });
  });
});

const figures = (over: Partial<Omit<LeaveBalanceFigures, 'exact'>> & { exact?: Partial<LeaveBalanceFigures['exact']> } = {}): LeaveBalanceFigures => ({
  ytdEntitled: 14, broughtForward: 5, adjustment: 1, taken: 9, share: 0, pending: 1, pendingShare: 0, available: 10, unpaidDays: 0, withoutBalanceDays: 0, ...over,
  exact: { broughtForward: 5, currentYearEntitlement: 14, takenThisCycle: 9, forfeitedThisCycle: 0, ...over.exact },
});
const parts = (line: ReturnType<typeof leaveBalanceLine>) => line.terms.map((t) => [t.key, t.days]);
const adds = (line: ReturnType<typeof leaveBalanceLine>) => Math.round(line.terms.reduce((n, t) => n + t.days, 0) * 100) / 100;

describe('how the figures add up', () => {
  it('names only the parts there are', () => {
    const line = leaveBalanceLine(figures());
    expect(parts(line)).toEqual([['earned', 19], ['adjustment', 1], ['taken', -9], ['pending', -1]]);
    expect([adds(line), line.available, line.unexplained]).toEqual([10, 10, 0]);
    expect(parts(leaveBalanceLine(figures({ ytdEntitled: 0, broughtForward: 0, adjustment: 0, taken: 0, pending: 0, available: 0, exact: { broughtForward: 0, currentYearEntitlement: 0, takenThisCycle: 0 } })))).toEqual([['earned', 0]]);
  });

  it('explains rounding, brought-forward days not kept, unpaid days, earlier years and days used by another leave type', () => {
    // 11.18 earned shows as 11.00; 7 came in from last year and 5 were kept; of 9 taken, 2 were unpaid and 3 in an earlier year.
    const line = leaveBalanceLine(figures({
      ytdEntitled: 11, taken: 9, share: 2, unpaidDays: 2, pendingShare: 0.5, available: 11.18 + 7 - 2 + 1 - 6 - 1 - 0.5,
      exact: { broughtForward: 7, currentYearEntitlement: 11.18, takenThisCycle: 6, forfeitedThisCycle: 2 },
    }));
    expect(parts(line)).toEqual([
      ['earned', 16], ['adjustment', 1], ['rounding', 0.18], ['taken', -9], ['share', -2], ['unpaid', 2], ['earlierYears', 3], ['pending', -1], ['pendingShare', -0.5],
    ]);
    expect([adds(line), line.unexplained]).toEqual([9.68, 0]);
    // The rest of last year was over the limit but has not been taken off yet, or was taken off without a record this year.
    expect(parts(leaveBalanceLine(figures({ available: 12, exact: { broughtForward: 7 } })))).toContainEqual(['broughtForward', 2]);
    expect(parts(leaveBalanceLine(figures({ available: 8, exact: { broughtForward: 7, forfeitedThisCycle: 4 } })))).toContainEqual(['forfeited', -2]);
  });

  // d5444f97 — paid days that asked no balance are in Taken, and are given back under their own name, apart from unpaid ones.
  it('names the paid days that needed no balance apart from the unpaid ones', () => {
    const line = leaveBalanceLine(figures({ taken: 12, unpaidDays: 1, withoutBalanceDays: 2 }));
    expect(parts(line)).toEqual([['earned', 19], ['adjustment', 1], ['taken', -12], ['unpaid', 1], ['withoutBalance', 2], ['pending', -1]]);
    expect([adds(line), line.unexplained]).toEqual([10, 0]);
  });

  it('shows what it cannot name as other changes, and never forces the total', () => {
    const line = leaveBalanceLine(figures({ available: 12.5 }));
    expect(parts(line).at(-1)).toEqual(['other', 2.5]);
    expect([adds(line), line.unexplained]).toEqual([12.5, 2.5]);
  });

  it('adds up Replacement Leave by what each entry was', () => {
    const totals: ReplacementTotals = { approved: 4.62, used: -1.5, expired: -0.5, paidOut: -0.25, reversed: -0.37, adjustment: 0, other: 0 };
    const line = replacementBalanceLine(totals, { pending: 0, pendingShare: 0, available: 2 });
    expect(parts(line)).toEqual([['approved', 4.62], ['used', -1.5], ['expired', -0.5], ['paidOut', -0.25], ['reversed', -0.37]]);
    expect([adds(line), line.unexplained]).toEqual([2, 0]);
    const more = replacementBalanceLine({ ...totals, adjustment: 1, other: -0.25 }, { pending: 0.5, pendingShare: 0, available: 2.25 });
    expect(parts(more).slice(-3)).toEqual([['adjustment', 1], ['pending', -0.5], ['other', -0.25]]);
    expect(more.unexplained, 'an entry of another kind is known, so nothing is unexplained').toBe(0);
  });
});

it('credits that can still be used come first, the one that expires soonest on top', () => {
  const credit = (accrualId: string, workedDate: string, expiresOn: string, status: Parameters<typeof byUsefulness>[0]['status']) => ({ accrualId, workedDate, expiresOn, status });
  const list = [
    credit('used', '2026-05-01', '2026-08-01', 'fully_used'), credit('later', '2026-06-01', '2027-02-01', 'available'),
    credit('expired', '2026-07-01', '2026-08-01', 'expired'), credit('soon', '2026-07-05', '2027-01-01', 'partially_used'),
  ];
  expect(list.sort(byUsefulness).map((c) => c.accrualId)).toEqual(['soon', 'later', 'expired', 'used']);
});

it('a list holds 50 records, then 50 more each time, whatever is typed in the address', () => {
  expect([undefined, '', '50', '51', '100', '1000', '9999', '-5', 'x', '1e3', ['150']].map(leaveRecordsShown)).toEqual([50, 50, 50, 100, 100, 1000, 1000, 50, 50, 50, 150]);
});
