// OneHR CSF port, C4b piece 2: the review module's state and readers. Source: OneHR @ rev-a, source_module_review 83-253 (owner_display, owner_names,
// current_plan, seat_of, ability_on, can_act, reads_before_approval, month_hidden, hidden_words, can_draft, month_state, ensure_in_review, _need_state, ensure_report_open,
// report_has_content, report_open_error, reader_state, _need_report_open, _names_of), source_module 1114-1152 (signoff_row, released_to_exco, released_months,
// reader_may_see_month) and source_module_final 920 / 118 (report_is_approved, report_state).
// Rules kept from S: a month's state is worked out by reading only (a GET writes nothing); the POST routes call ensureInReview first; a month's figures and its report are
// two approvals: an approved month whose report is not approved reads as "in_review" to a reader of the report; a unit's month is read before the BU CEO's
// approval only by that unit's seat and the everything-scope; Group committee reads an approved month only once it is released (report approved and, where the BG CEO signs a
// unit by unit, signed). Platform seams: proper_name, the display names, the leader ability, is_admin and the admin items.
import { type CheckinSyncStore, type SyncDeps, coordLocks, syncPlanMonth } from "./csf-checkin-sync";
import { Refuse } from "./csf-checkin-pure";
import { type Row, getPeriod, pmStatus } from "./csf-checkin-view";
import type { CsfScope } from "./csf-access";
import { allIn, signoffKind, type ReviewStore } from "./csf-review-notify";
import { truthy } from "./csf-py";
import { pyStrip } from "./csf-pytext";

export interface ReviewStateStore extends ReviewStore {
  /** SELECT p.* FROM csf_plans p WHERE p.id=? AND <_CUR_PLAN> */
  currentPlanRow(planId: unknown): Row | null;
  /** SELECT id, full_name FROM users WHERE id IN (...) */
  userNames(ids: readonly number[]): Row[];
  /** SELECT * FROM csf_digests WHERE plan_id=? AND month=? */
  digestRow(planId: unknown, month: number): Row | null;
  /** SELECT * FROM csf_signoffs WHERE plan_id=? AND month=? */
  signoffRow(planId: unknown, month: number): Row | null;
  /** SELECT pm.status, <REPORT_APPROVED_SQL> AS rep FROM csf_plan_months pm WHERE pm.plan_id=? AND pm.month=? */
  releasePm(planId: unknown, month: number): Row | null;
  /** SELECT pm.month FROM csf_plan_months pm WHERE pm.plan_id=? AND pm.status='approved' AND <REPORT_APPROVED_SQL> [AND NOT EXISTS (a csf_signoffs row not 'signed')] */
  releasedMonthRows(planId: unknown, units: boolean): number[];
  /** db.commit() */
  commit(): void;
}

export interface StatePlatform {
  /** A.proper_name */
  properName(s: string): string;
  displayCompany(bg: unknown, company: unknown): string | null;
  displayBg(bg: unknown): string | null;
  /** A.leader_learn_can(u, key, db) */
  leaderLearnCan(user: Row, key: string): boolean;
  isAdmin(user: Row): boolean;
  adminCanItem(user: Row, item: string): boolean;
}

export const STATE_LABEL: Readonly<Record<string, string>> = { in: "In", sent_back: "Sent back", not_in: "Not in" };

/** owner_display: the owner's official name through proper_name; `fallback` when there is none. */
export function ownerDisplay(p: Pick<StatePlatform, "properName">, fullName: unknown, fallback = ""): string {
  const name = pyStrip(truthy(fullName) ? (fullName as string) : "");
  return p.properName(name) || fallback;
}

/** owner_names: {user id: name}, one batched query, read live each time. A missing id is not in the dict. */
export function ownerNames(store: ReviewStateStore, p: StatePlatform, ids: Iterable<unknown>, fallback = ""): Record<string, string> {
  const want = [...new Set([...ids].filter((i) => truthy(i)) as number[])].sort((a, b) => a - b);
  if (want.length === 0) return {};
  const out: Record<string, string> = {};
  for (const r of store.userNames(want)) out[String(r.id)] = ownerDisplay(p, r.full_name, fallback);
  return out;
}

