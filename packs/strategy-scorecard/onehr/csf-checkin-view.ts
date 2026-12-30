// OneHR CSF port, C4a piece 2a (part 1): the check-in's KPI card readers. ONE function works a KPI's month out (kpiView); the page computes nothing.
// Source: OneHR @ rev-a. source_module_checkin: get_period 464, pm_status 468, month_end_iso 487, _plan_fy 456, _mine 317,
//   _latest_ap_update 676, kpi_ap_lateness 697, kpi_triggers 731, excluded_months 764, kpi_plan_nd 772, excluded_split 783, kpi_parts 835, parts_rows 843,
//   _parts_view 857, part_live 887, plan_to_date 917, kpi_view 923, _kpi_view_score 984, _kpi_why_off 1016, card_json 1234.
//   source_module: csf_without_months 2009, csf_not_due_words 2102, csf_not_due_picks 2142, csf_target_follow_picks 2149, csf_plan_nd_map 2345,
//   csf_exclusion_words 2387.
// Rules kept from S: an earlier month counts toward the year to date once SENT (submitted, approved or sent back); a month approved without the KPI leaves
// both sides; a KPI not due this month (frequency, or no plan) and a "Target to follow" KPI take the remark-only path; a KPI with
// parts waits for every due scored part; a draft action-plan update or indicator reading counts only for its owner or the
// coordinator's table (COORD).
// Every database read is one store call (CheckinViewStore); the SQL S runs is written beside each method. Rows are plain objects keyed as S's columns.
import { apStatusOf } from "./csf-action-status";
import { csfExcludedFor, csfKpiDue, csfNextDueMonth, csfNotDueOnly, csfPlanNdMonths, csfPlanNdWhy, csfPlanNdWords } from "./csf-periods";
import { type Dict, PyDate, PyError, isDict, num, pyRound, pySum, rowget, truthy } from "./csf-py";
import { pyStrip } from "./csf-pytext";
import {
  TARGET_FOLLOW_WORDS, csfKpiRag, csfKpiScore, csfKpiTargetFollow, csfPartsLines, csfPartsShare, csfPartsYtd, csfPhasingYtds, csfScoreText,
  csfStretchYtd, csfYtd,
} from "./csf-score";
import { MONTH_NAMES, RAG_LABEL, apMonthsLate, col, fval, kpiRemarkRequired, monthNameOf, monthStartEnd, varianceWords } from "./csf-checkin-pure";

export type Row = Dict;
/** The viewer of a CSF coordinator's table: every draft of the unit counts (S COORD). */
export const COORD: unique symbol = Symbol("COORD");
export type Viewer = number | null | typeof COORD;
/** S's PLAN_ND_COLS: what csf_plan_nd_map reads of a KPI. */
export const PLAN_ND_COLS = ["id", "plan_id", "number", "frequency", "ytd_basis", "is_gate", "threshold", "target", "parent_kpi_id", "parts_kind", "group_std_ord", "direction", "group_unit_weight", "weight"] as const;
export const FREQ_WORD: Readonly<Record<string, string>> = { monthly: "monthly", bimonthly: "every 2 months", quarterly: "quarterly", annual: "yearly" };

