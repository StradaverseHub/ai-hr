// OneHR CSF port, C4b piece 5: the review's comment thread and action/decision log. Source: OneHR @ rev-a, source_module_review 1049-1247 (load_comments, label_comment,
// _kpi_of_plan, add_comment, LOG_KINDS, open_log, load_log, unit_people, owner_in_unit, add_log, close_log, owner_open_items, sync_period_status, DUE_HORIZON_DAYS) and the four input readers of
// source_module_admin they call (_int, _date, _choice, _person).
// Rules kept from S: the thread is append-only (nothing edits or removes a comment); a comment is written only while the month is in review; a log item is raised in review AND after the
// approval, needs a kind, an optional KPI of the unit's plan, words, ONE owner from the unit's people and a due date after the month end and at most DUE_HORIZON_DAYS ahead; closing needs the
// evidence. when_text / day_text were ported in 3d / 3c.
// Seams (logged in the oracle): ensure_in_review (the sync it runs is piece 2's), the AI screen (longText's), proper_name, display_company / display_bg, the clock.
import { Refuse, dshort, longText, monthStartEnd, MONTH_NAMES, type ScreenSeam } from "./csf-checkin-pure";
import { PyDate, PyError, truthy } from "./csf-py";
import { pyHead, pyIntOfText, pyStrip } from "./csf-pytext";
import type { Row } from "./csf-checkin-view";
import { needState, ownerDisplay, type StatePlatform } from "./csf-review-state";

export const DUE_HORIZON_DAYS = 400;
export const LOG_KINDS: ReadonlyArray<readonly [string, string]> = [["action", "Corrective action"], ["decision", "Decision"]];
export const LOG_KIND_LABEL: Readonly<Record<string, string>> = Object.fromEntries(LOG_KINDS);

/** The statements S runs on its connection. */
export interface ThreadStore {
  /** SELECT c.*, u.job_title AS title FROM csf_comments c JOIN csf_kpis_live k ON k.id=c.kpi_id LEFT JOIN users u ON u.id=c.author_user_id WHERE k.plan_id=? AND c.month=? ORDER BY c.id */
  commentRows(planId: unknown, month: number): Row[];
  /** SELECT k.*, f.number AS csf_no FROM csf_kpis_live k JOIN csf_factors_live f ON f.id=k.factor_id WHERE k.id=? AND k.plan_id=? AND k.parent_kpi_id IS NULL */
  kpiOfPlan(planId: unknown, kid: unknown): Row | null;
  /** INSERT INTO csf_comments(kpi_id, month, author_user_id, kind, body) VALUES (?,?,?,?,?): the new id */
  insertComment(kpiId: unknown, month: number, authorId: unknown, kind: string, body: string): number;
  /** The open-log query: open items of the plan (raised in or before `month` when given), with owner title and name and the KPI number, ORDER BY COALESCE(l.due_on,'9999'), l.id */
  openLogRows(planId: unknown, month: number | null): Row[];
  /** Every log item of the plan with owner title and name and KPI number and name, open first (by due date), then the closed (newest first) */
  allLogRows(planId: unknown): Row[];
  /** SELECT 1 FROM (<sql>) WHERE id=? */
  unitHas(sql: string, args: unknown[], ownerId: unknown): boolean;
  /** SELECT id, full_name, employee_id FROM users WHERE employee_id=? AND role!='admin' AND left_at IS NULL */
  activePerson(employeeId: string): Row | null;
  /** SELECT * FROM csf_periods WHERE fy=? AND month=? */
  period(fy: unknown, month: number): Row | null;
  /** INSERT INTO csf_log(plan_id, kpi_id, kind, text, raised_month, owner_user_id, due_on, created_by) VALUES (?,?,?,?,?,?,?,?): the new id */
  insertLog(planId: unknown, kpiId: number | null, kind: string, text: string, month: number, ownerId: unknown, dueOn: string, createdBy: unknown): number;
  /** UPDATE csf_log SET status='closed', closing_evidence=?, closed_at=datetime('now'), closed_by=? WHERE id=? AND status='open': the row count */
  closeLogRow(id: unknown, evidence: string, userId: unknown): number;
  /** The open items a person owns in the current frozen plans (fy when given), with the plan's fy, group and company and the KPI number and name, ORDER BY COALESCE(l.due_on,'9999'), l.id */
  ownerOpenRows(userId: unknown, fy: unknown): Row[];
  /** SELECT p.id FROM csf_plans p WHERE p.fy=? AND <CUR_PLAN> */
  currentPlanIds(fy: unknown): number[];
  /** SELECT COUNT(*) FROM csf_plan_months WHERE fy=? AND month=? AND status='approved' AND plan_id IN (...) */
  approvedCount(fy: unknown, month: number, planIds: readonly number[]): number;
  /** UPDATE csf_periods SET status='approved' WHERE fy=? AND month=? AND status!='approved': the row count */
  approvePeriod(fy: unknown, month: number): number;
  commit(): void;
}

