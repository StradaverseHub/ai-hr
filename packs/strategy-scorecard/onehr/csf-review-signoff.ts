// OneHR CSF port, C4b piece 9a: the BG CEO's sign-off logic (who may sign, signing a unit's month off, sending KPIs back to the BU CEO, the sign-off's state and rail, the BG CEO's waiting
// list, the EXCO month readers, the review page's sign-off block) and the worker's throttled pass. Source: OneHR @ rev-a, source_module_review: can_signoff 2190,
// _signoff_gate 2199, sign_off 2220, bg_return_rows 2235, bg_send_back 2242, signoff_state 2311, review_steps 2321, signoff_waiting 2358, exco_months 2382, latest_readable_month 2388,
// signoff_ui 2399, _TICK / worker_tick 2481 (TICK_EVERY_S 300, S line 73).
// Rules kept from S (privacy: who signs, who is copied): only an ACTIVE, NON-ADMIN BG CEO of the plan's own group (users.bgceo_bg, stripped on both sides) with the leader ability csf.signoff on
// signs off or sends back; never the BU CEO, an admin or Group committee. The BG CEO's sign-off copies Group committee ONLY (queue_copies exco_only=True): the person who signed is never copied. A
// sent-back month goes to the BU CEO only, with the KPI numbers and names, never the note; the sign-off is claimed first so a double press loses. A KPI the BU CEO approved as "not in" has
// nothing to send back. All writes are one transaction (the caller commits). Seams (the platform, the other C4b pieces or C4d own them, so the test scripts them): the leader ability, is_admin,
// signoff_kind, month_dates, month_state, released_to_exco / released_months, the screened note (CK._long_text), the decision-24 refresh, queue_copies, notify_bg_sent_back, the scope's
// reads_as_exco, source_module_final.report_approved_months, and for the worker: csf_on, the app context, ensure_ready, wave, the sweep, auto_draft, the monotonic clock, the logger.
// Wiring (9d): ApproveDeps.logActivity is filled from csf-review-copy's logActivity (`(planId, fy, month, action, role, userId) => void logActivity(store, planId, fy, month, action, role, userId)`);
// see approveLogActivity below.
import { Refuse } from "./csf-checkin-pure";
import type { Row } from "./csf-checkin-view";
import { PyError, pyStr, truthy, type Dict, type PyDate } from "./csf-py";
import { pyIntOfText, pyStrip } from "./csf-pytext";
import { type CopyDeps, type CopyPlatform, type CopyStore, logActivity, notifyBgSentBack, queueCopies, roundNo } from "./csf-review-copy";
import { type MonthDates, type ReviewPlatform, monthName, unitName } from "./csf-review-notify";
import { dayText } from "./csf-review-other";
import { reportIsApproved } from "./csf-review-state";

export const TICK_EVERY_S = 300;

