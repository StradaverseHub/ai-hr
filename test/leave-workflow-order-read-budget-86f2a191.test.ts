/** Board 86f2a191 — Leave Settings > Approval Workflow as one ordered list, at group scale (ADR 0181 read budgets; docs/SCALE-AND-RELEASE-RULES.md
 * rules 2 and 3). On the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts) with 3,000 employments, fifty
 * active workflows with up to four eligibility groups each, and twenty archived ones, for the group administrator, an administrator
 * granted all 71 companies one by one, and a one-company administrator:
 *  - the list, Add, Copy, Edit and View pages and the ten actions of app/admin/leave-config/approval-chains/actions.ts stay within
 *    BUDGETS in transactions and statements, and cost whoever has 71 companies no more statements than whoever has one;
 *  - the Employee ID search costs the same for one match and for five;
 *  - one workflow or fifty, resolving an application's approvers costs the same statements;
 *  - the statement that asks whom fifty workflows cover names public.employment and public.assignment once each, because PostgreSQL
 *    plans a table with its row security again for every place that names it, and it stays within COVERAGE when it is planned and run.
 * What each one answers is checked as well, so nothing here is measured on an empty result. Every measurement is one
 * `WORKFLOW_ORDER_BUDGET {json}` line. All names are invented.
 *
 * BUDGETS are set for the first CI measurement and are to be lowered to the measured values. They only go down. */
import { randomUUID } from 'node:crypto';
import { createElement } from 'react';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, cookies: {} as Record<string, string> }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/approval-chains' }),
  cookies: async () => ({ get: (name: string) => name in state.cookies ? { name, value: state.cookies[name] } : undefined,
    getAll: () => Object.entries(state.cookies).map(([name, value]) => ({ name, value })), has: (name: string) => name in state.cookies }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
    getFormatter: async () => ({ dateTime: (value: Date) => new Date(value).toISOString(), number: (value: number) => String(value), list: (values: string[]) => values.join(', ') }) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...await importOriginal<typeof import('next/cache')>(), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({ ...await importOriginal<typeof import('next/navigation')>(),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
  notFound: vi.fn(() => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }); }) }));
vi.mock('../lib/session', async (importOriginal) => ({ ...await importOriginal<typeof import('../lib/session')>(),
  getSession: async () => state.session, getBrowserCommandSession: async () => state.session }));

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { uuidArrayParam } from '../db/sql-arrays';
import ApprovalWorkflowPage from '../app/admin/leave-config/approval-chains/page';
import NewWorkflowPage from '../app/admin/leave-config/approval-chains/new/page';
import EditWorkflowPage from '../app/admin/leave-config/approval-chains/[id]/edit/page';
import ViewWorkflowPage from '../app/admin/leave-config/approval-chains/[id]/page';
import {
  archiveLeaveWorkflowAction, checkLeaveWorkflowArchiveAction, checkLeaveWorkflowValuesAction, deleteLeaveWorkflowAction, restoreLeaveWorkflowAction, saveLeaveWorkflowAction,
  saveLeaveWorkflowOrderAction, searchLeaveWorkflowCompaniesAction, searchLeaveWorkflowEmployeesAction, searchLeaveWorkflowValuesAction,
} from '../app/admin/leave-config/approval-chains/actions';
import { previewApprovalChain } from '../core/leave';
import type { LeaveWorkflowInput } from '../core/leave-workflow-list';
import type { LeaveWorkflowEligibility } from '../lib/leave-workflow-order';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { isIdentityStatement, observeStatements, type Captured } from './helpers/statement-observer';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { explainSteady } from './helpers/steady-explain';

type Kind = 'list' | 'form' | 'question' | 'write' | 'preview';
/** What the first CI measurement counted (focused run 52505422925), and one statement of room. */
const BUDGETS: Record<Kind, { transactions: number; statements: number }> = {
  list: { transactions: 2, statements: 6 },
  form: { transactions: 2, statements: 7 },
  question: { transactions: 1, statements: 7 },
  write: { transactions: 1, statements: 10 },
  preview: { transactions: 1, statements: 7 },
};
/** The one statement that asks whom the workflows cover: as planned and run for its own user, warm. For the few people of a search or an
 * application (measured: 27 ms, 8 ms, 366 buffers), and for everybody of the group (113 ms, 7 ms, 21,693 buffers for 3,000 employments,
 * about seven for each), which is asked only when HR archives a workflow that is for all of them. */
