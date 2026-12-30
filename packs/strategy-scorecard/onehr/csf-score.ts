/**
 * CSF score engine (slice C1a): KPI score, RAG, parts figure, BU / CSF weighting, roll-ups, year to date and achievement.
 *
 * Ported from OneHR @ rev-a, source_module (function names are the source's, camel-cased; the line of each
 * is in CSF-PORT.md). Pure: no database, no clock, no I/O. Every function is checked against the fixture the source itself produced
 * (scripts/onehr-parity/csf/fixtures/csf-c1a-rev-a.json). Floats are kept bit for bit (see csf-py.ts).
 */
import { type Dict, PyError, halfUpInt, isDict, num, pyG, pyRound, pySum, rowget, truthy } from "./csf-py";

type Nullable<T> = T | null;

/** `(direction or "higher") == "lower"` */
function isLower(direction: unknown): boolean {
  return (truthy(direction) ? direction : "higher") === "lower";
}

// ---- year to date (source_module csf_ytd, csf_phasing_ytds) ----

export const YTD_BASES = ["sum", "average", "latest"] as const;

/** csf_ytd: a month-keyed mapping or a list from month 1. Returns [value, why]: why names the first month missing, or "a YTD basis". */
export function csfYtd(valuesByMonth: Dict | readonly unknown[] | null | undefined, basis: unknown, excluded: Iterable<unknown> = []): [Nullable<number>, Nullable<string>] {
  if (typeof basis !== "string" || !(YTD_BASES as readonly string[]).includes(basis)) return [null, "a YTD basis"];
  let seq: unknown[];
  if (isDict(valuesByMonth)) {
    const keys = Object.keys(valuesByMonth).filter((k) => /^-?\d+$/.test(k));
    const n = keys.length ? Math.max(0, ...keys.map(Number)) : 0;
    seq = [];
    for (let m = 1; m <= n; m++) seq.push(valuesByMonth[String(m)]);
  } else seq = Array.from((valuesByMonth ?? []) as readonly unknown[]);
  if (seq.length === 0) return [null, "month 1"];
  const skip = new Set<number>();
  for (const m of excluded ?? []) if (typeof m === "number" && Number.isInteger(m) && m >= 1 && m < seq.length) skip.add(m);
  const vals: number[] = [];
  for (let i = 1; i <= seq.length; i++) {
    if (skip.has(i)) continue;
    const v = num(seq[i - 1]);
    if (v === null) return [null, `month ${i}`];
    vals.push(v);
  }
  if (basis === "sum") return [pySum(vals), null];
  if (basis === "average") return [pySum(vals) / vals.length, null];
  return [vals[vals.length - 1] as number, null];
}

/** csf_phasing_ytds: the plan to date for each of the 12 months. */
export function csfPhasingYtds(planMonths: readonly unknown[] | null | undefined, basis: unknown, excluded: Iterable<unknown> = []): Nullable<number>[] {
  const pm: unknown[] = Array.from(planMonths ?? []).slice(0, 12);
  while (pm.length < 12) pm.push(null);
  const ex = Array.from(excluded ?? []);
  const out: Nullable<number>[] = [];
  for (let m = 1; m <= 12; m++) out.push(csfYtd(pm.slice(0, m), basis, ex)[0]);
  return out;
}

// ---- one KPI's score (csf_gate_stretch_problem, csf_stretch_ytd, csf_kpi_score) ----

/** The sentence naming a gate's stretch that is on the wrong side of its target; null when it is in order or absent. */
export function csfGateStretchProblem(direction: unknown, target: unknown, stretch: unknown): Nullable<string> {
  const s = num(stretch);
  if (s === null) return null;
  const g = num(target);
  if (g === null) return "the target (the stretch needs one to be beyond)";
  const lower = isLower(direction);
  if (lower ? s <= g : s >= g) return null;
  return `the stretch ${pyG(s)} is ${lower ? "above" : "below"} the target ${pyG(g)} (${lower ? "lower" : "higher"}-is-better)`;
}

