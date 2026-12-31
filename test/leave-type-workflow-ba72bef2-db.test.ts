/**
 * Board ba72bef2 (migration 10880) — the approval workflow a leave type chooses for itself, against a real database.
 *
 *  1. EVERY PATH FOLLOWS IT: an application by the employee, on behalf, from the phone and from the assistant, an edit, a
 *     resubmission, the previews and the leave form's approval flow; its steps and its CC people. What was already submitted keeps
 *     its approvers byte for byte.
 *  2. NO CHOICE CHANGES NOTHING: for every kind of assignment, the steps and the CC people written out by hand, before a choice
 *     and again after one is cleared. An employee the workflow does not cover, and a workflow that is no longer available, are the
 *     same case.
 *  3. IT CAN ONLY CHOOSE: a typed name, an unknown id, another customer's id, an inactive workflow and one without levels are
 *     refused by the service and store nothing, whichever way they are posted.
 *  4. WHO: an administrator of every company. Others are refused, and their other changes still save.
 *  5. A CHOSEN WORKFLOW STAYS: it is not made inactive and not deleted, also when both happen at the same moment.
 *  6. Duplicate, per-date approval, Emergency Leave parts and Replacement Leave.
 *  7. THE CONFIRMATION says, by company, exactly what requests then do.
 *
 * All names are invented.
 */
import { asc, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  session: undefined as unknown,
  /** Board 86f2a191 will answer this from the workflow itself; here a test may say whom it covers. Undefined: the real answer. */
  covers: undefined as undefined | ((employee: { companyId: string }) => boolean),
}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }) }));
vi.mock('../lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session, getBrowserCommandSession: async () => state.session }));
vi.mock('../core/leave-workflow-coverage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../core/leave-workflow-coverage')>();
  return { ...actual, leaveWorkflowCoversEmployee: (workflow: { id: string }, employee: { companyId: string }) =>
    state.covers ? state.covers(employee) : actual.leaveWorkflowCoversEmployee(workflow, employee) };
});

import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { updateLeaveTypeAction, saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { deleteApprovalTemplateAction, setApprovalTemplateActiveAction } from '../app/admin/leave-approval/actions';
import { checkLeaveTypeWorkflowAction } from '../app/admin/leave-config/types/leave-type-check-actions';
import { duplicateLeaveType, updateLeaveType } from '../core/admin';
import {
  decideLeave, decideLeaveDate, editLeaveRequest, leaveSubmissionApprovalFlow, previewApprovalChain, previewLeaveTypeApproval, requestLeave,
} from '../core/leave';
import { createLeaveApprovalRule, setLeaveApprovalPolicy, type LeaveApprovalRuleInput } from '../core/leave-approval-policy';
import { convertLeaveApprovalRules, saveLeaveApprovalRules } from '../core/leave-approval-rules';
import {
  assignApprovalTemplate, deleteApprovalTemplate, listApprovalTemplates, setApprovalTemplateActive, setTenantDefaultTemplate, updateApprovalTemplate,
} from '../core/leave-approval-template';
import { lockLeaveDependencyConfigurationTx } from '../core/leave-dependency-lock';
import { LeaveTypeWorkflowError, LeaveWorkflowChosenError, type LeaveTypeWorkflowRefusal } from '../core/leave-type-workflow';
import { previewLeaveTypeWorkflowChange } from '../core/leave-type-workflow-change';
import { submitMobileLeave } from '../core/mobile-leave-command';
import { APPLY_STEPS } from '../packs/leave/changes';
import { resubmitLeave } from '../packs/leave/service';
import { adminCtx, closeAll, latestEventPayload, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { createStoredTemplate } from './helpers/older-approval-sources';
import { buildWorld, credit, FRAME } from './helpers/follow-rl-credit';
import { addDays, APPLY_ON, MON, outsideApproverFixture, TODAY, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

/** What the leave type chooses, and what an employee without any assignment follows. */
const OWN = ['department_head', 'hr_admin'], BUILT_IN = ['direct_manager', 'hr_admin'];
let f: OutsideApproverFixture;
let head: Person;
const annual = () => f.b.annualLeaveTypeId;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  state.covers = undefined;
  await resetDb();
  f = await outsideApproverFixture();
  state.session = f.hr;
  head = await f.hire('Hema Head', 'manager');
  await owner.db.update(schema.department).set({ headEmploymentId: head.employmentId }).where(eq(schema.department.id, f.b.deptA));
}, 60_000);

const companyAdmin = (companyId = f.b.companyId): SessionContext => ({ ...f.hr, grants: [{ role: 'hr_admin', companyId }] });
const workflow = async (levels: unknown[] = OWN, cc: unknown[] = [], name = `Fictional ${randomUUID().slice(0, 6)}`) =>
  (await createStoredTemplate(f.hr, { name, description: null, levels, cc })).id;
const typeRow = async (id = annual()) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!;
/** The choice as the screen's service saves it; null clears it. */
const choose = async (approvalTemplateId: string | null, leaveTypeId = annual(), ctx: SessionContext = f.hr) =>
  updateLeaveType(ctx, { id: leaveTypeId, name: (await typeRow(leaveTypeId)).name, approvalTemplateId });
const chosenOf = async (id = annual()) => (await typeRow(id)).approvalTemplateId;
const addType = async (code: string, over: Partial<typeof schema.leaveType.$inferInsert> = {}) => (await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code,
  name: `Fictional ${code}`, paid: code !== 'UNPAID', counting: 'calendar_days', allowNegativeBalance: true, ...over }).returning({ id: schema.leaveType.id }))[0]!.id;
