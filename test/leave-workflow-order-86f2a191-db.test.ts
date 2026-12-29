/**
 * Board 86f2a191 (migration 11060) — which workflow an application follows in an account whose workflows are one ordered list, against
 * a real database.
 *
 *  1. EVERY PATH ASKS THE LIST: an application by the employee, on behalf, from the phone and from the assistant, an edit, a
 *     resubmission, a decision date by date, the previews and the leave form's Approval Flow; the steps and the CC people.
 *  2. THE FIRST ACTIVE WORKFLOW, FROM THE TOP, THAT COVERS THE EMPLOYEE TODAY: its companies and any eligibility group, every filled
 *     field of a group, any value of a field. All fourteen fields. None fits: Direct Superior, then HR.
 *  3. THE LEAVE TYPE'S OWN WORKFLOW STILL COMES FIRST, for the employees it covers (board ba72bef2).
 *  4. WHAT WAS SUBMITTED KEEPS ITS APPROVERS, whatever is done to the list afterwards.
 *  5. The first application of a workflow is recorded, once.
 *
 * All names are invented.
 */
import { asc, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { updateLeaveType } from '../core/admin';
import { decideLeave, decideLeaveDate, editLeaveRequest, leaveSubmissionApprovalFlow, previewApprovalChain, previewLeaveTypeApproval, requestLeave } from '../core/leave';
import { archiveLeaveWorkflow, restoreLeaveWorkflow, saveLeaveWorkflow } from '../core/leave-workflow-list';
import { submitMobileLeave } from '../core/mobile-leave-command';
import type { LeaveWorkflowEligibility, LeaveWorkflowField } from '../lib/leave-workflow-order';
import { APPLY_STEPS } from '../packs/leave/changes';
import { resubmitLeave } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { BUILT_IN, leaveWorkflowListFixture, type LeaveWorkflowListFixture } from './helpers/leave-workflow-list-fixture';
import { addDays, APPLY_ON, MON, TODAY, type Person } from './helpers/outside-approver-fixture';

const HEAD_FIRST = ['department_head', 'hr_admin'];
let f: LeaveWorkflowListFixture;
let head: Person;
const annual = () => f.b.annualLeaveTypeId;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  f = await leaveWorkflowListFixture();
  head = await f.hire('Hema Head', 'manager');
  await owner.db.update(schema.department).set({ headEmploymentId: head.employmentId }).where(eq(schema.department.id, f.b.deptA));
}, 60_000);

const week = (n: number) => ({ startDate: addDays(MON, 7 * n), endDate: addDays(MON, 7 * n + 2) });
/** The phone and the assistant judge on the real day, so their leave is for the two latest weekdays. */
const weekdays = (() => {
  const found: string[] = [];
  for (let day = TODAY; found.length < 2; day = addDays(day, -1)) if (![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())) found.push(day);
  return found;
})();
const choose = async (approvalTemplateId: string | null) => updateLeaveType(f.hr, { id: annual(), name: 'Annual Leave', approvalTemplateId });
/** The workflow that decides an application of this employee, and where it came from. */
const decides = async (who: Person, leaveTypeId = annual()) => {
  const answer = (await previewLeaveTypeApproval(f.hr, { employmentId: who.employmentId, leaveTypeId, days: 1 }))!;
  const name = answer.templateId ? (await f.row(answer.templateId))!.name : null;
  return [answer.source, name] as const;
};

