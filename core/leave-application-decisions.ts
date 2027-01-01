/**
 * Board 46df174c — what HR decides on Leave > HR > Application History: one pending application, its dates, a request to cancel
 * approved leave, or up to 200 pending applications together. And (0c66303a) cancelling one pending or approved application for the
 * employee, which has no approval. HUMAN ACTIONS ONLY: no assistant or agent tool calls this file (packs/leave/tools.ts,
 * lib/ai/agent-capability-inventory.ts).
 *
 * NO RULE OF ITS OWN. Every decision is decideLeave, decideLeaveDates or decideLeaveCancellation (core/leave.ts): the same step,
 * balance, payroll and notice as in Approvals. This file only asks first, under the locks of that decision, whether this screen
 * may send it at all:
 *   - the employee works in one of the companies the screen is open for, and the caller is HR for that company;
 *   - it is not the caller's own leave, also for a Super Admin, and not leave the caller applied for on the employee's behalf;
 *   - the caller's login and roles are still what they were when the request came in, asked for every application again.
 * An application of another company, one that is hidden and one that does not exist get the same answer.
 * Cancelling for the employee asks here only that the application is one of the screen's companies and that login and roles are still
 * the same. The rest are its own rules (core/leave.ts adminCancelLeave): the caller is HR for the employee's company, and nobody below a
 * Super Admin cancels their own leave this way. Leave HR applied for may be cancelled.
 *
 * The step the caller saw always travels with the decision, so one that moved on is refused and never applied to the next level.
 *
 * A decision that meets a leave settings save is tried again, whole, for up to three seconds in one call (core/leave-busy-retry.ts).
 */
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { administersCompanySql } from './approvals';
import { adminCancelLeave, decideLeave, decideLeaveCancellation, decideLeaveDates, lockLeaveRequestDependenciesTx, MissingRejectReasonError } from './leave';
import { leaveBusyBudget, retryWhileLeaveIsBusy, type LeaveBusyBudget } from './leave-busy-retry';
import { myDecidingEmploymentIdTx } from './read';

/** The most applications decided together: a full page of the list. */
export const LEAVE_APPLICATION_SELECTION_MAX = 200;
/** The longest reason for a rejection, as the form allows it. */
export const LEAVE_APPLICATION_REASON_MAX = 1000;

export type LeaveApplicationRefusal =
  /** Not what the screen sends. */ | 'invalid'
  /** None, or more than 200. */ | 'selection'
  /** Unknown, hidden, or of a company the screen is not open for. */ | 'notFound'
  | 'notHr' | 'own' | 'filed'
  /** The login was closed, or a role it was signed in with was taken away. */ | 'accessChanged';
export class LeaveApplicationDecisionError extends Error {
  constructor(readonly code: LeaveApplicationRefusal) {
    super(`leave.application_decision:${code}`);
    this.name = 'LeaveApplicationDecisionError';
  }
}

type Decision = 'approved' | 'rejected';
/** An application and the open step the screen showed for it; null for one without steps. */
export type LeaveApplicationChoice = { id: string; expectedStepIndex: number | null };
/** What became of one application: decided, approved for this level and waiting for the next approver, or refused and why. */
export type LeaveApplicationOutcome = { id: string } & (
  | { status: Decision }
  | { status: 'pending'; next: string }
  | { status: 'failed'; error: unknown });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isStep = (value: unknown): value is number | null => value === null || (Number.isInteger(value) && (value as number) >= 0 && (value as number) < 1000);
const isDecision = (value: unknown): value is Decision => value === 'approved' || value === 'rejected';
function reasonOf(decision: unknown, reason: unknown): string | undefined {
  if (decision !== 'rejected') return undefined;
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (!text) throw new MissingRejectReasonError();
  if (text.length > LEAVE_APPLICATION_REASON_MAX) throw new LeaveApplicationDecisionError('invalid');
  return text;
}
function choiceOf(value: unknown): LeaveApplicationChoice {
  const { id, expectedStepIndex } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !UUID.test(id) || !isStep(expectedStepIndex)) throw new LeaveApplicationDecisionError('invalid');
  return { id: id.toLowerCase(), expectedStepIndex };
}

/** The transaction of one decision: the locks of the application, then who is asking, then the decision itself. When it is tried
 *  again, all of it is: every attempt reads and asks everything for itself. */
