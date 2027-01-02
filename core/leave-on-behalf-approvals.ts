/**
 * Board 8c6b510b — what Leave › HR › Approve on Behalf shows once an approver is chosen: the leave requests and the leave
 * cancellations that wait for that approver BY NAME, as the rows the approver reads in Approvals, through the same readers.
 *
 * Which requests: core/leave-on-behalf.ts (the caller's key per company, the approver's open steps, never the caller's own).
 * What each row says: core/read.ts and core/leave-resubmission.ts, under the caller's own row security.
 *
 * READ COST: one read-only transaction and at most ten statements after it opens, whatever the number of rows or companies.
 * Up to five more when a listed leave type replaces approved Annual Leave (a57a182b), again for all rows together.
 */
import { withTenant, type SessionContext } from '../db/client';
import {
  LEAVE_ON_BEHALF_QUEUE_LIMIT, leaveOnBehalfApproverTx, leaveOnBehalfCompaniesTx, leaveOnBehalfWaitingTx, type LeaveOnBehalfWaitingRow,
} from './leave-on-behalf';
import { annualReplacementsForRequestsTx } from './leave';
import { leaveResubmissionNotesTx } from './leave-resubmission';
import { leaveRequestDateBreakdownsTx, leaveRequestListTx, listLeaveTypes, listPendingLeaveCancellationsTx } from './read';

/** `'notAllowed'`: the caller holds the key nowhere. Null: no such approver for this caller, whatever the reason. */
export function leaveOnBehalfApprovals(ctx: SessionContext, approverEmploymentId: string) {
  return withTenant(ctx, async (tx) => {
    const companies = await leaveOnBehalfCompaniesTx(tx, ctx, 'approve');
    if (!companies.length) return 'notAllowed' as const;
    const approver = await leaveOnBehalfApproverTx(tx, ctx, approverEmploymentId, companies);
    if (!approver) return null;
    const requested = await leaveOnBehalfWaitingTx(tx, ctx, 'application', approver.employmentId, companies);
    const cancelling = await leaveOnBehalfWaitingTx(tx, ctx, 'cancellation', approver.employmentId, companies);
    const ids = requested.rows.map((r) => r.id), cancellationIds = cancelling.rows.map((r) => r.id);
    // An empty list asks nothing: "no ids" would otherwise read as "every request".
    const requests = ids.length ? await leaveRequestListTx(tx, undefined, LEAVE_ON_BEHALF_QUEUE_LIMIT, { status: 'pending', requestIds: ids }) : [];
    const cancellations = cancellationIds.length ? await listPendingLeaveCancellationsTx(tx, undefined, undefined, undefined, cancellationIds) : [];
    const hiddenNames = new Map(requested.rows.map((r) => [r.id, r.submittedByHiddenName]));
    return {
      approver,
      requests: withTurn(requests, requested.rows).map((r) => ({ ...r, submittedByName: r.submittedByName ?? hiddenNames.get(r.id) ?? null })), requestTotal: requested.total,
      cancellations: withTurn(cancellations, cancelling.rows), cancellationTotal: cancelling.total,
      /** The dates of each request that is decided date by date. */
      dates: await leaveRequestDateBreakdownsTx(tx, ids),
      earlierApplications: await leaveResubmissionNotesTx(tx, requests.filter((r) => r.resubmittedFromId).map((r) => r.id)),
      /** a57a182b — the approved Annual Leave each of them takes dates from once it is approved, by request. */
      replacements: await annualReplacementsForRequestsTx(tx, requests.filter((r) => r.replacesAnnualLeave).map((r) => r.id)),
      /** The tenant's own name for unpaid leave, for a request part of which is unpaid. */
      unpaidTypeName: ids.length ? (await listLeaveTypes(ctx, {}, tx)).find((type) => type.code === 'UNPAID')?.name : undefined,
    };
  }, { readOnlySnapshot: true });
}
export type LeaveOnBehalfApprovals = Exclude<Awaited<ReturnType<typeof leaveOnBehalfApprovals>>, 'notAllowed' | null>;

/** Each row with the step it is decided for and whether the caller may decide it at all. */
function withTurn<T extends { id: string }>(rows: readonly T[], waiting: readonly LeaveOnBehalfWaitingRow[]) {
  const turn = new Map(waiting.map(({ id, stepIndex, submittedByCaller }) => [id, { stepIndex, submittedByCaller }]));
  return rows.flatMap((row) => { const of = turn.get(row.id); return of ? [{ ...row, turn: of }] : []; });
}
