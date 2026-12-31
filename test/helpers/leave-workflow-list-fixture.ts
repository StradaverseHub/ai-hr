/** Board 86f2a191 — the fictional group of test/helpers/outside-approver-fixture.ts (two companies, Nurul under Marcus in the first,
 * Daniel in the second) with its approval workflows as one ordered list, made by the services themselves: the first workflow starts
 * the list. An older approver source is written to the row afterwards (./older-approval-sources). Used by the database tests of the
 * resolver and of the list. */
import { asc, eq, sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import type { SessionContext } from '../../db/client';
import { readLeaveWorkflowPage, saveLeaveWorkflowOrder, type LeaveWorkflow, type LeaveWorkflowInput } from '../../core/leave-workflow-list';
import { LeaveWorkflowError, type LeaveWorkflowEligibility, type LeaveWorkflowProblem } from '../../lib/leave-workflow-order';
import { owner } from '../harness';
import { addStoredWorkflow } from './older-approval-sources';
import { outsideApproverFixture, type Person } from './outside-approver-fixture';

/** The built-in route, also as the levels of a workflow saved before the two sources (bf9cab9e). */
export const BUILT_IN = ['direct_manager', 'hr_admin'];
/** Levels the form can still build. */
export const OFFERED = ['direct_manager', 'manager_manager'];
export type WorkflowOver = Partial<Omit<LeaveWorkflowInput, 'eligibility'>> & { eligibility?: LeaveWorkflowEligibility };

export async function leaveWorkflowListFixture() {
  const f = await outsideApproverFixture();
  const { tenantId, companyId } = f.b;
  /** An administrator of these companies only. */
  const administratorOf = (...companyIds: string[]): SessionContext => ({ ...f.hr, grants: companyIds.map((id) => ({ role: 'hr_admin' as const, companyId: id })) });
  const input = (name: string, over: WorkflowOver = {}): LeaveWorkflowInput => ({
    code: name.replace(/[^A-Za-z0-9]+/g, '-'), name, description: null, levels: OFFERED, cc: [], allCompanies: !over.companyIds, companyIds: [], eligibility: {}, ...over });
  /** Added at the bottom of the list, as the workflows of today are stored: Direct Superior, then HR, unless the test says otherwise. */
  const add = async (name: string, over: WorkflowOver = {}, ctx: SessionContext = f.hr) => (await addStoredWorkflow(ctx, input(name, { levels: BUILT_IN, ...over }))).id;
  const page = async (ctx: SessionContext = f.hr) => {
    const list = await readLeaveWorkflowPage(ctx);
    if (!list.inUse) throw new Error('the account has no ordered list');
    return list;
  };
  const named = (workflows: LeaveWorkflow[]) => workflows.map((workflow) => workflow.name);
  /** The names, first to last. */
  const order = async (ctx: SessionContext = f.hr) => named((await page(ctx)).workflows.filter((workflow) => workflow.active));
  const archivedNames = async () => named((await page()).workflows.filter((workflow) => !workflow.active));
  /** Saves the order as these ids, at the version the list has now. */
  const reorder = async (ids: string[], ctx: SessionContext = f.hr) => saveLeaveWorkflowOrder(ctx, { version: (await page(ctx)).version, ids });
  const stepsOf = async (leaveRequestId: string) => (await owner.db.select({ kind: schema.leaveApprovalStep.approverKind }).from(schema.leaveApprovalStep)
    .where(eq(schema.leaveApprovalStep.leaveRequestId, leaveRequestId)).orderBy(asc(schema.leaveApprovalStep.stepIndex))).map((step) => step.kind);
  const copiedOf = async (leaveRequestId: string) => ((await owner.db.select({ cc: schema.leaveRequest.approvalCc }).from(schema.leaveRequest)
    .where(eq(schema.leaveRequest.id, leaveRequestId)))[0]!.cc as { employmentId: string }[] | null ?? []).map((c) => c.employmentId).sort();
  /** Every stored byte of what an application was given when it was submitted. */
  const stored = async (id: string) => (await owner.db.execute<{ value: unknown }>(sql`select jsonb_build_object(
    'row',(select to_jsonb(r) from leave_request r where r.id=${id}::uuid),
    'steps',(select jsonb_agg(to_jsonb(s) order by s.step_index) from leave_approval_step s where s.leave_request_id=${id}::uuid),
    'dates',(select jsonb_agg(to_jsonb(d) order by d.leave_date) from leave_request_date d where d.leave_request_id=${id}::uuid)) as value`))[0]!.value;
  const row = async (id: string) => (await owner.db.select().from(schema.leaveApprovalTemplate).where(eq(schema.leaveApprovalTemplate.id, id)))[0];
  /** The current placement of an employee, changed in place. */
  const place = (who: Person, over: Partial<typeof schema.assignment.$inferInsert>) => owner.db.update(schema.assignment).set(over).where(eq(schema.assignment.employmentId, who.employmentId));
  const employ = (who: Person, over: Partial<typeof schema.employment.$inferInsert>) => owner.db.update(schema.employment).set(over).where(eq(schema.employment.id, who.employmentId));
  const grade = async (code: string) => (await owner.db.insert(schema.jobGrade).values({ tenantId, code, name: `Fictional ${code}` }).returning({ id: schema.jobGrade.id }))[0]!.id;
  const department = async (name: string, at = companyId) => (await owner.db.insert(schema.department).values({ tenantId, companyId: at, name }).returning({ id: schema.department.id }))[0]!.id;
  return { ...f, administratorOf, input, add, page, order, archivedNames, reorder, stepsOf, copiedOf, stored, row, place, employ, grade, department };
}
export type LeaveWorkflowListFixture = Awaited<ReturnType<typeof leaveWorkflowListFixture>>;

/** Why the list's service refused, or 'accepted'. */
export const refusalOf = async (act: () => Promise<unknown>): Promise<LeaveWorkflowProblem | 'accepted'> =>
  act().then(() => 'accepted' as const, (e: unknown) => { if (e instanceof LeaveWorkflowError) return e.code; throw e; });