/** The steps an application was stored with, and the people it copies. */
const stepsOf = async (leaveRequestId: string) => (await owner.db.select({ kind: schema.leaveApprovalStep.approverKind }).from(schema.leaveApprovalStep)
  .where(eq(schema.leaveApprovalStep.leaveRequestId, leaveRequestId)).orderBy(asc(schema.leaveApprovalStep.stepIndex))).map((step) => step.kind);
const copiedOf = async (leaveRequestId: string) => ((await owner.db.select({ cc: schema.leaveRequest.approvalCc }).from(schema.leaveRequest)
  .where(eq(schema.leaveRequest.id, leaveRequestId)))[0]!.cc as { employmentId: string }[] | null ?? []).map((c) => c.employmentId).sort();
/** Every stored byte of what an application was given when it was submitted. */
const stored = async (id: string) => (await owner.db.execute<{ value: unknown }>(sql`select jsonb_build_object(
  'row',(select to_jsonb(r) from leave_request r where r.id=${id}::uuid),
  'steps',(select jsonb_agg(to_jsonb(s) order by s.step_index) from leave_approval_step s where s.leave_request_id=${id}::uuid),
  'dates',(select jsonb_agg(to_jsonb(d) order by d.leave_date) from leave_request_date d where d.leave_request_id=${id}::uuid)) as value`))[0]!.value;
const week = (n: number) => ({ startDate: addDays(MON, 7 * n), endDate: addDays(MON, 7 * n + 2) });
/** The phone and the assistant judge on the real day, so their leave is for the two latest weekdays. */
const weekdays = (() => {
  const found: string[] = [];
  for (let day = TODAY; found.length < 2; day = addDays(day, -1)) if (![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())) found.push(day);
  return found;
})();

describe('every path follows the leave type’s own workflow', () => {
  type Path = (nurul: Person) => Promise<string>;
  /** `start` makes what the path needs before the workflow is chosen; it returns what to do after. */
  const paths: [name: string, start: () => Promise<Path>][] = [
    ['the employee applies', async () => (who) => f.apply(who)],
    ['HR applies on behalf', async () => async (who) => (await requestLeave(f.hr, { employmentId: who.employmentId, leaveTypeId: annual(), ...week(0), today: APPLY_ON })).leaveRequestId],
    ['a waiting application is edited', async () => {
      const id = await f.apply(f.nurul);
      expect(await stepsOf(id)).toEqual(BUILT_IN);
      return async (who) => (await editLeaveRequest(who.ctx, { leaveRequestId: id, leaveTypeId: annual(), ...week(1), reason: 'New dates', today: APPLY_ON })).leaveRequestId;
    }],
    ['a rejected application is resubmitted', async () => {
      const id = await f.apply(f.nurul);
      await decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'rejected', rejectReason: 'Stock count' });
      return async (who) => (await resubmitLeave(who.ctx, { originalId: id, leaveTypeId: annual(), ...week(1), reason: 'New dates', attachment: 'none', today: APPLY_ON })).leaveRequestId;
    }],
    ['from the phone', async () => async (who) => {
      const sent = await submitMobileLeave(who.ctx, who.employmentId, { requestId: randomUUID(), leaveTypeId: annual(), startDate: weekdays[0], endDate: weekdays[0], durationType: 'full_day' } as Parameters<typeof submitMobileLeave>[2]);
      return (sent as { id: string }).id;
    }],
    ['through the assistant', async () => async (who) => withTenant(who.ctx, async (tx) => {
      const input = { employmentId: who.employmentId, leaveTypeId: annual(), startDate: weekdays[1]!, endDate: weekdays[1]! };
      await APPLY_STEPS.lock(tx, who.ctx, input);
      return (await APPLY_STEPS.commit(tx, who.ctx, input, { review: { days: 1 } } as Parameters<typeof APPLY_STEPS.commit>[3])).targetId as string;
    })],
  ];
  it.each(paths)('%s', async (_name, start) => {
    await owner.db.update(schema.leaveType).set({ allowNegativeBalance: true }).where(eq(schema.leaveType.id, annual()));
    const go = await start();
    await choose(await workflow(OWN, [{ kind: 'direct_manager' }, f.named(f.daniel)]));
    const id = await go(f.nurul);
    expect(await stepsOf(id)).toEqual(OWN);
    expect(await copiedOf(id), 'the workflow’s own CC people').toEqual([f.manager.employmentId, f.daniel.employmentId].sort());
  });

  it('the previews and the leave form’s approval flow, for the employee and on behalf, before anything is submitted', async () => {
    const own = await workflow(OWN, [f.named(f.daniel)]);
    const ask = { employmentId: f.nurul.employmentId, leaveTypeId: annual(), days: 3 };
    const flow = async (ctx: SessionContext) => {
      const answer = await leaveSubmissionApprovalFlow(ctx, { ...ask, durationType: 'full_day', today: APPLY_ON });
      return answer?.state === 'flow' ? answer.parts.map((part) => part.levels.map((level) => level.approvers.map((a) => (a.type === 'person' ? a.name : a.type)))) : answer;
    };
    expect(await previewApprovalChain(f.hr, ask)).toMatchObject({ source: 'fallback', ruleId: null });
    expect(await flow(f.nurul.ctx)).toEqual([[['Marcus Manager'], ['role']]]);

    await choose(own);
    expect(await previewApprovalChain(f.hr, ask)).toMatchObject({ source: 'leave-type', ruleId: null, multiStep: true, levels: [{ kind: 'department_head', kept: true }, { kind: 'hr_admin', kept: true }] });
    expect(await previewLeaveTypeApproval(f.hr, ask)).toMatchObject({ source: 'leave-type', ruleId: null, templateId: own, preview: { cc: [{ person: { name: 'Daniel Lim' } }] } });
    for (const ctx of [f.nurul.ctx, f.hr]) expect(await flow(ctx)).toEqual([[['Hema Head'], ['role']]]);
  });

  it('every company’s employees, whatever assignments their company has', async () => {
    const chief = await f.hire('Lina Logistics', 'manager', 'second');
    await f.line(f.daniel, chief);
    await f.levels(['direct_manager']);
    await setTenantDefaultTemplate(f.hr, await workflow(['hr_manager', 'hr_admin']));
    await choose(await workflow(['direct_manager', 'payroll']));
    for (const who of [f.nurul, f.daniel]) expect(await stepsOf(await f.apply(who))).toEqual(['direct_manager', 'payroll']);
  });

  it('what was already submitted keeps its steps, its CC people and its dates, through a choice, another one and none', async () => {
    const id = await f.apply(f.nurul);
    const before = await stored(id);
    for (const next of [await workflow(['department_head'], [f.named(f.daniel)]), await workflow(OWN), null]) {
      await choose(next);
      expect(await stored(id)).toEqual(before);
    }
    await decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'approved' });
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    expect(await f.status(id)).toBe('approved');
  });
});

