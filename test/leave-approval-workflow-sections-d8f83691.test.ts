/**
 * Board d8f83691 — Leave > Settings > Approval Workflow without Approval Escalation Settings, and with Assignment
 * Template only while assignments still decide who approves (ADR 2026-12-14, addendum of 23 Dec 2026).
 *
 * The real page and the real leave type read-out are rendered with the real English catalogue, so what is asserted is
 * the words an administrator reads, not message keys. On a populated tenant of three companies:
 *  1. Assignment Template shows while the tenant is not converted and has an active template assignment ANYWHERE in the
 *     tenant. A company-scoped administrator with none of their own still sees it (and sees nobody else's rows); it goes
 *     when the last assignment goes, and after the conversion. It stays when the conversion check finds a difference.
 *  2. No escalation text or control in any state, although two of the companies still have escalation switched on.
 *  3. The conversion moves nobody: for every employee of every company, every leave type and every length probed, the
 *     resolved approvers and copies are identical before and after, and so are the steps and copies real requests store.
 *  4. The leave type's own read-out has no escalation line, names a place that can change the answer, and costs the same
 *     number of statements for one company as for three.
 * All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { createElement } from 'react';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, cookies: {} as Record<string, string>, messageErrors: [] as string[] }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/approval-chains' }),
  cookies: async () => ({
    get: (name: string) => (name in state.cookies ? { name, value: state.cookies[name] } : undefined),
    getAll: () => Object.entries(state.cookies).map(([name, value]) => ({ name, value })),
    has: (name: string) => name in state.cookies,
  }),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { messagesForLocale } = await import('../i18n/catalogs');
  const messages = await messagesForLocale('en');
  return {
    getLocale: async () => 'en',
    getTranslations: async (ns?: string | { namespace?: string }) =>
      createTranslator({ locale: 'en', messages, namespace: (typeof ns === 'string' ? ns : ns?.namespace) as never,
        onError: (error) => { state.messageErrors.push(String(error)); } }),
    getFormatter: async () => ({ dateTime: (value: Date) => new Date(value).toISOString(), number: (value: number) => String(value),
      list: (values: string[]) => values.join(', ') }),
  };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import LeaveConfigApprovalChainsPage from '../app/admin/leave-config/approval-chains/page';
import LeaveConfigTypesPage from '../app/admin/leave-config/types/page';
import { LeaveTypeApprovalReadout, loadLeaveTypeApprovalReadout } from '../app/admin/leave-config/approval-readout';
import { hireEmployee, setReportingLine } from '../core/org';
import { previewLeaveTypeApproval, requestLeave } from '../core/leave';
import { createLeaveApprovalRule } from '../core/leave-approval-policy';
import { convertLeaveApprovalRules } from '../core/leave-approval-rules';
import { assignApprovalTemplate, createApprovalTemplate, listTemplateAssignments, setTenantDefaultTemplate, unassignApprovalTemplate } from '../core/leave-approval-template';
import type { LeaveCcSource } from '../lib/leave-approval-cc';
import { todayInKualaLumpur } from '../lib/hr-date';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';

const SECTION = 'Assignment Template';
const SCOPES = 'Rules with their own scope or chain';
const READ_ONLY_ABOVE = 'in the section above';
const READ_ONLY_CONVERT = 'open the leave type and use Who approves it';

let b: Base;
let admin: SessionContext;
let companyB: string, companyC: string, deptB1: string, deptC1: string;
let sick: string, study: string;

// ─────────────────────────────── fixture ───────────────────────────────

type HireOptions = Partial<Pick<Parameters<typeof hireEmployee>[1], 'businessUnitId' | 'positionId' | 'gradeId' | 'employmentType'>>;
const hire = async (name: string, companyId: string, departmentId: string, o: HireOptions = {}) =>
  (await hireEmployee(admin, {
    person: { fullName: name, primaryEmail: `d8f8_${randomUUID().slice(0, 8)}@fixture.test` },
    companyId, departmentId, employmentType: 'full_time', hiredOn: '2024-01-01', ...o,
  })).employmentId;
const reportsTo = (subordinateEmploymentId: string, managerEmploymentId: string) =>
  setReportingLine(admin, { subordinateEmploymentId, managerEmploymentId, lineType: 'administrative', validFrom: '2024-01-01' });
type Level = { kind: string; employmentId: string | null; alternates: { kind: string; employmentId: string | null }[] };
const level = (kind: string, employmentId: string | null = null, alternates: Level['alternates'] = []): Level => ({ kind, employmentId, alternates });
const template = async (name: string, levels: Level[], cc: LeaveCcSource[] = []) =>
  (await createApprovalTemplate(admin, { name, description: null, levels: levels as never, cc })).id;
const leaveTypeRow = async (code: string, name: string) =>
  (await owner.db.insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code, name, paid: true, allowNegativeBalance: true, employeeCancelApproved: true, aiSensitive: false })
    .returning({ id: schema.leaveType.id }))[0].id;

/** An HR administrator whose role covers one company only, with their own login and role row. */
async function companyAdmin(companyId: string): Promise<SessionContext> {
  const [user] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId: null })
    .returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: user.id, companyId, role: 'hr_admin' });
  return { ...(await entitledCtx(b, ['hr_admin'])), userId: user.id, grants: [{ role: 'hr_admin', companyId }] };
}

