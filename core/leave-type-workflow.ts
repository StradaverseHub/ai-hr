/**
 * ba72bef2 — THE APPROVAL WORKFLOW A LEAVE TYPE CHOOSES (leave_type.approval_template_id, migration 10880).
 *
 * The one owner of the choice: which workflow a leave type follows before anything else, whom it covers, who may choose it,
 * what may be chosen, and what a chosen workflow refuses to have done to it.
 *
 *   · ROUTING. core/leave.ts resolveRequestApprovalChain asks `leaveTypeWorkflowDecision` first. An employee the workflow covers
 *     follows it, with its own CC people. No choice, a workflow that is inactive or has no level, or an employee it does not
 *     cover: the assignments of Settings > Approval Workflow decide exactly as they did before.
 *   · COVERAGE. `leaveWorkflowCoversEmployee` is the only place that says whether a workflow covers an employee. A workflow has no
 *     company or eligibility of its own today, so it covers everyone. When it gets them (board 86f2a191), that function changes
 *     and nothing else here does.
 *   · CHOOSING. Only an existing, active workflow with levels, in this account, by its id. A leave type belongs to every company,
 *     so only an administrator of every company may choose (D5). Nothing here creates, edits or copies a workflow.
 *   · KEEPING IT. A workflow a leave type has chosen is not made inactive and not deleted (D6). Both sides take the leave
 *     configuration lock (core/leave-dependency-lock.ts) and look again under it, so one of two simultaneous saves is refused. The
 *     foreign key of 10880 stops a delete by any other path.
 *
 * A request keeps the approvers written when it was submitted; none of this is read again for it.
 */
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { anyUuid } from '../db/sql-arrays';
import { leaveApprovalTemplate, leaveType } from '../db/schema';
import { isGroupAdmin, withEffectiveGrants } from '../lib/authz-model';
import { sanitizeApprovalLevels } from '../lib/leave-approval-kinds';
import { leaveTypeIs } from '../lib/leave-type-role';
import { approvalDecisionOf, type ApprovalDecision, type ApprovalMatchAttrs } from './leave-approval-policy';

// ──────────────────────────── routing ────────────────────────────

/** The chosen workflow of a leave type as one read returns it: null when none is chosen, or the chosen one is inactive. */
export type StoredLeaveTypeWorkflow = { id: string; levels: unknown };

/** A scalar subselect for that read, so a submission asks it inside the statement that reads the requester (no statement of its
 *  own). `leaveTypeId` null: a caller that has no leave type, which has no choice either. */
export function leaveTypeWorkflowSql(leaveTypeId: string | null): SQL<StoredLeaveTypeWorkflow | null> {
  return sql<StoredLeaveTypeWorkflow | null>`(select jsonb_build_object('id', own.id, 'levels', own.levels)
    from public.leave_type chosen
    join public.leave_approval_template own on own.tenant_id = chosen.tenant_id and own.id = chosen.approval_template_id and own.active
    where chosen.id = ${leaveTypeId}::uuid)`;
}

/** Who asks, as the assignments see them. */
export type LeaveWorkflowEmployee = { companyId: string } & ApprovalMatchAttrs;

/**
 * DOES THIS WORKFLOW COVER THIS EMPLOYEE? Yes for everyone: a workflow has no company or eligibility of its own. Board 86f2a191
 * gives it those, and answers here; every reader of a leave type's choice goes through this one function.
 */
export function leaveWorkflowCoversEmployee(_workflow: { id: string }, _employee: LeaveWorkflowEmployee): boolean {
  return true;
}

/** The leave type's own answer for this employee, or null when the assignments decide. */
export function leaveTypeWorkflowDecision(
  stored: StoredLeaveTypeWorkflow | null | undefined,
  employee: LeaveWorkflowEmployee,
): (ApprovalDecision & { source: 'leave-type' }) | null {
  if (!stored) return null;
  const levels = sanitizeApprovalLevels(stored.levels);
  if (levels.length === 0 || !leaveWorkflowCoversEmployee(stored, employee)) return null;
  return approvalDecisionOf(levels, null, 'leave-type', stored.id);
}

/**
 * Whether applications for this type are recorded as leave of other types: Emergency Leave with no shared balance, split into sick,
 * annual and unpaid leave (core/leave.ts requestEmergencyLeave asks the same two facts). Each part is approved as the type it is
 * recorded as, as before, so what Emergency Leave itself chose decides nothing; its screen says so.
 */
