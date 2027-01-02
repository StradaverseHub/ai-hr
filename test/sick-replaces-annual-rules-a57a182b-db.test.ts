/** Board a57a182b — what the owner decided around the replacement: only a full day of Sick Leave replaces (D2), unpaid days go first
 * (D4), what cannot be replaced safely is refused whole (D5), Annual Leave that still waits cannot be approved for a date that is
 * Sick Leave by then, an open request to cancel ends, and days of a leave year that is over are named. Also what the form and the
 * approver are told beforehand, which is what then happens. Expected days are written by hand (Annual Leave 10, Medical Leave 14,
 * calendar days, D(0) is a Monday). Real database and row security, fictional people. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import {
  adminCancelLeave, annualReplacementsForApprovals, decideLeave, decideLeaveCancellation, decideLeaveDate, decideLeaveDates, editLeaveRequest, previewLeaveDeduction, requestLeave, requestLeaveCancellation,
  DuplicateLeaveApplicationError,
} from '../core/leave';
import { leaveApplicationStatus } from '../core/leave-application-status';
import { unpaidDaysByEmployment } from '../core/payroll';
import { AnnualLeaveDateTakenError, AnnualLeaveFullDayRequiredError, AnnualLeaveReplacementBlockedError } from '../core/leave-annual-replacement';
import { formatDmy } from '../lib/date-display';
import { todayInKualaLumpur } from '../lib/hr-date';
import { parseApplicationStatusQuery } from '../lib/leave-application-status';
import { APPLY_ON, D, sickReplacesAnnualFixture, type Person, type SickReplacesAnnualFixture } from './helpers/sick-replaces-annual-fixture';
import { observeStatements } from './helpers/statement-observer';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';

let f: SickReplacesAnnualFixture;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); f = await sickReplacesAnnualFixture(); });
afterAll(closeAll);

const setType = (id: string, values: Partial<typeof schema.leaveType.$inferInsert>) => owner.db.update(schema.leaveType).set(values).where(eq(schema.leaveType.id, id));
const preview = (from: number, to: number, extra: Partial<Parameters<typeof previewLeaveDeduction>[1]> = {}) => previewLeaveDeduction(f.employee.ctx, {
  employmentId: f.employee.employmentId, leaveTypeId: f.medical, startDate: D(from), endDate: D(to), today: APPLY_ON, ...extra }).then((seen) => seen.annualReplacement);
const beforeApproval = async (id: string, by = f.manager.ctx) => (await annualReplacementsForApprovals(by, { requestIds: [id], outside: false })).get(id);
/** The refusal, and proof that it wrote nothing. */
async function refused(work: () => Promise<unknown>) {
  const before = await f.rowsOf(), batches = await owner.db.select().from(schema.payrollBatch);
  const error = await work().then(() => null, (e: unknown) => e as Error);
  expect(await f.rowsOf()).toEqual(before);
  expect(await owner.db.select().from(schema.payrollBatch)).toEqual(batches);
  return error;
}
const dates = (...n: number[]) => n.map(D);

describe('before it is sent and before it is approved, both are told what will happen', () => {
  it('the dates and the days that come back, the same for the employee and the approver, and then it is so', async () => {
    await f.annual(0, 3);
    const told = { overlaps: [{ annualStart: D(0), annualEnd: D(3), dates: dates(1, 2), days: 2, unpaidDays: 0, block: null }], closedYear: null };
    expect(await preview(1, 2)).toEqual(told);
    const before = await f.rowsOf();
    const illness = await f.apply(1, 2);
    expect(await beforeApproval(illness)).toEqual(told);
    expect(await beforeApproval(illness, f.hr)).toEqual(told);
    expect((await f.rowsOf([f.employee], [illness]))).toEqual(before);
    await f.approve(illness);
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
    expect(await beforeApproval(illness)).toBeUndefined();
  });
  it('nothing is said where no approved Annual Leave is met, and nothing for another leave type', async () => {
    await f.annual(0, 1);
    await f.apply(3, 4, { type: f.b.annualLeaveTypeId }); // Waits, so it is not replaced.
    expect(await preview(2, 4)).toBeUndefined();
    await setType(f.medical, { replacesAnnualLeave: false });
    expect(await preview(0, 1)).toBeUndefined();
  });
  it('a list of approvals reads the same number of statements for two applications and for six', async () => {
    await setType(f.medical, { counting: 'working_days' });
    const ids: string[] = [];
    for (const who of [f.employee, f.colleague]) { await f.annual(0, 4, {}, who); for (const day of [0, 1, 2]) ids.push(await f.apply(day, day, {}, who)); }
    const asked = (requestIds: string[]) => observeStatements(() => annualReplacementsForApprovals(f.hr, { requestIds, outside: false }));
    const two = await asked([ids[0]!, ids[3]!]), all = await asked(ids);
    expect([two.result.size, all.result.size]).toEqual([2, 6]);
    expect(all.statements.length).toBe(two.statements.length);
    expect((await asked([])).statements).toHaveLength(0);
  });
  it('a stranger to the employee is told nothing', async () => {
    await f.annual(0, 3);
    const illness = await f.apply(1, 2), stranger = await f.hire('Fictional Stranger', 'manager', { companyId: f.b.companyId, departmentId: f.b.deptB });
    expect((await annualReplacementsForApprovals(stranger.ctx, { requestIds: [illness], outside: true })).size).toBe(0);
  });
});