export interface CheckinViewStore {
  /** SELECT * FROM csf_periods WHERE fy=? AND month=? */
  period(fy: unknown, month: number): Row | null;
  /** SELECT status FROM csf_plan_months WHERE plan_id=? AND month=? */
  planMonthStatus(planId: unknown, month: number): string | null;
  /** SELECT fy FROM csf_plans WHERE id=? (null when no plan) */
  planFy(planId: unknown): unknown;
  /** SELECT plan_id, month, missing_kpis FROM csf_plan_months WHERE status='approved' AND missing_kpis IS NOT NULL AND plan_id IN (...) */
  approvedPlanMonths(planIds: readonly unknown[]): Row[];
  /** csf_plan_nd_map's ONE statement, in S's order: top-level KPIs (parent_kpi_id IS NULL) whose plan_id is in planIds OR id is in kpiIds, each with
   * PLAN_ND_COLS plus src 'p' rows (LEFT JOIN csf_phasing: ph_month, ph_plan) UNION ALL src 'a' rows (approved csf_months: ph_month = month,
   * ph_plan = actual IS NOT NULL). */
  planNdRows(planIds: readonly unknown[], kpiIds: readonly unknown[]): Row[];
  /** SELECT month, plan_month FROM csf_phasing WHERE kpi_id=? */
  phasing(kpiId: unknown): Row[];
  /** SELECT kpi_id, month, plan_month FROM csf_phasing WHERE kpi_id IN (...) */
  phasingOf(kpiIds: readonly unknown[]): Row[];
  /** SELECT * FROM csf_months WHERE kpi_id=? AND month<=? */
  kpiMonths(kpiId: unknown, upto: number): Row[];
  /** SELECT kpi_id, month, actual FROM csf_months WHERE kpi_id IN (...) AND month<=? */
  monthActuals(kpiIds: readonly unknown[], upto: number): Row[];
  /** SELECT month FROM csf_months WHERE kpi_id=? AND month<? AND status IN (PARTS_SENT_STATES) */
  sentMonths(kpiId: unknown, before: number): number[];
  /** SELECT * FROM csf_kpis_live WHERE parent_kpi_id=? AND part_role IS NOT NULL ORDER BY sort, number, id */
  partsOf(kpiId: unknown): Row[];
  /** SELECT * FROM csf_actions_live WHERE kpi_id=? (no ORDER BY: rowid order) */
  actionsOfKpi(kpiId: unknown): Row[];
  /** SELECT * FROM csf_action_updates WHERE action_id=? AND month<=? ORDER BY month DESC */
  apUpdatesDesc(actionId: unknown, upto: number): Row[];
  /** SELECT * FROM csf_indicators_live WHERE kpi_id=? (no ORDER BY: rowid order) */
  indicatorsOfKpi(kpiId: unknown): Row[];
  /** SELECT * FROM csf_indicator_readings WHERE indicator_id=? AND month<=? ORDER BY month DESC */
  readingsDesc(indicatorId: unknown, upto: number): Row[];
}

/** Python list indexing (negative wraps, out of range raises IndexError). */
function at<T>(xs: readonly T[], i: number): T {
  const j = i < 0 ? xs.length + i : i;
  if (j < 0 || j >= xs.length) throw new PyError("IndexError", "list index out of range");
  return xs[j] as T;
}
const monthName = (m: number): string => at(MONTH_NAMES, m - 1);
/** dict.fromkeys(xs) without None: first-seen order, no repeats. */
function uniq(xs: readonly unknown[] | null | undefined): unknown[] {
  const seen = new Set<string>();
  const out: unknown[] = [];
  for (const x of xs ?? []) {
    if (x === null || x === undefined) continue;
    const k = JSON.stringify(x);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(x);
    }
  }
  return out;
}

// ---- source_module readers and words ----
/** {plan id: {month: KPI numbers}} of the APPROVED unit-months approved without some KPI (numbers sorted; S holds a frozenset). */
export function csfWithoutMonths(store: CheckinViewStore, planIds: readonly unknown[] | null | undefined): Record<string, Record<string, string[]>> {
  const ids = uniq(planIds);
  const out: Record<string, Record<string, string[]>> = {};
  if (!ids.length) return out;
  for (const r of store.approvedPlanMonths(ids)) {
    const nums = [...new Set(String(r.missing_kpis ?? "").split(",").map(pyStrip).filter((x) => x))].sort();
    if (nums.length) (out[String(r.plan_id)] ??= {})[String(r.month)] = nums;
  }
  return out;
}

