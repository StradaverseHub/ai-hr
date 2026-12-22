/** The phone for a leave approver outside the reporting line (migration 10420): the task list with its summary, the
 * detail with the approved fields, the decision, and what a repeat or somebody else gets, through the REAL v2 route
 * handlers. Only the bearer session is injected, as in test/mobile-v2-approvals.test.ts. */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { decideLeave } from '../core/leave';
import { TaskDetailV2 } from '../lib/mobile-api/v2/tasks';
import { closeAll, ledgerBalance, migrateTestDb, owner, resetDb } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

let caller: SessionContext;
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()), getMobileSession: async () => caller }));
const list = await import('../app/api/mobile/v2/tasks/route');
const one = await import('../app/api/mobile/v2/tasks/[kind]/[id]/route');
const decision = await import('../app/api/mobile/v2/tasks/[kind]/[id]/decision/route');
const document = await import('../app/api/mobile/v2/tasks/[kind]/[id]/document/route');

const URL0 = 'https://hr.example.com/api/mobile/v2/tasks';
type Kind = 'leave' | 'leaveCancellation';
let f: OutsideApproverFixture;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { await resetDb(); f = await outsideApproverFixture(); });

const tasks = async (who: Person) => { caller = who.ctx; return (await (await list.GET(new Request(URL0))).json()).items as Record<string, unknown>[]; };
const detail = async (who: Person, kind: Kind, id: string) => { caller = who.ctx; return (await one.GET(new Request(`${URL0}/${kind}/${id}`))).json(); };
const post = async (who: Person, kind: Kind, id: string, body: Record<string, unknown>) => {
  caller = who.ctx;
  return (await decision.POST(new Request(`${URL0}/${kind}/${id}/decision`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))).json();
};
const NOT_ASSIGNED = { outcome: 'refused', code: 'not_assigned' };