describe('owner decision D2: only a full day of Sick Leave replaces', () => {
  it.each([
    ['half a day', { durationType: 'half_day_am' }], ['some hours', { durationType: 'hourly', fromTime: '09:00', toTime: '11:00' }],
  ] as const)('%s on a full day of Annual Leave is refused, with what to do', async (_name, extra) => {
    await f.annual(0, 3);
    expect(await preview(1, 1, extra)).toMatchObject({ overlaps: [{ dates: [D(1)], days: 0, block: 'halfDay' }] });
    const error = await refused(() => f.apply(1, 1, extra));
    expect(error).toBeInstanceOf(AnnualLeaveFullDayRequiredError);
    expect(error!.message).toBe(`There is a full day of approved Annual Leave on ${formatDmy(D(1))}. Apply for Medical Leave for the full day.`);
  });
  it('a half day at the end of a longer application as well, and an edit to one', async () => {
    await f.annual(0, 3);
    const error = await refused(() => f.apply(3, 5, { halfDayEdge: 'first' }));
    expect(error).toBeInstanceOf(AnnualLeaveFullDayRequiredError);
    expect((error as AnnualLeaveFullDayRequiredError).dates).toEqual([D(3)]);
    const illness = await f.apply(7, 7);
    const edit = (from: number, to: number, durationType: 'full_day' | 'half_day_pm') => editLeaveRequest(f.employee.ctx, { leaveRequestId: illness, leaveTypeId: f.medical, startDate: D(from), endDate: D(to), durationType, today: APPLY_ON });
    expect(await refused(() => edit(2, 2, 'half_day_pm'))).toBeInstanceOf(AnnualLeaveFullDayRequiredError);
    await edit(2, 2, 'full_day');
    await f.approve(illness);
    expect(await f.balance()).toEqual({ annual: 7, medical: 13 });
  });
  it('the other half of a day that is half Annual Leave is fine, and replaces nothing', async () => {
    const leave = await f.annual(0, 0, { durationType: 'half_day_am' }), before = await f.request(leave);
    expect(await preview(0, 0, { durationType: 'half_day_pm' })).toBeUndefined();
    await f.approved(0, 0, { durationType: 'half_day_pm' });
    expect(await f.request(leave)).toEqual(before);
    expect(await f.balance()).toEqual({ annual: 9.5, medical: 13.5 });
  });
  it('a half day sent before the Annual Leave was approved cannot be approved afterwards', async () => {
    const leave = await f.apply(0, 3, { type: f.b.annualLeaveTypeId }), illness = await f.apply(1, 1, { durationType: 'half_day_am' });
    await f.approve(leave);
    const error = await refused(() => f.approve(illness));
    expect(error).toBeInstanceOf(AnnualLeaveReplacementBlockedError);
    expect(error).toMatchObject({ block: 'halfDay', dates: [D(1)] });
  });
});

