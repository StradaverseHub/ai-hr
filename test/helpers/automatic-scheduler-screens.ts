/** dea9ee30: the Automatic Entitlement Scheduler of a fictional leave type as Leave Policy receives it, for the DOM and browser tests.
 *  The save that stores it is test/dea9ee30-schedule-settings-db.test.ts. 80f9d462: with it, Allow proration. */
import type { LeaveTypeProrationView } from '../../core/leave-type-proration';
import type { LeaveTypeScheduleView } from '../../core/leave-type-schedule';

export const SCHEDULED_TYPE = '0aaaaaaa-0000-4000-8000-0000dea9ee30';

/** Off, unless said otherwise. `monthlyRun`: never saved, for a leave type the monthly run adds leave for. */
export const scheduleView = (over: Partial<LeaveTypeScheduleView> = {}): LeaveTypeScheduleView => ({
  enabled: false, hour: 0, existing: false, newJoiners: false, block: null, stopped: null, monthlyRun: false, newJoinersFrom: '2026-01-01', last: null, next: null, ...over,
});
/** On at 12:00 AM for both groups, as it stands on the evening of 28-Dec-2026: it ran at 12:00 AM and one employee of 1,007 failed. */
export const scheduleOn = (over: Partial<LeaveTypeScheduleView> = {}): LeaveTypeScheduleView => scheduleView({
  enabled: true, existing: true, newJoiners: true,
  last: { at: '2026-12-27T16:00:00.000Z', status: 'partial', added: 1_006, failed: 1 }, next: '2026-12-28T16:00:00.000Z', ...over,
});
/** Both ticks, as they start (owner decision D2), for employees of a company with a calendar leave year. */
export const prorationView = (over: Partial<LeaveTypeProrationView> = {}): LeaveTypeProrationView => ({
  joiners: true, leavers: true, keepsFullDays: false, companyCycle: 'calendar', ...over,
});