/** Escalation as a company still has it stored from before this item: no screen or service can write it any more. */
const storeEscalationOn = (companyId: string) =>
  owner.db.update(schema.company).set({ escalationEnabled: true, escalateAfterDays: 3, escalationTarget: 'specific_role', escalationTargetRole: 'hr_admin' })
    .where(eq(schema.company.id, companyId));

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  admin = { ...(await entitledCtx(b, ['hr_admin'])), grants: [{ role: 'hr_admin', companyId: null }] };
  const companies = await owner.db.insert(schema.company)
    .values([{ tenantId: b.tenantId, legalName: 'Fictional Second Sdn Bhd' }, { tenantId: b.tenantId, legalName: 'Fictional Third Sdn Bhd' }])
    .returning({ id: schema.company.id, name: schema.company.legalName });
  companyB = companies.find((c) => c.name === 'Fictional Second Sdn Bhd')!.id;
  companyC = companies.find((c) => c.name === 'Fictional Third Sdn Bhd')!.id;
  const departments = await owner.db.insert(schema.department)
    .values([{ tenantId: b.tenantId, companyId: companyB, name: 'Fictional Operations' }, { tenantId: b.tenantId, companyId: companyC, name: 'Fictional Stores' }])
    .returning({ id: schema.department.id, companyId: schema.department.companyId });
  deptB1 = departments.find((d) => d.companyId === companyB)!.id;
  deptC1 = departments.find((d) => d.companyId === companyC)!.id;
  sick = await leaveTypeRow('FSICK', 'Fictional Sick Leave');
  study = await leaveTypeRow('FSTUDY', 'Fictional Study Leave');
  await storeEscalationOn(b.companyId);
  await storeEscalationOn(companyC);
  state.session = admin;
  state.cookies = {};
  state.messageErrors = [];
});

// ─────────────────────────────── rendering ───────────────────────────────

/** The page as `who` sees it: its whole rendered tree as text, and its client islands' props by component name. */
async function renderPage(who: SessionContext) {
  state.session = who;
  state.messageErrors = [];
  const tree = await serverTreeSnapshot(createElement(LeaveConfigApprovalChainsPage, { searchParams: Promise.resolve({}) }));
  expect(state.messageErrors, 'every message resolves').toEqual([]);
  const text = JSON.stringify(tree);
  expect(text, 'non-vacuous: the page itself rendered').toContain('Approval Workflow');
  return { text, islands: (name: string) => islands(tree, name) };
}
function islands(tree: unknown, type: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (node: unknown) => {
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const n = node as Record<string, unknown>;
    if (n.type === type && n.props) { out.push(n.props as Record<string, unknown>); return; }
    Object.values(n).forEach(walk);
  };
  walk(tree);
  return out;
}
type AssignmentIsland = { assignments: { ruleId: string; companyId: string }[]; companies: { id: string }[] };
const assignmentIsland = (page: Awaited<ReturnType<typeof renderPage>>) => page.islands('ApprovalAssignmentManager') as unknown as AssignmentIsland[];