describe('the overlap rule of the leave type', () => {
  it('a type that refuses every overlap still replaces Annual Leave, and refuses the others as before', async () => {
    const maternity = await f.addType({ code: 'MTL', name: 'Maternity Leave', role: 'maternity', replacesAnnualLeave: true, duplicateApplicationPolicy: 'restrict_any' });
    await f.grant(f.employee, maternity, 98);
    const leave = await f.annual(0, 3);
    await f.approved(6, 6); // Medical Leave.
    expect(await refused(() => f.apply(0, 6, { type: maternity }))).toBeInstanceOf(DuplicateLeaveApplicationError);
    const birth = await f.approved(0, 5, { type: maternity });
    expect(await f.parts(leave)).toEqual([[D(0), D(3), 4, 'cancelled']]);
    expect((await f.events(leave)).find((event) => event.type === 'leave-request.replaced')!.payload).toMatchObject({ reasonCode: 'maternity_leave_approved', replacedByRequestId: birth });
  });
  it('a tick stored on Annual Leave or on a type without a balance does nothing', async () => {
    await setType(f.b.annualLeaveTypeId, { replacesAnnualLeave: true });
    await setType(f.medical, { entitlementType: 'none', paid: false, allowUnpaidLeave: true });
    const leave = await f.annual(0, 3);
    await f.approved(1, 1);
    expect(await f.parts(leave)).toEqual([[D(0), D(3), 4, 'approved']]);
  });
});