/** The stretch scaled to the plan to date, or null. */
export function csfStretchYtd(planYtd: unknown, target: unknown, stretch: unknown, direction: unknown, isGate: unknown): Nullable<number> {
  const p = num(planYtd);
  const g = num(target);
  const s = num(stretch);
  if (p === null || g === null || s === null || g === 0) return null;
  if (truthy(isGate)) {
    if (p * g <= 0 || s === g || truthy(csfGateStretchProblem(direction, g, s))) return null;
  }
  return s === g ? p : (p * s) / g;
}

/** csf_kpi_score: [score 0..120 or null, why or null]. 0 below the threshold, 50 at it, 100 on target, 120 at the stretch. */
export function csfKpiScore(
  actualYtd: unknown,
  planYtd: unknown,
  threshold: unknown,
  target: unknown,
  stretch: unknown,
  direction: unknown,
  isGate: unknown,
): [Nullable<number>, Nullable<string>] {
  let a = num(actualYtd);
  let p = num(planYtd);
  if (a === null) return [null, "the actual to date"];
  if (p === null) return [null, "the plan to date"];
  const lower = isLower(direction);
  if (truthy(isGate)) {
    if (truthy(csfGateStretchProblem(direction, target, stretch))) return [null, "a target and stretch in order for this gate's direction"];
    const met = lower ? a <= p : a >= p;
    if (!met) return [0.0, null];
    let st = csfStretchYtd(p, target, stretch, direction, true);
    if (st === null) return [100.0, null];
    if (lower) {
      a = -a;
      p = -p;
      st = -st;
    }
    if (a >= st) return [120.0, null];
    return [100.0 + (20.0 * (a - p)) / (st - p), null];
  }
  const t = num(threshold);
  const g = num(target);
  const s = num(stretch);
  if (g === null) return [null, "the target"];
  if (g === 0) return [null, "a target that is not 0"];
  if (p === 0) return [null, "a plan to date that is not 0"];
  if (t === null) return [null, "the threshold"];
  let thr = t === g ? p : (p * t) / g;
  let str: Nullable<number> = s !== null ? (s === g ? p : (p * s) / g) : null;
  if (lower) {
    a = -a;
    p = -p;
    thr = -thr;
    str = str !== null ? -str : null;
  }
  if (str === null) {
    if (!(thr <= p)) return [null, "a threshold and target in order for this KPI's direction"];
  } else if (!(thr <= p && p <= str)) {
    return [null, "a threshold, target and stretch in order for this KPI's direction"];
  }
  if (a < thr) return [0.0, null];
  if (a < p) return [50.0 + (50.0 * (a - thr)) / (p - thr), null];
  if (str === null) return [100.0, null];
  if (a < str) return [100.0 + (20.0 * (a - p)) / (str - p), null];
  return [120.0, null];
}

// ---- target to follow (csf_target_follow, csf_kpi_target_follow) ----

export const TARGET_FOLLOW_WORDS = "Target to follow";
export const TARGET_FOLLOW_TITLE = "The BU has not set this KPI's target yet. It is not scored until it is.";

/** A KPI whose BU has not set its threshold or target yet (a gate or a part never is). */
export function csfTargetFollow(isGate: unknown, threshold: unknown, target: unknown, parentKpiId: unknown = null): boolean {
  return !truthy(isGate) && !truthy(parentKpiId) && (num(threshold) === null || num(target) === null);
}

/** csf_target_follow over a KPI row; false for anything that is not a row carrying threshold, target and is_gate. */
export function csfKpiTargetFollow(k: unknown): boolean {
  if (!isDict(k)) return false;
  if (!("threshold" in k) || !("target" in k) || !("is_gate" in k)) return false;
  return csfTargetFollow(k["is_gate"], k["threshold"], k["target"], "parent_kpi_id" in k ? k["parent_kpi_id"] : null);
}

// ---- RAG (csf_kpi_rag) ----

export type Rag = "red" | "amber" | "blue" | "green";