export const leaveTypeRecordsOtherTypes = (type: { role: string | null; code: string; balanceSourceTypeId: string | null }): boolean =>
  leaveTypeIs(type, 'emergency') && type.balanceSourceTypeId === null;

// ──────────────────────────── choosing ────────────────────────────

/** Who may choose (D5): an administrator who looks after every company. A leave type is shared by all of them. */
export const mayChooseLeaveTypeWorkflow = (ctx: SessionContext): boolean => isGroupAdmin(withEffectiveGrants(ctx));

/**
 * Why a choice was refused. `notAllowed`: the administrator does not look after every company. `unknown`: not the id of a
 * workflow of this account, which is all a typed name, a made-up id and another account's id can be told. `unavailable`: the
 * workflow is inactive, or has no level.
 */
export type LeaveTypeWorkflowRefusal = 'notAllowed' | 'unknown' | 'unavailable';
export class LeaveTypeWorkflowError extends Error {
  constructor(readonly reason: LeaveTypeWorkflowRefusal) {
    super(`leave-type-workflow-refused:${reason}`);
    this.name = 'LeaveTypeWorkflowError';
  }
}
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Before any transaction: the administrator may choose, and what was posted can be a choice (an id) or none (null). */
export function assertMayChooseLeaveTypeWorkflow(ctx: SessionContext, choice: string | null): void {
  if (!mayChooseLeaveTypeWorkflow(ctx)) throw new LeaveTypeWorkflowError('notAllowed');
  if (choice !== null && !UUID.test(choice)) throw new LeaveTypeWorkflowError('unknown');
}

/** What the leave type's history says about a choice. */
export type ChosenLeaveWorkflow = { id: string; name: string } | null;

/**
 * The choice, checked in the caller's transaction and UNDER the leave configuration lock the caller holds, with the names of the
 * workflow before and after for the audit entry. One statement.
 */
export async function checkLeaveTypeWorkflowChoiceTx(
  tx: Tx,
  p: { tenantId: string; before: string | null; choice: string | null },
): Promise<{ before: ChosenLeaveWorkflow; after: ChosenLeaveWorkflow }> {
  const ids = [...new Set([p.before, p.choice].filter((id): id is string => id !== null))];
  const rows = ids.length
    ? await tx
        .select({ id: leaveApprovalTemplate.id, name: leaveApprovalTemplate.name, active: leaveApprovalTemplate.active, levels: leaveApprovalTemplate.levels })
        .from(leaveApprovalTemplate)
        .where(and(eq(leaveApprovalTemplate.tenantId, p.tenantId), anyUuid(leaveApprovalTemplate.id, ids)))
    : [];
  const byId = new Map(rows.map((row) => [row.id.toLowerCase(), row]));
  const named = (id: string | null): ChosenLeaveWorkflow => {
    const row = id === null ? undefined : byId.get(id.toLowerCase());
    return row ? { id: row.id, name: row.name } : null;
  };
  if (p.choice !== null) {
    const chosen = byId.get(p.choice.toLowerCase());
    if (!chosen) throw new LeaveTypeWorkflowError('unknown');
    if (!chosen.active || sanitizeApprovalLevels(chosen.levels).length === 0) throw new LeaveTypeWorkflowError('unavailable');
  }
  return { before: named(p.before), after: named(p.choice) };
}

// ──────────────────────────── keeping it ────────────────────────────

export type ChoosingLeaveType = { id: string; name: string; inactive: boolean };

/** D6 — a workflow a leave type has chosen is neither made inactive nor deleted. Carries the leave types, for the message. */
export class LeaveWorkflowChosenError extends Error {
  constructor(readonly act: 'makeInactive' | 'delete', readonly leaveTypes: readonly ChoosingLeaveType[]) {
    super(`leave-workflow-chosen:${act}`);
    this.name = 'LeaveWorkflowChosenError';
  }
}

/** Refuses the act while any leave type, active or not, has chosen the workflow. Runs under the leave configuration lock. */
export async function assertLeaveWorkflowNotChosenTx(tx: Tx, templateId: string, act: 'makeInactive' | 'delete'): Promise<void> {
  const rows = await tx
    .select({ id: leaveType.id, name: leaveType.name, inactive: sql<boolean>`${leaveType.archivedAt} is not null` })
    .from(leaveType)
    .where(eq(leaveType.approvalTemplateId, templateId))
    .orderBy(asc(leaveType.name), asc(leaveType.id));
  if (rows.length > 0) throw new LeaveWorkflowChosenError(act, rows);
}
