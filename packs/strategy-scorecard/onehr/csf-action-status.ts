/**
 * CSF action-plan status (slice C3): how an action plan's status chip and measured progress are worked out.
 *
 * Ported from OneHR @ rev-a: source_module (ap_* helpers) and source_module_checkin (ap_measure_look, ap_chip).
 * An action plan's status is worked out, never picked: every reader asks `apStatusOf`; nothing here stores or accepts a status.
 * Pure: rows are plain objects; no database. Checked against the source's own fixture.
 */
import { PyDate, PyDateTime, PyError, apFigText, isDict, pyFloat, pyRound, pyStr, rowKey, truthy } from "./csf-py";

type Nullable<T> = T | null;

export const AP_MEASURE_KINDS = ["completion", "measured"] as const;
export const AP_STATUSES: readonly (readonly [string, string])[] = [
  ["on_track", "On track"],
  ["done", "Done"],
  ["late", "Late"],
  ["at_risk", "At risk"],
];
export const AP_STATUS_LABEL: Readonly<Record<string, string>> = Object.fromEntries(AP_STATUSES);
export const YEAR_END_MONTH = 12;
export const NOT_MET_WORDS = "Not met by year end";

/** The source's `_col(row, key)`: null for no row or a missing key. */
function col(row: unknown, key: string): unknown {
  if (row === null || row === undefined) return null;
  if (!isDict(row)) throw new PyError("TypeError", "not a mapping");
  const v = row[key];
  return v === undefined ? null : v;
}

/** `str(v)[:10]` for the values a month end or due date arrives as. */
function str10(v: unknown): string {
  const s = v instanceof PyDateTime ? v.iso.replace("T", " ") : pyStr(v);
  return s.slice(0, 10);
}

function isoOrNull(text: string): Nullable<PyDate> {
  try {
    return PyDate.fromIso(text);
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "ValueError") return null;
    throw e;
  }
}

/** A measured action plan has a figure and target; a completion one is a percent done. */
export function apIsMeasured(a: unknown): boolean {
  try {
    const k = rowKey(a, "measure_kind");
    return (truthy(k) ? k : "completion") === "measured";
  } catch (e) {
    if (e instanceof PyError && (e.pyClass === "KeyError" || e.pyClass === "IndexError" || e.pyClass === "TypeError")) return false;
    throw e;
  }
}

/** What a measured plan still needs ("a target figure", ...) or "" when it is set up. */
export function apMeasureProblem(targetValue: unknown, stretchValue: unknown, direction: unknown): string {
  const dir = truthy(direction) ? direction : "higher";
  if (targetValue === null || targetValue === undefined) return "a target figure";
  if (dir !== "higher" && dir !== "lower") return "a direction (higher or lower is better)";
  if (dir === "lower" && pyFloat(targetValue) < 0) return "a target of zero or more for lower is better";
  if (stretchValue !== null && stretchValue !== undefined) {
    if (dir === "higher" && pyFloat(stretchValue) <= pyFloat(targetValue)) return "a stretch above the target";
    if (dir === "lower" && pyFloat(stretchValue) >= pyFloat(targetValue)) return "a stretch below the target";
  }
  return "";
}

/** A measured plan whose target is a percentage: its progress is held below 100 until its due date. */
export function apIsLevelRow(a: unknown): boolean {
  try {
    const unit = rowKey(a, "target_unit");
    return apIsMeasured(a) && rowKey(a, "target_value") !== null && (truthy(unit) ? String(unit) : "").trim() === "%";
  } catch (e) {
    if (e instanceof PyError && (e.pyClass === "KeyError" || e.pyClass === "IndexError" || e.pyClass === "TypeError")) return false;
    throw e;
  }
}

/** True when the month end has reached the plan's due date (no month end: true; no due date: only the year's last month). */
export function apDueReached(a: unknown, monthEnd: unknown): boolean {
  const me = truthy(monthEnd) ? isoOrNull(str10(monthEnd)) : null;
  if (me === null) return true;
  let eo: unknown = null;
  try {
    eo = rowKey(a, "end_on");
  } catch (e) {
    if (!(e instanceof PyError && (e.pyClass === "KeyError" || e.pyClass === "IndexError" || e.pyClass === "TypeError"))) throw e;
  }
  const du = truthy(eo) ? isoOrNull(str10(eo)) : null;
  return du !== null ? me.key() >= du.key() : me.m === 12;
}

export type ApState = "stretch" | "met" | "short";

