/**
 * Migration 10430 — a stand-in gives the final decision on leave, and sees and decides the cancellations that wait for the
 * person they stand in for (owner, 22 December 2026; docs/adr/2026-12-22-leave-stand-in-final-decision.md).
 *
 * test/leave-stand-in-final-decision.test.ts holds the decisions themselves. This file holds their limits:
 *  1. a stand-in reads the cancellation with the approved fields while it waits, and nothing else about the employee,
 *     before, during and after;
 *  2. who gets nothing: a cover for another module, an ended one, one in another company, a stranger and an AI agent;
 *  3. the stand-in of a department head, a business unit head or a manager's manager sees and decides the request during that
 *     level only, with the approved fields (owner, 22 December 2026: "Yes, add it"), and never the head's own leave;
 *  4. a refusal they may not understand says only that HR must check;
 *  5. an HR Admin of another company who stands in here decides as a stand-in only, never as this company's HR;
 *  6. the decision window opens for the one waiting request, once in a transaction, and closes.
 */
import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant } from '../db/client';
import { decideLeave, decideLeaveCancellation, decideLeaveDates } from '../core/leave';
import { LeaveOutsideApproverReviewError, listOutsideLeaveWaiting, outsideLeaveCancellation, outsideLeaveRequest, pendingLeaveCancellationTaskMetadata, pendingLeaveTaskMetadata } from '../packs/leave/service';
import { approvalsLeaveTurn } from '../core/account-task-bundle';
import { listPendingTasks } from '../core/approvals-inbox';
import { approvalHistoryPage, listPendingLeaveCancellations } from '../core/read';
import { parseKeysetPageQuery } from '../lib/pagination';
import { closeAll, latestEventPayload, ledgerBalance, migrateTestDb, owner, resetDb } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, TODAY, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

const NO_MODULES = { attendance: false, claims: false, performance: false, rewards: false, probation: false } as const;
const NOTHING = { requests: [], cancellations: [] };
const NOT_FOUND = 'leave request not found (or not visible)';
const CANCELLED = [addDays(MON, 1), addDays(MON, 2)];
let f: OutsideApproverFixture;
let sara: Person;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { await resetDb(); f = await outsideApproverFixture(); sara = await f.hire('Sara Standin'); });

const waitingFor = async (who: Person) => {
  const { requests, cancellations } = await listOutsideLeaveWaiting(who.ctx);
  return { requests: requests.map((r) => r.id), cancellations: cancellations.map((c) => c.id) };
};
const balance = (who: Person) => ledgerBalance(who.employmentId, f.b.annualLeaveTypeId);
const approve = (who: Person, leaveRequestId: string) => decideLeave(who.ctx, { leaveRequestId, decision: 'approved' });
const decideCancellation = (who: Person, cancellationRequestId: string, decision: 'approved' | 'rejected' = 'approved') =>
  decideLeaveCancellation(who.ctx, { cancellationRequestId, decision });
/** What the stand-in's own login reads directly about the employee: the leave requests of 7280 and nothing beside them. */
const directReads = (who: Person, subject: Person) => withTenant(who.ctx, async (tx) => (await tx.execute<Record<string, number>>(sql`select
    (select count(*)::int from leave_request where employment_id=${subject.employmentId}::uuid) as requests,
    (select count(*)::int from leave_cancellation_request where employment_id=${subject.employmentId}::uuid) as cancellations,
    (select count(*)::int from leave_request_attachment where employment_id=${subject.employmentId}::uuid) as documents,
    (select count(*)::int from leave_ledger where employment_id=${subject.employmentId}::uuid) as ledger,
    (select count(*)::int from employment where id=${subject.employmentId}::uuid) as employment,
    (select count(*)::int from person where id=${subject.personId}::uuid) as person,
    (select count(*)::int from assignment where employment_id=${subject.employmentId}::uuid) as assignment`))[0]!);
const CLOSED = { cancellations: 0, documents: 0, ledger: 0, employment: 0, person: 0, assignment: 0 };
const ONLY_REQUESTS = { requests: 1, ...CLOSED };
const SEES_NOTHING = { requests: 0, ...CLOSED };
/** Three days approved by the manager at a single Direct Superior level, and the employee asks to give two back. */
const cancellationOf = async (who: Person, week = 0) => {
  await f.levels(['direct_manager']);
  const id = await f.apply(who, week);
  await approve(f.manager, id);
  return { id, cancellation: await f.cancel(who, id, CANCELLED.map((day) => addDays(day, 7 * week))) };
};