export interface SignoffStore extends Pick<CopyStore, "tablesPresent" | "signoffRow" | "digestRow" | "insertActivity"> {
  /** SELECT status FROM csf_plan_months WHERE plan_id=? AND month=? (null: no row, which CK.pm_status reads as "open") */
  planMonthStatus(planId: unknown, month: number): string | null;
  /** SELECT r.id, r.kpi_id, r.note, r.at, r.resolved_at, k.number, k.name FROM csf_bg_returns r JOIN csf_kpis_live k ON k.id=r.kpi_id WHERE r.plan_id=? AND r.month=? [AND r.resolved_at IS NULL] ORDER BY r.id */
  bgReturnRows(planId: unknown, month: number, openOnly: boolean): Row[];
  /** _kpi_of_plan: SELECT k.*, f.number AS csf_no FROM csf_kpis_live k JOIN csf_factors_live f ON f.id=k.factor_id WHERE k.id=? AND k.plan_id=? AND k.parent_kpi_id IS NULL */
  kpiOfPlan(planId: unknown, kpiId: unknown): Row | null;
  /** SELECT * FROM csf_months WHERE kpi_id=? AND month=? */
  kpiMonthRow(kpiId: unknown, month: number): Row | null;
  /** UPDATE csf_signoffs SET status='signed', signed_by=?, signed_at=datetime('now'), updated_at=datetime('now') WHERE plan_id=? AND month=? AND status='waiting': rows changed. MUST KEEP `AND status='waiting'`: the only guard against a double press or two tabs (EQUIVALENT in the sequential oracle) */
  claimSigned(userId: unknown, planId: unknown, month: number): number;
  /** UPDATE csf_signoffs SET status='sent_back', updated_at=datetime('now') WHERE plan_id=? AND month=? AND status='waiting': rows changed. MUST KEEP `AND status='waiting'`: the only guard against a double press or two tabs (EQUIVALENT in the sequential oracle) */
  claimSentBack(planId: unknown, month: number): number;
  /** INSERT INTO csf_bg_returns(plan_id, month, kpi_id, note, by_user) VALUES (?,?,?,?,?) */
  insertBgReturn(planId: unknown, month: number, kpiId: unknown, note: string, byUser: unknown): void;
  /** UPDATE csf_months SET status='submitted', approved_by=NULL, approved_at=NULL WHERE id=? AND status='approved' */
  reopenKpiMonth(rowId: unknown): void;
  /** SELECT missing_kpis FROM csf_plan_months WHERE plan_id=? AND month=? */
  missingKpisOf(planId: unknown, month: number): Row | null;
  /** UPDATE csf_plan_months SET status='in_review', approved_by=NULL, approved_at=NULL, missing_kpis=NULL WHERE plan_id=? AND month=? AND status='approved' */
  reopenPlanMonth(planId: unknown, month: number): void;
  /** UPDATE csf_periods SET status='in_review' WHERE fy=? AND month=? AND status='approved' */
  reopenPeriod(fy: unknown, month: number): void;
  /** UPDATE csf_digests SET approved_text=NULL, approved_by=NULL, approved_at=NULL, report_approved_json=NULL, report_approved_at=NULL, report_approved_by=NULL WHERE plan_id=? AND month=? */
  clearDigestApproval(planId: unknown, month: number): void;
  /** SELECT approved_at FROM csf_plan_months WHERE plan_id=? AND month=? */
  planMonthApprovedAt(planId: unknown, month: number): Row | null;
  /** SELECT p.*, s.month AS so_month, s.ready_at FROM csf_signoffs s JOIN csf_plans p ON p.id=s.plan_id JOIN csf_plan_months pm ON pm.plan_id=s.plan_id AND pm.month=s.month
   * JOIN csf_digests d ON d.plan_id=s.plan_id AND d.month=s.month AND (d.report_approved_json IS NOT NULL OR d.approved_at IS NOT NULL) WHERE s.status='waiting' AND pm.status='approved'
   * AND p.business_group=? AND <_CUR_PLAN> [AND p.fy=?] ORDER BY s.ready_at, p.company, s.month */
  waitingRows(bg: string, fy: unknown | null): Row[];
  /** SELECT m.kpi_id, k.number, k.name FROM csf_months m JOIN csf_kpis_live k ON k.id=m.kpi_id WHERE k.plan_id=? AND m.month=? AND m.status='approved' AND k.parent_kpi_id IS NULL ORDER BY k.sort, k.id */
  approvedKpis(planId: unknown, month: number): Row[];
  /** source_module_final.report_approved_months(db, [plan_id])[plan_id]: the months whose figures AND report are approved, ascending */
  reportApprovedMonths(planId: unknown): number[];
}

export interface SignoffPlatform extends Pick<ReviewPlatform, "displayCompany" | "displayBg"> {
  /** A.is_admin(u) */
  isAdmin(user: Row): boolean;
  /** A.leader_learn_can(u, key, db) */
  leaderLearnCan(user: Row, key: string): boolean;
  /** A.leader_learn_off(u, key, db): the words of why the ability is off for them, or null */
  leaderLearnOff(user: Row, key: string): string | null;
  /** A._today_myt() */
  todayMyt(): PyDate;
}