const COVERAGE = { few: { executionMs: 150, planningMs: 50, buffers: 1000 }, everybody: { executionMs: 500, planningMs: 50, buffers: 30_000 } };
const ACTIVE = 50, ARCHIVED = 20;
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: Persona[] = ['group', 'multi', 'single'];

let b: Base, fixture: ScaleFixture, workflowIds: string[], fallback: string, people: { id: string; code: string }[], manyAlike: string, department: string, otherDepartment: string;
const measured: Record<string, unknown> = {};
// The driver's own array-type lookup, sent once on each connection the pool newly opens: connection set-up, not work.
const driverSetUp = (text: string) => /^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 3000, events: 200 });
  const { tenantId } = b, single = fixture.singleCompanyId;
  // Everybody is placed, as in a real group. Five people of the one company have Employee IDs that begin alike and share a department.
  await owner.db.insert(schema.department).values(fixture.companyIds.map((companyId) => ({ tenantId, companyId, name: 'Fictional General' })));
  const [here, there] = await owner.db.insert(schema.department).values([{ tenantId, companyId: single, name: 'Fictional Shop Floor' }, { tenantId, companyId: b.companyId, name: 'Fictional Warehouse' }]).returning({ id: schema.department.id });
  department = here.id; otherDepartment = there.id;
  const staff = await owner.db.select({ id: schema.employment.id, code: schema.employment.employeeCode }).from(schema.employment)
    .where(and(eq(schema.employment.companyId, single), inArray(schema.employment.id, [...fixture.activeEmploymentIds]))).orderBy(asc(schema.employment.employeeCode));
  expect(staff.length, 'the one company has staff').toBeGreaterThan(25);
  people = staff.slice(0, 5).map(({ id }, i) => ({ id, code: `ZQ-70${i + 1}` }));
  for (const { id, code } of people) await owner.db.update(schema.employment).set({ employeeCode: code }).where(eq(schema.employment.id, id));
  manyAlike = staff[Math.floor(staff.length / 2)].code!.slice(0, 5);
  expect(staff.slice(5).filter(({ code }) => code!.startsWith(manyAlike)).length, 'more than five begin alike').toBeGreaterThan(5);
  await owner.db.execute(sql`insert into assignment (tenant_id, employment_id, company_id, department_id, employment_type, valid_from)
    select e.tenant_id, e.id, e.company_id, case when e.id = any(${uuidArrayParam(people.map(({ id }) => id))}) then ${department}::uuid else d.id end, 'full_time'::employment_type, e.hired_on
    from employment e join department d on d.company_id = e.company_id and d.name = 'Fictional General'
    where not exists (select 1 from assignment a where a.employment_id = e.id)`);
  const grades = await owner.db.insert(schema.jobGrade).values(Array.from({ length: 8 }, (_, i) => ({ tenantId, code: `ZG${i}`, name: `Fictional Grade ${i}` }))).returning({ id: schema.jobGrade.id });
  // Forty-nine workflows that none of these people fits, so that every one of them is asked, then one for everybody.
  const eligibility = (i: number): LeaveWorkflowEligibility => ({ groups: Array.from({ length: i % 4 + 1 }, (_, g) => ({
    departmentIds: [department], gradeIds: [grades[(i + g) % 8].id], ...(g % 2 ? { orgBranch: [`Fictional Branch ${i}`] } : { employmentTypes: ['contract'] }) })) }) as LeaveWorkflowEligibility;
  const rows = [...Array.from({ length: ACTIVE }, (_, i) => ({ active: true, i })), ...Array.from({ length: ARCHIVED }, (_, i) => ({ active: false, i: ACTIVE + i }))];
  workflowIds = (await owner.db.insert(schema.leaveApprovalTemplate).values(rows.map(({ active, i }) => ({
    tenantId, name: `Fictional Workflow ${String(i + 1).padStart(2, '0')}`, levels: ['direct_manager', 'hr_admin'], active, code: `WF-${String(i + 1).padStart(3, '0')}`, priority: active ? i + 1 : null,
    allCompanies: i % 2 === 0 || i === ACTIVE - 1, eligibility: i === ACTIVE - 1 ? {} : eligibility(i) }))).returning({ id: schema.leaveApprovalTemplate.id })).map((row) => row.id);
  fallback = workflowIds[ACTIVE - 1];
  await owner.db.insert(schema.leaveApprovalTemplateCompany).values(rows.flatMap(({ i }) => i % 2 === 0 || i === ACTIVE - 1 ? []
    : (i % 4 === 1 ? [single] : fixture.companyIds).map((companyId) => ({ templateId: workflowIds[i], companyId, tenantId }))));
  await owner.db.insert(schema.leaveApprovalWorkflowOrder).values({ tenantId });
  await owner.db.execute(sql`analyze public.employment, public.assignment, public.person, public.company, public.department, public.job_grade, public.leave_approval_template,
    public.leave_approval_template_company, public.leave_approval_workflow_order, public.app_user, public.role_assignment`);
}, 600_000);
afterAll(async () => { console.log('WORKFLOW_ORDER_BUDGET_SUMMARY ' + JSON.stringify(measured)); await closeAll(); });

