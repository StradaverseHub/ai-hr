// OneHR CSF port, C4c piece 10f: the BU CEO's save and lock, the coordinator's Send and the month the check-in is on (cluster F of source_module_coord).
// Source: OneHR @ rev-a, source_module_coord: ceo_line_state/ceo_gate 1862, ceo_save 1868, ceo_amend_tag 1979, ceo_lock_month 1996, coordinator_send 2017,
// _candidate_months/_approved_month_moved_on near 2313-2330, current_month 2341 (and _months_done 2329, already ported as monthsDone in csf-coord-allunits.ts, which this file feeds).
// Rules kept from S: the BU CEO's save is refused unless the unit's BU CEO acts in a unit with a coordinator (ceoGate); on the open month's draft it goes through the coordinator's own
// writer (saveItem, role bu_ceo), in review through the check-in's correction validation (kpiCols / apCols) with the row keeping its status; the first "was" of a box is kept over
// several saves (ceo_was); one audit row a changed box, one activity row for the coordinator; Send confirms every done draft through confirmItem, writes the month's lock row first
// (its counts filled in after the send), sends through the check-in's writer and syncs the month; the BU CEO's Lock runs the same Send under role bu_ceo then approves the figures,
// in ONE transaction. Every write is one store call; the SQL S runs is written beside each method. The caller commits.
// Seams (SendDeps; other C4c pieces own them, so the test scripts them): RV.month_state / can_act / approve_month, C.csf_scope / coord_units_of / csf_open_periods, has_coordinator,
// CK.coord_locks / send_items / sync_plan_month / _recompute_from, and load_table (which here also carries work.period for current_month).
// The store: numeric ids, the audit insert returns its id, and beginImmediate serialises writers of one plan and month.
import { type AllUnitsStore, monthsDone } from "./csf-coord-allunits";
import type { CsfScope } from "./csf-access";
import { MONTH_NAMES, Refuse, apMonthsLate, fplainCommas, monthStartEnd } from "./csf-checkin-pure";
import { apCols, kpiCols } from "./csf-checkin-save";
import { type Sent, refuseList } from "./csf-checkin-send";
import { getPeriod, monthEndIso, planFy } from "./csf-checkin-view";
import type { Row } from "./csf-checkin-view";
import type { User } from "./csf-checkin-work";
import { apStatusOf } from "./csf-action-status";
import { askRef, confirmItem, pyJsonDeep, type ConfirmDeps, type ConfirmStore, type ConfirmTable } from "./csf-coord-confirm";
import { sendGaps } from "./csf-coord-draft";
import { same } from "./csf-group-std";
import { type CoordLoadStore, coordinatedPlans } from "./csf-coord-load";
import { AUDIT_FIELD, auditStep, find, finalRow, lineBoxes, lineStaleCheck, mytStamp, needOpenMonth, normBox, oiLabel, pyFloatRepr, saveItem } from "./csf-coord-save";
import { type Dict, PyError, PyFloat, isDict, pyStr, truthy } from "./csf-py";
import { pyJsonLoads } from "./csf-budget-bridge";
import { logActivity, type CopyStore } from "./csf-review-copy";

const has = (d: Dict, k: string): boolean => Object.prototype.hasOwnProperty.call(d, k);
const nul = (x: unknown): unknown => (x === undefined ? null : x);
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** sqlite3.Row[key]: a column that is not there is an IndexError. */
function ix(row: unknown, key: string): unknown {
  if (!isDict(row)) throw new PyError("TypeError", "'NoneType' object is not subscriptable");
  if (!has(row, key)) throw new PyError("IndexError", "No item with that key");
  return nul(row[key]);
}
/** MONTH_NAMES[month - 1] (a negative index counts from the end, as Python does). */
function monthName(month: number): string {
  const i = month - 1;
  const n = MONTH_NAMES[i < 0 ? MONTH_NAMES.length + i : i];
  if (n === undefined) throw new PyError("IndexError", "tuple index out of range");
  return n;
}

/** The unit's table as load_table (10c) hands it over, with the work's period (current_month reads it). */
export interface SendTable extends ConfirmTable { work: { period: Row | null } }

