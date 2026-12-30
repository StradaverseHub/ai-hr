/**
 * CSF periods (slice C1a): reporting frequency, which months a KPI is due, months with no plan, and the FY calendar's pure date rules.
 *
 * Ported from OneHR @ rev-a, source_module. Pure: the database readers that feed these (without-months,
 * plan-nd map, window days, open periods) are not ported here (see CSF-PORT.md). Checked against the source's own fixture.
 */
import { type Dict, PyDate, PyDateTime, PyError, isDict, isPyInt, num, pyStr, rowget, truthy } from "./csf-py";
import { csfPhasingYtds, csfTargetFollow } from "./csf-score";

type Nullable<T> = T | null;

/** The months a lower-than-monthly frequency is due. Monthly is every month (no entry). */
export const FREQ_DUE: ReadonlyMap<string, readonly number[]> = new Map([
  ["bimonthly", [2, 4, 6, 8, 10, 12]],
  ["quarterly", [3, 6, 9, 12]],
  ["annual", [12]],
]);

export const FREQ_WORD: Readonly<Record<string, string>> = { monthly: "monthly", bimonthly: "every 2 months", quarterly: "quarterly", annual: "yearly" };

export const PLAN_ND_WORDS: Readonly<Record<string, string>> = { none: "no target this month", zero: "nothing planned yet", kept: "approved without a figure", unscored: "weighs 0 on this plan, not scored" };
export const CSF_ZERO_PLAN_LOWER_BETTER_DUE = true;

/** `(freq or "monthly").strip().lower()`; a non-text frequency is an AttributeError, as in the source. */
function freqKey(freq: unknown): string {
  const f = truthy(freq) ? freq : "monthly";
  if (typeof f !== "string") throw new PyError("AttributeError", "strip");
  return f.trim().toLowerCase();
}

function pyIndex<T>(arr: readonly T[], i: number): T {
  const j = i < 0 ? arr.length + i : i;
  if (j < 0 || j >= arr.length) throw new PyError("IndexError", "list index out of range");
  return arr[j] as T;
}

function inDict(d: unknown, key: number): boolean {
  return isDict(d) && Object.prototype.hasOwnProperty.call(d, String(key));
}

// ---- frequency (csf_norm_frequency, csf_kpi_due, csf_next_due_month) ----

