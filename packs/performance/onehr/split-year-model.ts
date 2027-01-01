/**
 * Split year, pure: an admin weighs one person's Mid-Year result (same year) into their Year-End. OneHR app.py
 * `_split_mid_cycle`, `_pm_split_blend`, `pm_split_text`, `_split_year_refusal` / `_weight` / `_remark` / `_save` /
 * `_remove`. Mid-Year counts w percent, Year-End 100 - w. Every sentence is OneHR's.
 */
import { pyRound2 } from './source-rules';
import { pyWords } from './yearend-talent-move-model';

export const SPLIT_DEFAULT_MID = 50;
export const SPLIT_REMARK_WORDS = 300;
export const SPLIT_ROLE_UNKNOWN = 'Not recorded';
export const SPLIT_STALE = 'This changed while the page was open: reload the page and try again.';

export type SplitSide = { value: number | null; label: string | null; mechanism: 'A' | 'B' };
export type Blended = { value: number | null; label: string | null; mixed: boolean };

const POINTS = new Map([['UA', 1], ['BE', 2], ['ME', 3], ['AE', 4], ['OU', 5]]);
const BANDS = ['UA', 'BE', 'ME', 'AE', 'OU'] as const;

/**
 * The two halves' weighted value on one scale, labelled by the Year-End's own table (`labelFor`), else their band
 * points (a half rounds up). Null where a half's band is missing. A missing side is the caller's: no Year-End figure
 * stays none, no Mid-Year figure gives none with "Their Mid-Year KPI score is not available".
 */
export function blendHalves(
  mid: SplitSide, ye: SplitSide, weightMid: number, weightYe: number, labelFor: (value: number) => string | null,
): Blended | null {
  if (mid.mechanism === ye.mechanism && mid.value !== null && ye.value !== null) {
    const value = (mid.value * weightMid + ye.value * weightYe) / 100;
    return { value, label: labelFor(value), mixed: false };
  }
  const pm = POINTS.get(mid.label ?? ''), py = POINTS.get(ye.label ?? '');
  if (pm === undefined || py === undefined) return null;
  const points = Math.floor((pm * weightMid + py * weightYe + 50) / 100);
  return { value: null, label: BANDS[Math.max(1, Math.min(5, points)) - 1] ?? null, mixed: true };
}

/** `_kpi_total_text`: two decimals for A, one and a percent sign otherwise; ties go to even, as Python prints. */
export function kpiTotalText(mechanism: 'A' | 'B', value: number | null): string {
  if (value === null) return '';
  if (mechanism === 'A') return pyRound2(value).toFixed(2);
  if (Number.isInteger(value * 4) && value.toFixed(2).endsWith('5')) {
    const n = Math.floor(value * 10);
    return `${((n % 2 === 0 ? n : n + 1) / 10).toFixed(1)}%`;
  }
  return `${value.toFixed(1)}%`;
}

/** `pm_split_text`: the working, in one line. */
export function splitText(
  mid: SplitSide, ye: SplitSide, weightMid: number, weightYe: number, out: Blended & { mechanism: 'A' | 'B' },
): string {
  const side = (s: SplitSide) => (out.mixed ? s.label : kpiTotalText(s.mechanism, s.value)) || '-';
  const result = (out.mixed ? out.label : kpiTotalText(out.mechanism, out.value)) || '-';
  return `Mid-Year ${side(mid)} x ${weightMid}% + Year-End ${side(ye)} x ${weightYe}% = ${result}`
    + (out.mixed ? ' (different scoring, by band)' : '');
}

/** `_split_year_weight`: [Mid-Year weight, null] or [null, why not]. */
export function splitWeight(raw: string | number | null | undefined): [number, null] | [null, string] {
  const s = String(raw ?? '').trim();
  if (!/^(0|-?[1-9]\d*)$/.test(s)) return [null, 'The Mid-Year weight is a whole number from 1 to 99.'];
  const w = Number(s);
  return w >= 1 && w <= 99 ? [w, null] : [null, 'The Mid-Year weight is a whole number from 1 to 99: both halves count.'];
}

/** `_split_year_remark`: whitespace-normalised, needed, 300 words, screened. */
export function splitRemark(
  raw: string | null | undefined, storedTextRefusal: (t: string, who: string) => unknown,
): [string, null] | [null, string] {
  const words = pyWords(raw ?? '');
  const remark = words.join(' ');
  if (!remark) return [null, "Write your remark first: a change to someone's result needs one, and it goes in the audit trail."];
  if (words.length > SPLIT_REMARK_WORDS) return [null, `Keep the remark under ${SPLIT_REMARK_WORDS} words.`];
  if (storedTextRefusal(remark, 'manager')) return [null, 'Reword the remark: it reads like an instruction rather than a reason.'];
  return [remark, null];
}

