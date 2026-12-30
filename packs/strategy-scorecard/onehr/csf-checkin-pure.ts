/**
 * CSF port, slice C4a piece 1: the pure helpers of the monthly check-in (OneHR source_module_checkin at OneHR rev-a,
 * plus `_text` / `_num` of source_module_admin). Figure parsing and its refusals, the needs ("what is still missing") of a KPI, an action
 * plan and a leading indicator, the carry rule of a met figure, an item's state, and the figure formats. Every function mirrors one
 * source function of the same snake_case name; the parity oracle is scripts/onehr-parity/csf/fixtures/csf-c4a1-rev-a.json.
 *
 * Seams (passed in, never reached for): `screen` is ai_draft.screen_message (the platform's AI screen), `unitDisplay` is the unit
 * library's unit_display (identity until the library is ported). Pure; no I/O.
 */
import { AP_STATUS_LABEL, NOT_MET_WORDS, YEAR_END_MONTH, apFig, apIsMeasured, apMeasureLook, apStatus, apStatusOf } from "./csf-action-status";
import { csfKpiDue } from "./csf-periods";
import { type Dict, PyDate, PyDateTime, PyError, isDict, num, pyG, pyRound, rowKey, truthy, fixedHalfEven } from "./csf-py";
import { B, D, END, S, asciiDigits, commaInt, pyHead, pyIntOfText, pyLen, pyRstrip, pySplit, pyStrip } from "./csf-pytext";
import { TARGET_FOLLOW_WORDS, csfKpiTargetFollow } from "./csf-score";
import { kpiUnitNormalise } from "./csf-unit-tables";

type Nullable<T> = T | null;

// ---- refusals (source_module_admin Refuse; source_module_checkin Confirm, _field) ----

/** A request the server refuses, with the reason shown; nothing was written. `field` names the form box it is about. */
export class Refuse extends Error {
  field: Nullable<string> = null;
  readonly kind: string = "Refuse";
}

/** A figure that looks wrong but may be right: the page asks "Is the figure right?" and posts again with confirm_figure=1. */
export class Confirm extends Refuse {
  override readonly kind: string = "Confirm";
}

/** _field: say which box a refusal is about (only when none is set). */
function withField(e: Refuse, name: string): Refuse {
  if (e.field === null) e.field = name;
  return e;
}

// ---- constants (source_module_checkin) ----

export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
export const RAG_LABEL: Readonly<Record<string, string>> = { green: "On track", amber: "Watch", red: "Off track", blue: "Ahead" };
export const MAX_WORDS = 300;
export const MAX_CHARS = 3000;
export const MIN_EXPLAIN_WORDS = 3;
export const DAYS_IN_MONTH = 30.4375;
export const FIGURE_FIELDS = ["actual", "pct_done", "reading"] as const;
export const NONNEG_UNITS: ReadonlySet<string> = new Set([
  "number", "hours", "minutes", "days", "working days", "weeks", "months", "cases", "cases per month", "cases per audit", "incidents", "pieces", "units",
]);
export const PERCENT_CEILING = 1000.0;
export const BIG_FACTOR = 10.0;
export const FIGURE_MAX_DIGITS = 12;
/** PART_FIELD % id */
export function partField(id: unknown): string {
  return `part_${pyIntText(id)}`;
}

// ---- the carried row (CarryRow) ----

const CARRY = Symbol("CarryRow");

/** A met value CARRIED into a later month: shaped like the month's row, never a saved one. A missing column reads null. */
export type CarryRow = Dict & { readonly [CARRY]: true };

export function carryRow(cols: Dict = {}): CarryRow {
  return Object.assign(Object.create(null) as Dict, cols, { [CARRY]: true }) as CarryRow;
}

export function isCarry(row: unknown): row is CarryRow {
  return isDict(row) && (row as Partial<CarryRow>)[CARRY] === true;
}

/** _col: a column of a saved row; null with no row or no such column. */
export function col(row: unknown, key: string): unknown {
  if (row === null || row === undefined) return null;
  if (!isDict(row)) throw new PyError("TypeError", "not subscriptable");
  const v = row[key];
  return v === undefined ? null : v;
}

/** row[key]: a CarryRow's missing column is null, a dict's is a KeyError. */
function at(row: unknown, key: string): unknown {
  if (isCarry(row)) return col(row, key);
  if (row === null || row === undefined) throw new PyError("TypeError", "'NoneType' object is not subscriptable");
  return rowKey(row, key);
}