/** Red above 10% adverse (or a fired trigger), amber for any adverse (or more than 1 month late), blue at the stretch, else green. */
export function csfKpiRag(
  actualYtd: unknown,
  planYtd: unknown,
  direction: unknown,
  stretchYtd: unknown,
  triggerFired: unknown = false,
  apMonthsLate: unknown = 0,
): Nullable<Rag> {
  const a = num(actualYtd);
  const p = num(planYtd);
  if (a === null || p === null) return null;
  const lower = isLower(direction);
  const gap = lower ? a - p : p - a;
  let adverse: number;
  if (p === 0) adverse = gap > 0 ? Infinity : 0.0;
  else adverse = pyRound(gap / Math.abs(p), 9);
  if (truthy(triggerFired) || adverse > 0.1) return "red";
  if (adverse > 0 || (num(apMonthsLate) || 0) > 1) return "amber";
  const st = num(stretchYtd);
  if (st !== null && (lower ? a <= st : a >= st)) return "blue";
  return "green";
}

// ---- KPIs with parts (csf_parts_*) ----

export const PARTS_KINDS = ["sum", "average", "either", "rule"] as const;
export const PART_ROLES = ["scored", "watch", "total"] as const;
export const PARTS_SENT_STATES = ["submitted", "approved", "sent_back"] as const;

/** csf_parts_rule: how a rule-kind KPI's parts roll up, read from the file's score-rule words. */
export function csfPartsRule(scoreRule: unknown): [string, Nullable<number>] {
  const t = (truthy(scoreRule) ? String(scoreRule) : "").toLowerCase();
  if (/\bhits?\b/.test(t)) {
    const m = /(\d+(?:\.\d+)?)\s*%/.exec(t);
    if (m) return ["hit_rate", Number(m[1]) / 100.0];
  }
  if ((t.includes("point") || /\bpts?\b/.test(t)) && (t.includes("gain") || t.includes("combined") || t.includes("sum"))) return ["point_gain", null];
  return ["average", null];
}

/** One part's achievement against its plan: 1.0 on plan, 0.85 for 15% adverse; a zero plan is 1.0 or 0.0. */
export function csfPartAchievement(actual: unknown, plan: unknown, direction: unknown): Nullable<number> {
  const a = num(actual);
  const p = num(plan);
  if (a === null || p === null) return null;
  const gap = isLower(direction) ? a - p : p - a;
  if (p === 0) return gap <= 0 ? 1.0 : 0.0;
  return pyRound(1.0 - gap / Math.abs(p), 9);
}

/** The plan a hit-rate KPI's rate is scored against: its target as a share (60 or 0.6 is 0.6), else 1.0. */
export function csfHitRatePlan(target: unknown): number {
  const t = num(target);
  if (t === null || t <= 0) return 1.0;
  return t > 1 ? t / 100.0 : t;
}

export interface PartLine {
  id: unknown;
  label: unknown;
  role: unknown;
  actual: Nullable<number>;
  plan: Nullable<number>;
  achievement: Nullable<number>;
  rag: Nullable<Rag>;
  [extra: string]: unknown;
}

export interface PartsFigure {
  kind: unknown;
  rule: Nullable<string>;
  actual: Nullable<number>;
  plan: Nullable<number>;
  achievement: Nullable<number>;
  rag: Nullable<Rag>;
  missing: unknown[];
  partial: boolean;
  watch: unknown[];
  force_red: boolean;
  not_due: boolean;
  parts: PartLine[];
}

function dictGet(d: unknown, key: unknown): unknown {
  if (!isDict(d)) return undefined;
  return d[String(key)];
}

