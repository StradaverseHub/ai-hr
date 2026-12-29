/**
 * Board 86f2a191 (migration 11060) — moving an account from its assignments, or its priority rules, to the ordered list, against a real
 * database.
 *
 *  1. THE SAME APPROVERS AND CC PEOPLE for every employee, leave type and number of days, asked through the path a submission uses before
 *     and after: the usual shape, and shapes made by hand.
 *  2. WHAT THE LIST CANNOT SAY IS REFUSED, and so is one single difference the plan did not foresee. The report says whose leave it is.
 *  3. A dry run, a refusal and a second run write nothing.
 *  4. What was submitted keeps its approvers; the old tables stay as they were.
 *
 * All names are invented.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { updateLeaveType } from '../core/admin';
import { previewLeaveTypeApproval } from '../core/leave';
import { createLeaveApprovalRule, setLeaveApprovalPolicy, type LeaveApprovalRuleInput } from '../core/leave-approval-policy';
import { convertLeaveApprovalRules, saveLeaveApprovalRules } from '../core/leave-approval-rules';
import { createApprovalTemplate, setApprovalTemplateActive, setTenantDefaultTemplate } from '../core/leave-approval-template';
import { LeaveWorkflowConversionScopeError, convertLeaveWorkflowOrder } from '../core/leave-workflow-conversion';
import { readLeaveWorkflowPage } from '../core/leave-workflow-list';
import { conversionLines } from '../scripts/convert-leave-workflow-order';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { addDays, outsideApproverFixture, TODAY, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

let f: OutsideApproverFixture, people: Person[], medical: string;
/** The session of the operator's script. */
let operator: SessionContext;
const annual = () => f.b.annualLeaveTypeId;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  f = await outsideApproverFixture();
  operator = { tenantId: f.b.tenantId, roles: ['hr_admin'] };
  const operations = await f.hire('Omar Operations');
  await owner.db.update(schema.assignment).set({ departmentId: f.b.deptB }).where(eq(schema.assignment.employmentId, operations.employmentId));
  await f.line(operations, f.manager);
  people = [f.nurul, f.manager, f.daniel, operations];
  medical = await addType('SICK');
}, 60_000);

const addType = async (code: string, over: Partial<typeof schema.leaveType.$inferInsert> = {}) => (await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code, name: `Fictional ${code}`, paid: true,
  counting: 'calendar_days', allowNegativeBalance: true, ...over }).returning({ id: schema.leaveType.id }))[0]!.id;
const workflow = async (name: string, levels: unknown[], cc: unknown[] = []) => (await createApprovalTemplate(f.hr, { name, description: null, levels, cc })).id;
const rule = (over: Partial<LeaveApprovalRuleInput>) => createLeaveApprovalRule(f.hr, { companyId: f.b.companyId, leaveTypeId: null, levels: [], ...over });
/** The same assignment for every active leave type, as the old screen wrote it. */
const forEveryType = async (over: Partial<LeaveApprovalRuleInput>) => { for (const leaveTypeId of [annual(), medical]) await rule({ ...over, leaveTypeId }); };
const convert = (apply = true, ctx: SessionContext = operator) => convertLeaveWorkflowOrder(ctx, { apply });

/** Who approves and who is copied, for everybody, both leave types and days on both sides of the bounds used here, by the path a request takes. */
async function answers() {
  const out: Record<string, string> = {};
  for (const who of people) for (const leaveTypeId of [annual(), medical]) for (const days of [0.5, 2, 3, 6]) {
    const { preview } = (await previewLeaveTypeApproval(f.hr, { employmentId: who.employmentId, leaveTypeId, days }))!;
    out[`${who.name} | ${leaveTypeId === medical ? 'medical' : 'annual'} | ${days}`] = `${preview.levels.map((level) => level.kind).join(' > ')} | ${preview.cc.map((copied) => copied.person.name).sort().join(', ')}`;
  }
  return out;
}
/** What the feature could write, and the old tables it must not. */
const MADE = 'Created when the approval workflows became one list (86f2a191).';
const table = async (query: ReturnType<typeof sql>) => (await owner.db.execute<{ value: unknown }>(query))[0]!.value;
const written = () => table(sql`select jsonb_build_object('workflows',(select jsonb_agg(to_jsonb(t) order by t.id) from leave_approval_template t),
  'companies',(select count(*) from leave_approval_template_company),'orders',(select count(*) from leave_approval_workflow_order),'uses',(select count(*) from leave_workflow_use),'events',(select count(*) from domain_event)) as value`);
