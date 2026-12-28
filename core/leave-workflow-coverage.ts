/**
 * ba72bef2 — WHOM AN APPROVAL WORKFLOW COVERS, when a leave type has chosen it. The one place that says so: a request's routing
 * (core/leave-type-workflow.ts), and what HR is told before saving a choice (core/leave-type-workflow-change.ts), both ask here.
 */
import type { ApprovalMatchAttrs } from './leave-approval-policy';

/** Who asks, as the assignments of Settings > Approval Workflow see them. */
export type LeaveWorkflowEmployee = { companyId: string } & ApprovalMatchAttrs;

/**
 * DOES THIS WORKFLOW COVER THIS EMPLOYEE? Yes for everyone: a workflow has no company or eligibility of its own. Board 86f2a191
 * gives it those, and answers here. An employee it does not cover follows the assignments.
 */
export function leaveWorkflowCoversEmployee(_workflow: { id: string }, _employee: LeaveWorkflowEmployee): boolean {
  return true;
}
