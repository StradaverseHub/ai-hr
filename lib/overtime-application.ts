import { isCalendarDate } from './calendar-date';
import type { DayUse } from './day-type';
import type { OvertimeClaimRefusal } from './overtime-claim';
import { plannedOvertimeMinutes } from './overtime-duration';

/**
 * Board 9f7e15ef, stage 2 — one overtime application for several dates: the rules the form and the service share.
 *
 * Pure: no database, no clock. The service (packs/attendance/overtime-application.ts) reads the facts of each date and asks
 * `overtimeDateCheck` here for its answer, once for the table and once more on Submit under the locks; the form uses the same
 * times and the same warnings. A warning never refuses.
 */
export const OVERTIME_APPLICATION_MAX_DATES = 14;

export type OvertimeDayKind = 'workday' | 'rest_day' | 'holiday' | 'off_day';

/** Why a date cannot be ticked. Every one of them is a refusal the single request makes too. */
export type OvertimeDateBlock =
  /** An overtime application, or another attendance request, for this date still waits for a decision. */
  | 'overtimeWaiting'
  | 'requestWaiting'
  /** Overtime is approved for the date and not worked yet, or its hours are already counted. */
  | 'overtimeApproved'
  | 'overtimeCounted'
  /** The day's hours are asked for as, or already given as, a Replacement Credit. */
  | 'creditRequested'
  | 'creditGiven'
  /** Past the Schedule Group's backdate limit. */
  | 'tooLate'
  /** OT Claimable Condition: neither may be claimed for the date, or only Replacement Leave, which is asked for in My Leave. */
  | 'notClaimable'
  | 'leaveOnly'
  /** HR closed the attendance of the date (77cc26d7). */
  | 'attendanceClosed'
  /** No employer is recorded for the employee on this date. */
  | 'notEmployed';
/** Why a date is shown but not ticked: the employee ticks it only if they will work it. */
export type OvertimeDateReason = 'restDay' | 'offDay' | 'holiday' | 'leave';

export type OvertimeDateCheck =
  | { state: 'available' }
  | { state: 'optional'; reason: OvertimeDateReason }
  | { state: 'blocked'; reason: OvertimeDateBlock };

export type OvertimeWindow = { start: string; end: string };

/** One date of the table, as the service reads it. Times are HH:MM. */
export type OvertimeApplicationRow = {
  date: string;
  /** Null where no employer, and so no schedule, is known for the date. */
  kind: OvertimeDayKind | null;
  /** 274894d1: the day type used and the other one true of the date. Absent when the date has one only. */
  dayUse?: DayUse;
  shiftCode: string | null;
  shiftName: string | null;
  shiftStart: string | null;
  shiftEnd: string | null;
  /** Approved full-day leave on the date. */
  onLeave: boolean;
  check: OvertimeDateCheck;
  /** The window of the application already filed for the date, when it is why the date is not available. */
  existing: { start: string | null; end: string | null } | null;
  /** The Schedule Group's limit, when the date is past it. */
  backdate: { limitDays: number; earliestDate: string } | null;
  /** A closed payroll run already covers the date (yes or no, never which run). */
  payrollClosed: boolean;
  /** When the next date's work or an application already filed for it starts, in minutes from this date's midnight. */
  nextShiftStart: number | null;
  nextPlanStart: number | null;
  /** What the person saw, sent back with the date and compared on Submit. Only ever used to refuse. */
  seen: string;
};

/** What a refused Submit answers with: the sent dates that no longer pass, and the whole range as it stands now. */
export type OvertimeApplicationRefusal = { changed: string[]; rows: OvertimeApplicationRow[] };

/** The facts one answer is made of. */
export type OvertimeDateFacts = {
  kind: OvertimeDayKind | null;
  onLeave: boolean;
  waiting: 'overtime' | 'other' | null;
  approved: boolean;
  counted: boolean;
  creditRequested: boolean;
  creditGiven: boolean;
  tooLate: boolean;
  /** What OT Claimable Condition refuses for the date (lib/overtime-claim.ts). */
  claim: OvertimeClaimRefusal | null;
  /** HR closed the attendance of the date. */
  attendanceClosed?: boolean;
};