const old = () => table(sql`select jsonb_build_object('assignments',(select jsonb_agg(to_jsonb(p) order by p.id) from leave_approval_policy p),'rules',(select jsonb_agg(to_jsonb(r) order by r.id) from leave_approval_rule r),
  'defaults',(select jsonb_agg(jsonb_build_array(t.id, t.is_tenant_default, t.active, t.levels, t.cc) order by t.id) from leave_approval_template t where t.description is distinct from ${MADE})) as value`);
/** One line per workflow of the page, first to last, the archived ones after. */
const list = async () => {
  const page = await readLeaveWorkflowPage(f.hr);
  if (!page.inUse) throw new Error('not converted');
  return page.workflows.map((w) => `${w.place ?? 'archived'} ${w.code} ${w.name}: ${w.allCompanies ? 'all' : w.companies.map((c) => c.name.split(' ')[1]).join('+') || 'none'} ${JSON.stringify(w.eligibility)}${w.behind.length ? ` behind ${w.behind.join()}` : ''}`);
};

/** The dry run says ready and writes nothing; the real run changes nobody's approvers; the third changes nothing. */
async function convertsUnchanged() {
  const before = await answers(), stored = await written(), kept = await old();
  const dry = await convert(false);
  expect(dry.problems).toEqual([]);
  expect(dry).toMatchObject({ outcome: 'ready', counts: { differences: 0 }, employmentIds: [], examples: [] });
  expect(await written(), 'the dry run wrote nothing').toEqual(stored);
  const report = await convert();
  expect(report).toEqual({ ...dry, outcome: 'converted', workflows: report.workflows, created: report.created });
  expect(report.workflows.map(({ id: _id, ...line }) => line)).toEqual(dry.workflows.map(({ id: _id, ...line }) => line));
  expect(report.counts.employees).toBe(people.length);
  expect(await answers()).toEqual(before);
  expect(await old(), 'the assignments, rules and the organisation default are as they were').toEqual(kept);
  const after = await written();
  expect(await convert()).toMatchObject({ outcome: 'alreadyConverted' });
  expect(await convert(false)).toMatchObject({ outcome: 'alreadyConverted' });
  expect(await written(), 'a second run changes nothing').toEqual(after);
  return { before, report };
}
async function refused(kind: string | null, who: Person[]) {
  const before = await answers(), stored = await written();
  for (const apply of [false, true]) {
    const report = await convert(apply);
    expect(report.outcome).toBe('refused');
    if (kind) expect(report.problems.map((p) => p.kind)).toContain(kind);
    else expect(report.problems).toEqual([]);
    expect(report.employmentIds).toEqual(who.map((p) => p.employmentId).sort());
    expect(conversionLines(report).join('\n')).toContain('REFUSED. Nothing was written.');
  }
  expect(await written()).toEqual(stored);
  expect(await answers(), 'today’s lookups still decide').toEqual(before);
  expect((await readLeaveWorkflowPage(f.hr)).inUse).toBe(false);
}