describe('every path follows the first workflow that covers the employee', () => {
  type Path = (nurul: Person) => Promise<string>;
  /** `start` makes what the path needs while the list says something else; it returns what to do after. */
  const paths: [name: string, start: () => Promise<Path>][] = [
    ['the employee applies', async () => (who) => f.apply(who)],
    ['HR applies on behalf', async () => async (who) => (await requestLeave(f.hr, { employmentId: who.employmentId, leaveTypeId: annual(), ...week(0), today: APPLY_ON })).leaveRequestId],
    ['a waiting application is edited', async () => {
      const id = await f.apply(f.nurul);
      expect(await f.stepsOf(id)).toEqual(['hr_manager', 'payroll']);
      return async (who) => (await editLeaveRequest(who.ctx, { leaveRequestId: id, leaveTypeId: annual(), ...week(1), reason: 'New dates', today: APPLY_ON })).leaveRequestId;
    }],
    ['a rejected application is resubmitted', async () => {
      const id = await f.apply(f.nurul);
      await decideLeave(f.hr, { leaveRequestId: id, decision: 'rejected', rejectReason: 'Stock count' });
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
    const before = await f.add('Everyone before', { levels: ['hr_manager', 'payroll'] });
    const elsewhere = await f.add('Logistics only', { companyIds: [f.secondCompanyId], levels: ['payroll'] });
    const retail = await f.add('Retail Finance', { companyIds: [f.b.companyId], eligibility: { departmentIds: [f.b.deptA] }, levels: HEAD_FIRST, cc: [{ kind: 'direct_manager' }, f.named(f.daniel)] });
    const go = await start();
    await f.reorder([elsewhere, retail, before]);
    const id = await go(f.nurul);
    expect(await f.stepsOf(id)).toEqual(HEAD_FIRST);
    expect(await f.copiedOf(id), 'the workflow’s own CC people').toEqual([f.manager.employmentId, f.daniel.employmentId].sort());
  });

  it('the previews and the leave form’s Approval Flow, for the employee and on behalf, before anything is submitted', async () => {
    // Its second level is a person of the other company, whom only the workflow connects to Nurul.
    const retail = await f.add('Retail', { companyIds: [f.b.companyId], levels: ['department_head', f.named(f.daniel)], cc: [f.named(f.manager)] });
    const ask = { employmentId: f.nurul.employmentId, leaveTypeId: annual(), days: 3 };
    const flow = async (ctx: SessionContext) => {
      const answer = await leaveSubmissionApprovalFlow(ctx, { ...ask, durationType: 'full_day', today: APPLY_ON });
      return answer?.state === 'flow' ? answer.parts.map((part) => part.levels.map((level) => level.approvers.map((a) => (a.type === 'person' ? a.name : a.type)))) : answer;
    };
    expect(await previewApprovalChain(f.hr, ask)).toMatchObject({ source: 'workflow', ruleId: null, multiStep: true, levels: [{ kind: 'department_head', kept: true }, { kind: 'specific_employee', kept: true }] });
    expect(await previewLeaveTypeApproval(f.hr, ask)).toMatchObject({ source: 'workflow', ruleId: null, templateId: retail, preview: { cc: [{ person: { name: 'Marcus Manager' } }] } });
    for (const ctx of [f.nurul.ctx, f.hr]) expect(await flow(ctx)).toEqual([[['Hema Head'], ['Daniel Lim']]]);
  });

  it('a workflow of one level is decided date by date by its own approver', async () => {
    await f.dateByDate(true);
    await f.add('Head only', { levels: ['department_head'] });
    const id = await f.apply(f.nurul);
    const [first, ...rest] = await owner.db.select({ date: schema.leaveRequestDate.leaveDate }).from(schema.leaveRequestDate)
      .where(eq(schema.leaveRequestDate.leaveRequestId, id)).orderBy(asc(schema.leaveRequestDate.leaveDate));
    expect(rest).toHaveLength(2);
    const decide = (who: Person) => decideLeaveDate(who.ctx, { leaveRequestId: id, leaveDate: first!.date, decision: 'approved' } as Parameters<typeof decideLeaveDate>[1]);
    await expect(decide(f.manager), 'the Direct Superior is not this workflow’s approver').rejects.toThrow();
    await decide(head);
  });
});

describe('whom a workflow covers', () => {
  it('any value in a field, every filled field of a group, any group: the two groups of the request', async () => {
    const [hrDept, it_] = [await f.department('Human Resources'), await f.department('Information Technology')];
    const [jg1, jg2, jg3] = [await f.grade('JG1'), await f.grade('JG2'), await f.grade('JG3')];
    const groups: LeaveWorkflowEligibility = { groups: [
      { departmentIds: [hrDept, f.b.deptA], gradeIds: [jg1, jg2], employmentTypes: ['full_time'] },
      { departmentIds: [it_], gradeIds: [jg3], employmentTypes: ['contract'] },
    ] };
    // A grade and an employment type are chosen from what the employees have.
    await f.employ(f.nurul, { gradeId: jg1 }); await f.employ(f.manager, { gradeId: jg2 }); await f.employ(f.daniel, { gradeId: jg3 });
    await f.place(f.daniel, { employmentType: 'contract' });
    await f.add('Two groups', { eligibility: groups, levels: HEAD_FIRST });
    const people: [string, string, string, 'full_time' | 'contract', boolean][] = [
      ['HR, JG1, permanent', hrDept, jg1, 'full_time', true], ['HR, JG2, permanent', hrDept, jg2, 'full_time', true],
      ['Finance, JG1, permanent', f.b.deptA, jg1, 'full_time', true], ['Finance, JG2, permanent', f.b.deptA, jg2, 'full_time', true],
      ['IT, JG3, contract', it_, jg3, 'contract', true],
      ['HR, JG3, permanent', hrDept, jg3, 'full_time', false], ['Finance, JG1, contract', f.b.deptA, jg1, 'contract', false],
      ['IT, JG3, permanent', it_, jg3, 'full_time', false], ['IT, JG1, contract', it_, jg1, 'contract', false], ['Operations, JG1, permanent', f.b.deptB, jg1, 'full_time', false],
    ];
    for (const [who, departmentId, gradeId, employmentType, covered] of people) {
      await f.place(f.nurul, { departmentId, employmentType });
      await f.employ(f.nurul, { gradeId });
      expect(await decides(f.nurul), who).toEqual(covered ? ['workflow', 'Two groups'] : ['fallback', null]);
    }
  });

  it('each of the fourteen fields, for the employee who has the value and not for the one who does not', async () => {
    const [unit] = await owner.db.insert(schema.businessUnit).values({ tenantId: f.b.tenantId, companyId: f.b.companyId, code: 'RT', name: 'Fictional Retail Unit' }).returning({ id: schema.businessUnit.id });
    const [position] = await owner.db.insert(schema.position).values({ tenantId: f.b.tenantId, companyId: f.b.companyId, title: 'Fictional Buyer' }).returning({ id: schema.position.id });
    const gradeId = await f.grade('JG9'), departmentId = await f.department('Fictional Buying');
    const org = { orgDivision: 'd', orgBranch: 'b', orgRegion: 'r', orgLine: 'l', orgSection: 's', orgTeam: 't', orgBase: 'x', employmentCategory: 'c' };
    await f.place(f.nurul, { departmentId, businessUnitId: unit!.id, positionId: position!.id, employmentType: 'contract' });
    await f.employ(f.nurul, { gradeId, ...org });
    const has: Record<LeaveWorkflowField, string> = { departmentIds: departmentId, businessUnitIds: unit!.id, positionIds: position!.id, gradeIds: gradeId, employmentTypes: 'contract', employeeIds: f.nurul.employmentId, ...org };
    const id = await f.add('One field', { levels: HEAD_FIRST });
    for (const [field, value] of Object.entries(has)) {
      await owner.db.update(schema.leaveApprovalTemplate).set({ eligibility: { [field]: [value] } }).where(eq(schema.leaveApprovalTemplate.id, id));
      expect([await decides(f.nurul), await decides(f.manager)], field).toEqual([['workflow', 'One field'], ['fallback', null]]);
    }
    expect(Object.keys(has)).toHaveLength(14);
  });

  it('as the employee is placed today: a move changes the next application and not the one before; an ended placement has no department', async () => {
    const jg = await f.grade('JG5');
    await f.employ(f.manager, { gradeId: jg });
    await f.add('Finance', { companyIds: [f.b.companyId], eligibility: { departmentIds: [f.b.deptA] }, levels: HEAD_FIRST });
    await f.add('Grade five', { eligibility: { gradeIds: [jg] }, levels: ['payroll', 'hr_admin'] });
    await f.add('Logistics', { companyIds: [f.secondCompanyId], levels: ['hr_manager', 'hr_admin'] });
    const first = await f.apply(f.nurul), before = await f.stored(first);
    expect(await f.stepsOf(first)).toEqual(HEAD_FIRST);
    await f.place(f.nurul, { departmentId: f.b.deptB });
    expect(await decides(f.nurul), 'moved to a department no workflow is for').toEqual(['fallback', null]);
    await f.employ(f.nurul, { gradeId: jg });
    expect(await decides(f.nurul), 'the grade').toEqual(['workflow', 'Grade five']);
    await f.employ(f.nurul, { gradeId: null, companyId: f.secondCompanyId });
    expect(await decides(f.nurul), 'the company').toEqual(['workflow', 'Logistics']);
    await f.employ(f.nurul, { companyId: f.b.companyId });
    await f.place(f.nurul, { departmentId: f.b.deptA });
    expect(await decides(f.nurul)).toEqual(['workflow', 'Finance']);
    await f.place(f.nurul, { validTo: addDays(TODAY, -1) });
    expect(await decides(f.nurul), 'the placement ended yesterday').toEqual(['fallback', null]);
    expect(await f.stored(first), 'the first application keeps what it was given').toEqual(before);
  });

  it('a leaver is judged on the last day, a joiner on the first', async () => {
    await f.add('Finance', { eligibility: { departmentIds: [f.b.deptA] }, levels: HEAD_FIRST });
    await f.employ(f.nurul, { terminatedOn: addDays(TODAY, -10) });
    await f.place(f.nurul, { validTo: addDays(TODAY, -10) });
    // The placement is no longer the open one, but it covered the last day.
    expect((await decides(f.nurul))[0]).toBe('workflow');
    await f.employ(f.daniel, { hiredOn: addDays(TODAY, 20) });
    await f.place(f.daniel, { validFrom: addDays(TODAY, 20) });
    expect(await decides(f.daniel), 'another department').toEqual(['fallback', null]);
    await f.add('Fleet', { eligibility: { departmentIds: [f.secondDepartmentId] }, levels: ['payroll', 'hr_admin'] });
    expect(await decides(f.daniel)).toEqual(['workflow', 'Fleet']);
  });
});

describe('the order', () => {
  it('the first from the top decides; an archived one never does; none that fits is the built-in rule', async () => {
    const [a, b, c] = [await f.add('First'), await f.add('Second'), await f.add('Third', { companyIds: [f.secondCompanyId] })];
    expect(await decides(f.nurul)).toEqual(['workflow', 'First']);
    await f.reorder([c, b, a]);
    expect([await decides(f.nurul), await decides(f.daniel)]).toEqual([['workflow', 'Second'], ['workflow', 'Third']]);
    await archiveLeaveWorkflow(f.hr, b);
    expect(await decides(f.nurul)).toEqual(['workflow', 'First']);
    await archiveLeaveWorkflow(f.hr, a);
    expect(await decides(f.nurul)).toEqual(['fallback', null]);
    expect(await f.stepsOf(await f.apply(f.nurul))).toEqual(BUILT_IN);
    // Restored: last, so it changes nobody who has a workflow.
    await restoreLeaveWorkflow(f.hr, a);
    await restoreLeaveWorkflow(f.hr, b);
    expect(await f.order()).toEqual(['Third', 'First', 'Second']);
    expect([await decides(f.nurul), await decides(f.daniel)]).toEqual([['workflow', 'First'], ['workflow', 'Third']]);
  });

  it('a workflow that lost its last level still decides, with the built-in steps; one the previous version made covers nobody', async () => {
    const empty = await f.add('Lost its levels');
    await f.add('Below', { levels: ['payroll', 'hr_admin'] });
    await owner.db.update(schema.leaveApprovalTemplate).set({ levels: [] }).where(eq(schema.leaveApprovalTemplate.id, empty));
    expect(await decides(f.nurul)).toEqual(['fallback', null]);
    expect(await f.stepsOf(await f.apply(f.nurul))).toEqual(BUILT_IN);
    await archiveLeaveWorkflow(f.hr, empty);
    // Active, with levels, and no code, company or place: as the version before this one would insert it.
    await owner.db.insert(schema.leaveApprovalTemplate).values({ tenantId: f.b.tenantId, name: 'From before', levels: ['hr_manager'], isTenantDefault: true });
    expect(await decides(f.nurul)).toEqual(['workflow', 'Below']);
    expect(await f.order()).toEqual(['Below', 'From before']);
  });

  it('no assignment, rule or organisation default is asked any more', async () => {
    await f.add('The list', { companyIds: [f.secondCompanyId] });
    const [old] = await owner.db.insert(schema.leaveApprovalTemplate).values({ tenantId: f.b.tenantId, name: 'Old default', levels: ['payroll', 'hr_admin'], isTenantDefault: true }).returning({ id: schema.leaveApprovalTemplate.id });
    await owner.db.insert(schema.leaveApprovalPolicy).values({ tenantId: f.b.tenantId, companyId: f.b.companyId, templateId: old!.id, levels: [] } as never);
    expect(await decides(f.nurul)).toEqual(['fallback', null]);
  });
});

describe('the leave type’s own workflow comes first, for the employees it covers', () => {
  it('and everybody else follows the list', async () => {
    await f.add('Everyone');
    const own = await f.add('Finance leave', { companyIds: [f.b.companyId], eligibility: { departmentIds: [f.b.deptA] }, levels: HEAD_FIRST, cc: [f.named(f.daniel)] });
    expect(await f.order()).toEqual(['Everyone', 'Finance leave']);
    await choose(own);
    expect([await decides(f.nurul), await decides(f.daniel)]).toEqual([['leave-type', 'Finance leave'], ['workflow', 'Everyone']]);
    const id = await f.apply(f.nurul);
    expect([await f.stepsOf(id), await f.copiedOf(id)]).toEqual([HEAD_FIRST, [f.daniel.employmentId]]);
    await f.place(f.nurul, { departmentId: f.b.deptB });
    expect(await decides(f.nurul), 'she left the department').toEqual(['workflow', 'Everyone']);
    await f.place(f.nurul, { departmentId: f.b.deptA });
    // Another leave type is not touched by the choice.
    const [other] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'STUDY', name: 'Fictional Study Leave', paid: true, counting: 'calendar_days', allowNegativeBalance: true }).returning({ id: schema.leaveType.id });
    expect(await decides(f.nurul, other!.id)).toEqual(['workflow', 'Everyone']);
    await choose(null);
    expect(await decides(f.nurul)).toEqual(['workflow', 'Everyone']);
  });
});

