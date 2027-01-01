// OneHR CSF port, C4a piece 2b (part 2): the check-in's send. ONE writer of a send (sendItems), which a person's Submit (submitMonth) and the coordinator's
// "Send to the BU CEO" (C4c) both call, and the re-scorer of a month moved to submitted outside Send (storeMonthFigures).
// Source: OneHR @ rev-a. source_module_checkin: _refuse_list 1829, submit_month 1835, send_items 1860, store_month_figures 1912.
// Rules kept from S: Submit refuses, writing nothing, while anything required is missing and lists every gap; it sends every item of the person's that is
// still open or sent back; late = today after the month's explanations date; each KPI is stored submitted with its year to date, RAG and score as kpiView
// works them out (a month not due because of its plan is sent with NO figure); a carried figure or met action plan becomes the month's own row, marked
// carried; a KPI not due with no row is sent as an empty row so the month can move on; a carried action plan whose month was sent since it was read is
// refused as locked; then the KPIs the sent action plans and indicators feed are re-scored and each plan's month is synced.
// Seams (SendDeps): refreshFedKpis and syncPlanMonth (part 3, csf-checkin-sync.ts). Every write is one store call; the SQL S runs is written beside each method.
// S iterates a Python set of plan ids for the sync; the port syncs them in id order (sync is per plan and idempotent, so the order is not a rule).
import { apStatusOf } from "./csf-action-status";
import { Refuse, apMonthsLate, col, isCarry, itemEditable, monthStartEnd } from "./csf-checkin-pure";
import { type Row, kpiView } from "./csf-checkin-view";
import { type CheckinWorkStore, type User, type WorkDeps, buildItems, hasWork, loadWork } from "./csf-checkin-work";
import { type Dict, PyError, pyStr, truthy } from "./csf-py";

export interface CheckinSendStore extends CheckinWorkStore {
  /** INSERT INTO csf_months(kpi_id, month, status, actual, carried_from, saved_at) VALUES (?,?, 'open', ?, ?, datetime('now')) ON CONFLICT(kpi_id, month) DO NOTHING */
  insertCarriedKpiMonth(kpiId: unknown, month: number, actual: unknown, carriedFrom: unknown): void;
  /** INSERT INTO csf_months(kpi_id, month, status, saved_at) VALUES (?,?, 'open', datetime('now')) ON CONFLICT(kpi_id, month) DO NOTHING */
  ensureKpiMonth(kpiId: unknown, month: number): void;
  /** UPDATE csf_months SET status='submitted', ytd=?, rag=?, score=?, submitted_by=?, submitted_at=datetime('now'), late=?, sent_back_note=NULL,
   * actual=CASE WHEN ? THEN NULL ELSE actual END WHERE kpi_id=? AND month=? */
  sendKpiMonth(kpiId: unknown, month: number, ytd: unknown, rag: unknown, score: unknown, userId: number, late: number, dropFigure: number): void;
  /** INSERT INTO csf_action_updates(action_id, month, actual, pct_done, status, months_late, carried_from, saved_at) VALUES (?,?,?,?,?,?,?, datetime('now'))
   * ON CONFLICT(action_id, month) DO NOTHING */
  insertCarriedApUpdate(actionId: unknown, month: number, actual: unknown, pctDone: unknown, status: unknown, monthsLate: number, carriedFrom: unknown): void;
  /** SELECT id FROM csf_action_updates WHERE action_id=? AND month=? AND submitted_at IS NULL */
  openApUpdateId(actionId: unknown, month: number): Row | null;
  /** UPDATE csf_action_updates SET submitted_by=?, submitted_at=datetime('now'), late=? WHERE id=? */
  sendApUpdate(id: unknown, userId: number, late: number): void;
  /** UPDATE csf_indicator_readings SET submitted_by=?, submitted_at=datetime('now'), late=? WHERE id=? */
  sendReading(id: unknown, userId: number, late: number): void;
  /** SELECT * FROM csf_kpis WHERE id=?  (the table, not the live view) */
  kpiTableRow(kpiId: unknown): Row | null;
  /** UPDATE csf_months SET ytd=?, rag=?, score=? WHERE kpi_id=? AND month=? */
  setKpiMonthFigures(kpiId: unknown, month: number, ytd: unknown, rag: unknown, score: unknown): void;
}

export interface SendDeps<St extends CheckinSendStore = CheckinSendStore> {
  /** refresh_fed_kpis(db, month, fed_items) */
  refreshFedKpis(store: St, month: number, fedItems: Dict[]): void;
  /** sync_plan_month(db, plan_id, month, today_iso): the unit-month's status after the sync */
  syncPlanMonth(store: St, planId: number, month: number, todayIso: string): string;
}

export type Todo = [string, Dict];
export interface Sent { kpis: number; aps: number; inds: number; late: number; pids: number[] }

/** A Refuse that lists what is missing (S sets e.gaps on it). */
export type GapsRefuse = Refuse & { gaps: string[] };

