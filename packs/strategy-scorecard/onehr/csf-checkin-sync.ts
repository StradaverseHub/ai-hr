// OneHR CSF port, C4a piece 2b (part 3): the check-in's sync and sweep. THE count of a plan's KPIs that are in for a month (kpisIn / kpisInRows), THE
// Lock and submit gate of a coordinator unit (coordLocks), the move of a unit-month from open to in_review (syncPlanMonth) and the digest-date sweep
// (sweepPlanMonths), plus the re-score of the KPIs that sent action plans and indicators feed (refreshFedKpis). sendDepsOf wires them into Send.
// Source: OneHR @ rev-a. source_module_checkin: refresh_fed_kpis 1929, kpis_in 1942, kpis_in_rows 1953, coord_locks 1963,
//   sync_plan_month 1983, sweep_plan_months 2010.
// Rules kept from S: a fed KPI is re-scored only while its month is submitted with a figure, and keeps no score when there is no year to date (unless the
// month is not due because of its plan); a KPI is IN when sent, or (not sent back) when its target is to follow, or when not due that month with a saved
// remark; a coordinator unit's month moves only on its coordinator's Lock and submit, any other unit's when every
// top-level KPI is in or the digest date has come; an in_review or approved month never moves back, an approved or not-yet-open calendar month is not
// moved; the BU CEO is told once, on the move (source_module_review.notify_in_review, ported in csf-review-notify.ts, C4b; reviewSyncDeps wires it).
import { type CheckinSendStore, type SendDeps } from "./csf-checkin-send";
import { type Row, csfPlanNdMap, getPeriod, kpiView, planFy, pmStatus } from "./csf-checkin-view";
import { type CheckinWorkStore, coordModeUnits, unitKey } from "./csf-checkin-work";
import { csfKpiDue } from "./csf-periods";
import { type Dict, PyError, truthy } from "./csf-py";
import { pyStrip } from "./csf-pytext";
import { csfKpiTargetFollow } from "./csf-score";

export interface CheckinSyncStore extends CheckinWorkStore {
  /** SELECT * FROM csf_kpis_live WHERE id=? */
  liveKpi(kpiId: unknown): Row | null;
  /** SELECT * FROM csf_months WHERE kpi_id=? AND month=? */
  kpiMonthRow(kpiId: unknown, month: number): Row | null;
  /** UPDATE csf_months SET ytd=?, rag=?, score=? WHERE id=? */
  setMonthScore(id: unknown, ytd: unknown, rag: unknown, score: unknown): void;
  /** SELECT k.id, k.frequency, k.is_gate, k.threshold, k.target, m.status, m.explanation FROM csf_kpis_live k LEFT JOIN csf_months m ON m.kpi_id=k.id AND m.month=?
   * WHERE k.plan_id=? AND k.parent_kpi_id IS NULL */
  kpisInRows(planId: unknown, month: number): Row[];
  /** SELECT id, business_group, company FROM csf_plans WHERE id IN (...) */
  planUnits(planIds: readonly number[]): Row[];
  /** SELECT plan_id, month FROM csf_checkin_audit WHERE step='lock_submit' AND plan_id IN (...) */
  lockSubmits(planIds: readonly number[]): Row[];
  /** INSERT INTO csf_plan_months(plan_id, fy, month, status, in_review_at) VALUES (?,?,?, 'in_review', datetime('now')) ON CONFLICT(plan_id, month) DO UPDATE SET
   * status='in_review', in_review_at=datetime('now') WHERE csf_plan_months.status='open'. Returns the rows changed. */
  moveInReview(planId: unknown, fy: unknown, month: number): number;
  /** SELECT p.id, p.fy FROM csf_plans p WHERE <_CUR_PLAN> [AND p.fy=?]  (no ORDER BY) */
  currentPlans(fy: unknown): Row[];
  /** SELECT month FROM csf_periods WHERE fy=?  (no ORDER BY) */
  periodMonths(fy: unknown): Row[];
}

export interface SyncDeps<St extends CheckinSyncStore = CheckinSyncStore> {
  /** source_module_review.notify_in_review(db, plan_id, fy, month): queues the BU CEO's notice; never raises into the sync. */
  notifyInReview(store: St, planId: unknown, fy: unknown, month: number): void;
}

/** refresh_fed_kpis: after action plans or indicators are sent, the stored RAG and score of the KPIs they feed, while their month is sent but not approved. */
export function refreshFedKpis(store: CheckinSyncStore, month: number, fedItems: readonly Dict[]): void {
  const kids: unknown[] = [];
  for (const it of fedItems) if (truthy(it.kpi_id) && !kids.includes(it.kpi_id)) kids.push(it.kpi_id);
  for (const kid of kids) {
    const k = store.liveKpi(kid);
    const row = store.kpiMonthRow(kid, month);
    if (!k || !row || row.status !== "submitted" || row.actual === null || row.actual === undefined) continue;
    const v = kpiView(store, { ...k }, month, -1);
    // a month not due because of the plan keeps no year to date, RAG or score
    if (v.ytd !== null || truthy(v.plan_nd)) store.setMonthScore(row.id, v.ytd, v.rag, v.score);
  }
}