/** {kpi id: {month: why}} of months not due because of the plan; a KPI every month of which is due is left out. */
export function csfPlanNdMap(store: CheckinViewStore, planIds: readonly unknown[] = [], kpiIds: readonly unknown[] = [], without: Dict | null = null): Record<string, Record<number, string>> {
  const pids = uniq(planIds);
  const kids = uniq(kpiIds);
  if (!pids.length && !kids.length) return {};
  const ks = new Map<string, Row>();
  const pm = new Map<string, unknown[]>();
  const ap = new Map<string, Record<number, boolean>>();
  for (const r of store.planNdRows(pids, kids)) {
    const id = String(r.id);
    if (!ks.has(id)) ks.set(id, r);
    if (!pm.has(id)) pm.set(id, Array(12).fill(null));
    const series = pm.get(id)!;
    const phm = r.ph_month;
    if (phm === null || phm === undefined || !(Number(phm) >= 1 && Number(phm) <= 12)) continue;
    if (r.src === "a") {
      if (!ap.has(id)) ap.set(id, {});
      ap.get(id)![Number(phm)] = truthy(r.ph_plan);
    } else series[Number(phm) - 1] = r.ph_plan;
  }
  const wo = without ?? csfWithoutMonths(store, uniq([...ks.values()].map((k) => k.plan_id)));
  const out: Record<string, Record<number, string>> = {};
  for (const [kid, k] of ks) {
    const nd = csfPlanNdMonths(k, pm.get(kid), (wo as Dict)[String(k.plan_id)] ?? null, ap.get(kid) ?? null);
    if (Object.keys(nd).length) out[kid] = nd;
  }
  return out;
}

/** 'excludes March, approved without it'; the not-due part 'excludes January and February, not due' ('N months' past four); '' for a latest-figure KPI. */
export function csfExclusionWords(months: readonly number[] | null | undefined, basis: unknown, monthNames: readonly string[], notDue: readonly number[] | null | undefined = []): string {
  if (basis === "latest") return "";
  const nd = new Set(notDue ?? []);
  const names = (ms: number[]): string => {
    const n = ms.map((m) => at(monthNames, m - 1));
    return n.length === 1 ? n[0]! : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
  };
  const bits: string[] = [];
  const wo = (months ?? []).filter((m) => !nd.has(m));
  if (wo.length) bits.push(`excludes ${names(wo)}, approved without it`);
  const ndm = (months ?? []).filter((m) => nd.has(m));
  if (ndm.length) bits.push(`${wo.length ? "leaves out" : "excludes"} ${ndm.length <= 4 ? names(ndm) : `${ndm.length} months`}, not due`);
  return bits.join("; ");
}

const freqWord = (freq: unknown): string => {
  const f = pyStrip(String(freq ?? "")).toLowerCase();
  return FREQ_WORD[f] ?? f;
};

/** 'Not due in March · quarterly, next in June'; a month not due because of its plan names that instead. */
export function csfNotDueWords(freq: unknown, month: number, monthNames: readonly string[], planNd: unknown = null): string {
  const why = csfKpiDue(freq, month) ? csfPlanNdWhy(planNd, month) : null;
  if (truthy(why)) {
    const nxt = why === "none" ? csfNextDueMonth(freq, month, planNd) : null;
    return `Not due in ${at(monthNames, month - 1)} · ${csfPlanNdWords(planNd, month, monthNames)}${nxt ? `, next in ${at(monthNames, nxt - 1)}` : ""}`;
  }
  const nxt = csfNextDueMonth(freq, month, planNd);
  return `Not due in ${at(monthNames, month - 1)} · ${freqWord(freq)}${nxt ? `, next in ${at(monthNames, nxt - 1)}` : ""}`;
}

export function csfNotDuePicks(freq: unknown, month: number, monthNames: readonly string[], planNd: unknown = null): string[] {
  const nxt = csfNextDueMonth(freq, month, planNd);
  return ["Progressing", ...(nxt ? [`On track for ${at(monthNames, nxt - 1)}`] : []), "No update this month"];
}

export function csfTargetFollowPicks(): string[] {
  return ["Progressing", "No update this month"];
}