describe('what was submitted', () => {
  it('keeps its steps, CC people and dates through a new order, an edit, an archive and a restore, and is decided by them', async () => {
    const [mine, other] = [await f.add('Mine', { levels: ['direct_manager', 'hr_admin'], cc: [f.named(f.daniel)] }), await f.add('Other', { levels: ['payroll', 'hr_manager'] })];
    const id = await f.apply(f.nurul), before = await f.stored(id);
    const changes: [string, () => Promise<unknown>][] = [
      ['a new order', () => f.reorder([other, mine])],
      ['an edit', () => saveLeaveWorkflow(f.hr, mine, f.input('Mine', { levels: ['hr_admin'], companyIds: [f.secondCompanyId] }))],
      ['an archive', () => archiveLeaveWorkflow(f.hr, mine)],
      ['a restore', () => restoreLeaveWorkflow(f.hr, mine)],
      ['a choice of the leave type', () => choose(other)],
    ];
    for (const [name, change] of changes) {
      await change();
      expect(await f.stored(id), name).toEqual(before);
    }
    await decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'approved' });
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    expect(await f.status(id)).toBe('approved');
  });

  it('is recorded as a use of its workflow, once, also when two people apply at the same moment', async () => {
    const uses = async () => (await owner.db.select({ id: schema.leaveWorkflowUse.templateId }).from(schema.leaveWorkflowUse)).map((use) => use.id);
    const id = await f.add('Used'), unused = await f.add('Never reached');
    expect(await uses()).toEqual([]);
    await decides(f.nurul);
    expect(await uses(), 'a preview is not a use').toEqual([]);
    await Promise.all([f.apply(f.nurul), f.apply(f.daniel)]);
    expect(await uses()).toEqual([id]);
    await f.apply(f.nurul, 1);
    expect(await uses()).toEqual([id]);
    expect((await f.page()).workflows.map((w) => [w.id, w.deletable])).toEqual([[id, false], [unused, true]]);
  });

  it('by another account leaves this one alone', async () => {
    await f.add('Used');
    const kept = (await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from leave_approval_workflow_order`))[0]!.n;
    const other = await leaveWorkflowListFixture();
    await other.add('Elsewhere', { levels: ['payroll', 'hr_admin'] });
    expect((await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from leave_approval_workflow_order`))[0]!.n).toBe(kept + 1);
    expect(await other.stepsOf(await other.apply(other.nurul))).toEqual(['payroll', 'hr_admin']);
    expect(await f.stepsOf(await f.apply(f.nurul))).toEqual(BUILT_IN);
    expect(await f.order()).toEqual(['Used']);
  });
});