/** dict.get(key) */
function get(d: unknown, key: string): unknown {
  return isDict(d) && d[key] !== undefined ? d[key] : null;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** (x or "") for a value expected to be text. */
function orEmpty(v: unknown): string {
  if (!truthy(v)) return "";
  if (typeof v !== "string") throw new PyError("AttributeError", "not a str");
  return v;
}

function pyIntText(v: unknown): string {
  if (typeof v === "number" && Number.isInteger(v)) return String(v);
  throw new PyError("TypeError", "%d format: a real number is required");
}

/** int(x) */
function pyInt(v: unknown): number {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new PyError("ValueError", "cannot convert float");
    return Math.trunc(v);
  }
  if (typeof v === "string") return pyIntOfText(v);
  throw new PyError("TypeError", "int() argument must be a string or a number");
}

/** a Python sequence index (negative counts from the end); IndexError when out of range */
function pyIndex<T>(xs: readonly T[], i: number): T {
  const j = i < 0 ? xs.length + i : i;
  if (j < 0 || j >= xs.length) throw new PyError("IndexError", "tuple index out of range");
  return xs[j] as T;
}

// ---- figure formats ----

/** fnum: thousands commas, up to 2 decimals, no trailing zeros ("" when missing). */
export function fnum(v: unknown): string {
  const n = num(v);
  if (n === null) return "";
  const x = pyRound(n, 2);
  if (x === Math.trunc(x) && Math.abs(x) < 1e15) return commaInt(x);
  const neg = x < 0 || Object.is(x, -0);
  const [ip = "0", fp = "00"] = fixedHalfEven(Math.abs(x), 2).split(".");
  const s = `${neg ? "-" : ""}${ip.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fp}`;
  return s.replace(/0+$/, "").replace(/\.$/, "");
}

/** fval: a figure with its unit ("25.1%", "12 count"); "" when the figure is missing. */
export function fval(v: unknown, unit: unknown, unitDisplay: (u: string) => string | null = (u) => u): string {
  const s = fnum(v);
  if (!s) return "";
  const u = pyStrip(unitDisplay(pyStrip(orEmpty(unit))) ?? "");
  if (u === "%") return `${s}%`;
  return pyStrip(`${s} ${u}`);
}

/** fplain: a figure for an input box, no commas ("%.6f" with trailing zeros taken off). */
export function fplain(v: unknown): string {
  const n = num(v);
  if (n === null) return "";
  const neg = n < 0 || Object.is(n, -0);
  const s = `${neg ? "-" : ""}${fixedHalfEven(Math.abs(n), 6)}`;
  return s.replace(/0+$/, "").replace(/\.$/, "");
}

/** fplain_commas: fplain's digits with the whole part grouped by threes. */
export function fplainCommas(v: unknown): string {
  return groupFigure(fplain(v));
}

const PLAIN_FIG_RE = new RegExp(`^(-?)(${D}+)(\\.${D}*)?${END}`, "u");

/** group_figure: the thousand separator on the digits of a plain figure text. */
export function groupFigure(txt: unknown): string {
  const t = typeof txt === "string" ? txt : truthy(txt) ? String(txt) : "";
  const m = PLAIN_FIG_RE.exec(t);
  if (!m) return t;
  let whole = [...(m[2] ?? "")];
  const g: string[] = [];
  while (whole.length > 3) {
    g.unshift(whole.slice(-3).join(""));
    whole = whole.slice(0, -3);
  }
  g.unshift(whole.join(""));
  return (m[1] ?? "") + g.join(",") + (m[3] ?? "");
}

const GROUPED_RE = new RegExp(`^-?${D}{1,3}(,${D}{3})+(\\.${D}*)?${END}`, "u");

/** figure_form: the ONE place a posted figure loses its thousand separator (plain thousand groups only); the same form when nothing changes. */
export function figureForm(form: Dict): Dict {
  const names: string[] = [...FIGURE_FIELDS, ...Object.keys(form).filter((n) => n.startsWith("part_"))];
  if (!names.some((n) => typeof form[n] === "string" && (form[n] as string).includes(","))) return form;
  const out: Dict = { ...form };
  for (const n of names) {
    const v = out[n];
    if (typeof v === "string" && v.includes(",") && GROUPED_RE.test(pyStrip(v))) out[n] = pyStrip(v).replace(/,/g, "");
  }
  return out;
}

const DAY_ABBR = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** dshort: "Mon 11 May". */
export function dshort(d: unknown): string {
  let x: unknown = d;
  if (typeof x === "string") x = PyDate.fromIso(x.slice(0, 10));
  if (x instanceof PyDateTime) x = x.date();
  if (!(x instanceof PyDate)) throw new PyError("AttributeError", "no strftime");
  return `${DAY_ABBR[x.weekday()]} ${x.d} ${MONTH_ABBR[x.m - 1]}`;
}

