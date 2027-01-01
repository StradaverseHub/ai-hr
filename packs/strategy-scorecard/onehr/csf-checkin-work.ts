// OneHR CSF port, C4a piece 2a (part 2): the check-in's work readers. ONE loader (loadWork) gives a person's month, for the owner's own list and the
// coordinator's table alike; buildItems works every item's state, card and gaps out on it. The page computes nothing.
// Source: OneHR @ rev-a. source_module_checkin: kpi_carry_rows 207, ap_carry_rows 227, _ids 426, _CUR_PLAN 441, _tables_ok 447,
//   _unit 451, load_work 501, has_work 606, latest_reachable_month 610, build_items 1177, progress_json 1249.
//   source_module: coord_mode_units 4374, evidence_files 1179, MONTHLY_INDICATORS 3464.
// Rules kept from S: a unit with a CSF coordinator is in coordinator mode, so its items leave the owner's own list (the coordinator's view keeps them, and
// adds sub-measures); only the unit's CURRENT frozen plan counts (_CUR_PLAN); a "latest" KPI met and SENT in an earlier month starts an open month with
// that figure carried (never a part-KPI, never a month the plan leaves out); an action plan met and sent earlier is carried likewise (a % level never is;
// a measured one is worked out again against today's set-up); an action plan is on the form from its start month; indicators are off (MONTHLY_INDICATORS).
// Seams: csfScope (C1b, csf-access.ts) and the unit's display name (the platform display_company / display_bg) come in through WorkDeps.
// Every database read is one store call (CheckinWorkStore); the SQL S runs is written beside each method.
import { apIsLevelRow, apIsMeasured, apMeasureProblem, apProgressOf, apStatus } from "./csf-action-status";
import type { CsfScope } from "./csf-access";
import {
  MONTH_NAMES, allItems, apGaps, apMonthsLate, carryRow, col, indGaps, indicatorTrigger, isCarry, itemEditable, itemState, itemSub, kpiCarries, kpiGaps, kpiMet,
  monthStartEnd, windowState, type CarryRow,
} from "./csf-checkin-pure";
import { COORD, type CheckinViewStore, type Row, type Viewer, csfPlanNdMap, getPeriod, kpiView, pmStatus } from "./csf-checkin-view";
import { csfKpiDue } from "./csf-periods";
import { type Dict, PyError, num, pyFloat, truthy } from "./csf-py";
import { pyStrip } from "./csf-pytext";

/** S _CUR_PLAN: the unit's current frozen plan (no frozen plan of the same unit and year with a higher version). `p` is csf_plans. */
export const CUR_PLAN = "p.status='frozen' AND NOT EXISTS (SELECT 1 FROM csf_plans p2 WHERE p2.business_group=p.business_group AND "
  + "p2.company=p.company AND p2.fy=p.fy AND p2.status='frozen' AND p2.version>p.version)";
/** S EVIDENCE_MAX_FILES (the writers' cap; the reader returns what is stored). */
export const EVIDENCE_MAX_FILES = 3;
/** S MONTHLY_INDICATORS: off; a month's work holds no indicator. */
export const MONTHLY_INDICATORS = false;

