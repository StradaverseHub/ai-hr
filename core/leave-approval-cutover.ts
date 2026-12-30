/** d2736b4c part 2 — whether a tenant's leave approval routing moved to the leave types' priority rules
 *  (leave_approval_rule_cutover, migration 8990). A leaf module, so the old writers (core/leave-approval-policy.ts,
 *  core/leave-approval-template.ts) can refuse after the move without importing the new resolver. */
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { leaveApprovalRuleCutover, leaveApprovalWorkflowOrder } from '../db/schema';

export async function leaveApprovalRulesActiveTx(tx: Tx): Promise<boolean> {
  const rows = await tx.select({ t: leaveApprovalRuleCutover.tenantId }).from(leaveApprovalRuleCutover)
    .where(sql`${leaveApprovalRuleCutover.tenantId} = app.current_tenant_id()`).limit(1);
  return rows.length > 0;
}

/**
 * 86f2a191 — whether this account's approval workflows are one ordered list (leave_approval_workflow_order, migration 11060). From
 * then on the list decides, and neither an assignment, nor a priority rule, nor the organisation default is read or written.
 * The condition itself, for a statement that reads something else as well:
 */
export const LEAVE_WORKFLOW_ORDER_IN_USE = sql<boolean>`exists (select 1 from public.leave_approval_workflow_order in_use where in_use.tenant_id = app.current_tenant_id())`;
export async function leaveWorkflowOrderInUseTx(tx: Tx): Promise<boolean> {
  const rows = await tx.select({ t: leaveApprovalWorkflowOrder.tenantId }).from(leaveApprovalWorkflowOrder)
    .where(sql`${leaveApprovalWorkflowOrder.tenantId} = app.current_tenant_id()`).limit(1);
  return rows.length > 0;
}

/** The old assignment writers stop once the leave types, or the ordered list, own the routing: their rows are history then. */
export const ASSIGNMENTS_MOVED_MESSAGE = 'Approval assignments are now set on each leave type, under Approval.';
export const WORKFLOW_ORDER_MESSAGE = 'Each approval workflow now says who it applies to. Reload this page and change it on the workflow itself.';
export class LeaveWorkflowOrderInUseError extends Error {
  constructor() {
    super(WORKFLOW_ORDER_MESSAGE);
    this.name = 'LeaveWorkflowOrderInUseError';
  }
}
export async function refuseOldAssignmentWriteTx(tx: Tx): Promise<void> {
  await refuseBesideWorkflowOrderTx(tx);
  if (await leaveApprovalRulesActiveTx(tx)) throw new Error(ASSIGNMENTS_MOVED_MESSAGE);
}
/** The writers that know neither the companies nor the place of a workflow: in an ordered list they would leave one that covers
 *  nobody, or take one out without telling anyone. core/leave-workflow-list.ts writes there. */
export async function refuseBesideWorkflowOrderTx(tx: Tx): Promise<void> {
  if (await leaveWorkflowOrderInUseTx(tx)) throw new LeaveWorkflowOrderInUseError();
}
