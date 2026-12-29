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
 * with conditions cover, however many workflows, groups or employees; none when no workflow has a condition. That one names each
 * table once.
 */
import { asc, or, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { employment, leaveApprovalTemplate } from '../db/schema';
import { uuidArrayParam } from '../db/sql-arrays';
import { sanitizeApprovalLevels, type ApprovalLevel } from '../lib/leave-approval-kinds';
import { leaveWorkflowGroups, leaveWorkflowIsForEveryone, leaveWorkflowNamesCompany, type LeaveWorkflowEligibility } from '../lib/leave-workflow-order';
import { LEAVE_APPROVAL_FALLBACK_CHAIN, approvalDecisionOf, type ApprovalDecision } from './leave-approval-policy';
import { groupResolution, subjectsAsOf } from './leave-approval-rules';
import { ORG_ASSIGNMENT_CRITERIA } from './leave-org-criteria';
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

/** The columns behind the eight organisation fields. */
const ORG_COLUMNS = sql.raw(ORG_ASSIGNMENT_CRITERIA.map(({ key }) => `e.${employment[key].name}`).join(', '));
/**
 * THE EMPLOYEES OF A STATEMENT AND THEIR PLACEMENT ON ONE DAY, read once, as `employment` and `assignment`: the names the matcher of
 * organisation criteria asks for, so its conditions are matched against these rows. PostgreSQL plans a table, with its row security,
 * again for every place that names it, and the groups of 50 workflows would name both tables hundreds of times. `employees` is what
 * follows `from`, with the table as `e`. Without a day every placement is there, and the matcher, which asks for the day itself, picks
 * the one in force.
 */
export const placedLeaveEmployees = (employees: SQL, asOf: string | null): SQL => sql`employment as materialized (
    select e.id, e.company_id, e.hired_on, e.terminated_on, e.grade_id, ${ORG_COLUMNS} from ${employees}),
  assignment as materialized (
    select a.employment_id, a.department_id, a.business_unit_id, a.position_id, a.employment_type, a.superseded_at, a.valid_from, a.valid_to
    from public.assignment a where a.employment_id = any(array(select employment.id from employment)) and a.superseded_at is null
      ${asOf === null ? sql`` : sql`and a.valid_from <= ${asOf}::date and (a.valid_to is null or a.valid_to >= ${asOf}::date)`})`;

/** Any of the groups fits, as a condition over the rows of `placedLeaveEmployees`; null when no group can fit `among`. */
function fitsEligibility(eligibility: LeaveWorkflowEligibility, asOf: string | SQL, among?: readonly string[]): SQL | null {
  const groups = leaveWorkflowGroups(eligibility).flatMap((group) => {
    const resolution = groupResolution(group, [], new Map(), asOf, among);
    return resolution ? [orgCriteriaPredicate(resolution)] : [];
  });
  return groups.length ? sql`(${or(...groups)})` : null;
}

export type LeaveWorkflowSubject = { employmentId: string; companyId: string };

/**
 * WHOM THESE WORKFLOWS COVER: per employment, the workflows that cover it. One statement at most. `everyone`: the subjects are too many
 * to name (the conversion asks about every employee), so the statement takes the employees of their companies: all of them, on `asOf`,
 * or only those who start after it, each on their own first day.
 */
export async function leaveWorkflowsCoveringTx(
  tx: Tx,
  workflows: readonly Pick<OrderedLeaveWorkflow, 'id' | 'allCompanies' | 'companyIds' | 'eligibility'>[],
  p: { subjects: readonly LeaveWorkflowSubject[]; asOf: string; everyone?: 'on the day' | 'starting later' },
): Promise<Map<string, Set<string>>> {
  const companies = [...new Set(p.subjects.map((subject) => subject.companyId))];
  const asked = p.everyone ? undefined : p.subjects.map((subject) => subject.employmentId);
  const startingLater = p.everyone === 'starting later';
  const conditions = workflows.flatMap(({ id, eligibility, ...reach }) => {
    if (leaveWorkflowIsForEveryone(eligibility) || !companies.some((companyId) => leaveWorkflowNamesCompany(reach, companyId))) return [];
    const fits = fitsEligibility(eligibility, startingLater ? subjectsAsOf(p.asOf) : p.asOf, asked);
    return fits ? [{ id, fits }] : [];
  });
  const reached = new Map<string, Set<string>>();
  if (conditions.length) {
    const employees = asked ? sql`public.employment e where e.id = any(${uuidArrayParam(asked)})` : sql`public.employment e where e.company_id = any(${uuidArrayParam(companies)})
      ${startingLater ? sql`and e.hired_on > ${p.asOf}::date` : sql``}`;
    const rows = await tx.execute<{ id: string; fits: number[] }>(sql`with ${placedLeaveEmployees(employees, startingLater ? null : p.asOf)}
      select employment.id, to_jsonb(array_remove(array[${sql.join(conditions.map(({ fits }, i) => sql`case when ${fits} then ${sql.raw(String(i))} end`), sql`, `)}], null)) as fits
      from employment`);
    for (const row of rows) reached.set(row.id, new Set(row.fits.map((i) => conditions[i].id)));
  }
  return new Map(p.subjects.map(({ employmentId, companyId }) => [employmentId, new Set(workflows
    .filter((workflow) => leaveWorkflowNamesCompany(workflow, companyId)
      && (leaveWorkflowIsForEveryone(workflow.eligibility) || reached.get(employmentId)?.has(workflow.id)))
    .map((workflow) => workflow.id))]));
}

/** The same coverage as a condition over the rows of `placedLeaveEmployees`, for a statement that counts employees. */
export function leaveWorkflowReachPredicate(workflow: Pick<OrderedLeaveWorkflow, 'allCompanies' | 'companyIds' | 'eligibility'>, asOf: string): SQL {
  const fits = fitsEligibility(workflow.eligibility, asOf) ?? sql`false`;
  return workflow.allCompanies ? fits : sql`(employment.company_id = any(${uuidArrayParam([...workflow.companyIds])}) and ${fits})`;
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