export interface CheckinWorkStore extends CheckinViewStore {
  /** csf_tables_present(db) == len(CSF_TABLES): every CSF table is there. */
  tablesComplete(): boolean;
  /** SELECT business_group, company, user_id FROM csf_unit_coordinators ORDER BY set_at, id */
  unitCoordinators(): Row[];
  /** SELECT k.*, p.business_group AS bg, p.company AS co, p.id AS pid, p.version AS pversion, f.number AS csf_no, f.name AS csf_name FROM csf_kpis_live k
   * JOIN csf_plans p ON p.id=k.plan_id JOIN csf_factors_live f ON f.id=k.factor_id WHERE k.id IN (...) AND (k.parent_kpi_id IS NULL OR (? AND
   * k.part_role IS NULL)) AND p.fy=? AND CUR_PLAN ORDER BY p.business_group, p.company, k.sort, k.number  (? = 1 for the coordinator's view, else 0) */
  workKpis(ids: readonly number[], coordView: boolean, fy: unknown): Row[];
  /** SELECT * FROM csf_months WHERE kpi_id IN (...) AND month=? */
  monthRows(kpiIds: readonly unknown[], month: number): Row[];
  /** SELECT plan_id, missing_kpis FROM csf_plan_months WHERE month=? AND plan_id IN (...) */
  planMonthsMissing(month: number, planIds: readonly unknown[]): Row[];
  /** SELECT kpi_id, month, actual, carried_from FROM csf_months WHERE kpi_id IN (...) AND month<? AND status IN ('submitted','approved') AND actual IS NOT
   * NULL ORDER BY month */
  kpiCarrySources(kpiIds: readonly unknown[], month: number): Row[];
  /** SELECT a.*, p.business_group AS bg, p.company AS co, p.id AS pid, f.number AS csf_no, f.name AS csf_name, kk.number AS kpi_number, kk.name AS kpi_name
   * FROM csf_actions_live a JOIN csf_plans p ON p.id=a.plan_id JOIN csf_factors_live f ON f.id=a.factor_id LEFT JOIN csf_kpis_live kk ON kk.id=a.kpi_id
   * WHERE a.id IN (...) AND p.fy=? AND CUR_PLAN ORDER BY p.business_group, p.company, a.sort, a.id */
  workActions(ids: readonly number[], fy: unknown): Row[];
  /** SELECT * FROM csf_action_updates WHERE action_id IN (...) AND month=? */
  apUpdateRows(actionIds: readonly unknown[], month: number): Row[];
  /** SELECT action_id, month, actual, pct_done, carried_from FROM csf_action_updates WHERE action_id IN (...) AND month<? AND submitted_at IS NOT NULL
   * ORDER BY month */
  apCarrySources(actionIds: readonly unknown[], month: number): Row[];
  /** SELECT i.*, p.business_group AS bg, p.company AS co, p.id AS pid, kk.number AS kpi_number, ff.number AS csf_no FROM csf_indicators_live i JOIN csf_plans p
   * ON p.id=i.plan_id LEFT JOIN csf_kpis_live kk ON kk.id=i.kpi_id LEFT JOIN csf_factors_live ff ON ff.id=i.factor_id WHERE i.id IN (...) AND p.fy=? AND
   * CUR_PLAN ORDER BY p.business_group, p.company, i.sort, i.id */
  workIndicators(ids: readonly number[], fy: unknown): Row[];
  /** SELECT * FROM csf_indicator_readings WHERE indicator_id IN (...) AND month=? */
  readingRows(indicatorIds: readonly unknown[], month: number): Row[];
  /** SELECT id, row_id, file, name, size, screen, added_at, added_by FROM csf_evidence_files WHERE kind=? AND row_id IN (...) ORDER BY id  (at most 500 ids) */
  evidenceRows(kind: string, rowIds: readonly number[]): Row[];
  /** SELECT actual FROM csf_months WHERE kpi_id=? AND month=? AND status IN ('submitted','approved','sent_back')  (null when no row) */
  sentActual(kpiId: unknown, month: number): Row | null;
  /** SELECT month, status, opens_on FROM csf_periods WHERE fy=? ORDER BY month DESC */
  periodsDesc(fy: unknown): Row[];
}

export interface WorkDeps {
  /** C.csf_scope(u, db): what the person reads and works in CSF (C1b). */
  scopeOf(u: User): CsfScope;
  /** A.display_company(bg, co) */
  displayCompany(bg: unknown, co: unknown): string | null;
  /** A.display_bg(bg) */
  displayBg(bg: unknown): string | null;
  /** C.MONTHLY_INDICATORS (default MONTHLY_INDICATORS, off) */
  monthlyIndicators?: boolean;
}
export interface User { id: number }
export interface Work {
  scope: CsfScope | null;
  period: Row | null;
  kpis: Dict[];
  aps: Dict[];
  inds: Dict[];
  coord: boolean;
}

const ids = (xs: Iterable<number>): number[] => [...new Set([...xs].map((i) => Math.trunc(i)))].sort((a, b) => a - b);
/** The key of a unit in coordModeUnits. */
export const unitKey = (bg: unknown, co: unknown): string => JSON.stringify([bg, co]);

/** _unit: the unit's display name, else the group's, else "". */
export function unitName(deps: WorkDeps, row: Row): string {
  return deps.displayCompany(row.bg, row.co) || deps.displayBg(row.bg) || "";
}

/** coord_mode_units: {(business_group, company): [coordinator ids, earliest named first]}; empty when the tables are not all there. */
export function coordModeUnits(store: CheckinWorkStore): Map<string, unknown[]> {
  const out = new Map<string, unknown[]>();
  if (!store.tablesComplete()) return out;
  for (const r of store.unitCoordinators()) {
    const k = unitKey(r.business_group, r.company);
    if (!out.has(k)) out.set(k, []);
    out.get(k)!.push(r.user_id);
  }
  return out;
}