async function expectEscalationStillStored() {
  const on = await owner.db.select({ id: schema.company.id }).from(schema.company)
    .where(and(eq(schema.company.tenantId, b.tenantId), eq(schema.company.escalationEnabled, true)));
  expect(on.map((c) => c.id).sort(), 'non-vacuous: companies that have it on').toEqual([b.companyId, companyC].sort());
}

describe('d8f83691 — what the Approval Workflow page shows', () => {
  it('shows Assignment Template while assignments decide, and drops it with the last one; no escalation in any state', async () => {
    const standard = await template('Fictional Superior then HR', [level('direct_manager'), level('hr_admin')]);

    const none = await renderPage(admin);
    expect(none.text, 'no assignment: no section').not.toContain(SECTION);
    expect(assignmentIsland(none)).toEqual([]);
    expect(none.text).toContain(SCOPES);
    expect(none.text, 'the read-only list names a place that exists').toContain(READ_ONLY_CONVERT);
    expect(none.text).not.toContain(READ_ONLY_ABOVE);

    await assignApprovalTemplate(admin, { templateId: standard, companyIds: [b.companyId], leaveTypeIds: [b.annualLeaveTypeId] });
    const some = await renderPage(admin);
    expect(some.text, 'an assignment decides: the section is there').toContain(SECTION);
    expect(assignmentIsland(some)).toHaveLength(1);
    expect(assignmentIsland(some)[0].assignments.map((a) => a.companyId)).toEqual([b.companyId]);
    expect(some.text).toContain(READ_ONLY_ABOVE);
    expect(some.text).not.toContain(READ_ONLY_CONVERT);

    for (const page of [none, some]) {
      expect(page.text, 'the sentence above the templates points to the leave type').toContain('Who approves it');
      expect(page.text).toContain('"href":"/admin/leave-config/types"');
      expect(page.text, 'no escalation text or control').not.toMatch(/escalat/i);
    }
    await expectEscalationStillStored();

    const [last] = await listTemplateAssignments(admin);
    await unassignApprovalTemplate(admin, last.ruleId, last.companyId);
    expect((await renderPage(admin)).text, 'the last assignment removed: gone again').not.toContain(SECTION);
  }, 180_000);

  it('a company-scoped administrator with no assignment in view keeps the section, and sees no other company\'s row', async () => {
    const standard = await template('Fictional Superior then HR', [level('direct_manager'), level('hr_admin')]);
    await assignApprovalTemplate(admin, { templateId: standard, companyIds: [b.companyId], leaveTypeIds: [b.annualLeaveTypeId, sick] });
    const onlyC = await companyAdmin(companyC);
    const stored = await owner.db.select({ id: schema.leaveApprovalPolicy.id, companyId: schema.leaveApprovalPolicy.companyId }).from(schema.leaveApprovalPolicy)
      .where(and(eq(schema.leaveApprovalPolicy.tenantId, b.tenantId), eq(schema.leaveApprovalPolicy.active, true)));
    expect(stored.map((r) => r.companyId), 'both assignments belong to the other company').toEqual([b.companyId, b.companyId]);

    const page = await renderPage(onlyC);
    expect(page.text).toContain(SECTION);
    const [island] = assignmentIsland(page);
    expect(island.assignments, 'none in view').toEqual([]);
    expect(island.companies.map((c) => c.id)).toEqual([companyC]);
    for (const row of stored) expect(page.text, 'no other company\'s row crosses').not.toContain(row.id);
    expect(page.text).not.toContain(b.companyId);
    expect(page.text).not.toMatch(/escalat/i);

    // Non-vacuous: with nothing assigned anywhere, the same administrator has no section.
    for (const row of stored) await unassignApprovalTemplate(admin, row.id, row.companyId);
    expect((await renderPage(onlyC)).text).not.toContain(SECTION);
  }, 180_000);

  it('a rule with its own steps and no template is listed read-only, with nothing to assign above it', async () => {
    await createLeaveApprovalRule(admin, { companyId: b.companyId, ruleName: 'Fictional Own Steps', levels: ['department_head', 'hr_manager'] });
    const page = await renderPage(admin);
    expect(page.text).not.toContain(SECTION);
    expect(page.text, 'it still decides who approves, so it is still listed').toContain('Fictional Own Steps');
    expect(page.text).toContain(READ_ONLY_CONVERT);
    // And the conversion turns it into a priority rule, so nothing is left behind.
    expect(await convertLeaveApprovalRules(admin, { apply: true })).toMatchObject({ applied: true, oldRules: 1, differences: 0 });
    const converted = await renderPage(admin);
    expect(converted.text).not.toContain(SCOPES);
    expect(converted.text).not.toContain(SECTION);
  }, 180_000);

  it('a conversion check that finds a difference converts nothing, and Assignment Template stays', async () => {
    // The old ranking reads the business unit of the employee's DEPARTMENT; a priority rule reads the employee's own.
    // An employee placed in the department without the unit on their own record is matched by one and not the other.
    const [unit] = await owner.db.insert(schema.businessUnit).values({ tenantId: b.tenantId, companyId: b.companyId, code: 'FU', name: 'Fictional Unit' })
      .returning({ id: schema.businessUnit.id });
    await owner.db.update(schema.department).set({ businessUnitId: unit.id }).where(eq(schema.department.id, b.deptA));
    const staff = await hire('Fictional Unplaced Staff', b.companyId, b.deptA);
    const unitTemplate = await template('Fictional Payroll Only', [level('payroll')]);
    await createLeaveApprovalRule(admin, { companyId: b.companyId, leaveTypeId: b.annualLeaveTypeId, businessUnitId: unit.id, templateId: unitTemplate, levels: [] });
    const approvers = async () => (await previewLeaveTypeApproval(admin, { employmentId: staff, leaveTypeId: b.annualLeaveTypeId, days: 1 }))!.preview;
    const before = await approvers();
    expect(before.levels.map((l) => l.kind)).toEqual(['payroll']);

    const refused = await convertLeaveApprovalRules(admin, { apply: true });
    expect(refused.applied).toBe(false);
    expect(refused.differences).toBeGreaterThan(0);
    expect(await owner.db.select().from(schema.leaveApprovalRuleCutover)).toEqual([]);
    expect(await approvers(), 'the same approvers still decide').toEqual(before);
    const page = await renderPage(admin);
    expect(page.text).toContain(SECTION);
    expect(assignmentIsland(page)[0].assignments).toHaveLength(1);
  }, 180_000);
});

