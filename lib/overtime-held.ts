/**
 * Board cd72cebb (review, item 1) — the overtime days a payroll run cannot use yet, named. A day is held when its recorded
 * overtime result is refused: an overtime request still waiting for a decision, a day whose facts are incomplete, or any
 * other cause the Attendance owner records. Processing and closing stop on the first such day of a company, so the refusal
 * says who and when, for every cause, with a limit. What counts as held is unchanged (core/payroll-overtime-pattern.ts).
 *
 * Plain data and text only: the payroll service, its job, the run result and the screens share it.
 */
import {formatDmy} from './date-display';

/** How many held days a refusal names before it says "and N more". */
export const OVERTIME_HELD_SHOWN = 10;
/** A name longer than this is cut in the message, so ten of them always fit the stored job error. */
const NAME_CHARS = 120;

export type OvertimeHeldDay = {employeeName: string; employeeCode: string | null; date: string};
/** The first days by date and name, and how many held days are not listed. */
export type OvertimeHeld = {days: OvertimeHeldDay[]; more: number};

/** "Fictional Name (E001) 01-Dec-2026, …" — the employees and dates, without the "and N more". */
export function overtimeHeldNames(held: OvertimeHeld): string {
  return held.days.map((d) => `${d.employeeCode && d.employeeCode !== d.employeeName ? `${d.employeeName} (${d.employeeCode})` : d.employeeName} ${formatDmy(d.date)}`).join(', ');
}

export const overtimeHeldTotal = (held: OvertimeHeld): number => held.days.length + held.more;

/** The service's own sentence. Screens that have the structured days use payroll.batch.closeBlockedOvertimeHeld and
 * payroll.process.overtimeHeld in the reader's language instead. */
export function overtimeHeldMessage(held: OvertimeHeld): string {
  const total = overtimeHeldTotal(held);
  const who = held.days.length ? `: ${overtimeHeldNames(held)}${held.more > 0 ? ` and ${held.more} more` : ''}` : '';
  return `Payroll cannot use the overtime of ${total} ${total === 1 ? 'day' : 'days'} yet${who}. `
    + 'Decide any overtime request still waiting for these days, or correct their attendance, then try again.';
}

/** The held days a caught payroll refusal carries, or null. By shape, so the result and job modules need no payroll import. */
export function overtimeHeldOf(error: unknown): OvertimeHeld | null {
  const held = error instanceof Error && error.name === 'OvertimePayrollError' ? (error as {held?: unknown}).held : null;
  return isOvertimeHeld(held) ? held : null;
}

export function isOvertimeHeld(value: unknown): value is OvertimeHeld {
  const held = value as OvertimeHeld | null;
  return !!held && typeof held === 'object' && Array.isArray(held.days) && Number.isSafeInteger(held.more) && held.more >= 0
    && held.days.every((d) => !!d && typeof d.employeeName === 'string' && (d.employeeCode === null || typeof d.employeeCode === 'string') && /^\d{4}-\d{2}-\d{2}$/.test(d.date));
}

export const clipHeldName = (name: string): string => (name.length > NAME_CHARS ? `${name.slice(0, NAME_CHARS - 1)}…` : name);