/** evidence_files: {row id: [file dicts in the order added]} of the month rows `rowIds`; one read a 500 ids. A row with none is not in it. */
export function evidenceFiles(store: CheckinWorkStore, kind: string, rowIds: readonly unknown[]): Record<string, Dict[]> {
  const xs = ids(rowIds.filter((i): i is number => i !== null && i !== undefined) as number[]);
  const out: Record<string, Dict[]> = {};
  for (let i = 0; i < xs.length; i += 500) {
    for (const r of store.evidenceRows(kind, xs.slice(i, i + 500))) {
      const k = String(r.row_id);
      (out[k] ??= []).push({
        id: r.id, row_id: r.row_id, kind, file: r.file, name: truthy(r.name) ? r.name : "evidence", size: truthy(r.size) ? r.size : 0, screen: r.screen,
        added_at: r.added_at, added_by: r.added_by,
      });
    }
  }
  return out;
}

/** kpi_carry_rows: {kpi id: CarryRow} of the "latest" KPIs due this month whose newest SENT month before it, with a figure, is at or past the full-year
 * target. `planNd` is csfPlanNdMap's {kpi id: {month: why}}: a month not due because of the plan carries nothing. */
export function kpiCarryRows(store: CheckinWorkStore, kpis: readonly Row[], month: number, planNd: Record<string, unknown> | null = null): Record<string, CarryRow> {
  const nd = planNd ?? {};
  const ks = kpis.filter((k) => kpiCarries(k) && csfKpiDue(col(k, "frequency"), month, nd[String(k.id)] ?? null) && num(col(k, "target")) !== null);
  if (!ks.length || month <= 1) return {};
  const last = new Map<string, Row>();
  for (const r of store.kpiCarrySources(ks.map((k) => k.id), month)) last.set(String(r.kpi_id), r);
  const out: Record<string, CarryRow> = {};
  for (const k of ks) {
    const src = last.get(String(k.id));
    if (src !== undefined && kpiMet(k, src.actual)) {
      out[String(k.id)] = carryRow({ actual: src.actual, explanation: null, status: "open", carried_from: truthy(src.carried_from) ? src.carried_from : src.month });
    }
  }
  return out;
}

/** ap_carry_rows: {action id: CarryRow} of the action plans MET in an earlier month: the newest SENT update before `month` is done (100% for a completion
 * plan; a measured one worked out again against its set-up today). A % level is a monthly reading, never carried. */
export function apCarryRows(store: CheckinWorkStore, aps: readonly Row[], month: number): Record<string, CarryRow> {
  const by = new Map<string, Row>();
  for (const a of aps) by.set(String(a.id), a);
  if (!by.size || month <= 1) return {};
  const last = new Map<string, Row>();
  for (const r of store.apCarrySources([...by.values()].map((a) => a.id).filter((x, i, xs) => xs.indexOf(x) === i), month)) last.set(String(r.action_id), r);
  const out: Record<string, CarryRow> = {};
  for (const [aid, src] of last) {
    const ap = by.get(aid)!;
    if (apIsLevelRow(ap)) continue;
    let pct: unknown;
    let actual: unknown;
    if (apIsMeasured(ap)) {
      if (src.actual === null || src.actual === undefined || apMeasureProblem(ap.target_value, ap.stretch_value, ap.direction)) continue;
      const [p, state] = apProgressOf(src.actual, ap.target_value, ap.stretch_value, ap.direction);
      if (state !== "met" && state !== "stretch") continue;
      pct = p;
      actual = src.actual;
    } else {
      pct = src.pct_done;
      actual = null;
      if (pct === null || pct === undefined || pyFloat(pct) < 100) continue;
    }
    out[aid] = carryRow({ actual, pct_done: pct, note: null, carried_from: truthy(src.carried_from) ? src.carried_from : src.month });
  }
  return out;
}

const byId = (rows: readonly Row[], key: string): Map<string, Row> => new Map(rows.map((r) => [String(r[key]), r]));

/** load_work: what `u` fills in this financial-year month, from csf_scope alone (or `scope`, the coordinator's table with coordView). Each item carries its
 * saved row ("row"), its unit ("org") and its window. */