function decideTx<T>(ctx: SessionContext, scopeIds: readonly string[], busy: LeaveBusyBudget, leaveRequestId: (tx: Tx) => Promise<string | null>, decide: (tx: Tx, deciderEmploymentId: string | undefined) => Promise<T>,
  admit: typeof assertListedTx = assertMayDecideTx): Promise<T> {
  return retryWhileLeaveIsBusy(() => withTenant(ctx, async (tx) => {
    const id = await leaveRequestId(tx);
    if (id !== null) await lockLeaveRequestDependenciesTx(tx, ctx, id).catch((error: unknown) => { if (!isNotVisible(error)) throw error; });
    await admit(tx, ctx, scopeIds, id === null ? sql`null::uuid` : sql`${id}::uuid`);
    return decide(tx, (await myDecidingEmploymentIdTx(tx, ctx)) ?? undefined);
  }), busy);
}
const isNotVisible = (error: unknown) => error instanceof Error && error.message === 'leave request not found (or not visible)';

type Asked = { administers: boolean; own: boolean; filed: boolean };
/** One statement, asked under the locks: what it answers stays true until the decision is written. Refuses a login or role that ended,
 *  and an application this screen does not list. */
async function assertListedTx(tx: Tx, ctx: SessionContext, scopeIds: readonly string[], leaveRequestId: SQL): Promise<Asked> {
  const administers = administersCompanySql(ctx, sql`e.company_id`);
  const [asked] = await tx.execute<Asked & { current: boolean; companyId: string | null }>(sql`
    select coalesce(app.principal_snapshot_current(),false) as current,r.*
    from (select 1) one left join lateral (
      select e.company_id as "companyId",${typeof administers === 'boolean' ? sql.raw(String(administers)) : administers} as administers,
        coalesce(e.person_id=${ctx.personId ?? null}::uuid,false) as own,coalesce(lr.submitted_by_user_id=${ctx.userId ?? null}::uuid,false) as filed
      from leave_request lr join employment e on e.id=lr.employment_id where lr.id=${leaveRequestId}) r on true`);
  if (!asked?.current) throw new LeaveApplicationDecisionError('accessChanged');
  if (!asked.companyId || !scopeIds.includes(asked.companyId)) throw new LeaveApplicationDecisionError('notFound');
  return asked;
}
/** …and whoever may not decide it here. */
async function assertMayDecideTx(tx: Tx, ctx: SessionContext, scopeIds: readonly string[], leaveRequestId: SQL): Promise<Asked> {
  const asked = await assertListedTx(tx, ctx, scopeIds, leaveRequestId);
  if (asked.own) throw new LeaveApplicationDecisionError('own');
  if (asked.filed) throw new LeaveApplicationDecisionError('filed');
  if (!asked.administers) throw new LeaveApplicationDecisionError('notHr');
  return asked;
}

/** One application, whole. */
export async function decideLeaveApplication(supplied: SessionContext, scopeIds: readonly string[], p: WholeDecision) {
  return decideWhole(supplied, scopeIds, p, leaveBusyBudget());
}
type WholeDecision = LeaveApplicationChoice & { decision: Decision; rejectReason?: string };
async function decideWhole(supplied: SessionContext, scopeIds: readonly string[], p: WholeDecision, busy: LeaveBusyBudget) {
  const ctx = structuredClone(supplied), { id, expectedStepIndex } = choiceOf(p), { decision } = p;
  if (!isDecision(decision)) throw new LeaveApplicationDecisionError('invalid');
  const rejectReason = reasonOf(decision, p.rejectReason);
  return decideTx(ctx, [...scopeIds], busy, async () => id, (tx, deciderEmploymentId) =>
    decideLeave(ctx, { leaveRequestId: id, decision, rejectReason, deciderEmploymentId, expectedStepIndex }, tx));
}

