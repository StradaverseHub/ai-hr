/** d2736b4c part 2 — whether a tenant's leave approval routing moved to the leave types' priority rules
 *  (leave_approval_rule_cutover, migration 8990). A leaf module, so the old writers (core/leave-approval-policy.ts,
 *  core/leave-approval-template.ts) can refuse after the move without importing the new resolver. */
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { leaveApprovalRuleCutover } from '../db/schema';

export async function leaveApprovalRulesActiveTx(tx: Tx): Promise<boolean> {
  const rows = await tx.select({ t: leaveApprovalRuleCutover.tenantId }).from(leaveApprovalRuleCutover)
    .where(sql`${leaveApprovalRuleCutover.tenantId} = app.current_tenant_id()`).limit(1);
  return rows.length > 0;
}

/** The old assignment writers stop once the leave types own the routing: their rows are history then. */
export const ASSIGNMENTS_MOVED_MESSAGE = 'Approval assignments are now set on each leave type, in "Who approves it".';
export async function refuseOldAssignmentWriteTx(tx: Tx): Promise<void> {
  if (await leaveApprovalRulesActiveTx(tx)) throw new Error(ASSIGNMENTS_MOVED_MESSAGE);
}
