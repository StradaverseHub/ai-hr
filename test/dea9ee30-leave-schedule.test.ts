/**
 * Board dea9ee30: the rules of the Automatic Entitlement Scheduler that need no database: the 24 hours, the hour a run stands for,
 * who is a New Joiner, which leave types can be on a schedule, when the next execution may be shown, the last days of leave years
 * that were missed, and one line for each month of Daily Accrual (owner decision D5).
 */
import { describe, expect, it } from 'vitest';
import { monthEndsBetween } from '../core/leave-entitlement-scheduler';
import { oneLinePerMonth } from '../lib/leave-credit-lines';
import {
  DEFAULT_SCHEDULE_HOUR,
  employeeGroupOf,
  isScheduleHour,
  latestSlot,
  newJoinersFrom,
  nextSlot,
  SCHEDULE_HOURS,
  scheduleBlockOf,
  scheduleHidden,
  scheduleHourLabel,
  scheduleMomentLabel,
  schedulerReporting,
  type ScheduledLeaveType,
} from '../lib/leave-schedule';

const at = (kl: string) => new Date(`${kl}+08:00`);

describe('the 24 hours', () => {
  it('are 12:00 AM to 11:00 PM on the full hour, and 12:00 AM is the default', () => {
    expect(SCHEDULE_HOURS.map((h) => scheduleHourLabel(h))).toEqual([
      '12:00 AM', '1:00 AM', '2:00 AM', '3:00 AM', '4:00 AM', '5:00 AM', '6:00 AM', '7:00 AM', '8:00 AM', '9:00 AM', '10:00 AM', '11:00 AM',
      '12:00 PM', '1:00 PM', '2:00 PM', '3:00 PM', '4:00 PM', '5:00 PM', '6:00 PM', '7:00 PM', '8:00 PM', '9:00 PM', '10:00 PM', '11:00 PM']);
    expect(scheduleHourLabel(DEFAULT_SCHEDULE_HOUR)).toBe('12:00 AM');
  });
  it('are the only ones a save takes', () => {
    expect([0, 13, 23].map(isScheduleHour)).toEqual([true, true, true]);
    expect([-1, 24, 1.5, Number.NaN, '7', '', null, undefined].map(isScheduleHour)).toEqual(Array(8).fill(false));
  });
  it('are read on the Malaysian clock, with the house date', () => {
    expect(scheduleMomentLabel('2026-12-27T16:01:00Z')).toBe('28-Dec-2026, 12:01 AM');
    expect(scheduleMomentLabel(at('2026-12-28T15:05:00'))).toBe('28-Dec-2026, 3:05 PM');
  });
});

describe('the hour a run stands for', () => {
  const day = (s: { at: Date; day: string }) => `${s.day} ${s.at.toISOString()}`;
  it('is the latest one that has come, to the second, across the end of the year', () => {
    expect(day(latestSlot(0, at('2026-12-31T23:59:59')))).toBe('2026-12-31 2026-12-30T16:00:00.000Z');
    expect(day(latestSlot(0, at('2027-01-01T00:00:00')))).toBe('2027-01-01 2026-12-31T16:00:00.000Z');
    expect(day(latestSlot(15, at('2027-01-01T14:59:59')))).toBe('2026-12-31 2026-12-31T07:00:00.000Z');
    expect(day(latestSlot(15, at('2027-01-01T15:00:00')))).toBe('2027-01-01 2027-01-01T07:00:00.000Z');
  });
  it('and the next execution is the first one still to come', () => {
    expect(day(nextSlot(0, at('2026-12-31T00:00:00')))).toBe('2027-01-01 2026-12-31T16:00:00.000Z');
    expect(day(nextSlot(23, at('2026-12-31T22:59:59')))).toBe('2026-12-31 2026-12-31T15:00:00.000Z');
  });
  it('is shown only while the scheduler was heard from in the last two hours, or was just switched on', () => {
    const now = at('2026-11-16T12:00:00'), savedAt = at('2026-11-01T09:00:00');
    expect(schedulerReporting({ checkedAt: at('2026-11-16T10:00:00'), savedAt, now })).toBe(true);
    expect(schedulerReporting({ checkedAt: at('2026-11-16T09:59:59'), savedAt, now })).toBe(false);
    expect(schedulerReporting({ checkedAt: null, savedAt, now })).toBe(false);
    expect(schedulerReporting({ checkedAt: null, savedAt: at('2026-11-16T11:50:00'), now })).toBe(true);
    expect(schedulerReporting({ checkedAt: null, savedAt: at('2026-11-16T11:49:59'), now })).toBe(false);
  });
});