export function currentPlan(store: ReviewStateStore, pid: unknown): Row | null {
  return store.currentPlanRow(pid);
}

/** seat_of: whether the person holds this unit's BU CEO seat. */
export function seatOf(scope: CsfScope, plan: Row): boolean {
  return scope.holdsSeat(plan.business_group as string, plan.company as string);
}

export function abilityOn(p: StatePlatform, u: Row): boolean {
  return p.leaderLearnCan(u, "csf.approve");
}

/** can_act: the BU CEO of this unit, with csf.approve on. */
export function canAct(p: StatePlatform, u: Row | null, scope: CsfScope, plan: Row): boolean {
  return u !== null && !p.isAdmin(u) && seatOf(scope, plan) && abilityOn(p, u);
}

/** reads_before_approval: the unit's own seat and the everything-scope. */
export function readsBeforeApproval(scope: CsfScope, plan: Row): boolean {
  return scope.everything || seatOf(scope, plan) || scope.adminSees(plan.business_group as string, plan.company as string);
}

/** report_is_approved: the month's digest holds the approved copy or approved_at. */
export function reportIsApproved(dg: Row | null): boolean {
  return dg !== null && (truthy(dg.report_approved_json) || truthy(dg.approved_at));
}

/** released_to_exco: figures AND report approved and, for a unit its BG CEO signs unit by unit, signed (or no sign-off row). */
export function releasedToExco(store: ReviewStateStore, plan: Row, month: number): boolean {
  const pm = store.releasePm(plan.id, month);
  if (pm === null || pm.status !== "approved" || !truthy(pm.rep)) return false;
  if (signoffKind(store, plan.business_group, plan.company) !== "units") return true;
  const row = store.signoffRow(plan.id, month);
  return row === null || row.status === "signed";
}

/** released_months: the months of one unit that are released (always a set). */
export function releasedMonths(store: ReviewStateStore, plan: Row): Set<number> {
  return new Set(store.releasedMonthRows(plan.id, signoffKind(store, plan.business_group, plan.company) === "units"));
}

export function readerMaySeeMonth(store: ReviewStateStore, scope: CsfScope, plan: Row, month: number): boolean {
  return !scope.readsAsExco(plan.business_group as string, plan.company as string) || releasedToExco(store, plan, month);
}

/** month_hidden: True when this reader may not see this month yet. Asked without the store and the month, a Group committee reader of an approved month reads nothing. */
export function monthHidden(scope: CsfScope, plan: Row, state: string, store: ReviewStateStore | null = null, month: number | null = null): boolean {
  if ((state === "upcoming" || state === "open" || state === "in_review") && !readsBeforeApproval(scope, plan)) return true;
  if (state === "approved" && scope.readsAsExco(plan.business_group as string, plan.company as string)) {
    return store === null || month === null || !releasedToExco(store, plan, month);
  }
  return false;
}

/** hidden_words: what a reader who may not see the month yet is told. */
export function hiddenWords(mname: string, state: string): string {
  if (state === "upcoming") return `${mname} is not open yet. It shows here once the BU CEO has approved it.`;
  if (state === "approved") return `${mname} is with the BG CEO for sign-off. It shows here once it is signed off.`;
  return `${mname} is still in review with the BU CEO. It shows here once it is approved.`;
}

/** can_draft: the BU CEO who may act, or an admin who has csf.chase and sees this unit. */
export function canDraft(p: StatePlatform, u: Row | null, scope: CsfScope, plan: Row): boolean {
  if (canAct(p, u, scope, plan)) return true;
  return u !== null && p.isAdmin(u) && scope.seesUnit(plan.business_group as string, plan.company as string) && p.adminCanItem(u, "csf.chase");
}