// ---- the month's window ----
export function getPeriod(store: CheckinViewStore, fy: unknown, month: number): Row | null {
  return store.period(fy, month);
}
export function pmStatus(store: CheckinViewStore, planId: unknown, month: number): string {
  return store.planMonthStatus(planId, month) ?? "open";
}
export function monthEndIso(store: CheckinViewStore, fy: unknown, month: number): unknown {
  const per = getPeriod(store, fy, month);
  return per !== null ? per.month_end : null;
}
export function planFy(store: CheckinViewStore, planId: unknown): unknown {
  return store.planFy(planId);
}

export function mine(ownerId: unknown, viewer: Viewer): boolean {
  return viewer === COORD || ownerId === viewer;
}

// ---- action plans and indicators feeding the RAG ----
export function latestApUpdate(store: CheckinViewStore, actionId: unknown, month: number, ownerId: unknown, viewer: Viewer): Row | null {
  for (const r of store.apUpdatesDesc(actionId, month)) if (truthy(r.submitted_at) || mine(ownerId, viewer)) return r;
  return null;
}

/** (the worst months-late among the action plans that move this KPI, [their numbers when over a month late]). */
export function kpiApLateness(store: CheckinViewStore, kpiId: unknown, month: number, monthEnd: PyDate, viewer: Viewer): [number, string[]] {
  let worst = 0;
  const names: string[] = [];
  for (const ap of store.actionsOfKpi(kpiId)) {
    if (String(ap.start_on || "") > monthEnd.isoformat()) continue;
    const up = latestApUpdate(store, ap.id, month, ap.owner_user_id, viewer);
    const late = apMonthsLate(ap, apStatusOf(ap, up ? up.pct_done : null, monthEnd), monthEnd);
    if (late > worst) worst = late;
    if (late > 1) names.push(truthy(ap.number) ? String(ap.number) : `AP ${String(ap.id)}`);
  }
  return [worst, names];
}

export function kpiTriggers(store: CheckinViewStore, kpiId: unknown, month: number, viewer: Viewer): [boolean, unknown[]] {
  let fired = false;
  const names: unknown[] = [];
  for (const ind of store.indicatorsOfKpi(kpiId)) {
    for (const r of store.readingsDesc(ind.id, month)) {
      if (truthy(r.submitted_at) || mine(ind.owner_user_id, viewer)) {
        if (truthy(r.trigger_fired)) {
          fired = true;
          names.push(ind.name);
        }
        break;
      }
    }
  }
  return [fired, names];
}

// ---- what the year to date leaves out ----
export function kpiPlanNd(store: CheckinViewStore, k: Row, without?: Dict | null): Record<number, string> | Dict {
  if (isDict(k.plan_nd)) return k.plan_nd;
  if (truthy(col(k, "parent_kpi_id"))) return {};
  const wo = without === undefined ? null : { [String(k.plan_id)]: without ?? {} };
  return csfPlanNdMap(store, [], [k.id], wo)[String(k.id)] ?? {};
}

export function excludedMonths(store: CheckinViewStore, k: Row, month: number, side: string): number[] {
  const w = csfWithoutMonths(store, [k.plan_id])[String(k.plan_id)] ?? null;
  return csfExcludedFor(w, k.number, month, col(k, "frequency"), side, kpiPlanNd(store, k, w));
}

/** [actual-side months, the part of them left out only because not due, plan-side months]. */
export function excludedSplit(store: CheckinViewStore, k: Row, month: number, planNd: unknown = null): [number[], number[], number[]] {
  const w = csfWithoutMonths(store, [k.plan_id])[String(k.plan_id)] ?? null;
  const f = col(k, "frequency");
  const nd = planNd === null ? kpiPlanNd(store, k, w) : planNd;
  return [csfExcludedFor(w, k.number, month, f, "actual", nd), csfNotDueOnly(w, k.number, month, f, nd), csfExcludedFor(w, k.number, month, f, "plan", nd)];
}

// ---- a KPI with parts ----
export function kpiParts(store: CheckinViewStore, k: Row): Row[] {
  if (!truthy(col(k, "parts_kind")) || truthy(col(k, "parent_kpi_id"))) return [];
  return store.partsOf(k.id).map((r) => ({ ...r }));
}