/** The queue_copies result: how many were queued and how many skipped. */
export interface CopiesOut { queued: number; skipped: number }
export interface CsfScope { readsAsExco(bg: unknown, company: unknown): boolean }

export interface SignoffDeps {
  /** C.signoff_kind(db, bg, company) */
  signoffKind(bg: unknown, company: unknown): "none" | "single" | "units";
  /** C.month_dates(db, bg, company, fy, month) */
  monthDates(bg: unknown, company: unknown, fy: unknown, month: number): MonthDates | null;
  /** month_state(db, plan, month, iso)[0] */
  monthState(plan: Row, month: number, iso: string): string;
  /** C.released_to_exco(db, plan, month) */
  releasedToExco(plan: Row, month: number): boolean;
  /** C.released_months(db, plan) */
  releasedMonths(plan: Row): Set<number>;
  /** CK._long_text(form, name, label): the screened note (null when empty); a Refuse for a note over the ceiling or with a tag */
  longText(form: Dict, name: string, label: string): string | null;
  /** CK.refresh_after_exclusion(db, plan_id, numbers, month) */
  refreshAfterExclusion(planId: unknown, numbers: string[], month: number): void;
  /** queue_copies(db, u, plan, month, iso, exco_only=): the copy mail queued */
  queueCopies(u: Row, plan: Row, month: number, iso: string, excoOnly: boolean): CopiesOut;
  /** notify_bg_sent_back(db, u, plan, month, kpis, round_no): ported in 8a (it never raises) */
  notifyBgSentBack(u: Row, plan: Row, month: number, kpis: Row[], roundNo: number): void;
  /** _round_no(db, plan_id, month, "bg_sent_back"): ported in 8a */
  roundNo(planId: unknown, month: number, kind: string): number;
}

/** The ApproveDeps.logActivity slot (piece 6) is the same writer as this file's: wire it from here so the register never builds a second one. */
export function approveLogActivity(store: Pick<CopyStore, "insertActivity">): (planId: unknown, fy: unknown, month: number, action: string, role: string, userId: unknown) => void {
  return (planId, fy, month, action, role, userId) => void logActivity(store, planId, fy, month, action, role, userId);
}

/** Wiring (9d): the sign-off's three mail seams are 8a's own functions over one store. `queueCopies` forwards the 5th argument `excoOnly`: a seam written by hand that drops it would copy the
 * BG CEO who just signed (queue_copies defaults to everyone), and TypeScript accepts a function with fewer parameters, so 9d wires only through this. */
export function signoffMailSeams(store: CopyStore, deps: CopyDeps, platform: CopyPlatform): Pick<SignoffDeps, "queueCopies" | "notifyBgSentBack" | "roundNo"> {
  return {
    queueCopies: (u, plan, month, iso, excoOnly) => queueCopies(store, deps, platform, u, plan, month, iso, excoOnly),
    notifyBgSentBack: (u, plan, month, kpis, round) => void notifyBgSentBack(store, platform, u, plan, month, kpis, round),
    roundNo: (planId, month, kind) => roundNo(store, planId, month, kind),
  };
}

const str = (v: unknown): string => pyStrip(truthy(v) ? pyStr(v) : "");
const MONTH_WORDS = (month: number): string => monthName(month);

/** can_signoff: an active, non-admin BG CEO of the plan's group with csf.signoff on. Short-circuits in S's order (is_admin, then left_at, then the group, then the ability). */
export function canSignoff(platform: SignoffPlatform, u: Row | null, plan: Row): boolean {
  if (u === null || platform.isAdmin(u) || truthy(u.left_at)) return false;
  const bg = str(u.bgceo_bg);
  return truthy(bg) && bg === str(plan.business_group) && platform.leaderLearnCan(u, "csf.signoff");
}