export interface ThreadPlatform extends Pick<StatePlatform, "properName" | "displayCompany" | "displayBg"> {
  /** A._today_myt().isoformat() */
  todayIso(): string;
}

export interface ThreadDeps {
  /** ensure_in_review(db, plan, month, iso): the month's state after the sync and commit */
  ensureInReview(plan: Row, month: number, iso: string): string;
  /** the AI screen of CK._long_text */
  screen: ScreenSeam;
}

// ---- source_module_admin's input readers ----
const text = (form: Row, name: string): string => {
  const v = form[name];
  return pyStrip(truthy(v) ? (v as string) : "");
};

/** _int: a whole number of up to nine digits (Unicode digits read as Python does), null when blank and not required. */
export function adminInt(form: Row, name: string, label: string, required = false, lo: number | null = null, hi: number | null = null): number | null {
  const v = text(form, name);
  if (!v) {
    if (required) throw new Refuse(`${label} is needed.`);
    return null;
  }
  if (!/^-?\p{Nd}{1,9}$/u.test(v)) throw new Refuse(`${label} must be a whole number.`);
  const x = pyIntOfText(v);
  if ((lo !== null && x < lo) || (hi !== null && x > hi)) throw new Refuse(`${label} must be between ${lo === null ? "None" : lo} and ${hi === null ? "None" : hi}.`);
  return x;
}

/** _date: an ISO calendar date (what the date picker sends), null when blank and not required. */
export function adminDate(form: Row, name: string, label: string, required = false): PyDate | null {
  const v = text(form, name);
  if (!v) {
    if (required) throw new Refuse(`${label} is needed.`);
    return null;
  }
  if (!/^\p{Nd}{4}-\p{Nd}{2}-\p{Nd}{2}$/u.test(v)) throw new Refuse(`${label} must be a date.`);
  let d: PyDate;
  try {
    d = PyDate.fromIso(v);
  } catch (e) {
    if (e instanceof PyError && e.pyClass === "ValueError") throw new Refuse(`${label} must be a real date.`);
    throw e;
  }
  if (!(d.y >= 2000 && d.y <= 2100)) throw new Refuse(`${label} is out of range.`);
  return d;
}

const cap = (s: string): string => (s.length === 0 ? s : Array.from(s)[0]!.toUpperCase() + Array.from(s).slice(1).join(""));

/** _choice: one of a list's own values (a list of [key, label] or of keys); anything else is refused. */
export function adminChoice(form: Row, name: string, label: string, allowed: ReadonlyArray<string | readonly [string, string]>, required = true): string | null {
  const keys = allowed.map((a) => (typeof a === "string" ? a : a[0]));
  const v = text(form, name);
  if (!v) {
    if (required) throw new Refuse(`Pick ${label} from the list.`);
    return null;
  }
  if (!keys.includes(v)) throw new Refuse(`${cap(label)}: "${pyHead(v, 30)}" is not on the list. Pick one from it.`);
  return v;
}

/** _person: the users row of an ACTIVE person picked from the people picker (their Employee ID), null when blank and not required. */
export function adminPerson(store: Pick<ThreadStore, "activePerson">, form: Row, name: string, label: string, required = false): Row | null {
  const eid = text(form, name);
  if (!eid) {
    if (required) throw new Refuse(`Pick ${label} from the list.`);
    return null;
  }
  const r = store.activePerson(eid);
  if (r === null) throw new Refuse(`${cap(label)}: pick a person from the list. Nobody active has the Employee ID "${pyHead(eid, 30)}".`);
  return r;
}

