// OneHR CSF port, C4b piece 3c: the action-plan readers of source_module_health every read-only view shares. Source: OneHR @ rev-a, lines 835-1050:
// _month_of, _col_, short_fig, pfig, ap_has_boxes, ap_is_level, ap_plan_to_date, ap_ptd, ap_plan_map, ap_plan_ctx, ap_planned_words.
// Rules kept from S: a target-based plan (it has a target figure; a lower-is-better plan that is not a % stays a milestone bar) reads against the plan to date: its stored plan
// (the phasing table wins over the older one, and a stored month with no figure is not due) or a straight line from its start month to its due month (a % is a level: the target
// rate from the start month on). "of N planned" beside its figure; "" for a milestone, nothing due, or a level whose plan is its own target.
import { PyDate, PyError, apFigText, pyFloat, pyRound, pyStr, rowKey, truthy, fixedHalfEven } from "./csf-py";
import { pyStrip } from "./csf-pytext";
import { fval } from "./csf-checkin-pure";
import { apIsMeasured } from "./csf-action-status";
import type { Row } from "./csf-checkin-view";

export interface ApHealthStore {
  /** SELECT * FROM csf_periods WHERE fy=? */
  periodsOfYear(fy: unknown): Row[];
  /** SELECT action_id, month, plan_ytd FROM csf_action_plan_months WHERE action_id IN (...) */
  actionPlanMonths(ids: readonly number[]): Row[];
  /** SELECT action_id, month, plan_ytd FROM csf_action_phasing WHERE plan_ytd IS NOT NULL AND action_id IN (...) */
  actionPhasing(ids: readonly number[]): Row[];
}

export type Periods = Map<number, Row>;
export type Stored = Map<number, Map<number, unknown>>;

/** CK._iso_date for the texts a date column holds: a date, or None when there is none or it does not read. */
function isoDate(v: unknown): PyDate | null {
  if (!truthy(v)) return null;
  try {
    return PyDate.fromIso(pyStr(v).slice(0, 10));
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "ValueError") return null;
    throw e;
  }
}

/** _month_of: the plan-year month a date falls in (the first period whose month_end is on or after it), clamped to 1..12; None for no date. `unclamped` reads a date after the plan year as 13, 14... */
export function monthOf(periods: Periods, iso: unknown, unclamped = false): number | null {
  const d = isoDate(iso);
  if (d === null) return null;
  const months = [...periods.keys()].sort((a, b) => a - b);
  for (const m of months) {
    const e = isoDate((periods.get(m) as Row).month_end);
    if (e !== null && d.key() <= e.key()) return m;
  }
  if (months.length === 0) return null;
  if (unclamped) {
    const top = months[months.length - 1] as number;
    const e = isoDate((periods.get(top) as Row).month_end);
    if (e !== null) return top + Math.max(1, (d.y - e.y) * 12 + d.m - e.m);
  }
  return 12;
}

/** _col_: a column of a row, None when the row has none. */
export function colOf(row: unknown, key: string): unknown {
  try {
    return rowKey(row, key);
  } catch (e) {
    if (e instanceof PyError && (e.pyClass === "KeyError" || e.pyClass === "IndexError" || e.pyClass === "TypeError")) return null;
    throw e;
  }
}

const unitOf = (a: unknown): string => {
  const u = colOf(a, "target_unit");
  return truthy(u) ? pyStrip(String(u)) : "";
};
const directionOf = (a: unknown): unknown => (truthy(colOf(a, "direction")) ? colOf(a, "direction") : "higher");

/** "%.1f" % x. */
const fixed1 = (x: number): string => `${x < 0 || Object.is(x, -0) ? "-" : ""}${fixedHalfEven(Math.abs(x), 1)}`;

/** short_fig: a measured figure for a month chip: three digits at most ("184", "1.2k", "3.4m"). */
export function shortFig(x: unknown): string {
  const v = pyFloat(x);
  for (const [lim, suf] of [[1e6, "m"], [1e3, "k"]] as const) {
    if (Math.abs(v) >= lim) return fixed1(v / lim).replace(/0+$/, "").replace(/\.$/, "") + suf;
  }
  return apFigText(Math.abs(v) >= 100 ? pyRound(v, 0) : pyRound(v, 1));
}