const personaCtx = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });
async function measure<T>(kind: Kind, label: string, persona: Persona, work: () => Promise<T>) {
  state.session = personaCtx(persona); state.cookies = {};
  const observed = await observeStatements(work);
  const statements = observed.statements.filter((s) => !driverSetUp(s.sql));
  const row = { kind, label, persona, transactions: observed.transactions, statements: statements.length, ms: Math.round(observed.ms) };
  console.log('WORKFLOW_ORDER_BUDGET ' + JSON.stringify(row));
  measured[`${label}|${persona}`] = row;
  expect(row.transactions, `${label} ${persona} transactions`).toBeGreaterThan(0);
  expect(row.transactions, `${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[kind].transactions);
  expect(row.statements, `${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[kind].statements);
  return { result: observed.result, statements, count: row.statements };
}
/** The same work for each administrator: whoever has 71 companies pays no more statements than whoever has one. */
async function everyPersona<T>(kind: Kind, label: string, work: (persona: Persona) => Promise<T>) {
  const out = {} as Record<Persona, Awaited<ReturnType<typeof measure<T>>>>;
  for (const persona of PERSONAS) out[persona] = await measure(kind, label, persona, () => work(persona));
  for (const persona of ['group', 'multi'] as const) expect(out[persona].count, `${label} ${persona}: statements do not grow with companies`).toBeLessThanOrEqual(out.single.count);
  return out;
}
/** The props of the client islands of one name. */
function islands(tree: unknown, type: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (node: unknown) => {
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const n = node as Record<string, unknown>;
    if (n.type === type && n.props) { out.push(n.props as Record<string, unknown>); return; }
    Object.values(n).forEach(walk);
  };
  walk(tree); return out;
}
const value = <T,>(answer: { ok: true; value: T } | { ok: false; error?: string }): T => { if (!answer.ok) throw new Error(`refused: ${answer.error}`); return answer.value; };
const input = (name: string, over: Partial<LeaveWorkflowInput> = {}): LeaveWorkflowInput => ({ code: name.replace(/\W+/g, '-'), name, description: '', levels: ['direct_manager'], cc: [], allCompanies: false,
  companyIds: [fixture.singleCompanyId], eligibility: { groups: [{ departmentIds: [department] }] }, ...over });
const orderNow = async () => {
  const active = await owner.db.select({ id: schema.leaveApprovalTemplate.id }).from(schema.leaveApprovalTemplate).where(eq(schema.leaveApprovalTemplate.active, true)).orderBy(asc(schema.leaveApprovalTemplate.priority));
  const [order] = await owner.db.select({ version: schema.leaveApprovalWorkflowOrder.version }).from(schema.leaveApprovalWorkflowOrder);
  return { ids: active.map((row) => row.id), version: order.version };
};

describe('86f2a191: the pages, for 71 companies and 70 workflows', () => {
  it('the list, the empty form, a copy, Edit and View', async () => {
    const list = () => serverTreeSnapshot(createElement(ApprovalWorkflowPage, { searchParams: Promise.resolve({}) }));
    state.session = personaCtx('group'); await list(); // the first render in a worker also pays module and catalogue costs
    const lists = await everyPersona('list', 'list page', list);
    for (const persona of PERSONAS) {
      const found = islands(lists[persona].result, 'LeaveWorkflowList') as unknown as { rows: { id: string }[] }[];
      expect(found, persona).toHaveLength(1);
      expect(found[0].rows.map((row) => row.id), persona).toEqual(workflowIds);
      expect(JSON.stringify(lists[persona].result)).not.toContain('approval-rule-scopes');
      expect(islands(lists[persona].result, 'ApprovalAssignmentManager')).toEqual([]);
    }
    const formOf = (tree: unknown) => { const found = islands(tree, 'ApprovalTemplateForm') as unknown as { templateId: string | null; ordered: { code: string; reach: { eligibility: unknown } } }[]; expect(found).toHaveLength(1); return found[0]; };
    const added = await everyPersona('form', 'add page', () => serverTreeSnapshot(createElement(NewWorkflowPage, { searchParams: Promise.resolve({}) })));
    expect(formOf(added.group.result)).toMatchObject({ templateId: null, ordered: { code: 'WF-071' } });
    const copied = await everyPersona('form', 'copy page', () => serverTreeSnapshot(createElement(NewWorkflowPage, { searchParams: Promise.resolve({ copyFrom: workflowIds[1] }) })));
    expect(formOf(copied.group.result).templateId).toBeNull();
    // The second workflow is for the one company alone, so each of the three may edit it.
    const edited = await everyPersona('form', 'edit page', () => serverTreeSnapshot(createElement(EditWorkflowPage, { params: Promise.resolve({ id: workflowIds[1] }) })));
    for (const persona of PERSONAS) expect(formOf(edited[persona].result), persona).toMatchObject({ templateId: workflowIds[1], ordered: { code: 'WF-002' } });
    const viewed = await everyPersona('form', 'view page', () => serverTreeSnapshot(createElement(ViewWorkflowPage, { params: Promise.resolve({ id: workflowIds[1] }), searchParams: Promise.resolve({}) })));
    expect(JSON.stringify(viewed.single.result)).toContain('Fictional Shop Floor');
  }, 600_000);
});

describe('86f2a191: the questions of the list and the form', () => {
  it('an Employee ID costs the same for one match and for five, and is answered by the workflow for everybody', async () => {
    state.session = personaCtx('group'); await searchLeaveWorkflowEmployeesAction(people[0].code);
    const one = await everyPersona('question', 'employee search, one match', () => searchLeaveWorkflowEmployeesAction(people[0].code));
    const five = await everyPersona('question', 'employee search, five matches', () => searchLeaveWorkflowEmployeesAction('zq70'));
    for (const persona of PERSONAS) {
      expect(value(one[persona].result).employees, persona).toMatchObject([{ employeeCode: people[0].code, workflowId: fallback, leaveTypes: [] }]);
      expect(value(five[persona].result).employees.map((row) => [row.employeeCode, row.workflowId]), persona).toEqual(people.map(({ code }) => [code, fallback]));
      expect(five[persona].count, persona).toBe(one[persona].count);
      expect((await measure('question', 'employee search, more than five', persona, () => searchLeaveWorkflowEmployeesAction(manyAlike))).result).toMatchObject({ value: { tooMany: true, employees: [] } });
    }
    await coverageCost('employee search, five matches', five.group.statements, COVERAGE.few);
  }, 300_000);

  it('the companies, the values of a field, the check of the values, and the question before Archive', async () => {
    const companies = await everyPersona('question', 'company search', () => searchLeaveWorkflowCompaniesAction({ search: 'fictional', after: null }));
    expect(value(companies.single.result).rows.map((row) => row.value)).toEqual([fixture.singleCompanyId]);
    expect(value(companies.group.result).rows).toHaveLength(50);
    const reach = (persona: Persona) => ({ allCompanies: persona !== 'single', companyIds: persona === 'single' ? [fixture.singleCompanyId] : [] });
    for (const field of ['departmentIds', 'employeeIds', 'employmentTypes', 'orgBranch', 'gradeIds'] as const) {
      const values = await everyPersona('question', `value search, ${field}`, (persona) => searchLeaveWorkflowValuesAction({ ...reach(persona), field, search: field === 'departmentIds' ? 'shop' : '', after: null }));
      if (field === 'departmentIds') for (const persona of PERSONAS) expect(value(values[persona].result).rows.map((row) => row.value), persona).toEqual([department]);
      if (field === 'employeeIds') expect(value(values.group.result).rows).toHaveLength(50);
    }
    const checked = await everyPersona('question', 'values check', () => checkLeaveWorkflowValuesAction({ allCompanies: false, companyIds: [fixture.singleCompanyId], eligibility: { groups: [{ departmentIds: [department, otherDepartment] }] } }));
    for (const persona of PERSONAS) expect(value(checked[persona].result), persona).toEqual([{ group: 0, field: 'departmentIds', value: otherDepartment }]);
    // The last workflow is the only one for everybody: without it nobody of the group is covered. The one-company administrator's own covers nobody that another does not.
    const archive = await measure('question', 'archive check, everybody', 'group', () => checkLeaveWorkflowArchiveAction(fallback));
    expect(value(archive.result).uncovered).toBeGreaterThan(2500);
    const own = await measure('question', 'archive check, one company', 'single', () => checkLeaveWorkflowArchiveAction(workflowIds[1]));
    expect(value(own.result)).toEqual({ uncovered: 0 });
    await coverageCost('archive check, everybody', archive.statements, COVERAGE.everybody);
  }, 300_000);
});

describe('86f2a191: the writes', () => {
  it('add, edit, archive, restore, delete and Save Order', async () => {
    const made = {} as Record<Persona, string>;
    const add = await everyPersona('write', 'add', async (persona) => { const saved = await saveLeaveWorkflowAction(null, input(`Fictional ${persona}`)); if (saved.ok) made[persona] = saved.id; return saved; });
    for (const persona of PERSONAS) expect(add[persona].result, persona).toMatchObject({ ok: true, created: true });
    const edit = await everyPersona('write', 'edit', (persona) => saveLeaveWorkflowAction(made[persona], input(`Fictional ${persona} edited`)));
    for (const persona of PERSONAS) expect(edit[persona].result, persona).toMatchObject({ ok: true, created: false });
    // Every company of the group in one save: still one insert.
    const wide = await measure('write', 'edit to 71 companies', 'group', () => saveLeaveWorkflowAction(made.group, input('Fictional group edited', { companyIds: [...fixture.companyIds] })));
    expect(wide.result).toMatchObject({ ok: true });
    const narrow = await measure('write', 'edit back to one company', 'group', () => saveLeaveWorkflowAction(made.group, input('Fictional group edited')));
    expect(narrow.result).toMatchObject({ ok: true });
    for (const [label, act] of [['archive', archiveLeaveWorkflowAction], ['restore', restoreLeaveWorkflowAction]] as const) {
      const done = await everyPersona('write', label, (persona) => act(made[persona]));
      for (const persona of PERSONAS) expect(done[persona].result, `${label} ${persona}`).toMatchObject({ ok: true });
    }
    // Their own new workflow, now the last three, goes one place up past another of the one company's.
    const saved = await everyPersona('write', 'save order', async (persona) => {
      const { ids, version } = await orderNow(), at = ids.indexOf(made[persona]);
      return saveLeaveWorkflowOrderAction({ version, ids: [...ids.slice(0, at - 1), ids[at], ids[at - 1], ...ids.slice(at + 1)] });
    });
    for (const persona of PERSONAS) expect(saved[persona].result, persona).toMatchObject({ ok: true });
    const { ids, version } = await orderNow();
    const turned = await measure('write', 'save order, every place', 'group', () => saveLeaveWorkflowOrderAction({ version, ids: [...ids].reverse() }));
    expect(turned.result).toMatchObject({ ok: true });
    expect((await orderNow()).ids).toEqual([...ids].reverse());
    expect(await saveLeaveWorkflowOrderAction({ version: version + 1, ids })).toMatchObject({ ok: true });
    const deleted = await everyPersona('write', 'delete', (persona) => deleteLeaveWorkflowAction(made[persona]));
    for (const persona of PERSONAS) expect(deleted[persona].result, persona).toMatchObject({ ok: true });
    expect((await orderNow()).ids).toEqual(workflowIds.slice(0, ACTIVE));
  }, 300_000);
});

describe('86f2a191: an application finds its workflow among fifty', () => {
  it('with the statements it needs for one', async () => {
    const preview = () => previewApprovalChain(personaCtx('group'), { employmentId: people[0].id, leaveTypeId: b.annualLeaveTypeId, days: 1 });
    await preview();
    const fifty = await measure('preview', 'approvers among fifty workflows', 'group', preview);
    expect(fifty.result).toMatchObject({ source: 'workflow' });
    await coverageCost('approvers among fifty workflows', fifty.statements, COVERAGE.few);
    // One eligible workflow above the one for everybody.
    const [kept] = await owner.db.insert(schema.leaveApprovalTemplate).values({ tenantId: b.tenantId, name: `Fictional ${randomUUID()}`, levels: ['hr_admin'], code: 'ONE', priority: 0.5, allCompanies: true,
      eligibility: { groups: [{ departmentIds: [department] }] } }).returning({ id: schema.leaveApprovalTemplate.id });
    await owner.db.update(schema.leaveApprovalTemplate).set({ active: false, priority: null }).where(inArray(schema.leaveApprovalTemplate.id, workflowIds.slice(0, ACTIVE - 1)));
    const few = await measure('preview', 'approvers among two workflows', 'group', preview);
    expect(few.result).toMatchObject({ source: 'workflow' });
    expect(few.result!.levels.map((level) => level.kind)).toEqual(['hr_admin']);
    expect(fifty.count).toBe(few.count);
    expect(kept.id).toBeTruthy();
  }, 300_000);
});

/** The one statement of `statements` that matches employees against the groups of the workflows. */
async function coverageCost(label: string, statements: readonly Captured[], limits: { executionMs: number; planningMs: number; buffers: number }) {
  const asked = statements.filter((s) => /employment as materialized/i.test(s.sql) && /assignment as materialized/i.test(s.sql));
  expect(asked, `${label}: one coverage statement`).toHaveLength(1);
  const [statement] = asked;
  expect(statement.sql.match(/public\.employment\b/gi), `${label}: public.employment is named once`).toHaveLength(1);
  expect(statement.sql.match(/public\.assignment\b/gi), `${label}: public.assignment is named once`).toHaveLength(1);
  const identity = [...statements.slice(0, statements.indexOf(statement))].reverse().find((s) => isIdentityStatement(s.sql))!;
  const explained = await explainSteady<{ 'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number }>(identity, statement);
  const row = { label, executionMs: Math.round(explained.executionMs * 100) / 100, planningMs: Math.round(explained.planningMs * 100) / 100, textBytes: statement.sql.length,
    buffers: (explained.plan['Shared Hit Blocks'] ?? 0) + (explained.plan['Shared Read Blocks'] ?? 0) };
  console.log('WORKFLOW_ORDER_COVERAGE ' + JSON.stringify(row));
  measured[`coverage|${label}`] = row;
  expect(explained.profile).toEqual({ role: 'ai_hr_app', bypass: false, rowSecurity: 'on', jit: 'off' });
  expect(row.planningMs, `${label}: planning ms`).toBeLessThanOrEqual(limits.planningMs);
  expect(row.executionMs, `${label}: execution ms`).toBeLessThanOrEqual(limits.executionMs);
  expect(row.buffers, `${label}: shared buffers`).toBeLessThanOrEqual(limits.buffers);
}
