/**
 * A leave request (or a cancellation of approved leave) that waits for an approver who cannot otherwise see the
 * employee: a Selected Employee, the head of the department or business unit, or a superior in another group company.
 * Migration 10420; docs/adr/2026-12-22-leave-approver-turn-access.md. Since 10430 also a stand-in: they decide a request
 * they already read, and see and decide what waits for the person they stand in for: every cancellation, and the requests
 * at a head's level or at the level of a superior above the first (docs/adr/2026-12-22-leave-stand-in-final-decision.md).
 *
 * Two things live here and nowhere else:
 *  - the READS of what waits for that approver, with the approved fields only (name, Employee ID, company, dates, days,
 *    leave type, reason, whether a document is attached, which step this is). The database decides whose turn it is and
 *    what leaves it; an ordinary read of the same request still returns nothing.
 *  - the DECISION TURN: core/leave.ts runs its one decision path inside `inLeaveDecisionTurnTx`, which opens the database's
 *    one-time window only when the database says the request waits for this caller, in their own right or as somebody's
 *    stand-in, and they cannot see the employee. Every other approver's decision runs the same statements as before, plus
 *    that one question.
 *
 * A leaf of the leave pack: it imports nothing from core/leave.ts.
 */
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import type { LeaveLevelProgress } from '../lib/leave-open-steps';

export type OutsideLeaveTask = 'leave.application' | 'leave.cancellation';

/** What waits for the caller, for a task owner's candidate list: id, employment_id, person_id, employee, company_id,
 * created_at. */
export const outsideLeaveWaitingSql = (task: OutsideLeaveTask): SQL =>
  task === 'leave.application' ? sql`app.leave_waiting_outside('leave.application')` : sql`app.leave_waiting_outside('leave.cancellation')`;

export type OutsideLeaveRequest = {
  id: string; employmentId: string; personId: string; employee: string; employeeCode: string | null; companyId: string; company: string;
  createdAt: string; leaveType: string; typeCode: string; startDate: string; endDate: string; days: string;
  durationType: string | null; halfDayEdge: string | null; hours: string | null; fromTime: string | null; toTime: string | null;
  reason: string | null; employeeRemark: string | null; hasDocument: boolean;
  /** The pending step this approver decides; null for a plain Direct Superior level, which writes no step. */
  currentStepIndex: number | null; currentStepKind: string | null; stepCount: number;
  /** How far the level is, only when it asks everybody at once (10920). */
  openLevel?: LeaveLevelProgress;
  /** A request decided date by date: each requested date. Empty when it is decided whole. */
  dates: { leaveDate: string; days: string; status: 'pending' | 'approved' | 'rejected' | 'cancelled' }[];
  /** A resubmission: the short Application ID of the earlier application, and nothing else about it (10580); else null. */
  resubmittedFrom: string | null;
};
export type OutsideLeaveCancellation = {
  id: string; leaveRequestId: string; employmentId: string; personId: string; employee: string; employeeCode: string | null; companyId: string;
  company: string; createdAt: string; leaveType: string; typeCode: string; originalStart: string; originalEnd: string; cancelDates: string[];
  /** Every calendar day of the leave that is not being cancelled, as the ordinary list shows it. */
  remainingDates: string[];
  requestedDays: string; reason: string | null; currentStepIndex: number | null; currentStepKind: string | null; stepCount: number;
  openLevel?: LeaveLevelProgress;
};
/** More than this many requests waiting for one outside approver are decided from the newest down. */
export const OUTSIDE_LEAVE_LIMIT = 200;

type RequestRow = Omit<OutsideLeaveRequest, 'leaveType' | 'dates'> & { leaveType: string; leaveTypeI18n: Record<string, { name: string }> | null; dates: OutsideLeaveRequest['dates'] | null };
type CancellationRow = Omit<OutsideLeaveCancellation, 'leaveType' | 'cancelDates' | 'remainingDates'> & { leaveType: string; leaveTypeI18n: Record<string, { name: string }> | null; cancelDates: string[] | null };

/** One jsonb {requests, cancellations} of everything waiting for the caller (or of one request or cancellation only), for
 * a statement that also reads something else; `outsideLeaveFromJson` shapes it. */
export const outsideLeaveWaitingJsonSql = (only?: { task: OutsideLeaveTask; id: string }): SQL => sql`(select jsonb_build_object('requests',${
  only?.task === 'leave.cancellation' ? sql`'[]'::jsonb` : requestsJsonSql(only?.id ?? null, OUTSIDE_LEAVE_LIMIT)},'cancellations',${
  only?.task === 'leave.application' ? sql`'[]'::jsonb` : cancellationsJsonSql(only?.id ?? null, OUTSIDE_LEAVE_LIMIT)}))`;