describe('a cancellation that waits for the person they stand in for', () => {
  it('is listed with the approved fields, decided once, and nothing else about the employee opens', async () => {
    await f.coverFor(f.manager, sara);
    const { id, cancellation } = await cancellationOf(f.nurul), before = await balance(f.nurul);
    expect(await waitingFor(sara)).toEqual({ requests: [], cancellations: [cancellation] });
    expect(await outsideLeaveCancellation(sara.ctx, cancellation)).toEqual({
      id: cancellation, leaveRequestId: id, employmentId: f.nurul.employmentId, personId: f.nurul.personId, employee: 'Nurul Aina', employeeCode: expect.anything(),
      companyId: f.b.companyId, company: 'Contoh Retail Sdn Bhd', createdAt: expect.any(String), leaveType: 'Annual Leave', typeCode: 'ANNUAL',
      originalStart: MON, originalEnd: addDays(MON, 2), cancelDates: CANCELLED, remainingDates: [MON], requestedDays: '2.00', reason: 'The wedding moved',
      currentStepIndex: null, currentStepKind: null, stepCount: 0,
    });
    // Home, the bell and the phone's task owner, the inbox and the page's one statement all agree.
    expect((await pendingLeaveCancellationTaskMetadata(sara.ctx)).map((t) => t.id)).toEqual([cancellation]);
    expect((await listPendingTasks(sara.ctx, undefined, NO_MODULES)).map((t) => [t.kind, t.id, t.subjectName])).toEqual([['leaveCancellation', cancellation, 'Nurul Aina']]);
    const turn = await approvalsLeaveTurn(sara.ctx, { decisions: true });
    expect([[...turn.decides!.cancellations], turn.outside.cancellations.map((c) => c.id)]).toEqual([[cancellation], [cancellation]]);
    // The rows stay closed: the manager reads theirs in the ordinary way, the stand-in only through the reader.
    expect(await listPendingLeaveCancellations(sara.ctx)).toEqual([]);
    expect((await listPendingLeaveCancellations(f.manager.ctx)).map((c) => c.id)).toEqual([cancellation]);
    expect(await waitingFor(f.manager)).toEqual(NOTHING);
    expect(await directReads(sara, f.nurul)).toEqual(ONLY_REQUESTS);

    expect(await decideCancellation(sara, cancellation)).toMatchObject({ status: 'approved' });
    expect(before - await balance(f.nurul)).toBe(-2);
    expect(await waitingFor(sara)).toEqual(NOTHING);
    expect(await outsideLeaveCancellation(sara.ctx, cancellation)).toBeNull();
    expect(await directReads(sara, f.nurul)).toMatchObject(CLOSED);
    await expect(decideCancellation(sara, cancellation)).rejects.toThrow(/not found/);
    expect(before - await balance(f.nurul)).toBe(-2);
  });

  it('two sent at once: one decides, and the days come back once', async () => {
    await f.coverFor(f.manager, sara);
    const { cancellation } = await cancellationOf(f.nurul), before = await balance(f.nurul);
    const results = await Promise.allSettled([decideCancellation(sara, cancellation), decideCancellation(sara, cancellation)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await balance(f.nurul) - before).toBe(2);
  });

  it('follows the levels: not before the manager\'s level, and HR still decides after it', async () => {
    await f.coverFor(f.manager, sara);
    await f.levels(['hr_admin', 'direct_manager', 'payroll']);
    const id = await f.apply(f.nurul);
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    await approve(f.manager, id);
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    const cancellation = await f.cancel(f.nurul, id, CANCELLED), before = await balance(f.nurul);
    expect(await waitingFor(sara)).toEqual(NOTHING);
    await expect(decideCancellation(sara, cancellation)).rejects.toThrow(/not found/);
    await decideLeaveCancellation(f.hr, { cancellationRequestId: cancellation, decision: 'approved' });
    expect(await outsideLeaveCancellation(sara.ctx, cancellation)).toMatchObject({ currentStepIndex: 1, currentStepKind: 'direct_manager', stepCount: 3 });
    expect(await decideCancellation(sara, cancellation)).toMatchObject({ status: 'pending', advancedTo: 'payroll' });
    expect(await waitingFor(sara)).toEqual(NOTHING);
    expect(await balance(f.nurul)).toBe(before);
  });
});

describe('who gets nothing', () => {
  const refusedEverything = async (who: Person, request: string, cancellation: string) => {
    expect(await waitingFor(who)).toEqual(NOTHING);
    expect(await outsideLeaveCancellation(who.ctx, cancellation)).toBeNull();
    expect(await pendingLeaveCancellationTaskMetadata(who.ctx)).toEqual([]);
    expect(await pendingLeaveTaskMetadata(who.ctx)).toEqual([]);
    await expect(decideCancellation(who, cancellation)).rejects.toThrow(/not found/);
    await expect(approve(who, request)).rejects.toThrow();
    expect(await f.status(request)).toBe('pending');
  };
  it.each([
    ['someone who stands in for nobody', async () => sara],
    ['a stand-in for claims only', async () => { await f.coverFor(f.manager, sara, 'claims'); return sara; }],
    ['a stand-in whose cover ended yesterday', async () => {
      await f.coverFor(f.manager, sara);
      await owner.db.update(schema.reportingLine).set({ validTo: addDays(TODAY, -1) }).where(and(eq(schema.reportingLine.lineType, 'delegate'), eq(schema.reportingLine.managerEmploymentId, sara.employmentId)));
      return sara;
    }],
    ['a stand-in whose cover starts next week', async () => {
      await f.coverFor(f.manager, sara);
      await owner.db.update(schema.reportingLine).set({ validFrom: addDays(TODAY, 7) }).where(and(eq(schema.reportingLine.lineType, 'delegate'), eq(schema.reportingLine.managerEmploymentId, sara.employmentId)));
      return sara;
    }],
    ['a stand-in from another company, without a cover that names this one', async () => { await f.coverFor(f.manager, f.daniel); return f.daniel; }],
  ] as [string, () => Promise<Person>][])('%s', async (_name, arrange) => {
    const { cancellation } = await cancellationOf(f.nurul), request = await f.apply(f.nurul, 1);
    await refusedEverything(await arrange(), request, cancellation);
  });

  it('a cover for leave requests only decides the request and is not shown the cancellation', async () => {
    await f.coverFor(f.manager, sara, 'leave');
    await owner.db.update(schema.reportingLineScope).set({ taskType: 'leave.application' });
    const { cancellation } = await cancellationOf(f.nurul), request = await f.apply(f.nurul, 1);
    expect(await waitingFor(sara)).toEqual(NOTHING);
    await expect(decideCancellation(sara, cancellation)).rejects.toThrow(/not found/);
    expect(await approve(sara, request)).toMatchObject({ status: 'approved' });
  });

  it('a stand-in\'s own cancellation, and an AI agent under their login', async () => {
    await f.coverFor(f.manager, sara);
    await f.line(sara, f.manager);
    const { cancellation: own } = await cancellationOf(sara);
    expect(await waitingFor(sara)).toEqual(NOTHING);
    await expect(decideCancellation(sara, own)).rejects.toThrow();
    const { cancellation } = await cancellationOf(f.nurul, 1);
    const asAgent = <T extends Record<string, unknown>>(read: ReturnType<typeof sql>) => withTenant(sara.ctx, async (tx) => {
      await tx.execute(sql`select set_config('app.ai_agent_acting','{"v":1}',true)`);
      return [...await tx.execute<T>(read)];
    });
    expect(await asAgent(sql`select id from app.leave_waiting_outside('leave.cancellation')`)).toEqual([]);
    expect(await asAgent(sql`select id from app.leave_cancellations_waiting_outside(${cancellation}::uuid,1)`)).toEqual([]);
    expect(await asAgent(sql`select app.open_leave_stand_in_decision('leave.cancellation',${cancellation}::uuid) as opened`)).toEqual([{ opened: false }]);
    expect(await waitingFor(sara)).toEqual({ requests: [], cancellations: [cancellation] });
  });

  // app.leave_decision_window refuses an acting session itself (10420's a_ai_agent_no_decision). The stand-in's opener stops
  // before it writes there, so an agent reads false and not an error.
  it('an AI agent under their login opens no window and leaves no row of one, for a request or a cancellation; the person does', async () => {
    await f.coverFor(f.manager, sara);
    await f.levels(['direct_manager']);
    const windows = async () => (await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from app.leave_decision_window`))[0]!.n;
    const agentOpens = (task: 'leave.application' | 'leave.cancellation', target: string) => withTenant(sara.ctx, async (tx) => {
      await tx.execute(sql`select set_config('app.ai_agent_acting','{"v":1}',true)`);
      return (await tx.execute<{ opened: boolean }>(sql`select app.open_leave_stand_in_decision(${task},${target}::uuid) as opened`))[0]!.opened;
    });
    const request = await f.apply(f.nurul), none = await windows();
    expect(await agentOpens('leave.application', request)).toBe(false);
    expect(await windows()).toBe(none);
    expect(await approve(sara, request)).toMatchObject({ status: 'approved' });
    expect(await windows()).toBe(none + 1);
    const cancellation = await f.cancel(f.nurul, request, CANCELLED);
    expect(await agentOpens('leave.cancellation', cancellation)).toBe(false);
    expect(await windows()).toBe(none + 1);
    expect(await decideCancellation(sara, cancellation)).toMatchObject({ status: 'approved' });
    expect(await windows()).toBe(none + 2);
  });
});

describe('the stand-in of a head or of a manager\'s manager', () => {
  const headOf = async (who: Person, kind: 'department_head' | 'business_unit_head') => {
    if (kind === 'department_head') { await owner.db.update(schema.department).set({ headEmploymentId: who.employmentId }).where(eq(schema.department.id, f.b.deptA)); return; }
    const [unit] = await owner.db.insert(schema.businessUnit).values({ tenantId: f.b.tenantId, companyId: f.b.companyId, code: 'BU1', name: 'Stores', headEmploymentId: who.employmentId }).returning({ id: schema.businessUnit.id });
    await owner.db.update(schema.department).set({ businessUnitId: unit!.id }).where(eq(schema.department.id, f.b.deptA));
  };
  it.each(['department_head', 'business_unit_head'] as const)('%s who is also the Direct Superior: the stand-in gives the final approval and decides the cancellation', async (kind) => {
    await headOf(f.manager, kind);
    await f.coverFor(f.manager, sara);
    await f.levels([kind]);
    const id = await f.apply(f.nurul), before = await balance(f.nurul);
    expect((await pendingLeaveTaskMetadata(sara.ctx)).map((t) => t.id)).toEqual([id]);
    expect(await approve(sara, id)).toMatchObject({ status: 'approved' });
    expect(before - await balance(f.nurul)).toBe(3);
    const cancellation = await f.cancel(f.nurul, id, CANCELLED);
    expect(await outsideLeaveCancellation(sara.ctx, cancellation)).toMatchObject({ currentStepKind: kind, stepCount: 1 });
    expect(await decideCancellation(sara, cancellation)).toMatchObject({ status: 'approved' });
    expect(before - await balance(f.nurul)).toBe(1);
  });
  it('as the alternate of another approver on the same level', async () => {
    await headOf(f.manager, 'department_head');
    await f.coverFor(f.manager, sara);
    await f.levels([{ ...f.named(f.daniel), alternates: ['department_head'] }]);
    const id = await f.apply(f.nurul), before = await balance(f.nurul);
    expect(await approve(sara, id)).toMatchObject({ status: 'approved' });
    expect(before - await balance(f.nurul)).toBe(3);
  });
  /** Hana holds this level for Nurul and is not Nurul's Direct Superior. */
  const HELD = ['department_head', 'business_unit_head', 'manager_manager'] as const;
  const holder = async (kind: typeof HELD[number]) => {
    const hana = await f.hire('Hana Head', 'manager');
    if (kind === 'manager_manager') await f.line(f.manager, hana); else await headOf(hana, kind);
    return hana;
  };
  it.each(HELD)('%s: sees the request during that level only, gives the last approval, and decides the cancellation', async (kind) => {
    await f.coverFor(await holder(kind), sara);
    await f.levels(['direct_manager', kind]);
    const id = await f.apply(f.nurul), before = await balance(f.nurul);
    expect(await waitingFor(sara), 'the manager\'s level comes first').toEqual(NOTHING);
    expect(await outsideLeaveRequest(sara.ctx, id)).toBeNull();
    await expect(approve(sara, id)).rejects.toThrow(NOT_FOUND);

    expect(await approve(f.manager, id)).toMatchObject({ status: 'pending', advancedTo: kind });
    expect(await waitingFor(sara)).toEqual({ requests: [id], cancellations: [] });
    expect(await outsideLeaveRequest(sara.ctx, id)).toEqual({
      id, employmentId: f.nurul.employmentId, personId: f.nurul.personId, employee: 'Nurul Aina', employeeCode: expect.anything(), companyId: f.b.companyId,
      company: 'Contoh Retail Sdn Bhd', createdAt: expect.any(String), leaveType: 'Annual Leave', typeCode: 'ANNUAL', startDate: MON, endDate: addDays(MON, 2),
      days: '3.00', durationType: 'full_day', halfDayEdge: null, hours: null, fromTime: null, toTime: null, reason: 'My cousin\'s wedding', employeeRemark: null,
      hasDocument: false, currentStepIndex: 1, currentStepKind: kind, stepCount: 2, dates: [], resubmittedFrom: null,
    });
    expect((await pendingLeaveTaskMetadata(sara.ctx)).map((t) => t.id)).toEqual([id]);
    expect((await listPendingTasks(sara.ctx, undefined, NO_MODULES)).map((t) => [t.kind, t.id, t.subjectName])).toEqual([['leave', id, 'Nurul Aina']]);
    const turn = await approvalsLeaveTurn(sara.ctx, { decisions: true });
    expect([[...turn.decides!.leave], turn.outside.requests.map((q) => q.id)]).toEqual([[id], [id]]);
    expect(await directReads(sara, f.nurul), 'the rows stay closed').toEqual(SEES_NOTHING);

    expect(await approve(sara, id)).toMatchObject({ status: 'approved' });
    expect(before - await balance(f.nurul)).toBe(3);
    const [request] = await owner.db.select({ mode: schema.leaveRequest.decidedActingMode, by: schema.leaveRequest.decidedByUserId }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id));
    expect(request).toEqual({ mode: 'delegate', by: sara.ctx.userId });
    expect(await waitingFor(sara)).toEqual(NOTHING);
    expect(await outsideLeaveRequest(sara.ctx, id)).toBeNull();
    expect(await directReads(sara, f.nurul)).toEqual(SEES_NOTHING);
    await expect(approve(sara, id)).rejects.toThrow(NOT_FOUND);

    const cancellation = await f.cancel(f.nurul, id, CANCELLED);
    expect(await waitingFor(sara)).toEqual(NOTHING);
    await decideCancellation(f.manager, cancellation);
    expect(await outsideLeaveCancellation(sara.ctx, cancellation)).toMatchObject({ currentStepIndex: 1, currentStepKind: kind, stepCount: 2, cancelDates: CANCELLED });
    expect(await decideCancellation(sara, cancellation)).toMatchObject({ status: 'approved' });
    expect(before - await balance(f.nurul)).toBe(1);
    expect(await waitingFor(sara)).toEqual(NOTHING);
  });

  it('passes the request on, or rejects it with a reason, and then sees it no more', async () => {
    await f.coverFor(await holder('department_head'), sara);
    await f.levels(['department_head', 'hr_admin']);
    const passed = await f.apply(f.nurul), rejected = await f.apply(f.nurul, 1);
    expect(await approve(sara, passed)).toMatchObject({ status: 'pending', advancedTo: 'hr_admin' });
    expect((await waitingFor(sara)).requests).toEqual([rejected]);
    await expect(decideLeave(sara.ctx, { leaveRequestId: rejected, decision: 'rejected', rejectReason: ' ' })).rejects.toThrow(/reason/i);
    expect(await decideLeave(sara.ctx, { leaveRequestId: rejected, decision: 'rejected', rejectReason: 'Stock count' })).toMatchObject({ status: 'rejected' });
    expect(await waitingFor(sara)).toEqual(NOTHING);
    expect(await directReads(sara, f.nurul)).toEqual(SEES_NOTHING);
  });

  it('who covers the manager as well finds the request once, in their ordinary list', async () => {
    await f.coverFor(await holder('department_head'), sara);
    await f.coverFor(f.manager, sara);
    await f.levels(['department_head']);
    const id = await f.apply(f.nurul);
    expect((await waitingFor(sara)).requests).toEqual([]);
    expect((await pendingLeaveTaskMetadata(sara.ctx)).map((t) => t.id)).toEqual([id]);
    expect(await approve(sara, id)).toMatchObject({ status: 'approved' });
  });

  const scopeCoverOf = (standIn: Person, change: Partial<typeof schema.reportingLine.$inferInsert>) => owner.db.update(schema.reportingLine).set(change)
    .where(and(eq(schema.reportingLine.lineType, 'delegate'), eq(schema.reportingLine.managerEmploymentId, standIn.employmentId)));
  it.each([
    ['the stand-in of another department\'s head', async (_hana: Person) => {
      const other = await f.hire('Oscar Otherhead', 'manager');
      await owner.db.update(schema.department).set({ headEmploymentId: other.employmentId }).where(eq(schema.department.id, f.b.deptB));
      await f.coverFor(other, sara);
      return sara;
    }],
    ['a stand-in for claims only', async (hana: Person) => { await f.coverFor(hana, sara, 'claims'); return sara; }],
    ['a stand-in whose cover ended yesterday', async (hana: Person) => { await f.coverFor(hana, sara); await scopeCoverOf(sara, { validTo: addDays(TODAY, -1) }); return sara; }],
    ['a stand-in for the head\'s other department only', async (hana: Person) => { await f.coverFor(hana, sara); await scopeCoverOf(sara, { scopeDepartmentId: f.b.deptB }); return sara; }],
    ['a stand-in from another company, without a cover that names this one', async (hana: Person) => { await f.coverFor(hana, f.daniel); return f.daniel; }],
  ] as [string, (hana: Person) => Promise<Person>][])('gets nothing: %s', async (_name, arrange) => {
    const hana = await holder('department_head'), who = await arrange(hana);
    await f.levels(['department_head']);
    const id = await f.apply(f.nurul);
    expect(await waitingFor(who)).toEqual(NOTHING);
    expect(await outsideLeaveRequest(who.ctx, id)).toBeNull();
    expect(await pendingLeaveTaskMetadata(who.ctx)).toEqual([]);
    await expect(approve(who, id)).rejects.toThrow(NOT_FOUND);
    expect(await approve(hana, id), 'the head still decides').toMatchObject({ status: 'approved' });
  });

  it('a cover that names this company reaches it from another one', async () => {
    await f.coverFor(await holder('department_head'), f.daniel);
    await scopeCoverOf(f.daniel, { scopeCompanyId: f.b.companyId });
    await f.levels(['department_head']);
    const id = await f.apply(f.nurul);
    expect(await waitingFor(f.daniel)).toEqual({ requests: [id], cancellations: [] });
    expect(await approve(f.daniel, id)).toMatchObject({ status: 'approved' });
  });

  it('never decides the head\'s own leave', async () => {
    const hana = await f.hire('Hana Head', 'manager');
    await f.line(hana, f.manager);
    await headOf(f.manager, 'department_head');
    await f.levels(['department_head']);
    const own = await f.apply(hana), nurul = await f.apply(f.nurul);
    // Hana takes over the department while both wait, so her own request now waits at the level she holds.
    await headOf(hana, 'department_head');
    await f.coverFor(hana, sara);
    expect(await waitingFor(sara)).toEqual({ requests: [nurul], cancellations: [] });
    expect(await outsideLeaveRequest(sara.ctx, own)).toBeNull();
    await expect(approve(sara, own)).rejects.toThrow(NOT_FOUND);
  });

  it('who covers the manager for claims only still finds the request, once', async () => {
    await f.coverFor(await holder('department_head'), sara);
    await f.coverFor(f.manager, sara, 'claims');
    await f.levels(['department_head']);
    const id = await f.apply(f.nurul);
    expect(await waitingFor(sara)).toEqual({ requests: [id], cancellations: [] });
    expect((await pendingLeaveTaskMetadata(sara.ctx)).map((t) => t.id)).toEqual([id]);
    expect(await approve(sara, id)).toMatchObject({ status: 'approved' });
  });

  it('follows a corrected superior: the replaced line names nobody', async () => {
    const boss = await f.hire('Bella Boss', 'manager'), mira = await f.hire('Mira Manager', 'manager'), tina = await f.hire('Tina Top', 'manager'), former = await f.hire('Farid Former');
    await f.line(f.manager, boss);
    await f.line(mira, tina);
    await f.coverFor(boss, former);
    await f.coverFor(tina, sara);
    await f.levels(['manager_manager']);
    const id = await f.apply(f.nurul);
    expect([(await waitingFor(former)).requests, (await waitingFor(sara)).requests]).toEqual([[id], []]);
    // HR corrects the superior from Marcus to Mira: the old line is superseded and keeps its dates.
    await owner.db.update(schema.reportingLine).set({ supersededAt: new Date() }).where(and(eq(schema.reportingLine.lineType, 'administrative'), eq(schema.reportingLine.subordinateEmploymentId, f.nurul.employmentId)));
    await owner.db.insert(schema.reportingLine).values({ tenantId: f.b.tenantId, subordinateEmploymentId: f.nurul.employmentId, managerEmploymentId: mira.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
    expect([(await waitingFor(former)).requests, (await waitingFor(sara)).requests]).toEqual([[], [id]]);
    await expect(approve(former, id)).rejects.toThrow(NOT_FOUND);
    expect(await approve(sara, id)).toMatchObject({ status: 'approved' });
  });

  it('is not offered the level of somebody who is their own superior through a second employment', async () => {
    const [second] = await owner.db.insert(schema.employment).values({ tenantId: f.b.tenantId, personId: f.manager.personId, companyId: f.secondCompanyId, employeeCode: 'FX-SECOND', hiredOn: '2024-01-01' }).returning({ id: schema.employment.id });
    await owner.db.insert(schema.reportingLine).values({ tenantId: f.b.tenantId, subordinateEmploymentId: f.manager.employmentId, managerEmploymentId: second!.id, lineType: 'administrative', validFrom: '2024-01-01' });
    await f.coverFor({ ...f.manager, employmentId: second!.id }, sara);
    await f.levels(['manager_manager']);
    const id = await f.apply(f.nurul);
    expect(await waitingFor(sara)).toEqual(NOTHING);
    await expect(approve(sara, id)).rejects.toThrow(NOT_FOUND);
  });

  it('ends when the employee moves to another department, and needs a cover that reaches the employee, not only their manager', async () => {
    await f.coverFor(await holder('department_head'), sara);
    await f.levels(['department_head']);
    const id = await f.apply(f.nurul);
    expect((await waitingFor(sara)).requests).toEqual([id]);
    await owner.db.update(schema.assignment).set({ departmentId: f.b.deptB }).where(eq(schema.assignment.employmentId, f.nurul.employmentId));
    expect(await waitingFor(sara)).toEqual(NOTHING);
    await expect(approve(sara, id)).rejects.toThrow(NOT_FOUND);

    const tina = await f.hire('Tina Top', 'manager'), cover = await f.hire('Cara Cover');
    await f.line(f.manager, tina);
    await f.coverFor(tina, cover);
    await f.levels(['manager_manager']);
    const above = await f.apply(f.nurul, 1);
    expect((await waitingFor(cover)).requests).toEqual([above]);
    await owner.db.update(schema.employment).set({ companyId: f.secondCompanyId }).where(eq(schema.employment.id, f.nurul.employmentId));
    expect(await waitingFor(cover)).toEqual(NOTHING);
    await expect(approve(cover, above)).rejects.toThrow(NOT_FOUND);
  });

  it('gives an AI agent under their login nothing', async () => {
    await f.coverFor(await holder('department_head'), sara);
    await f.levels(['department_head']);
    const id = await f.apply(f.nurul);
    const seen = await withTenant(sara.ctx, async (tx) => {
      await tx.execute(sql`select set_config('app.ai_agent_acting','{"v":1}',true)`);
      const [row] = await tx.execute<{ listed: number; read: number; opened: boolean }>(sql`select (select count(*)::int from app.leave_waiting_outside('leave.application')) as listed,
        (select count(*)::int from app.leave_requests_waiting_outside(${id}::uuid,1)) as read,app.open_leave_stand_in_decision('leave.application',${id}::uuid) as opened`);
      return row;
    });
    expect(seen).toEqual({ listed: 0, read: 0, opened: false });
  });
});

describe('the decision', () => {
  it('that cannot be approved stays waiting, and the stand-in is told only that HR must check it', async () => {
    await f.coverFor(f.manager, sara);
    await f.levels(['direct_manager']);
    const id = await f.apply(f.nurul);
    await owner.db.insert(schema.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: f.b.annualLeaveTypeId, entryType: 'adjustment', days: '-19.00', effectiveOn: APPLY_ON });
    const refusal = await approve(sara, id).then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(LeaveOutsideApproverReviewError);
    expect((refusal as Error).message).toBe('This request was not approved. HR needs to check it before it can be approved. Please contact HR.');
    // The manager, who sees the balance, is told the reason.
    await expect(approve(f.manager, id)).rejects.toThrow(/balance/i);
    expect(await f.status(id)).toBe('pending');
    expect((await pendingLeaveTaskMetadata(sara.ctx)).map((t) => t.id)).toEqual([id]);
    expect(await directReads(sara, f.nurul)).toEqual(ONLY_REQUESTS);
    // They can still reject it, with a reason.
    await expect(decideLeave(sara.ctx, { leaveRequestId: id, decision: 'rejected', rejectReason: ' ' })).rejects.toThrow(/reason/i);
    expect(await decideLeave(sara.ctx, { leaveRequestId: id, decision: 'rejected', rejectReason: 'Stock count' })).toMatchObject({ status: 'rejected' });
  });

  it('is recorded as a stand-in\'s: no outside-approver marker, and Approval History does not change for them', async () => {
    await f.coverFor(f.manager, sara);
    const history = async () => (await approvalHistoryPage(sara.ctx, { module: 'leave' }, parseKeysetPageQuery({}))).rows.map((r) => r.aggregateId);
    expect(await history()).toEqual([]);
    await f.levels(['direct_manager']);
    const id = await f.apply(f.nurul);
    await approve(sara, id);
    const cancellation = await f.cancel(f.nurul, id, CANCELLED);
    await decideCancellation(sara, cancellation);
    const approval = await latestEventPayload(f.b.tenantId, id, 'leave-request.approved');
    expect(approval).toMatchObject({ decision: 'approved' });
    expect(approval).not.toHaveProperty('outsideReportingLine');
    const returned = await latestEventPayload(f.b.tenantId, cancellation, 'leave-cancellation.approved');
    expect(returned).toMatchObject({ leaveRequestId: id });
    expect(returned).not.toHaveProperty('outsideReportingLine');
    expect(await history()).toEqual([]);
  });

  it('leaves no payroll note in the event the stand-in may read afterwards, and none in the manager\'s', async () => {
    await f.coverFor(f.manager, sara);
    // d5444f97: the switch behind the note is gone. A leave type that still has it stored gets no note for anybody.
    await owner.db.update(schema.leaveType).set({ sendToPayroll: true }).where(eq(schema.leaveType.id, f.b.annualLeaveTypeId));
    await f.levels(['direct_manager']);
    const [first, second] = [await f.apply(f.nurul), await f.apply(f.nurul, 1)];
    await approve(sara, first);
    await approve(f.manager, second);
    for (const id of [first, second]) {
      const payload = await latestEventPayload(f.b.tenantId, id, 'leave-request.approved');
      expect(payload).toMatchObject({ decision: 'approved' });
      expect(payload).not.toHaveProperty('payrollImpact');
    }
  });

  it('is recorded as a stand-in\'s where Payroll may decide the same level', async () => {
    await f.coverFor(f.manager, sara);
    await f.levels([{ kind: 'direct_manager', alternates: ['payroll'] }]);
    const id = await f.apply(f.nurul);
    expect(await approve(sara, id)).toMatchObject({ status: 'approved' });
    const [request] = await owner.db.select({ mode: schema.leaveRequest.decidedActingMode, by: schema.leaveRequest.decidedByUserId }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id));
    expect(request).toEqual({ mode: 'delegate', by: sara.ctx.userId });
  });

  it('of somebody who is also the approver named on the level is their own, listed once', async () => {
    await f.coverFor(f.manager, sara);
    await f.levels([{ kind: 'direct_manager', alternates: [f.named(sara)] }]);
    const id = await f.apply(f.nurul);
    expect((await waitingFor(sara)).requests).toEqual([id]);
    expect((await pendingLeaveTaskMetadata(sara.ctx)).map((t) => t.id)).toEqual([id]);
    await approve(sara, id);
    expect(await latestEventPayload(f.b.tenantId, id, 'leave-request.approved')).toHaveProperty('outsideReportingLine');
    const cancellation = await f.cancel(f.nurul, id, CANCELLED);
    expect(await waitingFor(sara)).toEqual({ requests: [], cancellations: [cancellation] });
    expect((await pendingLeaveCancellationTaskMetadata(sara.ctx)).map((t) => t.id)).toEqual([cancellation]);
    expect(await decideCancellation(sara, cancellation)).toMatchObject({ status: 'approved' });
  });
});

describe('a stand-in who is an HR Admin of another company', () => {
  const hrOfTheSecond = async (hired: Person) => {
    await owner.db.insert(schema.roleAssignment).values({ tenantId: f.b.tenantId, appUserId: hired.ctx.userId!, companyId: f.secondCompanyId, role: 'hr_admin' });
    return { ...hired, ctx: { ...hired.ctx, roles: ['employee', 'hr_admin'], grants: [{ role: 'employee', companyId: null }, { role: 'hr_admin', companyId: f.secondCompanyId }] } } as Person;
  };
  /** Omar works in the second company, is its HR Admin only, and covers Nurul's manager in the first. */
  const omarOfTheSecond = async () => {
    const hired = await hrOfTheSecond(await f.hire('Omar Otherhr', 'employee', 'second'));
    await f.coverFor(f.manager, hired);
    await owner.db.update(schema.reportingLine).set({ scopeCompanyId: f.b.companyId })
      .where(and(eq(schema.reportingLine.lineType, 'delegate'), eq(schema.reportingLine.managerEmploymentId, hired.employmentId)));
    return hired;
  };
  const stepsOf = async (id: string) => (await owner.db.select({ kind: schema.leaveApprovalStep.approverKind, status: schema.leaveApprovalStep.status, by: schema.leaveApprovalStep.decidedByUserId, mode: schema.leaveApprovalStep.actingMode })
    .from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, id)).orderBy(schema.leaveApprovalStep.stepIndex));

  it('does not clear the HR level of this company, so they cannot approve the leave alone; HR does, then they give the last approval', async () => {
    const omar = await omarOfTheSecond();
    await f.levels(['hr_admin', 'direct_manager']);
    const id = await f.apply(f.nurul), before = await balance(f.nurul);
    expect(await directReads(omar, f.nurul), 'reads the request as a stand-in, and not the employee').toEqual(ONLY_REQUESTS);
    await expect(approve(omar, id)).rejects.toThrow('Only HR can decide this leave request');
    await expect(decideLeave(omar.ctx, { leaveRequestId: id, decision: 'rejected', rejectReason: 'Stock count' })).rejects.toThrow('Only HR can decide this leave request');
    expect((await stepsOf(id)).map((s) => s.status)).toEqual(['pending', 'pending']);
    expect(await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' })).toMatchObject({ status: 'pending', advancedTo: 'direct_manager' });
    expect(await approve(omar, id)).toMatchObject({ status: 'approved' });
    expect(await stepsOf(id)).toMatchObject([{ kind: 'hr_admin', status: 'approved', by: f.hr.userId }, { kind: 'direct_manager', status: 'approved', by: omar.ctx.userId, mode: 'delegate' }]);
    expect(before - await balance(f.nurul)).toBe(3);
  });
  // A manager works here and sees their own team, so the question cannot be whether they see the employee (owner, 22 December
  // 2026: "Yes, for everyone"). The decision on a whole request is in test/leave-outside-approver.test.ts.
  it.each(['a stand-in', 'the Direct Superior'] as const)('nor date by date, as %s', async (as) => {
    const dates = [MON, addDays(MON, 1), addDays(MON, 2)], stands = as === 'a stand-in';
    const omar = stands ? await omarOfTheSecond() : await hrOfTheSecond(await f.hire('Mira Managerhr')), employee = stands ? f.nurul : await f.hire('Aina Reports');
    if (!stands) await f.line(employee, omar);
    await f.dateByDate(true);
    await f.levels(['hr_admin']);
    const id = await f.apply(employee);
    for (const decision of ['approved', 'rejected'] as const) {
      await expect(decideLeaveDates(omar.ctx, { leaveRequestId: id, decisions: dates.map((leaveDate) => ({ leaveDate, decision, ...(decision === 'rejected' ? { rejectReason: 'Stock count' } : {}) })) }))
        .rejects.toThrow('Only HR can decide this leave request');
    }
    expect(await f.status(id)).toBe('pending');
    expect(await decideLeaveDates(f.hr, { leaveRequestId: id, decisions: dates.map((leaveDate) => ({ leaveDate, decision: 'approved' as const })) })).toMatchObject({ status: 'approved' });
  });
  it.each(['payroll', 'department_head'] as const)('nor a %s level that is not theirs', async (kind) => {
    const omar = await omarOfTheSecond(), head = await f.hire('Hana Head', 'manager');
    await owner.db.update(schema.department).set({ headEmploymentId: head.employmentId }).where(eq(schema.department.id, f.b.deptA));
    await f.levels([kind, 'direct_manager']);
    const id = await f.apply(f.nurul);
    await expect(approve(omar, id)).rejects.toThrow(kind === 'payroll' ? 'Only Payroll or HR can decide this leave request' : /department head/);
    expect((await stepsOf(id)).map((s) => s.status)).toEqual(['pending', 'pending']);
  });
});

describe('the decision window of a stand-in', () => {
  const run = (who: Person, steps: ReturnType<typeof sql>[]) => withTenant(who.ctx, async (tx) => {
    const out: unknown[] = [];
    for (const step of steps) out.push((await tx.execute<{ v: unknown }>(step))[0]?.v);
    return out;
  });
  const sees = (who: Person) => sql`select count(*)::int as v from leave_ledger where employment_id=${who.employmentId}::uuid`;
  const open = (task: string, target: string) => sql`select app.open_leave_stand_in_decision(${task},${target}::uuid) as v`;
  const close = sql`select app.close_leave_decision() as v`;
  it('opens for the waiting request only, once in a transaction, for one employee, and closes', async () => {
    await f.coverFor(f.manager, sara);
    const colleague = await f.hire('Colleague On The Team');
    await f.line(colleague, f.manager);
    await f.levels(['direct_manager']);
    const id = await f.apply(f.nurul);
    expect(await run(sara, [open('leave.application', randomUUID()), sees(f.nurul), open('leave.cancellation', id), open('leave.application', id), sees(f.nurul), sees(colleague), close,
      sees(f.nurul), open('leave.application', id), sees(f.nurul)])).toEqual([false, 0, false, true, 1, 0, true, 0, false, 0]);
    expect(await run(sara, [sees(f.nurul)]), 'gone with its transaction').toEqual([0]);
    expect(await run(colleague, [open('leave.application', id), sees(f.nurul)])).toEqual([false, 0]);
    // The manager sees the employee already, so nothing opens for them.
    expect(await run(f.manager, [open('leave.application', id)])).toEqual([false]);
    // The named approvers' opener is not a way in for a stand-in.
    expect(await run(sara, [sql`select app.open_leave_decision('leave.application',${id}::uuid) as v`, sees(f.nurul)])).toEqual([false, 0]);
  });
  it('the target lists are out of the application\'s reach', async () => {
    for (const forbidden of [sql`select * from app.leave_stand_in_targets('leave.cancellation',null)`, sql`select * from app.leave_request_turn_targets(null)`,
      sql`select * from app.leave_cancellation_turn_targets(null)`]) {
      const refused = await withTenant(sara.ctx, (tx) => tx.execute(forbidden)).then(() => null, (error: { cause?: { code?: string }; code?: string }) => error.cause?.code ?? error.code);
      expect(refused).toBe('42501');
    }
  });
});