/** _words: the number of words. */
export function words(text: unknown): number {
  return pySplit(orEmpty(text)).length;
}

// ---- admin _text / _num (source_module_admin) ----

/** _text: the field's text, stripped; refused when needed and missing, over `maxlen`, or holding a control character. */
export function adminText(form: Dict, name: string, label: string, maxlen: number, required = false): Nullable<string> {
  const v = pyStrip(orEmpty(get(form, name)));
  if (!v) {
    if (required) throw new Refuse(`${label} is needed.`);
    return null;
  }
  const n = pyLen(v);
  if (n > maxlen) throw new Refuse(`${label} can be at most ${maxlen} characters; it is ${n}. Shorten it.`);
  for (const c of v) if ((c.codePointAt(0) ?? 0) < 32 && !"\n\t\r".includes(c)) throw new Refuse(`${label} holds a character that cannot be stored.`);
  return v;
}

const NUM_RE = new RegExp(`^-?${D}{1,12}(\\.${D}{1,6})?${END}`, "u");

/** _num: a plain number (no commas, no units), null when blank and not required; refused when not a number or outside lo..hi. */
export function adminNum(form: Dict, name: string, label: string, required = false, lo: Nullable<number> = null, hi: Nullable<number> = null): Nullable<number> {
  const v = pyStrip(orEmpty(get(form, name)));
  if (!v) {
    if (required) throw new Refuse(`${label} is needed.`);
    return null;
  }
  if (!NUM_RE.test(v)) throw new Refuse(`${label} must be a plain number (no commas, units or spaces); "${pyHead(v, 30)}" is not.`);
  const x = Number(asciiDigits(v));
  if (lo !== null && x < lo) throw new Refuse(`${label} can't be below ${pyG(lo)}.`);
  if (hi !== null && x > hi) throw new Refuse(`${label} can't be above ${pyG(hi)}.`);
  return x;
}

// ---- long text (remarks, notes) ----

const TAG_RE = new RegExp(`<${S}*/?${S}*[A-Za-z_!][^<>]*>`, "u");

/** The AI screen's answer for a text: "injection", "not_allowed" or null (ai_draft.screen_message). */
export type Screen = (text: string) => Nullable<string>;
export interface ScreenSeam {
  screen: Screen;
  decline: Readonly<Record<string, string>>;
}

/** _long_text: a free text, stripped; over the word ceiling or MAX_CHARS is refused, never trimmed; a pasted tag or a screened text is refused. */
export function longText(form: Dict, name: string, label: string, seam: ScreenSeam, maxwords: number = MAX_WORDS): Nullable<string> {
  try {
    const v = adminText(form, name, label, MAX_CHARS);
    if (v === null) return null;
    if (TAG_RE.test(v)) throw new Refuse("Take out the < > characters and save again.");
    const n = words(v);
    if (n > maxwords) throw new Refuse(`${label} runs to ${n} words; the most is ${maxwords}. Shorten it.`);
    const kind = seam.screen(v);
    if (kind === "injection" || kind === "not_allowed") throw new Refuse(`${label} can't be saved: ${seam.decline[kind] ?? ""}`);
    return v;
  } catch (e) {
    if (e instanceof Refuse) throw withField(e, name);
    throw e;
  }
}

// ---- unit kind and figure parsing ----

const NONNEG_WORDS = new RegExp(`${B}(count|counts|incidents?|cases?|hours?|hrs?|minutes?|days?|number|headcount|people)${B}`, "iu");

/** unit_kind: "nonneg" (a count, hours or time, incidents: never below 0), "percent" or "other", from the standard spelling. */
export function unitKind(unit: unknown): "nonneg" | "percent" | "other" {
  const raw = pyStrip(orEmpty(unit));
  if (!raw) return "other";
  const std = kpiUnitNormalise(raw) ?? raw;
  if (std === "%") return "percent";
  if (NONNEG_UNITS.has(std.toLowerCase()) || NONNEG_WORDS.test(std)) return "nonneg";
  return "other";
}

const DECIMALS_RE = new RegExp(`^-?${D}{1,12}\\.${D}{7,}${END}`, "u");
const TOO_LONG_RE = new RegExp(`^-?${D}{${FIGURE_MAX_DIGITS + 1},}(\\.${D}*)?${END}`, "u");