/** The columns 10920 added to both waiting functions, as one more value of a level that asks two or more people at once, and nothing otherwise. */
const openLevelJsonSql = sql`case when w.level_total>1 then jsonb_build_object('openLevel',jsonb_build_object('approved',w.level_approved,'total',w.level_total)) else '{}'::jsonb end`;
const requestsJsonSql = (requestId: string | null, limit: number): SQL => sql`(select coalesce(jsonb_agg(jsonb_build_object(
  'id',w.id,'employmentId',w.employment_id,'personId',w.person_id,'employee',w.employee,'employeeCode',w.employee_code,'companyId',w.company_id,
  'company',w.company,'createdAt',w.created_at,'leaveType',w.leave_type,'leaveTypeI18n',w.leave_type_i18n,'typeCode',w.type_code,
  'startDate',w.start_date,'endDate',w.end_date,'days',w.days::text,'durationType',w.duration_type,'halfDayEdge',w.half_day_edge,
  'hours',w.hours::text,'fromTime',w.from_time,'toTime',w.to_time,'reason',w.reason,'employeeRemark',w.employee_remark,
  'hasDocument',w.has_document,'currentStepIndex',w.step_index,'currentStepKind',w.step_kind,'stepCount',w.step_count,'dates',w.dates,
  'resubmittedFrom',w.resubmitted_from)||${openLevelJsonSql}
  order by w.created_at desc,w.id),'[]'::jsonb) from app.leave_requests_waiting_outside(${requestId}::uuid,${limit}::integer) w)`;
const cancellationsJsonSql = (requestId: string | null, limit: number): SQL => sql`(select coalesce(jsonb_agg(jsonb_build_object(
  'id',w.id,'leaveRequestId',w.leave_request_id,'employmentId',w.employment_id,'personId',w.person_id,'employee',w.employee,
  'employeeCode',w.employee_code,'companyId',w.company_id,'company',w.company,'createdAt',w.created_at,'leaveType',w.leave_type,
  'leaveTypeI18n',w.leave_type_i18n,'typeCode',w.type_code,'originalStart',w.original_start,'originalEnd',w.original_end,
  'cancelDates',w.cancel_dates,'requestedDays',w.requested_days::text,'reason',w.reason,'currentStepIndex',w.step_index,
  'currentStepKind',w.step_kind,'stepCount',w.step_count)||${openLevelJsonSql}
  order by w.created_at desc,w.id),'[]'::jsonb) from app.leave_cancellations_waiting_outside(${requestId}::uuid,${limit}::integer) w)`;

/** core/read.ts pickName's rule, kept here so this leaf imports no reader. */
const typeName = (name: string, i18n: Record<string, { name: string }> | null, locale?: string) => (locale && locale !== 'en' && i18n?.[locale]?.name) || name;
const requestOf = ({ leaveTypeI18n, ...row }: RequestRow, locale?: string): OutsideLeaveRequest =>
  ({ ...row, leaveType: typeName(row.leaveType, leaveTypeI18n, locale), dates: row.dates ?? [] });
const cancellationOf = ({ leaveTypeI18n, ...row }: CancellationRow, locale?: string): OutsideLeaveCancellation =>
  ({ ...row, leaveType: typeName(row.leaveType, leaveTypeI18n, locale), cancelDates: row.cancelDates ?? [],
    remainingDates: calendarDays(row.originalStart, row.originalEnd).filter((day) => !row.cancelDates?.includes(day)) });
function calendarDays(from: string, to: string): string[] {
  const days: string[] = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += 86_400_000) days.push(new Date(at).toISOString().slice(0, 10));
  return days;
}
export type OutsideLeaveWaiting = { requests: OutsideLeaveRequest[]; cancellations: OutsideLeaveCancellation[] };
export function outsideLeaveFromJson(value: unknown, locale?: string): OutsideLeaveWaiting {
  const read = value as { requests: RequestRow[]; cancellations: CancellationRow[] };
  return { requests: read.requests.map((row) => requestOf(row, locale)), cancellations: read.cancellations.map((row) => cancellationOf(row, locale)) };
}

/** One request that waits for the caller outside ordinary access, or null: another person's turn, a decided request, an
 * ordinary one and an id that does not exist all answer alike. */
export async function outsideLeaveRequestTx(tx: Tx, requestId: string, locale?: string): Promise<OutsideLeaveRequest | null> {
  const [row] = await tx.execute<{ value: RequestRow[] }>(sql`select ${requestsJsonSql(requestId, 1)} as value`);
  const found = row?.value[0];
  return found ? requestOf(found, locale) : null;
}
export async function outsideLeaveCancellationTx(tx: Tx, requestId: string, locale?: string): Promise<OutsideLeaveCancellation | null> {
  const [row] = await tx.execute<{ value: CancellationRow[] }>(sql`select ${cancellationsJsonSql(requestId, 1)} as value`);
  const found = row?.value[0];
  return found ? cancellationOf(found, locale) : null;
}
export const outsideLeaveRequest = (ctx: SessionContext, requestId: string, locale?: string) => withTenant(ctx, (tx) => outsideLeaveRequestTx(tx, requestId, locale));
export const outsideLeaveCancellation = (ctx: SessionContext, requestId: string, locale?: string) => withTenant(ctx, (tx) => outsideLeaveCancellationTx(tx, requestId, locale));
/** Everything that waits for the caller outside ordinary access, newest first, in one statement. */
export function listOutsideLeaveWaiting(ctx: SessionContext, locale?: string): Promise<OutsideLeaveWaiting> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.execute<{ value: unknown }>(sql`select ${outsideLeaveWaitingJsonSql()} as value`);
    return outsideLeaveFromJson(row!.value, locale);
  });
}