export function loadWork(store: CheckinWorkStore, deps: WorkDeps, u: User | null, fy: unknown, month: number, todayIso: string, scope: CsfScope | null = null,
  coordView = false): Work {
  const out: Work = { scope: null, period: null, kpis: [], aps: [], inds: [], coord: coordView };
  if (!store.tablesComplete() || u === null) return out;
  const sc = scope ?? deps.scopeOf(u);
  out.scope = sc;
  const modes = coordView ? new Map<string, unknown[]>() : coordModeUnits(store);
  const period = getPeriod(store, fy, month);
  out.period = period;
  if (period === null || sc.empty) return out;
  const mend = monthStartEnd(period)[1];
  const finish = (r: Row, saved: Map<string, Row>): Dict => {
    const d: Dict = { ...r };
    d.row = saved.get(String(r.id)) ?? null;
    d.org = unitName(deps, r);
    d.pm = pmStatus(store, r.pid, month);
    d.window = windowState(period, d.pm, todayIso);
    d.month_name = MONTH_NAMES[month - 1];
    d.month = month;
    d.month_end = mend.isoformat();
    return d;
  };
  const inCoordUnit = (r: Row): boolean => modes.has(unitKey(r.bg, r.co));

  if (sc.owned.size) {
    let rows = store.workKpis(ids(sc.owned), coordView, fy);
    if (modes.size) rows = rows.filter((r) => !inCoordUnit(r));
    const kids = rows.map((r) => r.id);
    const saved = rows.length ? byId(store.monthRows(kids, month), "kpi_id") : new Map<string, Row>();
    const miss = new Map<string, string[]>();   // S's set of KPI numbers, as the sorted unique list kpiApprovedWithout reads
    if (rows.length) {
      const pids = [...new Set(rows.map((r) => r.pid as number))].sort((a, b) => a - b);
      for (const r of store.planMonthsMissing(month, pids)) {
        const raw = r.missing_kpis;
        miss.set(String(r.plan_id), [...new Set((truthy(raw) ? String(raw) : "").split(",").map(pyStrip).filter((x) => x))].sort());
      }
    }
    const ndMap = rows.length ? csfPlanNdMap(store, [], kids) : {};
    const kcarry = kpiCarryRows(store, rows.filter((r) => !saved.has(String(r.id))), month, ndMap);
    for (const r of rows) {
      const d = finish(r, saved);
      d.plan_nd = ndMap[String(r.id)] ?? {};
      if (d.row === null && kcarry[String(r.id)] !== undefined && d.window === "open") d.row = kcarry[String(r.id)];
      d.pm_missing = miss.get(String(r.pid)) ?? [];
      out.kpis.push(d);
    }
  }
  if (sc.actionIds.size) {
    const rows = store.workActions(ids(sc.actionIds), fy).filter((r) => !inCoordUnit(r));
    let saved = new Map<string, Row>();
    let acarry: Record<string, CarryRow> = {};
    if (rows.length) {
      saved = byId(store.apUpdateRows(rows.map((r) => r.id), month), "action_id");
      acarry = apCarryRows(store, rows.filter((r) => !saved.has(String(r.id))), month);
    }
    for (const r of rows) {
      if ((truthy(r.start_on) ? String(r.start_on) : "") > mend.isoformat()) continue;
      const d = finish(r, saved);
      if (d.row === null && acarry[String(r.id)] !== undefined && d.window === "open") d.row = acarry[String(r.id)];
      out.aps.push(d);
    }
  }
  if ((deps.monthlyIndicators ?? MONTHLY_INDICATORS) && sc.indicatorIds.size) {
    const rows = store.workIndicators(ids(sc.indicatorIds), fy).filter((r) => !inCoordUnit(r));
    const saved = rows.length ? byId(store.readingRows(rows.map((r) => r.id), month), "indicator_id") : new Map<string, Row>();
    for (const r of rows) out.inds.push(finish(r, saved));
  }
  for (const [key, kind] of [["kpis", "kpi"], ["aps", "ap"]] as const) {
    const fl = evidenceFiles(store, kind, out[key].filter((d) => d.row !== null).map((d) => col(d.row, "id")));
    for (const d of out[key]) d.files = d.row !== null ? (fl[String(col(d.row, "id"))] ?? []) : [];
  }
  return out;
}

export function hasWork(work: Work): boolean {
  return work.kpis.length > 0 || work.aps.length > 0 || work.inds.length > 0;
}

/** latest_reachable_month: [month, url] of the most recent month of `fy` whose check-in page this person can open (a period, and work in it; a month not
 * open yet is skipped), or null. */