/** The figure of a KPI with parts for one month; `monthRows` is {part id: {actual, plan}}. */
export function csfPartsFigure(parent: unknown, parts: readonly unknown[] | null | undefined, monthRows: unknown): PartsFigure {
  const kindRaw = rowget(parent, "parts_kind");
  const kind = truthy(kindRaw) ? kindRaw : "average";
  const [rule, mark] = kind === "rule" ? csfPartsRule(rowget(parent, "score_rule")) : [null, null];
  const pdir = rowget(parent, "direction", "higher");
  const rows = truthy(monthRows) ? monthRows : {};
  const out: PartsFigure = {
    kind,
    rule,
    actual: null,
    plan: null,
    achievement: null,
    rag: null,
    missing: [],
    partial: false,
    watch: [],
    force_red: false,
    not_due: false,
    parts: [],
  };
  const due: PartLine[] = [];
  for (const p of parts ?? []) {
    const role = rowget(p, "part_role", "scored");
    const nameV = rowget(p, "name", "");
    const label = truthy(nameV) ? nameV : rowget(p, "number", "");
    const r = dictGet(rows, rowget(p, "id"));
    const rd: Dict = truthy(r) && isDict(r) ? r : {};
    const a = num(rd["actual"]);
    const pl = num(rd["plan"]);
    const pd = rowget(p, "direction", pdir);
    const line: PartLine = { id: rowget(p, "id"), label, role, actual: a, plan: pl, achievement: csfPartAchievement(a, pl, pd), rag: csfKpiRag(a, pl, pd, null) };
    out.parts.push(line);
    if (role === "watch") {
      out.watch.push(label);
      continue;
    }
    if (role !== "scored") continue;
    if (pl === null) continue;
    due.push(line);
    if (a === null) out.missing.push(label);
  }
  if (due.length === 0) {
    out.not_due = true;
    return out;
  }
  if (out.missing.length > 0) {
    out.partial = true;
    return out;
  }
  if (kind === "sum" || rule === "point_gain") {
    const a = pySum(due.map((x) => x.actual as number));
    const pl = pySum(due.map((x) => x.plan as number));
    out.actual = a;
    out.plan = pl;
    out.achievement = csfPartAchievement(a, pl, pdir);
    out.rag = csfKpiRag(a, pl, pdir, null);
    return out;
  }
  if (rule === "hit_rate") {
    const hits = due.filter((x) => (x.achievement as number) >= (mark as number) - 1e-9).length;
    const rate = pyRound(hits / due.length, 9);
    const plan = csfHitRatePlan(rowget(parent, "target"));
    out.actual = rate;
    out.plan = plan;
    out.achievement = csfPartAchievement(rate, plan, "higher");
    out.rag = csfKpiRag(rate, plan, "higher", null);
    return out;
  }
  const ach = pyRound(pySum(due.map((x) => x.achievement as number)) / due.length, 9);
  out.actual = ach;
  out.plan = 1.0;
  out.achievement = ach;
  out.rag = csfKpiRag(ach, 1.0, "higher", null);
  if (kind === "either" && due.some((x) => x.rag === "red")) {
    out.force_red = true;
    out.rag = "red";
  }
  return out;
}

/** The year to date of a KPI with parts at `month`: each part's own year to date against its own plan to date, then one csfPartsFigure. */
export function csfPartsYtd(
  parent: unknown,
  parts: readonly unknown[] | null | undefined,
  plans: unknown,
  actuals: unknown,
  month: number,
  sentMonths: Iterable<number> | null | undefined,
  exclActual: Iterable<number> = [],
  exclPlan: Iterable<number> = [],
): PartsFigure {
  const rows: Dict = {};
  const extra: Dict = {};
  const sent = new Set<number>(sentMonths ?? []);
  for (const p of parts ?? []) {
    const pid = rowget(p, "id");
    const basis = rowget(p, "ytd_basis") || rowget(parent, "ytd_basis") || "sum";
    const planList = dictGet(plans, pid);
    const pm: unknown[] = Array.isArray(planList) ? [...planList] : [];
    while (pm.length < 12) pm.push(null);
    const actsRaw = dictGet(actuals, pid);
    const acts: Dict = truthy(actsRaw) && isDict(actsRaw) ? actsRaw : {};
    if (month - 1 >= pm.length || month - 1 < -pm.length) throw new PyError("IndexError", "list index out of range");
    const mAct = num(acts[String(month)]);
    const mPlan = num(pm[month - 1]);
    let ytd: Nullable<number> = null;
    let planYtd: Nullable<number> = null;
    if (mPlan !== null) {
      const off = new Set<number>();
      for (let m = 1; m < month; m++) if (num(pm[m - 1]) === null) off.add(m);
      planYtd = csfPhasingYtds(pm, basis, new Set([...(exclPlan ?? []), ...off]))[month - 1] as Nullable<number>;
      if (mAct !== null) {
        const seq: Dict = {};
        for (let m = 1; m <= month; m++) seq[String(m)] = m === month || sent.has(m) ? acts[String(m)] : null;
        ytd = csfYtd(seq, basis, new Set([...(exclActual ?? []), ...off]))[0];
      }
    }
    rows[String(pid)] = { actual: ytd, plan: planYtd };
    extra[String(pid)] = { month_actual: mAct, month_plan: mPlan, ytd, plan_ytd: planYtd };
  }
  const fig = csfPartsFigure(parent, parts, rows);
  for (const line of fig.parts) {
    const e = extra[String(line.id)];
    if (isDict(e)) Object.assign(line, e);
  }
  return fig;
}

