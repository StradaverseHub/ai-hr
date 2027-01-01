/** Board a57a182b — every way to approve Sick Leave ends the same, and nobody sees or moves more than they may. One case by each
 * path: the last level, date by date, on behalf of the approver, a stand-in, an approver outside the reporting line, HR's own
 * application for the employee, several at once, and the phone (through its real route handlers, with only the bearer session
 * injected). A link in an email leads to Approvals, so it has no path of its own. Annual Leave starts at 10 days and Medical Leave at 14,
 * both count calendar days. Fictional people; real database and row security. */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { annualReplacementsForApprovals, decideLeaveDates, decideLeaveDatesOnBehalf, decideLeaveOnBehalf, requestLeave } from '../core/leave';
import { storedLeaveNotesTx } from '../core/leave-annual-replacement';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { runBulkDecide } from '../lib/approvals-bulk';
import { formatDmy } from '../lib/date-display';
import { annualReplacementWords } from '../lib/leave-annual-replacement-words';
import { LeavePreviewResponse } from '../lib/mobile-api/contract';
import { LeaveRequestDetailV2 } from '../lib/mobile-api/v2/leave';
import { TaskDecisionRefusal, TaskDetailV2 } from '../lib/mobile-api/v2/tasks';
import { D, sickReplacesAnnualFixture, type Person, type SickReplacesAnnualFixture } from './helpers/sick-replaces-annual-fixture';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';

let caller: SessionContext;
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()), getMobileSession: async () => caller }));
const task = await import('../app/api/mobile/v2/tasks/[kind]/[id]/route');
const taskDecision = await import('../app/api/mobile/v2/tasks/[kind]/[id]/decision/route');
const ownRequest = await import('../app/api/mobile/v2/leave/requests/[id]/route');
const leavePreview = await import('../app/api/mobile/v1/leave-preview/route');

let f: SickReplacesAnnualFixture;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); f = await sickReplacesAnnualFixture(); });
afterAll(closeAll);

/** Annual Leave D(0) to D(3), and Medical Leave for D(1) and D(2) of it, which waits. */
const waiting = async () => ({ leave: await f.annual(0, 3), illness: await f.apply(1, 2) });
const moved = async (leave: string) => {
  expect(await f.parts(leave)).toEqual([[D(0), D(0), 1, 'approved'], [D(1), D(2), 2, 'cancelled'], [D(3), D(3), 1, 'approved']]);
  expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
  expect(await f.chargedOnce()).toBe(true);
  expect((await f.events(leave)).filter((event) => event.type === 'leave-request.replaced')).toHaveLength(1);
};
/** The level that is open, as the screens send it back; null for an application without levels. */
const openStep = async (id: string) => (await owner.db.select({ index: schema.leaveApprovalStep.stepIndex }).from(schema.leaveApprovalStep)
  .where(and(eq(schema.leaveApprovalStep.leaveRequestId, id), eq(schema.leaveApprovalStep.status, 'pending'))).orderBy(asc(schema.leaveApprovalStep.stepIndex)))[0]?.index ?? null;
/** What a login reads of the employee's leave, balance and record, table by table. */
const reads = (who: SessionContext) => withTenant(who, async (tx) => ({ ...(await tx.execute(sql`select app.can_see_employment(${f.employee.employmentId}::uuid) as sees,
  (select count(*)::int from leave_ledger where employment_id=${f.employee.employmentId}::uuid) as ledger,
  (select count(*)::int from leave_request where employment_id=${f.employee.employmentId}::uuid and leave_type_id=${f.b.annualLeaveTypeId}::uuid) as annual,
  (select count(*)::int from person where id=${f.employee.personId}::uuid) as person`))[0] }));
const TOLD = { overlaps: [{ annualStart: D(0), annualEnd: D(3), dates: [D(1), D(2)], days: 2, unpaidDays: 0, block: null }], closedYear: null };

