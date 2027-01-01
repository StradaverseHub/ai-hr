/**
 * dea9ee30 — THE AUTOMATIC ENTITLEMENT SCHEDULER OF A LEAVE TYPE: its rules, in one place for the screen, the save and the run.
 *
 *   · `scheduleBlockOf`   why a leave type cannot be on a schedule, or null;
 *   · `employeeGroupOf`   Existing Employee or New Joiner (owner decision D3);
 *   · `latestSlot`, `nextSlot`   the hours it stands for, in Malaysian time;
 *   · `schedulerReporting`   whether the background process has been heard from.
 *
 * DEPENDENCY-FREE, so the client section, the services and a plain unit test read the same answers. Nothing here works out leave.
 */
import { formatDmy } from './date-display';
import { instantFromKualaLumpurLocal, timeInKualaLumpur, todayInKualaLumpur } from './hr-date';
import { addCalendarDays } from './hr-date-calendar';
import { earningNotInUse, type LeaveEarningRow } from './leave-earning';
import { leaveTypeHasNoBalance } from './leave-entitlement-type';
import type { GenerationEmployeeGroup } from './leave-generation-status';

/** 12:00 AM (item: "default value"). */
export const DEFAULT_SCHEDULE_HOUR = 0;
export const SCHEDULE_HOURS: readonly number[] = Array.from({ length: 24 }, (_, hour) => hour);
export const isScheduleHour = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 23;

/** `12:00 AM` to `11:00 PM`, as the reporter wrote the times; the same in every language, on the server and in the browser. */
export function scheduleHourLabel(hour: number, minutes = '00'): string {
  return `${hour % 12 === 0 ? 12 : hour % 12}:${minutes} ${hour < 12 ? 'AM' : 'PM'}`;
}
/** `28-Dec-2026, 12:01 AM`, on the Malaysian clock. */
export function scheduleMomentLabel(at: Date | string): string {
  const moment = new Date(at);
  const [hour, minutes] = timeInKualaLumpur(moment).split(':');
  return `${formatDmy(todayInKualaLumpur(moment))}, ${scheduleHourLabel(Number(hour), minutes)}`;
}

/**
 * Why a leave type cannot be on a schedule.
 *   event       it is given for each event, so there is no yearly leave to add;
 *   no_balance, replacement_credit   it has no entitlement of its own, so the section is not shown (owner decision D9);
 *   inactive    a run would skip it: make it active first;
 *   no_method   it has no earning method in use, so nobody can tell how much leave to add. A run would even mark its leave year
 *               as opened with nothing in it.
 */
export type ScheduleBlock = 'event' | 'no_balance' | 'replacement_credit' | 'inactive' | 'no_method';
export type ScheduledLeaveType = LeaveEarningRow & { accrualUnconfigured: Date | string | null; archivedAt: Date | string | null };

/** `followsReplacementCredit`: the switch AND the add-on, as core/replacement-leave-link.ts answers it. */
export function scheduleBlockOf(type: ScheduledLeaveType, followsReplacementCredit: boolean): ScheduleBlock | null {
  if (type.yearCycleOverride === 'event') return 'event';
  if (leaveTypeHasNoBalance(type)) return 'no_balance';
  if (followsReplacementCredit) return 'replacement_credit';
  if (type.archivedAt != null) return 'inactive';
  return type.accrualUnconfigured != null || earningNotInUse(type) ? 'no_method' : null;
}
/**
 * The same question with what HR has chosen on Leave Policy and not saved yet, so the section greys and wakes with the choices beside
 * it and never sends a schedule the save would refuse. `stored`: the answer for the leave type as saved.
 */
export function scheduleBlockOnPage(p: { stored: ScheduleBlock | null; cycle: string; follows: boolean; hasMethod: boolean }): ScheduleBlock | null {
  if (p.cycle === 'event') return 'event';
  if (p.stored === 'no_balance') return 'no_balance';
  if (p.follows) return 'replacement_credit';
  if (p.stored === 'inactive') return 'inactive';
  return p.hasMethod ? null : 'no_method';
}

/** The leave types that have no such section at all. 80f9d462: one given for each event has it, grey, with the reason: its Leave Cycle
 *  is chosen on the same page. */
export const scheduleHidden = (block: ScheduleBlock | null): boolean => block === 'no_balance' || block === 'replacement_credit';

/** The first day a New Joiner may have joined on, for a run dated `day` ('YYYY-MM-DD'). */
export const newJoinersFrom = (day: string): string => `${day.slice(0, 4)}-01-01`;
/** Existing Employee or New Joiner on `day`: this year's joiners become Existing Employees on the next 1 January (D3). */
export const employeeGroupOf = (hiredOn: string, day: string): GenerationEmployeeGroup => (hiredOn >= newJoinersFrom(day) ? 'new_joiner' : 'existing');

/** One run's hour: the moment it stands for, and that moment's day in Malaysia. */
export type ScheduleSlot = { at: Date; day: string };
export function slotOn(day: string, hour: number): ScheduleSlot {
  const at = instantFromKualaLumpurLocal(`${day}T${String(hour).padStart(2, '0')}:00`);
  if (at === null) throw new Error('Not a day and hour of a schedule.');
  return { at: new Date(at), day };
}
/** The latest time of day `hour` at or before `now`. After a night without the scheduler this is the one run that is made up. */
export function latestSlot(hour: number, now: Date): ScheduleSlot {
  const today = todayInKualaLumpur(now);
  const slot = slotOn(today, hour);
  return slot.at <= now ? slot : slotOn(addCalendarDays(today, -1), hour);
}
/** The first time of day `hour` after `now`. */
export function nextSlot(hour: number, now: Date): ScheduleSlot {
  const today = todayInKualaLumpur(now);
  const slot = slotOn(today, hour);
  return slot.at > now ? slot : slotOn(addCalendarDays(today, 1), hour);
}

/** A running record nobody has touched for this long was left by a crash. A batch takes well under a second. */
export const CLAIM_STALE_MINUTES = 10;
/** The scheduler looks every minute and notes it on the rows at most this often. */
export const SCHEDULER_CHECK_MINUTES = 10;
const REPORTED_WITHIN_MS = 2 * 60 * 60 * 1000;
/** Has the background process been heard from in the last two hours? A schedule saved a moment ago has not been looked at yet. */
export function schedulerReporting(p: { checkedAt: Date | null; savedAt: Date; now: Date }): boolean {
  if (p.checkedAt !== null && p.now.getTime() - p.checkedAt.getTime() <= REPORTED_WITHIN_MS) return true;
  return p.now.getTime() - p.savedAt.getTime() <= SCHEDULER_CHECK_MINUTES * 60 * 1000;
}