/** A free-text frequency ("every 3 months", "bi-monthly", "per year") as monthly / bimonthly / quarterly / annual, or null. */
export function csfNormFrequency(text: unknown): Nullable<string> {
  const low = pyStr(truthy(text) ? text : "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!low) return null;
  const m = /every (\d+|one|two|three|six|twelve)[ -]*months?/.exec(low);
  if (m) {
    const g = m[1] as string;
    const words: Record<string, number> = { one: 1, two: 2, three: 3, six: 6, twelve: 12 };
    const n = Object.prototype.hasOwnProperty.call(words, g) ? (words[g] as number) : Number.parseInt(g, 10);
    const by: Record<number, string> = { 1: "monthly", 2: "bimonthly", 3: "quarterly", 12: "annual" };
    return by[n] ?? null;
  }
  if (/bi[ -]?monthly|every other month|alternate month/.test(low)) return "bimonthly";
  if (low.includes("quarter")) return "quarterly";
  if (low.includes("annual") || low.includes("yearly") || low.includes("per year")) return "annual";
  if (low.includes("month")) return "monthly";
  return null;
}

/** True when a KPI of this frequency reports in `month`, and the month has no "no plan" mark. */
export function csfKpiDue(freq: unknown, month: number, planNd: unknown = null): boolean {
  const due = FREQ_DUE.get(freqKey(freq));
  if (due !== undefined && !due.includes(month)) return false;
  return !(truthy(planNd) && inDict(planNd, month));
}

/** The next due month after `month` this FY, or null. */
export function csfNextDueMonth(freq: unknown, month: number, planNd: unknown = null): Nullable<number> {
  const due = FREQ_DUE.get(freqKey(freq));
  if (!truthy(planNd)) {
    for (const m of due ?? []) if (m > month) return m;
    return null;
  }
  for (let m = month + 1; m <= 12; m++) if (csfKpiDue(freq, m, planNd)) return m;
  return null;
}

export function csfDueMonths(freq: unknown, planNd: unknown = null): number[] {
  const out: number[] = [];
  for (let m = 1; m <= 12; m++) if (csfKpiDue(freq, m, planNd)) out.push(m);
  return out;
}

export function csfNotDueMonths(freq: unknown, month: number, planNd: unknown = null): number[] {
  const out: number[] = [];
  for (let m = 1; m < month; m++) if (!csfKpiDue(freq, m, planNd)) out.push(m);
  return out;
}

// ---- why a month has no plan (csf_plan_nd_why / gap / words) ----

function planNdAt(planNd: unknown, month: number): unknown {
  return isDict(planNd) ? planNd[String(month)] : undefined;
}

/** The reason code of a "no plan" month ("none", "zero", "kept" or, since u10, "unscored"); null when the month has none. */
export function csfPlanNdWhy(planNd: unknown, month: number): unknown {
  const why = planNdAt(planNd, month);
  if (!truthy(why)) return why === undefined ? null : why;
  return String(why).split(":")[0] as string;
}

function pyInt(text: string): number {
  if (!/^\s*[+-]?\d+\s*$/.test(text)) throw new PyError("ValueError", "invalid literal for int()");
  return Number.parseInt(text, 10);
}

/** The month a "none:<m>" mark points back to (the first month the plan has no figure after), or null. */
export function csfPlanNdGap(planNd: unknown, month: number): Nullable<number> {
  const raw = planNdAt(planNd, month);
  const why = truthy(raw) ? String(raw) : "";
  if (!why.startsWith("none:")) return null;
  return pyInt(why.split(":").slice(1).join(":"));
}

/** The words for a "no plan" month: "no plan for <month name>" when it follows a gap, else the reason's words. */
export function csfPlanNdWords(planNd: unknown, month: number, monthNames: readonly string[]): string {
  const gap = csfPlanNdGap(planNd, month);
  if (gap) return `no plan for ${pyIndex(monthNames, gap - 1)}`;
  const why = csfPlanNdWhy(planNd, month);
  if (typeof why !== "string" || !Object.prototype.hasOwnProperty.call(PLAN_ND_WORDS, why)) throw new PyError("KeyError", String(why));
  return PLAN_ND_WORDS[why] as string;
}

// ---- months left out of a year to date (csf_excluded_for, csf_not_due_only) ----

function withoutHas(nums: unknown, n: string): boolean {
  if (Array.isArray(nums)) return nums.some((x) => x === n);
  if (typeof nums === "string") return nums.includes(n);
  return false;
}

/** The months before `month` to leave out of this KPI's year to date: the actual side drops months not due, the plan side drops "no plan" months. */
export function csfExcludedFor(withoutByMonth: unknown, number: unknown, month: number, freq: unknown, side: unknown, planNd: unknown = null): number[] {
  if (side !== "actual" && side !== "plan") throw new PyError("ValueError", "side is 'actual' or 'plan'");
  const n = pyStr(number);
  const out = new Set<number>();
  if (isDict(withoutByMonth)) {
    for (const [k, nums] of Object.entries(withoutByMonth)) {
      const m = Number(k);
      if (m < month && withoutHas(nums, n)) out.add(m);
    }
  }
  if (side === "actual") for (const m of csfNotDueMonths(freq, month, planNd)) out.add(m);
  else if (isDict(planNd)) for (const k of Object.keys(planNd)) if (Number(k) < month) out.add(Number(k));
  return [...out].sort((x, y) => x - y);
}

/** The months before `month` the frequency alone leaves out and no HR note covers. */
export function csfNotDueOnly(withoutByMonth: unknown, number: unknown, month: number, freq: unknown, planNd: unknown = null): number[] {
  const n = pyStr(number);
  return csfNotDueMonths(freq, month, planNd).filter((m) => {
    const nums = isDict(withoutByMonth) ? withoutByMonth[String(m)] : undefined;
    return !withoutHas(nums, n);
  });
}

// ---- a KPI with a plan: due only where the plan has a figure (csf_plan_rule_applies, csf_kpi_due_plan, csf_plan_nd_months) ----

/** True when the "due only where planned" rule applies: not a gate, not a part or a parts KPI, with a non-zero target the BU has set. */
export function csfPlanRuleApplies(k: unknown): boolean {
  if (csfTargetFollow(rowget(k, "is_gate"), rowget(k, "threshold"), rowget(k, "target"), rowget(k, "parent_kpi_id"))) return false;
  const t = num(rowget(k, "target"));
  return !(truthy(rowget(k, "is_gate")) || t === null || t === 0 || truthy(rowget(k, "parts_kind")) || truthy(rowget(k, "parent_kpi_id")));
}

/** [due, why]: why is "freq" (not a reporting month), "none" (no plan figure) or "zero" (a plan of zero so far), else null. */
export function csfKpiDuePlan(k: unknown, month: number, planMonths: readonly unknown[] | null | undefined, planExcluded: Iterable<number> = []): [boolean, Nullable<string>] {
  if (!csfKpiDue(rowget(k, "frequency"), month)) return [false, "freq"];
  if (!csfPlanRuleApplies(k)) return [true, null];
  const own: unknown[] = Array.from(planMonths ?? []);
  while (own.length < 12) own.push(null);
  if (num(pyIndex(own, month - 1)) === null) return [false, "none"];
  const freq = rowget(k, "frequency");
  const ex = new Set<number>(planExcluded ?? []);
  for (let m = 1; m < month; m++) if (csfKpiDue(freq, m) && num(pyIndex(own, m - 1)) === null) ex.add(m);
  const exSorted = [...ex].sort((a, b) => a - b);
  const p = pyIndex(csfPhasingYtds(own, rowget(k, "ytd_basis", "sum"), exSorted), month - 1);
  if (p === null) return [false, "none"];
  if (rowget(k, "group_std_ord") !== null || p !== 0) return [true, null];
  for (let m = 1; m <= month; m++) {
    if (exSorted.includes(m)) continue;
    if (num(pyIndex(own, m - 1)) !== 0) return [true, null];
  }
  if (CSF_ZERO_PLAN_LOWER_BETTER_DUE && String(truthy(rowget(k, "direction")) ? rowget(k, "direction") : "").trim().toLowerCase() === "lower") return [true, null];
  return [false, "zero"];
}

/** csf_group_unscored: a Group KPI (group_std_ord set) its plan weighs 0 (group_unit_weight 0 AND the row's weight 0): not scored, so never due. */
export function csfGroupUnscored(k: unknown): boolean {
  return rowget(k, "group_std_ord") !== null && rowget(k, "group_std_ord") !== undefined && num(rowget(k, "group_unit_weight")) !== null && num(rowget(k, "group_unit_weight")) === 0 &&
    num(rowget(k, "weight")) === 0;
}

/** The months with no usable plan, as {month: why}; `approved` is {month: whether the approved plan carried a figure} (a "kept" month). */
export function csfPlanNdMonths(k: unknown, planMonths: readonly unknown[] | null | undefined, withoutByMonth: unknown = null, approved: unknown = null): Record<number, string> {
  const out: Record<number, string> = {};
  if (csfGroupUnscored(k)) {   // never due: no figure asked, left out of the score (u10)
    for (let m = 1; m <= 12; m++) if (csfKpiDue(rowget(k, "frequency"), m)) out[m] = "unscored";
    return out;
  }
  const applies = csfPlanRuleApplies(k);
  for (let m = 1; m <= 12; m++) {
    const excl = new Set<number>(csfExcludedFor(withoutByMonth, rowget(k, "number", ""), m, rowget(k, "frequency"), "plan"));
    for (const x of Object.keys(out)) if (Number(x) < m) excl.add(Number(x));
    const [due, why] = csfKpiDuePlan(k, m, planMonths, [...excl].sort((a, b) => a - b));
    if (truthy(approved) && inDict(approved, m) && applies && why !== "freq") {
      const own: unknown[] = [...Array.from(planMonths ?? []), ...Array<null>(12).fill(null)];
      if (truthy((approved as Dict)[String(m)]) && num(pyIndex(own, m - 1)) !== null) continue;
      if (due) {
        out[m] = "kept";
        continue;
      }
    }
    if (!due && why && why !== "freq") out[m] = why;
  }
  return out;
}

// ---- the FY calendar (csf_fy_month_end, csf_working_days, csf_period_dates, csf_window_problem, helpers) ----

export const CSF_FY_START_MONTH = 1;
export const CSF_WINDOW_KEYS: readonly (readonly [string, number, string])[] = [
  ["csf_window_open_day", 1, "Open day"],
  ["csf_window_close_day", 15, "Due day"],
  ["csf_review_end_day", 20, "Review-by day"],
];
export const CSF_WINDOW_DEFAULTS: readonly [number, number, number] = [1, 15, 20];
export const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function pureDate(x: unknown, what: string): PyDate {
  if (!(x instanceof PyDate)) throw new PyError("TypeError", `${what} must be a date`);
  return x;
}

/** The date `n` working days (Monday to Friday; no holidays) after `monthEnd`. */
export function csfWorkingDays(monthEnd: unknown, n: unknown): PyDate {
  let d = pureDate(monthEnd, "month_end");
  if (!isPyInt(n) || n < 1) throw new PyError("ValueError", "n must be a whole number from 1");
  let k = 0;
  while (k < n) {
    d = d.addDays(1);
    if (d.weekday() < 5) k += 1;
  }
  return d;
}

/** `date(y, m, min(int(day), days in the month))`: day 31 in a short month is its last day. */
export function csfDayIn(y: number, m: number, day: unknown): PyDate {
  return new PyDate(y, m, Math.min(Math.trunc(Number(day)), daysIn(y, m)));
}

function daysIn(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** The sentence naming what is wrong with a window's (open, due, review-by) days, or null when they are fine in every month length. */
export function csfWindowProblem(days: unknown): Nullable<string> {
  if (!Array.isArray(days) || days.length !== 3) return "Give the open, due and review-by days.";
  for (let i = 0; i < 3; i++) {
    const v = days[i];
    if (!isPyInt(v) || !(v >= 1 && v <= 31)) return `${(CSF_WINDOW_KEYS[i] as readonly [string, number, string])[2]} must be a whole number from 1 to 31.`;
  }
  const due = days[1] as number;
  const rev = days[2] as number;
  if (due >= rev) return "The due day must come before the review-by day.";
  for (const n of [28, 29, 30, 31]) {
    if (Math.min(due, n) >= Math.min(rev, n)) return `In a ${n}-day month the due day and the review-by day would both fall on day ${n}: pick a due day before day ${n}.`;
  }
  return null;
}

/** The first of `d`'s month moved by `n` months, with the day clamped to the new month's length. */
export function csfShiftMonths(d: PyDate, n: number): PyDate {
  const m0 = d.m - 1 + n;
  const y = d.y + Math.floor(m0 / 12);
  const m = (((m0 % 12) + 12) % 12) + 1;
  return new PyDate(y, m, Math.min(d.d, daysIn(y, m)));
}

export function csfMonthEndShift(d: PyDate, n: number): PyDate {
  const x = csfShiftMonths(d.withDay(1), n);
  return x.withDay(daysIn(x.y, x.m));
}

export interface PeriodDates {
  opens_on: PyDate;
  numbers_due: PyDate;
  notes_due: PyDate;
  digest_on: PyDate;
  review_due: PyDate;
  mmm_on: PyDate;
  group_view_on: PyDate;
}

/** The dates of one reporting period from its month end and the window's (open, due, review-by) days. */
export function csfPeriodDates(monthEnd: unknown, days: readonly unknown[] | null = null): PeriodDates {
  const me = pureDate(monthEnd, "month_end");
  const [o, c, r] = truthy(days) ? (days as readonly unknown[]) : CSF_WINDOW_DEFAULTS;
  if (truthy(days) && (days as readonly unknown[]).length !== 3) throw new PyError("ValueError", "not enough values to unpack");
  const nxt = csfShiftMonths(me.withDay(1), 1);
  const due = csfDayIn(nxt.y, nxt.m, c);
  const rev = csfDayIn(nxt.y, nxt.m, r);
  return {
    opens_on: csfDayIn(me.y, me.m, o),
    numbers_due: due,
    notes_due: due,
    digest_on: due.addDays(1),
    review_due: rev,
    mmm_on: csfWorkingDays(rev, 1),
    group_view_on: csfWorkingDays(rev, 3),
  };
}

/** The last day of month `month` (1..12) of the financial year `fy`. */
export function csfFyMonthEnd(fy: number, month: unknown): PyDate {
  if (!isPyInt(month) || month < 1 || month > 12) throw new PyError("ValueError", "month must be 1 to 12");
  const m0 = CSF_FY_START_MONTH - 1 + (month - 1);
  const y = fy + Math.floor(m0 / 12);
  const m = (m0 % 12) + 1;
  return new PyDate(y, m, daysIn(y, m));
}

/** A date, a datetime or an ISO text as a date; null for anything else. */
export function csfAsDate(day: unknown): Nullable<PyDate> {
  if (day instanceof PyDateTime) return day.date();
  if (day instanceof PyDate) return day;
  try {
    return PyDate.fromIso(pyStr(day).trim().slice(0, 10));
  } catch (e) {
    if (e instanceof PyError) return null;
    throw e;
  }
}