describe('a leave approver outside the reporting line, on the phone', () => {
  it('lists, shows and decides the request, and nothing is left afterwards', async () => {
    await f.levels(['hr_admin', f.named(f.daniel)]);
    const id = await f.apply(f.nurul), before = await ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId);
    await owner.db.insert(schema.leaveRequestAttachment).values({ tenantId: f.b.tenantId, leaveRequestId: id, employmentId: f.nurul.employmentId,
      content: Buffer.from('fictional'), fileName: 'invitation.pdf', mimeType: 'application/pdf', sizeBytes: 9 });
    expect(await tasks(f.daniel)).toEqual([]);
    expect(await detail(f.daniel, 'leave', id)).toEqual(NOT_ASSIGNED);
    expect(await detail(f.daniel, 'leave', randomUUID())).toEqual(NOT_ASSIGNED);
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });

    expect(await tasks(f.daniel)).toMatchObject([{ id, kind: 'leave', nativeDecision: true, webPath: null, subject: { name: 'Nurul Aina' },
      summary: { label: 'Annual Leave', from: MON, to: addDays(MON, 2), days: 3 } }]);
    const seen = await detail(f.daniel, 'leave', id);
    expect(seen).toMatchObject({ outcome: 'found', task: { kind: 'leave', id, subject: { name: 'Nurul Aina' }, leaveType: 'Annual Leave', startDate: MON,
      endDate: addDays(MON, 2), days: 3, employeeReason: 'My cousin\'s wedding', hasDocument: true, documentWithHr: true, company: 'Contoh Retail Sdn Bhd',
      teamCover: null, dates: [], expected: { stepIndex: 1 } } });
    expect(TaskDetailV2.safeParse(seen.task).success, 'the published contract').toBe(true);
    // The document stays with HR.
    caller = f.daniel.ctx;
    const file = await document.GET(new Request(`${URL0}/leave/${id}/document`));
    expect(file.headers.get('content-type') ?? '').not.toContain('pdf');
    expect(await file.text()).not.toContain('fictional');

    // An answer built on the step before is stale; the current one decides, once.
    expect(await post(f.daniel, 'leave', id, { requestId: randomUUID(), decision: 'approve', expected: { stepIndex: 0 } })).toEqual({ outcome: 'refused', code: 'stale_step' });
    const command = { requestId: randomUUID(), decision: 'approve', expected: { stepIndex: 1 } };
    expect(await post(f.daniel, 'leave', id, command)).toMatchObject({ outcome: 'accepted' });
    expect(await f.status(id)).toBe('approved');
    expect(before - await ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId)).toBe(3);
    expect(await tasks(f.daniel)).toEqual([]);
    expect(await detail(f.daniel, 'leave', id)).toEqual(NOT_ASSIGNED);
    // Sending the same command again never decides twice.
    expect(['accepted', 'refused']).toContain((await post(f.daniel, 'leave', id, command)).outcome);
    expect(before - await ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId)).toBe(3);
  });

  it('refuses without a reason, and says nothing about why HR must check', async () => {
    await f.levels([f.named(f.daniel)]);
    const id = await f.apply(f.nurul), body = { decision: 'reject', expected: { stepIndex: 0 } };
    expect(await post(f.daniel, 'leave', id, { requestId: randomUUID(), ...body })).toEqual({ outcome: 'refused', code: 'reason_required' });
    await owner.db.insert(schema.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: f.b.annualLeaveTypeId, entryType: 'adjustment', days: '-19.00', effectiveOn: APPLY_ON });
    const refusal = await post(f.daniel, 'leave', id, { requestId: randomUUID(), decision: 'approve', expected: { stepIndex: 0 } });
    expect(refusal.outcome).toBe('refused');
    expect(JSON.stringify(refusal)).not.toMatch(/balance|insufficient|days/i);
    expect(await f.status(id)).toBe('pending');
    expect(await post(f.daniel, 'leave', id, { requestId: randomUUID(), ...body, reason: 'Fleet is short that week' })).toMatchObject({ outcome: 'accepted' });
    expect(await f.status(id)).toBe('rejected');
  });

  it('decides date by date, and a cancellation', async () => {
    await f.dateByDate(true);
    const aina = await f.hire('Aina Without Manager');
    await f.line(aina, f.daniel);
    await f.levels(['direct_manager']);
    const id = await f.apply(aina), before = await ledgerBalance(aina.employmentId, f.b.annualLeaveTypeId), dates = [MON, addDays(MON, 1), addDays(MON, 2)];
    expect((await detail(f.daniel, 'leave', id)).task).toMatchObject({ expected: { stepIndex: null }, dates: dates.map((date) => ({ date, days: 1, status: 'pending' })) });
    expect(await post(f.daniel, 'leave', id, { requestId: randomUUID(), decision: 'approve', expected: { stepIndex: null }, dates: [dates[0]], reason: 'Stock count' })).toMatchObject({ outcome: 'accepted' });
    expect(before - await ledgerBalance(aina.employmentId, f.b.annualLeaveTypeId)).toBe(1);

    await f.dateByDate(false);
    await f.levels([f.named(f.daniel)]);
    const approved = await f.apply(f.nurul, 1);
    await decideLeave(f.daniel.ctx, { leaveRequestId: approved, decision: 'approved' });
    const cancellation = await f.cancel(f.nurul, approved, [addDays(MON, 9)]);
    expect(await tasks(f.daniel)).toMatchObject([{ id: cancellation, kind: 'leaveCancellation', summary: { label: 'Annual Leave', from: addDays(MON, 7), to: addDays(MON, 9), days: 1 } }]);
    const seen = await detail(f.daniel, 'leaveCancellation', cancellation);
    expect(seen.task).toMatchObject({ cancelDates: [addDays(MON, 9)], requestedDays: 1, employeeReason: 'The wedding moved', company: 'Contoh Retail Sdn Bhd', expected: { stepIndex: 0 } });
    expect(TaskDetailV2.safeParse(seen.task).success).toBe(true);
    const stranger = await f.hire('Stranger', 'employee', 'second');
    expect(await post(stranger, 'leaveCancellation', cancellation, { requestId: randomUUID(), decision: 'approve', expected: { stepIndex: 0 } })).toEqual(NOT_ASSIGNED);
    expect(await post(f.daniel, 'leaveCancellation', cancellation, { requestId: randomUUID(), decision: 'approve', expected: { stepIndex: 0 } })).toMatchObject({ outcome: 'accepted' });
    expect(await tasks(f.daniel)).toEqual([]);
  });

  it('the stand-in of a department head lists, shows and decides the request that waits for the head', async () => {
    const hana = await f.hire('Hana Head', 'manager'), sara = await f.hire('Sara Standin');
    await owner.db.update(schema.department).set({ headEmploymentId: hana.employmentId }).where(eq(schema.department.id, f.b.deptA));
    await f.coverFor(hana, sara);
    await f.levels(['direct_manager', 'department_head']);
    const id = await f.apply(f.nurul), before = await ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId);
    expect(await tasks(sara)).toEqual([]);
    expect(await detail(sara, 'leave', id)).toEqual(NOT_ASSIGNED);
    await decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'approved' });
    expect(await tasks(sara)).toMatchObject([{ id, kind: 'leave', nativeDecision: true, subject: { name: 'Nurul Aina' }, summary: { label: 'Annual Leave', from: MON, to: addDays(MON, 2), days: 3 } }]);
    const seen = await detail(sara, 'leave', id);
    expect(seen.task).toMatchObject({ days: 3, employeeReason: 'My cousin\'s wedding', teamCover: null, expected: { stepIndex: 1 } });
    expect(TaskDetailV2.safeParse(seen.task).success).toBe(true);
    expect(await post(sara, 'leave', id, { requestId: randomUUID(), decision: 'approve', expected: { stepIndex: 1 } })).toMatchObject({ outcome: 'accepted', status: 'approved' });
    expect(before - await ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId)).toBe(3);
    expect(await tasks(sara)).toEqual([]);
    expect(await detail(sara, 'leave', id)).toEqual(NOT_ASSIGNED);
  });

  // Migration 10430: the same screens for the stand-in of the employee's Direct Superior.
  it('a stand-in gives the final approval, and lists, shows and decides a cancellation', async () => {
    const sara = await f.hire('Sara Standin');
    await f.coverFor(f.manager, sara);
    await f.levels(['direct_manager']);
    const id = await f.apply(f.nurul), before = await ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId);
    expect(await tasks(sara)).toMatchObject([{ id, kind: 'leave', nativeDecision: true }]);
    expect((await detail(sara, 'leave', id)).task).toMatchObject({ subject: { name: 'Nurul Aina' }, days: 3, expected: { stepIndex: null } });
    expect(await post(sara, 'leave', id, { requestId: randomUUID(), decision: 'approve', expected: { stepIndex: null } })).toMatchObject({ outcome: 'accepted', status: 'approved' });
    expect(before - await ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId)).toBe(3);

    const cancellation = await f.cancel(f.nurul, id, [addDays(MON, 2)]);
    expect(await tasks(sara)).toMatchObject([{ id: cancellation, kind: 'leaveCancellation', nativeDecision: true, subject: { name: 'Nurul Aina' },
      summary: { label: 'Annual Leave', from: MON, to: addDays(MON, 2), days: 1 } }]);
    const seen = await detail(sara, 'leaveCancellation', cancellation);
    expect(seen.task).toMatchObject({ cancelDates: [addDays(MON, 2)], requestedDays: 1, employeeReason: 'The wedding moved', expected: { stepIndex: null } });
    expect(TaskDetailV2.safeParse(seen.task).success).toBe(true);
    const command = { requestId: randomUUID(), decision: 'approve', expected: { stepIndex: null } };
    expect(await post(await f.hire('Stranger'), 'leaveCancellation', cancellation, { ...command, requestId: randomUUID() })).toEqual(NOT_ASSIGNED);
    expect(await post(sara, 'leaveCancellation', cancellation, command)).toMatchObject({ outcome: 'accepted', status: 'approved' });
    expect(before - await ledgerBalance(f.nurul.employmentId, f.b.annualLeaveTypeId)).toBe(2);
    expect(await tasks(sara)).toEqual([]);
    expect(await detail(sara, 'leaveCancellation', cancellation)).toEqual(NOT_ASSIGNED);
  });
});