/** _signoff_gate: the one gate of sign_off and bg_send_back. Returns the csf_signoffs row or raises Refuse in plain words. */
export function signoffGate(store: SignoffStore, platform: SignoffPlatform, deps: SignoffDeps, u: Row | null, plan: Row, month: number): Row {
  if (!canSignoff(platform, u, plan)) {
    if (u !== null && !platform.isAdmin(u) && str(u.bgceo_bg) === str(plan.business_group) && truthy(str(u.bgceo_bg))) {
      throw new Refuse(platform.leaderLearnOff(u, "csf.signoff") || "Only the BG CEO of this group signs off a unit's month.");
    }
    throw new Refuse("Only the BG CEO of this group signs off a unit's month.");
  }
  if (deps.signoffKind(plan.business_group, plan.company) !== "units") {
    throw new Refuse(`${unitName(platform, plan)} is not signed off one unit at a time: the review there is the sign-off.`);
  }
  const mname = MONTH_WORDS(month);
  const row = store.signoffRow(plan.id, month);
  if ((store.planMonthStatus(plan.id, month) ?? "open") !== "approved" || row === null || !reportIsApproved(store.digestRow(plan.id, month))) {
    throw new Refuse(`${mname} is not with you: its BU CEO has not approved the figures and the report, or it was sent back to them.`);
  }
  if (row.status === "signed") throw new Refuse(`${mname} is already signed off.`);
  if (row.status !== "waiting") throw new Refuse(`${mname} is with the BU CEO again, so there is nothing to sign off yet.`);
  return row;
}

/** sign_off: the BG CEO signs a unit's month off; the copies go to Group committee ONLY. Returns the audit sentence; `report`, when given, gets "copies". */
export function signOff(store: SignoffStore, platform: SignoffPlatform, deps: SignoffDeps, u: Row | null, plan: Row, month: number, iso: string, report: Dict | null = null): string {
  signoffGate(store, platform, deps, u, plan, month);
  if (!store.claimSigned(u!.id, plan.id, month)) throw new Refuse(`${MONTH_WORDS(month)} was signed off a moment ago.`);
  logActivity(store, plan.id, plan.fy, month, "signed_off", "bg_ceo", u!.id);
  const copies = deps.queueCopies(u!, plan, month, iso, true);
  if (report !== null) report.copies = copies;
  return `signed off the month; copy email queued for ${copies.queued} to Group committee (${copies.skipped} skipped: left or no address)`;
}

/** bg_return_rows: the KPIs the BG CEO sent back of this unit-month, oldest first (open ones only by default). */
export function bgReturnRows(store: SignoffStore, planId: unknown, month: number, openOnly = true): Row[] {
  return store.bgReturnRows(planId, month, openOnly);
}

/** int(k) as Python reads a KPI id: a bool is 0 / 1, a float is cut at the point, a text is its digits (Unicode digits too); anything else is a TypeError, a bad text a ValueError. */
function pyInt(k: unknown): number {
  if (typeof k === "boolean") return k ? 1 : 0;
  if (typeof k === "number") {
    if (!Number.isFinite(k)) throw new PyError(Number.isNaN(k) ? "ValueError" : "OverflowError", "cannot convert float to integer");
    return Math.trunc(k) || 0;
  }
  if (typeof k === "string") return pyIntOfText(k);
  throw new PyError("TypeError", "int() argument must be a string or a real number");
}

