/**
 * Migration 10420 — an approver outside the reporting line sees and decides the ONE leave request that waits for them.
 *
 * What the owner approved (22 December 2026; docs/adr/2026-12-22-leave-approver-turn-access.md) and what this pins:
 *  1. before their turn they have nothing, during it one request with the approved fields, after it nothing;
 *  2. who: a Selected Employee, a department or business unit head, and a superior in another company, first or alternate;
 *     also when that person stands in for the employee's manager; never a Payroll step, a stranger, an archived login,
 *     a leaver, or an AI agent under their login;
 *  3. the decision is the ordinary one: the days come off, dates decide one by one, a cancellation gives days back;
 *  4. a refusal they may not understand says only that HR must check;
 *  5. the ordinary row security of every table is as it was, before, after and beside the decision window.
 */
import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { cancelOwnLeave, decideLeave, decideLeaveCancellation, decideLeaveDates } from '../core/leave';
import { LeaveOutsideApproverReviewError, listOutsideLeaveWaiting, outsideLeaveCancellation, outsideLeaveRequest, pendingLeaveCancellationTaskMetadata, pendingLeaveTaskMetadata } from '../packs/leave/service';
import { approvalsLeaveTurn } from '../core/account-task-bundle';
import { listPendingTasks } from '../core/approvals-inbox';
import { approvalHistoryPage, leaveRequestDateBreakdown, listLeaveRequests, listPendingLeaveCancellations } from '../core/read';
import { shapeApprovalHistoryItems } from '../lib/approval-history';
import { parseKeysetPageQuery } from '../lib/pagination';
import { closeAll, createAppUser, harnessSnapshot, latestEventPayload, ledgerBalance, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

const NOT_FOUND = 'leave request not found (or not visible)';
const NO_MODULES = { attendance: false, claims: false, performance: false, rewards: false, probation: false } as const;
let f: OutsideApproverFixture;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { await resetDb(); f = await outsideApproverFixture(); });

const waitingFor = async (who: Person) => {
  const { requests, cancellations } = await listOutsideLeaveWaiting(who.ctx);
  return { requests: requests.map((r) => r.id), cancellations: cancellations.map((c) => c.id) };
};
const NOTHING = { requests: [], cancellations: [] };
const balance = (who: Person) => ledgerBalance(who.employmentId, f.b.annualLeaveTypeId);
const approve = (who: Person, leaveRequestId: string) => decideLeave(who.ctx, { leaveRequestId, decision: 'approved' });
/** Everything about the employee the approver's own login can read directly, table by table. */
const directReads = (who: Person | SessionContext, subject: Person) => withTenant('ctx' in who ? who.ctx : who, async (tx) => {
  const [row] = await tx.execute<Record<string, number>>(sql`select
    (select count(*)::int from leave_request where employment_id=${subject.employmentId}::uuid) as requests,
    (select count(*)::int from leave_approval_step s join leave_request q on q.id=s.leave_request_id where q.employment_id=${subject.employmentId}::uuid) as steps,
    (select count(*)::int from leave_request_date where subject_employment_id=${subject.employmentId}::uuid) as dates,
    (select count(*)::int from leave_cancellation_request where employment_id=${subject.employmentId}::uuid) as cancellations,
    (select count(*)::int from leave_request_attachment where employment_id=${subject.employmentId}::uuid) as documents,
    (select count(*)::int from leave_ledger where employment_id=${subject.employmentId}::uuid) as ledger,
    (select count(*)::int from employment where id=${subject.employmentId}::uuid) as employment,
    (select count(*)::int from person where id=${subject.personId}::uuid) as person,
    (select count(*)::int from assignment where employment_id=${subject.employmentId}::uuid) as assignment`);
  return row!;
});
const SEES_NOTHING = { requests: 0, steps: 0, dates: 0, cancellations: 0, documents: 0, ledger: 0, employment: 0, person: 0, assignment: 0 };