/**
 * What an approver outside the reporting line is told when the request cannot be approved for a reason they may not
 * see (the employee's balance, a limit, a payroll follow-up). The request stays pending; HR, who sees the reason, decides.
 */
export class LeaveOutsideApproverReviewError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('This request was not approved. HR needs to check it before it can be approved. Please contact HR.', options);
    this.name = 'LeaveOutsideApproverReviewError';
  }
}

/** The ordinary read's answer for a request the caller cannot see, word for word as core/leave.ts raises it. */
const NOT_VISIBLE = new Set(['leave request not found (or not visible)', 'cancellation request not found (or not visible)']);
const notVisible = (error: unknown) => error instanceof Error && error.constructor === Error && NOT_VISIBLE.has(error.message);

/** Whose turn a transaction is deciding: the caller's own ('outside') or the person's they stand in for. */
type LeaveTurn = 'outside' | 'stand_in';
/** The transactions deciding for somebody who cannot see the employee. */
const turns = new WeakMap<Tx, LeaveTurn>();
/** The marker each decision event of such a turn carries: the leave dates Approval History may keep showing this
 * approver (10420). Nothing for every other decision, a stand-in's included: the owner did not decide that their Approval
 * History should grow (10430). */
export function outsideTurnPayload(tx: Tx, dates: () => { startDate: string; endDate: string }): { outsideReportingLine?: { startDate: string; endDate: string } } {
  if (turns.get(tx) !== 'outside') return {};
  const { startDate, endDate } = dates();
  return { outsideReportingLine: { startDate, endDate } };
}
/** The first and last of a cancellation's dates. */
export function outsideDateRange(dates: readonly string[]): { startDate: string; endDate: string } {
  const sorted = [...dates].sort();
  return { startDate: sorted[0]!, endDate: sorted[sorted.length - 1]! };
}

/** Whether this transaction is deciding for somebody who cannot see the employee, in their own right or as a stand-in. */
export const decidesUnseenEmployee = (tx: Tx): boolean => turns.has(tx);
/** Whether it is deciding for a stand-in, whose decision is recorded as one whatever other role they hold. */
export const inStandInTurn = (tx: Tx): boolean => turns.get(tx) === 'stand_in';

/**
 * Run one leave decision. `lock` is the owner's own dependency lock, which reads the request as the caller; `decide` is
 * its unchanged decision. Between them the database is asked whether the request waits for this caller although they
 * cannot see the employee. If so, the window opens, the lock runs again and the same decision follows: the same row
 * locks, the same check of whose turn it is, the same balance and payroll work. If not, nothing changes: an approver who
 * sees the employee decides as before, and where the read found nothing its answer stands, so a wrong id, somebody
 * else's turn and a request that was just decided cannot be told apart.
 *
 * The question is asked even when the read found the request: a stand-in reads leave requests of people they cannot see,
 * and could not finish a last decision without the window (10430), as the named approver or for the person they cover.
 */
export async function inLeaveDecisionTurnTx<T>(tx: Tx, p: {
  task: OutsideLeaveTask; targetId: string; lock: () => Promise<void>; decide: () => Promise<T>;
  /** The owner's refusals whose reason this approver may not see. */
  concealed: (error: unknown) => boolean;
}): Promise<T> {
  const missing = await p.lock().then(() => null, (error: unknown) => { if (notVisible(error)) return error; throw error; });
  const turn = await openTurnTx(tx, p.task, p.targetId);
  if (!turn) {
    if (missing) throw missing;
    return p.decide();
  }
  turns.set(tx, turn);
  try {
    await p.lock();
    const decided = await p.decide();
    await closeTurnTx(tx);
    return decided;
  } catch (failure) {
    // The caller may go on using this transaction (a phone command records its own receipt), so the window never
    // outlives the attempt. After a database error the transaction is over, and the window with it.
    await closeTurnTx(tx).catch(() => undefined);
    throw p.concealed(failure) ? new LeaveOutsideApproverReviewError({ cause: failure }) : failure;
  } finally { turns.delete(tx); }
}
/** Whose turn the window was opened for: the caller's own ('outside'), or the person they stand in for. Null: not opened.
 * One statement. CASE asks in order, so a stand-in who is also the approver named on the step gets their own turn. */
async function openTurnTx(tx: Tx, task: OutsideLeaveTask, targetId: string): Promise<LeaveTurn | null> {
  const [row] = await tx.execute<{ turn: LeaveTurn | null }>(sql`select case
    when app.open_leave_decision(${task},${targetId}::uuid) then 'outside'
    when app.open_leave_stand_in_decision(${task},${targetId}::uuid) then 'stand_in' end as turn`);
  return row?.turn ?? null;
}
async function closeTurnTx(tx: Tx): Promise<void> {
  await tx.execute(sql`select app.close_leave_decision()`);
}
