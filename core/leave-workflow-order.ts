/**
 * 86f2a191 — WHICH APPROVAL WORKFLOW AN EMPLOYEE'S LEAVE FOLLOWS, in an account whose workflows are one ordered list
 * (leave_approval_workflow_order, migration 11060). core/leave.ts resolveRequestApprovalChain asks here, and everything that needs a
 * request's approvers asks that function: submission, per-date approval, CC people, on behalf, resubmission, every preview.
 *
 *   1. The workflow the leave type itself chose (core/leave-type-workflow.ts), for an employee it covers.
 *   2. The first active workflow, from the top, that covers the employee: one of its companies, or all companies, and any of its
 *      eligibility groups. It decides even when it has lost its last approval level, and the built-in steps are then used: an
 *      employee does not slip to a workflow that HR put lower down.
 *   3. The built-in steps: the Direct Superior, then HR.
 *
 * COVERAGE IS READ AS AT TODAY, from the employee's own current placement, by the one matcher of organisation criteria
 * (core/org-criteria.ts). For someone who is not employed today it is read on the last, or first, day that they are.
 *
 * READS ARE SETS. One statement for the workflows of the companies asked about, with their companies. One for whom the workflows
 * with conditions cover, however many workflows, groups or employees; none when no workflow has a condition.
 */