describe('owner decision D4: the unpaid days go first', () => {
  const unpaid = async (id: string) => {
    const own = await f.request(id);
    return (await owner.db.select().from(schema.leaveRequest).where(own.parentGroupId ? eq(schema.leaveRequest.parentGroupId, own.parentGroupId) : eq(schema.leaveRequest.id, id)).orderBy(schema.leaveRequest.startDate))
      .map((row) => [row.startDate, Number(row.days), row.status, row.unpaidDays === null ? null : Number(row.unpaidDays)]);
  };
  /** The days of the ledger rows of one leave. */
  const ledgerOf = async (id: string) => (await owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.sourceRequestId, id)).orderBy(schema.leaveLedger.createdAt)).map((row) => Number(row.days));
  const emptyRows = async () => (await owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, f.employee.employmentId))).filter((row) => Number(row.days) === 0);
  /** The unpaid days payroll takes off the pay for the four days of the Annual Leave. */
  const deducted = async () => (await withTenant(f.hr, (tx) => unpaidDaysByEmployment(tx, D(0), D(3)))).get(f.employee.employmentId) ?? 0;
  const partOn = async (n: number) => (await owner.db.select().from(schema.leaveRequest).where(and(eq(schema.leaveRequest.employmentId, f.employee.employmentId), eq(schema.leaveRequest.leaveTypeId, f.b.annualLeaveTypeId), eq(schema.leaveRequest.startDate, D(n)))))[0]!;
  const withBalance = async (days: number) => { await setType(f.b.annualLeaveTypeId, { allowUnpaidLeave: true }); await f.grant(f.employee, f.b.annualLeaveTypeId, days - 10); };
  it('1 day paid and 3 unpaid, 2 dates replaced: nothing goes back, and 1 day stays unpaid', async () => {
    await withBalance(1);
    const leave = await f.annual(0, 3);
    expect(await unpaid(leave)).toEqual([[D(0), 4, 'approved', 3]]);
    expect(await preview(1, 2)).toEqual({ overlaps: [{ annualStart: D(0), annualEnd: D(3), dates: dates(1, 2), days: 0, unpaidDays: 2, block: null }], closedYear: null });
    await f.approved(1, 2);
    const rows = await unpaid(leave);
    expect(rows.filter((row) => row[2] === 'approved')).toEqual([[D(0), 1, 'approved', null], [D(3), 1, 'approved', 1]]);
    expect(await f.balance()).toEqual({ annual: 0, medical: 12 });
    expect(await f.chargedOnce()).toBe(true);
    expect((await f.events(leave)).find((event) => event.type === 'leave-request.replaced')!.payload).toMatchObject({ returnedDays: 0, unpaidDays: 2 });
  });
  it('the part that is unpaid as a whole has no ledger row; payroll still deducts its day, and HR cancelling it gives nothing back', async () => {
    await withBalance(1);
    const leave = await f.annual(0, 3);
    expect(await deducted()).toBe(3);
    await f.approved(1, 2);
    const last = await partOn(3);
    expect(last).toMatchObject({ status: 'approved', unpaidDays: '1.00' });
    expect(await ledgerOf(last.id)).toEqual([]);
    expect(await emptyRows()).toEqual([]);
    expect((await ledgerOf(leave)).sort()).toEqual([-1, -1, 1]);
    expect(await deducted()).toBe(1);
    expect(await adminCancelLeave(f.hr, { leaveRequestId: last.id, reason: 'Fictional correction' })).toMatchObject({ restoredDays: 0 });
    expect(await f.balance()).toEqual({ annual: 0, medical: 12 });
    expect(await ledgerOf(last.id)).toEqual([]);
    expect(await deducted()).toBe(0);
  });
  // core/leave-charge.ts: of imported leave, payroll deducts only what has a debit row, also one of 0.00 days (a type without a balance).
  it.each([
    { name: 'imported, and settled here by its row of 0.00 days', row: true, unpaidEach: 1, before: 4, after: 2, last: [0] },
    { name: 'imported with balances that were already net: no row and no unpaid days on it, and nothing was ever deducted', row: false, unpaidEach: null, before: 0, after: 0, last: [] },
  ])('unpaid Annual Leave without a balance, $name', async ({ row, unpaidEach, before, after, last }) => {
    await setType(f.b.annualLeaveTypeId, { entitlementType: 'none', paid: false, allowUnpaidLeave: true });
    const leave = await f.annual(0, 3);
    expect(await ledgerOf(leave)).toEqual([0]);
    await owner.db.update(schema.leaveRequest).set({ importedHistory: true, ...(row ? {} : { unpaidDays: null }) }).where(eq(schema.leaveRequest.id, leave));
    if (!row) await owner.db.delete(schema.leaveLedger).where(eq(schema.leaveLedger.sourceRequestId, leave));
    expect(await deducted()).toBe(before);
    await f.approved(1, 2);
    expect((await unpaid(leave)).filter((part) => part[2] === 'approved')).toEqual([[D(0), 1, 'approved', unpaidEach], [D(3), 1, 'approved', unpaidEach]]);
    expect(await ledgerOf((await partOn(3)).id)).toEqual(last);
    expect(await ledgerOf(leave)).toEqual(row ? [0] : []);
    expect(await deducted()).toBe(after);
    expect(await f.balance()).toEqual({ annual: 10, medical: 12 });
  });
  it('3 days paid and 1 unpaid, 2 dates replaced: the unpaid day goes first, then 1 day goes back', async () => {
    await withBalance(3);
    const leave = await f.annual(0, 3);
    await f.approved(1, 2);
    expect((await unpaid(leave)).filter((row) => row[2] === 'approved')).toEqual([[D(0), 1, 'approved', null], [D(3), 1, 'approved', null]]);
    expect(await f.balance()).toEqual({ annual: 1, medical: 12 });
    expect(await f.chargedOnce()).toBe(true);
  });
  it('all dates replaced: what was charged goes back, and nothing is unpaid', async () => {
    await withBalance(3);
    const leave = await f.annual(0, 3);
    await f.approved(0, 3);
    expect(await f.parts(leave)).toEqual([[D(0), D(3), 4, 'cancelled']]);
    expect(await f.balance()).toEqual({ annual: 3, medical: 10 });
  });
});