describe('without a choice, the approvers and CC people of the assignments, as before', () => {
  type Expected = { steps: (string | null)[]; cc?: () => string[] };
  const rule = (over: Partial<LeaveApprovalRuleInput>) => createLeaveApprovalRule(f.hr, { companyId: f.b.companyId, leaveTypeId: annual(), levels: [], ...over });
  const cases: [name: string, arrange: () => Promise<unknown>, expected: Expected][] = [
    ['nothing assigned: Direct Superior, then HR', async () => undefined, { steps: BUILT_IN }],
    ['a company’s own steps', () => setLeaveApprovalPolicy(f.hr, { companyId: f.b.companyId, levels: ['department_head', 'hr_manager'] }), { steps: ['department_head', 'hr_manager'] }],
    ['a workflow assigned to the leave type, with its CC people', async () => assignApprovalTemplate(f.hr, { templateId: await workflow(['direct_manager', 'payroll'], [{ kind: 'direct_manager' }, f.named(f.daniel)]),
      companyIds: [f.b.companyId], leaveTypeIds: [annual()] }), { steps: ['direct_manager', 'payroll'], cc: () => [f.manager.employmentId, f.daniel.employmentId] }],
    ['a department’s assignment before the company’s', async () => {
      await rule({ levels: ['hr_admin', 'payroll'] });
      await rule({ departmentId: f.b.deptA, levels: ['department_head', 'payroll'] });
    }, { steps: ['department_head', 'payroll'] }],
    ['an employment type’s assignment before the company’s', async () => {
      await rule({ levels: ['hr_admin', 'payroll'] });
      await rule({ employmentType: 'full_time', templateId: await workflow(['direct_manager', 'hr_manager'], [f.named(f.daniel)]) });
    }, { steps: ['direct_manager', 'hr_manager'], cc: () => [f.daniel.employmentId] }],
    ['a number of days that fits', async () => { await rule({ levels: ['direct_manager', 'payroll'], maxDays: 2 }); await rule({ levels: ['department_head', 'payroll'], minDays: 3 }); }, { steps: ['department_head', 'payroll'] }],
    ['only assignments that do not fit: the organisation default, with its CC people', async () => {
      const other = await addType('STUDY');
      await rule({ leaveTypeId: other, levels: ['payroll', 'hr_admin'] });
      await rule({ levels: ['payroll', 'hr_admin'], minDays: 10 });
      await rule({ levels: ['payroll', 'hr_admin'], employmentType: 'contract' as LeaveApprovalRuleInput['employmentType'] });
      await createLeaveApprovalRule(f.hr, { companyId: f.secondCompanyId, leaveTypeId: annual(), levels: ['payroll', 'hr_admin'] });
      await setTenantDefaultTemplate(f.hr, await workflow(['department_head', 'hr_manager'], [{ kind: 'direct_manager' }]));
    }, { steps: ['department_head', 'hr_manager'], cc: () => [f.manager.employmentId] }],
    ['priority rules: the first that fits', async () => {
      expect((await convertLeaveApprovalRules(f.hr, { apply: true })).applied).toBe(true);
      const at = (priority: number, templateId: string, over: object = {}) => ({ lineageId: null, priority, companyIds: [f.b.companyId], criteria: {}, minDays: null, maxDays: null, templateId, ...over });
      await saveLeaveApprovalRules(f.hr, { leaveTypeId: annual(), basis: [], rules: [
        at(1, await workflow(['payroll', 'hr_admin']), { maxDays: 2 }),
        at(2, await workflow(['department_head', 'payroll'], [f.named(f.daniel)]), { criteria: { employeeIds: [f.nurul.employmentId] } }),
        at(3, await workflow(['hr_manager', 'payroll'])),
      ] });
    }, { steps: ['department_head', 'payroll'], cc: () => [f.daniel.employmentId] }],
    ['priority rules, none that fits: the organisation default', async () => {
      await setTenantDefaultTemplate(f.hr, await workflow(['hr_manager', 'hr_admin']));
      expect((await convertLeaveApprovalRules(f.hr, { apply: true })).applied).toBe(true);
    }, { steps: ['hr_manager', 'hr_admin'] }],
  ];
  it.each(cases)('%s', async (_name, arrange, expected) => {
    await arrange();
    const cc = (expected.cc?.() ?? []).sort();
    const asBefore = async (n: number, why: string) => {
      const id = await f.apply(f.nurul, n);
      expect(await stepsOf(id), why).toEqual(expected.steps);
      expect(await copiedOf(id), why).toEqual(cc);
    };
    expect(await chosenOf(), 'a leave type starts without a choice').toBeNull();
    await asBefore(0, 'no choice');

    const own = await workflow(['direct_manager', 'custom_role']);
    await choose(own);
    // An employee the workflow does not cover follows the assignments. Today it covers everyone (board 86f2a191).
    state.covers = (employee) => employee.companyId !== f.b.companyId;
    await asBefore(1, 'chosen, but it does not cover this employee');
    state.covers = undefined;
    expect(await stepsOf(await f.apply(f.nurul, 2))).toEqual(['direct_manager', 'custom_role']);

    // No screen and no service can leave it so; the routing holds all the same.
    await owner.db.update(schema.leaveApprovalTemplate).set({ active: false }).where(eq(schema.leaveApprovalTemplate.id, own));
    await asBefore(3, 'the chosen workflow is inactive');
    await owner.db.update(schema.leaveApprovalTemplate).set({ active: true, levels: [] }).where(eq(schema.leaveApprovalTemplate.id, own));
    expect((await previewApprovalChain(f.hr, { employmentId: f.nurul.employmentId, leaveTypeId: annual(), days: 3 }))!.source).not.toBe('leave-type');
    await choose(null);
    const preview = await previewLeaveTypeApproval(f.hr, { employmentId: f.nurul.employmentId, leaveTypeId: annual(), days: 3 });
    expect(preview!.preview.levels.map((l) => l.kind), 'the choice is cleared').toEqual(expected.steps);
    expect(preview!.preview.cc.map((c) => c.person.employmentId).sort()).toEqual(cc);
  });
});

