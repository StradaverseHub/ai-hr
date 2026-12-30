/**
 * ba72bef2 — WHOM AN APPROVAL WORKFLOW COVERS, when a leave type has chosen it. The one place that says so: a request's routing
 * (core/leave-type-workflow.ts), and what HR is told before saving a choice (core/leave-type-workflow-change.ts), both ask here.
 */
import type { ApprovalMatchAttrs } from './leave-approval-policy';

/** Who asks, as the assignments of Settings > Approval Workflow see them. */
export type LeaveWorkflowEmployee = { companyId: string } & ApprovalMatchAttrs;

/** The workflows that cover the employee a question is about, by id, as core/leave-workflow-order.ts read them. 'everyone' in an account
 *  whose workflows are not one ordered list yet: there a workflow has no company or eligibility of its own. */
export type LeaveWorkflowsCovering = ReadonlySet<string> | 'everyone';

/** DOES THIS WORKFLOW COVER THIS EMPLOYEE? An employee it does not cover follows the list, or, before the list, the assignments. */
export function leaveWorkflowCoversEmployee(workflow: { id: string }, _employee: LeaveWorkflowEmployee, covering: LeaveWorkflowsCovering = 'everyone'): boolean {
  return covering === 'everyone' || covering.has(workflow.id);
}