describe('owner decision D5: refused whole where it cannot be replaced safely', () => {
  it('Annual Leave that is part of an Emergency Leave application: HR cancels it first', async () => {
    const emergency = await f.addType({ code: 'EMERGENCY', name: 'Emergency Leave' });
    await f.addType({ code: 'UNPAID', name: 'Unpaid Leave', paid: false });
    const { children } = await requestLeave(f.hr, { employmentId: f.employee.employmentId, leaveTypeId: emergency, startDate: D(0), endDate: D(2) }) as unknown as { children: { id: string; code: string; days: number }[] };
    expect(children).toEqual([expect.objectContaining({ code: 'ANNUAL', days: 3 })]);
    await f.approve(children[0]!.id, f.hr);
    expect(await preview(1, 1)).toMatchObject({ overlaps: [{ dates: [D(1)], days: 0, block: 'emergency' }] });
    const illness = await f.apply(1, 1); // It may be sent; the form says what HR does first.
    expect(await beforeApproval(illness)).toMatchObject({ overlaps: [{ block: 'emergency' }] });
    const error = await refused(() => f.approve(illness));
    expect(error).toBeInstanceOf(AnnualLeaveReplacementBlockedError);
    expect(error!.message).toBe(`This Medical Leave cannot be approved yet. The Annual Leave on ${formatDmy(D(1))} is part of an Emergency Leave application. Ask HR to cancel that Annual Leave first.`);
    await adminCancelLeave(f.hr, { leaveRequestId: children[0]!.id, reason: 'Fictional correction' });
    await f.approve(illness);
    expect(await f.balance()).toEqual({ annual: 10, medical: 13 });
  });

  /** A run with the employee's payslip in the month the leave starts in, whatever day this suite runs on. */
  const week = [0, 1, 2].find((n) => D(7 * n).slice(0, 7) === D(7 * n + 3).slice(0, 7))! * 7;
  const run = async (status: 'processed' | 'closed') => {
    const period = D(week).slice(0, 7), { tenantId, companyId } = f.b;
    const [pay] = await owner.db.insert(schema.payPeriod).values({ tenantId, companyId, period, status: status === 'closed' ? 'closed' : 'open' }).returning({ id: schema.payPeriod.id });
    const [batch] = await owner.db.insert(schema.payrollBatch).values({ tenantId, companyId, payPeriodId: pay!.id, payPeriod: period, batchDate: `${period}-28`, status }).returning({ id: schema.payrollBatch.id });
    await owner.db.insert(schema.payslip).values({ tenantId, batchId: batch!.id, employmentId: f.employee.employmentId, basicSalary: '5000.00', grossPay: '5000.00', statutory: {}, totalDeductions: '500.00', netPay: '4500.00', employerCost: '5600.00' });
    return async () => ({ batch: (await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batch!.id)))[0]!, slips: await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batch!.id)) });
  };
  const partlyUnpaid = async () => { await setType(f.b.annualLeaveTypeId, { allowUnpaidLeave: true }); await f.grant(f.employee, f.b.annualLeaveTypeId, -9); return f.annual(week, week + 3); };
  it('unpaid days in a payroll that is closed: Payroll HR reviews it first', async () => {
    await partlyUnpaid();
    const state = await run('closed'), illness = await f.apply(week + 1, week + 2), paid = await state();
    const error = await refused(() => f.approve(illness));
    expect(error).toBeInstanceOf(AnnualLeaveReplacementBlockedError);
    expect(error).toMatchObject({ block: 'closedPayroll', dates: dates(week + 1, week + 2) });
    expect(error!.message).toMatch(/has unpaid days in a payroll that is closed\. Ask Payroll HR to review it first\.$/);
    expect(await state()).toEqual(paid);
  });
  it('paid Annual Leave in a closed payroll: replaced, and the payroll stays as it is', async () => {
    const leave = await f.annual(week, week + 3), state = await run('closed'), paid = await state();
    await f.approved(week + 1, week + 2);
    expect((await f.parts(leave)).map((row) => row[3])).toEqual(['approved', 'cancelled', 'approved']);
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
    expect(await state()).toEqual(paid);
    expect(await owner.db.select().from(schema.payrollLeaveException)).toEqual([]);
  });
  it('an open payroll is marked for this employee when unpaid days change', async () => {
    const leave = await partlyUnpaid(), state = await run('processed');
    await f.approved(week + 1, week + 2);
    expect((await state()).batch).toMatchObject({ status: 'processed', recalcEmploymentIds: [f.employee.employmentId] });
    expect((await state()).batch.needsRecalcAt).not.toBeNull();
    expect((await f.parts(leave)).map((row) => row[3])).toEqual(['approved', 'cancelled', 'approved']);
  });
  it('an open payroll is left alone when all of it was paid', async () => {
    await f.annual(week, week + 3);
    const state = await run('processed'), paid = await state();
    await f.approved(week + 1, week + 2);
    expect(await state()).toEqual(paid);
  });
});