export interface SendStore extends ConfirmStore, Pick<AllUnitsStore, "approvedMonthTimes" | "openDates">, Pick<CoordLoadStore, "coordinatedPlanRows">, Pick<CopyStore, "insertActivity"> {
  /** SELECT * FROM csf_kpis_live WHERE id=? AND plan_id=? AND parent_kpi_id IS NULL */
  topKpiRow(kpiId: unknown, planId: unknown): Row | null;
  /** SELECT * FROM csf_actions_live WHERE id=? AND plan_id=? */
  actionRow(apId: unknown, planId: unknown): Row | null;
  /** SELECT kpi_id, actual FROM csf_months WHERE month=? AND kpi_id IN (...)  (query order; a later row wins) */
  partActualRows(month: number, ids: readonly number[]): Row[];
  /** SELECT id, name FROM csf_kpis_live WHERE id IN (...) */
  partNameRows(ids: readonly number[]): Row[];
  /** UPDATE csf_months SET <actual|explanation>=? WHERE id=? */
  setMonthBox(column: string, value: unknown, id: unknown): void;
  /** INSERT INTO csf_months(kpi_id, month, status, actual, saved_at) VALUES (?,?, 'open', ?, datetime('now')) ON CONFLICT(kpi_id, month) DO UPDATE SET actual=excluded.actual */
  setPartActual(partId: unknown, month: number, actual: unknown): void;
  /** UPDATE csf_action_updates SET <c>=?, ... WHERE id=?  (cols in order) */
  updateActionRow(cols: Dict, id: unknown): void;
  /** UPDATE <FINAL[kind] table> SET ceo_saved_at=datetime('now'), ceo_saved_by=?, ceo_was=? WHERE id=? */
  stampCeoSaved(kind: string, rowId: unknown, userId: unknown, was: string | null): void;
  /** SELECT last_insert_rowid() */
  lastInsertRowid(): number;
  /** UPDATE csf_checkin_audit SET new_val=? WHERE id=? */
  setAuditNewVal(id: number, value: string): void;
}

/** What CK.send_items answers and the audit text reads: S reads n["late"], so a binding that drops `late` is a type error here, never a silent ", late" gone. */
export type SendCounts = Pick<Sent, "kpis" | "aps" | "late">;
export interface SendDeps extends ConfirmDeps {
  loadTable(store: SendStore, u: User | null, plan: Row, month: number, iso: string): SendTable;
  /** RV.month_state(db, plan, month, iso): (state, ...); only the state is read */
  monthState(store: SendStore, plan: Row, month: number, iso: string): [string, unknown];
  /** RV.can_act(db, u, scope, plan) */
  canAct(store: SendStore, u: User, scope: CsfScope, plan: Row): unknown;
  /** RV.approve_month(db, u, plan, month, form, iso, report=, in_txn=): raises Refuse */
  approveMonth(store: SendStore, u: User, plan: Row, month: number, form: Dict, iso: string, report: unknown, inTxn: boolean): void;
  /** C.csf_scope(u, db) */
  csfScope(store: SendStore, u: User): CsfScope;
  /** C.coord_units_of(db, uid): [(bg, company)] */
  coordUnitsOf(store: SendStore, uid: unknown): ReadonlyArray<readonly [string, string]>;
  /** C.csf_open_periods(db, iso, fys): the months that have opened and are not approved, at most 4, the open month first */
  csfOpenPeriods(iso: string, fys: readonly unknown[]): Row[];
  /** has_coordinator(db, bg, company) */
  hasCoordinator(store: SendStore, bg: unknown, company: unknown): boolean;
  /** CK.coord_locks(db, plan ids): {plan id: {months with a lock_submit row}} */
  coordLocks(store: SendStore, planIds: readonly unknown[]): Map<number, Set<number>>;
  /** CK.send_items(db, u, [(kind, raw)], month, period, iso): the counts */
  sendItems(store: SendStore, u: User, todo: Array<[string, Dict]>, month: number, period: Row | null, iso: string): SendCounts;
  /** CK.sync_plan_month(db, plan id, month, iso) */
  syncPlanMonth(store: SendStore, planId: unknown, month: number, iso: string): void;
  /** CK._recompute_from(db, kpi row, month) */
  recomputeFrom(store: SendStore, k: Row, month: number): void;
}

export const CORRECT_KPI_FIELDS: readonly string[] = ["actual", "explanation"];
export const CORRECT_AP_FIELDS: readonly string[] = ["pct_done", "actual", "note"];