const REASON_OF_KIND = { rest_day: 'restDay', off_day: 'offDay', holiday: 'holiday' } as const;

/** The one answer for one date. The blocking facts come first, in the order the single request refuses them. */
export function overtimeDateCheck(f: OvertimeDateFacts): OvertimeDateCheck {
  if (f.kind === null) return { state: 'blocked', reason: 'notEmployed' };
  if (f.attendanceClosed) return { state: 'blocked', reason: 'attendanceClosed' };
  if (f.approved) return { state: 'blocked', reason: 'overtimeApproved' };
  if (f.counted) return { state: 'blocked', reason: 'overtimeCounted' };
  if (f.creditRequested) return { state: 'blocked', reason: 'creditRequested' };
  if (f.creditGiven) return { state: 'blocked', reason: 'creditGiven' };
  if (f.waiting) return { state: 'blocked', reason: f.waiting === 'overtime' ? 'overtimeWaiting' : 'requestWaiting' };
  if (f.tooLate) return { state: 'blocked', reason: 'tooLate' };
  if (f.claim) return { state: 'blocked', reason: f.claim === 'none' ? 'notClaimable' : 'leaveOnly' };
  if (f.onLeave) return { state: 'optional', reason: 'leave' };
  if (f.kind !== 'workday') return { state: 'optional', reason: REASON_OF_KIND[f.kind] };
  return { state: 'available' };
}

/** What the person saw of the day. If the day type, the shift or the leave is another one on Submit, the date is refused. */
export function overtimeDateSeen(row: Pick<OvertimeApplicationRow, 'kind' | 'shiftCode' | 'shiftStart' | 'shiftEnd' | 'onLeave'>): string {
  return [row.kind ?? '', row.shiftCode ?? '', row.shiftStart ?? '', row.shiftEnd ?? '', row.onLeave ? 'leave' : ''].join('|');
}

/**
 * Whether the person may tick this date. One date alone (From = To) is the single application of today: an approved plan does
 * not close it here, because a dated overtime setting may accept another plan for the same date and the request itself decides.
 */
export function overtimeDateSelectable(row: Pick<OvertimeApplicationRow, 'check'>, oneDate: boolean): boolean {
  return row.check.state !== 'blocked' || (oneDate && row.check.reason === 'overtimeApproved');
}
/** Whether it starts ticked. With one date the person chose that very date, so it is ticked whatever the day type is. */
export function overtimeDateTickedAtFirst(row: Pick<OvertimeApplicationRow, 'check'>, oneDate: boolean): boolean {
  return row.check.state === 'available' || (oneDate && overtimeDateSelectable(row, true));
}

