/**
 * dea9ee30, D5 — IS THIS LEAVE GIVEN BY THE DAY, ON A SCHEDULE? Daily Accrual days are earned every day and added together: on the
 * last day of the month, on an employee's last day of service, and when someone needs them for an application. This is the one question
 * an application, its preview and its approval ask to know whether days may be waiting (`daysNotAddedTx`, core/leave.ts), and an
 * employee's balance to say when they are added. It is a column of the statement that reads the leave type anyway: a leave type whose
 * schedule is off or was never saved costs no statement and changes nothing.
 *
 * The rules of the run are core/leave-entitlement-scheduler.ts's; nothing here works out leave.
 */
import { sql } from 'drizzle-orm';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addCalendarDays } from '../lib/hr-date-calendar';
import { employeeGroupOf, nextSlot, schedulerReporting } from '../lib/leave-schedule';

/** The leave type whose balance is used, the hour of its run, and since when each employee group is on (null: it is off). */
export type DailyLeaveSchedule = { leaveTypeId: string; hour: number; existingSince: string | null; newJoinersSince: string | null };

/** For a statement over `leave_type` under its own name. For a type that uses another type's balance, that type answers. Null: no days wait. */
export const dailyLeaveScheduleSql = sql<DailyLeaveSchedule | null>`(select json_build_object('leaveTypeId', daily.id, 'hour', own.run_hour, 'existingSince', own.existing_since, 'newJoinersSince', own.new_joiners_since)
  from leave_type_schedule own join leave_type daily on daily.id = own.leave_type_id and daily.tenant_id = own.tenant_id
  where own.leave_type_id = coalesce(leave_type.balance_source_type_id, leave_type.id) and own.enabled
    and daily.accrual_method = 'earned_daily' and daily.accrual_unconfigured is null and daily.archived_at is null)`;

/**
 * 80f9d462 — the same for a leave type of any earning method, for an employee's Leave Details, which says when the leave is received.
 * `daily`: it is one of those above. `savedAt`, `checkedAt`: whether the scheduler has been heard from since.
 */
export type LeaveSchedule = DailyLeaveSchedule & { daily: boolean; savedAt: string; checkedAt: string | null };
export const leaveScheduleSql = sql<LeaveSchedule | null>`(select json_build_object('leaveTypeId', scheduled.id, 'hour', own.run_hour, 'existingSince', own.existing_since, 'newJoinersSince', own.new_joiners_since,
    'daily', coalesce(scheduled.accrual_method = 'earned_daily' and scheduled.accrual_unconfigured is null, false), 'savedAt', own.saved_at, 'checkedAt', own.checked_at)
  from leave_type_schedule own join leave_type scheduled on scheduled.id = own.leave_type_id and scheduled.tenant_id = own.tenant_id
  where own.leave_type_id = coalesce(leave_type.balance_source_type_id, leave_type.id) and own.enabled and scheduled.archived_at is null)`;

/**
 * Whether an employee may be told that the scheduler adds this leave on `on`: it is on for the employee group they are in on that day,
 * it has been heard from lately, and they still work here then. A date the run may not keep is not promised (owner decision D8).
 */
export function scheduleReaches(schedule: LeaveSchedule | null | undefined, p: { hiredOn: string; lastDay: string | null; on: string; now: Date }): boolean {
  if (!schedule || (p.lastDay !== null && p.lastDay < p.on)) return false;
  return dailyScheduleSince(schedule, p.hiredOn, p.on) !== null
    && schedulerReporting({ checkedAt: schedule.checkedAt === null ? null : new Date(schedule.checkedAt), savedAt: new Date(schedule.savedAt), now: p.now });
}

/** Since when the schedule covers somebody who joined on `hiredOn`, by the employee group they are in on `day`; null: it does not. */
export function dailyScheduleSince(schedule: DailyLeaveSchedule, hiredOn: string, day: string): Date | null {
  const since = employeeGroupOf(hiredOn, day) === 'existing' ? schedule.existingSince : schedule.newJoinersSince;
  return since === null ? null : new Date(since);
}

/**
 * The next day the schedule adds Daily Accrual days for this employee, seen on `day`: the first run after it was turned on, then every
 * last day of a month and the last day of service. `waiting`: some were earned up to `day` and are not added yet, so `day` itself may be
 * the one. `yearEnd`: the last day of the leave year shown.
 *
 * The employee group is the one they are in ON THE DAY OF THE CREDIT: whoever joined this year is a New Joiner until 31 December and an
 * Existing Employee from 1 January on. A group that is off gets nothing, so the next credit may come only then, or not at all.
 *
 * Null: none in this leave year. Undefined: the schedule was not on yet on `day`, so the earning method's own date holds.
 */
export function nextDailyCreditOn(
  schedule: DailyLeaveSchedule,
  p: { hiredOn: string; lastDay: string | null; day: string; waiting: boolean; yearEnd: string },
): string | null | undefined {
  const turnedOn = [schedule.existingSince, schedule.newJoinersSince].flatMap((since) => (since === null ? [] : [todayInKualaLumpur(new Date(since))])).sort()[0];
  if (turnedOn === undefined || turnedOn > p.day) return undefined;
  const next = p.waiting ? p.day : addCalendarDays(p.day, 1);
  for (const from of [next, `${Number(next.slice(0, 4)) + 1}-01-01`]) {
    if (from > p.yearEnd || (p.lastDay !== null && p.lastDay < from)) return null;
    const since = dailyScheduleSince(schedule, p.hiredOn, from);
    if (since === null) continue;
    if (todayInKualaLumpur(since) > p.day) return undefined;
    const first = nextSlot(schedule.hour, since).day;
    if (first >= from) return first;
    const monthEnd = addCalendarDays(`${addCalendarDays(`${from.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);
    return p.lastDay !== null && p.lastDay < monthEnd ? p.lastDay : monthEnd;
  }
  return null;
}