it('a New Joiner joined on 1 January of the year or after it (D3), and is an Existing Employee from the next 1 January', () => {
  expect(newJoinersFrom('2026-11-16')).toBe('2026-01-01');
  expect(['2025-12-31', '2026-01-01', '2026-11-16'].map((hired) => employeeGroupOf(hired, '2026-11-16'))).toEqual(['existing', 'new_joiner', 'new_joiner']);
  expect(['2026-01-01', '2026-11-16', '2027-01-01'].map((hired) => employeeGroupOf(hired, '2027-01-01'))).toEqual(['existing', 'existing', 'new_joiner']);
});

describe('which leave types can be on a schedule', () => {
  const type = (over: Partial<ScheduledLeaveType> = {}): ScheduledLeaveType =>
    ({ role: null, code: 'STUDY', yearCycleOverride: null, entitlementType: null, followReplacementCredit: false, balanceSourceTypeId: null, accrualMethod: 'grant_on_hire_prorated', earningChangedAt: null,
      accrualUnconfigured: null, archivedAt: null, ...over });
  it('one with a yearly entitlement and an earning method in use; the reason otherwise', () => {
    expect(scheduleBlockOf(type(), false)).toBeNull();
    expect(scheduleBlockOf(type({ role: 'annual', accrualMethod: 'earned_daily' }), false)).toBeNull();
    expect(scheduleBlockOf(type({ yearCycleOverride: 'event' }), false)).toBe('event');
    expect(scheduleBlockOf(type(), true)).toBe('replacement_credit');
    expect(scheduleBlockOf(type({ archivedAt: '2026-01-01' }), false)).toBe('inactive');
    expect(scheduleBlockOf(type({ accrualUnconfigured: '2026-01-01' }), false)).toBe('no_method');
    // A method that builds up over the year, chosen before it did anything for this leave type: nothing uses it.
    expect(scheduleBlockOf(type({ accrualMethod: 'earned_monthly' }), false)).toBe('no_method');
  });
  it('one with no yearly entitlement has no such section at all (D9); the others show why it is off', () => {
    expect((['event', 'no_balance', 'replacement_credit'] as const).map(scheduleHidden)).toEqual([true, true, true]);
    expect(([null, 'inactive', 'no_method'] as const).map(scheduleHidden)).toEqual([false, false, false]);
  });
});

it('the last days of months that were missed: after the last run, before this one, a year of them at most', () => {
  expect(monthEndsBetween('2026-12-30', '2027-01-01')).toEqual(['2026-12-31']);
  expect(monthEndsBetween('2026-12-31', '2027-01-01'), 'that day had its run').toEqual([]);
  expect(monthEndsBetween('2026-12-30', '2026-12-31'), 'that day is the run itself').toEqual([]);
  expect(monthEndsBetween('2028-01-15', '2028-04-30')).toEqual(['2028-01-31', '2028-02-29', '2028-03-31']);
  expect(monthEndsBetween('2020-01-01', '2026-06-15')).toHaveLength(12);
});

describe('one line for each month of Daily Accrual (D5)', () => {
  const row = (effectiveOn: string, days: number, daily = true) => ({ effectiveOn, days, daily });
  const lines = (rows: ReturnType<typeof row>[]) => oneLinePerMonth(rows, (r) => r.daily);
  it('with the first and the last of its days and their total; months and years stay apart', () => {
    const rows = [row('2025-12-30', 0.1), row('2025-12-31', 0.1), ...Array.from({ length: 31 }, (_, i) => row(`2026-01-${String(i + 1).padStart(2, '0')}`, 0.1)), row('2026-12-01', 0.1), row('2026-12-02', 0.2)];
    expect(lines(rows)).toEqual([
      { from: '2025-12-30', effectiveOn: '2025-12-31', days: 0.2, daily: true },
      { from: '2026-01-01', effectiveOn: '2026-01-31', days: 3.1, daily: true },
      { from: '2026-12-01', effectiveOn: '2026-12-02', days: 0.3, daily: true }]);
  });
  it('leaves a single row, and every row that is no Daily Accrual, as it is, in its place', () => {
    const rows = [row('2026-02-01', 1.17), row('2026-03-01', 0.1), row('2026-03-02', 5, false), row('2026-03-03', 0.1)];
    expect(lines(rows)).toEqual([row('2026-02-01', 1.17), row('2026-03-02', 5, false), { from: '2026-03-01', effectiveOn: '2026-03-03', days: 0.2, daily: true }]);
    expect(lines([])).toEqual([]);
  });
});