/** `_PERSON_WHY_OUT`. */
const WHY_OUT = new Map([
  ['removed', 'taken out by an admin'], ['not_confirmed', 'not confirmed yet'],
  ['confirmed_after_open', 'confirmed after the cycle opened'], ['left', 'has left'],
  ['below_min_grade', "below this cycle's lowest job grade"], ['role', 'by their user role'],
  ['grade_h', 'on Grade H Appraisal, not the normal review'],
  ['unit_out', "their unit or department isn't in this cycle"], ['offline', 'rated offline by Group People'],
]);

export const SPLIT_NOT_SUPER_SAVE = 'Only the super admin marks someone as transferred.';
export const SPLIT_NOT_SUPER_REMOVE = 'Only the super admin removes a transferred mark.';
export const SPLIT_NO_ACTIVE = 'There is no active cycle.';
export const SPLIT_REMOVE_NOT_YEAR_END = 'Transferred applies to the active Year-End cycle.';

export type SplitFacts = {
  name: string;
  /** The active cycle, or null. */
  cycle: { name: string; yearEnd: boolean } | null;
  /** The Mid-Year cycle of the same year, or null. */
  mid: { name: string } | null;
  takingPart: boolean;
  why: string | null;
  released: boolean;
  /** Mid-Year overall with every line locked. */
  midScored: boolean;
};

export const releasedRefusal = (name: string, cycleName: string) =>
  `${name}'s result has already gone out for ${cycleName}, so the figure cannot be changed any more.`;

/** `_split_year_refusal`, in OneHR's order: why this person cannot be marked, or null. */
export function splitRefusal(f: SplitFacts): string | null {
  if (!f.cycle) return SPLIT_NO_ACTIVE;
  if (!f.cycle.yearEnd) {
    return `Transferred applies to a Year-End cycle, and ${f.cycle.name} is not one. Writes only reach the active cycle.`;
  }
  if (!f.mid) return `There is no Mid-Year cycle of the same year as ${f.cycle.name}, so there is no Mid-Year result to blend.`;
  if (!f.takingPart) {
    const why = WHY_OUT.get(f.why ?? '') ?? (f.why || 'not taking part');
    return `${f.name} is not taking part in ${f.cycle.name} (${why}), so there is no result to split.`;
  }
  if (f.released) return releasedRefusal(f.name, f.cycle.name);
  if (!f.midScored) {
    return `${f.name} has no Mid-Year KPI score in ${f.mid.name} (no lines, or not every line is locked), so there is nothing to blend.`;
  }
  return null;
}

export const sameWeights = (name: string, weightMid: number) =>
  `${name} is already marked with Mid-Year ${weightMid}% and Year-End ${100 - weightMid}%.`;
export const notMarked = (name: string) => `${name} is not marked as transferred.`;

type Change = { weightMid: number; was: { weightMid: number; weightYe: number } | null; cycleName: string; roleFrom: string; roleTo: string };

/** The audit line of a mark or a change of weights. */
export function markDetail(c: Change): string {
  const now = `Mid-Year ${c.weightMid}% / Year-End ${100 - c.weightMid}%`;
  const role = `in ${c.cycleName}, ${c.roleFrom} to ${c.roleTo}`;
  return c.was
    ? `Changed the weights: ${now} (was ${c.was.weightMid}% / ${c.was.weightYe}%) ${role}`
    : `Marked as transferred: ${now} ${role}`;
}

export const removeDetail = (was: { weightMid: number; weightYe: number }, cycleName: string) =>
  `Removed the transferred mark (was Mid-Year ${was.weightMid}% / Year-End ${was.weightYe}%) in ${cycleName}`;

export const markedMessage = (name: string, weightMid: number, changed: boolean) => (changed
  ? `${name}'s weights are now Mid-Year ${weightMid}% / Year-End ${100 - weightMid}%.`
  : `${name} is marked as transferred: Mid-Year ${weightMid}% / Year-End ${100 - weightMid}%.`);
export const removedMessage = (name: string) =>
  `${name} is no longer marked as transferred: their Year-End result is the Year-End lines' own.`;