/** The figure a KPI with parts is scored on: [actual, plan, direction]; a share of plan (percent) for every kind but sum and point gain. */
export function csfPartsShare(fig: unknown): Nullable<[number, number, Nullable<string>]> {
  if (!isDict(fig)) return null;
  if (fig["actual"] === null || fig["actual"] === undefined || fig["plan"] === null || fig["plan"] === undefined) return null;
  if (!("kind" in fig)) throw new PyError("KeyError", "kind");
  const actual = fig["actual"] as number;
  const plan = fig["plan"] as number;
  if (fig["kind"] === "sum" || fig["rule"] === "point_gain") return [actual, plan, null];
  return [pyRound(actual * 100.0, 9), pyRound(plan * 100.0, 9), "higher"];
}

/** True when a KPI with parts is scored as a share of plan: every kind but sum and a point-gain rule. */
export function csfPartsIsShare(k: unknown): boolean {
  const kind = rowget(k, "parts_kind");
  if (!truthy(kind) || kind === "sum") return false;
  return !(kind === "rule" && csfPartsRule(rowget(k, "score_rule"))[0] === "point_gain");
}

/** The figure a share-of-plan KPI is on plan at: 100, or the card's target x 100 for a hit rate. */
export function csfPartsSharePlan(k: unknown): Nullable<number> {
  if (!csfPartsIsShare(k)) return null;
  if (rowget(k, "parts_kind") === "rule" && csfPartsRule(rowget(k, "score_rule"))[0] === "hit_rate") return pyRound(csfHitRatePlan(rowget(k, "target")) * 100.0, 9);
  return 100.0;
}

/** A share-of-plan KPI's achievement (percent). */
export function csfPartsShareAchievement(value: unknown, sharePlan: unknown): Nullable<number> {
  return csfAchievement(value, sharePlan, "higher");
}

/** A KPI figure's achievement: a top KPI with parts is read as a share of plan, any other against `plan`. */
export function csfKpiFigureAchievement(k: unknown, actual: unknown, plan: unknown, direction: unknown = null): Nullable<number> {
  if (!truthy(rowget(k, "parent_kpi_id"))) {
    const sp = csfPartsSharePlan(k);
    if (sp !== null) return csfPartsShareAchievement(actual, sp);
  }
  return csfAchievement(actual, plan, direction !== null ? direction : rowget(k, "direction"));
}

/** The (threshold, target, stretch) a KPI with parts is scored with: its own, mirrored about the target for a lower-is-better share. */
export function csfPartsLines(parent: unknown, fig: unknown): [unknown, unknown, unknown] {
  const thr = rowget(parent, "threshold");
  const tgt = rowget(parent, "target");
  const stc = rowget(parent, "stretch");
  const share = fig !== null && fig !== undefined && !(isDict(fig) && (fig["kind"] === "sum" || fig["rule"] === "point_gain"));
  const dir = rowget(parent, "direction");
  if (!share || (truthy(dir) ? dir : "higher") !== "lower") return [thr, tgt, stc];
  const t = num(tgt);
  if (t === null) return [thr, tgt, stc];
  const mirror = (v: unknown): Nullable<number> => {
    const n = num(v);
    return n === null ? null : pyRound(2 * t - n, 9);
  };
  return [mirror(thr), t, mirror(stc)];
}