/** CK._correct_form: the allowed boxes the form carries, a KPI's part figures too, the figure taken as confirmed. */
export function correctForm(form: Dict, allowed: readonly string[]): Dict {
  const out: Dict = {};
  for (const n of allowed) if (has(form, n)) out[n] = form[n];
  if (allowed.includes("actual")) for (const n of Object.keys(form)) if (n.startsWith("part_")) out[n] = form[n];
  out.confirm_figure = "1";
  return out;
}

/** ceo_line_state: 'approved' (read only), 'review' (the month in review and the line submitted) or 'draft'. */
export function ceoLineState(store: SendStore, deps: SendDeps, plan: Row, month: number, kind: string, iid: unknown, iso: string): string {
  const st = deps.monthState(store, plan, month, iso)[0];
  if (st === "approved") return "approved";
  if (st !== "in_review") return "draft";
  const row = finalRow(store, kind, iid, month);
  const sent = row !== null && (kind === "kpi" ? ix(row, "status") === "submitted" : truthy(ix(row, "submitted_at")));
  return sent ? "review" : "draft";
}

/** ceo_gate: THE gate of the BU CEO's save and lock. Raises Refuse. */
export function ceoGate(store: SendStore, deps: SendDeps, u: User | null, plan: Row): void {
  if (u === null || !truthy(deps.canAct(store, u, deps.csfScope(store, u), plan)) || !deps.hasCoordinator(store, plan.business_group, plan.company)) {
    throw new Refuse("Only the unit's BU CEO can do this here, and only in a unit with a CSF coordinator.");
  }
}

/** json.loads(text) with Python's own errors: JSONDecodeError for bad text, TypeError for a value that is not text. */
function jsonLoads(v: unknown): unknown {
  if (typeof v !== "string") throw new PyError("TypeError", "the JSON object must be str, bytes or bytearray");
  try {
    return pyJsonLoads(v);
  } catch (e) {
    if (e instanceof SyntaxError) throw new PyError("JSONDecodeError", e.message);
    throw e;
  }
}

/** A figure stored or typed in a REAL box is a Python float, so a whole one prints as 30.0 (audit text, ceo_was); the port reads it as a JS number, so it is marked where it is written out. */
const fl = (v: unknown): unknown => (typeof v === "number" ? new PyFloat(v) : v);

/** json.loads for ceo_was in ceo_save: a number written with a point or an exponent is a float (marked), as Python reads it. */
function jsonLoadsMarked(v: unknown): unknown {
  if (typeof v !== "string") throw new PyError("TypeError", "the JSON object must be str, bytes or bytearray");
  try {
    return JSON.parse(v, ((_k: string, x: unknown, ctx?: { source?: string }) => (typeof x === "number" && /[.eE]/.test(ctx?.source ?? "") ? new PyFloat(x) : x)) as never);
  } catch (e) {
    if (e instanceof SyntaxError) throw new PyError("JSONDecodeError", e.message);
    throw e;
  }
}

/** json.dumps(d, default=str): separators ', ' and ': ', ensure_ascii, a marked float in Python's float text. */
function dumps(v: unknown): string {
  if (v instanceof PyFloat) return pyFloatRepr(v.v);
  if (Array.isArray(v)) return `[${v.map(dumps).join(", ")}]`;
  if (isDict(v)) return `{${Object.keys(v).map((k) => `${pyJsonDeep(k)}: ${dumps(v[k])}`).join(", ")}}`;
  return pyJsonDeep(v);
}