/** ({part id: [12 plan_month]}, {part id: {month: actual}} up to `month`). */
export function partsRows(store: CheckinViewStore, partIds: readonly unknown[], month: number): [Record<string, unknown[]>, Record<string, Record<string, unknown>>] {
  const ids = [...partIds];
  const plans: Record<string, unknown[]> = {};
  const acts: Record<string, Record<string, unknown>> = {};
  for (const i of ids) {
    plans[String(i)] = Array(12).fill(null);
    acts[String(i)] = {};
  }
  if (ids.length) {
    for (const r of store.phasingOf(ids)) {
      const m = Number(r.month);
      if (m >= 1 && m <= 12) plans[String(r.kpi_id)]![m - 1] = r.plan_month;
    }
    for (const r of store.monthActuals(ids, month)) acts[String(r.kpi_id)]![String(r.month)] = r.actual;
  }
  return [plans, acts];
}

function partsView(store: CheckinViewStore, k: Row, month: number, viewer: Viewer, out: Dict, parts: Row[], override: Dict | null, excluded: number[], planExcluded: number[]): Dict {
  const [plans, acts] = partsRows(store, parts.map((p) => p.id), month);
  for (const [pid, v] of Object.entries(override ?? {})) (acts[pid] ??= {})[String(month)] = v;
  const sent = new Set(store.sentMonths(k.id, month));
  const fig = csfPartsYtd(k, parts, plans, acts, month, sent, excluded, planExcluded);
  Object.assign(out, { parts: fig.parts, parts_kind: fig.kind, parts_rule: fig.rule, parts_fig: fig });
  if (fig.kind === "sum" || fig.rule === "point_gain") {
    const mp = fig.parts.filter((x) => x.role === "scored" && x.month_plan !== null && x.month_plan !== undefined).map((x) => x.month_plan as number);
    out.plan_month = mp.length ? pySum(mp) : null;
  }
  if (fig.not_due) {
    out.missing = `the plan to date (no part of it is phased for ${monthName(month)})`;
    return out;
  }
  if (fig.partial) {
    out.missing = `${monthName(month)}'s figure for ${fig.missing.map(String).join(", ")}`;
    return out;
  }
  const share = csfPartsShare(fig);
  if (share === null) throw new PyError("TypeError", "cannot unpack non-iterable NoneType object");
  const [ytd, planYtd, dirn] = share;
  out.plan_ytd = planYtd;
  return kpiViewScore(store, k, month, viewer, out, ytd, planYtd, dirn || k.direction, fig.force_red, csfPartsLines(k, fig));
}

/** The drawer's live per-part % before Save: {part id: {ya, yb, plan, dir}}, ytd = ya + yb x typed. */
export function partLive(store: CheckinViewStore, k: Row, month: number): Record<string, Dict> {
  const parts = kpiParts(store, k);
  if (!parts.length) return {};
  const [excluded, , planExcluded] = excludedSplit(store, k, month);
  const [plans, acts] = partsRows(store, parts.map((p) => p.id), month);
  const sent = new Set(store.sentMonths(k.id, month));
  const atv = (v: number): Map<string, Dict> => {
    const a: Record<string, Record<string, unknown>> = {};
    for (const [pid, m] of Object.entries(acts)) a[pid] = { ...m };
    for (const p of parts) (a[String(p.id)] ??= {})[String(month)] = v;
    return new Map(csfPartsYtd(k, parts, plans, a, month, sent, excluded, planExcluded).parts.map((x) => [String(x.id), x as unknown as Dict]));
  };
  const f0 = atv(0);
  const f1 = atv(1);
  const pdir = rowget(k, "direction", "higher");
  const out: Record<string, Dict> = {};
  for (const p of parts) {
    const x0 = f0.get(String(p.id));
    const x1 = f1.get(String(p.id));
    if (!x0 || !x1 || x0.ytd == null || x1.ytd == null || x0.plan_ytd == null) continue;
    out[String(p.id)] = { ya: x0.ytd, yb: pyRound((x1.ytd as number) - (x0.ytd as number), 9), plan: x0.plan_ytd, dir: rowget(p, "direction", pdir) };
  }
  return out;
}

