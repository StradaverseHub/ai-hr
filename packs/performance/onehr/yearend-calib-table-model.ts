// The BU CEO's and calibrator's calibration tables: the words, the expected spread and the move and reset rules that
// need no database. Bands themselves come from `shownBand`.
import type { Band } from './core-bands';
import { referenceCurve } from './model';
import { sourceRound } from './source-numeric';
import type { CalibAxis } from './yearend-released-band';

export const TABLE_BANDS: Record<CalibAxis, readonly (readonly [string, string])[]> = {
  pm: [['UA', 'UA'], ['BE', 'BE'], ['ME', 'ME'], ['AE', 'AE'], ['OU', 'OU']],
  pot: [['Low', 'Low'], ['Mid', 'Mid'], ['High', 'High']],
};
const POT_TARGET: Record<string, number> = { Low: 15, Mid: 70, High: 15 };

export const REMARK_MAX_CHARS = 1000;
export const OWN_BAND = "You can't calibrate your own band -- your BG CEO does that.";
export const OWN_BAND_BG = "You can't calibrate your own band -- the tier above you does that.";
export const BG_NO_LOCK = "Locking the business group isn't available here yet: its ratio rules aren't set up.";
export const NOT_IN_SCOPE = "That person isn't in this scope.";
export const SCOPE_LOCKED = "This scope's calibration is locked.";
export const NOT_FINAL = "That person's rating isn't final yet — every KPI line has to be approved before it can be calibrated.";
export const SET_BY_GROUP_PEOPLE = 'Set by Group People';
export const SWITCHED_OFF = 'This part is switched off.';
export const NO_SEAT = "You don't hold this seat.";
export const RESET_DONE = 'All adjustments cleared — everyone is back to the band they came in with.';
export const LOCK_DONE = 'Calibration locked and submitted upward.';
export const ALREADY_LOCKED = 'Already locked.';
export const NOBODY_SCORED = 'Nobody in this group has a potential band yet, so there is nothing to calibrate. Locking it would tell the tier above that it was reviewed.';
export const LOCK_ON_TALENT_BOX = 'Your calibration is locked once, on the Talent Box, after you save Performance and Potential. Save this table and go on to the next step.';

export const movedWords = (name: string, band: string) => `${name}'s band set to ${band}.`;
export const chooseBand = (axis: CalibAxis) => (axis === 'pm' ? 'Choose a performance band.' : 'Choose Low, Mid, or High.');
/** Over the ceiling is refused, never trimmed. */
export const remarkOver = (text: string): string | null => {
  const n = [...text.trim()].length;
  return n > REMARK_MAX_CHARS
    ? `That remark is ${n} characters, over the 1,000 limit (about 100 words). Shorten it and try again.` : null;
};
export function waitingWords(names: readonly string[]): string | null {
  if (!names.length) return null;
  return `Can't lock yet — still waiting on: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ' and others' : ''}.`;
}

export interface TableRow {
  subjectId: number;
  name: string;
  company: string;
  cameIn: Band | null;
  cameInNote: string | null;
  shown: Band | null;
  isDefault: boolean;
  newlyConfirmed: boolean;
  hodNote: string;
  remark: string;
  setByGroupPeople: boolean;
  isSelf: boolean;
  canMove: boolean;
  reason: string | null;
}
export interface CurveRow { band: string; label: string; count: number; percent: number; expected: number; gap: number; words: string }

export function gapWords(gap: number): string {
  return gap === 0 ? 'As expected' : `${Math.abs(gap)} ${gap > 0 ? 'fewer' : 'more'} than expected`;
}
/** The distribution leaves out defaults; a positive gap means short of the expected spread. `pat` null is the normal curve. */
export function curveRows(axis: CalibAxis, rows: readonly TableRow[], pat: number | null): CurveRow[] {
  const target: Record<string, number> = axis === 'pm' ? referenceCurve(pat ?? 100) : POT_TARGET;
  const counted = rows.filter((r) => r.shown !== null && !r.isDefault);
  const total = counted.length;
  return TABLE_BANDS[axis].map(([band, label]) => {
    const count = counted.filter((r) => r.shown === band).length;
    const expected = target[band] ?? 0;
    const gap = (total ? sourceRound((expected / 100) * total) : 0) - count;
    return { band, label, count, percent: total ? sourceRound((100 * count) / total) : 0, expected, gap, words: gapWords(gap) };
  });
}

export function patChip(pat: number | null): string {
  if (pat === null) return 'PAT not entered';
  return `BU ${sourceRound(pat)}% · ${pat < 70 ? 'Negatively skewed' : pat > 130 ? 'Positively skewed' : 'Normal'} curve`;
}

export const UNLOCK_SUPER_ONLY = 'Only the super admin can unlock this.';
export const BG_NO_UNLOCK = "The BG CEO's lock isn't reopened here.";
export const UNLOCK_REMARK = 'Give your remark: the leader sees it.';
export const UNLOCK_AFTER = 'They can move their people and lock again; what they moved stays.';