/** ceo_save: THE BU CEO's writer. Returns the words of what changed ("" when nothing). The caller commits. */
export function ceoSave(store: SendStore, deps: SendDeps, u: User | null, plan: Row, month: number, kind: string, iid: unknown, form: Dict, iso: string): string {
  if (kind !== "kpi" && kind !== "ap") throw new Refuse("Only a KPI or an action plan can be changed here.");
  ceoGate(store, deps, u, plan);
  const me = u as User;
  lineStaleCheck(store, deps, me, plan.id, kind, iid, month, form);
  const ls = ceoLineState(store, deps, plan, month, kind, iid, iso);
  if (ls === "approved") throw new Refuse("This month is approved, so it is read-only.");
  const was: Dict = {};
  const now: Dict = {};
  let label: string;
  let audited: boolean;
  if (ls === "draft") {
    const cform = correctForm(form, kind === "kpi" ? CORRECT_KPI_FIELDS : CORRECT_AP_FIELDS);
    const table = deps.loadTable(store, me, plan, month, iso);
    needOpenMonth(table);
    const r = find(table, kind, iid);
    if (r === null) throw new Refuse("That line is not in this month.");
    if (!truthy(r.item.editable)) throw new Refuse(`This line is locked for ${monthName(month)}.`);
    const before = lineBoxes(store, kind, r.raw, iid, month);
    saveItem(store, deps, me, plan, month, kind, iid, cform, null, iso, "bu_ceo");
    const after = lineBoxes(store, kind, r.raw, iid, month);
    for (const n of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort(cmp)) {
      if (normBox(n, nul(before[n])) !== normBox(n, nul(after[n]))) {
        const key = n.startsWith("part_") ? oiLabel(store, n) : n;
        was[key] = truthy(before[n]) ? before[n] : null;
        now[key] = truthy(after[n]) ? after[n] : null;
      }
    }
    label = askRef(r as unknown as Dict);
    audited = true;
  } else if (kind === "kpi") {
    const k = store.topKpiRow(iid, plan.id);
    if (k === null) throw new Refuse("That KPI is not in this plan.");
    const row = finalRow(store, "kpi", iid, month);
    const cform = correctForm(form, CORRECT_KPI_FIELDS);
    const cols = kpiCols(store, deps.save, me, k, month, cform);
    const partsIn = (has(cols, "_parts") ? cols._parts : null) as Map<number, number | null> | null;
    delete cols._parts;
    for (const c of Object.keys(cols)) {
      const v = cols[c];
      if (!same(ix(row, c), v)) {
        was[c] = ix(row, c);
        now[c] = v;
      }
    }
    if (has(cols, "actual") && cols.actual === null && ix(row, "actual") !== null) throw new Refuse("A submitted month keeps a figure: give the figure.");
    const parts = partsIn !== null && partsIn.size > 0 ? partsIn : null;
    if (parts !== null) {
      const ids = [...parts.keys()];
      const pr = new Map<unknown, unknown>();
      for (const r of store.partActualRows(month, ids)) pr.set(r.kpi_id, nul(r.actual));
      if ([...parts].some(([pid, v]) => v === null && nul(pr.get(pid)) !== null)) throw new Refuse("A submitted month keeps a figure for each part that had one: give that part's figure.");
      const pn = new Map<unknown, unknown>();
      for (const r of store.partNameRows(ids)) pn.set(r.id, nul(r.name));
      for (const [pid, v] of parts) {
        if (!same(nul(pr.get(pid)), v)) {
          const key = `part: ${pyStr(truthy(pn.get(pid)) ? pn.get(pid) : pid)}`;
          was[key] = nul(pr.get(pid));
          now[key] = v;
        }
      }
    }
    for (const c of ["actual", "explanation"]) if (has(now, c)) store.setMonthBox(c, now[c], ix(row, "id"));
    if (parts !== null) for (const [pid, v] of parts) store.setPartActual(pid, month, v);
    if (Object.keys(now).length > 0) deps.recomputeFrom(store, k, month);
    label = `KPI ${pyStr(k.number)}`;
    audited = false;
  } else {
    const ap0 = store.actionRow(iid, plan.id);
    if (ap0 === null) throw new Refuse("That action plan is not in this plan.");
    const ap: Dict = { ...ap0 };
    ap.month_end = monthEndIso(store, planFy(store, plan.id), month);
    const row = finalRow(store, "ap", iid, month);
    const cols = apCols(deps.save, correctForm(form, CORRECT_AP_FIELDS), ap);
    for (const c of Object.keys(cols)) {
      const v = cols[c];
      if (!same(ix(row, c), v)) {
        was[c] = ix(row, c);
        now[c] = v;
      }
    }
    if (Object.keys(now).length > 0) {
      const mend = monthStartEnd(getPeriod(store, planFy(store, plan.id), month))[1];
      const pct = has(now, "pct_done") ? now.pct_done : ix(row, "pct_done");
      const status = apStatusOf(ap, pct, mend);
      const nowAll: Dict = { ...now, status, months_late: apMonthsLate(ap, status, mend) };
      store.updateActionRow(nowAll, ix(row, "id"));
      if (truthy(ap.kpi_id)) {
        const kk = store.kpisByIds([ap.kpi_id])[0] ?? null;
        if (kk !== null) deps.recomputeFrom(store, kk, month);
      }
    }
    label = truthy(ap.number) ? pyStr(ap.number) : "Action plan";
    audited = false;
  }
  if (Object.keys(now).length === 0) return "";
  const after = finalRow(store, kind, iid, month);
  if (after !== null) {
    const was0 = ix(after, "ceo_was");
    const loaded = truthy(was0) ? jsonLoadsMarked(was0) : {};
    for (const c of Object.keys(was)) {
      if (!isDict(loaded)) throw new PyError("AttributeError", "object has no attribute 'setdefault'");
      if (!has(loaded, c)) loaded[c] = fl(was[c]);
    }
    store.stampCeoSaved(kind, ix(after, "id"), me.id, truthy(loaded) ? dumps(loaded) : null);
  }
  if (!audited) {
    for (const c of Object.keys(now)) {
      if (c === "pct_done" && has(now, "actual")) continue;
      auditStep(store, plan.id, kind, iid, month, me.id, "bu_ceo", "ceo_save", has(AUDIT_FIELD as Dict, c) ? AUDIT_FIELD[c] : c, fl(was[c]), fl(now[c]));
    }
  }
  const words = [...new Set(Object.keys(now).map((c) => (c !== "explanation" && c !== "note" ? "figure" : "remark")))].sort(cmp).join(", ");
  logActivity(store, plan.id, plan.fy, month, "ceo_amended", "bu_ceo", me.id, kind, iid, `${label}: ${words}`);
  return words;
}