export function planToDate(planMonths: readonly unknown[], k: Row, month: number, planExcluded: readonly number[]): number | null {
  return at(csfPhasingYtds(planMonths, col(k, "ytd_basis"), planExcluded), month - 1);
}

/** S _UNSET: kpi_view reads the saved figure (a save passes its own figure, or null for none). */
export const UNSET: unique symbol = Symbol("UNSET");

/** Everything OneHR works out for one KPI in one month. `actual` overrides the saved figure (null = no figure); `partsActual` {part id: figure} is a save's. */
export function kpiView(store: CheckinViewStore, k: Row, month: number, viewer: Viewer, actual: unknown = UNSET, partsActual: Dict | null = null): Dict {
  const out: Dict = {
    plan_month: null, plan_ytd: null, ytd: null, variance: "", variance_ytd: "", rag: null, rag_label: "", score: null, score_missing: null, needs_notes: false,
    sub: truthy(col(k, "parent_kpi_id")), off_cause: null, missing: null, triggers: [], late_aps: [], ap_months_late: 0, stretch_ytd: null, excluded: [],
    excluded_note: "", not_due: false, not_due_words: "", not_due_picks: [], target_follow: false, plan_nd: null, parts: [], parts_kind: null, parts_rule: null,
    parts_fig: null,
  };
  const ph = new Map<number, unknown>();
  for (const r of store.phasing(k.id)) ph.set(Number(r.month), r.plan_month);
  const planMonths = Array.from({ length: 12 }, (_, i) => (ph.has(i + 1) ? ph.get(i + 1) : null));
  const nd = kpiPlanNd(store, k);
  const [excluded, notDueOnly, planExcluded] = excludedSplit(store, k, month, nd);
  out.excluded = excluded;
  out.excluded_note = csfExclusionWords(excluded, k.ytd_basis, MONTH_NAMES, notDueOnly);
  const planYtd = planToDate(planMonths, k, month, planExcluded);
  out.plan_month = num(at(planMonths, month - 1));
  out.plan_ytd = planYtd;
  const rows = new Map<number, Row>();
  for (const r of store.kpiMonths(k.id, month)) rows.set(Number(r.month), r);
  const curRow = rows.get(month) ?? null;
  const cur = actual === UNSET ? num(col(curRow, "actual")) : num(actual);
  if (!csfKpiDue(col(k, "frequency"), month, nd)) {
    out.not_due = true;
    out.plan_nd = csfKpiDue(col(k, "frequency"), month) ? csfPlanNdWhy(nd, month) : null;
    out.not_due_words = csfNotDueWords(col(k, "frequency"), month, MONTH_NAMES, nd);
    out.not_due_picks = csfNotDuePicks(col(k, "frequency"), month, MONTH_NAMES, nd);
    return out;
  }
  if (csfKpiTargetFollow(k)) {
    out.not_due = true;
    out.target_follow = true;
    out.not_due_words = TARGET_FOLLOW_WORDS;
    out.not_due_picks = csfTargetFollowPicks();
    out.score_missing = num(col(k, "target")) === null ? "the target" : "the threshold";
    return out;
  }
  const parts = kpiParts(store, k);
  if (parts.length) {
    out.plan_month = null;
    out.plan_ytd = null;
    return partsView(store, k, month, viewer, out, parts, partsActual, excluded, planExcluded);
  }
  if (planYtd === null) {
    out.missing = `the plan to date (the KPI is not phased up to ${monthName(month)})`;
    return out;
  }
  if (cur === null) {
    out.missing = `${monthName(month)}'s figure`;
    return out;
  }
  const vals: Record<number, unknown> = { [month]: cur };
  for (let mm = 1; mm < month; mm++) {
    if (excluded.includes(mm)) continue;
    const r = rows.get(mm);
    if (r && r.actual !== null && r.actual !== undefined && ["submitted", "approved", "sent_back"].includes(String(r.status))) vals[mm] = r.actual;
  }
  const [ytd, why] = csfYtd(vals, k.ytd_basis, excluded);
  if (ytd === null) {
    out.missing = `${monthNameOf(why)}'s figure, sent (the year to date needs it)`;
    return out;
  }
  return kpiViewScore(store, k, month, viewer, out, ytd, planYtd, k.direction, false);
}