describe('every path to an approval moves the dates once', () => {
  it('the last of two levels', async () => {
    const leave = await f.annual(0, 3);
    await setLeaveApprovalPolicy(f.hr, { companyId: f.b.companyId, levels: ['direct_manager', 'hr_admin'] });
    const illness = await f.apply(1, 2);
    expect(await f.approve(illness)).toMatchObject({ status: 'pending' });
    expect(await f.balance()).toEqual({ annual: 6, medical: 14 });
    expect(await f.approve(illness, f.hr)).toMatchObject({ status: 'approved' });
    await moved(leave);
  });
  it('date by date: only the dates that were approved, when the last of them is decided', async () => {
    await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true }).where(eq(schema.leaveType.id, f.medical));
    const leave = await f.annual(0, 3), illness = await f.apply(0, 2);
    await decideLeaveDates(f.manager.ctx, { leaveRequestId: illness, deciderEmploymentId: f.manager.employmentId, decisions: [
      { leaveDate: D(0), decision: 'approved' }, { leaveDate: D(1), decision: 'rejected', rejectReason: 'Fictional reason' }, { leaveDate: D(2), decision: 'approved' }] });
    expect(await f.parts(leave)).toEqual([[D(0), D(0), 1, 'cancelled'], [D(1), D(1), 1, 'approved'], [D(2), D(2), 1, 'cancelled'], [D(3), D(3), 1, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
    expect(await f.chargedOnce()).toBe(true);
  });
  it('on behalf of the approver, whole and date by date', async () => {
    const { leave, illness } = await waiting(), officer = await f.hire('Fictional Officer', 'hr_admin');
    await decideLeaveOnBehalf(officer.ctx, { leaveRequestId: illness, onBehalfOfEmploymentId: f.manager.employmentId, expectedStepIndex: await openStep(illness), decision: 'approved' });
    await moved(leave);
    await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true }).where(eq(schema.leaveType.id, f.medical));
    const next = await f.annual(7, 10), again = await f.apply(7, 8);
    await decideLeaveDatesOnBehalf(officer.ctx, { leaveRequestId: again, onBehalfOfEmploymentId: f.manager.employmentId, expectedStepIndex: await openStep(again), decisions: [7, 8].map((n) => ({ leaveDate: D(n), decision: 'approved' as const })) });
    expect(await f.parts(next)).toEqual([[D(7), D(8), 2, 'cancelled'], [D(9), D(10), 2, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 6, medical: 10 });
  });
  it('an application HR makes for the employee', async () => {
    const leave = await f.annual(0, 3);
    const { leaveRequestId } = await requestLeave(f.hr, { employmentId: f.employee.employmentId, leaveTypeId: f.medical, startDate: D(1), endDate: D(2) });
    await f.approve(leaveRequestId);
    await moved(leave);
  });
  it('several at once: one that cannot be replaced is left waiting, the others are approved', async () => {
    const { leave, illness } = await waiting(), other = await f.annual(0, 1, {}, f.colleague);
    const later = await f.apply(7, 8, { type: f.b.annualLeaveTypeId }, f.colleague), half = await f.apply(7, 7, { durationType: 'half_day_am' }, f.colleague);
    await f.approve(later);
    const third = await f.apply(1, 1, {}, f.colleague);
    const result = await runBulkDecide([illness, half, third].map((id) => ({ type: 'leave' as const, id })), async (item) => { await f.approve(item.id); });
    expect(result).toEqual({ approved: 2, skipped: 1 });
    await moved(leave);
    expect((await f.request(half)).status).toBe('pending');
    expect(await f.parts(other)).toEqual([[D(0), D(0), 1, 'approved'], [D(1), D(1), 1, 'cancelled']]);
    expect(await f.balance(f.colleague)).toEqual({ annual: 7, medical: 13 });
  });
});