/** ceo_amend_tag: the "Saved by BU CEO, was ..." tag of a final row: null until the BU CEO's save changed the line. */
export function ceoAmendTag(row: Row | null): { was: Dict; figs: unknown[]; remark: boolean } | null {
  if (row === null) return null;
  const savedAt = has(row, "ceo_saved_at") && truthy(row.ceo_saved_at);
  if (!savedAt && !truthy(ix(row, "ceo_locked_at"))) return null;
  let was: unknown;
  try {
    was = truthy(ix(row, "ceo_was")) ? jsonLoads(ix(row, "ceo_was")) : {};
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "JSONDecodeError") was = {};
    else throw e;
  }
  if (!isDict(was)) throw new PyError("AttributeError", "object has no attribute 'items'");
  const figs = Object.keys(was).sort(cmp).filter((k) => k !== "explanation" && k !== "note").map((k) => {
    const v = was[k];
    return typeof v === "number" || typeof v === "boolean" ? fplainCommas(v) : truthy(v) ? v : "–";
  });
  return { was, figs, remark: Object.keys(was).some((k) => k === "explanation" || k === "note") };
}

/** ceo_lock_month: THE BU CEO's "Lock <Month>": the gate, then in ONE transaction coordinator_send (role bu_ceo) and the figures' approval, then the 'ceo_submit' audit row. Returns Send's counts. */
export function ceoLockMonth(store: SendStore, deps: SendDeps, u: User | null, plan: Row, month: number, form: Dict, iso: string, report: unknown = null): SendCounts {
  ceoGate(store, deps, u, plan);
  const me = u as User;
  const mname = monthName(month);
  if (!store.inTransaction()) store.beginImmediate();
  const st = deps.monthState(store, plan, month, iso)[0];
  if (st === "approved") throw new Refuse(`${mname} is approved, so it is read-only.`);
  const locked = deps.coordLocks(store, [plan.id]).get(plan.id as number);
  if (locked !== undefined && locked.has(month)) throw new Refuse(`${mname} is already locked. Approve it in your review.`);
  const res = coordinatorSend(store, deps, me, plan, month, iso, "bu_ceo");
  deps.approveMonth(store, me, plan, month, form, iso, report, true);
  auditStep(store, plan.id, "month", 0, month, me.id, "bu_ceo", "ceo_submit", "", null, "approved");
  return res;
}