describe('an account whose approvers stay the same', () => {
  it('every assignment of an active leave type uses the default, the others belong to archived leave types (the usual shape)', async () => {
    const standard = await workflow('Standard Leave Approval', ['direct_manager', 'hr_admin'], [{ kind: 'direct_manager' }]);
    await setTenantDefaultTemplate(f.hr, standard);
    const special = await workflow('Special Approval', ['department_head', 'payroll']), inactive = await workflow('Old Approval', ['hr_admin']);
    await setApprovalTemplateActive(f.hr, inactive, false);
    for (const companyId of [f.b.companyId, f.secondCompanyId]) await forEveryType({ companyId, templateId: standard });
    const retired = await addType('RETIRED');
    await rule({ leaveTypeId: retired, templateId: special });
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date() }).where(eq(schema.leaveType.id, retired));
    const waiting = await f.apply(f.nurul), steps = await table(sql`select jsonb_agg(to_jsonb(s) order by s.step_index) as value from leave_approval_step s where s.leave_request_id = ${waiting}::uuid`);

    const { before, report } = await convertsUnchanged();
    expect(before['Nurul Aina | annual | 0.5'], 'non-vacuous').toBe('direct_manager > hr_admin | Marcus Manager');
    expect(await list()).toEqual(['1 WF-001 Standard Leave Approval: all {}', '2 WF-002 Special Approval: all {} behind Standard Leave Approval', 'archived WF-003 Old Approval: none {}']);
    expect(report.counts).toMatchObject({ companies: 2, activeWorkflows: 2, inactiveWorkflows: 1, rules: 5, rulesNamingALeaveType: 5, rulesNamingDays: 0, rulesWithConditions: 0, unreachableRules: 5, leaveTypes: 2 });
    expect(report.counts.cases).toBe(people.length * 2 * report.days.length);
    expect(await table(sql`select jsonb_agg(to_jsonb(s) order by s.step_index) as value from leave_approval_step s where s.leave_request_id = ${waiting}::uuid`)).toEqual(steps);
    const [order] = await owner.db.select().from(schema.leaveApprovalWorkflowOrder);
    expect(order).toMatchObject({ version: 1, report: { startedBy: 'conversion', source: 'assignments', counts: { differences: 0 } } });
    expect((await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.eventType, 'leave-approval-workflow-order.started')))).toHaveLength(1);
    // What decided applications is kept for good; what never did can be deleted.
    expect((await owner.db.select({ id: schema.leaveWorkflowUse.templateId }).from(schema.leaveWorkflowUse)).map((u) => u.id)).toEqual([standard]);
  });

  it('a department, a company, a grade group and steps written into an assignment become workflows above the default', async () => {
    const [senior] = await owner.db.insert(schema.jobGrade).values({ tenantId: f.b.tenantId, code: 'S1', name: 'Fictional Senior' }).returning({ id: schema.jobGrade.id });
    const [band] = await owner.db.insert(schema.gradeGroup).values({ tenantId: f.b.tenantId, name: 'Fictional Seniors' }).returning({ id: schema.gradeGroup.id });
    await owner.db.insert(schema.gradeGroupMember).values({ tenantId: f.b.tenantId, gradeGroupId: band!.id, gradeId: senior!.id });
    await owner.db.update(schema.employment).set({ gradeId: senior!.id }).where(eq(schema.employment.id, f.manager.employmentId));
    await setTenantDefaultTemplate(f.hr, await workflow('Standard', ['direct_manager', 'hr_admin']));
    const finance = await workflow('Finance', ['department_head', 'hr_admin'], [f.named(f.daniel)]), seniors = await workflow('Seniors', ['hr_manager', 'payroll']);
    await forEveryType({ departmentId: f.b.deptA, templateId: finance });
    await forEveryType({ gradeGroupId: band!.id, templateId: seniors });
    await forEveryType({ companyId: f.secondCompanyId, levels: ['hr_admin', 'payroll'] });
    const { before, report } = await convertsUnchanged();
    expect(new Set(Object.values(before)).size, 'non-vacuous: four different answers').toBe(4);
    const lines = await list();
    expect(lines).toHaveLength(4);
    expect(lines.at(-1)).toMatch(/^4 WF-004 Standard: all \{\}$/);
    expect(lines.some((line) => line.endsWith(`Seniors: Retail ${JSON.stringify({ gradeIds: [senior!.id] })}`)), lines.join('\n')).toBe(true);
    expect(lines.some((line) => line.endsWith(`Finance: Retail ${JSON.stringify({ departmentIds: [f.b.deptA] })}`)), lines.join('\n')).toBe(true);
    expect(lines.some((line) => / hr admin → payroll: Logistics \{\}$/.test(line)), lines.join('\n')).toBe(true);
    expect(report).toMatchObject({ created: [{ name: 'hr admin → payroll' }], counts: { gradeGroupsWrittenAsGrades: 2, rulesWithConditions: 4 } });
  });

  it('without an organisation default the built-in steps become a workflow above the unused ones', async () => {
    await workflow('Never assigned', ['hr_admin', 'payroll']);
    const { report } = await convertsUnchanged();
    expect(await list()).toEqual(['1 WF-001 Direct Superior, then HR: all {}', '2 WF-002 Never assigned: all {} behind Direct Superior, then HR']);
    expect(report.created).toHaveLength(1);
  });

  it('a leave type’s own workflow keeps deciding for it', async () => {
    await setTenantDefaultTemplate(f.hr, await workflow('Standard', ['direct_manager', 'hr_admin']));
    const own = await workflow('Medical Approval', ['hr_admin', 'payroll'], [f.named(f.daniel)]);
    await updateLeaveType(f.hr, { id: medical, name: 'Fictional SICK', approvalTemplateId: own });
    const { before } = await convertsUnchanged();
    expect(before['Nurul Aina | medical | 2']).toBe('hr_admin > payroll | Daniel Lim');
    expect(await list()).toEqual(['1 WF-001 Standard: all {}', '2 WF-002 Medical Approval: all {} behind Standard']);
  });

  it('an account that moved to priority rules is converted from them', async () => {
    await setTenantDefaultTemplate(f.hr, await workflow('Standard', ['direct_manager', 'hr_admin']));
    expect((await convertLeaveApprovalRules(f.hr, { apply: true })).applied).toBe(true);
    const nurulOnly = await workflow('Only Nurul', ['hr_manager', 'hr_admin']), retail = await workflow('Retail', ['department_head', 'payroll'], [{ kind: 'direct_manager' }]);
    for (const leaveTypeId of [annual(), medical]) await saveLeaveApprovalRules(f.hr, { leaveTypeId, basis: [], rules: [
      { lineageId: null, priority: 1, companyIds: [f.b.companyId], criteria: { employeeIds: [f.nurul.employmentId] }, minDays: null, maxDays: null, templateId: nurulOnly },
      { lineageId: null, priority: 2, companyIds: [f.b.companyId], criteria: {}, minDays: null, maxDays: null, templateId: retail },
    ] });
    const { report } = await convertsUnchanged();
    expect(report).toMatchObject({ source: 'rules', counts: { rules: 4 } });
    expect(await list()).toEqual([`1 WF-001 Only Nurul: Retail ${JSON.stringify({ employeeIds: [f.nurul.employmentId] })}`, '2 WF-002 Retail: Retail {}', '3 WF-003 Standard: all {}']);
  });

  it('an account without a workflow gets an empty list', async () => {
    const { report } = await convertsUnchanged();
    expect([report.workflows, await list()]).toEqual([[], []]);
  });
});