describe('an approver who cannot see the employee', () => {
  /** A manager of somebody else, in another department, who stands in for the employee's manager. */
  const anotherManager = async () => {
    const at = { companyId: f.b.companyId, departmentId: f.b.deptB }, standIn = await f.hire('Fictional Stand-in', 'manager', at);
    await f.line(await f.hire('Fictional Report', 'employee', at), standIn);
    await f.line(f.manager, standIn, 'delegate');
    return standIn;
  };
  it('a stand-in from another department: is told the dates and the days, approves, and has gained nothing afterwards', async () => {
    const standIn = await anotherManager();
    const { leave, illness } = await waiting();
    const before = await reads(standIn.ctx);
    expect(before).toMatchObject({ sees: false, ledger: 0 });
    const told = await annualReplacementsForApprovals(standIn.ctx, { requestIds: [illness], outside: true });
    expect(told.get(illness)).toEqual(TOLD);
    expect(await f.approve(illness, standIn.ctx)).toMatchObject({ status: 'approved' });
    await moved(leave);
    expect(await reads(standIn.ctx)).toMatchObject({ sees: false, ledger: 0, person: before.person });
    expect((await annualReplacementsForApprovals(standIn.ctx, { requestIds: [illness], outside: true })).size).toBe(0);
  });
  /** Somebody in another company of the same customer. */
  const elsewhere = async () => {
    const [second] = await owner.db.insert(schema.company).values({ tenantId: f.b.tenantId, legalName: 'Contoh Logistics Sdn Bhd' }).returning({ id: schema.company.id });
    const [department] = await owner.db.insert(schema.department).values({ tenantId: f.b.tenantId, companyId: second!.id, name: 'Fleet' }).returning({ id: schema.department.id });
    return f.hire('Fictional Named Approver', 'employee', { companyId: second!.id, departmentId: department!.id });
  };
  it('a named approver in another company: the dates and days of this application only, and only while it is their turn', async () => {
    const named = await elsewhere(), leave = await f.annual(0, 3);
    await levels(named);
    const illness = await f.apply(1, 2);
    const asked = async (who: Person) => (await annualReplacementsForApprovals(who.ctx, { requestIds: [illness], outside: true })).get(illness);
    expect(await asked(named), 'before their turn').toBeUndefined();
    await f.approve(illness);
    expect(await reads(named.ctx)).toEqual({ sees: false, ledger: 0, annual: 0, person: 0 });
    // Not the other dates of the Annual Leave: nothing else shows them that leave.
    expect(await asked(named)).toEqual({ overlaps: [{ annualStart: D(1), annualEnd: D(2), inside: true, dates: [D(1), D(2)], days: 2, unpaidDays: 0, block: null }], closedYear: null });
    expect(await asked(f.colleague), 'a colleague').toBeUndefined();
    await f.approve(illness, named.ctx);
    await moved(leave);
    expect(await reads(named.ctx)).toEqual({ sees: false, ledger: 0, annual: 0, person: 0 });
    expect(await asked(named), 'after their turn').toBeUndefined();
  });
  it('whose working days they may not read: that it is replaced, without the dates or a count, and the approval works it out', async () => {
    await owner.db.update(schema.leaveType).set({ counting: 'working_days' }).where(eq(schema.leaveType.id, f.medical));
    const unknown = { dates: null, days: null, unpaidDays: 0, block: null };
    // A stand-in for the employee's manager has the request in their ordinary list, and reads the employee's leave requests there.
    const standIn = await anotherManager(), { leave, illness } = await waiting();
    expect((await annualReplacementsForApprovals(standIn.ctx, { requestIds: [illness], outside: false })).get(illness)).toEqual({ overlaps: [{ annualStart: D(0), annualEnd: D(3), ...unknown }], closedYear: null });
    await f.approve(illness, standIn.ctx);
    await moved(leave);
    // A named approver elsewhere reads nothing of the employee: they learn that it happens and no date of the Annual Leave.
    const named = await elsewhere(), next = await f.annual(7, 10);
    await levels(named);
    const again = await f.apply(8, 9);
    await f.approve(again);
    const told = (await annualReplacementsForApprovals(named.ctx, { requestIds: [again], outside: true })).get(again)!;
    expect(told).toEqual({ overlaps: [{ annualStart: D(8), annualEnd: D(9), inside: true, ...unknown }], closedYear: null });
    expect(annualReplacementWords(told, { typeName: 'Medical Leave', audience: 'approver', last: true, locale: 'en', range: (from, to) => `${from} to ${to}` }).lines).toEqual([
      { key: 'insideSomeDates', values: {} }, { key: 'approverReturnsSome', values: { type: 'Medical Leave' } }]);
    await f.approve(again, named.ctx);
    expect(await f.parts(next)).toEqual([[D(7), D(7), 1, 'approved'], [D(8), D(9), 2, 'cancelled'], [D(10), D(10), 1, 'approved']]);
  });
  it('somebody of another customer can neither read nor decide it', async () => {
    const { illness } = await waiting(), before = await f.rowsOf();
    const other = await sickReplacesAnnualFixture();
    expect((await annualReplacementsForApprovals(other.hr, { requestIds: [illness], outside: true })).size).toBe(0);
    await expect(other.approve(illness, other.hr)).rejects.toThrow();
    expect((await withTenant(other.hr, (tx) => storedLeaveNotesTx(tx, [illness]))).replacements.size).toBe(0);
    expect(await f.rowsOf()).toEqual(before);
  });
  /** The manager first, then this person by name. */
  async function levels(named: Person) {
    const { assignApprovalTemplate } = await import('../core/leave-approval-template');
    const { createStoredTemplate } = await import('./helpers/older-approval-sources');
    const { id } = await createStoredTemplate(f.hr, { name: `Fictional ${randomUUID().slice(0, 6)}`, description: null, levels: ['direct_manager', { kind: 'specific_employee', employmentId: named.employmentId }] });
    await assignApprovalTemplate(f.hr, { templateId: id, companyIds: [f.b.companyId], leaveTypeIds: [f.medical] });
  }
});