describe('one request, for one turn', () => {
  it('nothing before the turn, the approved fields during it, nothing after it', async () => {
    await f.levels(['hr_admin', f.named(f.daniel)]);
    const other = await f.apply(await f.hire('Other Employee'), 1);
    const id = await f.apply(f.nurul);
    await owner.db.insert(schema.leaveRequestAttachment).values({ tenantId: f.b.tenantId, leaveRequestId: id, employmentId: f.nurul.employmentId,
      content: Buffer.from('fictional'), fileName: 'invitation.pdf', mimeType: 'application/pdf', sizeBytes: 9 });

    // Before: HR's level. The request reads like one that does not exist, on every door.
    expect(await waitingFor(f.daniel)).toEqual(NOTHING);
    expect(await outsideLeaveRequest(f.daniel.ctx, id)).toBeNull();
    await expect(approve(f.daniel, id)).rejects.toThrow(NOT_FOUND);
    await expect(approve(f.daniel, randomUUID())).rejects.toThrow(NOT_FOUND);

    // During.
    expect(await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' })).toMatchObject({ status: 'pending', advancedTo: 'specific_employee' });
    expect(await waitingFor(f.daniel)).toEqual({ requests: [id], cancellations: [] });
    const seen = await outsideLeaveRequest(f.daniel.ctx, id);
    expect(seen).toEqual({
      id, employmentId: f.nurul.employmentId, personId: f.nurul.personId, employee: 'Nurul Aina', employeeCode: expect.anything(), companyId: f.b.companyId,
      company: 'Contoh Retail Sdn Bhd', createdAt: expect.any(String), leaveType: 'Annual Leave', typeCode: 'ANNUAL', startDate: MON, endDate: addDays(MON, 2),
      days: '3.00', durationType: 'full_day', halfDayEdge: null, hours: null, fromTime: null, toTime: null, reason: 'My cousin\'s wedding', employeeRemark: null,
      hasDocument: true, currentStepIndex: 1, currentStepKind: 'specific_employee', stepCount: 2, dates: [], resubmittedFrom: null,
    });
    expect((await listPendingTasks(f.daniel.ctx, undefined, NO_MODULES)).filter((t) => t.kind === 'leave').map((t) => [t.id, t.subjectName])).toEqual([[id, 'Nurul Aina']]);
    // The company switcher narrows ordinary lists; a request that waits for this person is listed whatever it says.
    expect((await pendingLeaveTaskMetadata(f.daniel.ctx, [f.secondCompanyId])).map((t) => t.id)).toEqual([id]);
    expect(await directReads(f.daniel, f.nurul), 'the row itself stays closed, with everything beside it').toEqual(SEES_NOTHING);
    expect(await listLeaveRequests(f.daniel.ctx, undefined, 200, { status: 'pending' })).toEqual([]);
    expect(await outsideLeaveRequest(f.daniel.ctx, other)).toBeNull();

    // The decision: the last level, so the days come off.
    const before = await balance(f.nurul);
    expect(await approve(f.daniel, id)).toMatchObject({ status: 'approved' });
    expect(await f.status(id)).toBe('approved');
    expect(before - await balance(f.nurul)).toBe(3);

    // After.
    expect(await waitingFor(f.daniel)).toEqual(NOTHING);
    expect(await outsideLeaveRequest(f.daniel.ctx, id)).toBeNull();
    expect(await directReads(f.daniel, f.nurul)).toEqual(SEES_NOTHING);
    await expect(approve(f.daniel, id)).rejects.toThrow(NOT_FOUND);
  });

  it('ends when the employee withdraws, when HR clears the step, and when they reject', async () => {
    await f.levels([f.named(f.daniel), 'hr_admin']);
    const withdrawn = await f.apply(f.nurul, 0), cleared = await f.apply(f.nurul, 1), rejected = await f.apply(f.nurul, 2);
    expect((await waitingFor(f.daniel)).requests.sort()).toEqual([withdrawn, cleared, rejected].sort());
    await cancelOwnLeave(f.nurul.ctx, { leaveRequestId: withdrawn });
    expect(await decideLeave(f.hr, { leaveRequestId: cleared, decision: 'approved' })).toMatchObject({ advancedTo: 'hr_admin' });
    expect(await waitingFor(f.daniel)).toEqual({ requests: [rejected], cancellations: [] });
    await expect(decideLeave(f.daniel.ctx, { leaveRequestId: rejected, decision: 'rejected', rejectReason: ' ' })).rejects.toThrow(/reason/i);
    expect(await decideLeave(f.daniel.ctx, { leaveRequestId: rejected, decision: 'rejected', rejectReason: 'Fleet is short that week' })).toMatchObject({ status: 'rejected' });
    expect(await waitingFor(f.daniel)).toEqual(NOTHING);
    for (const id of [withdrawn, cleared, rejected]) await expect(approve(f.daniel, id)).rejects.toThrow(NOT_FOUND);
    expect(await f.status(cleared)).toBe('pending');
  });

  it('two sent at once: one decides, the other finds nothing, and the days come off once', async () => {
    await f.levels([f.named(f.daniel)]);
    const id = await f.apply(f.nurul), before = await balance(f.nurul);
    const results = await Promise.allSettled([approve(f.daniel, id), approve(f.daniel, id)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(String((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.message)).toMatch(/not found|already approved/);
    expect(before - await balance(f.nurul)).toBe(3);
  });

  it('a request already waiting when the approver joins the unit moves with the unit', async () => {
    await f.levels(['department_head', 'hr_admin']);
    await owner.db.update(schema.department).set({ headEmploymentId: f.daniel.employmentId }).where(eq(schema.department.id, f.b.deptA));
    const id = await f.apply(f.nurul);
    expect((await waitingFor(f.daniel)).requests).toEqual([id]);
    const next = await f.hire('Next Head', 'employee', 'second');
    await owner.db.update(schema.department).set({ headEmploymentId: next.employmentId }).where(eq(schema.department.id, f.b.deptA));
    expect(await waitingFor(f.daniel)).toEqual(NOTHING);
    expect((await waitingFor(next)).requests).toEqual([id]);
    await expect(approve(f.daniel, id)).rejects.toThrow(NOT_FOUND);
    expect(await approve(next, id)).toMatchObject({ status: 'pending', advancedTo: 'hr_admin' });
  });
});

describe('who gets it', () => {
  const unitHead = async () => {
    const [unit] = await owner.db.insert(schema.businessUnit).values({ tenantId: f.b.tenantId, companyId: f.b.companyId, code: 'BU1', name: 'Stores', headEmploymentId: f.daniel.employmentId }).returning({ id: schema.businessUnit.id });
    await owner.db.update(schema.department).set({ businessUnitId: unit!.id }).where(eq(schema.department.id, f.b.deptA));
  };
  const cases: [string, () => Promise<unknown[]>][] = [
    ['a Selected Employee', async () => [f.named(f.daniel), 'hr_admin']],
    ['a Selected Employee beside another approver on the same level', async () => [{ ...f.named(f.manager), alternates: [f.named(f.daniel)] }, 'hr_admin']],
    ['the head of the department', async () => { await owner.db.update(schema.department).set({ headEmploymentId: f.daniel.employmentId }).where(eq(schema.department.id, f.b.deptA)); return ['department_head', 'hr_admin']; }],
    ['the head of the business unit', async () => { await unitHead(); return ['business_unit_head', 'hr_admin']; }],
    ['the head of the business unit, as the alternate of a manager', async () => { await unitHead(); return [{ kind: 'direct_manager', alternates: ['business_unit_head'] }, 'hr_admin']; }],
    ['the manager\'s manager in another company', async () => { await f.line(f.manager, f.daniel); return ['manager_manager', 'hr_admin']; }],
  ];
  it.each(cases)('%s', async (_name, arrange) => {
    await f.levels(await arrange());
    const id = await f.apply(f.nurul), stranger = await f.hire('Stranger', 'employee', 'second');
    expect((await waitingFor(f.daniel)).requests).toEqual([id]);
    expect(await waitingFor(stranger)).toEqual(NOTHING);
    await expect(approve(stranger, id)).rejects.toThrow(NOT_FOUND);
    // The Home, bell and phone task owner and the page's one statement agree with the reader.
    expect((await pendingLeaveTaskMetadata(f.daniel.ctx)).map((t) => t.id)).toEqual([id]);
    const turn = await approvalsLeaveTurn(f.daniel.ctx, { decisions: true });
    expect([...turn.decides!.leave]).toEqual([id]);
    expect(turn.outside.requests.map((r) => r.id)).toEqual([id]);
    expect(await approve(f.daniel, id)).toMatchObject({ status: 'pending', advancedTo: 'hr_admin' });
    expect(await waitingFor(f.daniel)).toEqual(NOTHING);
  });

  it('a Direct Superior in another company, with and without a written level', async () => {
    const aina = await f.hire('Aina Without Manager');
    await f.line(aina, f.daniel);
    await f.levels(['direct_manager']);
    const plain = await f.apply(aina, 0);
    expect(await owner.db.select().from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, plain))).toEqual([]);
    await f.levels(['direct_manager', 'hr_admin']);
    const levelled = await f.apply(aina, 1);
    expect((await waitingFor(f.daniel)).requests.sort()).toEqual([plain, levelled].sort());
    expect(await outsideLeaveRequest(f.daniel.ctx, plain)).toMatchObject({ currentStepIndex: null, currentStepKind: null, stepCount: 0 });
    expect(await approve(f.daniel, plain)).toMatchObject({ status: 'approved' });
    expect(await approve(f.daniel, levelled)).toMatchObject({ status: 'pending', advancedTo: 'hr_admin' });
  });

  it('an approver who can see the employee anyway is not listed twice, and HR is not an outside approver', async () => {
    await f.levels([f.named(f.manager), 'hr_admin']);
    const id = await f.apply(f.nurul);
    expect(await waitingFor(f.manager)).toEqual(NOTHING);
    expect((await pendingLeaveTaskMetadata(f.manager.ctx)).map((t) => t.id)).toEqual([id]);
    expect(await listOutsideLeaveWaiting(f.hr)).toEqual(NOTHING);
    expect(await approve(f.manager, id)).toMatchObject({ advancedTo: 'hr_admin' });
    expect(await latestEventPayload(f.b.tenantId, id, 'leave-request.step.approved')).not.toHaveProperty('outsideReportingLine');
  });

  // A stand-in reads the leave requests of the people they cover for (7280) without seeing the employee, their balance or
  // their department. That is enough to pass a middle level and not enough for a last one, so an approver who is also a
  // stand-in needs their own turn like any other approver outside the reporting line. (What a stand-in decides as a
  // stand-in is 10430's: test/leave-stand-in-turn.test.ts.)
  it.each([['every approval', undefined], ['claims only', 'claims']] as const)('a Selected Employee who also stands in for the manager (%s) is listed once and gives the final approval', async (_name, module) => {
    const sara = await f.hire('Sara Standin');
    await f.coverFor(f.manager, sara, module);
    await f.levels(['direct_manager', f.named(sara)]);
    const id = await f.apply(f.nurul), before = await balance(f.nurul);
    // The first level is the manager's. It is hers only as far as she covers leave, and never in her own right.
    expect(await waitingFor(sara)).toEqual(NOTHING);
    expect((await pendingLeaveTaskMetadata(sara.ctx)).map((t) => t.id)).toEqual(module ? [] : [id]);
    await approve(f.manager, id);
    expect(await directReads(sara, f.nurul)).toMatchObject({ requests: 1, ledger: 0, employment: 0, assignment: 0 });
    expect((await waitingFor(sara)).requests).toEqual([id]);
    expect((await pendingLeaveTaskMetadata(sara.ctx)).map((t) => t.id)).toEqual([id]);
    const turn = await approvalsLeaveTurn(sara.ctx, { decisions: true });
    expect([[...turn.decides!.leave], turn.outside.requests.map((r) => r.id)]).toEqual([[id], [id]]);
    expect(await approve(sara, id)).toMatchObject({ status: 'approved' });
    expect(before - await balance(f.nurul)).toBe(3);
    expect(await waitingFor(sara)).toEqual(NOTHING);

    const cancellation = await f.cancel(f.nurul, id, [MON]);
    // UPDATED BY 10430: the manager's level of a cancellation also waits for a stand-in who covers leave.
    expect(await waitingFor(sara)).toEqual(module ? NOTHING : { requests: [], cancellations: [cancellation] });
    await decideLeaveCancellation(f.manager.ctx, { cancellationRequestId: cancellation, decision: 'approved' });
    expect(await waitingFor(sara)).toEqual({ requests: [], cancellations: [cancellation] });
    expect((await pendingLeaveCancellationTaskMetadata(sara.ctx)).map((t) => t.id)).toEqual([cancellation]);
    expect(await decideLeaveCancellation(sara.ctx, { cancellationRequestId: cancellation, decision: 'approved' })).toMatchObject({ status: 'approved' });
    expect(before - await balance(f.nurul)).toBe(2);
  });

  it('a department head in another company who also stands in for the manager gives the final approval', async () => {
    await owner.db.update(schema.department).set({ headEmploymentId: f.daniel.employmentId }).where(eq(schema.department.id, f.b.deptA));
    await f.coverFor(f.manager, f.daniel);
    await f.levels(['direct_manager', 'department_head']);
    const id = await f.apply(f.nurul), before = await balance(f.nurul);
    await approve(f.manager, id);
    expect((await pendingLeaveTaskMetadata(f.daniel.ctx)).map((t) => t.id)).toEqual([id]);
    expect(await approve(f.daniel, id)).toMatchObject({ status: 'approved' });
    expect(before - await balance(f.nurul)).toBe(3);
  });

  // One person, three roles: HR Admin of the second company only, the stand-in of Nurul's manager, and the last approver. As
  // the stand-in they read the request while it waits at the first company's HR level.
  it.each(['hr_admin', 'payroll'] as const)('an HR Admin of another company does not clear a %s level here, so they cannot approve the leave alone', async (first) => {
    const omar = await f.hire('Omar Otherhr', 'employee', 'second');
    await owner.db.insert(schema.roleAssignment).values({ tenantId: f.b.tenantId, appUserId: omar.ctx.userId!, companyId: f.secondCompanyId, role: 'hr_admin' });
    // The grants carry the company, as a login's do; roles alone would make an HR Admin of the whole group.
    omar.ctx = { ...omar.ctx, roles: ['employee', 'hr_admin'], grants: [{ role: 'employee', companyId: null }, { role: 'hr_admin', companyId: f.secondCompanyId }] };
    await f.coverFor(f.manager, omar);
    await f.levels([first, f.named(omar)]);
    const id = await f.apply(f.nurul), before = await balance(f.nurul);
    const refusal = first === 'payroll' ? 'Only Payroll or HR can decide this leave request' : 'Only HR can decide this leave request';
    expect(await directReads(omar, f.nurul), 'reads the request as a stand-in, and not the employee').toEqual({ ...SEES_NOTHING, requests: 1, steps: 2, dates: expect.any(Number) });
    await expect(approve(omar, id)).rejects.toThrow(refusal);
    await expect(decideLeave(omar.ctx, { leaveRequestId: id, decision: 'rejected', rejectReason: 'Stock count' })).rejects.toThrow(refusal);
    expect(await waitingFor(omar)).toEqual(NOTHING);

    expect(await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' })).toMatchObject({ status: 'pending', advancedTo: 'specific_employee' });
    expect(await approve(omar, id)).toMatchObject({ status: 'approved' });
    expect(before - await balance(f.nurul)).toBe(3);
    expect(await owner.db.select({ kind: schema.leaveApprovalStep.approverKind, status: schema.leaveApprovalStep.status, by: schema.leaveApprovalStep.decidedByUserId, mode: schema.leaveApprovalStep.actingMode })
      .from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, id)).orderBy(schema.leaveApprovalStep.stepIndex))
      .toMatchObject([{ kind: first, status: 'approved', by: f.hr.userId }, { kind: 'specific_employee', status: 'approved', by: omar.ctx.userId, mode: 'assigned' }]);
  });

  // A manager sees their own team, so the question cannot be whether they see the employee (owner: "Yes, for everyone").
  it('a manager who is an HR Admin of another company approves as the Direct Superior only', async () => {
    const mira = await f.hire('Mira Managerhr'), aina = await f.hire('Aina Reports');
    await f.line(aina, mira);
    await owner.db.insert(schema.roleAssignment).values({ tenantId: f.b.tenantId, appUserId: mira.ctx.userId!, companyId: f.secondCompanyId, role: 'hr_admin' });
    mira.ctx = { ...mira.ctx, roles: ['employee', 'hr_admin'], grants: [{ role: 'employee', companyId: null }, { role: 'hr_admin', companyId: f.secondCompanyId }] };
    await f.levels(['direct_manager', 'hr_admin']);
    const id = await f.apply(aina), before = await balance(aina);
    expect(await approve(mira, id), 'their own level').toMatchObject({ status: 'pending', advancedTo: 'hr_admin' });
    await expect(approve(mira, id)).rejects.toThrow('Only HR can decide this leave request');
    expect(await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' })).toMatchObject({ status: 'approved' });
    expect(before - await balance(aina)).toBe(3);
  });

  it('a Payroll step stays with HR', async () => {
    const paula = await f.hire('Paula Payroll', 'employee', 'second');
    await owner.db.insert(schema.roleAssignment).values({ tenantId: f.b.tenantId, appUserId: paula.ctx.userId!, companyId: null, role: 'payroll_partner' });
    paula.ctx = { ...paula.ctx, roles: ['employee', 'payroll_partner'] };
    await f.levels(['payroll', 'hr_admin']);
    const id = await f.apply(f.nurul);
    expect(await waitingFor(paula)).toEqual(NOTHING);
    expect(await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' })).toMatchObject({ advancedTo: 'hr_admin' });
  });

  it('nobody decides their own request, a leaver and an archived login get nothing, another customer neither', async () => {
    await f.levels([f.named(f.nurul), f.named(f.daniel)]);
    const id = await f.apply(f.nurul);
    expect(await waitingFor(f.nurul)).toEqual(NOTHING);
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    expect((await waitingFor(f.daniel)).requests).toEqual([id]);
    const other = await seedBase();
    const foreign: SessionContext = { tenantId: other.tenantId, userId: await createAppUser(other.tenantId, null, 'employee'), personId: null, roles: ['employee'], entitlements: harnessSnapshot(other.tenantId) };
    expect(await listOutsideLeaveWaiting(foreign)).toEqual(NOTHING);
    expect(await listOutsideLeaveWaiting({ ...f.daniel.ctx, tenantId: other.tenantId, entitlements: harnessSnapshot(other.tenantId) })).toEqual(NOTHING);
    await owner.db.update(schema.employment).set({ terminatedOn: addDays(APPLY_ON, -400) }).where(eq(schema.employment.id, f.daniel.employmentId));
    expect(await waitingFor(f.daniel)).toEqual(NOTHING);
    await owner.db.update(schema.employment).set({ terminatedOn: null }).where(eq(schema.employment.id, f.daniel.employmentId));
    expect((await waitingFor(f.daniel)).requests).toEqual([id]);
    await owner.db.update(schema.appUser).set({ archivedAt: new Date() }).where(eq(schema.appUser.id, f.daniel.ctx.userId!));
    expect(await waitingFor(f.daniel)).toEqual(NOTHING);
    await expect(approve(f.daniel, id)).rejects.toThrow();
    expect(await f.status(id)).toBe('pending');
  });

  it('an AI agent under the approver\'s login gets none of it', async () => {
    await f.levels([f.named(f.daniel)]);
    const id = await f.apply(f.nurul);
    const asAgent = <T extends Record<string, unknown>>(read: ReturnType<typeof sql>) => withTenant(f.daniel.ctx, async (tx) => {
      await tx.execute(sql`select set_config('app.ai_agent_acting','{"v":1}',true)`);
      return tx.execute<T>(read);
    });
    expect([...await asAgent(sql`select id from app.leave_waiting_outside('leave.application')`)]).toEqual([]);
    expect([...await asAgent(sql`select id from app.leave_requests_waiting_outside(${id}::uuid,1)`)]).toEqual([]);
    // No window either, and no row of one. The table also refuses an acting session itself (test/agent-run-acting.test.ts).
    const windows = async () => (await owner.client<{ n: number }[]>`select count(*)::int as n from app.leave_decision_window`)[0]!.n;
    const none = await windows();
    expect([...await asAgent(sql`select app.open_leave_decision('leave.application',${id}::uuid) as opened`)]).toEqual([{ opened: false }]);
    expect(await windows()).toBe(none);
    expect((await waitingFor(f.daniel)).requests).toEqual([id]);
    // The person decides the same request, which leaves one row; then a cancellation, the same way.
    await approve(f.daniel, id);
    const decided = await windows();
    expect(decided).toBe(none + 1);
    const cancellation = await f.cancel(f.nurul, id, [MON]);
    expect([...await asAgent(sql`select id from app.leave_waiting_outside('leave.cancellation')`)]).toEqual([]);
    expect([...await asAgent(sql`select app.open_leave_decision('leave.cancellation',${cancellation}::uuid) as opened`)]).toEqual([{ opened: false }]);
    expect(await windows()).toBe(decided);
    expect((await waitingFor(f.daniel)).cancellations).toEqual([cancellation]);
  });
});

describe('the decision is the ordinary one', () => {
  // Date by date needs a single level: a Direct Superior in another company (no written step) or one named person.
  it.each([['a Direct Superior', 0], ['a Selected Employee', 1]] as const)('a request decided date by date by %s: the dates are listed, two are approved and one rejected, and only the approved days come off', async (_name, steps) => {
    await f.dateByDate(true);
    const aina = await f.hire('Aina Without Manager');
    if (steps === 0) await f.line(aina, f.daniel);
    await f.levels([steps === 0 ? 'direct_manager' : f.named(f.daniel)]);
    const id = await f.apply(aina), before = await balance(aina);
    expect((await outsideLeaveRequest(f.daniel.ctx, id))!.stepCount).toBe(steps);
    const dates = [MON, addDays(MON, 1), addDays(MON, 2)];
    expect((await outsideLeaveRequest(f.daniel.ctx, id))!.dates).toEqual(dates.map((leaveDate) => ({ leaveDate, days: '1.00', status: 'pending' })));
    expect(await leaveRequestDateBreakdown(f.daniel.ctx, id)).toEqual([]);
    await decideLeaveDates(f.daniel.ctx, { leaveRequestId: id, decisions: [{ leaveDate: dates[0]!, decision: 'approved' },
      { leaveDate: dates[1]!, decision: 'approved' }, { leaveDate: dates[2]!, decision: 'rejected', rejectReason: 'Stock count' }] });
    expect(await f.status(id)).toBe('approved');
    expect(before - await balance(aina)).toBe(2);
    expect(await waitingFor(f.daniel)).toEqual(NOTHING);
    // Their history says it date by date. The closing event would claim all three dates as approved.
    const rows = shapeApprovalHistoryItems((await approvalHistoryPage(f.daniel.ctx, { module: 'leave' }, parseKeysetPageQuery({}))).rows);
    expect(rows.map((r) => `${r.leaveDates?.startDate} ${r.leaveDates?.endDate} ${r.actionKey}`).sort()).toEqual([
      `${dates[0]} ${dates[0]} approved`, `${dates[1]} ${dates[1]} approved`, `${dates[2]} ${dates[2]} rejected`]);
  });

  it('a cancellation of approved leave: it waits for the same person, shows the approved fields, and gives the days back', async () => {
    await f.levels([f.named(f.daniel)]);
    const id = await f.apply(f.nurul), before = await balance(f.nurul);
    await approve(f.daniel, id);
    const cancelled = [addDays(MON, 1), addDays(MON, 2)];
    const cancellation = await f.cancel(f.nurul, id, cancelled);
    expect(await waitingFor(f.daniel)).toEqual({ requests: [], cancellations: [cancellation] });
    expect(await outsideLeaveCancellation(f.daniel.ctx, cancellation)).toEqual({
      id: cancellation, leaveRequestId: id, employmentId: f.nurul.employmentId, personId: f.nurul.personId, employee: 'Nurul Aina', employeeCode: expect.anything(),
      companyId: f.b.companyId, company: 'Contoh Retail Sdn Bhd', createdAt: expect.any(String), leaveType: 'Annual Leave', typeCode: 'ANNUAL',
      originalStart: MON, originalEnd: addDays(MON, 2), cancelDates: cancelled, remainingDates: [MON], requestedDays: '2.00', reason: 'The wedding moved',
      currentStepIndex: 0, currentStepKind: 'specific_employee', stepCount: 1,
    });
    // HR's ordinary list shows the same remaining dates.
    expect((await listPendingLeaveCancellations(f.hr)).map((c) => [c.id, c.remainingDates])).toEqual([[cancellation, [MON]]]);
    expect((await pendingLeaveCancellationTaskMetadata(f.daniel.ctx)).map((t) => t.id)).toEqual([cancellation]);
    expect(await listPendingLeaveCancellations(f.daniel.ctx)).toEqual([]);
    expect(await directReads(f.daniel, f.nurul)).toEqual(SEES_NOTHING);
    const stranger = await f.hire('Stranger', 'employee', 'second');
    await expect(decideLeaveCancellation(stranger.ctx, { cancellationRequestId: cancellation, decision: 'approved' })).rejects.toThrow(/not found/);
    expect(await decideLeaveCancellation(f.daniel.ctx, { cancellationRequestId: cancellation, decision: 'approved' })).toMatchObject({ status: 'approved' });
    expect(before - await balance(f.nurul)).toBe(1);
    expect(await waitingFor(f.daniel)).toEqual(NOTHING);
  });

  it('a request that cannot be approved stays waiting, and the approver is told only that HR must check it', async () => {
    await f.levels([f.named(f.daniel)]);
    const id = await f.apply(f.nurul);
    await owner.db.insert(schema.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: f.b.annualLeaveTypeId, entryType: 'adjustment', days: '-19.00', effectiveOn: APPLY_ON });
    const refusal = await approve(f.daniel, id).then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(LeaveOutsideApproverReviewError);
    expect((refusal as Error).message).toBe('This request was not approved. HR needs to check it before it can be approved. Please contact HR.');
    // HR, who may see the balance, is told the reason.
    await expect(decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' })).rejects.toThrow(/balance/i);
    expect(await f.status(id)).toBe('pending');
    expect((await waitingFor(f.daniel)).requests).toEqual([id]);
    expect(await directReads(f.daniel, f.nurul)).toEqual(SEES_NOTHING);
  });
});

describe('the decision window', () => {
  const windowed = (who: Person, steps: ReturnType<typeof sql>[]) => withTenant(who.ctx, async (tx) => {
    const out: unknown[] = [];
    for (const step of steps) out.push((await tx.execute<{ v: unknown }>(step))[0]?.v);
    return out;
  });
  it('opens for the waiting request only, once in a transaction, for one employee, and closes', async () => {
    await f.levels([f.named(f.daniel)]);
    const id = await f.apply(f.nurul), neighbour = await f.hire('Neighbour');
    const sees = (who: Person) => sql`select count(*)::int as v from leave_ledger where employment_id=${who.employmentId}::uuid`;
    const open = (target: string) => sql`select app.open_leave_decision('leave.application',${target}::uuid) as v`;
    const close = sql`select app.close_leave_decision() as v`;
    expect(await windowed(f.daniel, [open(randomUUID()), sees(f.nurul), open(id), sees(f.nurul), sees(neighbour), close, sees(f.nurul), open(id), sees(f.nurul)]))
      .toEqual([false, 0, true, 1, 0, true, 0, false, 0]);
    expect(await windowed(f.daniel, [sees(f.nurul)]), 'gone with its transaction').toEqual([0]);
    expect(await windowed(neighbour, [open(id), sees(f.nurul)])).toEqual([false, 0]);
  });
  it('a setting typed by hand opens nothing, and the table and the owner functions are out of reach', async () => {
    await f.levels([f.named(f.daniel)]);
    const id = await f.apply(f.nurul);
    for (const value of ['leave', 'on', f.nurul.employmentId, id]) {
      expect(await windowed(f.daniel, [sql`select set_config('app.attendance_final_window',${value},true) as v`, sql`select count(*)::int as v from leave_request where id=${id}::uuid`])).toEqual([value, 0]);
    }
    for (const forbidden of [sql`select count(*) from app.leave_decision_window`, sql`select app.leave_decision_window_employment()`,
      sql`select * from app.leave_request_outside_targets(null)`, sql`select * from app.leave_cancellation_outside_targets(null)`, sql`select * from app.leave_turn_caller()`]) {
      const refused = await withTenant(f.daniel.ctx, (tx) => tx.execute(forbidden)).then(() => null, (error: { cause?: { code?: string }; code?: string }) => error.cause?.code ?? error.code);
      expect(refused).toBe('42501');
    }
  });
});

describe('what stays in Approval History', () => {
  const history = async (ctx: SessionContext, decider?: string) =>
    (await approvalHistoryPage(ctx, { module: 'leave', deciderEmploymentId: decider }, parseKeysetPageQuery({ size: '50' })));
  it('the approver keeps their own decision, reduced to the name, the dates and the outcome; HR keeps the full record', async () => {
    await f.levels([f.named(f.daniel), 'hr_admin']);
    const stepped = await f.apply(f.nurul, 0), rejected = await f.apply(f.nurul, 1);
    await approve(f.daniel, stepped);
    await decideLeave(f.daniel.ctx, { leaveRequestId: rejected, decision: 'rejected', rejectReason: 'Fleet is short that week' });
    await decideLeave(f.hr, { leaveRequestId: stepped, decision: 'approved' });
    const mine = await history(f.daniel.ctx, f.daniel.employmentId);
    expect(mine.rows.map((r) => [r.aggregateId, r.eventType, r.subjectName, r.payload])).toEqual([
      [rejected, 'leave-request.rejected', 'Nurul Aina', { decision: 'rejected', actingMode: 'assigned', leaveDates: { startDate: addDays(MON, 7), endDate: addDays(MON, 9) } }],
      [stepped, 'leave-request.step.approved', 'Nurul Aina', { actingMode: 'assigned', leaveDates: { startDate: MON, endDate: addDays(MON, 2) } }],
    ]);
    expect(mine.total).toEqual({ count: 2, capped: false });
    expect(shapeApprovalHistoryItems(mine.rows).map((i) => [i.actionKey, i.leaveDates])).toEqual([
      ['rejected', { startDate: addDays(MON, 7), endDate: addDays(MON, 9) }], ['stepApproved', { startDate: MON, endDate: addDays(MON, 2) }]]);
    expect(JSON.stringify(mine.rows)).not.toMatch(/Annual|wedding|Fleet/);
    const hr = await history(f.hr);
    expect(hr.rows).toHaveLength(3);
    expect(hr.rows.find((r) => r.aggregateId === rejected)!.payload).toMatchObject({ decision: 'rejected', rejectReason: 'Fleet is short that week' });
    // Somebody else's decision never appears, and the filters read the reduced rows like any other.
    expect((await history((await f.hire('Stranger', 'employee', 'second')).ctx)).rows).toEqual([]);
    expect((await approvalHistoryPage(f.daniel.ctx, { action: 'rejected' }, parseKeysetPageQuery({}))).rows.map((r) => r.aggregateId)).toEqual([rejected]);
  });

  it('the record of the decision itself, which a login may read, names no leave type and no reason', async () => {
    // d5444f97: the payroll note that named the leave type is gone from every approval, also where its switch is still stored.
    await owner.db.update(schema.leaveType).set({ sendToPayroll: true }).where(eq(schema.leaveType.id, f.b.annualLeaveTypeId));
    await f.levels([f.named(f.daniel)]);
    const id = await f.apply(f.nurul), ordinary = await f.apply(f.nurul, 1);
    await approve(f.daniel, id);
    await decideLeave(f.hr, { leaveRequestId: ordinary, decision: 'approved' });
    const own = await withTenant(f.daniel.ctx, async (tx) => [...await tx.execute<{ payload: Record<string, unknown> }>(sql`select payload from domain_event where aggregate_id in (${id}::uuid,${ordinary}::uuid)`)]);
    expect(own).toHaveLength(1);
    expect(own[0]!.payload).toMatchObject({ decision: 'approved', outsideReportingLine: { startDate: MON, endDate: addDays(MON, 2) } });
    expect(JSON.stringify(own)).not.toMatch(/leaveType|ANNUAL|Annual|wedding/);
    const ordinaryPayload = await latestEventPayload(f.b.tenantId, ordinary, 'leave-request.approved');
    expect(ordinaryPayload).toMatchObject({ decision: 'approved' });
    expect(ordinaryPayload).not.toHaveProperty('payrollImpact');
  });

  it('an approver who later manages the employee reads the ordinary record, once', async () => {
    const siti = await f.hire('Siti Colleague');
    await f.levels([f.named(siti)]);
    const id = await f.apply(f.nurul);
    await approve(siti, id);
    expect((await history(siti.ctx)).rows.map((r) => r.payload)).toEqual([{ decision: 'approved', actingMode: 'assigned', leaveDates: { startDate: MON, endDate: addDays(MON, 2) } }]);
    await owner.db.update(schema.reportingLine).set({ managerEmploymentId: siti.employmentId }).where(eq(schema.reportingLine.subordinateEmploymentId, f.nurul.employmentId));
    const [row, ...rest] = (await history(siti.ctx)).rows;
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ aggregateId: id, payload: { outsideReportingLine: { startDate: MON, endDate: addDays(MON, 2) } } });
    expect(row!.payload).not.toHaveProperty('leaveDates');
  });
});