describe('Annual Leave that still waits', () => {
  it('cannot be approved for a date that has approved Medical Leave by then', async () => {
    const leave = await f.apply(0, 3, { type: f.b.annualLeaveTypeId });
    await f.approved(1, 2);
    const error = await refused(() => f.approve(leave));
    expect(error).toBeInstanceOf(AnnualLeaveDateTakenError);
    expect(error!.message).toBe(`This Annual Leave cannot be approved for ${formatDmy(D(1))}, ${formatDmy(D(2))}. The employee has approved Medical Leave on the same date.`);
    await decideLeave(f.manager.ctx, { leaveRequestId: leave, decision: 'rejected', rejectReason: 'Fictional reason' });
    expect(await f.balance()).toEqual({ annual: 10, medical: 12 });
  });
  it('is approved as before next to leave of a type without the tick', async () => {
    await setType(f.medical, { replacesAnnualLeave: false });
    const leave = await f.apply(0, 3, { type: f.b.annualLeaveTypeId });
    await f.approved(1, 2);
    expect(await f.approve(leave)).toMatchObject({ status: 'approved' });
    expect(await f.balance()).toEqual({ annual: 6, medical: 12 });
  });
  describe('decided date by date', () => {
    beforeEach(async () => { await setType(f.b.annualLeaveTypeId, { counting: 'working_days', perDateApproval: true }); });
    const day = (leave: string, n: number, decision: 'approved' | 'rejected' = 'approved') => decideLeaveDate(f.manager.ctx, { leaveRequestId: leave, leaveDate: D(n), decision, ...(decision === 'rejected' ? { rejectReason: 'Fictional reason' } : {}) });
    it('the sick date is refused, the other dates can be approved', async () => {
      const leave = await f.apply(0, 2, { type: f.b.annualLeaveTypeId });
      await f.approved(1, 1);
      expect(await refused(() => day(leave, 1))).toBeInstanceOf(AnnualLeaveDateTakenError);
      expect(await refused(() => decideLeaveDates(f.manager.ctx, { leaveRequestId: leave, decisions: [0, 1, 2].map((n) => ({ leaveDate: D(n), decision: 'approved' as const })) }))).toBeInstanceOf(AnnualLeaveDateTakenError);
      await day(leave, 0); await day(leave, 1, 'rejected'); await day(leave, 2);
      expect(await f.request(leave)).toMatchObject({ status: 'approved' });
      expect(await f.balance()).toEqual({ annual: 8, medical: 13 });
    });
    it('a date that was approved already goes to the Medical Leave, and the rest can still be decided', async () => {
      const leave = await f.apply(0, 2, { type: f.b.annualLeaveTypeId });
      await day(leave, 1);
      const illness = await f.approved(1, 1);
      const held = async () => (await owner.db.select().from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, leave)).orderBy(schema.leaveRequestDate.leaveDate)).map((row) => row.status);
      expect(await held()).toEqual(['pending', 'cancelled', 'pending']);
      expect((await f.request(leave)).status).toBe('pending');
      expect(await f.balance()).toEqual({ annual: 10, medical: 13 });
      expect((await f.events(leave)).find((event) => event.type === 'leave-request.replaced')!.payload).toMatchObject({ replacedByRequestId: illness, dates: [D(1)], stillWaiting: true, returnedDays: 0 });
      await day(leave, 0); await day(leave, 2);
      expect((await f.request(leave)).status).toBe('approved');
      expect(await f.balance()).toEqual({ annual: 8, medical: 13 });
    });
  });
});

describe('an open request to cancel the Annual Leave', () => {
  it('ends with the replacement, and the employee can ask again for the dates that are still there', async () => {
    const leave = await f.annual(0, 3);
    const { cancellationRequestId } = await requestLeaveCancellation(f.employee.ctx, { leaveRequestId: leave, cancelDates: dates(1, 3), today: APPLY_ON });
    await f.approved(1, 2);
    const [asked] = await owner.db.select().from(schema.leaveCancellationRequest).where(eq(schema.leaveCancellationRequest.id, cancellationRequestId as string));
    expect(asked!.status).toBe('rejected');
    await expect(decideLeaveCancellation(f.hr, { cancellationRequestId: cancellationRequestId as string, decision: 'approved' })).rejects.toThrow();
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
    const all = [...await f.events(cancellationRequestId as string), ...await f.events(leave)];
    expect(all.filter((event) => event.type === 'leave-cancellation.overtaken')).toHaveLength(1);
    expect(all.find((event) => event.type === 'leave-request.replaced')!.payload.withdrawnCancellationDates).toEqual([D(3)]);
    const [last] = await owner.db.select().from(schema.leaveRequest).where(and(eq(schema.leaveRequest.parentGroupId, (await f.request(leave)).parentGroupId!), eq(schema.leaveRequest.startDate, D(3))));
    const again = await requestLeaveCancellation(f.employee.ctx, { leaveRequestId: last!.id, cancelDates: dates(3), today: APPLY_ON });
    await decideLeaveCancellation(f.manager.ctx, { cancellationRequestId: again.cancellationRequestId as string, decision: 'approved' });
    expect(await f.balance()).toEqual({ annual: 9, medical: 12 });
  });
});

