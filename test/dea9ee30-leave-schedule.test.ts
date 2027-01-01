/**
 * Board dea9ee30: the rules of the Automatic Entitlement Scheduler that need no database: the 24 hours, the hour a run stands for,
 * who is a New Joiner, which leave types can be on a schedule, when the next execution may be shown, the last days of leave years
 * that were missed, and when Daily Accrual days are added next (owner decision D5).
 */
import { describe, expect, it } from 'vitest';
import { dailyScheduleSince, nextDailyCreditOn, type DailyLeaveSchedule } from '../core/leave-daily-schedule';
import { monthEndsBetween } from '../core/leave-entitlement-scheduler';
import {
  DEFAULT_SCHEDULE_HOUR,
  employeeGroupOf,
  isScheduleHour,
  latestSlot,
  newJoinersFrom,
  nextSlot,
  SCHEDULE_HOURS,
  scheduleBlockOf,
  scheduleBlockOnPage,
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
  it('one that gives no days of its own has no such section at all (D9); the others show why it is off, 80f9d462: Event / Lifetime Quota too', () => {
    expect((['no_balance', 'replacement_credit'] as const).map(scheduleHidden)).toEqual([true, true]);
    expect(([null, 'event', 'inactive', 'no_method'] as const).map(scheduleHidden)).toEqual([false, false, false, false]);
  });
  it('80f9d462: on the page, what is chosen beside it counts before it is saved', () => {
    const page = (over: Partial<Parameters<typeof scheduleBlockOnPage>[0]> = {}) => scheduleBlockOnPage({ stored: null, cycle: 'c2c', follows: false, hasMethod: true, ...over });
    expect(page()).toBeNull();
    // Chosen now, whatever is stored.
    expect([page({ cycle: 'event' }), page({ follows: true }), page({ hasMethod: false })]).toEqual(['event', 'replacement_credit', 'no_method']);
    // Stored, and put right on the page.
    expect([page({ stored: 'event' }), page({ stored: 'no_method' }), page({ stored: 'replacement_credit' })]).toEqual([null, null, null]);
    // Neither of these can be put right on this page.
    expect([page({ stored: 'inactive' }), page({ stored: 'no_balance' }), page({ stored: 'inactive', hasMethod: false })]).toEqual(['inactive', 'no_balance', 'inactive']);
  });
});

it('the last days of months that were missed: after the last run, before this one, a year of them at most', () => {
  expect(monthEndsBetween('2026-12-30', '2027-01-01')).toEqual(['2026-12-31']);
  expect(monthEndsBetween('2026-12-31', '2027-01-01'), 'that day had its run').toEqual([]);
  expect(monthEndsBetween('2026-12-30', '2026-12-31'), 'that day is the run itself').toEqual([]);
  expect(monthEndsBetween('2028-01-15', '2028-04-30')).toEqual(['2028-01-31', '2028-02-29', '2028-03-31']);
  expect(monthEndsBetween('2020-01-01', '2026-06-15')).toHaveLength(12);
});