// ---- weighting (csf_weights_problem, BuScore, csf_bu_score) ----

function listOf(x: unknown): unknown[] {
  return Array.isArray(x) ? x : [];
}

/** The sentence naming what is wrong with a BU's weights (CSF weights and each CSF's KPI weights add up to 100), or null. */
export function csfWeightsProblem(factors: unknown): Nullable<string> {
  const fs = listOf(factors);
  if (fs.length === 0) return "a CSF";
  let tot = 0.0;
  for (let i = 1; i <= fs.length; i++) {
    const f = fs[i - 1];
    if (!isDict(f)) throw new PyError("AttributeError", "get");
    const w = num(f["weight"]);
    if (w === null) return `the weight of CSF ${i}`;
    tot += w;
    const kw = listOf(f["kpis"]).map((k) => (isDict(k) ? num(k["weight"]) : null));
    if (kw.length === 0) return `the KPIs of CSF ${i}`;
    if (kw.some((x) => x === null)) return `a KPI weight in CSF ${i}`;
    if (Math.abs(pySum(kw as number[]) - 100.0) > 1e-6) return `the KPI weights of CSF ${i} to add up to 100`;
  }
  if (Math.abs(tot - 100.0) > 1e-6) return "the CSF weights to add up to 100";
  return null;
}

/** (value, covered, total) as csfBuScore returns it, plus the basis it was worked out over (n_all KPIs, not_due of them left out). */
export class BuScore {
  readonly value: Nullable<number>;
  readonly covered: number;
  readonly total: number;
  readonly nAll: number;
  readonly notDue: number;
  constructor(value: Nullable<number>, covered: number, total: number, nAll: Nullable<number> = null, notDue = 0) {
    this.value = value;
    this.covered = covered;
    this.total = total;
    this.nAll = nAll === null ? total : nAll;
    this.notDue = notDue;
  }
  get allNotDue(): boolean {
    return this.nAll > 0 && this.notDue === this.nAll;
  }
}

/**
 * A BU's (or one CSF's) weighted score: sum over CSFs of (CSF weight x sum over its KPIs of (KPI weight x KPI score)) / 10000, over the
 * KPIs due that month with weights re-scaled to 100 inside their CSF and the CSFs to 100 across the unit. A number only when complete:
 * every due KPI scored and the weights right; never a partial figure printed as a total.
 */
export function csfBuScore(factors: unknown): BuScore {
  let total = 0;
  let covered = 0;
  let nAll = 0;
  const due: [Dict, Dict[]][] = [];
  for (const f of listOf(factors)) {
    if (!isDict(f)) throw new PyError("AttributeError", "get");
    const kd: Dict[] = [];
    for (const k of listOf(f["kpis"])) {
      nAll += 1;
      if (!isDict(k)) throw new PyError("AttributeError", "get");
      if (truthy(k["not_due"])) continue;
      kd.push(k);
      total += 1;
      if (num(k["score"]) !== null) covered += 1;
    }
    if (kd.length > 0) due.push([f, kd]);
  }
  const nd = nAll - total;
  if (total === 0 || covered < total || truthy(csfWeightsProblem(factors))) return new BuScore(null, covered, total, nAll, nd);
  const wsum = pySum(due.map(([f]) => num(f["weight"]) as number));
  const fscale = 100.0 / wsum;
  let value = 0.0;
  for (const [f, kd] of due) {
    const kscale = 100.0 / pySum(kd.map((k) => num(k["weight"]) as number));
    value += (num(f["weight"]) as number) * fscale * pySum(kd.map((k) => (num(k["weight"]) as number) * kscale * (num(k["score"]) as number)));
  }
  return new BuScore(value / 10000.0, covered, total, nAll, nd);
}

/** 'from 3 of 4 KPIs · 1 not due' when a score was worked out with some KPIs not due; '' otherwise; 'Not due' when none was due. */
export function csfScoreBasisWords(score: { notDue?: number; nAll?: number } | null | undefined): string {
  const nd = score?.notDue ?? 0;
  const nAll = score?.nAll ?? 0;
  if (!nd) return "";
  if (nd === nAll) return "Not due";
  return `from ${nAll - nd} of ${nAll} KPIs · ${nd} not due`;
}