// ─────────────────────────────── routing before and after ───────────────────────────────

/** A tenant whose assignments use every kind of scope: company, leave type, days, department, business unit, position,
 *  grade group, employment type, own steps for any leave type, and the default template for what nothing covers. */
async function populate() {
  const [unit] = await owner.db.insert(schema.businessUnit).values({ tenantId: b.tenantId, companyId: b.companyId, code: 'FU', name: 'Fictional Unit' })
    .returning({ id: schema.businessUnit.id });
  await owner.db.update(schema.department).set({ businessUnitId: unit.id }).where(eq(schema.department.id, b.deptA));
  const [position] = await owner.db.insert(schema.position).values({ tenantId: b.tenantId, companyId: companyB, title: 'Fictional Supervisor' }).returning({ id: schema.position.id });
  const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: 'FG1', name: 'Fictional Grade One' }).returning({ id: schema.jobGrade.id });
  const [group] = await owner.db.insert(schema.gradeGroup).values({ tenantId: b.tenantId, name: 'Fictional Grade Group' }).returning({ id: schema.gradeGroup.id });
  await owner.db.insert(schema.gradeGroupMember).values({ tenantId: b.tenantId, gradeGroupId: group.id, gradeId: grade.id });

  const inUnit = { businessUnitId: unit.id };
  const people = {
    unitStaff: await hire('Fictional Unit Staff', b.companyId, b.deptA, inUnit),
    superior: await hire('Fictional Superior', b.companyId, b.deptA, inUnit),
    second: await hire('Fictional Second Superior', b.companyId, b.deptA, inUnit),
    head: await hire('Fictional Department Head', b.companyId, b.deptA, inUnit),
    unitHead: await hire('Fictional Unit Head', b.companyId, b.deptA, inUnit),
    otherDept: await hire('Fictional Other Department Staff', b.companyId, b.deptB),
    named: await hire('Fictional Named One', b.companyId, b.deptB),
    bNamed: await hire('Fictional Named Two', companyB, deptB1),
    bPosition: await hire('Fictional Supervisor Staff', companyB, deptB1, { positionId: position.id }),
    bGraded: await hire('Fictional Graded Staff', companyB, deptB1, { gradeId: grade.id }),
    bContract: await hire('Fictional Contract Staff', companyB, deptB1, { employmentType: 'contract' }),
    cStaff: await hire('Fictional Stores Staff', companyC, deptC1),
    cSuperior: await hire('Fictional Stores Superior', companyC, deptC1),
  };
  await reportsTo(people.unitStaff, people.superior);
  await reportsTo(people.superior, people.second);
  await reportsTo(people.bPosition, people.bNamed);
  await reportsTo(people.bGraded, people.bNamed);
  await reportsTo(people.cStaff, people.cSuperior);
  await owner.db.update(schema.department).set({ headEmploymentId: people.head }).where(eq(schema.department.id, b.deptA));
  await owner.db.update(schema.businessUnit).set({ headEmploymentId: people.unitHead }).where(eq(schema.businessUnit.id, unit.id));

  const person = (employmentId: string): LeaveCcSource => ({ kind: 'specific_employee', employmentId });
  const standard = await template('Fictional Superior then HR', [level('direct_manager'), level('hr_admin')], [{ kind: 'direct_manager' }, person(people.named)]);
  const long = await template('Fictional Long Leave', [level('direct_manager'), level('manager_manager'), level('hr_manager')], [person(people.bNamed)]);
  const byDepartment = await template('Fictional Department Head Only', [level('department_head'), level('hr_admin')]);
  const byUnit = await template('Fictional Unit Head or Named', [level('business_unit_head', null, [{ kind: 'specific_employee', employmentId: people.named }]), level('payroll')]);
  const byPosition = await template('Fictional Named Approver', [level('specific_employee', people.bNamed)], [{ kind: 'direct_manager' }]);
  const byGrade = await template('Fictional HR Manager', [level('hr_manager')]);
  const fallback = await template('Fictional Default', [level('hr_admin'), level('hr_manager')], [person(people.named)]);
  await setTenantDefaultTemplate(admin, fallback);

  await assignApprovalTemplate(admin, { templateId: standard, companyIds: [b.companyId, companyB], leaveTypeIds: [b.annualLeaveTypeId, sick] });
  await assignApprovalTemplate(admin, { templateId: long, companyIds: [b.companyId], leaveTypeIds: [b.annualLeaveTypeId], minDays: 3 });
  const rule = (p: Omit<Parameters<typeof createLeaveApprovalRule>[1], 'levels'> & { levels?: string[] }) => createLeaveApprovalRule(admin, { levels: [], ...p });
  await rule({ companyId: b.companyId, leaveTypeId: b.annualLeaveTypeId, departmentId: b.deptB, templateId: byDepartment });
  await rule({ companyId: b.companyId, leaveTypeId: sick, businessUnitId: unit.id, templateId: byUnit });
  await rule({ companyId: companyB, leaveTypeId: b.annualLeaveTypeId, positionId: position.id, templateId: byPosition });
  await rule({ companyId: companyB, leaveTypeId: sick, gradeGroupId: group.id, templateId: byGrade });
  await rule({ companyId: companyB, leaveTypeId: study, employmentType: 'contract', maxDays: 2, templateId: byPosition });
  // Its own steps, for any leave type: what Study Leave follows in the first company.
  await rule({ companyId: b.companyId, levels: ['department_head', 'hr_manager'] });
  return people;
}