/**
 * parse_figure: a typed check-in figure, or null when blank. Refused: not a plain number, more than 6 decimals, more than 12 digits
 * before the point, below 0 for a count / time unit, a percentage over 1,000. Confirm (unless `confirmed`): below zero against a
 * positive plan, or more than BIG_FACTOR times `planRef`.
 */
export function parseFigure(
  form: Dict, name: string, label: string, unit: unknown, planRef: unknown = null, refName = "the plan to date", direction: unknown = "higher",
  confirmed: unknown = false, noun = "figure",
): Nullable<number> {
  try {
    return parseFigureChecked(form, name, label, unit, planRef, refName, direction, confirmed, noun);
  } catch (e) {
    if (e instanceof Refuse) throw withField(e, name);
    throw e;
  }
}

/** _parse_figure: parse_figure without naming the box (ap_cols' own call). */
export function parseFigureChecked(
  form: Dict, name: string, label: string, unit: unknown, planRef: unknown, refName: string, direction: unknown, confirmed: unknown, noun: string,
): Nullable<number> {
  const raw = pyStrip(orEmpty(get(form, name)));
  if (DECIMALS_RE.test(raw)) throw new Refuse(`${label}: use up to 6 decimal places.`);
  if (TOO_LONG_RE.test(raw)) {
    throw new Refuse(`${label}: up to ${FIGURE_MAX_DIGITS} digits before the point (${commaInt(10 ** FIGURE_MAX_DIGITS - 1)} is the largest whole figure).`);
  }
  const x = adminNum(form, name, label, false, -1e12, 1e12);
  if (x === null) return null;
  const kind = unitKind(unit);
  if (kind === "nonneg" && x < 0) throw new Refuse(`${label} can't be below 0.`);
  if (kind === "percent" && x > PERCENT_CEILING) throw new Refuse(`${label} can't be above 1,000%.`);
  const ref = num(planRef);
  if (truthy(confirmed) || ref === null || ref === 0) return x;
  if (x < 0 && ref > 0) throw new Confirm(`That is below zero, against ${refName} of ${fval(ref, unit)}. Is the ${noun} right?`);
  if (Math.abs(x) > BIG_FACTOR * Math.abs(ref)) {
    const pct = (Math.abs(x - ref) / Math.abs(ref)) * 100.0;
    const way = (truthy(direction) ? direction : "higher") !== "lower" ? "ahead of" : "over";
    throw new Confirm(`That is ${fnum(pyRound(pct, 0))}% ${way} ${refName} (${fval(ref, unit)}). Is the ${noun} right?`);
  }
  return x;
}

// ---- numbers in a text (the made-up-figure guard) ----

const NUM_BODY = `${D}[${D},]*(?:\\.${D}+)?`;
export const NUM_TOKEN = new RegExp(`(?<![\\p{L}\\p{N}_.$])(?:RM|MYR|USD|SGD|US\\$|S\\$|\\$)(${NUM_BODY})|(?<![\\p{L}\\p{N}_.])(?<!${D},)(${NUM_BODY})`, "giu");

/** numbers_in: the normalised numbers written in a text ("1,200.50" -> "1200.5", "RM10.6 mil" -> "10.6"). */
export function numbersIn(text: unknown): Set<string> {
  const out = new Set<string>();
  for (const m of orEmpty(text).matchAll(NUM_TOKEN)) {
    let t = (m[1] || m[2] || "").replace(/,/g, "");
    if (t.includes(".")) t = t.replace(/0+$/, "").replace(/\.+$/, "");
    out.add(t);
  }
  return out;
}

/** str(x) / "%s" % x for the values these helpers meet. */
function pyStrOf(x: unknown): string {
  if (typeof x === "string") return x;
  if (typeof x === "number") return String(x);
  if (x === null || x === undefined) return "None";
  if (typeof x === "boolean") return x ? "True" : "False";
  return String(x);
}

/** adds_a_figure: the numbers a proposed text carries that are in neither the person's own words nor OneHR's facts. */
export function addsAFigure(text: unknown, allowedText: unknown, extra: readonly unknown[] = []): Set<string> {
  const allowed = numbersIn(allowedText);
  const ex = new Set(extra.map(pyStrOf));
  return new Set([...numbersIn(text)].filter((t) => !allowed.has(t) && !ex.has(t)));
}

const FACTS_WORD = new RegExp(`${B}((?:[Tt]he )?)FACTS${B}`, "gu");

/** no_facts_word: a leaked prompt label "FACTS" / "the FACTS" reads "the approved figures" (capital at a sentence start). */
export function noFactsWord(text: unknown): string {
  const t = orEmpty(text);
  return t.replace(FACTS_WORD, (_m: string, g1: string, offset: number) => {
    const before = pyRstrip(t.slice(0, offset));
    const capital = g1.slice(0, 1) === "T" || !before || ".!?:\n\"“".includes(before.slice(-1));
    return capital ? "The approved figures" : "the approved figures";
  });
}