/** _refuse_list: "Not sent yet: <gap>; <gap>." with the gaps kept on the refusal. */
export function refuseList(gaps: string[]): GapsRefuse {
  const e = new Refuse(`Not sent yet: ${gaps.join("; ")}.`) as GapsRefuse;
  e.gaps = gaps;
  return e;
}

/** submit_month: send the person's month, every item of theirs still open or sent back; refuses, writing nothing, while anything required is missing. */
export function submitMonth<St extends CheckinSendStore>(store: St, workDeps: WorkDeps, deps: SendDeps<St>, u: User, fy: unknown, month: number, todayIso: string): Sent {
  const work = loadWork(store, workDeps, u, fy, month, todayIso);
  if (!hasWork(work)) throw new Refuse("You have nothing in this month.");
  buildItems(store, u, work, fy, month);
  const kinds: Todo[] = [...work.kpis.map((x): Todo => ["kpi", x]), ...work.aps.map((x): Todo => ["ap", x]), ...work.inds.map((x): Todo => ["ind", x])];
  const todo = kinds.filter(([kd, x]) => itemEditable(x, kd));
  if (!todo.length) {
    const wins = new Set(kinds.map(([, x]) => x.window));
    if (wins.has("approved")) throw new Refuse("This month is approved: it is read-only.");
    if (wins.has("upcoming")) throw new Refuse("This month is not open yet.");
    throw new Refuse("Everything of yours is already sent.");
  }
  const gaps = todo.flatMap(([, x]) => x.gaps as string[]);
  if (gaps.length) throw refuseList(gaps);
  return sendItems(store, deps, u, todo, month, work.period as Row, todayIso);
}

const rowOf = (it: Dict): Dict => {
  const r = it.row as Dict | null | undefined;
  if (r === null || r === undefined) throw new PyError("TypeError", "'NoneType' object is not subscriptable");
  return r;
};

/** send_items: THE writer of a send. `todo` is [(kind, item)] already checked (editable, no gap); `u` is who sent it. Returns the counts. */
export function sendItems<St extends CheckinSendStore>(store: St, deps: SendDeps<St>, u: User, todo: readonly Todo[], month: number, period: Row, todayIso: string): Sent {
  const due = period.notes_due;
  if (typeof due !== "string") throw new PyError("TypeError", "'>' not supported between instances of 'str' and 'NoneType'");
  const late = todayIso > due ? 1 : 0;
  const n: Record<string, number> = { kpi: 0, ap: 0, ind: 0 };
  const plans = new Set<number>();
  for (const [kd, it] of todo) {
    plans.add(it.pid as number);
    n[kd] = (n[kd] ?? 0) + 1;
    if (kd === "kpi") {
      const v = it.view as Dict;
      if (isCarry(it.row)) {
        // a carried figure sent untouched: it becomes the month's own row, marked carried
        store.insertCarriedKpiMonth(it.id, month, col(it.row, "actual"), col(it.row, "carried_from"));
      }
      if (truthy(v.not_due) && !truthy(it.row)) {
        // a KPI not due this month with no row is sent too: a row with no figure and no remark, so the month can move on
        store.ensureKpiMonth(it.id, month);
      }
      // a month not due because of its plan is sent with NO figure
      store.sendKpiMonth(it.id, month, v.ytd, v.rag, v.score, u.id, late, truthy(v.plan_nd) ? 1 : 0);
    } else if (kd === "ap") {
      let rid = rowOf(it).id;
      if (isCarry(it.row)) {
        // a met action plan carried in and sent untouched: the carried value is stored as THIS month's row, marked carried
        const cr = it.row;
        const mend = monthStartEnd(period)[1];
        const st = apStatusOf(it, col(cr, "pct_done"), mend);
        store.insertCarriedApUpdate(it.id, month, col(cr, "actual"), col(cr, "pct_done"), st, apMonthsLate(it, st, mend), col(cr, "carried_from"));
        const open = store.openApUpdateId(it.id, month);
        if (open === null) throw new Refuse(`Action plan ${truthy(it.number) ? pyStr(it.number) : pyStr(it.name)} has been sent, so it is locked.`);
        rid = open.id;
      }
      store.sendApUpdate(rid, u.id, late);
    } else {
      store.sendReading(rowOf(it).id, u.id, late);
    }
  }
  deps.refreshFedKpis(store, month, todo.filter(([kd]) => kd !== "kpi").map(([, it]) => it));
  const pids = [...plans].sort((a, b) => a - b);
  for (const pid of pids) deps.syncPlanMonth(store, pid, month, todayIso);
  return { kpis: n.kpi!, aps: n.ap!, inds: n.ind!, late, pids };
}

/** store_month_figures: a sent KPI month's stored year to date, RAG and score worked out again by kpiView, the way Send stores them. True when the KPI exists. */
export function storeMonthFigures(store: CheckinSendStore, kpiId: unknown, month: number): boolean {
  const k = store.kpiTableRow(kpiId);
  if (!k) return false;
  const v = kpiView(store, { ...k }, month, -1);
  store.setKpiMonthFigures(kpiId, month, v.ytd, v.rag, v.score);
  return true;
}