const DAYS = [1, 2, 3, 5];
type Routing = Record<string, NonNullable<Awaited<ReturnType<typeof previewLeaveTypeApproval>>>>;
/** Every employee of the tenant × every leave type × every length, resolved as a submission resolves it. */
async function routingOf(employmentIds: string[], leaveTypeIds: string[]): Promise<Routing> {
  const out: Routing = {};
  for (const employmentId of employmentIds)
    for (const leaveTypeId of leaveTypeIds)
      for (const days of DAYS) out[`${employmentId}|${leaveTypeId}|${days}`] = (await previewLeaveTypeApproval(admin, { employmentId, leaveTypeId, days }))!;
  return out;
}
/** Who approves and who is copied. `source` and `ruleId` name the row that answered, which the conversion replaces. */
const peopleOf = (routing: Routing) => Object.fromEntries(Object.entries(routing).map(([key, r]) => [key, r.preview]));

describe('d8f83691 — moving to priority rules changes nobody\'s approver', () => {
  it('approvers and copies are identical for every employee, company, leave type and length, and in the requests they file', async () => {
    const people = await populate();
    const staff = await owner.db.select({ id: schema.employment.id, companyId: schema.employment.companyId }).from(schema.employment)
      .where(eq(schema.employment.tenantId, b.tenantId)).orderBy(asc(schema.employment.id));
    const types = (await owner.db.select({ id: schema.leaveType.id }).from(schema.leaveType).where(eq(schema.leaveType.tenantId, b.tenantId))).map((t) => t.id);
    expect(new Set(staff.map((e) => e.companyId)), 'every company has staff').toEqual(new Set([b.companyId, companyB, companyC]));
    expect(types).toHaveLength(3);
    const staffIds = staff.map((e) => e.id);
    const before = await routingOf(staffIds, types);
    expect(Object.keys(before)).toHaveLength(staffIds.length * types.length * DAYS.length);

    // Hand-written from the fixture, so "identical" is not two copies of one wrong answer.
    const chain = (employmentId: string, leaveTypeId: string, days: number, from: Routing) => {
      const { levels, cc } = from[`${employmentId}|${leaveTypeId}|${days}`].preview;
      return { levels: levels.map((l) => [l.kind, l.approvers.map((a) => a.person?.employmentId ?? a.droppedBecause)]), cc: cc.map((c) => c.person.employmentId) };
    };
    const annual = b.annualLeaveTypeId;
    const expected: [string, string, number, ReturnType<typeof chain>][] = [
      [people.unitStaff, annual, 1, { levels: [['direct_manager', [people.superior]], ['hr_admin', [null]]], cc: [people.superior, people.named] }],
      [people.unitStaff, annual, 5, { levels: [['direct_manager', [people.superior]], ['manager_manager', [people.second]], ['hr_manager', [null]]], cc: [people.bNamed] }],
      [people.unitStaff, sick, 1, { levels: [['business_unit_head', [people.unitHead, people.named]], ['payroll', [null]]], cc: [] }],
      [people.unitStaff, study, 1, { levels: [['department_head', [people.head]], ['hr_manager', [null]]], cc: [] }],
      [people.bPosition, annual, 1, { levels: [['specific_employee', [people.bNamed]]], cc: [people.bNamed] }],
      [people.bGraded, sick, 1, { levels: [['hr_manager', [null]]], cc: [] }],
      [people.bContract, study, 2, { levels: [['specific_employee', [people.bNamed]]], cc: [] }],
      [people.bContract, study, 3, { levels: [['hr_admin', [null]], ['hr_manager', [null]]], cc: [people.named] }],
      [people.cStaff, annual, 1, { levels: [['hr_admin', [null]], ['hr_manager', [null]]], cc: [people.named] }],
    ];
    for (const [employmentId, leaveTypeId, days, want] of expected) expect(chain(employmentId, leaveTypeId, days, before)).toEqual(want);
    expect(new Set(Object.values(before).map((r) => r.source)), 'rules and the default template both answer').toEqual(new Set(['rule', 'tenant-default']));
    const active = await owner.db.select({ id: schema.leaveApprovalPolicy.id }).from(schema.leaveApprovalPolicy)
      .where(and(eq(schema.leaveApprovalPolicy.tenantId, b.tenantId), eq(schema.leaveApprovalPolicy.active, true)));
    expect(active.length, 'four company and leave type rows, one by length, six narrower or with their own steps').toBe(11);
    expect(Object.values(before).flatMap((r) => (r.ruleId ? [r.ruleId] : [])).filter((id, i, all) => all.indexOf(id) === i).sort(),
      'every stored assignment decides for somebody').toEqual(active.map((r) => r.id).sort());

    // Real requests: each employee files one day of each leave type and four days of Annual Leave, in the first eight
    // weeks from June, so no two of one employee overlap.
    const year = todayInKualaLumpur().slice(0, 4);
    const firstMonday = new Date(Date.UTC(Number(year), 5, 1));
    while (firstMonday.getUTCDay() !== 1) firstMonday.setUTCDate(firstMonday.getUTCDate() + 1);
    const day = (week: number, offset: number) => new Date(firstMonday.getTime() + (week * 7 + offset) * 86_400_000).toISOString().slice(0, 10);
    const shapes = [...types.map((id) => ({ id, days: 1 })), { id: annual, days: 4 }];
    const file = async (phase: number) => {
      const filed: Record<string, unknown> = {};
      for (const employmentId of staffIds)
        for (const [i, shape] of shapes.entries()) {
          const week = phase * shapes.length + i;
          const { leaveRequestId } = await requestLeave(admin, { employmentId, leaveTypeId: shape.id, startDate: day(week, 0), endDate: day(week, shape.days - 1) });
          const steps = await owner.db.select({ stepIndex: schema.leaveApprovalStep.stepIndex, kind: schema.leaveApprovalStep.approverKind,
            employmentId: schema.leaveApprovalStep.approverEmploymentId, alternates: schema.leaveApprovalStep.approverAlternates })
            .from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, leaveRequestId)).orderBy(asc(schema.leaveApprovalStep.stepIndex));
          const [request] = await owner.db.select({ cc: schema.leaveRequest.approvalCc }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, leaveRequestId));
          filed[`${employmentId}|${shape.id}|${shape.days}`] = { steps, cc: request.cc };
        }
      return filed;
    };
    const filedBefore = await file(0);
    expect(filedBefore[`${people.unitStaff}|${annual}|4`]).toMatchObject({ steps: [{ kind: 'direct_manager' }, { kind: 'manager_manager' }, { kind: 'hr_manager' }],
      cc: [{ source: 'specific_employee', employmentId: people.bNamed }] });

    const check = await convertLeaveApprovalRules(admin, { apply: false });
    expect(check).toMatchObject({ applied: false, differences: 0 });
    expect(check.employmentsChecked).toBe(staffIds.length);
    expect((await renderPage(admin)).text, 'checking alone changes nothing on the page').toContain(SECTION);
    const converted = await convertLeaveApprovalRules(admin, { apply: true });
    expect(converted).toMatchObject({ applied: true, differences: 0 });

    const after = await routingOf(staffIds, types);
    expect(peopleOf(after)).toEqual(peopleOf(before));
    expect(await file(1)).toEqual(filedBefore);

    const page = await renderPage(admin);
    expect(page.text, 'converted: the leave type owns who approves').not.toContain(SECTION);
    expect(assignmentIsland(page)).toEqual([]);
    expect(page.text).not.toContain(SCOPES);
    expect(page.text, 'the templates stay').toContain('Fictional Long Leave');
    expect(page.text).toContain('"href":"/admin/leave-config/types"');
    expect(page.text).not.toMatch(/escalat/i);
    await expectEscalationStillStored();
  }, 480_000);
});