/** kpis_in_rows: [in, total] over rows already read and the plan's csf_plan_nd_map; THE rule. */
export function kpisInRows(kp: readonly Row[], month: number, nd: Record<string, unknown>): [number, number] {
  // a KPI whose target is to follow is in once it is not sent back: its remark is optional
  const sent = kp.filter((r) => r.status === "submitted" || r.status === "approved"
    || (r.status !== "sent_back" && csfKpiTargetFollow(r))
    || (!csfKpiDue(r.frequency, month, nd[String(r.id)] ?? null) && r.status !== "sent_back" && pyStrip(truthy(r.explanation) ? String(r.explanation) : "") !== "")).length;
  return [sent, kp.length];
}

/** kpis_in: [in, total] of the plan's top-level KPIs for the month; the count the move to in_review and the review page's "N of M in" both read. */
export function kpisIn(store: CheckinSyncStore, planId: unknown, month: number): [number, number] {
  const kp = store.kpisInRows(planId, month);
  const nd = csfPlanNdMap(store, [planId]);   // a month not due because of the plan counts as a not-due one
  return kpisInRows(kp, month, nd);
}

const pyInt = (p: unknown): number => {
  if (typeof p === "number" && Number.isFinite(p)) return Math.trunc(p);
  if (typeof p === "string" && /^\s*[+-]?\d+\s*$/.test(p)) return Number.parseInt(p, 10);
  throw new PyError(typeof p === "string" ? "ValueError" : "TypeError", "int()");
};

/** coord_locks: {plan id: months its coordinator has locked and submitted} for every plan whose unit has a CSF coordinator; others are absent. */
export function coordLocks(store: CheckinSyncStore, planIds: readonly unknown[]): Map<number, Set<number>> {
  const ids = [...new Set(planIds.filter((p) => p !== null && p !== undefined).map(pyInt))].sort((a, b) => a - b);
  const out = new Map<number, Set<number>>();
  if (!ids.length) return out;
  const cm = coordModeUnits(store);   // coordinator mode: a coordinator who has left keeps the unit in it
  for (const r of store.planUnits(ids)) if (cm.has(unitKey(r.business_group, r.company))) out.set(r.id as number, new Set());
  if (out.size) {
    for (const r of store.lockSubmits([...out.keys()].sort((a, b) => a - b))) out.get(r.plan_id as number)!.add(r.month as number);
  }
  return out;
}

/** sync_plan_month: move a unit's month from open to in_review when it is ready (see the header); idempotent; returns the status. */
export function syncPlanMonth<St extends CheckinSyncStore>(store: St, deps: SyncDeps<St>, planId: number, month: number, todayIso: string): string {
  const cur = store.planMonthStatus(planId, month);
  if (cur === "in_review" || cur === "approved") return cur;
  const fy = planFy(store, planId);
  const period = truthy(fy) ? getPeriod(store, fy, month) : null;
  if (period === null || period.status === "approved" || (period.status === "upcoming" && todayIso < (period.opens_on as string))) {
    return "open";   // a month the calendar has approved, or has not opened, is not moved
  }
  const locks = coordLocks(store, [planId]);
  let ready: boolean;
  const lock = locks.get(planId);
  if (lock !== undefined) {   // a coordinator unit: only its Lock and submit hands the month over
    ready = lock.has(month);
  } else {
    const [sent, n] = kpisIn(store, planId, month);
    ready = (n > 0 && sent >= n) || todayIso >= (period.digest_on as string);
  }
  if (ready) {
    if (store.moveInReview(planId, fy, month)) deps.notifyInReview(store, planId, fy, month);   // P3: told once, on the move
    return "in_review";
  }
  return "open";
}

/** sweep_plan_months: sync every current frozen plan's every open month: the digest date moves a unit's month on with nobody sending. Returns how many moved. */
export function sweepPlanMonths<St extends CheckinSyncStore>(store: St, deps: SyncDeps<St>, todayIso: string, fy: unknown = null): number {
  let moved = 0;
  for (const p of store.currentPlans(truthy(fy) ? fy : null)) {
    for (const per of store.periodMonths(p.fy)) {
      const m = per.month as number;
      if (pmStatus(store, p.id, m) === "open" && syncPlanMonth(store, deps, p.id as number, m, todayIso) === "in_review") moved += 1;
    }
  }
  return moved;
}

/** Send's seams wired to the real sync: refresh_fed_kpis and sync_plan_month as S's send_items calls them. */
export function sendDepsOf<St extends CheckinSendStore & CheckinSyncStore>(deps: SyncDeps<St>): SendDeps<St> {
  return {
    refreshFedKpis: (store, month, items) => refreshFedKpis(store, month, items),
    syncPlanMonth: (store, planId, month, todayIso) => syncPlanMonth(store, deps, planId, month, todayIso),
  };
}