describe('an account that is refused', () => {
  beforeEach(async () => { await setTenantDefaultTemplate(f.hr, await workflow('Standard', ['direct_manager', 'hr_admin'])); });

  it('another workflow for one leave type: names the employees it reaches', async () => {
    await rule({ leaveTypeId: medical, templateId: await workflow('Medical', ['hr_admin', 'payroll']) });
    await refused('leaveType', people.filter((who) => who !== f.daniel));
  });

  it('a number of days', async () => {
    await forEveryType({ minDays: 3, templateId: await workflow('Long leave', ['department_head', 'hr_admin', 'payroll']) });
    await refused('days', people.filter((who) => who !== f.daniel));
  });

  it('a rule for half a day more than another: whole days alone would not have shown it', async () => {
    await forEveryType({ companyId: f.secondCompanyId, maxDays: 2, templateId: await workflow('Short leave', ['direct_manager']) });
    await refused('days', [f.daniel]);
  });

  it('an order that is not the same in both companies', async () => {
    const [a, b] = [await workflow('A', ['hr_manager', 'payroll']), await workflow('B', ['payroll', 'hr_admin'])];
    await forEveryType({ departmentId: f.b.deptA, templateId: a });
    await forEveryType({ templateId: b });
    await forEveryType({ companyId: f.secondCompanyId, departmentId: f.secondDepartmentId, templateId: b });
    await forEveryType({ companyId: f.secondCompanyId, templateId: a });
    const report = await convert(false);
    expect(report.outcome).toBe('refused');
    expect(report.problems.map((p) => p.kind)).toContain('order');
  });

  it('one employee whose approver would change, though every rule can be said in a list', async () => {
    // Nurul moves to Operations tomorrow. Today's lookup reads the open placement, so it sends them to Operations already; the list reads today's.
    await owner.db.update(schema.assignment).set({ validTo: TODAY }).where(and(eq(schema.assignment.employmentId, f.nurul.employmentId), isNull(schema.assignment.validTo)));
    await owner.db.insert(schema.assignment).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, departmentId: f.b.deptB, employmentType: 'full_time', validFrom: addDays(TODAY, 1) });
    await forEveryType({ departmentId: f.b.deptB, templateId: await workflow('Operations', ['department_head', 'payroll']) });
    await refused(null, [f.nurul]);
    const report = await convert(false);
    expect(report.counts.differences).toBe(2 * report.days.length);
    expect(report.examples[0]).toMatchObject({ employmentId: f.nurul.employmentId, companyId: f.b.companyId });
    expect(report.examples[0].before).not.toBe(report.examples[0].after);
    // The day after, it converts.
    await owner.db.update(schema.assignment).set({ validTo: addDays(TODAY, -1) }).where(and(eq(schema.assignment.employmentId, f.nurul.employmentId), eq(schema.assignment.departmentId, f.b.deptA)));
    await owner.db.update(schema.assignment).set({ validFrom: TODAY }).where(and(eq(schema.assignment.employmentId, f.nurul.employmentId), eq(schema.assignment.departmentId, f.b.deptB)));
    expect((await convert()).outcome).toBe('converted');
  });
});