// ─────────────────────────────── the leave type's own read-out ───────────────────────────────

describe('d8f83691 — Who approves it on the leave type', () => {
  it('has no escalation line before or after the conversion, and says where the answer can be changed', async () => {
    const standard = await template('Fictional Superior then HR', [level('direct_manager'), level('hr_admin')]);
    const companies = [{ id: b.companyId, name: 'Fictional First' }, { id: companyB, name: 'Fictional Second' }, { id: companyC, name: 'Fictional Third' }];
    const readout = async () => {
      state.messageErrors = [];
      const data = await loadLeaveTypeApprovalReadout(admin, companies);
      const text = JSON.stringify(await serverTreeSnapshot(await LeaveTypeApprovalReadout({ data, leaveTypeId: b.annualLeaveTypeId })));
      expect(state.messageErrors).toEqual([]);
      for (const c of companies) expect(text, 'non-vacuous: each company is listed').toContain(c.name);
      expect(text).not.toMatch(/escalat/i);
      return text;
    };
    // Without a leave type the address is the list (a32e894e); the read-out is on the leave type's own screen.
    const typePage = async () => {
      state.session = admin;
      return JSON.stringify(await serverTreeSnapshot(createElement(LeaveConfigTypesPage, { searchParams: Promise.resolve({ leaveType: b.annualLeaveTypeId }) })));
    };

    const nothingAssigned = await readout();
    expect(nothingAssigned).toContain('to change it, move to priority rules below');
    expect(nothingAssigned).toContain('Open the approval templates');
    expect(nothingAssigned).not.toContain('Change this on Approval chain');

    await assignApprovalTemplate(admin, { templateId: standard, companyIds: [b.companyId], leaveTypeIds: [b.annualLeaveTypeId] });
    const assigned = await readout();
    expect(assigned).toContain('Flow: Fictional Superior then HR');
    expect(assigned).toContain('change it on Approval chain');
    expect(assigned).toContain('Change this on Approval chain');
    expect(assigned).not.toContain('Open the approval templates');

    const before = await typePage();
    expect(before, 'non-vacuous: the leave type page draws the read-out').toContain('leave-type-approval-chain');
    expect(before, 'the priority rules are not there yet').not.toContain('"type":"RulesEditor"');
    expect(before).not.toMatch(/escalat/i);
    expect(await convertLeaveApprovalRules(admin, { apply: true })).toMatchObject({ applied: true });
    const after = await typePage();
    expect(after, 'non-vacuous: the same screen, now with the priority rules').toContain('"type":"RulesEditor"');
    expect(after, 'after the conversion the priority rules replace it').not.toContain('leave-type-approval-chain');
    expect(after).not.toMatch(/escalat/i);
    await expectEscalationStillStored();
  }, 240_000);

  it('reads the same number of statements for one company as for three, and never the escalation settings', async () => {
    const one = [{ id: b.companyId, name: 'Fictional First' }];
    const three = [...one, { id: companyB, name: 'Fictional Second' }, { id: companyC, name: 'Fictional Third' }];
    await loadLeaveTypeApprovalReadout(admin, one); // the pool's first connections send a type lookup of their own
    const narrow = await observeStatements(() => loadLeaveTypeApprovalReadout(admin, one));
    const wide = await observeStatements(() => loadLeaveTypeApprovalReadout(admin, three));
    expect(narrow.transactions).toBeGreaterThan(0);
    expect(wide.transactions).toBe(narrow.transactions);
    expect(wide.statements.length).toBe(narrow.statements.length);
    expect(wide.statements.filter((s) => /escalat/i.test(s.sql))).toEqual([]);
  }, 120_000);
});