/** The dates of one application that is decided date by date. */
export async function decideLeaveApplicationDates(supplied: SessionContext, scopeIds: readonly string[],
  p: LeaveApplicationChoice & { decisions: { leaveDate: string; decision: Decision; rejectReason?: string }[] }) {
  const ctx = structuredClone(supplied), { id, expectedStepIndex } = choiceOf(p);
  if (!Array.isArray(p.decisions) || !p.decisions.length || p.decisions.some((day) => !isDecision(day?.decision))) throw new LeaveApplicationDecisionError('invalid');
  const decisions = p.decisions.map(({ leaveDate, decision, rejectReason }) => ({ leaveDate, decision, rejectReason: reasonOf(decision, rejectReason) }));
  return decideTx(ctx, [...scopeIds], leaveBusyBudget(), async () => id, (tx, deciderEmploymentId) =>
    decideLeaveDates(ctx, { leaveRequestId: id, decisions, deciderEmploymentId, expectedStepIndex }, tx));
}

/** A request to cancel approved leave. `id` is the cancellation's. */
export async function decideLeaveApplicationCancellation(supplied: SessionContext, scopeIds: readonly string[], p: LeaveApplicationChoice & { decision: Decision }) {
  const ctx = structuredClone(supplied), { id, expectedStepIndex } = choiceOf(p), { decision } = p;
  if (!isDecision(decision)) throw new LeaveApplicationDecisionError('invalid');
  return decideTx(ctx, [...scopeIds], leaveBusyBudget(), async (tx) => {
    const [cancellation] = await tx.execute<{ leaveRequestId: string }>(sql`select c.leave_request_id as "leaveRequestId" from leave_cancellation_request c where c.id=${id}::uuid`);
    return cancellation?.leaveRequestId ?? null;
  }, (tx, deciderEmploymentId) => decideLeaveCancellation(ctx, { cancellationRequestId: id, decision, deciderEmploymentId, expectedStepIndex }, tx));
}

/** 0c66303a — Cancel Leave: one pending or approved application, whole, for the employee and at once. Every rule is adminCancelLeave's. */
export async function cancelLeaveApplication(supplied: SessionContext, scopeIds: readonly string[], p: { id: string; reason?: string }) {
  const ctx = structuredClone(supplied), { id } = choiceOf({ id: p.id, expectedStepIndex: null }), reason = p.reason?.trim();
  if (reason && reason.length > LEAVE_APPLICATION_REASON_MAX) throw new LeaveApplicationDecisionError('invalid');
  return decideTx(ctx, [...scopeIds], leaveBusyBudget(), async () => id, (tx, cancelledByEmploymentId) =>
    adminCancelLeave(ctx, { leaveRequestId: id, reason: reason || undefined, cancelledByEmploymentId }, tx), assertListedTx);
}

/**
 * The ticked applications, one after another, each in a transaction of its own: what is refused stops nothing, and what was
 * decided stays decided. The list is checked before anything is decided: 1 to 200 applications, none twice, and a reason when they
 * are rejected. One answer for each, in the order they came.
 */
export async function decideLeaveApplicationSelection(supplied: SessionContext, scopeIds: readonly string[],
  p: { items: readonly LeaveApplicationChoice[]; decision: Decision; rejectReason?: string }): Promise<LeaveApplicationOutcome[]> {
  const ctx = structuredClone(supplied), scope = [...scopeIds], { decision } = p;
  if (!Array.isArray(p.items) || !isDecision(decision)) throw new LeaveApplicationDecisionError('invalid');
  if (p.items.length < 1 || p.items.length > LEAVE_APPLICATION_SELECTION_MAX) throw new LeaveApplicationDecisionError('selection');
  const items = p.items.map(choiceOf), rejectReason = reasonOf(decision, p.rejectReason);
  if (new Set(items.map((item) => item.id)).size !== items.length) throw new LeaveApplicationDecisionError('invalid');
  const outcomes: LeaveApplicationOutcome[] = [], busy = leaveBusyBudget();
  let ended: LeaveApplicationDecisionError | null = null;
  for (const item of items) {
    // Access that ended while the list was being decided ends the rest of it.
    if (ended) { outcomes.push({ id: item.id, status: 'failed', error: ended }); continue; }
    try {
      const decided = await decideWhole(ctx, scope, { ...item, decision, rejectReason }, busy);
      outcomes.push(decided.status === 'pending' ? { id: item.id, status: 'pending', next: decided.advancedTo } : { id: item.id, status: decided.status });
    } catch (error) {
      if (error instanceof LeaveApplicationDecisionError && error.code === 'accessChanged') ended = error;
      outcomes.push({ id: item.id, status: 'failed', error });
    }
  }
  return outcomes;
}