describe('days of a leave year that is over', () => {
  const year = Number(todayInKualaLumpur().slice(0, 4)), last = year - 1;
  /** HR records both afterwards. Hired on 1 January 2024, so a calendar leave year of last year is there. */
  const recorded = async (type: string, startDate: string, endDate: string) => {
    const { leaveRequestId } = await requestLeave(f.hr, { employmentId: f.employee.employmentId, leaveTypeId: type, startDate, endDate });
    await f.approve(leaveRequestId, f.hr);
    return leaveRequestId;
  };
  beforeEach(async () => { await setType(f.b.annualLeaveTypeId, { yearCycleOverride: 'c2c' }); await f.grant(f.employee, f.b.annualLeaveTypeId, 10, `${last}-01-01`); });
  it('go back to that year, and both the preview and HR are told so', async () => {
    const leave = await recorded(f.b.annualLeaveTypeId, `${last}-12-14`, `${last}-12-17`);
    const seen = (await previewLeaveDeduction(f.hr, { employmentId: f.employee.employmentId, leaveTypeId: f.medical, startDate: `${last}-12-15`, endDate: `${last}-12-16` })).annualReplacement;
    expect(seen).toMatchObject({ overlaps: [{ dates: [`${last}-12-15`, `${last}-12-16`], days: 2 }], closedYear: { days: 2, endedOn: `${last}-12-31` } });
    await recorded(f.medical, `${last}-12-15`, `${last}-12-16`);
    expect(await f.balance()).toEqual({ annual: 18, medical: 12 });
    expect((await f.events(leave)).filter((event) => event.type === 'leave-request.returned-to-closed-year').map((event) => event.payload)).toEqual([expect.objectContaining({ closedYearDays: 2, closedYearEndedOn: `${last}-12-31` })]);
    const entries = await owner.db.select({ on: schema.leaveLedger.effectiveOn }).from(schema.leaveLedger).where(eq(schema.leaveLedger.sourceRequestId, leave));
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((entry) => entry.on.startsWith(String(last)))).toBe(true);
  });
  it('Annual Leave across the year end: each part is charged to the year it starts in', async () => {
    const leave = await recorded(f.b.annualLeaveTypeId, `${last}-12-30`, `${year}-01-02`);
    await recorded(f.medical, `${year}-01-01`, `${year}-01-01`);
    expect(await f.parts(leave)).toEqual([[`${last}-12-30`, `${last}-12-31`, 2, 'approved'], [`${year}-01-01`, `${year}-01-01`, 1, 'cancelled'], [`${year}-01-02`, `${year}-01-02`, 1, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 17, medical: 13 });
    expect(await f.chargedOnce()).toBe(true);
  });
  it('this year\'s Annual Leave says nothing of it', async () => {
    const leave = await f.annual(0, 3);
    await f.approved(1, 2);
    expect((await f.events(leave)).map((event) => event.type)).not.toContain('leave-request.returned-to-closed-year');
  });
});