// ---- the comment thread ----

/** load_comments: {kpi_id: [comment]} of the plan's KPIs in this month, oldest first, with the author's job title. */
export function loadComments(store: ThreadStore, planId: unknown, month: number): Map<unknown, Row[]> {
  const out = new Map<unknown, Row[]>();
  for (const r of store.commentRows(planId, month)) {
    const l = out.get(r.kpi_id);
    if (l === undefined) out.set(r.kpi_id, [{ ...r }]);
    else l.push({ ...r });
  }
  return out;
}

const nul = (x: unknown): unknown => (x === undefined ? null : x);

/** label_comment: who wrote it, in words, for THIS viewer: never a name. `coordId` is one user id or a list of them. */
export function labelComment(c: Row, viewerId: unknown, ownerTitle: unknown, viewerIsCeo: boolean, coordId: unknown = null): string {
  const coordIds: unknown[] = Array.isArray(coordId) ? coordId : truthy(coordId) ? [coordId] : [];
  const mine = nul(c.author_user_id) === nul(viewerId);
  const ceo = c.kind === "comment" || c.kind === "sent_back";
  let who: string;
  if (mine) who = "You";
  else if (ceo) who = !viewerIsCeo ? "Your BU CEO" : "BU CEO";
  else if (coordIds.includes(nul(c.author_user_id))) who = "CSF coordinator";
  else who = truthy(ownerTitle) ? (ownerTitle as string) : "KPI owner";
  return who + (c.kind === "sent_back" ? " · sent this KPI back" : "");
}

/** _kpi_of_plan: a top KPI (no parent) of this plan, with its factor number. */
export function kpiOfPlan(store: ThreadStore, planId: unknown, kid: unknown): Row | null {
  return store.kpiOfPlan(planId, kid);
}

/** add_comment: a comment on a KPI in a month, in review only. 'comment' = the BU CEO's (the caller checked the seat); 'reply' = the KPI's own owner's. Returns the new id. */
export function addComment(store: ThreadStore, deps: ThreadDeps, u: Row, plan: Row, kpi: Row | null, month: number, kind: string, form: Row, iso: string): number {
  const state = deps.ensureInReview(plan, month, iso);
  needState(state, "the thread");
  const body = longText(form, "body", "The comment", deps.screen);
  if (!body) throw new Refuse("Write the comment first.");
  return store.insertComment((kpi as Row).id, month, u.id, kind, body);
}

// ---- the action and decision log ----

/** open_log: the plan's open log items (raised in or before `month` when given), each with the owner's title and name label and the KPI number. */
export function openLog(store: ThreadStore, p: Pick<StatePlatform, "properName">, planId: unknown, month: number | null = null): Row[] {
  return store.openLogRows(planId, month).map((r) => {
    const d: Row = { ...r };
    d.owner_title = p.properName(truthy(d.owner_title) ? (d.owner_title as string) : "");
    d.owner_label = ownerDisplay(p, d.owner_name);
    return d;
  });
}

/** load_log: every log item of the plan, open first (by due date), then the closed (newest first). */
export function loadLog(store: ThreadStore, p: Pick<StatePlatform, "properName">, planId: unknown): Row[] {
  return store.allLogRows(planId).map((r) => {
    const d: Row = { ...r };
    d.owner_title = p.properName(truthy(d.owner_title) ? (d.owner_title as string) : "") || "owner";
    d.owner_label = ownerDisplay(p, d.owner_name, "owner");
    return d;
  });
}

/** unit_people: [sql, params] of a subquery giving the ids of the people who belong to this unit's CSF. */
export function unitPeople(plan: Row): [string, unknown[]] {
  const pid = plan.id;
  const sql = "SELECT id FROM users WHERE business_group=? AND company=? UNION SELECT owner_user_id FROM csf_kpis_live WHERE plan_id=? "
    + "UNION SELECT owner_user_id FROM csf_actions_live WHERE plan_id=? UNION SELECT owner_user_id FROM csf_indicators_live WHERE plan_id=? "
    + "UNION SELECT p.user_id FROM csf_kpi_people p JOIN csf_kpis_live k ON k.id=p.kpi_id WHERE k.plan_id=? "
    + "UNION SELECT user_id FROM buceo_seats WHERE business_group=? AND company=?";
  return [sql, [plan.business_group, plan.company, pid, pid, pid, pid, plan.business_group, plan.company]];
}