export function latestReachableMonth(store: CheckinWorkStore, deps: WorkDeps, u: User | null, fy: unknown, todayIso: string): [number, string] | null {
  for (const p of store.periodsDesc(fy)) {
    if (p.status === "upcoming" && todayIso < String(p.opens_on)) continue;
    const w = loadWork(store, deps, u, fy, p.month as number, todayIso);
    if (w.period !== null && hasWork(w)) return [p.month as number, `/csf/checkin/${String(fy)}/${String(p.month)}`];
  }
  return null;
}

export interface Totals {
  total: number; ready: number; sent: number; without: number; pending: number; all_sent: boolean; numbers_done: boolean; notes_done: boolean;
}

/** build_items: adds to every item its state, whether it can be edited, its computed view (a KPI) and its gaps; returns the totals. */
export function buildItems(store: CheckinWorkStore, u: User | null, work: Work, fy: unknown, month: number): Totals {
  const period = work.period;
  let vid: Viewer;
  if (work.coord) vid = COORD;
  else if (u === null) throw new PyError("TypeError", "'NoneType' object is not subscriptable");
  else vid = u.id;
  const mend = period !== null ? monthStartEnd(period)[1] : null;
  for (const k of work.kpis) {
    k.fy = fy;
    k.state = itemState(k, "kpi");
    k.editable = itemEditable(k, "kpi");
    let view: Dict;
    if (k.state === "approved_without") {
      view = kpiView(store, k, month, vid, null);
      view.missing = `a figure sent for ${MONTH_NAMES[month - 1]!}`;
    } else if (isCarry(k.row)) {
      view = kpiView(store, k, month, vid, col(k.row, "actual"));
    } else {
      view = kpiView(store, k, month, vid);
    }
    k.view = view;
    k.gaps = k.state === "open" || k.state === "sent_back" ? kpiGaps(k, k.row, view) : [];
    const prev = month > 1 ? store.sentActual(k.id, month - 1) : null;
    k.prev_actual = prev !== null ? prev.actual : null;
    k.has_actual = col(k.row, "actual") !== null && k.state !== "approved_without" && !truthy(view.not_due);
    k.key = `k${String(k.id)}`;
    k.sub = itemSub(k, "kpi");
  }
  for (const a of work.aps) {
    a.state = itemState(a, "ap");
    a.editable = itemEditable(a, "ap");
    a.gaps = a.state === "open" ? apGaps(a, a.row) : [];
    a.key = `a${String(a.id)}`;
    a.months_late = mend !== null ? apMonthsLate(a, apStatus(a, a.row), mend) : 0.0;
    a.sub = itemSub(a, "ap");
  }
  for (const i of work.inds) {
    i.state = itemState(i, "ind");
    i.editable = itemEditable(i, "ind");
    i.gaps = i.state === "open" ? indGaps(i, i.row) : [];
    i.key = `i${String(i.id)}`;
    const r = i.row as Dict | null;
    i.ind_state = truthy(r) ? indicatorTrigger(i, col(r, "reading"), truthy(col(r, "trigger_fired")))[1] : null;
    i.sub = itemSub(i, "ind");
  }
  const items = allItems(work) as Dict[];
  let sent = 0;
  let ready = 0;
  let without = 0;
  for (const it of items) {
    it.ready = !(it.gaps as unknown[]).length && it.state !== "approved_without";
    if (it.state === "sent" || it.state === "approved") {
      sent += 1;
      ready += 1;
    } else if (it.state === "approved_without") {
      without += 1;
    } else if (it.ready) {
      ready += 1;
    }
  }
  const kp = work.kpis;
  return {
    total: items.length, ready, sent, without, pending: items.length - sent - without, all_sent: items.length > 0 && sent === items.length,
    numbers_done: kp.every((k) => truthy(k.has_actual) || truthy((k.view as Dict).not_due) || ["sent", "approved", "approved_without"].includes(k.state as string)),
    notes_done: !kp.some((k) => (k.gaps as string[]).some((g) => g.includes("add a remark") && !g.includes("not due") && !g.includes("target to follow"))),
  };
}

/** progress_json: what the page's progress list reads after a save. */
export function progressJson(work: Work, tot: Totals): Dict {
  const items: Dict = {};
  for (const it of allItems(work) as Dict[]) items[it.key as string] = { ready: truthy(it.ready), state: it.state, gaps: it.gaps, sub: it.sub };
  return { total: tot.total, ready: tot.ready, sent: tot.sent, all_sent: tot.all_sent, items, numbers_done: tot.numbers_done, notes_done: tot.notes_done };
}