// ---- carry rules ----

/** carried_month: the month (1-12) a row's value was carried from, or null. */
export function carriedMonth(row: unknown): Nullable<number> {
  const cf = col(row, "carried_from");
  return truthy(cf) ? pyInt(cf) : null;
}

/** carried_words: "Carried from Feb" under the box, or "". */
export function carriedWords(row: unknown): string {
  const cm = carriedMonth(row);
  return cm !== null && cm !== 0 ? `Carried from ${pyIndex(MONTH_NAMES, cm - 1).slice(0, 3)}` : "";
}

/** kpi_carries: only a "latest" (to date) KPI without parts carries a met figure into later months. */
export function kpiCarries(k: unknown): boolean {
  return (truthy(col(k, "ytd_basis")) ? col(k, "ytd_basis") : "") === "latest" && !truthy(col(k, "parts_kind"));
}

/** kpi_met: a figure at or past the KPI's full-year target (a lower-is-better KPI at or under it); false with no target or figure. */
export function kpiMet(k: unknown, actual: unknown): boolean {
  const t = num(col(k, "target"));
  const a = num(actual);
  if (t === null || a === null) return false;
  return (truthy(col(k, "direction")) ? col(k, "direction") : "higher") === "lower" ? a <= t : a >= t;
}

/** carry_cols: THE carry rule of a save. A carried card's first save writes the carried figure; carried_from stays only while the figure is unchanged. Mutates and returns `cols`. */
export function carryCols(cols: Dict, carry: unknown, row: unknown, fld: string): Dict {
  const base = carry !== null && carry !== undefined ? carry : row;
  const cf = carriedMonth(base);
  if (carry !== null && carry !== undefined) {
    for (const c of ["actual", "pct_done"]) if (!(c in cols) && at(carry, c) !== null) cols[c] = at(carry, c);
  }
  if (cf === null) return cols;
  const was = num(col(base, fld));
  const now = num(fld in cols ? (cols[fld] ?? null) : col(base, fld));
  cols["carried_from"] = was !== null && now !== null && Math.abs(was - now) < 1e-9 ? cf : null;
  return cols;
}

/** ap_field: the figure box of an action plan: "actual" for a measured one, "pct_done" for a completion one. */
export function apField(ap: unknown): "actual" | "pct_done" {
  return apIsMeasured(ap) ? "actual" : "pct_done";
}

export interface ApReading {
  st: Nullable<string>;
  st_word: string;
  num: string;
  unit: string;
  carried: string;
  stands: string;
}

/** ap_reading: an action plan's month as every read-only reader draws it ("Late · 83% · 5 / 6 SKUs"). */
export function apReading(ap: unknown, row: unknown, mend: unknown, month: unknown = null, planned: unknown = ""): ApReading {
  const pct = col(row, "pct_done");
  const st = apStatusOf(ap, pct, mend);
  let word = st ? (AP_STATUS_LABEL[st] ?? "") : "";
  if (st && st !== "done" && month === YEAR_END_MONTH) word = NOT_MET_WORDS;
  const cw = carriedWords(row).toLowerCase();
  if (apIsMeasured(ap)) {
    const unit = at(ap, "target_unit");
    const mv = apMeasureLook(ap, row);
    if (mv && st) word = `${mv.state === "stretch" ? "Stretch met" : word} · ${mv.ach}`;
    const parts = [word, mv ? mv.of : "", mv ? planned : "", cw].filter((x) => truthy(x)).map(String);
    return { st, st_word: word, num: fplain(col(row, "actual")), unit: truthy(unit) ? String(unit) : "", carried: cw, stands: parts.join(" · ") };
  }
  const parts = [word, pct !== null ? `${fnum(pct)}% done` : "", cw].filter((x) => x);
  return { st, st_word: word, num: fplain(pct), unit: "%", carried: cw, stands: parts.join(" · ") };
}

// ---- the month window and an item's state ----

/** window_state: "none", "upcoming", "open" or "approved"; an upcoming month whose opening date has come is open. */
export function windowState(period: unknown, pm: unknown, todayIso: string): "none" | "upcoming" | "open" | "approved" {
  if (period === null || period === undefined) return "none";
  const status = at(period, "status");
  if (status === "approved" || pm === "approved") return "approved";
  if (status === "open" || status === "in_review") return "open";
  return todayIso >= str(at(period, "opens_on")) ? "open" : "upcoming";
}

