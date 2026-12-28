/**
 * Board 4ba2e127 (migration 10870) — who will approve, on the Request and Request on Behalf leave forms, against a real
 * database.
 *
 *  1. WHAT IS SHOWN IS WHAT IS WRITTEN. For every shape of workflow: the levels the form shows, the steps that submitting the
 *     same application writes, and a list written out by hand are the same.
 *  2. EMERGENCY LEAVE that is split, and an application too little notice turns into another type: the parts shown are the
 *     applications created, each with its own levels.
 *  3. REQUEST ON BEHALF: the chosen employee's approvers, never those of the person filling in the form.
 *  4. WHAT THE NAMES GIVE AWAY, asked of the database directly as the restricted application role: name, Employee ID and
 *     position, to the people who may apply for this employee, for people who can really be asked. Everything else: no row.
 *  5. FORGED POSTS to both server actions: every refusal is the same empty answer.
 *  6. READ COST of both actions: one read-only transaction and a fixed number of statements, however many levels there are.
 *
 * All names are invented.
 */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string) => `${namespace ? namespace + '.' : ''}${key}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }) }));
vi.mock('../lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session, getBrowserCommandSession: async () => state.session }));

import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { setAttendancePolicy } from '../core/attendance';
import { previewLeaveApprovalFlowAction } from '../app/leave/actions';
import { previewLeaveOnBehalfApprovalFlowAction } from '../app/leave/on-behalf/actions';
import { LeaveOnBehalfNotAllowedError, leaveSubmissionApprovalFlow, previewLeaveDeduction, requestLeave } from '../core/leave';
import { createApprovalTemplate, assignApprovalTemplate, setApprovalTemplateActive, setTenantDefaultTemplate } from '../core/leave-approval-template';
import { convertLeaveApprovalRules, saveLeaveApprovalRules } from '../core/leave-approval-rules';
import { leaveOverrideConsentToken } from '../core/leave-override';
import type { LeaveApprovalFlow, LeaveApprovalFlowQuestion } from '../lib/leave-approval-flow';
import { SUPERIOR_LEVEL_KINDS } from '../lib/leave-approval-kinds';
import { closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, TODAY, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { observeStatements } from './helpers/statement-observer';

let f: OutsideApproverFixture;
/** The six people above Nurul, nearest first: [0] is Marcus, [5] is above every level a workflow can ask. */
let line: Person[];
let head: Person, unitHead: Person;

/** Who the employee sees: the Employee ID and position of everybody who can be named in this file. */
const describePerson = async (who: Person, code: string, title: string | null) => {
  await owner.db.update(schema.employment).set({ employeeCode: code }).where(eq(schema.employment.id, who.employmentId));
  if (!title) return;
  const [at] = await owner.db.select({ companyId: schema.employment.companyId }).from(schema.employment).where(eq(schema.employment.id, who.employmentId));
  const [position] = await owner.db.insert(schema.position).values({ tenantId: who.ctx.tenantId, companyId: at!.companyId, title }).returning({ id: schema.position.id });
  await owner.db.update(schema.assignment).set({ positionId: position!.id }).where(eq(schema.assignment.employmentId, who.employmentId));
};

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  f = await outsideApproverFixture();
  line = [f.manager];
  for (const name of ['Bella Second', 'Chan Third', 'Devi Fourth', 'Evan Fifth', 'Farah Sixth']) {
    const next = await f.hire(name, 'manager');
    await f.line(line[line.length - 1]!, next);
    line.push(next);
  }
  head = await f.hire('Hema Head', 'manager');
  unitHead = await f.hire('Umar Unit', 'manager');
  await describePerson(f.manager, 'CHCE0103', 'Operations Manager');
  await describePerson(line[1]!, 'CHCE0080', null); // no position recorded
  const [unit] = await owner.db.insert(schema.businessUnit).values({ tenantId: f.b.tenantId, companyId: f.b.companyId, code: 'RETAIL', name: 'Retail', headEmploymentId: unitHead.employmentId }).returning({ id: schema.businessUnit.id });
  await owner.db.update(schema.department).set({ headEmploymentId: head.employmentId, businessUnitId: unit!.id }).where(eq(schema.department.id, f.b.deptA));
}, 60_000);

const question = (over: Partial<LeaveApprovalFlowQuestion> = {}): LeaveApprovalFlowQuestion =>
  ({ employmentId: f.nurul.employmentId, leaveTypeId: f.b.annualLeaveTypeId, days: 3, durationType: 'full_day', ...over });
const ask = (who: Person | SessionContext, over: Partial<LeaveApprovalFlowQuestion> = {}) => {
  state.session = 'ctx' in who ? who.ctx : who;
  return previewLeaveApprovalFlowAction(question(over));
};
const askOnBehalf = (who: Person | SessionContext, over: Partial<LeaveApprovalFlowQuestion> = {}) => {
  state.session = 'ctx' in who ? who.ctx : who;
  return previewLeaveOnBehalfApprovalFlowAction(question(over));
};
/** The answer as words: each level is the list of people or roles any one of whom is enough. */
const words = (flow: LeaveApprovalFlow | null) => flow === null || flow.state !== 'flow' ? flow : flow.parts.map((part) => ({
  ...(part.heading ? { heading: `${part.heading.leaveType}, ${part.heading.days}` } : {}),
  levels: part.levels.map((level) => level.approvers.map((a) => a.type === 'person' ? a.name : a.type === 'role' ? a.role : 'not available')),
  ...(part.skipped.length ? { skipped: part.skipped } : {}),
}));
/** The steps an application was stored with, as the same words. Who a stored kind means for Nurul is written out here. */
const storedLevels = async (leaveRequestId: string) => {
  const byKind: Record<string, string | null> = { ...Object.fromEntries(SUPERIOR_LEVEL_KINDS.map((kind, i) => [kind, line[i]!.name])),
    department_head: head.name, business_unit_head: unitHead.name };
  const names = new Map([...line, head, unitHead, f.daniel].map((who) => [who.employmentId, who.name]));
  const steps = await owner.db.select().from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, leaveRequestId)).orderBy(asc(schema.leaveApprovalStep.stepIndex));
  expect(steps.map((step) => step.stepIndex), 'numbered without a gap').toEqual(steps.map((_, i) => i));
  return steps.map((step) => [{ kind: step.approverKind!, employmentId: step.approverEmploymentId }, ...((step.approverAlternates ?? []) as (string | { kind: string; employmentId: string | null })[])
    .map((a) => (typeof a === 'string' ? { kind: a, employmentId: null } : a))].map((a) => (a.employmentId ? names.get(a.employmentId)! : byKind[a.kind] ?? a.kind)));
};
const removeLineAbove = (who: Person) => owner.db.update(schema.reportingLine).set({ supersededAt: new Date() })
  .where(and(eq(schema.reportingLine.subordinateEmploymentId, who.employmentId), isNull(schema.reportingLine.supersededAt)));
const noHeads = () => owner.db.update(schema.department).set({ headEmploymentId: null, businessUnitId: null }).where(eq(schema.department.id, f.b.deptA));
const leave = (who: Person) => owner.db.update(schema.employment).set({ terminatedOn: addDays(TODAY, -30) }).where(eq(schema.employment.id, who.employmentId));
/** Saturday is a half-day shift in the first company, 0.5 day of leave unless the leave type says a whole one (c3d7050f). */
const saturdayIsHalf = () => setAttendancePolicy(f.hr, { companyId: f.b.companyId, workStart: '09:00', workEnd: '18:00', breakMinutes: 60, lateAfter: '09:15',
  halfDayBefore: '13:00', workingDays: [1, 2, 3, 4, 5], halfWorkingDays: [6] });
const withAlternates = (kind: string, ...people: Person[]) => ({ kind, employmentId: null, alternates: people.map((who) => f.named(who)) });
const inOrder = (mode?: 'all_required') => ({ kind: 'direct_manager', employmentId: null, source: 1,
  alternates: [{ ...f.named(head), source: 2 }, { ...f.named(f.daniel), source: 2 }], sequentialSources: true, ...(mode ? { mode } : {}) });
const addType = async (code: string, over: Partial<typeof schema.leaveType.$inferInsert> = {}) => (await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code,
  name: `Fictional ${code}`, paid: code !== 'UNPAID', counting: 'calendar_days', allowNegativeBalance: true, ...over }).returning({ id: schema.leaveType.id }))[0]!.id;
/** From now on this leave type, in the first company, goes through these levels. */
const workflowFor = async (leaveTypeId: string, levels: unknown[]) => {
  const { id } = await createApprovalTemplate(f.hr, { name: `Fictional ${randomUUID().slice(0, 6)}`, description: null, levels });
  await assignApprovalTemplate(f.hr, { templateId: id, companyIds: [f.b.companyId], leaveTypeIds: [leaveTypeId] });
  return id;
};

describe('the levels shown are the steps submitting writes', () => {
  type Shape = [name: string, levels: () => unknown[], shown: string[][], skipped?: string[], arrange?: () => Promise<unknown>];
  const shapes: Shape[] = [
    ['one level, HR', () => ['hr_admin'], [['hr_admin']]],
    ['one level, a named person of another company', () => [f.named(f.daniel)], [['Daniel Lim']]],
    ['one level, the department head', () => ['department_head'], [['Hema Head']]],
    ['several levels', () => ['direct_manager', 'department_head', 'business_unit_head', 'hr_admin'], [['Marcus Manager'], ['Hema Head'], ['Umar Unit'], ['hr_admin']]],
    ['every superior up to the fifth', () => [...SUPERIOR_LEVEL_KINDS], [['Marcus Manager'], ['Bella Second'], ['Chan Third'], ['Devi Fourth'], ['Evan Fifth']]],
    ['any one of several people', () => [withAlternates('direct_manager', line[1]!, f.daniel), 'hr_admin'], [['Marcus Manager', 'Bella Second', 'Daniel Lim'], ['hr_admin']]],
    ['one of each source, in order', () => [inOrder()], [['Marcus Manager'], ['Hema Head', 'Daniel Lim']]],
    ['everyone needs to approve, in order', () => [inOrder('all_required'), 'hr_admin'], [['Marcus Manager'], ['Hema Head'], ['Daniel Lim'], ['hr_admin']]],
    ['roles', () => ['hr_manager', 'payroll', 'custom_role', 'hr_admin'], [['hr_manager'], ['payroll'], ['custom_role'], ['hr_admin']]],
    ['a level nobody holds is skipped, and the kept ones are numbered from one', () => ['department_head', 'direct_manager', 'business_unit_head', 'hr_admin'],
      [['Marcus Manager'], ['hr_admin']], ['department_head', 'business_unit_head'], noHeads],
    ['a superior level above the end of the line is skipped', () => ['direct_manager', 'manager_manager', 'third_level_manager', 'hr_admin'],
      [['Marcus Manager'], ['Bella Second'], ['hr_admin']], ['third_level_manager'], () => removeLineAbove(line[1]!)],
    ['no superior: the application goes on to HR', () => ['direct_manager', 'hr_admin'], [['hr_admin']], ['direct_manager'], () => removeLineAbove(f.nurul)],
  ];
  it.each(shapes)('%s', async (_name, levels, shown, skipped, arrange) => {
    await arrange?.();
    await f.levels(levels());
    const flow = await ask(f.nurul);
    expect(words(flow)).toEqual([{ levels: shown, ...(skipped ? { skipped } : {}) }]);
    expect(await storedLevels(await f.apply(f.nurul)), 'the steps written').toEqual(shown);
  });

  it('gives a name, an Employee ID and a position, and leaves out a position nobody recorded', async () => {
    await f.levels(['direct_manager', 'manager_manager', 'hr_admin']);
    expect(await ask(f.nurul)).toEqual({ state: 'flow', parts: [{ heading: null, skipped: [], levels: [
      { approvers: [{ type: 'person', name: 'Marcus Manager', employeeCode: 'CHCE0103', position: 'Operations Manager' }] },
      { approvers: [{ type: 'person', name: 'Bella Second', employeeCode: 'CHCE0080', position: null }] },
      { approvers: [{ type: 'role', role: 'hr_admin' }] },
    ] }] });
  });

  it('nothing set up at all: the built-in Direct Superior then HR, and with a default workflow, that one', async () => {
    expect(words(await ask(f.nurul))).toEqual([{ levels: [['Marcus Manager'], ['hr_admin']] }]);
    expect(await storedLevels(await f.apply(f.nurul))).toEqual([['Marcus Manager'], ['hr_admin']]);
    const { id } = await createApprovalTemplate(f.hr, { name: 'Fictional default', description: null, levels: ['business_unit_head', f.named(f.daniel)] });
    await setTenantDefaultTemplate(f.hr, id);
    expect(words(await ask(f.nurul))).toEqual([{ levels: [['Umar Unit'], ['Daniel Lim']] }]);
    expect(await storedLevels(await f.apply(f.nurul, 1))).toEqual([['Umar Unit'], ['Daniel Lim']]);
  });

  it.each([
    ['one Direct Superior level: that superior', ['direct_manager'], async () => undefined, [['Marcus Manager']], undefined],
    ['one Direct Superior level and no superior: HR', ['direct_manager'], () => removeLineAbove(f.nurul), [['hr_admin']], ['direct_manager']],
    ['every level skipped, with a superior: that superior', ['department_head', 'business_unit_head'], noHeads, [['Marcus Manager']], ['department_head', 'business_unit_head']],
    ['every level skipped and no superior: HR', ['department_head', 'direct_manager'], async () => { await noHeads(); await removeLineAbove(f.nurul); }, [['hr_admin']], ['department_head', 'direct_manager']],
  ] as [string, string[], () => Promise<unknown>, string[][], string[] | undefined][])('an application without steps is shown with whoever decides it: %s', async (_name, levels, arrange, shown, skipped) => {
    await arrange();
    await f.levels(levels);
    expect(words(await ask(f.nurul))).toEqual([{ levels: shown, ...(skipped ? { skipped } : {}) }]);
    expect(await storedLevels(await f.apply(f.nurul)), 'no step is written').toEqual([]);
  });

  it('an approver who left: not available where they are alone, left out where another can approve, and never named', async () => {
    await f.levels([f.named(f.daniel), withAlternates('direct_manager', f.daniel), 'hr_admin']);
    await leave(f.daniel);
    const flow = await ask(f.nurul);
    expect(words(flow)).toEqual([{ levels: [['not available'], ['Marcus Manager'], ['hr_admin']] }]);
    expect(JSON.stringify(flow)).not.toContain('Daniel');
    // The step is written all the same: a named approver is never skipped.
    expect(await storedLevels(await f.apply(f.nurul))).toEqual([['Daniel Lim'], ['Marcus Manager', 'Daniel Lim'], ['hr_admin']]);
  });

  it('priority rules: a day range, a named employee and everyone else, each as submitting routes it', async () => {
    expect((await convertLeaveApprovalRules(f.hr, { apply: true })).applied).toBe(true);
    const template = async (levels: unknown[]) => (await createApprovalTemplate(f.hr, { name: `Fictional ${randomUUID().slice(0, 6)}`, description: null, levels })).id;
    const long = await template(['direct_manager', 'manager_manager', 'hr_admin']), short = await template(['direct_manager', f.named(f.daniel)]), own = await template(['department_head']);
    const rule = (priority: number, templateId: string, over: object = {}) => ({ lineageId: null, priority, companyIds: [f.b.companyId], criteria: {}, minDays: null, maxDays: null, templateId, ...over });
    await saveLeaveApprovalRules(f.hr, { leaveTypeId: f.b.annualLeaveTypeId, basis: [], rules: [
      rule(1, own, { criteria: { employeeIds: [line[1]!.employmentId] } }), rule(2, short, { maxDays: 2 }), rule(3, long, { minDays: 3 })] });
    const LONG = [['Marcus Manager'], ['Bella Second'], ['hr_admin']], SHORT = [['Marcus Manager'], ['Daniel Lim']];
    expect(words(await ask(f.nurul))).toEqual([{ levels: LONG }]);
    expect(await storedLevels(await f.apply(f.nurul))).toEqual(LONG);
    // Fewer days: the number of days alone changes the answer. Before any date, one day is assumed.
    for (const over of [{ days: 2 }, { days: null }, { days: null, durationType: 'half_day_am' as const }, { days: null, durationType: 'hourly' as const, fromTime: '09:00', toTime: '11:00' }]) {
      expect([over, words(await ask(f.nurul, over))]).toEqual([over, [{ levels: SHORT }]]);
    }
    expect(await storedLevels(await f.apply(f.nurul, 1, { endDate: addDays(MON, 8) }))).toEqual(SHORT);
    // The rule for one named employee, asked by that employee.
    expect(words(await ask(line[1]!, { employmentId: line[1]!.employmentId }))).toEqual([{ levels: [['Hema Head']] }]);
  });

  it.each([['0.5 day, so 2.5 in all', false, 2.5, [['hr_admin']]], ['a whole day, so 3 in all', true, 3, [['Marcus Manager'], ['hr_admin']]]] as const)('a half-day shift that costs %s: the days the form counted pick the workflow submitting picks', async (_name, halfShiftFullDeduction, days, levels) => {
    await saturdayIsHalf();
    expect((await convertLeaveApprovalRules(f.hr, { apply: true })).applied).toBe(true);
    const leaveTypeId = await addType('STUDY', { counting: 'working_days', halfShiftFullDeduction });
    const template = async (kinds: string[]) => (await createApprovalTemplate(f.hr, { name: `Fictional ${randomUUID().slice(0, 6)}`, description: null, levels: kinds })).id;
    const rule = (priority: number, templateId: string, minDays: number | null) => ({ lineageId: null, priority, companyIds: [f.b.companyId], criteria: {}, minDays, maxDays: null, templateId });
    // One level of HR alone writes no steps, so the short workflow has the Department Head's in front of it, whom nobody holds.
    await noHeads();
    await saveLeaveApprovalRules(f.hr, { leaveTypeId, basis: [], rules: [rule(1, await template(['direct_manager', 'hr_admin']), 3), rule(2, await template(['department_head', 'hr_admin']), null)] });
    const span = { startDate: addDays(MON, 4), endDate: addDays(MON, 7) }; // Friday, the Saturday, Monday
    const counted = await previewLeaveDeduction(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId, ...span, durationType: 'full_day', today: APPLY_ON });
    expect(counted.days, 'what the form shows as its total').toBe(days);
    expect(words(await ask(f.nurul, { leaveTypeId, days: counted.days }))!).toMatchObject([{ levels }]);
    const filed = await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId, ...span, today: APPLY_ON });
    expect(filed.days).toBe(days);
    expect(await storedLevels(filed.leaveRequestId)).toEqual(levels);
  });

  it('a workflow switched off or changed between two looks: the next look says so, and nothing was stored', async () => {
    const id = await workflowFor(f.b.annualLeaveTypeId, ['department_head', 'hr_admin']);
    const before = await owner.db.execute<{ events: number; steps: number }>(sql`select (select count(*)::int from domain_event) as events,(select count(*)::int from leave_approval_step) as steps`);
    expect(words(await ask(f.nurul))).toEqual([{ levels: [['Hema Head'], ['hr_admin']] }]);
    expect(await owner.db.execute(sql`select (select count(*)::int from domain_event) as events,(select count(*)::int from leave_approval_step) as steps`)).toEqual(before);
    await owner.db.update(schema.leaveApprovalTemplate).set({ levels: ['hr_admin'] }).where(eq(schema.leaveApprovalTemplate.id, id));
    expect(words(await ask(f.nurul))).toEqual([{ levels: [['hr_admin']] }]);
  });
});

describe('Emergency Leave and an application filed as another leave type', () => {
  const dates = (to: number) => ({ startDate: MON, endDate: addDays(MON, to) });
  let emergency: string, unpaid: string, sick: string;
  beforeEach(async () => {
    await owner.db.update(schema.leaveType).set({ counting: 'working_days' }).where(eq(schema.leaveType.id, f.b.annualLeaveTypeId));
    unpaid = await addType('UNPAID', { name: 'Unpaid Leave' }); sick = await addType('SICK', { name: 'Medical Leave' }); emergency = await addType('EMERGENCY', { name: 'Emergency Leave' });
  });
  /** Balances of a new employee under Marcus: exactly these days of Annual and of Medical Leave. */
  const applicant = async (annual: number, medical: number) => {
    const who = await f.hire('Aina Split');
    await f.line(who, f.manager);
    await owner.db.insert(schema.leaveLedger).values([[f.b.annualLeaveTypeId, annual - 20], [sick, medical]].filter(([, days]) => days !== 0)
      .map(([leaveTypeId, days]) => ({ tenantId: f.b.tenantId, employmentId: who.employmentId, leaveTypeId: leaveTypeId as string, entryType: 'adjustment' as const, days: (days as number).toFixed(2), effectiveOn: APPLY_ON })));
    return who;
  };
  const NAMES: Record<string, string> = { ANNUAL: 'Annual Leave', SICK: 'Medical Leave', UNPAID: 'Unpaid Leave' };

  it.each([
    ['personal reasons, Annual Leave runs out', undefined, 2, 1, 2, [['Annual Leave, 1', [['Marcus Manager'], ['hr_admin']]], ['Unpaid Leave, 2', [['hr_admin'], ['Hema Head']]]]],
    ['illness, Medical Leave first', 'illness', 4, 1, 2, [['Medical Leave, 2', [['Hema Head']]], ['Annual Leave, 1', [['Marcus Manager'], ['hr_admin']]], ['Unpaid Leave, 2', [['hr_admin'], ['Hema Head']]]]],
  ] as [string, 'illness' | undefined, number, number, number, [string, string[][]][]][])('split: %s — the parts shown are the applications created', async (_name, reasonCategory, to, annual, medical, parts) => {
    await workflowFor(f.b.annualLeaveTypeId, ['direct_manager', 'hr_admin']);
    await workflowFor(sick, ['department_head']);
    await workflowFor(unpaid, ['hr_admin', 'department_head']);
    const who = await applicant(annual, medical), asked = { employmentId: who.employmentId, leaveTypeId: emergency, days: null, reasonCategory };
    expect(await ask(who, asked), 'it depends on the dates').toEqual({ state: 'dates_needed' });
    expect(words(await ask(who, { ...asked, ...dates(to) }))).toEqual(parts.map(([heading, levels]) => ({ heading, levels })));
    const { children } = await requestLeave(who.ctx, { employmentId: who.employmentId, leaveTypeId: emergency, ...dates(to), reasonCategory, unpaidConsent: true, today: APPLY_ON });
    expect(await Promise.all(children.map(async (child) => [`${NAMES[child.code]}, ${child.days}`, await storedLevels(child.id)]))).toEqual(parts);
  });

  it.each([['0.5 day: Annual Leave of 1.5 covers it', false, [['Annual Leave, 1.5', [['Marcus Manager'], ['hr_admin']]]]],
    ['a whole day: it is unpaid', true, [['Annual Leave, 1', [['Marcus Manager'], ['hr_admin']]], ['Unpaid Leave, 1', [['hr_admin'], ['Hema Head']]]]],
  ] as [string, boolean, [string, string[][]][]][])('a half-day shift that costs Annual Leave %s, on the form and as submitted', async (_name, halfShiftFullDeduction, parts) => {
    await saturdayIsHalf();
    await owner.db.update(schema.leaveType).set({ halfShiftFullDeduction }).where(eq(schema.leaveType.id, f.b.annualLeaveTypeId));
    await workflowFor(f.b.annualLeaveTypeId, ['direct_manager', 'hr_admin']);
    await workflowFor(unpaid, ['hr_admin', 'department_head']);
    const who = await applicant(1.5, 0), span = { startDate: addDays(MON, 4), endDate: addDays(MON, 5) }; // Friday and the Saturday
    expect(words(await ask(who, { employmentId: who.employmentId, leaveTypeId: emergency, days: null, ...span })))
      .toEqual(parts.map(([heading, levels]) => ({ ...(parts.length > 1 ? { heading } : {}), levels })));
    const { children } = await requestLeave(who.ctx, { employmentId: who.employmentId, leaveTypeId: emergency, ...span, unpaidConsent: true, today: APPLY_ON });
    expect(await Promise.all(children.map(async (child) => [`${NAMES[child.code]}, ${child.days}`, await storedLevels(child.id)]))).toEqual(parts);
  });

  it('split with the same approvers: shown once, without a heading', async () => {
    const who = await applicant(1, 0);
    expect(words(await ask(who, { employmentId: who.employmentId, leaveTypeId: emergency, days: null, ...dates(2) }))).toEqual([{ levels: [['Marcus Manager'], ['hr_admin']] }]);
    const { children } = await requestLeave(who.ctx, { employmentId: who.employmentId, leaveTypeId: emergency, ...dates(2), unpaidConsent: true, today: APPLY_ON });
    expect(children).toHaveLength(2);
    for (const child of children) expect(await storedLevels(child.id)).toEqual([['Marcus Manager'], ['hr_admin']]);
  });

  it('a range without a working day has nothing to show yet, and half a day of a split Emergency Leave is refused as submitting refuses it', async () => {
    const asked = { leaveTypeId: emergency, days: null };
    expect(await ask(f.nurul, { ...asked, startDate: addDays(MON, 5), endDate: addDays(MON, 6) })).toEqual({ state: 'dates_needed' });
    expect(await ask(f.nurul, { ...asked, ...dates(0), durationType: 'half_day_am' })).toBeNull();
    await expect(requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: emergency, ...dates(0), durationType: 'half_day_am', today: APPLY_ON })).rejects.toThrow();
  });

  it('with a balance source it is not split: its own workflow, before and after the dates', async () => {
    await owner.db.update(schema.leaveType).set({ balanceSourceTypeId: f.b.annualLeaveTypeId }).where(eq(schema.leaveType.id, emergency));
    await workflowFor(emergency, ['department_head', 'hr_admin']);
    for (const over of [{}, dates(2)]) expect(words(await ask(f.nurul, { leaveTypeId: emergency, reasonCategory: 'illness', ...over }))).toEqual([{ levels: [['Hema Head'], ['hr_admin']] }]);
    expect(await storedLevels(await f.apply(f.nurul, 0, { leaveTypeId: emergency, reasonCategory: 'illness' }))).toEqual([['Hema Head'], ['hr_admin']]);
  });

  it.each([['into one Emergency Leave application', true], ['into split Emergency Leave', false]])('too little notice turns it %s: the approvers of what is filed', async (_name, hasSource) => {
    await owner.db.update(schema.leaveType).set({ balanceSourceTypeId: hasSource ? f.b.annualLeaveTypeId : null }).where(eq(schema.leaveType.id, emergency));
    const planned = await addType('PLANNED', { counting: 'working_days', minAdvanceDays: 60, overrideRules: [{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true }] });
    await workflowFor(planned, ['business_unit_head', 'hr_admin']);
    await workflowFor(hasSource ? emergency : f.b.annualLeaveTypeId, ['department_head', 'hr_admin']);
    const read = async (over: Partial<LeaveApprovalFlowQuestion>) => {
      const flow = await leaveSubmissionApprovalFlow(f.nurul.ctx, { ...question({ leaveTypeId: planned, ...over }), today: APPLY_ON });
      return flow?.state === 'flow' ? words({ state: 'flow', parts: flow.parts.map((part) => ({ ...part, heading: null })) }) : flow;
    };
    // Enough notice, or no date yet: the leave type on the form.
    expect(await read({})).toEqual([{ levels: [['Umar Unit'], ['hr_admin']] }]);
    expect(await read({ startDate: addDays(APPLY_ON, 70), endDate: addDays(APPLY_ON, 70) })).toEqual([{ levels: [['Umar Unit'], ['hr_admin']] }]);
    expect(await read(dates(2))).toEqual([{ levels: [['Hema Head'], ['hr_admin']] }]);
    const id = await f.apply(f.nurul, 0, { leaveTypeId: planned, overrideConsent: [leaveOverrideConsentToken('advance_notice_not_met', 'convert_to_emergency')] });
    expect(await storedLevels(id)).toEqual([['Hema Head'], ['hr_admin']]);
  });
});

describe('Request on Behalf', () => {
  it('shows the chosen employee’s own approvers, by their superior, company and workflow, and never those of the person filling in the form', async () => {
    const hana = await f.hire('Hana Resources', 'hr_admin'), boss = await f.hire('Gopal Above Hana', 'manager'), chief = await f.hire('Lina Logistics', 'manager', 'second');
    await f.line(hana, boss);
    await f.line(f.daniel, chief);
    await f.levels(['direct_manager', 'department_head']); // the first company only; Daniel's company keeps the built-in one
    const asked = async (employmentId: string) => words(await askOnBehalf(hana, { employmentId }));
    expect(await asked(f.nurul.employmentId)).toEqual([{ levels: [['Marcus Manager'], ['Hema Head']] }]);
    expect(await asked(line[0]!.employmentId)).toEqual([{ levels: [['Bella Second'], ['Hema Head']] }]);
    expect(await asked(f.daniel.employmentId)).toEqual([{ levels: [['Lina Logistics'], ['hr_admin']] }]);
    // Nobody chosen, or the person themselves: nothing. Their own form still answers for them.
    for (const employmentId of ['', hana.employmentId]) expect(await asked(employmentId)).toBeNull();
    expect(words(await ask(hana, { employmentId: '' }))).toEqual([{ levels: [['Gopal Above Hana'], ['Hema Head']] }]);
    const { leaveRequestId } = await requestLeave(hana.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: f.b.annualLeaveTypeId, startDate: MON, endDate: addDays(MON, 2), today: APPLY_ON });
    expect(await storedLevels(leaveRequestId)).toEqual([['Marcus Manager'], ['Hema Head']]);
  });
});

describe('what the names give away', () => {
  type Row = { employment_id: string; full_name: string | null; employee_code: string | null; position_title: string | null };
  /** Straight to the function, as the application role and this login. */
  const names = (ctx: SessionContext, subject: string, approvers: string[]) => withTenant(ctx, async (tx) => {
    const [role] = await tx.execute<{ role: string }>(sql`select current_user::text as role`);
    expect(role!.role, 'the restricted role, not the owner').toBe('ai_hr_app');
    return [...await tx.execute<Row>(sql`select * from app.leave_submission_approvers(${subject}::uuid,array[${sql.join(approvers.map((id) => sql`${id}::uuid`), sql`,`)}]::uuid[])`)];
  });
  const shownNames = async (ctx: SessionContext, subject: string, approvers: string[]) => (await names(ctx, subject, approvers)).map((row) => row.full_name).sort();
  const ids = (people: Person[]) => people.map((who) => who.employmentId);

  it('name, Employee ID and position, and no other column', async () => {
    expect(await names(f.nurul.ctx, f.nurul.employmentId, [f.manager.employmentId])).toEqual([
      { employment_id: f.manager.employmentId, full_name: 'Marcus Manager', employee_code: 'CHCE0103', position_title: 'Operations Manager' }]);
    const columns = await withTenant(f.nurul.ctx, (tx) => tx.execute<{ out: string }>(sql`select pg_get_function_result('app.leave_submission_approvers(uuid,uuid[])'::regprocedure) as out`));
    expect(columns[0]!.out).toBe('TABLE(employment_id uuid, full_name text, employee_code text, position_title text)');
  });

  it('only for people who can be asked about this employee: the five superiors, the heads, and the people a workflow in use names', async () => {
    const colleague = await f.hire('Colin Colleague'), other = await f.hire('Olga Other', 'employee', 'second');
    const all = ids([...line, head, unitHead, f.daniel, colleague, other, f.nurul]);
    const ALWAYS = ['Bella Second', 'Chan Third', 'Devi Fourth', 'Evan Fifth', 'Hema Head', 'Marcus Manager', 'Umar Unit'];
    expect(await shownNames(f.nurul.ctx, f.nurul.employmentId, [...all, randomUUID()]), 'not the sixth superior, a colleague or anybody else').toEqual(ALWAYS);
    // Daniel once a workflow of this company names him, and no longer when it is switched off.
    const { id } = await createApprovalTemplate(f.hr, { name: 'Fictional named', description: null, levels: [withAlternates('direct_manager', f.daniel)] });
    expect(await shownNames(f.nurul.ctx, f.nurul.employmentId, all), 'a workflow nobody uses').toEqual(ALWAYS);
    await assignApprovalTemplate(f.hr, { templateId: id, companyIds: [f.secondCompanyId], leaveTypeIds: [f.b.annualLeaveTypeId] });
    expect(await shownNames(f.nurul.ctx, f.nurul.employmentId, all), 'a workflow of another company').toEqual(ALWAYS);
    await assignApprovalTemplate(f.hr, { templateId: id, companyIds: [f.b.companyId], leaveTypeIds: [f.b.annualLeaveTypeId] });
    expect(await shownNames(f.nurul.ctx, f.nurul.employmentId, all)).toEqual([...ALWAYS, 'Daniel Lim'].sort());
    await owner.db.update(schema.leaveApprovalPolicy).set({ active: false }).where(eq(schema.leaveApprovalPolicy.templateId, id));
    expect(await shownNames(f.nurul.ctx, f.nurul.employmentId, all)).toEqual(ALWAYS);
    await setTenantDefaultTemplate(f.hr, id);
    expect(await shownNames(f.nurul.ctx, f.nurul.employmentId, all), 'the default workflow').toEqual([...ALWAYS, 'Daniel Lim'].sort());
    await setTenantDefaultTemplate(f.hr, null);
    await setApprovalTemplateActive(f.hr, id, false);
    expect(await shownNames(f.nurul.ctx, f.nurul.employmentId, all)).toEqual(ALWAYS);
  });

  it('somebody a priority rule of this company names, and not of another company', async () => {
    await convertLeaveApprovalRules(f.hr, { apply: true });
    const { id } = await createApprovalTemplate(f.hr, { name: 'Fictional rule', description: null, levels: [f.named(f.daniel)] });
    const rule = (companyId: string) => saveLeaveApprovalRules(f.hr, { leaveTypeId: f.b.annualLeaveTypeId, basis: [], rules: [{ lineageId: null, priority: 1, companyIds: [companyId], criteria: {}, minDays: null, maxDays: null, templateId: id }] });
    await rule(f.secondCompanyId);
    expect(await shownNames(f.nurul.ctx, f.nurul.employmentId, [f.daniel.employmentId])).toEqual([]);
    await owner.db.update(schema.leaveApprovalRule).set({ companyIds: [f.b.companyId] }).where(eq(schema.leaveApprovalRule.templateId, id));
    expect(await shownNames(f.nurul.ctx, f.nurul.employmentId, [f.daniel.employmentId])).toEqual(['Daniel Lim']);
  });

  it('somebody a leave type’s own workflow names, once that column exists (board ba72bef2)', async () => {
    const { id } = await createApprovalTemplate(f.hr, { name: 'Fictional own', description: null, levels: [f.named(f.daniel)] });
    const rolledBack = new Error('rolled back');
    let seen: unknown;
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`alter table leave_type add column if not exists approval_template_id uuid`);
      await tx.execute(sql`update leave_type set approval_template_id=${id}::uuid where id=${f.b.annualLeaveTypeId}::uuid`);
      await tx.execute(sql`select set_config('app.tenant_id',${f.b.tenantId},true),set_config('app.user_id',${f.nurul.ctx.userId!},true),set_config('app.agent_principal_id','',true),set_config('app.roles','employee',true),set_config('app.grants','[]',true)`);
      seen = [...await tx.execute<Row>(sql`select full_name from app.leave_submission_approvers(${f.nurul.employmentId}::uuid,array[${f.daniel.employmentId}::uuid])`)];
      throw rolledBack;
    }).catch((error: unknown) => { if (error !== rolledBack) throw error; });
    expect(seen).toEqual([{ full_name: 'Daniel Lim' }]);
  });

  it('somebody who left, was voided or is the employee themselves is a row without a name, an Employee ID or a position', async () => {
    await f.levels([f.named(f.daniel), f.named(f.nurul)]);
    await leave(f.daniel);
    await leave(f.manager);
    await owner.db.update(schema.person).set({ voidedAt: new Date() }).where(eq(schema.person.id, head.personId));
    for (const id of [f.daniel.employmentId, f.manager.employmentId, head.employmentId, f.nurul.employmentId]) {
      expect(await names(f.nurul.ctx, f.nurul.employmentId, [id])).toEqual([{ employment_id: id, full_name: null, employee_code: null, position_title: null }]);
    }
  });

  it('nobody else gets a row: a colleague, a superior, HR of another company, another customer, a closed login, an agent, no session', async () => {
    const approvers = ids([f.manager, head]), subject = f.nurul.employmentId;
    const colleague = await f.hire('Colin Colleague'), hana = await f.hire('Hana Resources', 'hr_admin');
    const elsewhere = await seedBase(), foreign = await f.hire('Fiona Foreign', 'employee', 'first', elsewhere);
    const foreignHr: SessionContext = { ...f.hr, tenantId: elsewhere.tenantId, userId: elsewhere.adminUserId };
    const hrOf = (companyId: string): SessionContext => ({ ...hana.ctx, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId }] });
    // The two who may: the employee, and HR of their company.
    expect(await shownNames(f.nurul.ctx, subject, approvers)).toEqual(['Hema Head', 'Marcus Manager']);
    expect(await shownNames(hrOf(f.b.companyId), subject, approvers)).toEqual(['Hema Head', 'Marcus Manager']);
    for (const [who, ctx] of [['a colleague', colleague.ctx], ['the Direct Superior', f.manager.ctx], ['an approver', head.ctx], ['an employee of another company', f.daniel.ctx],
      ['HR of another company', hrOf(f.secondCompanyId)], ['an employee of another customer', foreign.ctx], ['HR of another customer', foreignHr],
      ['the employee’s login under another customer', { ...f.nurul.ctx, tenantId: elsewhere.tenantId }], ['a login that does not exist', { ...f.nurul.ctx, userId: randomUUID() }]] as [string, SessionContext][]) {
      expect([who, await names(ctx, subject, approvers)]).toEqual([who, []]);
    }
    // Another customer's employee, or one who does not exist, is the same empty answer for somebody who may ask here.
    for (const id of [foreign.employmentId, randomUUID()]) expect(await names(f.hr, id, approvers)).toEqual([]);
    await owner.db.insert(schema.aiAgentPrincipal).values({ tenantId: f.b.tenantId }).onConflictDoNothing();
    const [principal] = await owner.db.select().from(schema.aiAgentPrincipal).where(eq(schema.aiAgentPrincipal.tenantId, f.b.tenantId));
    expect(await names({ tenantId: f.b.tenantId, roles: [], agent: { principalId: principal!.id, enablements: [] } }, subject, approvers), 'an agent').toEqual([]);
    // Not even the owner of the function, without a session.
    expect([...await owner.db.execute(sql`select * from app.leave_submission_approvers(${subject}::uuid,array[${f.manager.employmentId}::uuid])`)]).toEqual([]);
    await owner.db.update(schema.appUser).set({ archivedAt: new Date() }).where(eq(schema.appUser.id, f.nurul.ctx.userId!));
    expect(await names(f.nurul.ctx, subject, approvers), 'a closed login').toEqual([]);
  });

  it('leave.apply_on_behalf decides, for a colleague the caller can see: the company’s setting before the tenant’s, a refusal before a grant', async () => {
    const approvers = [f.manager.employmentId], setting = (role: 'manager' | 'hr_admin', allowed: boolean, companyId: string | null) =>
      owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: f.b.tenantId, companyId, permissionKey: 'leave.apply_on_behalf', role, allowed });
    expect(await shownNames(f.manager.ctx, f.nurul.employmentId, approvers)).toEqual([]);
    await setting('manager', true, null);
    expect(await shownNames(f.manager.ctx, f.nurul.employmentId, approvers), 'their own report').toEqual(['Marcus Manager']);
    expect(await names(f.manager.ctx, f.daniel.employmentId, approvers), 'somebody they cannot see').toEqual([]);
    expect(await names(f.hr, f.nurul.employmentId, approvers), 'a setting for managers alone leaves HR out').toEqual([]);
    await setting('manager', false, f.b.companyId);
    expect(await shownNames(f.manager.ctx, f.nurul.employmentId, approvers), 'switched off for this company').toEqual([]);
  });

  it('a role taken away while the page was open no longer counts', async () => {
    const hana = await f.hire('Hana Resources', 'hr_admin'), approvers = [f.manager.employmentId];
    expect(await shownNames(hana.ctx, f.nurul.employmentId, approvers)).toEqual(['Marcus Manager']);
    await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId, hana.ctx.userId!));
    expect(await names(hana.ctx, f.nurul.employmentId, approvers)).toEqual([]);
  });

  it('answers for at most 500 ids, and refuses more in the same words whoever asks', async () => {
    const many = (n: number) => [f.manager.employmentId, ...Array.from({ length: n - 1 }, () => randomUUID())];
    expect(await shownNames(f.nurul.ctx, f.nurul.employmentId, many(500))).toEqual(['Marcus Manager']);
    for (const ctx of [f.nurul.ctx, f.daniel.ctx]) {
      const refused = await names(ctx, f.nurul.employmentId, many(501)).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(Error);
      expect(`${(refused as Error).message} ${((refused as Error).cause as Error | undefined)?.message ?? ''}`).toContain('Too many approvers to name at once');
    }
  });

  it('opens no door: the employee still reads nobody’s record, and only the application role may call the function', async () => {
    await names(f.nurul.ctx, f.nurul.employmentId, [f.manager.employmentId]);
    const [direct] = await withTenant(f.nurul.ctx, (tx) => tx.execute<Record<string, number>>(sql`select
      (select count(*)::int from employment where id=${f.manager.employmentId}::uuid) as employment,(select count(*)::int from person where id=${f.manager.personId}::uuid) as person`));
    expect(direct).toEqual({ employment: 0, person: 0 });
    const grants = await owner.db.execute<{ grantee: string }>(sql`select coalesce(r.rolname,'PUBLIC') as grantee from pg_proc p cross join lateral aclexplode(p.proacl) a left join pg_roles r on r.oid=a.grantee
      where p.oid='app.leave_submission_approvers(uuid,uuid[])'::regprocedure and a.privilege_type='EXECUTE' and a.grantee<>p.proowner`);
    expect([...grants]).toEqual([{ grantee: 'ai_hr_app' }]);
    const [fn] = await owner.db.execute<{ secdef: boolean; volatile: string; path: string[] }>(sql`select prosecdef as secdef,provolatile as volatile,proconfig as path from pg_proc where oid='app.leave_submission_approvers(uuid,uuid[])'::regprocedure`);
    expect(fn).toEqual({ secdef: true, volatile: 's', path: ['search_path=pg_catalog, public, pg_temp'] });
  });
});

describe('forged posts', () => {
  it('every employee the caller may not apply for is the same empty answer, on both forms, and never the caller’s own approvers', async () => {
    const colleague = await f.hire('Colin Colleague'), hana = await f.hire('Hana Resources', 'hr_admin');
    const elsewhere = await seedBase(), foreign = await f.hire('Fiona Foreign', 'employee', 'first', elsewhere);
    const scoped: SessionContext = { ...hana.ctx, grants: [{ role: 'hr_admin', companyId: f.secondCompanyId }] };
    const targets = [colleague.employmentId, f.manager.employmentId, f.daniel.employmentId, foreign.employmentId, randomUUID(), 'not-an-id', '%', ' '];
    for (const employmentId of targets) {
      expect([employmentId, await ask(f.nurul, { employmentId }), await askOnBehalf(f.nurul, { employmentId })]).toEqual([employmentId, null, null]);
    }
    for (const employmentId of [f.nurul.employmentId, foreign.employmentId, randomUUID()]) expect([employmentId, await ask(scoped, { employmentId }), await askOnBehalf(scoped, { employmentId })]).toEqual([employmentId, null, null]);
    // A superior sees the employee and may not apply for them. An employee may not use the on-behalf form for themselves.
    expect([await ask(f.manager), await askOnBehalf(f.manager), await askOnBehalf(f.nurul)]).toEqual([null, null, null]);
    // The one good question beside them, so that the empty answers mean something.
    expect(words(await ask(f.nurul))).toEqual([{ levels: [['Marcus Manager'], ['hr_admin']] }]);
    expect(words(await askOnBehalf(hana))).toEqual([{ levels: [['Marcus Manager'], ['hr_admin']] }]);
  });

  it('what it answers and what submission accepts are the same people', async () => {
    const colleague = await f.hire('Colin Colleague'), hana = await f.hire('Hana Resources', 'hr_admin');
    const scoped: SessionContext = { ...hana.ctx, grants: [{ role: 'hr_admin', companyId: f.secondCompanyId }] };
    const callers: [string, SessionContext][] = [['Nurul', f.nurul.ctx], ['Marcus', f.manager.ctx], ['Colin', colleague.ctx], ['HR', hana.ctx], ['HR of the second company', scoped], ['an administrator without an employment', f.hr]];
    const outcomes: [string, string, boolean][] = [];
    for (const [i, [who, ctx]] of callers.entries()) for (const subject of [f.nurul, f.daniel, colleague]) {
      const shown = (await ask(ctx, { employmentId: subject.employmentId })) !== null;
      const date = addDays(MON, i < 5 ? i : 7); // a weekday of its own for each caller, so no two applications overlap
      const filed = await requestLeave(ctx, { employmentId: subject.employmentId, leaveTypeId: f.b.annualLeaveTypeId, startDate: date, endDate: date, today: APPLY_ON })
        .then(() => true, (error: unknown) => { if (error instanceof LeaveOnBehalfNotAllowedError) return false; throw error; });
      expect([who, subject.name, shown]).toEqual([who, subject.name, filed]);
      outcomes.push([who, subject.name, filed]);
    }
    expect(outcomes.filter(([, , filed]) => filed).map(([who, subject]) => `${who} for ${subject}`)).toEqual(['Nurul for Nurul Aina', 'Colin for Colin Colleague',
      'HR for Nurul Aina', 'HR for Daniel Lim', 'HR for Colin Colleague', 'HR of the second company for Daniel Lim',
      'an administrator without an employment for Nurul Aina', 'an administrator without an employment for Daniel Lim', 'an administrator without an employment for Colin Colleague']);
  });

  it('a leave type that is gone or of another customer, and a question that is not one, are the empty answer', async () => {
    const elsewhere = await seedBase(), gone = await addType('GONE', { archivedAt: new Date() });
    for (const over of [{ leaveTypeId: gone }, { leaveTypeId: elsewhere.annualLeaveTypeId }, { leaveTypeId: randomUUID() }, { leaveTypeId: '' }, { durationType: 'a_week' as never }, { employmentId: { id: 1 } as never }]) {
      expect([Object.keys(over), await ask(f.nurul, over)]).toEqual([Object.keys(over), null]);
    }
    state.session = f.nurul.ctx;
    for (const posted of [null, undefined, 'text', 7]) expect(await previewLeaveApprovalFlowAction(posted as never)).toBeNull();
    // Numbers and dates that are not ones count as "not entered yet", never as an error.
    for (const over of [{ days: Number.NaN }, { days: -4 }, { days: '3' as never }, { startDate: '2026-99-99', endDate: 'soon' }]) expect(words(await ask(f.nurul, over))).toEqual([{ levels: [['Marcus Manager'], ['hr_admin']] }]);
  });

  it('a login closed while the form was open gets nothing', async () => {
    await owner.db.update(schema.appUser).set({ archivedAt: new Date() }).where(eq(schema.appUser.id, f.nurul.ctx.userId!));
    expect(await ask(f.nurul)).toBeNull();
  });
});

/** Read budgets, as measured on CI (the LEAVE_APPROVAL_FLOW_BUDGET lines). They only go down. An own application names no
 *  employment, so the first transaction finds it. */
const BUDGETS = { ownForm: { transactions: 2, statements: 14 }, onBehalf: { transactions: 1, statements: 16 }, split: { transactions: 1, statements: 37 } };

describe('read cost', () => {
  const measure = async (label: keyof typeof BUDGETS, detail: string, work: () => Promise<LeaveApprovalFlow | null>) => {
    await work(); // the first call of a process also reads what is kept for later calls
    const observed = await observeStatements(work), row = { label, detail, transactions: observed.transactions, statements: observed.statements.length, ms: Math.round(observed.ms) };
    console.info(`LEAVE_APPROVAL_FLOW_BUDGET ${JSON.stringify(row)}`);
    expect(observed.result?.state).toBe('flow');
    expect(row.transactions).toBeGreaterThan(0);
    expect(row.transactions).toBeLessThanOrEqual(BUDGETS[label].transactions);
    expect(row.statements).toBeLessThanOrEqual(BUDGETS[label].statements);
    const writesOrLocks = observed.statements.filter(({ sql: text }) => /pg_(try_)?advisory|\bfor (no key )?(update|share)\b|^\s*(insert|update|delete|lock)\b/i.test(text)).map(({ sql: text }) => text.slice(0, 200));
    expect(writesOrLocks, 'no lock of any kind, and nothing written').toEqual([]);
    return { ...row, flow: observed.result };
  };

  it('both forms: as many statements for one level as for a workflow of fourteen approvers', async () => {
    const hana = await f.hire('Hana Resources', 'hr_admin'), named: Person[] = [];
    for (let i = 0; i < 6; i++) named.push(await f.hire(`Named ${i}`, 'employee', 'second'));
    await f.levels([f.named(named[0]!)]);
    const own = await measure('ownForm', 'one level', () => ask(f.nurul, { employmentId: '' })), behalf = await measure('onBehalf', 'one level', () => askOnBehalf(hana));
    await f.levels([...SUPERIOR_LEVEL_KINDS, 'department_head', 'business_unit_head', { ...f.named(named[0]!), alternates: named.slice(1).map((who) => f.named(who)) }, 'hr_admin']);
    const ownLong = await measure('ownForm', 'nine levels', () => ask(f.nurul, { employmentId: '' })), behalfLong = await measure('onBehalf', 'nine levels', () => askOnBehalf(hana));
    expect(ownLong.flow?.state === 'flow' && ownLong.flow.parts[0]!.levels).toHaveLength(9);
    expect([ownLong.statements, behalfLong.statements], 'the levels do not change the count').toEqual([own.statements, behalf.statements]);
  });

  it('a split Emergency Leave: three parts at most, in one transaction', async () => {
    await owner.db.update(schema.leaveType).set({ counting: 'working_days' }).where(eq(schema.leaveType.id, f.b.annualLeaveTypeId));
    const unpaid = await addType('UNPAID'), sick = await addType('SICK'), emergency = await addType('EMERGENCY');
    await workflowFor(sick, ['department_head']);
    await workflowFor(unpaid, ['hr_admin']);
    await owner.db.insert(schema.leaveLedger).values([[sick, '1.00'], [f.b.annualLeaveTypeId, '-19.00']].map(([leaveTypeId, days]) => ({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId,
      leaveTypeId: leaveTypeId!, entryType: 'adjustment' as const, days: days!, effectiveOn: APPLY_ON })));
    const split = await measure('split', 'three parts', () => ask(f.nurul, { leaveTypeId: emergency, days: null, startDate: MON, endDate: addDays(MON, 4), reasonCategory: 'illness' }));
    expect(split.flow?.state === 'flow' && split.flow.parts).toHaveLength(3);
  });
});