import { asc, or, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { leaveApprovalTemplate } from '../db/schema';
import { uuidArrayParam } from '../db/sql-arrays';
import { sanitizeApprovalLevels, type ApprovalLevel } from '../lib/leave-approval-kinds';
import { leaveWorkflowGroups, leaveWorkflowIsForEveryone, leaveWorkflowNamesCompany, type LeaveWorkflowEligibility } from '../lib/leave-workflow-order';
import { LEAVE_APPROVAL_FALLBACK_CHAIN, approvalDecisionOf, type ApprovalDecision } from './leave-approval-policy';
import { groupResolution, leaveRuleTargetsTx } from './leave-approval-rules';
import { leaveTypeWorkflowDecision, type StoredLeaveTypeWorkflow } from './leave-type-workflow';
import type { LeaveWorkflowEmployee } from './leave-workflow-coverage';
import { orgCriteriaPredicate } from './org-criteria';

/** An active workflow of the list, as the resolver needs it. */
export type OrderedLeaveWorkflow = {
  id: string;
  code: string | null;
  name: string;
  levels: ApprovalLevel[];
  allCompanies: boolean;
  /** Its companies; empty for one that is for all of them. */
  companyIds: string[];
  eligibility: LeaveWorkflowEligibility;
  /** It has decided an application already (leave_workflow_use). */
  used: boolean;
};

/** The companies of a workflow row, inside a statement that reads leave_approval_template. */
export const LEAVE_WORKFLOW_COMPANY_IDS = sql<string[]>`coalesce((select array_agg(link.company_id::text order by link.company_id)
  from public.leave_approval_template_company link where link.template_id = leave_approval_template.id), '{}')`;
export const LEAVE_WORKFLOW_USED = sql<boolean>`exists (select 1 from public.leave_workflow_use used where used.template_id = leave_approval_template.id)`;
/** The saved order: an active workflow without a place (made by a build that knows no order) comes last and covers nobody. */
export const LEAVE_WORKFLOW_ORDER_BY: SQL[] = [sql`${leaveApprovalTemplate.priority} asc nulls last`, asc(leaveApprovalTemplate.createdAt), asc(leaveApprovalTemplate.id)];

/** The active workflows, first to last: all of them, or only those that name one of these companies. */
export async function readOrderedLeaveWorkflowsTx(tx: Tx, companyIds?: readonly string[]): Promise<OrderedLeaveWorkflow[]> {
  const rows = await tx
    .select({
      id: leaveApprovalTemplate.id,
      code: leaveApprovalTemplate.code,
      name: leaveApprovalTemplate.name,
      levels: leaveApprovalTemplate.levels,
      allCompanies: leaveApprovalTemplate.allCompanies,
      companyIds: LEAVE_WORKFLOW_COMPANY_IDS,
      eligibility: leaveApprovalTemplate.eligibility,
      used: LEAVE_WORKFLOW_USED,
    })
    .from(leaveApprovalTemplate)
    .where(sql`${leaveApprovalTemplate.active} and ${leaveApprovalTemplate.tenantId} = app.current_tenant_id()
      ${companyIds ? sql`and (${leaveApprovalTemplate.allCompanies} or exists (select 1 from public.leave_approval_template_company asked
        where asked.template_id = leave_approval_template.id and asked.company_id = any(${uuidArrayParam([...companyIds])})))` : sql``}`)
    .orderBy(...LEAVE_WORKFLOW_ORDER_BY);
  return rows.map((row) => ({ ...row, levels: sanitizeApprovalLevels(row.levels), eligibility: (row.eligibility ?? {}) as LeaveWorkflowEligibility }));
}

export type LeaveWorkflowSubject = { employmentId: string; companyId: string };

/**
 * WHOM THESE WORKFLOWS COVER: per employment, the workflows that cover it. One statement at most. `everyone`: the subjects are too many
 * to name (the conversion asks about every employee), so the statement is not narrowed to them.
 */
export async function leaveWorkflowsCoveringTx(
  tx: Tx,
  workflows: readonly Pick<OrderedLeaveWorkflow, 'id' | 'allCompanies' | 'companyIds' | 'eligibility'>[],
  p: { subjects: readonly LeaveWorkflowSubject[]; asOf: string; everyone?: boolean },
): Promise<Map<string, Set<string>>> {
  const asked = [...new Set(p.subjects.map((subject) => subject.companyId))];
  const conditioned = workflows.filter((workflow) => !leaveWorkflowIsForEveryone(workflow.eligibility))
    .map((workflow) => ({ lineageId: workflow.id, companyIds: asked.filter((id) => leaveWorkflowNamesCompany(workflow, id)), criteria: workflow.eligibility }))
    .filter((workflow) => workflow.companyIds.length > 0);
  const reached = conditioned.length
    ? await leaveRuleTargetsTx(tx, conditioned, { asOf: p.asOf, ...(p.everyone ? {} : { employmentIds: p.subjects.map((subject) => subject.employmentId) }) })
    : new Map<string, Set<string>>();
  return new Map(p.subjects.map(({ employmentId, companyId }) => [employmentId, new Set(workflows
    .filter((workflow) => leaveWorkflowNamesCompany(workflow, companyId)
      && (leaveWorkflowIsForEveryone(workflow.eligibility) || reached.get(workflow.id)?.has(employmentId)))
    .map((workflow) => workflow.id))]));
}

/** The same coverage as a condition over the table `employment`, for a statement that counts employees instead of asking about some. */
export function leaveWorkflowReachPredicate(workflow: Pick<OrderedLeaveWorkflow, 'allCompanies' | 'companyIds' | 'eligibility'>, asOf: string): SQL {
  // No company at all covers nobody. To the criteria an empty company list means every company.
  if (!workflow.allCompanies && workflow.companyIds.length === 0) return sql`false`;
  const groups = leaveWorkflowGroups(workflow.eligibility).flatMap((group) => {
    const resolution = groupResolution(group, workflow.allCompanies ? [] : workflow.companyIds, new Map(), asOf);
    return resolution ? [orgCriteriaPredicate(resolution)] : [];
  });
  return sql`(${or(...groups) ?? sql`false`})`;
}

/** The list's own answer: the first workflow that covers the employee, else the built-in steps. */
export function orderedLeaveWorkflowDecision(ordered: readonly Pick<OrderedLeaveWorkflow, 'id' | 'levels'>[], covering: ReadonlySet<string>): ApprovalDecision {
  const first = ordered.find((workflow) => covering.has(workflow.id));
  return first && first.levels.length > 0
    ? approvalDecisionOf(first.levels, null, 'workflow', first.id)
    : approvalDecisionOf(LEAVE_APPROVAL_FALLBACK_CHAIN, null, 'fallback', null);
}

/** The whole answer for one employee and leave type: the leave type's own workflow when it covers them, else the list. */
export function leaveWorkflowDecision(
  ordered: readonly Pick<OrderedLeaveWorkflow, 'id' | 'levels'>[],
  covering: ReadonlySet<string>,
  own: StoredLeaveTypeWorkflow | null | undefined,
  employee: LeaveWorkflowEmployee,
): ApprovalDecision {
  return leaveTypeWorkflowDecision(own, employee, covering) ?? orderedLeaveWorkflowDecision(ordered, covering);
}

/** The resolver of a request. `firstUseOf`: the workflow that decided, when no application followed it before. */
export async function resolveLeaveWorkflowDecisionTx(
  tx: Tx,
  p: { employmentId: string; employee: LeaveWorkflowEmployee; own: StoredLeaveTypeWorkflow | null; asOf: string },
): Promise<{ decision: ApprovalDecision; firstUseOf: string | null }> {
  const { companyId } = p.employee;
  const ordered = await readOrderedLeaveWorkflowsTx(tx, [companyId]);
  const covering = (await leaveWorkflowsCoveringTx(tx, ordered, { subjects: [{ employmentId: p.employmentId, companyId }], asOf: p.asOf })).get(p.employmentId)!;
  const decision = leaveWorkflowDecision(ordered, covering, p.own, p.employee);
  const decided = ordered.find((workflow) => workflow.id === decision.templateId);
  return { decision, firstUseOf: decided && !decided.used ? decided.id : null };
}

/** The first application a workflow decides is recorded, so that it is archived later and never deleted. Two applications at the same
 *  moment both succeed. */
export async function recordLeaveWorkflowUseTx(tx: Tx, p: { tenantId: string; workflowId: string }): Promise<void> {
  await tx.execute(sql`insert into public.leave_workflow_use (template_id, tenant_id) values (${p.workflowId}::uuid, ${p.tenantId}::uuid) on conflict (template_id) do nothing`);
}
