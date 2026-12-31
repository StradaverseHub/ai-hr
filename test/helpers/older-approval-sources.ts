/**
 * Board bf9cab9e, revision 3 — WORKFLOWS SAVED BEFORE THE FORM OFFERED ONLY DIRECT SUPERIOR AND SELECTED EMPLOYEES.
 *
 * HR, HR Manager, Payroll, Department Head, Business Unit Head and Custom Role are no longer accepted for a new workflow, but stored ones
 * keep them, and most tests of the approval engine are about such workflows. These helpers make one the way it exists in an installation:
 * the service saves the workflow with a source it accepts, and the levels are then written to the row as an earlier release stored them.
 * That the services themselves refuse an older source is test/leave-approval-sources-bf9cab9e-db.test.ts.
 */
import { eq } from 'drizzle-orm';
import type { SessionContext } from '../../db/client';
import * as schema from '../../db/schema';
import { createApprovalTemplate } from '../../core/leave-approval-template';
import type { ApprovalTemplateInput } from '../../core/leave-approval-template-fields';
import { saveLeaveWorkflow, type LeaveWorkflowInput } from '../../core/leave-workflow-list';
import { olderSourcesOf, sanitizeApprovalLevels, serializeApprovalLevels } from '../../lib/leave-approval-kinds';
import { owner } from '../harness';

const ACCEPTED = ['direct_manager'];
const isOlder = (levels: unknown[]) => olderSourcesOf(sanitizeApprovalLevels(levels)).length > 0;

/** Writes these levels to a saved workflow, in the bytes every release has stored. */
export const storeLevels = (id: string, levels: unknown[]) => owner.db.update(schema.leaveApprovalTemplate)
  .set({ levels: serializeApprovalLevels(sanitizeApprovalLevels(levels)) }).where(eq(schema.leaveApprovalTemplate.id, id));

/** `createApprovalTemplate`, also for levels with an older source. */
export async function createStoredTemplate(ctx: SessionContext, input: ApprovalTemplateInput) {
  if (!isOlder(input.levels)) return createApprovalTemplate(ctx, input);
  const made = await createApprovalTemplate(ctx, { ...input, levels: ACCEPTED });
  await storeLevels(made.id, input.levels);
  return made;
}

/** A new workflow at the bottom of the ordered list, also with an older source. */
export async function addStoredWorkflow(ctx: SessionContext, input: LeaveWorkflowInput) {
  if (!isOlder(input.levels)) return saveLeaveWorkflow(ctx, null, input);
  const made = await saveLeaveWorkflow(ctx, null, { ...input, levels: ACCEPTED });
  await storeLevels(made.id, input.levels);
  return made;
}