/** month_state: [state, period]: 'none', 'upcoming', 'open', 'in_review' or 'approved'. A GET writes nothing. */
export function monthState(store: CheckinSyncStore, plan: Row, month: number, iso: string): [string, Row | null] {
  const period = getPeriod(store, plan.fy, month);
  if (period === null) return ["none", null];
  const st = pmStatus(store, plan.id, month);
  if (st === "approved" || period.status === "approved") return ["approved", period];
  if (st === "in_review") return ["in_review", period];
  if (period.status === "upcoming" && iso < (period.opens_on as string)) return ["upcoming", period];
  const locks = coordLocks(store, [plan.id]);
  const lock = locks.get(plan.id as number);
  if (lock !== undefined) return [lock.has(month) ? "in_review" : "open", period];   // a coordinator unit: only its Lock and submit hands the month over
  if (iso >= (period.digest_on as string) || allIn(store as ReviewStore, plan.id, month)[0]) return ["in_review", period];
  return ["open", period];
}

/** ensure_in_review: write the unit's in_review row if the month has earned it, then commit. Called by every POST before it acts. */
export function ensureInReview<St extends ReviewStateStore>(store: St, deps: SyncDeps<St>, plan: Row, month: number, iso: string): string {
  syncPlanMonth(store, deps, plan.id as number, month, iso);
  store.commit();
  return monthState(store, plan, month, iso)[0];
}

/** _need_state: raises Refuse unless the state is allowed. */
export function needState(state: string, what: string, allowed: readonly string[] = ["in_review"]): void {
  if (allowed.includes(state)) return;
  if (state === "approved") throw new Refuse(`This month is approved, so ${what} is read-only.`);
  if (state === "none") throw new Refuse("That month is not in the calendar.");
  if (state === "upcoming") throw new Refuse("This month is not open yet.");
  throw new Refuse("The month is not in review yet: it starts when every KPI is in, or on the digest date.");
}

/** ensure_report_open: 'report_open' | 'report_approved' once the figures are approved; otherwise the month's own state. */
export function ensureReportOpen<St extends ReviewStateStore>(store: St, deps: SyncDeps<St>, plan: Row, month: number, iso: string): string {
  const state = ensureInReview(store, deps, plan, month, iso);
  if (state !== "approved") return state;
  return reportIsApproved(store.digestRow(plan.id, month)) ? "report_approved" : "report_open";
}

/** report_has_content: the month's report holds anything (a second Draft would write over it). */
export function reportHasContent(dg: Row | null): boolean {
  return dg !== null && (truthy(dg.report_json) || truthy(dg.report_edited_json) || truthy(dg.ai_draft) || truthy(dg.edited_text) || truthy(dg.box_edits_json));
}

/** report_open_error: why the report's `what` cannot be written in this state, or null when it can. */
export function reportOpenError(state: string, what: string): string | null {
  if (state === "report_open") return null;
  if (state === "report_approved") return `The report is approved, so ${what} is read-only.`;
  if (state === "none") return "That month is not in the calendar.";
  if (state === "upcoming") return "This month is not open yet.";
  return "The month's figures are not approved yet. Approve the figures first, then write the report.";
}

/** reader_state (final.report_state): an approved month whose report is not approved yet reads as 'in_review'. A reader over many months passes `approved`. */
export function readerState(store: ReviewStateStore, plan: Row, month: number, state: string, approved: ReadonlyMap<number, readonly number[]> | null = null): string {
  if (state === "approved") {
    const ok = approved !== null ? (approved.get(plan.id as number) ?? []).includes(month) : reportIsApproved(store.digestRow(plan.id, month));
    if (!ok) return "in_review";
  }
  return state;
}

/** _need_report_open: raises Refuse when the report cannot be written. */
export function needReportOpen(state: string, what: string): void {
  const why = reportOpenError(state, what);
  if (why) throw new Refuse(why);
}

export function namesOf(rows: readonly Row[]): string {
  return rows.map((r) => `KPI ${r.number} ${r.name}`).join(", ");
}