/** month_start_end: (first day, last day) of a period's month. */
export function monthStartEnd(period: unknown): [PyDate, PyDate] {
  const v = at(period, "month_end");
  if (typeof v !== "string") throw new PyError("TypeError", "fromisoformat: argument must be str");
  const me = PyDate.fromIso(v);
  return [me.withDay(1), me];
}

/** all_items */
export function allItems(work: unknown): unknown[] {
  const parts = [at(work, "kpis"), at(work, "aps"), at(work, "inds")];
  const out: unknown[] = [];
  for (const p of parts) {
    if (!Array.isArray(p)) throw new PyError("TypeError", "can only concatenate list");
    out.push(...(p as unknown[]));
  }
  return out;
}

/** kpi_approved_without: a KPI whose unit-month the BU CEO approved without it (not due or target-to-follow KPIs never were). */
export function kpiApprovedWithout(item: Dict): boolean {
  if (at(item, "window") !== "approved") return false;
  const missing = get(item, "pm_missing");
  if (truthy(missing) && Array.isArray(missing) && missing.includes(at(item, "number"))) return true;
  const row = at(item, "row");
  const sentBack = () => row !== null && at(row, "status") === "sent_back";
  const month = get(item, "month");
  if (truthy(month) && !csfKpiDue(get(item, "frequency"), at(item, "month") as number, get(item, "plan_nd")) && !sentBack()) return false;
  if (csfKpiTargetFollow(item) && !sentBack()) return false;
  return row === null || at(row, "status") === "open" || at(row, "status") === "sent_back";
}

const KPI_ROW_STATE: Readonly<Record<string, string>> = { open: "open", sent_back: "sent_back", submitted: "sent", approved: "approved" };

/** item_state: "open", "sent_back", "sent", "approved", or for a KPI "approved_without". */
export function itemState(item: Dict, kind: string): string {
  if (at(item, "window") === "approved") return kind === "kpi" && kpiApprovedWithout(item) ? "approved_without" : "approved";
  const row = at(item, "row");
  if (kind === "kpi") {
    if (!truthy(row)) return "open";
    const s = at(row, "status");
    if (typeof s !== "string" || !Object.hasOwn(KPI_ROW_STATE, s)) throw new PyError("KeyError", String(s));
    return KPI_ROW_STATE[s] as string;
  }
  return truthy(row) && truthy(at(row, "submitted_at")) ? "sent" : "open";
}

/** approved_without_line: the ONE sentence for a KPI its unit-month was approved without. */
export function approvedWithoutLine(number: unknown, mname: unknown): string {
  return `${pyStrOf(mname)} was approved without KPI ${pyStrOf(number)}, so it can't be added now.`;
}

/** item_editable */
export function itemEditable(item: Dict, kind: string): boolean {
  if (at(item, "window") !== "open") return false;
  const s = itemState(item, kind);
  return s === "open" || s === "sent_back";
}

const MONTH_OF_RE = new RegExp(`^month (${D}+)${END}`, "u");

/** _month_name_of: "month 3" -> "March"; any other reason as it is ("a figure" when none). */
export function monthNameOf(why: unknown): string {
  const m = MONTH_OF_RE.exec(orEmpty(why));
  return m ? pyIndex(MONTH_NAMES, pyIntOfText(m[1] ?? "") - 1) : truthy(why) ? String(why) : "a figure";
}

/** ap_months_late: months late at a month end (days over 30.4375, rounded to 4 places); 0 when done, undated or not late. */
export function apMonthsLate(ap: unknown, status: unknown, monthEnd: PyDate): number {
  const endOn = at(ap, "end_on");
  if (status === "done" || !truthy(endOn)) return 0.0;
  let end: PyDate;
  try {
    if (typeof endOn !== "string") throw new PyError("TypeError", "fromisoformat: argument must be str");
    end = PyDate.fromIso(endOn);
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "ValueError") return 0.0;
    throw e;
  }
  const days = Math.round((Date.UTC(monthEnd.y, monthEnd.m - 1, monthEnd.d) - Date.UTC(end.y, end.m - 1, end.d)) / 86400000);
  return days > 0 ? pyRound(days / DAYS_IN_MONTH, 4) : 0.0;
}