function kpiViewScore(store: CheckinViewStore, k: Row, month: number, viewer: Viewer, out: Dict, ytd: number, planYtd: unknown, direction: unknown, forceRed: boolean,
  lines: readonly unknown[] | null = null): Dict {
  out.ytd = ytd;
  const gate = truthy(k.is_gate);
  const [thr, tgt0, stc0] = lines !== null ? lines : [k.threshold, k.target, k.stretch];
  const tgt = num(tgt0);
  const stc = num(stc0);
  const stretchYtd = csfStretchYtd(planYtd, tgt, stc, direction, gate);
  out.stretch_ytd = stretchYtd;
  const per = getPeriod(store, planFy(store, k.plan_id), month);
  const monthEnd = per ? monthStartEnd(per)[1] : null;
  const [trig, tnames] = kpiTriggers(store, k.id, month, viewer);
  const [late, lnames] = monthEnd ? kpiApLateness(store, k.id, month, monthEnd, viewer) : [0, [] as string[]];
  out.triggers = tnames;
  out.late_aps = lnames;
  out.ap_months_late = late;
  let rag = csfKpiRag(ytd, planYtd, direction, stretchYtd, trig, late);
  if (forceRed) rag = "red";
  const [score, smiss] = csfKpiScore(ytd, planYtd, thr, tgt, stc, direction, gate);
  out.rag = rag;
  out.rag_label = (rag !== null && RAG_LABEL[rag]) || "";
  out.score = score;
  out.score_missing = smiss;
  out.needs_notes = rag === "amber" || rag === "red";
  if (out.needs_notes) {
    const bare = csfKpiRag(ytd, planYtd, direction, null, false, 0);
    out.off_cause = forceRed || bare === "amber" || bare === "red" ? "ytd" : trig ? "trigger" : "ap";
  }
  out.variance = varianceWords(ytd, planYtd, direction);
  out.variance_ytd = out.variance ? `Year to date${out.excluded_note ? ` (${String(out.excluded_note)})` : ""}: ${String(out.variance)}` : "";
  return out;
}

/** One line saying what put a KPI off plan beyond the variance. */
export function kpiWhyOff(v: Dict): string {
  const bits: string[] = [];
  const t = v.triggers as unknown[];
  const l = v.late_aps as unknown[];
  if (t.length) bits.push(`trigger fired: ${t.map(String).join(", ")}`);
  if (l.length) bits.push(`${l.map(String).join(", ")} more than a month late`);
  return bits.join("; ");
}

/** What the figure POST returns: the computed card as words. `k` carries `view`, `unit` and `state`. */
export function cardJson(k: Dict, unitDisplay?: (u: string) => string | null): Dict {
  const view = k.view as Dict;
  const unit = k.unit;
  return {
    plan_ytd: fval(view.plan_ytd, unit, unitDisplay), plan_month: fval(view.plan_month, unit, unitDisplay), ytd: fval(view.ytd, unit, unitDisplay),
    variance: view.variance, variance_ytd: view.variance_ytd, rag: view.rag || "", rag_label: view.rag_label, score: csfScoreText(view.score),
    score_missing: view.score_missing || "", needs_notes: truthy(view.needs_notes), missing: view.missing || "",
    not_due: truthy(view.not_due) ? view.not_due_words : "", picks: view.not_due_picks || [], target_follow: truthy(view.target_follow),
    why_off: kpiWhyOff(view), state: k.state,
    prompt: truthy(view.needs_notes) && truthy(view.variance) ? `You are ${String(view.variance)}: add a remark.`
      : kpiRemarkRequired(view) && !truthy(view.missing) ? "Add a remark for this month." : "",
  };
}