describe('Daily Accrual on a schedule: added at month end, and when somebody needs the days (D5)', () => {
  const on = (over: Partial<DailyLeaveSchedule> = {}): DailyLeaveSchedule =>
    ({ leaveTypeId: 'al', hour: 0, existingSince: '2026-03-10T09:00:00+08:00', newJoinersSince: '2026-04-20T09:00:00+08:00', ...over });
  const next = (day: string, over: Partial<Parameters<typeof nextDailyCreditOn>[1]> = {}, schedule = on()) =>
    nextDailyCreditOn(schedule, { hiredOn: '2020-01-06', lastDay: null, day, waiting: true, yearEnd: `${day.slice(0, 4)}-12-31`, ...over });

  it('an employee is covered by the schedule of the group they are in on that day', () => {
    expect(dailyScheduleSince(on(), '2020-01-06', '2026-07-10')?.toISOString()).toBe('2026-03-10T01:00:00.000Z');
    expect(dailyScheduleSince(on(), '2026-02-02', '2026-07-10')?.toISOString()).toBe('2026-04-20T01:00:00.000Z');
    expect(dailyScheduleSince(on(), '2026-02-02', '2027-01-01')?.toISOString(), 'an Existing Employee from the next 1 January').toBe('2026-03-10T01:00:00.000Z');
    expect(dailyScheduleSince(on({ newJoinersSince: null }), '2026-02-02', '2026-07-10')).toBeNull();
  });
  it('the next date is the last day of the month, the day itself while days wait', () => {
    expect(['2026-07-10', '2026-07-31', '2026-08-01', '2028-02-03', '2026-12-31'].map((day) => next(day)))
      .toEqual(['2026-07-31', '2026-07-31', '2026-08-31', '2028-02-29', '2026-12-31']);
    expect(['2026-07-30', '2026-07-31', '2026-12-31'].map((day) => next(day, { waiting: false })), 'no more in a leave year that ends on that day').toEqual(['2026-07-31', '2026-08-31', null]);
  });
  it('after switching on, the first run adds everything', () => {
    expect(next('2026-03-10'), 'saved at 9 in the morning, runs at midnight').toBe('2026-03-11');
    expect(next('2026-03-10', {}, on({ hour: 15 }))).toBe('2026-03-10');
    expect(next('2026-03-11')).toBe('2026-03-11');
    expect(next('2026-03-12')).toBe('2026-03-31');
  });
  it('a last day of service comes before the month end, and nothing after it', () => {
    expect(next('2026-07-10', { lastDay: '2026-07-20' })).toBe('2026-07-20');
    expect(next('2026-07-10', { lastDay: '2026-08-20' })).toBe('2026-07-31');
    expect(next('2026-07-20', { lastDay: '2026-07-20', waiting: false })).toBeNull();
    expect(next('2026-07-21', { lastDay: '2026-07-20' })).toBeNull();
  });
  it('none for a group that is off; for a day before the schedule was on, the earning method\'s own date holds', () => {
    expect(next('2026-07-10', {}, on({ existingSince: null }))).toBeNull();
    expect(next('2026-03-09')).toBeUndefined();
    expect(next('2026-04-01', { hiredOn: '2026-02-02' }), 'Existing Employees was on, New Joiners not yet').toBeUndefined();
  });

  describe('somebody who joined this year is an Existing Employee from the next 1 January: the group on the day of the credit decides', () => {
    // Joined on 2 February 2026. The leave year runs with the calendar, or from the month of joining to 31 January 2027.
    const joiner = (day: string, waiting: boolean, schedule: DailyLeaveSchedule, yearEnd = '2027-01-31') => next(day, { hiredOn: '2026-02-02', waiting, yearEnd }, schedule);
    const both = on(), joinersOnly = on({ existingSince: null }), existingOnly = on({ newJoinersSince: null });

    it('only New Joiners ticked: 31 December is the last one, and none follows, seen on that day or on 1 January', () => {
      expect(joiner('2026-12-30', false, joinersOnly)).toBe('2026-12-31');
      expect(joiner('2026-12-31', true, joinersOnly), 'the run of that day has not been').toBe('2026-12-31');
      expect(joiner('2026-12-31', false, joinersOnly)).toBeNull();
      for (const waiting of [true, false]) expect(joiner('2027-01-01', waiting, joinersOnly)).toBeNull();
    });
    it('both ticked: it goes on at the end of January', () => {
      expect(joiner('2026-12-31', true, both)).toBe('2026-12-31');
      for (const [day, waiting] of [['2026-12-31', false], ['2027-01-01', true], ['2027-01-01', false], ['2027-01-31', true]] as const) expect(joiner(day, waiting, both), day).toBe('2027-01-31');
      expect(joiner('2027-01-31', false, both), 'their leave year has ended').toBeNull();
    });
    it('only Existing Employees ticked: covered from 1 January on, so the first one is at the end of January, if that is still the same leave year', () => {
      for (const day of ['2026-07-10', '2026-12-31', '2027-01-01']) expect(joiner(day, true, existingOnly), day).toBe('2027-01-31');
      for (const day of ['2026-07-10', '2026-12-31']) expect(joiner(day, true, existingOnly, '2026-12-31'), `${day}, calendar leave year`).toBeNull();
      expect(joiner('2027-01-01', true, existingOnly, '2027-12-31')).toBe('2027-01-31');
    });
    it('turned on during 31 December: the first run is tomorrow\'s, which makes that day up', () => {
      expect(joiner('2026-12-31', true, on({ existingSince: null, newJoinersSince: '2026-12-31T09:00:00+08:00' }), '2026-12-31')).toBe('2027-01-01');
    });
  });
});