/** coordinator_send: send the coordinator's whole table to the BU CEO; SEND CONFIRMS WHAT IS DONE. Refuses, writing nothing, naming every gap. Returns the counts. */
export function coordinatorSend(store: SendStore, deps: SendDeps, u: User, plan: Row, month: number, todayIso: string | null = null, role = "coordinator"): SendCounts {
  const iso = truthy(todayIso) ? (todayIso as string) : deps.todayMyt().isoformat();
  let table = deps.loadTable(store, u, plan, month, iso);
  needOpenMonth(table);
  let rows = table.rows;
  const todoOf = (rs: typeof rows): typeof rows => rs.filter((r) => truthy(r.item.editable) && (truthy((r as unknown as Dict).required) || (truthy((r as unknown as Dict).done) && !truthy(r.gaps))));
  let todoRows = todoOf(rows);
  if (todoRows.length === 0) throw new Refuse("Everything in this month is already sent.");
  const gaps = sendGaps(rows as unknown as Row[]);
  if (gaps.length > 0) throw refuseList(gaps);
  if (!store.inTransaction()) store.beginImmediate();
  const confirm = todoRows.filter((r) => r.dstate === "draft" && truthy((r as unknown as Dict).done) && (!truthy(r.optional) || truthy(r.remark_found)));
  for (const r of confirm) confirmItem(store, deps, u, plan, month, r.kind, r.id, true, iso, table);
  if (confirm.length > 0) {
    table = deps.loadTable(store, u, plan, month, iso);
    rows = table.rows;
    todoRows = todoOf(rows);
  }
  auditStep(store, plan.id, "month", 0, month, u.id, role, "lock_submit", "", null, "");
  const lockId = store.lastInsertRowid();
  const res = deps.sendItems(store, u, todoRows.map((r): [string, Dict] => [r.kind, r.raw]), month, table.period, iso);
  deps.syncPlanMonth(store, plan.id, month, iso);
  logActivity(store, plan.id, plan.fy, month, "sent", role, u.id, null, null, `${res.kpis} KPI${res.kpis === 1 ? "" : "s"}, ${res.aps} action plan${res.aps === 1 ? "" : "s"}`);
  store.setAuditNewVal(lockId, `${res.kpis} KPI, ${res.aps} action plan`);
  return res;
}

/** _candidate_months: the plan's months that have opened and are not approved, at most 4, the open month first. */
export function candidateMonths(deps: Pick<SendDeps, "csfOpenPeriods">, plan: Row, iso: string): Row[] {
  return deps.csfOpenPeriods(iso, [plan.fy]);
}

/** _approved_month_moved_on: true once a check-in window has opened after the unit's approval of a month. */
export function approvedMonthMovedOn(approvedAt: unknown, opens: readonly string[], iso: string): boolean {
  const day = (mytStamp(approvedAt) ?? "").slice(0, 10);
  if (!day) return false;
  const nxt = opens.find((o) => o > day);
  return nxt !== undefined && iso >= nxt;
}

/** current_month: [candidates (plan, period, table), the current one, today's ISO date], or null when this person coordinates no unit with a month to do. A GET: it writes nothing. */
export function currentMonth(store: SendStore, deps: SendDeps, u: User, unit: readonly [string, string] | null = null): [Array<[Row, Row, SendTable]>, [Row, Row, SendTable], string] | null {
  if (deps.coordUnitsOf(store, u.id).length === 0) return null;
  const scope = deps.csfScope(store, u);
  if (scope.coord.size === 0) return null;
  const iso = deps.todayMyt().isoformat();
  const cands: Array<[Row, Row, SendTable]> = [];
  for (const plan of coordinatedPlans(store, scope)) {
    if (unit !== null && (plan.business_group !== unit[0] || plan.company !== unit[1])) continue;
    for (const per of candidateMonths(deps, plan, iso)) {
      const t = deps.loadTable(store, u, plan, per.month as number, iso);
      if (t.work.period == null || t.rows.length === 0) continue;
      cands.push([plan, per, t]);
    }
  }
  if (cands.length === 0) return null;
  const pending = (t: SendTable): boolean => t.rows.some((r) => truthy(r.item.editable));
  const ids = [...new Set(cands.map((c) => c[0].id as number))].sort((a, b) => a - b);
  const done = monthsDone(store, { approvedMonthMovedOn }, ids, iso);
  const rest = cands.filter((c) => !done.has(`${pyStr(c[0].id)}:${pyStr(c[1].month)}`));
  const live = rest.length > 0 ? rest : cands;
  const current = live.find((c) => c[1].status === "open" || c[1].status === "upcoming") ?? live.find((c) => pending(c[2])) ?? (live[0] as [Row, Row, SendTable]);
  return [cands, current, iso];
}