describe('the phone', () => {
  const at = 'https://hr.example.com/api/mobile';
  const detail = async (who: Person, id: string, language = 'en') => { caller = who.ctx; return (await task.GET(new Request(`${at}/v2/tasks/leave/${id}`, { headers: { 'accept-language': language } }))).json(); };
  const decide = async (who: Person, id: string, language = 'en') => {
    caller = who.ctx;
    return (await taskDecision.POST(new Request(`${at}/v2/tasks/leave/${id}/decision`, { method: 'POST', headers: { 'content-type': 'application/json', 'accept-language': language },
      body: JSON.stringify({ requestId: randomUUID(), decision: 'approve', expected: { stepIndex: await openStep(id) } }) }))).json();
  };
  it('tells the employee and the approver first, approves, and says on both applications what happened', async () => {
    const leave = await f.annual(0, 3);
    caller = f.employee.ctx;
    const body = { requestId: randomUUID(), leaveTypeId: f.medical, startDate: D(1), endDate: D(2), durationType: 'full_day' };
    const seen = await (await leavePreview.POST(new Request(`${at}/v1/leave-preview`, { method: 'POST', headers: { 'content-type': 'application/json', 'accept-language': 'en' }, body: JSON.stringify(body) }))).json();
    expect(LeavePreviewResponse.safeParse(seen).success).toBe(true);
    expect(seen.annualReplacement).toEqual({ stop: false, heading: 'Replaces approved Annual Leave', lines: [
      `${formatDmy(D(1))} and ${formatDmy(D(2))} are in your approved Annual Leave (${formatDmy(D(0))} to ${formatDmy(D(3))}).`,
      'When this Medical Leave is approved, 2 days go back to your Annual Leave. Until then nothing changes.'] });

    const illness = await f.apply(1, 2), shown = await detail(f.manager, illness);
    expect(TaskDetailV2.safeParse(shown.task).success, 'the published contract').toBe(true);
    expect(shown.task.annualReplacement.lines[1]).toBe('If you approve, 2 days go back to the employee\'s Annual Leave. Until then nothing changes.');
    expect(await decide(f.manager, illness)).toMatchObject({ outcome: 'accepted' });
    await moved(leave);

    const own = async (id: string) => { caller = f.employee.ctx; return (await (await ownRequest.GET(new Request(`${at}/v2/leave/requests/${id}`, { headers: { 'accept-language': 'en' } }))).json()).request as Record<string, unknown>; };
    const sick = await own(illness);
    expect(LeaveRequestDetailV2.safeParse(sick).success).toBe(true);
    expect(sick.replacement).toEqual({ label: null, text: 'Replaced Annual Leave', others: [{ id: expect.any(String), period: `${formatDmy(D(1))} to ${formatDmy(D(2))}` }] });
    const gone = await own((sick.replacement as { others: { id: string }[] }).others[0]!.id);
    expect(gone.replacement).toEqual({ label: null, text: 'Automatically replaced by approved Sick Leave', others: [{ id: illness, period: `${formatDmy(D(1))} to ${formatDmy(D(2))}` }] });
    expect((await own(leave)).replacement).toMatchObject({ label: 'Adjusted', text: expect.stringMatching(/^2 of 4 days replaced on \d{2}-[A-Z][a-z]{2}-\d{4}$/) });
  });
  it('says why it cannot be approved, in the approver\'s language', async () => {
    const leave = await f.apply(0, 3, { type: f.b.annualLeaveTypeId }), half = await f.apply(1, 1, { durationType: 'half_day_am' });
    await f.approve(leave);
    const before = await f.rowsOf();
    const english = await decide(f.manager, half), malay = await decide(f.manager, half, 'ms');
    expect(TaskDecisionRefusal.safeParse(english).success).toBe(true);
    expect(english).toMatchObject({ outcome: 'refused', localized: true,
      message: `This Medical Leave cannot be approved yet. The employee has a full day of approved Annual Leave on ${formatDmy(D(1))}. Ask the employee to apply for the full day.` });
    expect(malay).toMatchObject({ outcome: 'refused', localized: true });
    expect(malay.message).not.toBe(english.message);
    expect(malay.message).toContain(formatDmy(D(1)));
    expect(await f.rowsOf()).toEqual(before);
  });
});