describe('who may convert, and when', () => {
  it('only an administrator of every company; a dry run is refused in the same way', async () => {
    await setLeaveApprovalPolicy(f.hr, { companyId: f.b.companyId, levels: ['department_head', 'hr_manager'] });
    const stored = await written();
    for (const ctx of [{ ...f.hr, grants: [{ role: 'hr_admin' as const, companyId: f.b.companyId }] }, f.nurul.ctx]) for (const apply of [false, true]) {
      await expect(convert(apply, ctx)).rejects.toThrow();
    }
    await expect(convert(false, { ...f.hr, grants: [{ role: 'hr_admin', companyId: f.b.companyId }] })).rejects.toBeInstanceOf(LeaveWorkflowConversionScopeError);
    expect(await written()).toEqual(stored);
  });

  it('one account only, and once when two operators run it together', async () => {
    await setTenantDefaultTemplate(f.hr, await workflow('Standard', ['direct_manager', 'hr_admin']));
    const other = await outsideApproverFixture();
    await createApprovalTemplate(other.hr, { name: 'Elsewhere', levels: ['hr_admin'] });
    const both = await Promise.all([convert(), convert()]);
    expect(both.map((r) => r.outcome).sort()).toEqual(['alreadyConverted', 'converted']);
    expect(await owner.db.select({ id: schema.leaveApprovalWorkflowOrder.tenantId }).from(schema.leaveApprovalWorkflowOrder)).toEqual([{ id: f.b.tenantId }]);
    expect((await readLeaveWorkflowPage(other.hr)).inUse).toBe(false);
  });
});