/** indicator_trigger: [fired 0/1, "fired" | "watch" | "ok" | null]; with no trigger level the owner's own yes/no stands. */
export function indicatorTrigger(ind: unknown, reading: unknown, declared: unknown = null): [number, Nullable<string>] {
  const r = num(reading);
  const t = num(at(ind, "trigger_level"));
  const w = num(at(ind, "watch_level"));
  const lower = (truthy(at(ind, "direction")) ? at(ind, "direction") : "higher") === "lower";
  if (t !== null) {
    if (r === null) return [0, null];
    if (lower ? r >= t : r <= t) return [1, "fired"];
    if (w !== null && (lower ? r > w : r < w)) return [0, "watch"];
    return [0, "ok"];
  }
  if (declared !== null && declared !== undefined) return truthy(declared) ? [1, "fired"] : [0, "ok"];
  return [0, null];
}

/** variance_words: "3.5% short of plan", "2% ahead of plan", "on plan", "N over plan" (a plan to date of 0). */
export function varianceWords(ytd: unknown, planYtd: unknown, direction: unknown): string {
  const y = num(ytd);
  const p = num(planYtd);
  if (y === null || p === null) return "";
  const lower = (truthy(direction) ? direction : "higher") === "lower";
  const gap = lower ? y - p : p - y;
  if (p === 0) return gap <= 0 ? "on plan" : `${fnum(Math.abs(y - p))} over plan`;
  const pct = pyRound((Math.abs(gap) / Math.abs(p)) * 100.0, 1);
  if (pct === 0) return "on plan";
  if (gap > 0) return `${fnum(pct)}% ${lower ? "over" : "short of"} plan`;
  return `${fnum(pct)}% ${lower ? "under" : "ahead of"} plan`;
}

// ---- needs ----

/** [sentence, short words, form field] */
export type Need = [string, string, string];

/** kpi_remark_required: every KPI DUE this month needs a remark, on plan or off; a sub-measure only when off plan. */
export function kpiRemarkRequired(view: Dict): boolean {
  return truthy(at(view, "needs_notes")) || (!truthy(get(view, "not_due")) && !truthy(get(view, "sub")));
}

/** missing_field: `actual`, or for a KPI with parts the first due scored part with no year to date (an empty box first). */
export function missingField(view: Dict): string {
  const fig = get(view, "parts_fig");
  if (truthy(fig) && truthy(get(fig, "partial"))) {
    const parts = at(fig, "parts");
    const due = (Array.isArray(parts) ? parts : []).filter(
      (x) => at(x, "role") === "scored" && get(x, "month_plan") !== null && get(x, "ytd") === null,
    );
    const ordered = [...due.filter((x) => get(x, "month_actual") === null), ...due.filter((x) => get(x, "month_actual") !== null)];
    if (ordered.length) return partField(at(ordered[0], "id"));
  }
  return "actual";
}

function kpiNeeds3(k: unknown, row: unknown, view: Dict): Need[] {
  const missing = at(view, "missing");
  if (truthy(missing)) return [[`KPI ${pyStrOf(at(k, "number"))}: ${pyStrOf(missing)} is missing`, pyStrOf(missing), missingField(view)]];
  if (truthy(get(view, "target_follow"))) return [];
  if (truthy(get(view, "not_due"))) return [];
  const out: Need[] = [];
  if (kpiRemarkRequired(view) && words(col(row, "explanation")) < MIN_EXPLAIN_WORDS) {
    const n = pyStrOf(at(k, "number"));
    out.push([truthy(at(view, "needs_notes")) ? `KPI ${n} is off plan: add a remark` : `KPI ${n}: add a remark`, "a remark", "explanation"]);
  }
  return out;
}

function apNeeds3(ap: unknown, row: unknown): Need[] {
  const number = at(ap, "number");
  const label = truthy(number) ? String(number) : `Action plan ${str(at(ap, "name"))}`;
  if (isCarry(row)) return [];
  const out: Need[] = [];
  if (apStatus(ap, row) === null) {
    if (apIsMeasured(ap)) {
      const u = at(ap, "target_unit");
      out.push([`${label}: give the figure to date${truthy(u) ? ` in ${String(u)}` : ""}`, "the figure", "actual"]);
    } else out.push([`${label}: give the percentage done`, "the % done", "pct_done"]);
  }
  if (!pyStrip(orEmpty(col(row, "note")))) out.push([`${label}: add a note`, "a note", "note"]);
  return out;
}

function indNeeds3(ind: unknown, row: unknown): Need[] {
  const label = `Indicator "${pyStrOf(at(ind, "name"))}"`;
  if (!truthy(row)) return [[`${label}: enter the reading`, "the reading", "reading"]];
  const out: Need[] = [];
  if (at(ind, "trigger_level") !== null && at(row, "reading") === null) out.push([`${label}: enter the reading`, "the reading", "reading"]);
  if (truthy(at(row, "trigger_fired")) && !pyStrip(orEmpty(at(row, "response_taken")))) {
    const resp = at(ind, "response");
    out.push([`${label} fired its trigger: say what response was taken (${pyHead(truthy(resp) ? String(resp) : "the pre-agreed one", 80)})`, "the response taken", "response_taken"]);
  }
  return out;
}