/** A BG's score from its BUs, or the Group's from its BGs: the equal-weight mean; partial when any input has no value. */
export function csfRollupEqual(scores: readonly unknown[] | null | undefined): [Nullable<number>, number, number] {
  const vals: Nullable<number>[] = [];
  for (let x of scores ?? []) {
    if (x instanceof BuScore) x = x.value;
    else if (Array.isArray(x)) x = x.length > 0 ? x[0] : null;
    vals.push(num(x));
  }
  const total = vals.length;
  const covered = vals.filter((v) => v !== null).length;
  if (total === 0 || covered < total) return [null, covered, total];
  return [pySum(vals as number[]) / total, covered, total];
}

// ---- how a score reads (csf_score_round / text / colour / view) ----

export type Tint = "blue" | "green" | "amber" | "red";

/** A score rounded half up to a whole percent. */
export function csfScoreRound(score: unknown): Nullable<number> {
  const v = num(score);
  return v === null ? null : halfUpInt(v);
}

export function csfScoreText(score: unknown): string {
  const v = csfScoreRound(score);
  return v === null ? "" : `${v}%`;
}

/** Blue from 120, green from 100, amber from 90, else red, on the rounded score. */
export function csfScoreColour(score: unknown): Nullable<Tint> {
  const v = csfScoreRound(score);
  if (v === null) return null;
  if (v >= 120) return "blue";
  if (v >= 100) return "green";
  if (v >= 90) return "amber";
  return "red";
}

export function csfScoreView(score: unknown): [string, Nullable<Tint>] {
  return [csfScoreText(score), csfScoreColour(score)];
}

// ---- achievement (csf_achievement, csf_ach_*) ----

export const ACH_CAP = 120.0;
export const ACH_PROBLEM = 80.0;
export const ACH_RED = 90.0;
export const ACH_LAG_MONTHS = 3;

/** actual over plan as a percent, direction-aware; lower-is-better is plan over actual, capped at 120 for a zero actual. */
export function csfAchievement(actual: unknown, plan: unknown, direction: unknown = "higher"): Nullable<number> {
  const a = num(actual);
  const p = num(plan);
  if (a === null || p === null || p <= 0) return null;
  if ((truthy(direction) ? direction : "higher") === "lower") {
    if (a < 0) return null;
    return a === 0 ? ACH_CAP : (p / a) * 100.0;
  }
  return (a / p) * 100.0;
}

export function csfAchRound(v: unknown): Nullable<number> {
  const x = num(v);
  return x === null ? null : halfUpInt(x);
}

export function csfAchText(v: unknown, dash = "–"): string {
  const r = csfAchRound(v);
  return r === null ? dash : `${r}%`;
}

export function csfAchTint(v: unknown): "" | Tint {
  const r = csfAchRound(v);
  if (r === null) return "";
  if (r >= 120) return "blue";
  if (r >= 100) return "green";
  if (r >= ACH_RED) return "amber";
  return "red";
}

/** True when the rounded achievement is under 80%. */
export function csfAchProblem(v: unknown): boolean {
  const r = csfAchRound(v);
  return r !== null && r < ACH_PROBLEM;
}

/** Weighted mean of capped achievements; [null, covered, n] unless every item has a value and the weights are above 0. */
export function csfAchWeighted(items: readonly (readonly [unknown, unknown])[] | null | undefined, cap: number | null = null): [Nullable<number>, number, number] {
  const list = Array.from(items ?? []);
  const c = cap === null ? ACH_CAP : cap;
  let covered = 0;
  let wsum = 0.0;
  let acc = 0.0;
  for (const [v, w] of list) {
    let wn = num(w);
    wn = wn === null || wn < 0 ? 0.0 : wn;
    const x = num(v);
    if (x !== null) {
      covered += 1;
      acc += wn * Math.min(x, c);
    }
    wsum += wn;
  }
  if (list.length === 0 || covered < list.length || wsum <= 0) return [null, covered, list.length];
  return [acc / wsum, covered, list.length];
}