/** bg_send_back: the BG CEO sends KPIs of an approved unit-month back to the BU CEO with ONE required note. Returns the audit sentence. */
export function bgSendBack(store: SignoffStore, platform: SignoffPlatform, deps: SignoffDeps, u: Row | null, plan: Row, month: number, kpiIds: unknown, note: unknown, iso: string): string {
  void iso;   // S takes it too and never reads it
  signoffGate(store, platform, deps, u, plan, month);
  const text = deps.longText({ note }, "note", "The note to the BU CEO");
  if (!truthy(text)) throw new Refuse("Say what the BU CEO should look at again: the note is needed.");
  const ids: number[] = [];
  for (const k0 of truthy(kpiIds) ? (kpiIds as unknown[]) : []) {
    let k: number;
    try {
      k = pyInt(k0);
    } catch (e) {
      if (e instanceof PyError && (e.pyClass === "TypeError" || e.pyClass === "ValueError")) throw new Refuse("Pick the KPIs from the list.");
      throw e;
    }
    if (!ids.includes(k)) ids.push(k);
  }
  if (ids.length === 0) throw new Refuse("Pick the KPI or KPIs to send back.");
  const kpis: Array<[Row, Row]> = [];
  for (const k of ids) {
    const kpi = store.kpiOfPlan(plan.id, k);
    if (kpi === null) throw new Refuse("Pick KPIs of this unit's plan.");
    const row = store.kpiMonthRow(kpi.id, month);
    if (row === null || row.status !== "approved") throw new Refuse(`KPI ${pyStr(kpi.number)} was approved as not in, so there is nothing to send back.`);
    kpis.push([kpi, row]);
  }
  // the sign-off first: the one claim a double press loses
  if (!store.claimSentBack(plan.id, month)) throw new Refuse(`${MONTH_WORDS(month)} changed a moment ago. Reload the page.`);
  for (const [kpi, row] of kpis) {
    store.insertBgReturn(plan.id, month, kpi.id, text as string, u!.id);
    store.reopenKpiMonth(row.id);
    logActivity(store, plan.id, plan.fy, month, "bg_sent_back", "bg_ceo", u!.id, "kpi", kpi.id);
  }
  const prev = store.missingKpisOf(plan.id, month);
  store.reopenPlanMonth(plan.id, month);
  store.reopenPeriod(plan.fy, month);
  store.clearDigestApproval(plan.id, month);
  if (prev !== null && truthy(prev.missing_kpis)) {   // the month no longer stands approved, so its not-in KPIs come back into their later months' year to date
    deps.refreshAfterExclusion(plan.id, pyStr(prev.missing_kpis).split(",").map((x) => pyStrip(x)).filter((x) => x !== ""), month);
  }
  deps.notifyBgSentBack(u!, plan, month, kpis.map(([k]) => k), deps.roundNo(plan.id, month, "bg_sent_back"));
  return `sent ${kpis.length} KPI${kpis.length === 1 ? "" : "s"} back to the BU CEO`;
}

/** signoff_state: {kind, status, ready_at, signed_at, returns} of a unit-month's sign-off (every KPI sent back, resolved or not, never the note). */
export function signoffState(store: SignoffStore, deps: SignoffDeps, plan: Row, month: number): Dict {
  const row = store.signoffRow(plan.id, month);
  return {
    kind: deps.signoffKind(plan.business_group, plan.company), status: row ? row.status : null, ready_at: row ? row.ready_at : null,
    signed_at: row && row.status === "signed" ? row.signed_at : null,
    returns: store.bgReturnRows(plan.id, month, false).map((r) => ({ number: r.number, name: r.name, at: r.at, resolved: truthy(r.resolved_at) })),
  };
}