const pairs = (xs: Need[]): [string, string][] => xs.map(([g, w]) => [g, w]);

/** _kpi_needs */
export function kpiNeeds(k: unknown, row: unknown, view: Dict): [string, string][] {
  return pairs(kpiNeeds3(k, row, view));
}
/** kpi_gaps */
export function kpiGaps(k: unknown, row: unknown, view: Dict): string[] {
  return kpiNeeds3(k, row, view).map(([g]) => g);
}
/** _ap_needs */
export function apNeeds(ap: unknown, row: unknown): [string, string][] {
  return pairs(apNeeds3(ap, row));
}
/** ap_gaps */
export function apGaps(ap: unknown, row: unknown): string[] {
  return apNeeds3(ap, row).map(([g]) => g);
}
/** _ind_needs */
export function indNeeds(ind: unknown, row: unknown): [string, string][] {
  return pairs(indNeeds3(ind, row));
}
/** ind_gaps */
export function indGaps(ind: unknown, row: unknown): string[] {
  return indNeeds3(ind, row).map(([g]) => g);
}

/** needs3: [(sentence, short words, field)] of a row of any kind (a KPI needs its view). */
export function needs3(kind: string, it: unknown, row: unknown, view: Nullable<Dict> = null): Need[] {
  if (kind === "kpi") {
    if (view === null) throw new PyError("TypeError", "'NoneType' object is not subscriptable");
    return kpiNeeds3(it, row, view);
  }
  return kind === "ap" ? apNeeds3(it, row) : indNeeds3(it, row);
}

/** need_fields: the form boxes a row still needs, in order, once each. */
export function needFields(kind: string, it: unknown, row: unknown, view: Nullable<Dict> = null): string[] {
  const out: string[] = [];
  for (const [, , f] of needs3(kind, it, row, view)) if (!out.includes(f)) out.push(f);
  return out;
}

/** _needs_words */
export function needsWords(ps: readonly (readonly [string, string])[]): string {
  return `Needs ${ps.map(([, w]) => w).join(", ")}`;
}

/** item_sub: the words under an item in the progress list (its state, and what is still missing). */
export function itemSub(it: Dict, kind: string): string {
  const remarkIn = () => !!pyStrip(orEmpty(col(at(it, "row"), "explanation")));
  if (kind === "kpi") {
    if (at(it, "state") === "approved_without") return "Not in · approved without it";
    const v = at(it, "view") as Dict;
    if (truthy(get(v, "not_due"))) {
      if (truthy(get(v, "target_follow"))) return remarkIn() ? `${TARGET_FOLLOW_WORDS} · remark in` : `${TARGET_FOLLOW_WORDS} · remark optional`;
      return remarkIn() ? "Not due · remark in" : "Not due · nothing asked";
    }
    if (truthy(at(v, "missing")) && !truthy(at(it, "has_actual"))) return "Figure to enter";
    if (!truthy(at(v, "rag"))) return `Needs ${pyStrOf(at(v, "missing"))}`;
    const label = pyStrOf(at(v, "rag_label"));
    if (!kpiRemarkRequired(v)) return `${label} · no note needed`;
    const st = at(it, "state");
    const editing = st === "open" || st === "sent_back";
    if (!truthy(at(v, "needs_notes")) && !editing) return `${label} · ${remarkIn() ? "note in" : "no note needed"}`;
    const ps = editing ? kpiNeeds(it, at(it, "row"), v) : [];
    return `${label} · ${ps.length ? needsWords(ps) : "note in"}`;
  }
  if (kind === "ap") {
    const st = apStatus(it, at(it, "row"));
    const base = st ? (AP_STATUS_LABEL[st] ?? "") : "Action plan · you update it";
    const ps = at(it, "state") === "open" ? apNeeds(it, at(it, "row")) : [];
    if (!ps.length) return base;
    return st ? `${base} · ${needsWords(ps)}` : needsWords(ps);
  }
  const row = at(it, "row");
  const ps = at(it, "state") === "open" ? pairs(indNeeds3(it, row)) : [];
  if (ps.length) return needsWords(ps);
  return truthy(row) && at(row, "reading") !== null ? "Reading in" : "Leading indicator";
}

/** apFig re-exported for readers that format an AP figure next to these helpers. */
export { apFig };
