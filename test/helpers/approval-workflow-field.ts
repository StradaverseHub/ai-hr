/** Board ba72bef2 — fictional data of a leave type's Approval Workflow field, for the tests that draw the leave type's screen. */
import type { ApprovalWorkflowFieldData, CheckLeaveTypeWorkflow } from '../../app/admin/leave-config/types/approval-workflow-field';

const id = (n: number) => `0ddddddd-0000-4000-8000-0000ba72bef${n}`;
export const STANDARD = { id: id(1), name: 'Standard Leave Approval', steps: ['Direct Superior', 'HR'] };
export const MANAGEMENT = { id: id(2), name: 'Management Approval', steps: ['Direct Superior', 'Business Unit Head'] };
export const THREE_STEP = { id: id(3), name: 'Three-Step Approval', steps: ['Direct Superior', 'Department Head', 'HR'] };

/** Three workflows, none chosen, for an administrator of every company. */
export const workflowField = (over: Partial<ApprovalWorkflowFieldData> = {}): ApprovalWorkflowFieldData => ({
  options: [STANDARD, MANAGEMENT, THREE_STEP],
  chosen: null,
  mayChoose: true,
  settingsHref: '/admin/leave-config/approval-chains',
  recordsOtherTypes: false,
  ...over,
});
/** The server's answer when no company's approvers change: nothing is asked before the save. */
export const nothingChanges: CheckLeaveTypeWorkflow = async () => ({ ok: true, changed: [], unchanged: 1 });