/** review_steps: the ordered steps AFTER "Verify and send" for this unit's kind: [{name, sub, state, date}]. */
export function reviewSteps(store: SignoffStore, platform: SignoffPlatform, deps: SignoffDeps, plan: Row, month: number, iso: string): Dict[] {
  const kind = deps.signoffKind(plan.business_group, plan.company);
  const md: Dict = deps.monthDates(plan.business_group, plan.company, plan.fy, month) ?? {};
  const state = deps.monthState(plan, month, iso);
  const pmState = store.planMonthStatus(plan.id, month) ?? "open";
  // the review is done once the REPORT is approved too: with the figures approved and the report open it is still the BU CEO's step
  const rpending = pmState === "approved" && !reportIsApproved(store.digestRow(plan.id, month));
  const approved = pmState === "approved" && !rpending;
  const row = kind === "units" ? store.signoffRow(plan.id, month) : null;
  const released = deps.releasedToExco(plan, month);
  // a done step shows the day it happened (the approval's time, the sign-off's time: one read each), a step not done its planned date
  const pmr = approved ? store.planMonthApprovedAt(plan.id, month) : null;
  const approvedAt = pmr !== null && truthy(pmr.approved_at) ? pmr.approved_at : null;
  const signedAt = row !== null && row.status === "signed" && truthy(row.signed_at) ? row.signed_at : null;
  const step = (name: string, dateKey: string | null, done: boolean, here: boolean, sub: string | null = null, happened: unknown = null): Dict => {
    const d = dateKey ? (md[dateKey] ?? null) : null;
    const st = done ? "done" : (truthy(d) && iso > pyStr(d) ? "late" : (here ? "here" : "next"));
    const shown = done && truthy(happened) ? dayText(happened, platform) : (truthy(d) ? dayText(d, platform) : "");
    return { name, sub: sub !== null ? sub : shown, state: st, date: d };
  };
  if (kind === "units") {
    return [step("BU CEO review", "review_on", approved, state === "in_review" || rpending, null, approvedAt),
      step("BG CEO sign-off", "signoff_on", row !== null && row.status === "signed", row !== null && row.status === "waiting", null, signedAt),
      step("Copies out", null, released, false, "Group committee, on BG CEO sign-off")];
  }
  if (kind === "single") {
    return [step("BG CEO review and sign-off", "signoff_on", approved, state === "in_review" || rpending, null, approvedAt),
      step("Copies out", null, released, false, "Group committee, on BG CEO sign-off")];
  }
  return [step("BU CEO review", "review_on", approved, state === "in_review" || rpending, null, approvedAt),
    step("Copies out", null, released, false, "Group committee, on approval")];
}

/** signoff_waiting: the unit-months waiting for this BG CEO's sign-off (their dashboard card), oldest ready first. [] for anyone else. */
export function signoffWaiting(store: SignoffStore, platform: SignoffPlatform, deps: SignoffDeps, u: Row | null, fy: unknown = null): Dict[] {
  if (u === null || platform.isAdmin(u) || truthy(u.left_at)) return [];
  const bg = str(u.bgceo_bg);
  if (!bg || !store.tablesPresent()) return [];
  const out: Dict[] = [];
  for (const r of store.waitingRows(bg, truthy(fy) ? fy : null)) {
    const md = deps.monthDates(r.business_group, r.company, r.fy, r.so_month as number);
    out.push({ plan_id: r.id, fy: r.fy, month: r.so_month, mname: MONTH_WORDS(r.so_month as number), unit: unitName(platform, r), ready_at: r.ready_at,
      signoff_on: md ? md.signoff_on : null, url: `/csf/review/${pyStr(r.id)}/${pyStr(r.fy)}/${pyStr(r.so_month)}` });
  }
  return out;
}

/** exco_months: the months a Group committee reader of this unit may be shown, or null for every other reader. */
export function excoMonths(deps: SignoffDeps, scope: CsfScope, plan: Row): Set<number> | null {
  return scope.readsAsExco(plan.business_group, plan.company) ? deps.releasedMonths(plan) : null;
}

/** latest_readable_month: the latest month of the plan this reader may read (report approved; for Group committee a released one), or null. */
export function latestReadableMonth(store: SignoffStore, deps: SignoffDeps, scope: CsfScope, plan: Row): number | null {
  const rel = scope.readsAsExco(plan.business_group, plan.company) ? deps.releasedMonths(plan) : null;
  let ms = store.reportApprovedMonths(plan.id);
  if (rel !== null) ms = ms.filter((m) => rel.has(m));
  return ms.length > 0 ? Math.max(...ms) : null;
}

