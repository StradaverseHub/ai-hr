// Department Review by the HOD: the rules and OneHR's words, no database. Rows in, table state out.
import type { Band } from './core-bands';
import type { CalibAxis } from './yearend-released-band';

export const DEPT_BANDS: Readonly<Record<CalibAxis, readonly (readonly [Band, string])[]>> = {
  pm: [['UA', 'Unacceptable'], ['BE', 'Below Expectation'], ['ME', 'Meets Expectation'], ['AE', 'Above Expectation'], ['OU', 'Outstanding']],
  pot: [['Low', 'Low'], ['Mid', 'Mid'], ['High', 'High']],
};
export const DEPT_STAGE: Readonly<Record<CalibAxis, string>> = { pm: 'performance', pot: 'potential' };
export const REMARK_WORD_LIMIT = 300;

export const OWN_BAND = "You can't review your own band -- your BU CEO does that.";
export const NOT_IN_SCOPE = "That person isn't in this scope.";
export const REMARK_NEEDED = 'Add your remark — why this band? Your BU CEO reads it.';
export const SUBMITTED = 'This department review is submitted.';
export const NO_RESET = "A department review saves each person once, so it can't be cleared.";
export const GP_SET = 'Set by Group People';
export const RELEASED = 'Results are released, so the department review is closed.';
export const savedRefusal = (name: string | null): string =>
  `You've already saved your review of ${name || 'them'}, so it can't be changed now. Your BU CEO can still change their band.`;

export function remarkRefusal(remark: string): string | null {
  const words = remark.trim().split(/\s+/).filter(Boolean).length;
  return words > REMARK_WORD_LIMIT
    ? `That remark is ${words} words, over the ${REMARK_WORD_LIMIT}-word limit. Shorten it and try again.` : null;
}

/** Why a lock above closes the review. `company` is the person's, `byCalibrator` whether their BU tier is a calibration group. */
export function higherLockWords(reason: string, company: string, byCalibrator: boolean): string {
  if (reason === 'released') return RELEASED;
  if (reason === 'bg') return `Your BG CEO has locked ${company} on the Talent Box, so the department review is closed — their decision is final.`;
  return `${company} is locked by ${byCalibrator ? 'a calibrator' : 'its BU CEO'}, so the department review is closed.`;
}

export interface DeptRow {
  subjectId: number;
  name: string;
  company: string;
  cameIn: Band | null;
  cameInNote: string | null;
  shown: Band;
  isDefault: boolean;
  /** Potential only: a band came up to this scope. */
  hasCameIn: boolean;
  newlyConfirmed: boolean;
  remark: string;
  /** This HOD saved this person (an own late pass opens them again). */
  saved: boolean;
  setByGroupPeople: boolean;
  isSelf: boolean;
  canMove: boolean;
  reason: string | null;
}

const needsBand = (axis: CalibAxis, r: DeptRow): boolean => !r.isSelf && !r.setByGroupPeople && !r.saved && (r.isDefault || (axis === 'pot' && !r.hasCameIn));

/** The people who would go up with no final result, or null. */
export function unassignedMessage(axis: CalibAxis, rows: readonly DeptRow[]): string | null {
  const list = rows.filter((r) => needsBand(axis, r));
  if (!list.length) return null;
  const names = list.slice(0, 5).map((r) => r.name).join(', ') + (list.length > 5 ? ` and ${list.length - 5} more` : '');
  const bands = [...new Set(list.map((r) => DEPT_BANDS[axis].find(([b]) => b === r.shown)?.[1] ?? r.shown))].join(', ');
  return `Set a band first for ${list.length} ${list.length === 1 ? 'person' : 'people'} with no final result. They would go up as ${bands}${axis === 'pot' ? ' (by default)' : ''}: ${names}. Set each band on their page, then save.`;
}

/** Table order: still to do, then on a default, then saved or not theirs. `rows` arrive in name order; the sort is stable. */
export function orderRows(rows: readonly DeptRow[]): DeptRow[] {
  const rank = (r: DeptRow): number => (r.saved || r.isSelf || r.setByGroupPeople ? 2 : r.isDefault ? 0 : 1);
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

export function bandCounts(axis: CalibAxis, rows: readonly DeptRow[]): { key: Band | 'none'; label: string; count: number }[] {
  return [
    { key: 'none', label: 'Not finalised', count: rows.filter((r) => r.isDefault).length },
    ...DEPT_BANDS[axis].map(([key, label]) => ({ key, label, count: rows.filter((r) => !r.isDefault && r.shown === key).length })),
  ];
}

/** Every row is the HOD's own save, their own band (not theirs to do) or Group People's: the last Save submits. */
export const complete = (axis: CalibAxis, rows: readonly DeptRow[]): boolean =>
  rows.length > 0 && !unassignedMessage(axis, rows) && rows.every((r) => r.saved || r.isSelf || r.setByGroupPeople);
