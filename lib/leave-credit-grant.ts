/**
 * 3f49a779 · what HR's Add Replacement Credit page and its server actions say to each other. Pure, with no server import, so
 * the page, the actions and their tests share one shape.
 */
import type { ActionNavigation } from './action-navigation';
import type { LeaveCreditDayType } from './leave-credit-day-type';
import { clockTimeMinutes, dayRowTimes, type ClockRecord } from './clock-records';

/** Leave > HR > Replacement Credit, where a successful Add goes back to, and the page itself. */
export const REPLACEMENT_CREDIT_HREF = '/admin/leave-config/leave-credit';
export const ADD_REPLACEMENT_CREDIT_HREF = `${REPLACEMENT_CREDIT_HREF}/new`;

type ApprovedPlan = { start: string | null; end: string | null; minutes: number } | null;

/** One date's day type and shift, read without its attendance row (core/toil.ts `leaveCreditGrantDay`). */
export type LeaveCreditGrantDayView = {
  kind: LeaveCreditDayType;
  scheduleName: string | null;
  shiftCode: string | null;
  shiftName: string | null;
  shiftStart: string | null;
  shiftEnd: string | null;
  approvedOtPlan: ApprovedPlan;
  alreadyCredited: boolean;
};

/** One day in the View Attendance Records panel. For reference only: a place is a name, never coordinates. */
export type AttendanceRecordsView = {
  employee: { name: string; code: string | null; companyName: string };
  recordPresent: boolean;
  /** The day's first clock-in and last clock-out, as attendance keeps them. */
  clockIn: string | null;
  clockOut: string | null;
  records: (ClockRecord & { nextDay: boolean })[];
  kind: LeaveCreditDayType;
  shiftCode: string | null;
  shiftName: string | null;
  shiftStart: string | null;
  shiftEnd: string | null;
  approvedOtPlan: ApprovedPlan;
};

/** The credit the save works out for one row, returned when it is not the one the page showed. */
export type LeaveCreditGrantFigure = { workedDate: string; claimStart: string; claimEnd: string; minutes: number; days: number };

/**
 * What the save answers. A refusal keeps HR on the page with everything typed; `figures` says that nothing was saved because the
 * credit shown was not the credit worked out, and what it is.
 */
export type LeaveCreditGrantAnswer = ActionNavigation | { error: string } | { figures: LeaveCreditGrantFigure[] };

/**
 * The credit the page showed for a row, from its hidden field. Anything that is not a plain figure is null, "none was shown",
 * which the save answers with the figure instead of adding a credit HR did not see.
 */
export function shownDaysFrom(posted: unknown): number | null {
  const text = typeof posted === 'string' ? posted.trim() : '';
  return /^\d{1,3}(\.\d{1,2})?$/.test(text) ? Number(text) : null;
}

/** What HR should look at on a date before adding its credit. Never a refusal: the credit comes from the times HR enters. */
export type AttendanceConcern = 'noRecords' | 'noClockIn' | 'noClockOut' | 'pastClockOut';

/** The one check behind the line under each date and the View Attendance Records panel. */
export function attendanceConcern(
  day: { clockIn: string | null; clockOut: string | null },
  entered: { start: string; end: string },
): AttendanceConcern | null {
  if (day.clockIn === null && day.clockOut === null) return 'noRecords';
  if (day.clockOut === null) return 'noClockOut';
  if (day.clockIn === null) return 'noClockIn';
  const { clockOut } = dayRowTimes(day.clockIn, day.clockOut);
  const { clockIn: start, clockOut: end } = enteredTimes(entered);
  return start && end && clockOut && clockTimeMinutes(end) > clockTimeMinutes(clockOut) ? 'pastClockOut' : null;
}

/** The times HR entered, read as a day's two clock times are: an end earlier than the start is on the next day. */
export const enteredTimes = ({ start, end }: { start: string; end: string }) => dayRowTimes(start || null, end || null);

// ── 08baa4ba · THE DAYS ENTERED BY HR ────────────────────────────────────────────────────────────────────────────────────

/**
 * How HR's Add Replacement Credit comes to a number of days: worked out from the times HR enters, or entered by HR. Decided in ONE
 * place on the server, for the whole customer (core/leave-credit-declared.ts `replacementCreditDaysFrom`), and handed to whatever draws
 * the form.
 */
export type CreditDaysFrom = 'times' | 'hr';

/** Half a day at a time, and never more than this for one date. */
export const CREDITED_DAYS_STEP = 0.5;
export const CREDITED_DAYS_MAX = 31;

/**
 * The credited days HR typed for one date, or null when it is not a number of days HR may give. The one check for the form, the
 * action and the service: what is typed is taken as it is or refused, never rounded, filled in or changed.
 */
export function creditedDaysFrom(typed: unknown): number | null {
  const text = typeof typed === 'string' ? typed.trim() : '';
  if (!/^(?:\d{1,2}(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) return null;
  const days = Number(text);
  return days > 0 && days <= CREDITED_DAYS_MAX && Number.isInteger(days / CREDITED_DAYS_STEP) ? days : null;
}

/** One date as HR typed it. The days travel as the text HR typed. */
export type DeclaredCreditRowInput = { workedDate: string; dayType: LeaveCreditDayType | ''; creditedDays: string };

/**
 * What attendance holds for one date, beside the days HR enters. For reference only: none of it decides or limits the credit.
 * `read: false` is a date whose attendance could not be read, which is not the same as one without attendance.
 */
export type CreditDateView = { workedDate: string } & (
  | { read: false }
  | {
      read: true;
      clockIn: string | null;
      clockOut: string | null;
      /** `unknown`: this date's overtime is not worked out, so there may be some. */
      overtime: 'none' | 'recorded' | 'unknown';
      /** This date's overtime is already reserved for pay, so no credit can be given for it. */
      overtimeClaimed: boolean;
    }
);

/** The most dates one attendance question may name: a year of them. */
export const CREDIT_DATES_MAX = 366;