/** signoff_ui: what the review page shows about the BG CEO's sign-off: {kind, status, can_sign, signed_text, due, kpis}. (S's `scope` argument is never read, so it is not carried.) */
export function signoffUi(store: SignoffStore, platform: SignoffPlatform, deps: SignoffDeps, me: Row | null, plan: Row, month: number, state: string, iso: string): Dict {
  void iso;   // S takes it too and never reads it
  const kind = deps.signoffKind(plan.business_group, plan.company);
  const out: Dict = { kind, status: null, can_sign: false, signed_text: "", due: "", kpis: [] };
  if (kind !== "units") return out;
  const row = store.signoffRow(plan.id, month);
  out.status = row ? row.status : null;
  if (row !== null && row.status === "signed" && truthy(row.signed_at)) out.signed_text = dayText(row.signed_at, platform);
  if (row !== null && state === "approved" && row.status === "waiting" && canSignoff(platform, me, plan)) {
    out.can_sign = true;
    const md = deps.monthDates(plan.business_group, plan.company, plan.fy, month);
    out.due = md ? dayText(md.signoff_on, platform) : "";
    out.kpis = store.approvedKpis(plan.id, month).map((r) => ({ id: r.kpi_id, number: r.number, name: r.name }));
  }
  return out;
}

// ---- the worker's pass ------------------------------------------------------------------------------------------------------------------------

/** _TICK: the process's own throttle state (the clock reading of the last run). */
export interface TickState { at: number }
export const newTickState = (): TickState => ({ at: Number.NEGATIVE_INFINITY });
/** S's module-level `_TICK`: ONE per process. The worker loop passes this (or calls `workerTickProcess`), never `newTickState()` per pass: a fresh state each pass means the throttle never holds
 * and the sweep and up to AUTO_DRAFTS_PER_TICK AI drafts run on every loop. */
export const PROCESS_TICK: TickState = newTickState();

export interface TickDeps {
  /** C.csf_on() */
  csfOn(): boolean;
  /** time.monotonic() */
  monotonic(): number;
  /** with flask_app.app_context(): the body runs inside it */
  withAppContext<T>(body: () => T): T;
  /** A.get_db() then C.ensure_ready(db): the connection the pass works on. Wiring: `getDb`, `ensureReady`, `sweepPlanMonths`, `commit` and `autoDraft` must all use ONE connection; the sweep runs inside
   * one transaction that `commit()` closes, and `autoDraft` runs after it, as in S. */
  getDb(): void;
  ensureReady(): void;
  /** A._today_myt() */
  todayMyt(): PyDate;
  /** with wave(): the body runs as one email wave. Wiring: piece 1's `wave(platform, run)`, never a no-op: without it the in-review emails lose their wave spacing. */
  withWave<T>(body: () => T): T;
  /** CK.sweep_plan_months(db, iso): the units moved into review */
  sweepPlanMonths(iso: string): number;
  /** db.commit() */
  commit(): void;
  /** auto_draft(db, iso): the stories drafted */
  autoDraft(iso: string): number;
  /** flask_app.logger.exception(message): may itself fail, and then nothing is raised */
  logException(message: string): void;
}

/** worker_tick: at most once in TICK_EVERY_S in each process, while the switch is on: move the units whose digest date has come into review, then draft the stories. Never raises.
 * Returns {moved, drafted}, or null when it did not run. The clock is taken before the work, so a failed run still holds the throttle. */
export function workerTick(tick: TickState, deps: TickDeps, force = false): { moved: number; drafted: number } | null {
  if (!deps.csfOn()) return null;
  const now = deps.monotonic();
  if (!force && now - tick.at < TICK_EVERY_S) return null;
  tick.at = now;
  const out = { moved: 0, drafted: 0 };
  try {
    deps.withAppContext(() => {
      deps.getDb();
      deps.ensureReady();
      const iso = deps.todayMyt().isoformat();
      deps.withWave(() => { out.moved = deps.sweepPlanMonths(iso); });
      deps.commit();
      out.drafted = deps.autoDraft(iso);
    });
  } catch {
    try {
      deps.logException("csf worker tick");
    } catch {
      // the logger failing is not the pass's failure
    }
  }
  return out;
}

/** The worker loop's entry: `workerTick` on the process's own throttle (`PROCESS_TICK`, S's `_TICK`). */
export function workerTickProcess(deps: TickDeps, force = false): { moved: number; drafted: number } | null {
  return workerTick(PROCESS_TICK, deps, force);
}