/** [percent, state] of a measured plan's figure against its target; [null, null] with no figure; a set-up problem throws ValueError. */
export function apProgressOf(
  actual: unknown,
  targetValue: unknown,
  stretchValue: unknown = null,
  direction: unknown = "higher",
  level = false,
  dueReached = true,
): [Nullable<number>, Nullable<ApState>] {
  if (actual === null || actual === undefined) return [null, null];
  const miss = apMeasureProblem(targetValue, stretchValue, direction);
  if (miss) throw new PyError("ValueError", miss);
  const a = pyFloat(actual);
  const t = pyFloat(targetValue);
  const lower = (truthy(direction) ? direction : "higher") === "lower";
  const hasStretch = stretchValue !== null && stretchValue !== undefined;
  let met: boolean;
  let pct: number;
  let st: boolean;
  if (lower) {
    met = a <= t;
    pct = a <= 0 || met ? 100 : Math.max(0, Math.min(t / a, 1) * 100);
    st = hasStretch && a <= pyFloat(stretchValue);
  } else {
    met = a >= t;
    pct = met ? 100 : t <= 0 || a <= 0 ? 0 : Math.min(a / t, 1) * 100;
    st = hasStretch && a >= pyFloat(stretchValue);
  }
  const state: ApState = st ? "stretch" : met ? "met" : "short";
  if (level && !dueReached) return [Math.min(pyRound(pct, 1), 99.9), state];
  return [met ? pyRound(pct, 1) : Math.min(pyRound(pct, 1), 99.9), state];
}

/** A figure for display: thousands separators, at most two decimals, no trailing zeros. */
export function apFig(v: unknown): string {
  return apFigText(v);
}

function isoDate(v: unknown): Nullable<PyDate> {
  if (v instanceof PyDateTime) return v.date();
  if (v instanceof PyDate) return v;
  return truthy(v) ? isoOrNull(str10(v)) : null;
}

/** "done" at 100% or more, "late" once the due date is on or before the month end, else "on_track"; null with no percent. Never "at_risk". */
export function apStatusOf(ap: unknown, pctDone: unknown, monthEnd: unknown): Nullable<string> {
  if (pctDone === null || pctDone === undefined) return null;
  try {
    if (pyFloat(pctDone) >= 100) return "done";
  } catch (e) {
    if (e instanceof PyError && (e.pyClass === "TypeError" || e.pyClass === "ValueError")) return null;
    throw e;
  }
  const due = isoDate(col(ap, "end_on"));
  const me = isoDate(monthEnd);
  if (due !== null && me !== null && due.key() <= me.key()) return "late";
  return "on_track";
}

export function apStatus(ap: unknown, row: unknown): Nullable<string> {
  return apStatusOf(ap, col(row, "pct_done"), col(ap, "month_end"));
}

export interface MeasureLook {
  state: Nullable<ApState>;
  ach: string;
  fig: string;
  of: string;
}

/** A measured plan's month: its state, achievement ("83%": figure over target, not capped), figure and "x / target"; null when not measured, no figure or set-up incomplete. */
export function apMeasureLook(ap: unknown, row: unknown): Nullable<MeasureLook> {
  if (!apIsMeasured(ap)) return null;
  const a = col(row, "actual");
  const tv = rowKey(ap, "target_value");
  const sv = rowKey(ap, "stretch_value");
  const dir = rowKey(ap, "direction");
  if (a === null || apMeasureProblem(tv, sv, dir)) return null;
  const [, state] = apProgressOf(a, tv, sv, dir);
  const t = pyFloat(tv);
  const x = pyFloat(a);
  let ach: number;
  if ((truthy(dir) ? dir : "higher") === "lower") ach = x <= 0 ? 100 : t > 0 ? (t / x) * 100 : 0;
  else ach = t > 0 ? (x / t) * 100 : x >= t ? 100 : 0;
  const u = rowKey(ap, "target_unit");
  const unit = truthy(u) ? ` ${pyStr(u)}` : "";
  return { state, ach: `${pyRound(ach, 0)}%`, fig: apFig(a) + unit, of: `${apFig(a)} / ${apFig(tv)}${unit}` };
}

/** [words, status] of the status chip: "Late", "Late . 83%" for a measured plan, "Stretch met . 133%" at its stretch; ["", null] with no figure. */
export function apChip(ap: unknown, row: unknown): [string, Nullable<string>] {
  const st = apStatus(ap, row);
  if (st === null) return ["", null];
  let word = AP_STATUS_LABEL[st] ?? "";
  if (st !== "done" && col(ap, "month") === YEAR_END_MONTH) word = NOT_MET_WORDS;
  const mv = apMeasureLook(ap, row);
  if (mv) {
    if (mv.state === "stretch") word = "Stretch met";
    word = `${word} · ${mv.ach}`;
  }
  return [word, st];
}