const card = (entries: [string, string][], id = annual()): LeaveTypeTabCard => ({ kind: 'type', entries: [['id', id], ['name', 'Annual Leave'], ...entries] });
/** The Approval Workflow card exactly as the browser posts it. */
const workflowCard = (value: string, id = annual()) => card([['approvalWorkflow', '1'], ['approvalTemplateId', value]], id);
const perDateCard = () => card([['partialApproval', '1'], ['perDateApproval', 'on']]);
const events = async () => (await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from domain_event`))[0]!.n;

describe('it can only choose', () => {
  it('saves the id of an available workflow, and an empty value clears it; the history names both', async () => {
    const first = await workflow(OWN, [], 'Management Approval'), second = await workflow(OWN, [], 'Three-Step Approval');
    const saved = async (value: string) => {
      expect(await saveLeaveTypeTabAction({ leaveTypeId: annual(), cards: [workflowCard(value)] })).toEqual({ ok: true, saved: 1 });
      return latestEventPayload(f.b.tenantId, annual(), 'leave-type.updated');
    };
    expect(await saved(first)).toMatchObject({ before: { approvalWorkflow: null }, after: { approvalWorkflow: 'Management Approval' }, approvalTemplateId: first });
    expect(await chosenOf()).toBe(first);
    expect(await saved(second.toUpperCase())).toMatchObject({ before: { approvalWorkflow: 'Management Approval' }, after: { approvalWorkflow: 'Three-Step Approval' }, previousApprovalTemplateId: first, approvalTemplateId: second });
    expect(await chosenOf()).toBe(second);
    expect(await saved('')).toMatchObject({ before: { approvalWorkflow: 'Three-Step Approval' }, after: { approvalWorkflow: null } });
    expect(await chosenOf()).toBeNull();
    // Another card of the leave type leaves the choice alone, and its history does not mention it.
    await choose(first);
    expect(await saveLeaveTypeTabAction({ leaveTypeId: annual(), cards: [perDateCard()] })).toEqual({ ok: true, saved: 1 });
    expect(await chosenOf()).toBe(first);
    expect(JSON.stringify(await latestEventPayload(f.b.tenantId, annual(), 'leave-type.updated'))).not.toContain('approvalWorkflow');
  });

  it.each([
    ['a typed name', 'unknown', async () => { await workflow(OWN, [], 'Management Approval'); return 'Management Approval'; }],
    ['a name nobody uses', 'unknown', async () => 'Manager and Finance'],
    ['an id that does not exist', 'unknown', async () => randomUUID()],
    ['another customer’s workflow', 'unknown', async () => {
      const other = await seedBase();
      return (await createStoredTemplate(adminCtx(other), { name: 'Elsewhere', description: null, levels: OWN })).id;
    }],
    ['an inactive workflow', 'unavailable', async () => { const id = await workflow(); await setApprovalTemplateActive(f.hr, id, false); return id; }],
    ['a workflow without levels', 'unavailable', async () => {
      const id = await workflow();
      await owner.db.update(schema.leaveApprovalTemplate).set({ levels: [] }).where(eq(schema.leaveApprovalTemplate.id, id));
      return id;
    }],
  ] as [string, LeaveTypeWorkflowRefusal, () => Promise<string>][])('refuses %s, and nothing is stored', async (_name, reason, posted) => {
    const kept = await workflow(OWN, [], 'Kept');
    await choose(kept);
    const value = await posted();
    const row = await typeRow(), written = await events(), names = (await listApprovalTemplates(f.hr)).map((w) => w.name).sort();
    // The tab's Save: the card is named, and the other card of the same save is not stored either.
    expect(await saveLeaveTypeTabAction({ leaveTypeId: annual(), cards: [perDateCard(), workflowCard(value)] }))
      .toEqual({ ok: false, errors: [{ index: 1, error: `admin.leaveTypeWorkflow.refused.${reason}`, code: reason }] });
    // The same form posted without the tab, the service itself, and the question the screen asks first.
    const form = new FormData();
    for (const [key, entry] of (workflowCard(value) as { entries: [string, string][] }).entries) form.set(key, entry);
    await expect(updateLeaveTypeAction(form)).rejects.toThrow(new RegExp(`NEXT_REDIRECT .*${encodeURIComponent(`refused.${reason}`)}`));
    await expect(choose(value)).rejects.toMatchObject({ reason });
    await expect(choose(value)).rejects.toBeInstanceOf(LeaveTypeWorkflowError);
    expect((await checkLeaveTypeWorkflowAction(annual(), value)).ok).toBe(false);
    expect(await typeRow()).toEqual(row);
    expect(await events()).toBe(written);
    expect((await listApprovalTemplates(f.hr)).map((w) => w.name).sort(), 'and no workflow was made').toEqual(names);
  });

  it('not for a leave type of another customer', async () => {
    const other = await seedBase(), own = await workflow();
    expect((await saveLeaveTypeTabAction({ leaveTypeId: other.annualLeaveTypeId, cards: [workflowCard(own, other.annualLeaveTypeId)] })).ok).toBe(false);
    expect(await chosenOf(other.annualLeaveTypeId)).toBeNull();
    expect((await checkLeaveTypeWorkflowAction(other.annualLeaveTypeId, own)).ok).toBe(false);
  });
});

describe('only an administrator who looks after every company', () => {
  it('a company’s administrator is refused, for a workflow and for clearing it, and every other change of theirs still saves', async () => {
    const own = await workflow(), next = await workflow();
    await choose(own);
    for (const ctx of [companyAdmin(), { ...f.hr, grants: [f.b.companyId, f.secondCompanyId].map((companyId) => ({ role: 'hr_admin' as const, companyId })) }]) {
      state.session = ctx;
      for (const value of [next, '']) {
        expect(await saveLeaveTypeTabAction({ leaveTypeId: annual(), cards: [workflowCard(value), perDateCard()] }))
          .toEqual({ ok: false, errors: [{ index: 0, error: 'admin.leaveTypeWorkflow.refused.notAllowed', code: 'notAllowed' }] });
      }
      expect(await checkLeaveTypeWorkflowAction(annual(), next)).toEqual({ ok: false, error: 'admin.leaveTypeWorkflow.refused.notAllowed' });
      expect(await typeRow()).toMatchObject({ approvalTemplateId: own, perDateApproval: false });
    }
    state.session = companyAdmin();
    expect(await saveLeaveTypeTabAction({ leaveTypeId: annual(), cards: [perDateCard()] })).toEqual({ ok: true, saved: 1 });
    expect(await typeRow()).toMatchObject({ approvalTemplateId: own, perDateApproval: true });
  });

  it('an employee and a manager are sent away before anything runs', async () => {
    const own = await workflow();
    for (const who of [f.nurul, f.manager]) {
      state.session = who.ctx;
      await expect(saveLeaveTypeTabAction({ leaveTypeId: annual(), cards: [workflowCard(own)] })).rejects.toThrow(/^NEXT_REDIRECT/);
      await expect(checkLeaveTypeWorkflowAction(annual(), own)).rejects.toThrow(/^NEXT_REDIRECT/);
    }
    expect(await chosenOf()).toBeNull();
  });
});

describe('a workflow a leave type has chosen stays', () => {
  const workflowRow = async (id: string) => (await owner.db.select().from(schema.leaveApprovalTemplate).where(eq(schema.leaveApprovalTemplate.id, id)))[0];

  it('it is not made inactive and not deleted, the message names the leave types, and once another is chosen both work', async () => {
    const own = await workflow(OWN, [], 'Management Approval');
    const retired = await addType('RETIRED', { name: 'Fictional Old Leave', archivedAt: new Date() });
    await choose(own);
    await owner.db.update(schema.leaveType).set({ approvalTemplateId: own }).where(eq(schema.leaveType.id, retired));
    expect((await listApprovalTemplates(f.hr)).find((w) => w.id === own)!.chosenBy.map(({ name, inactive }) => [name, inactive])).toEqual([['Annual Leave', false], ['Fictional Old Leave', true]]);
    const before = await workflowRow(own), written = await events();
    for (const [act, run] of [['makeInactive', () => setApprovalTemplateActive(f.hr, own, false)], ['delete', () => deleteApprovalTemplate(f.hr, own)]] as const) {
      const refused = await run().then(() => null, (e: unknown) => e);
      expect(refused).toBeInstanceOf(LeaveWorkflowChosenError);
      expect(refused).toMatchObject({ act, leaveTypes: [{ name: 'Annual Leave', inactive: false }, { name: 'Fictional Old Leave', inactive: true }] });
    }
    // On the screen, in words: the names, the inactive one said to be so.
    const form = new FormData();
    form.set('templateId', own);
    form.set('active', '0');
    for (const [act, run] of [['makeInactive', setApprovalTemplateActiveAction], ['delete', deleteApprovalTemplateAction]] as const) {
      const sent = await run(form).then(() => '', (e: Error) => decodeURIComponent(e.message));
      expect(sent).toContain(`leaveApprovalTemplates.chosen.${act}`);
      expect(sent).toContain('Annual Leave');
      expect(sent).toContain('Fictional Old Leave');
    }
    // Not by any other path either: the database refuses it.
    await expect(owner.db.delete(schema.leaveApprovalTemplate).where(eq(schema.leaveApprovalTemplate.id, own))).rejects.toThrow();
    expect(await workflowRow(own)).toEqual(before);
    expect(await events()).toBe(written);
    // Its name and steps can still be changed, and requests follow the change.
    await updateApprovalTemplate(f.hr, own, { name: 'Management Approval', levels: ['department_head', f.named(f.daniel)] });
    expect(await stepsOf(await f.apply(f.nurul))).toEqual(['department_head', 'specific_employee']);

    await owner.db.update(schema.leaveType).set({ approvalTemplateId: null }).where(eq(schema.leaveType.id, retired));
    await expect(setApprovalTemplateActive(f.hr, own, false)).rejects.toMatchObject({ leaveTypes: [{ name: 'Annual Leave' }] });
    await choose(await workflow());
    await setApprovalTemplateActive(f.hr, own, false);
    expect((await workflowRow(own))!.active).toBe(false);
    await deleteApprovalTemplate(f.hr, own);
    expect(await workflowRow(own)).toBeUndefined();
  });

  it('chosen by one administrator while another makes it inactive or deletes it: one of the two is refused', async () => {
    let chosen = 0, gone = 0;
    for (let round = 0; round < 12; round++) {
      const own = await workflow();
      const act = () => (round % 2 ? setApprovalTemplateActive(f.hr, own, false) : deleteApprovalTemplate(f.hr, own));
      const both = await Promise.allSettled(round % 4 < 2 ? [choose(own), act()] : [act(), choose(own)]);
      expect(both.filter((one) => one.status === 'fulfilled').length, 'never both').toBeLessThanOrEqual(1);
      const now = await workflowRow(own), isChosen = (await chosenOf()) === own;
      if (isChosen) { chosen++; expect(now?.active, 'chosen, so it is there and active').toBe(true); }
      if (!now?.active) { gone++; expect(isChosen, 'gone, so it is not chosen').toBe(false); }
      if (isChosen) await choose(null);
    }
    expect(chosen + gone, 'one of the two did happen').toBeGreaterThan(0);
  }, 120_000);

  it('both take the same lock: while it is held, neither is saved', async () => {
    const own = await workflow(), other = await workflow();
    let release!: () => void, ready!: () => void, failed!: (error: unknown) => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve, reject) => { ready = resolve; failed = reject; });
    const holder = withTenant(f.hr, async (tx) => { await lockLeaveDependencyConfigurationTx(tx, f.b.tenantId); ready(); await held; });
    holder.catch(failed);
    await started;
    try {
      for (const run of [() => choose(own), () => setApprovalTemplateActive(f.hr, own, false), () => deleteApprovalTemplate(f.hr, other)]) await expect(run()).rejects.toThrow('Leave source is unavailable');
    } finally { release(); await holder; }
    expect(await chosenOf()).toBeNull();
    expect([(await workflowRow(own))?.active, (await workflowRow(other))?.active]).toEqual([true, true]);
  });
});

describe('the rest of the leave type', () => {
  it('Duplicate copies the choice, and the copy holds the workflow too', async () => {
    const own = await workflow();
    await choose(own);
    const copy = await duplicateLeaveType(f.hr, { sourceId: annual(), code: 'ANNUAL_COPY', name: 'Fictional Copy' });
    expect(await chosenOf(copy.id)).toBe(own);
    await choose(null);
    await expect(deleteApprovalTemplate(f.hr, own)).rejects.toMatchObject({ leaveTypes: [{ name: 'Fictional Copy', inactive: true }] });
    await owner.db.update(schema.leaveType).set({ archivedAt: null, allowNegativeBalance: true }).where(eq(schema.leaveType.id, copy.id));
    expect(await stepsOf(await f.apply(f.nurul, 0, { leaveTypeId: copy.id }))).toEqual(OWN);
  });

  it('per-date approval saves beside the choice; a workflow of one level is decided date by date by its own approver', async () => {
    await owner.db.update(schema.leaveType).set({ counting: 'working_days' }).where(eq(schema.leaveType.id, annual()));
    const one = await workflow(['department_head']), two = await workflow(OWN);
    expect(await saveLeaveTypeTabAction({ leaveTypeId: annual(), cards: [workflowCard(one), perDateCard()] })).toEqual({ ok: true, saved: 2 });
    expect(await typeRow()).toMatchObject({ approvalTemplateId: one, perDateApproval: true });
    const dates = async (id: string) => (await owner.db.select({ id: schema.leaveRequestDate.id, date: schema.leaveRequestDate.leaveDate }).from(schema.leaveRequestDate)
      .where(eq(schema.leaveRequestDate.leaveRequestId, id)).orderBy(asc(schema.leaveRequestDate.leaveDate)));
    const byDate = await f.apply(f.nurul);
    expect(await dates(byDate)).toHaveLength(3);
    const [first] = await dates(byDate);
    const decide = (who: Person) => decideLeaveDate(who.ctx, { leaveRequestId: byDate, leaveDate: first!.date, decision: 'approved' } as Parameters<typeof decideLeaveDate>[1]);
    await expect(decide(f.manager), 'the Direct Superior is not this workflow’s approver').rejects.toThrow();
    await decide(head);
    // Two levels: whole, as before.
    await choose(two);
    expect(await dates(await f.apply(f.nurul, 1))).toEqual([]);
  });

  it('Emergency Leave is approved as the leave it is recorded as: its parts follow their own leave types, and a choice of its own decides nothing', async () => {
    await owner.db.update(schema.leaveType).set({ counting: 'working_days' }).where(eq(schema.leaveType.id, annual()));
    const unpaid = await addType('UNPAID'), emergency = (await addType('SICK'), await addType('EMERGENCY'));
    const aina = await f.hire('Aina Split');
    await f.line(aina, f.manager);
    await owner.db.insert(schema.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: aina.employmentId, leaveTypeId: annual(), entryType: 'adjustment', days: '-19.00', effectiveOn: APPLY_ON });
    const parts = async (n: number) => {
      const { children } = await requestLeave(aina.ctx, { employmentId: aina.employmentId, leaveTypeId: emergency, ...week(n), unpaidConsent: true, today: APPLY_ON });
      return Promise.all(children.map(async (child) => [child.code, await stepsOf(child.id)]));
    };
    const itsOwn = await workflow(['payroll', 'custom_role']);
    await choose(itsOwn, emergency);
    expect(await parts(0)).toEqual([['ANNUAL', BUILT_IN], ['UNPAID', BUILT_IN]]);
    expect(await previewLeaveTypeWorkflowChange(f.hr, { leaveTypeId: emergency, approvalTemplateId: null })).toMatchObject({ changed: [] });
    await choose(await workflow(OWN), unpaid);
    expect(Object.fromEntries(await parts(1))).toMatchObject({ UNPAID: OWN });
    // With a shared balance it is one application of its own, and then its own workflow decides.
    await owner.db.update(schema.leaveType).set({ balanceSourceTypeId: annual() }).where(eq(schema.leaveType.id, emergency));
    expect(await stepsOf(await f.apply(f.nurul, 2, { leaveTypeId: emergency, reasonCategory: 'illness' }))).toEqual(['payroll', 'custom_role']);
    expect((await previewLeaveTypeWorkflowChange(f.hr, { leaveTypeId: emergency, approvalTemplateId: null }))!.changed).toHaveLength(2);
  });

  it('Replacement Leave follows its own choice', async () => {
    const w = await buildWorld();
    await credit(w, 'cho');
    const own = (await createStoredTemplate(w.ctx, { name: 'Fictional replacement', description: null, levels: ['hr_manager', 'hr_admin'] })).id;
    await updateLeaveType(w.ctx, { id: w.rl, name: (await typeRow(w.rl)).name, approvalTemplateId: own });
    const { leaveRequestId } = await requestLeave(w.self.cho, { employmentId: w.id.cho, leaveTypeId: w.rl, startDate: FRAME.monday, endDate: FRAME.monday, today: FRAME.applyOn });
    expect(await stepsOf(leaveRequestId)).toEqual(['hr_manager', 'hr_admin']);
  });
});

describe('what HR confirms before a choice changes who approves', () => {
  const change = async (approvalTemplateId: string | null, leaveTypeId = annual()) => (await previewLeaveTypeWorkflowChange(f.hr, { leaveTypeId, approvalTemplateId }))!;
  type Outcomes = Awaited<ReturnType<typeof change>>['changed'][number]['now'];
  const inShort = (outcomes: Outcomes) => outcomes.map((o) => `${o.workflow ?? '-'}: ${o.levels.map((l) => l.kind).join(' > ')}${o.cc.length ? ` cc ${o.cc.length}` : ''}`);
  const short = (answer: Awaited<ReturnType<typeof change>>) => ({ unchanged: answer.unchanged, changed: answer.changed.map((c) => [c.company, inShort(c.now), inShort(c.after)]) });
  const FIRST = 'Contoh Retail Sdn Bhd', SECOND = 'Contoh Logistics Sdn Bhd';

  it('nothing assigned: every company goes from the built-in steps to the workflow, and back; the same steps ask nothing', async () => {
    const own = await workflow(OWN, [], 'Department first'), same = await workflow(BUILT_IN, [], 'Same steps'), copied = await workflow(BUILT_IN, [f.named(f.daniel)], 'Same steps, copied');
    const now = ['-: direct_manager > hr_admin'], after = ['Department first: department_head > hr_admin'];
    expect(short(await change(own))).toEqual({ unchanged: 0, changed: [[SECOND, now, after], [FIRST, now, after]] });
    expect(short(await change(same))).toEqual({ unchanged: 2, changed: [] });
    expect(short(await change(copied)).changed, 'a person who is copied is a change').toEqual([SECOND, FIRST].map((name) => [name, now, ['Same steps, copied: direct_manager > hr_admin cc 1']]));
    await choose(own);
    expect(short(await change(own))).toEqual({ unchanged: 2, changed: [] });
    expect(short(await change(null))).toEqual({ unchanged: 0, changed: [[SECOND, after, now], [FIRST, after, now]] });
    expect(await chosenOf(), 'asking stores nothing').toBe(own);
  });

  it('a company whose approvers depend on the employee or the number of days shows each possible workflow; one that already follows it is not listed', async () => {
    const own = await workflow(OWN, [], 'Department first');
    await assignApprovalTemplate(f.hr, { templateId: own, companyIds: [f.secondCompanyId], leaveTypeIds: [annual()] });
    await createLeaveApprovalRule(f.hr, { companyId: f.b.companyId, leaveTypeId: annual(), levels: ['hr_admin', 'payroll'] });
    await createLeaveApprovalRule(f.hr, { companyId: f.b.companyId, leaveTypeId: annual(), departmentId: f.b.deptA, minDays: 3, templateId: await workflow(['direct_manager', 'payroll'], [], 'Long leave'), levels: [] });
    expect(short(await change(own))).toEqual({ unchanged: 1, changed: [[FIRST, ['-: hr_admin > payroll', 'Long leave: direct_manager > payroll'], ['Department first: department_head > hr_admin']]] });
    // The answer in words, as the screen gets it.
    const asked = await checkLeaveTypeWorkflowAction(annual(), own);
    expect(asked).toMatchObject({ ok: true, unchanged: 1, changed: [{ companies: [FIRST], now: [{ workflow: null, cc: null }, { workflow: 'Long leave' }], after: [{ workflow: 'Department first' }] }] });
  });

  it('priority rules: in their order, up to the one for everyone', async () => {
    expect((await convertLeaveApprovalRules(f.hr, { apply: true })).applied).toBe(true);
    const at = (priority: number, templateId: string, over: object = {}) => ({ lineageId: null, priority, companyIds: [f.b.companyId], criteria: {}, minDays: null, maxDays: null, templateId, ...over });
    await saveLeaveApprovalRules(f.hr, { leaveTypeId: annual(), basis: [], rules: [at(1, await workflow(['payroll', 'hr_admin'], [], 'Short leave'), { maxDays: 2 }), at(2, await workflow(['hr_manager', 'payroll'], [], 'Everyone'))] });
    const own = await workflow(OWN, [], 'Department first'), after = ['Department first: department_head > hr_admin'];
    expect(short(await change(own))).toEqual({ unchanged: 0, changed: [[SECOND, ['-: direct_manager > hr_admin'], after], [FIRST, ['Short leave: payroll > hr_admin', 'Everyone: hr_manager > payroll'], after]] });
  });

  it('a company the workflow does not cover does not change (board 86f2a191)', async () => {
    state.covers = (employee) => employee.companyId === f.secondCompanyId;
    expect(short(await change(await workflow(OWN, [], 'Department first')))).toMatchObject({ unchanged: 1, changed: [[SECOND, expect.anything(), expect.anything()]] });
  });

  it('it is what requests do: for each employee and number of days, the approvers before and after are among those it lists', async () => {
    const lina = await f.hire('Lina Logistics', 'manager', 'second');
    await f.line(f.daniel, lina);
    await createLeaveApprovalRule(f.hr, { companyId: f.b.companyId, leaveTypeId: annual(), levels: ['direct_manager', 'hr_manager'], maxDays: 2 });
    await createLeaveApprovalRule(f.hr, { companyId: f.b.companyId, leaveTypeId: null, departmentId: f.b.deptA, minDays: 5, levels: ['department_head', 'payroll'] });
    await setTenantDefaultTemplate(f.hr, await workflow(['direct_manager', 'payroll'], [], 'Default'));
    const own = await workflow(OWN, [], 'Department first');
    const said = await change(own);
    expect(said.changed).toHaveLength(2);
    const routed = async () => {
      const found = new Map<string, Set<string>>([[f.b.companyId, new Set()], [f.secondCompanyId, new Set()]]);
      for (const [who, companyId] of [[f.nurul, f.b.companyId], [head, f.b.companyId], [f.daniel, f.secondCompanyId]] as const) {
        for (const days of [1, 2, 3, 4, 5, 9]) found.get(companyId)!.add((await previewApprovalChain(f.hr, { employmentId: who.employmentId, leaveTypeId: annual(), days }))!.levels.map((l) => l.kind).join(' > '));
      }
      return found;
    };
    const listed = (side: 'now' | 'after') => new Map(said.changed.map((c) => [c.companyId, new Set(c[side].map((o) => o.levels.map((l) => l.kind).join(' > ')))]));
    expect(await routed(), 'now').toEqual(listed('now'));
    await choose(own);
    expect(await routed(), 'after').toEqual(listed('after'));
  });

  it('a leave type that does not exist, or a posted value that is not an id: an answer, not an error page', async () => {
    const own = await workflow();
    expect(await previewLeaveTypeWorkflowChange(f.hr, { leaveTypeId: randomUUID(), approvalTemplateId: own })).toBeNull();
    for (const id of [randomUUID(), 'Annual Leave']) expect((await checkLeaveTypeWorkflowAction(id, own)).ok).toBe(false);
    const [rows] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from leave_type where approval_template_id is not null`);
    expect(rows!.n).toBe(0);
  });
});
