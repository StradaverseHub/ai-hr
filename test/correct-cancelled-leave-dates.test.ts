/**
 * scripts/correct-cancelled-leave-dates.ts — the rows a whole cancellation left behind before it moved its own dates.
 *
 * The stored state is reproduced exactly: a real request is booked, decided and cancelled, then its dates are put back
 * to the status the old writer left on them. What is pinned: the listing writes nothing and names every such request;
 * a correction touches only the requests named and only their dates; balances and payslips do not move; an open run is
 * marked, a closed one refuses; a second run finds nothing.
 */
import { and, asc, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { adminCancelLeave, approvedLeaveDates, cancelOwnLeave, decideLeaveDates, requestLeave } from '../core/leave';
import { assignPolicy, createPolicy } from '../core/payroll-policy';
import { correctCancelledLeaveDates, formatCancelledLeaveWithDates, listCancelledLeaveWithDates } from '../scripts/correct-cancelled-leave-dates';
import { addDays, leaveBookingFrame } from './helpers/leave-booking-frame';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const { today: TODAY, applyOn: APPLY_ON, monday: MON } = leaveBookingFrame({ leadDays: 21, lastOffset: 4 });
const TUE = addDays(MON, 1);
const THU = addDays(MON, 3);
const FRI = addDays(MON, 4);

let b: Base;
let subject: { personId: string; employmentId: string };
let subjectCtx: SessionContext;
let operator: string;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['hr_admin'] });
  await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  const hire = (name: string) => hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `ccd_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  subject = await hire('Fictional subject');
  subjectCtx = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, subject.personId, 'employee'), personId: subject.personId, roles: ['employee'] };
  operator = await createAppUser(b.tenantId, (await hire('Fictional operator')).personId, 'hr_admin');
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId, employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, entryType: 'accrual', days: '30.00', effectiveOn: TODAY,
  });
});

const book = async (from: string, to: string) =>
  (await requestLeave(subjectCtx, { employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: from, endDate: to, today: APPLY_ON })).leaveRequestId;
const approve = (leaveRequestId: string, dates: string[]) =>
  decideLeaveDates(adminCtx(b), { leaveRequestId, decisions: dates.map((leaveDate) => ({ leaveDate, decision: 'approved' as const })) });
const leftBehind = (id: string, status: 'approved' | 'pending', dates: string[]) =>
  owner.db.update(schema.leaveRequestDate).set({ status }).where(and(eq(schema.leaveRequestDate.leaveRequestId, id), inArray(schema.leaveRequestDate.leaveDate, dates)));
/** Approved, cancelled by HR, its dates left approved: 3 and 4 August on staging. */
async function cancelledButApproved() {
  const id = await book(MON, TUE);
  await approve(id, [MON, TUE]);
  await adminCancelLeave(adminCtx(b), { leaveRequestId: id });
  await leftBehind(id, 'approved', [MON, TUE]);
  return id;
}
/** Withdrawn while waiting, its dates left pending: 24 and 25 August on staging. */
async function cancelledButPending() {
  const id = await book(THU, FRI);
  await cancelOwnLeave(subjectCtx, { leaveRequestId: id });
  await leftBehind(id, 'pending', [THU, FRI]);
  return id;
}
const statuses = async (id: string) =>
  (await owner.db.select().from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, id)).orderBy(asc(schema.leaveRequestDate.leaveDate))).map((r) => r.status);
const events = () => owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.tenantId, b.tenantId)).orderBy(asc(schema.domainEvent.sequence));
const ledger = () => owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.tenantId, b.tenantId)).orderBy(asc(schema.leaveLedger.id));
const relieved = async () => [...((await withTenant(adminCtx(b), (tx) => approvedLeaveDates(tx, [subject.employmentId], MON, FRI))).get(subject.employmentId) ?? [])].sort();
const run = (requestIds: string[], actorUserId = operator) => correctCancelledLeaveDates(owner, { tenantId: b.tenantId, actorUserId, requestIds });

async function payrollRun(status: 'processed' | 'closed') {
  const period = MON.slice(0, 7);
  const policy = await createPolicy(adminCtx(b), { companyId: b.companyId, name: 'Fictional absence policy', policyType: 'monthly', config: { leave: { deductAbsentDays: true } } });
  await assignPolicy(adminCtx(b), { employmentId: subject.employmentId, policyId: policy.id });
  const [payPeriod] = await owner.db.insert(schema.payPeriod).values({ tenantId: b.tenantId, companyId: b.companyId, period, status: status === 'closed' ? 'closed' : 'open' }).returning({ id: schema.payPeriod.id });
  const [batch] = await owner.db.insert(schema.payrollBatch).values({
    tenantId: b.tenantId, companyId: b.companyId, payPeriodId: payPeriod.id, payPeriod: period, batchDate: `${period}-28`, status,
  }).returning({ id: schema.payrollBatch.id });
  await owner.db.insert(schema.payslip).values({
    tenantId: b.tenantId, batchId: batch.id, employmentId: subject.employmentId,
    basicSalary: '5000.00', grossPay: '5000.00', statutory: {}, totalDeductions: '500.00', netPay: '4500.00', employerCost: '5600.00',
  });
  const saved = async () => (await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batch.id)))[0];
  const slips = () => owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batch.id)).orderBy(asc(schema.payslip.id));
  return { period, saved, slips };
}

describe('correcting the dates a whole cancellation left behind', () => {
  it('lists every such request, and only those, without writing anything', async () => {
    const approved = await cancelledButApproved();
    const pending = await cancelledButPending();
    const before = await events();
    const rows = (await listCancelledLeaveWithDates(owner, { tenantId: b.tenantId })).sort((x, y) => x.from.localeCompare(y.from));
    expect(rows.map((r) => [r.requestId, r.dates, r.runs])).toEqual([
      [approved, [{ date: MON, status: 'approved' }, { date: TUE, status: 'approved' }], []],
      [pending, [{ date: THU, status: 'pending' }, { date: FRI, status: 'pending' }], []],
    ]);
    expect(await events()).toEqual(before);
    expect(await statuses(approved)).toEqual(['approved', 'approved']);
    const text = formatCancelledLeaveWithDates(rows).join('\n');
    expect(text).toContain('still hold approved or pending dates: 2');
    expect(text).not.toContain('Fictional subject');
  });

  it('a leave cancelled today needs no correction', async () => {
    const id = await book(MON, TUE);
    await approve(id, [MON, TUE]);
    await adminCancelLeave(adminCtx(b), { leaveRequestId: id });
    expect(await listCancelledLeaveWithDates(owner, { tenantId: b.tenantId })).toEqual([]);
  });

  it('corrects only the request named, once, and moves no balance', async () => {
    const approved = await cancelledButApproved();
    const pending = await cancelledButPending();
    const [before, balances] = [await events(), await ledger()];
    expect(await relieved()).toEqual([MON, TUE]);

    expect(await run([approved])).toEqual([{ requestId: approved, outcome: 'corrected', runsToReprocess: 0,
      dates: [{ date: MON, status: 'approved' }, { date: TUE, status: 'approved' }] }]);

    expect(await statuses(approved)).toEqual(['cancelled', 'cancelled']);
    expect(await statuses(pending)).toEqual(['pending', 'pending']);
    expect(await relieved()).toEqual([]);
    expect(await ledger()).toEqual(balances);
    const added = (await events()).slice(before.length);
    expect(added.map((e) => [e.eventType, e.aggregateId, e.actorId])).toEqual([['leave-request.dates-corrected', approved, operator]]);

    expect(await run([approved, pending, pending])).toEqual([
      { requestId: approved, outcome: 'nothing_to_correct' },
      { requestId: pending, outcome: 'corrected', runsToReprocess: 0, dates: [{ date: THU, status: 'pending' }, { date: FRI, status: 'pending' }] },
    ]);
    expect(await listCancelledLeaveWithDates(owner, { tenantId: b.tenantId })).toEqual([]);
    expect(await ledger()).toEqual(balances);
  });

  it('refuses a leave that is still on, a request of nobody, and an operator who is not HR for every company', async () => {
    const live = await book(MON, TUE);
    await approve(live, [MON, TUE]);
    const nobody = randomUUID();
    const before = await events();
    expect(await run([live, nobody])).toEqual([{ requestId: live, outcome: 'not_cancelled' }, { requestId: nobody, outcome: 'not_found' }]);
    await expect(run([live], subjectCtx.userId!)).rejects.toThrow('HR administrator of every company');
    await expect(run([])).rejects.toThrow('Name the leave requests');
    expect(await statuses(live)).toEqual(['approved', 'approved']);
    expect(await events()).toEqual(before);
  });

  it('marks an open run whose absence the dates had relieved, and leaves its payslips as they are', async () => {
    const id = await cancelledButApproved();
    const payroll = await payrollRun('processed');
    const slips = await payroll.slips();
    expect((await listCancelledLeaveWithDates(owner, { tenantId: b.tenantId }))[0].runs).toEqual([{ payPeriod: payroll.period, status: 'processed' }]);
    expect(await run([id])).toMatchObject([{ outcome: 'corrected', runsToReprocess: 1 }]);
    expect((await payroll.saved()).recalcEmploymentIds).toEqual([subject.employmentId]);
    expect(await payroll.slips()).toEqual(slips);
  });

  it('refuses a closed run and writes nothing', async () => {
    const id = await cancelledButApproved();
    const payroll = await payrollRun('closed');
    const [before, saved, slips] = [await events(), await payroll.saved(), await payroll.slips()];
    expect(await run([id])).toEqual([{ requestId: id, outcome: 'closed_payroll' }]);
    expect(await statuses(id)).toEqual(['approved', 'approved']);
    expect(await events()).toEqual(before);
    expect(await payroll.saved()).toEqual(saved);
    expect(await payroll.slips()).toEqual(slips);
  });
});