/** pfig: a plan-to-date figure for a title or a card: one decimal at most, in the unit's formatter. */
export function pfig(v: unknown, unit: unknown = "", unitDisplay: (u: string) => string | null = (u) => u): string {
  return fval(pyRound(pyFloat(v), 1), unit, unitDisplay);
}

/** ap_has_boxes: a target-based action plan has a target figure (without one it is a milestone bar); a lower-is-better plan that is not a % stays a bar. */
export function apHasBoxes(a: unknown): boolean {
  if (!(apIsMeasured(a) && colOf(a, "target_value") !== null)) return false;
  return !(directionOf(a) === "lower" && unitOf(a) !== "%");
}

/** ap_is_level: a target-based plan whose unit is %: the owner types that month's rate. */
export function apIsLevel(a: unknown): boolean {
  return apHasBoxes(a) && unitOf(a) === "%";
}

/** ap_plan_to_date: THE plan to date of a target-based plan at the end of `month`, or None (not due). A stored plan wins (a month with no row is not due); else a level is the target
 * from the start month, a count a straight line from the start month `sm` to the due month `dm` (past 12: scaled to the months inside the year). */
export function apPlanToDate(a: unknown, month: number, sm: number | null, dm: number | null, stored: Map<number, unknown> | null = null): number | null {
  const tv = colOf(a, "target_value");
  if (tv === null) return null;
  if (stored !== null && stored.size > 0) {
    const v = stored.get(month);
    return v === null || v === undefined ? null : pyFloat(v);
  }
  if (unitOf(a) === "%") return month < (truthy(sm) ? (sm as number) : 1) ? null : pyFloat(tv);
  let s0 = truthy(sm) ? (sm as number) : 1;
  const d0 = truthy(dm) ? (dm as number) : 12;
  if (d0 < s0) s0 = d0;
  if (month < s0) return null;
  if (month >= d0) return pyFloat(tv);
  return (pyFloat(tv) * (month - s0 + 1)) / (d0 - s0 + 1);
}

/** ap_ptd: ap_plan_to_date for a plan row: its start and due months from `periods`, the due month unclamped, the stored plan from `stored`. */
export function apPtd(a: Row, month: number, periods: Periods, stored: Stored | null): number | null {
  return apPlanToDate(a, month, monthOf(periods, rowKey(a, "start_on")), monthOf(periods, rowKey(a, "end_on"), true), stored?.get(a.id as number) ?? null);
}

/** ap_plan_map: {action_id: {month: plan_ytd}} for these plans; plan edit's own table (csf_action_phasing) wins where it has a plan to date for the month. */
export function apPlanMap(store: ApHealthStore, ids: readonly number[]): Stored {
  const out: Stored = new Map();
  if (ids.length === 0) return out;
  for (const r of store.actionPlanMonths(ids)) {
    if (!out.has(r.action_id as number)) out.set(r.action_id as number, new Map());
    out.get(r.action_id as number)!.set(r.month as number, r.plan_ytd);
  }
  for (const r of store.actionPhasing(ids)) {
    if (!out.has(r.action_id as number)) out.set(r.action_id as number, new Map());
    out.get(r.action_id as number)!.set(r.month as number, r.plan_ytd);
  }
  return out;
}

/** ap_plan_ctx: (periods, stored) a reader builds ONCE for its target-based plans: the plan year's periods {month: row} and the stored plans for `ids`. */
export function apPlanCtx(store: ApHealthStore, fy: unknown, ids: readonly number[]): [Periods, Stored] {
  const periods: Periods = new Map();
  for (const p of store.periodsOfYear(fy)) periods.set(p.month as number, p);
  return [periods, apPlanMap(store, ids)];
}

/** ap_planned_words: "of 2,700 planned": the plan to date a target-based plan reads against at `month`, for every read-only reader beside its figure. "" for a milestone plan or when
 * nothing is due; a level states its target once ("of N%" only when a typed monthly plan differs from it). No database read here. */
export function apPlannedWords(ap: Row, month: number, periods: Periods, stored: Stored | null, unitDisplay: (u: string) => string | null = (u) => u): string {
  if (!apHasBoxes(ap)) return "";
  const ptd = apPtd(ap, month, periods, stored);
  if (!truthy(ptd)) return "";
  if (apIsLevel(ap)) return Math.abs((ptd as number) - pyFloat(rowKey(ap, "target_value"))) < 1e-9 ? "" : `of ${pfig(ptd, "%", unitDisplay)}`;
  return `of ${shortFig(ptd)} planned`;
}