describe('what stored leave says about it, to each reader under their own rights', () => {
  it('the employee, the manager and HR read the same; a colleague reads nothing', async () => {
    const { leave, illness } = await waiting();
    await f.approve(illness);
    const group = (await f.request(leave)).parentGroupId!;
    const rows = await owner.db.select({ id: schema.leaveRequest.id, status: schema.leaveRequest.status }).from(schema.leaveRequest).where(eq(schema.leaveRequest.parentGroupId, group)).orderBy(schema.leaveRequest.startDate);
    const ids = [illness, ...rows.map((row) => row.id)], marks = (who: SessionContext) => withTenant(who, async (tx) => (await storedLeaveNotesTx(tx, ids)).replacements);
    const seen = await marks(f.employee.ctx);
    expect(seen.get(illness)).toMatchObject({ replacedBy: null, adjusted: null, replaced: [{ id: rows[1]!.id, startDate: D(1), endDate: D(2) }] });
    expect(seen.get(rows[1]!.id)).toMatchObject({ replacedBy: { id: illness, reason: 'sick_leave_approved', startDate: D(1), endDate: D(2) }, adjusted: null });
    for (const part of [rows[0]!, rows[2]!]) expect(seen.get(part.id)).toMatchObject({ replacedBy: null, adjusted: { replaced: 2, total: 4 } });
    expect(await marks(f.manager.ctx)).toEqual(seen);
    expect(await marks(f.hr)).toEqual(seen);
    expect((await marks(f.colleague.ctx)).size).toBe(0);
  });
});