/** owner_in_unit: whether the picked person belongs to this unit's CSF. */
export function ownerInUnit(store: ThreadStore, plan: Row, ownerId: unknown): boolean {
  const [sql, args] = unitPeople(plan);
  return store.unitHas(sql, args, ownerId);
}

const DAY_MS = 86_400_000;
const utcDay = (d: PyDate): number => Date.UTC(d.y, d.m - 1, d.d);

/** add_log: raise an action or a decision in this unit and month. Allowed in review AND after the approval. Returns the new id. */
export function addLog(store: ThreadStore, deps: ThreadDeps, u: Row, plan: Row, month: number, form: Row, iso: string): number {
  const state = deps.ensureInReview(plan, month, iso);
  needState(state, "the log", ["in_review", "approved"]);
  const kind = adminChoice(form, "kind", "the kind", LOG_KINDS) as string;
  const kid = adminInt(form, "kpi_id", "The KPI", false, 1, 2 ** 31);
  if (kid !== null && kpiOfPlan(store, plan.id, kid) === null) throw new Refuse("Pick a KPI of this unit's plan, or none.");
  const txt = longText(form, "text", "The item", deps.screen);
  if (!txt) throw new Refuse("Say what the action is, or what has to be decided.");
  const owner = adminPerson(store, form, "owner", "the owner", true) as Row;
  if (!ownerInUnit(store, plan, owner.id)) throw new Refuse("The owner must be someone in this unit or named on its plan. Pick them from the list.");
  const due = adminDate(form, "due_on", "The due date", true) as PyDate;
  const mend = monthStartEnd(store.period(plan.fy, month))[1];
  const today = PyDate.fromIso(iso);
  if (due.key() <= mend.key()) throw new Refuse(`The due date must be after the end of ${MONTH_NAMES[month - 1]} (${dshort(mend)}).`);
  if (Math.round((utcDay(due) - utcDay(today)) / DAY_MS) > DUE_HORIZON_DAYS) throw new Refuse(`The due date is too far ahead: at most ${DUE_HORIZON_DAYS} days from today.`);
  return store.insertLog(plan.id, kid, kind, txt, month, owner.id, due.isoformat(), u.id);
}

/** close_log: close an open item with the evidence that closes it (words, required, screened). Works in any month. */
export function closeLog(store: ThreadStore, deps: Pick<ThreadDeps, "screen">, u: Row, item: Row, form: Row): void {
  if (item.status !== "open") throw new Refuse("That item is already closed.");
  const ev = longText(form, "evidence", "The evidence", deps.screen);
  if (!ev) throw new Refuse("Say what closes it: the evidence is needed to close an item.");
  if (!store.closeLogRow(item.id, ev, u.id)) throw new Refuse("That item was closed a moment ago.");
}

/** owner_open_items: the open log items a person owns, in the current frozen plans. */
export function ownerOpenItems(store: ThreadStore, p: ThreadPlatform, userId: unknown, fy: unknown = null): Row[] {
  const iso = p.todayIso();
  return store.ownerOpenRows(userId, truthy(fy) ? fy : null).map((r) => ({
    ...r,
    unit: p.displayCompany(r.bg, r.co) || p.displayBg(r.bg) || "",
    kind_label: LOG_KIND_LABEL[r.kind as string] ?? r.kind,
    due_text: truthy(r.due_on) ? dshort(r.due_on) : "no date",
    overdue: truthy(r.due_on) && (r.due_on as string) < iso,
  }));
}

/** sync_period_status: when EVERY current frozen plan of the year has its unit-month approved, the calendar's month becomes approved. True if it moved the month. */
export function syncPeriodStatus(store: Pick<ThreadStore, "currentPlanIds" | "approvedCount" | "approvePeriod">, fy: unknown, month: number): boolean {
  const plans = store.currentPlanIds(fy);
  if (plans.length === 0) return false;
  if (store.approvedCount(fy, month, plans) < plans.length) return false;
  return store.approvePeriod(fy, month) > 0;
}