/** The dates from first to last, or null when the pair is not a real range of 1 to 14 dates. */
export function overtimeApplicationDates(from: string, to: string): string[] | null {
  if (!isCalendarDate(from) || !isCalendarDate(to) || to < from) return null;
  const out: string[] = [];
  for (let ms = Date.parse(`${from}T00:00:00Z`); ; ms += 86_400_000) {
    const date = new Date(ms).toISOString().slice(0, 10);
    out.push(date);
    if (date === to) return out;
    if (out.length === OVERTIME_APPLICATION_MAX_DATES) return null;
  }
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const timeOf = (minutes: number) => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** The times the person typed above the table, and their own change to one date. Null = not touched. */
export type OvertimeTimesTyped = { start: string | null; end: string };
export type OvertimeTimesEdit = { start?: string; end?: string };

/** Overtime on a working day starts when that day's shift ends. Other days have no finishing time to start from. */
export const shiftEndStart = (row: Pick<OvertimeApplicationRow, 'kind' | 'shiftEnd'>): string => (row.kind === 'workday' ? (row.shiftEnd ?? '') : '');

/** What the Start Time box above the table shows before anybody types in it: the shift end of the first date that starts ticked,
 *  else of the first working day. It does not follow the ticks, so ticking a date changes no other box. */
export function overtimeStartPrefill(rows: readonly OvertimeApplicationRow[]): string {
  const own = (list: readonly OvertimeApplicationRow[]) => list.map(shiftEndStart).find((time) => time !== '') ?? '';
  return own(rows.filter((row) => overtimeDateTickedAtFirst(row, rows.length === 1))) || own(rows);
}

/**
 * The times of one date. A change made on the date itself wins. Otherwise a start typed above is used for every date, and an
 * untouched start follows the date's own shift end; the end keeps the number of hours chosen above, so a day whose shift ends
 * two hours later also ends two hours later.
 */
export function overtimeTimesFor(row: Pick<OvertimeApplicationRow, 'kind' | 'shiftEnd'>, typed: OvertimeTimesTyped, prefill: string, edit?: OvertimeTimesEdit): OvertimeWindow {
  const topStart = typed.start ?? prefill;
  const start = edit?.start ?? (typed.start ?? (shiftEndStart(row) || prefill));
  if (edit?.end !== undefined) return { start, end: edit.end };
  const minutes = plannedOvertimeMinutes(topStart, typed.end);
  if (start === topStart || minutes === null || !TIME.test(start)) return { start, end: typed.end };
  return { start, end: timeOf(minutesOf(start) + minutes) };
}

/**
 * Where a planned window lies, in minutes from midnight of its own date; null for times that are not a window. An earlier end
 * is the next day. After a night shift the hours belong to the morning after, so a window that is nearer to that shift's end
 * than to its start is placed there.
 */
export function positionedOvertime(window: OvertimeWindow, shift: { start: string | null; end: string | null }): { from: number; to: number } | null {
  const minutes = plannedOvertimeMinutes(window.start, window.end);
  if (minutes === null) return null;
  let from = minutesOf(window.start);
  if (shift.start && shift.end && shift.end < shift.start) {
    const begins = minutesOf(shift.start), ends = minutesOf(shift.end);
    if (from >= ends && from < begins && from - ends <= begins - (from + minutes)) from += 1440;
  }
  return { from, to: from + minutes };
}

/** What a chosen window runs into on the next date. Shown, never refused. */
export type OvertimeOverlap = 'nextShift' | 'nextPlan';
export function overtimeOverlap(
  row: Pick<OvertimeApplicationRow, 'shiftStart' | 'shiftEnd' | 'nextShiftStart' | 'nextPlanStart'>,
  window: OvertimeWindow,
  /** The window chosen in this form for the next date, when that date is ticked. */
  next?: { window: OvertimeWindow; shift: { start: string | null; end: string | null } },
): OvertimeOverlap | null {
  const at = positionedOvertime(window, { start: row.shiftStart, end: row.shiftEnd });
  if (!at) return null;
  if (row.nextShiftStart !== null && at.to > row.nextShiftStart) return 'nextShift';
  const nextAt = next ? positionedOvertime(next.window, next.shift) : null;
  const starts = [row.nextPlanStart, nextAt ? nextAt.from + 1440 : null].filter((v): v is number => v !== null);
  return starts.some((start) => at.to > start) ? 'nextPlan' : null;
}

/** What Submit sends for one date. */
export type OvertimeApplicationDateInput = OvertimeWindow & { date: string; seen: string };

/** The dates a form posted, or null when they are not exactly what this form sends. Order, duplicates and size are checked
 *  here; whether each date may be applied for is the service's question. */
export function parseOvertimeApplicationDates(value: unknown): OvertimeApplicationDateInput[] | null {
  if (typeof value !== 'string' || value.length > 8000) return null;
  let raw: unknown;
  try { raw = JSON.parse(value); } catch { return null; }
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > OVERTIME_APPLICATION_MAX_DATES) return null;
  const out: OvertimeApplicationDateInput[] = [];
  for (const row of raw as Record<string, unknown>[]) {
    if (typeof row !== 'object' || row === null || Object.keys(row).sort().join() !== 'date,end,seen,start') return null;
    const { date, start, end, seen } = row;
    if (typeof date !== 'string' || typeof start !== 'string' || typeof end !== 'string' || typeof seen !== 'string' || seen.length > 300) return null;
    if (!isCalendarDate(date) || (out.length > 0 && date <= out[out.length - 1].date)) return null;
    out.push({ date, start, end, seen });
  }
  return overtimeApplicationDates(out[0].date, out[out.length - 1].date) ? out : null;
}