it('an employee whose leave ledger has no entry at all: the approver may read it, so the imported Annual Leave is replaced', async () => {
  const leave = await f.annual(0, 3);
  await owner.db.update(schema.leaveRequest).set({ importedHistory: true }).where(eq(schema.leaveRequest.id, leave));
  await owner.db.delete(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, f.employee.employmentId));
  await setType(f.medical, { allowUnpaidLeave: true });
  const illness = await f.apply(1, 2);
  expect((await f.rowsOf()).ledger).toEqual([]);
  expect((await beforeApproval(illness))!.overlaps).toEqual([expect.objectContaining({ dates: dates(1, 2), days: 0, block: null })]);
  await f.approve(illness);
  expect(await f.parts(leave)).toEqual([[D(0), D(0), 1, 'approved'], [D(1), D(2), 2, 'cancelled'], [D(3), D(3), 1, 'approved']]);
  expect(await f.balance()).toEqual({ annual: 0, medical: 0 });
});

describe('HR cancels one of the two leaves afterwards: View Details says what really goes back (0c66303a)', () => {
  let officer: Person;
  beforeEach(async () => { officer = await f.hire('Fictional HR Officer', 'hr_admin'); });
  const panel = async (id: string) => (await leaveApplicationStatus(officer.ctx, [f.b.companyId], parseApplicationStatusQuery({ request: id }), 'en')).details!;
  /** What the panel offers, and that cancelling gives back exactly that. */
  const cancelled = async (id: string) => {
    const { cancellable } = await panel(id);
    const { restoredDays } = await adminCancelLeave(officer.ctx, { leaveRequestId: id, reason: 'Fictional correction' });
    expect(cancellable!.days).toBe(restoredDays);
    return cancellable;
  };
  const annualOn = async (n: number) => (await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(and(eq(schema.leaveRequest.employmentId, f.employee.employmentId),
    eq(schema.leaveRequest.leaveTypeId, f.b.annualLeaveTypeId), eq(schema.leaveRequest.startDate, D(n)))))[0]!.id;

  it('the Medical Leave: its own days, and the Annual Leave it replaced stays cancelled (D3)', async () => {
    const leave = await f.annual(0, 3), illness = await f.approved(1, 2), replaced = await annualOn(1);
    expect((await panel(illness)).row.replacement!.replaced).toEqual([{ id: replaced, startDate: D(1), endDate: D(2) }]);
    expect(await cancelled(illness)).toEqual({ days: 2, leaveType: 'Medical Leave' });
    expect(await f.balance()).toEqual({ annual: 8, medical: 14 });
    expect(await f.parts(leave)).toEqual([[D(0), D(0), 1, 'approved'], [D(1), D(2), 2, 'cancelled'], [D(3), D(3), 1, 'approved']]);
    // The part that went has nothing left to give, and no button.
    expect((await panel(replaced)).cancellable).toBeNull();
  });
  it('the Annual Leave that remains: each part its own days, and nothing for the dates that were replaced', async () => {
    const leave = await f.annual(0, 4);
    await f.approved(1, 2);
    expect(await cancelled(leave)).toEqual({ days: 1, leaveType: 'Annual Leave' });
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
    expect(await cancelled(await annualOn(3))).toEqual({ days: 2, leaveType: 'Annual Leave' });
    expect(await f.balance()).toEqual({ annual: 10, medical: 12 });
    expect(await f.chargedOnce()).toBe(true);
  });
  it('a remainder that is unpaid in part: only the paid day goes back, and the panel shows both', async () => {
    await setType(f.b.annualLeaveTypeId, { allowUnpaidLeave: true });
    await f.grant(f.employee, f.b.annualLeaveTypeId, -9);
    const leave = await f.annual(0, 3); // 1 day paid, 3 unpaid.
    await f.approved(3, 3);
    const seen = await panel(leave);
    expect([seen.row.days, seen.unpaid!.days]).toEqual([3, 2]);
    expect(await cancelled(leave)).toEqual({ days: 1, leaveType: 'Annual Leave' });
    expect(await f.balance()).toEqual({ annual: 1, medical: 13 });
  });
  it('a remainder that is unpaid as a whole: nothing goes back', async () => {
    await setType(f.b.annualLeaveTypeId, { allowUnpaidLeave: true });
    await f.grant(f.employee, f.b.annualLeaveTypeId, -9);
    await f.annual(0, 3);
    await f.approved(1, 2);
    const last = await annualOn(3);
    expect((await panel(last)).unpaid!.days).toBe(1);
    expect(await cancelled(last)).toEqual({ days: 0, leaveType: null });
    expect(await f.balance()).toEqual({ annual: 0, medical: 12 });
  });
});
