/**
 * r301 hand-fix (board 83511d3b) · CANCEL APPROVED LEAVE — what the adversarial verification broke.
 *
 * Each arm is the verifier's own reproduction (it went red on 775bb9c8) turned into the invariant it violated:
 *   1. RACE: two automatic approvals at the same moment give a day back ONCE, and the approved rows never cover a
 *      day twice — the leave row is locked for the whole request.
 *   2. PER-DATE: a per-date-approved leave with a rejected day splits over its APPROVED dates; the rejected day
 *      never becomes approved leave, the give-back equals what was charged, and each date's approval record
 *      moves to the row that holds the date (approvedLeaveDates reads exactly the dates still on leave).
 *   3. CLOSED MONTH AT DECISION: financially affecting unpaid changes refuse; paid/no-effect changes preserve saved pay.
 *   4. ONE PENDING PER LEAVE: a second request is refused while one waits; a second pending one that already
 *      exists (from before this rule) is refused at approval instead of "approved" with 0 days back.
 *   5. RLS: a cancellation's copied levels are readable exactly by who can read the cancellation — a delegate of
 *      the manager, whom the parent table has never shown it to, reads none of them.
 *
 * Dates derive from todayInKualaLumpur() (three weeks out, a Monday..Friday) — never hard-coded.
 */
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee, setReportingLine } from '../core/org';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { updateLeaveType } from '../core/admin';
import {
  approvedLeaveDates,
  decideLeave,
  decideLeaveCancellation,
  decideLeaveDate,
  LeaveCancellationNotAllowedError,
  LeaveCancellationPeriodClosedError,
  requestLeave,
  requestLeaveCancellation,
} from '../core/leave';
import { employeeCancelOffers, listLeaveRequests } from '../core/read';
import { addDays, leaveBookingFrame } from './helpers/leave-booking-frame';
import { adminCtx, closeAll, createAppUser, ledgerBalance, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
let subject: { personId: string; employmentId: string };
let subjectCtx: SessionContext;
let manager: { personId: string; employmentId: string };
let mgrCtx: SessionContext;
let hr: { personId: string; employmentId: string };
let hrCtx: SessionContext;

// Three weeks out, a Monday..Friday. APPLY_ON is the day the employee applies and asks to cancel on — TODAY (the
// real HR day), or 1 January when the week would fall in next year, so the flat future-leave-year gate never refuses
// it (test/helpers/leave-booking-frame.ts).
const { today: APPLY_ON, applyOn: APPLY_ON, monday: MON } = leaveBookingFrame({ leadDays: 21, lastOffset: 4 });
const TUE = addDays(MON, 1);
const WED = addDays(MON, 2);
const THU = addDays(MON, 3);
const FRI = addDays(MON, 4);

const hire = (name: string) =>
  hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `r302cf_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
const ctxOf = async (emp: { personId: string }, role: 'employee' | 'manager' | 'hr_admin'): Promise<SessionContext> => ({
  tenantId: b.tenantId,
  userId: await createAppUser(b.tenantId, emp.personId, role),
  personId: emp.personId,
  roles: [role],
});
const setRule = (p: { employeeCancelApproved?: boolean; cancelNoticeDays?: number; cancelAutoApprove?: boolean; cancelNotify?: boolean }) =>
  updateLeaveType(adminCtx(b), { id: b.annualLeaveTypeId, name: 'Annual Leave', ...p });
const balance = (leaveTypeId = b.annualLeaveTypeId) => ledgerBalance(subject.employmentId, leaveTypeId);

async function approvedWeekTwoLevels(leaveTypeId = b.annualLeaveTypeId) {
  const res = await requestLeave(subjectCtx, {
    employmentId: subject.employmentId,
    leaveTypeId,
    startDate: MON,
    endDate: FRI,
    today: APPLY_ON,
  });
  expect((await decideLeave(mgrCtx, { leaveRequestId: res.leaveRequestId, decision: 'approved' })).status).toBe('pending');
  expect((await decideLeave(hrCtx, { leaveRequestId: res.leaveRequestId, decision: 'approved' })).status).toBe('approved');
  return res.leaveRequestId;
}

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(async () => {
  await closeAll();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager', 'hr_admin'] });
  subject = await hire('Subject');
  subjectCtx = await ctxOf(subject, 'employee');
  manager = await hire('Manager');
  mgrCtx = await ctxOf(manager, 'manager');
  hr = await hire('HR Person');
  hrCtx = await ctxOf(hr, 'hr_admin');
  await setReportingLine(adminCtx(b), {
    subordinateEmploymentId: subject.employmentId,
    managerEmploymentId: manager.employmentId,
    lineType: 'administrative',
    validFrom: '2024-01-01',
  });
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId,
    employmentId: subject.employmentId,
    leaveTypeId: b.annualLeaveTypeId,
    entryType: 'accrual',
    days: '30.00',
    effectiveOn: TODAY,
  });
});


const leaveRows = () =>
  owner.db
    .select({ id: schema.leaveRequest.id, start: schema.leaveRequest.startDate, end: schema.leaveRequest.endDate, status: schema.leaveRequest.status, days: schema.leaveRequest.days })
    .from(schema.leaveRequest)
    .where(eq(schema.leaveRequest.employmentId, subject.employmentId))
    .orderBy(schema.leaveRequest.startDate, schema.leaveRequest.status);

/** Every date covered by more than one APPROVED row — must always be empty. */
async function doublyApprovedDates() {
  const seen = new Map<string, number>();
  for (const r of (await leaveRows()).filter((x) => x.status === 'approved')) {
    for (let d = r.start; d <= r.end; d = addDays(d, 1)) seen.set(d, (seen.get(d) ?? 0) + 1);
  }
  return [...seen].filter(([, n]) => n > 1).map(([d]) => d);
}

async function perDateWeekWithTuesdayRejected() {
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager'] });
  await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  const res = await requestLeave(subjectCtx, { employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: MON, endDate: FRI, today: APPLY_ON });
  for (const d of [MON, WED, THU, FRI]) await decideLeaveDate(mgrCtx, { leaveRequestId: res.leaveRequestId, leaveDate: d, decision: 'approved' });
  await decideLeaveDate(mgrCtx, { leaveRequestId: res.leaveRequestId, leaveDate: TUE, decision: 'rejected', rejectReason: 'cover' });
  return res.leaveRequestId;
}

const onLeave = async () =>
  [...((await withTenant(adminCtx(b), (tx) => approvedLeaveDates(tx, [subject.employmentId], MON, FRI))).get(subject.employmentId) ?? [])].sort();

describe('1 · RACE — the leave row is locked for the whole request', () => {
  it('two automatic approvals of the SAME date at once give it back once; no day is approved twice', async () => {
    const id = await approvedWeekTwoLevels();
    await setRule({ employeeCancelApproved: true, cancelAutoApprove: true });
    const before = await balance();
    const results = await Promise.allSettled([
      requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [WED], today: APPLY_ON }),
      requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [WED], today: APPLY_ON }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await balance()).toBeCloseTo(before + 1, 2);
    expect(await doublyApprovedDates()).toEqual([]);
  });

  it('two automatic approvals of DIFFERENT dates at once: days back = requests that succeeded, approved days = 5 − that', async () => {
    const id = await approvedWeekTwoLevels();
    await setRule({ employeeCancelApproved: true, cancelAutoApprove: true });
    const before = await balance();
    const results = await Promise.allSettled([
      requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [TUE], today: APPLY_ON }),
      requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [THU], today: APPLY_ON }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    expect(ok).toBeGreaterThanOrEqual(1);
    const approvedDays = (await leaveRows()).filter((r) => r.status === 'approved').reduce((s, r) => s + Number(r.days), 0);
    expect((await balance()) - before).toBeCloseTo(ok, 2);
    expect(approvedDays).toBeCloseTo(5 - ok, 2);
    expect(await doublyApprovedDates()).toEqual([]);
  });
});

describe('2 · PER-DATE — a rejected day never becomes approved leave', () => {
  it('giving back one approved date restores exactly one day; the rejected Tuesday stays off every approved row', async () => {
    const id = await perDateWeekWithTuesdayRejected();
    expect(await onLeave()).toEqual([MON, WED, THU, FRI]);
    const t1 = await balance();
    await setRule({ employeeCancelApproved: true, cancelAutoApprove: true });
    const out = await requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [THU], today: APPLY_ON });
    expect(out).toMatchObject({ status: 'approved', restoredDays: 1 });
    expect((await balance()) - t1).toBeCloseTo(1, 2);
    // Exactly the dates still on leave — neither the rejected Tuesday nor the cancelled Thursday.
    expect(await onLeave()).toEqual([MON, WED, FRI]);
    // The per-date rows moved with their dates: every surviving approved row carries its own.
    const rows = await leaveRows();
    for (const r of rows.filter((x) => x.status === 'approved')) {
      const own = await owner.db.select({ d: schema.leaveRequestDate.leaveDate, s: schema.leaveRequestDate.status }).from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, r.id));
      expect(own.filter((x) => x.s === 'approved').length).toBeGreaterThan(0);
      expect(own.every((x) => x.d >= r.start && x.d <= r.end)).toBe(true);
    }
    const [thu] = await owner.db.select({ s: schema.leaveRequestDate.status }).from(schema.leaveRequestDate).innerJoin(schema.leaveRequest, eq(schema.leaveRequest.id, schema.leaveRequestDate.leaveRequestId)).where(and(eq(schema.leaveRequest.employmentId, subject.employmentId), eq(schema.leaveRequestDate.leaveDate, THU)));
    expect(thu.s).toBe('cancelled');
  });

  it('giving back every approved date returns the balance to where it started and offers no Tuesday to cancel', async () => {
    const start = await balance();
    const id = await perDateWeekWithTuesdayRejected();
    await setRule({ employeeCancelApproved: true, cancelAutoApprove: true });
    await requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [MON, WED, THU, FRI], today: APPLY_ON });
    expect((await balance()) - start).toBeCloseTo(0, 2);
    const listed = await listLeaveRequests(subjectCtx, [b.companyId]);
    const covering = listed.filter((r) => r.status === 'approved' && r.startDate <= TUE && r.endDate >= TUE);
    expect(covering).toEqual([]);
    expect(await onLeave()).toEqual([]);
  });

  it('a split that keeps the rejected day INSIDE a surviving span still never offers or counts it', async () => {
    const id = await perDateWeekWithTuesdayRejected();
    await setRule({ employeeCancelApproved: true, cancelAutoApprove: true });
    // Cancel Thursday: Monday..Wednesday survives as one row whose span contains the rejected Tuesday.
    await requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [THU], today: APPLY_ON });
    const listed = await listLeaveRequests(subjectCtx, [b.companyId]);
    const monWed = listed.find((r) => r.status === 'approved' && r.startDate === MON);
    expect(monWed).toBeDefined();
    // As /leave passes it: the row's span working dates. The read must offer the approved ones and drop Tuesday.
    const offers = await employeeCancelOffers(subjectCtx, [{ ...monWed!, workingDates: [MON, TUE, WED] }], APPLY_ON);
    expect(offers.get(monWed!.id)).toEqual([MON, WED]);
    await expect(requestLeaveCancellation(subjectCtx, { leaveRequestId: monWed!.id, cancelDates: [TUE], today: APPLY_ON })).rejects.toThrow();
    expect(await onLeave()).toEqual([MON, WED, FRI]);
  });
});

describe('3 · CLOSED PAYROLL MONTH — checked again at the final cancellation decision', () => {
  it.each([true,false])('keeps saved pay unchanged and refuses only financially affecting cancellation (paid=%s)', async paid => {
    const leaveTypeId=paid?b.annualLeaveTypeId:(await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,
      code:'UNPAID',name:'Unpaid leave',paid:false,counting:'working_days',allowNegativeBalance:true,
      maxNegativeBalance:'30',employeeCancelApproved:true}).returning({id:schema.leaveType.id}))[0].id;
    await updateLeaveType(adminCtx(b),{id:leaveTypeId,name:paid?'Annual Leave':'Unpaid leave',employeeCancelApproved:true,cancelAutoApprove:false});
    const id=await approvedWeekTwoLevels(leaveTypeId);
    const [original]=await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id,id));
    expect(original.status).toBe('approved');expect(Number(original.days)).toBe(5);
    const c=await requestLeaveCancellation(subjectCtx,{leaveRequestId:id,cancelDates:[WED],today:APPLY_ON});
    expect((await decideLeaveCancellation(mgrCtx,{cancellationRequestId:c.cancellationRequestId,decision:'approved'})).status).toBe('pending');
    const period=WED.slice(0,7);
    const [pp]=await owner.db.insert(schema.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period,status:'closed'}).returning({id:schema.payPeriod.id});
    const [batch]=await owner.db.insert(schema.payrollBatch).values({tenantId:b.tenantId,companyId:b.companyId,
      payPeriodId:pp.id,payPeriod:period,batchDate:`${period}-28`,status:'closed'}).returning({id:schema.payrollBatch.id});
    await owner.db.insert(schema.payslip).values({tenantId:b.tenantId,batchId:batch.id,employmentId:subject.employmentId,
      basicSalary:'5000.00',grossPay:'5000.00',statutory:{},totalDeductions:'500.00',netPay:'4500.00',employerCost:'5600.00'});
    const savedBatch=()=>owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id,batch.id)).orderBy(schema.payrollBatch.id);
    const savedPay=()=>owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId,batch.id)).orderBy(schema.payslip.id);
    const ledger=()=>owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId,subject.employmentId)).orderBy(schema.leaveLedger.id);
    const cancellation=()=>owner.db.select().from(schema.leaveCancellationRequest).where(eq(schema.leaveCancellationRequest.id,c.cancellationRequestId)).orderBy(schema.leaveCancellationRequest.id);
    const beforeBatch=await savedBatch(),beforePay=await savedPay(),beforeLedger=await ledger(),beforeRows=await leaveRows(),beforeCancellation=await cancellation(),beforeBalance=await balance(leaveTypeId);
    if(paid){
      expect(await decideLeaveCancellation(hrCtx,{cancellationRequestId:c.cancellationRequestId,decision:'approved'})).toMatchObject({status:'approved',restoredDays:1,remainingDays:4});
      expect(await balance(leaveTypeId)).toBeCloseTo(beforeBalance+1,2);
      expect((await leaveRows()).filter(row=>row.status==='approved').reduce((sum,row)=>sum+Number(row.days),0)).toBe(4);
      expect((await cancellation())[0].status).toBe('approved');
    }else{
      await expect(decideLeaveCancellation(hrCtx,{cancellationRequestId:c.cancellationRequestId,decision:'approved'})).rejects.toBeInstanceOf(LeaveCancellationPeriodClosedError);
      expect(await balance(leaveTypeId)).toBeCloseTo(beforeBalance,2);
      expect(await ledger()).toEqual(beforeLedger);expect(await leaveRows()).toEqual(beforeRows);
      expect(await cancellation()).toEqual(beforeCancellation);
    }
    expect(await savedBatch()).toEqual(beforeBatch);expect(await savedPay()).toEqual(beforePay);
    expect(await owner.db.select().from(schema.payrollLeaveException).where(eq(schema.payrollLeaveException.batchId,batch.id)).orderBy(schema.payrollLeaveException.id)).toEqual([]);
  });
});

describe('4 · ONE PENDING CANCELLATION PER LEAVE', () => {
  it('a second request on the same leave is refused while one waits, even for a different date', async () => {
    const id = await approvedWeekTwoLevels();
    await requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [TUE], today: APPLY_ON });
    const e = await requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [THU], today: APPLY_ON }).catch((x) => x);
    expect(e).toBeInstanceOf(LeaveCancellationNotAllowedError);
    expect((e as LeaveCancellationNotAllowedError).refusal).toBe('already_pending');
  });

  it('a second pending one that already exists is refused at approval, not approved with 0 days back', async () => {
    const id = await approvedWeekTwoLevels();
    const c1 = await requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [TUE], today: APPLY_ON });
    // As it could exist before this rule: a second pending request on the same leave, for Thursday.
    const [c2] = await owner.db
      .insert(schema.leaveCancellationRequest)
      .values({ tenantId: b.tenantId, leaveRequestId: id, employmentId: subject.employmentId, cancelDates: [THU], requestedDays: '1.00', status: 'pending' })
      .returning({ id: schema.leaveCancellationRequest.id });
    await decideLeaveCancellation(mgrCtx, { cancellationRequestId: c1.cancellationRequestId, decision: 'approved' });
    await decideLeaveCancellation(hrCtx, { cancellationRequestId: c1.cancellationRequestId, decision: 'approved' });
    const before = await balance();
    const e = await decideLeaveCancellation(mgrCtx, { cancellationRequestId: c2.id, decision: 'approved' }).catch((x) => x);
    expect(e).toBeInstanceOf(LeaveCancellationNotAllowedError);
    expect((e as LeaveCancellationNotAllowedError).refusal).toBe('no_longer_cancellable');
    expect(await balance()).toBeCloseTo(before, 2);
    const thuApproved = (await leaveRows()).filter((r) => r.status === 'approved' && r.start <= THU && r.end >= THU);
    expect(thuApproved).toHaveLength(1);
    // The approver can still clear it.
    expect((await decideLeaveCancellation(mgrCtx, { cancellationRequestId: c2.id, decision: 'rejected' })).status).toBe('rejected');
  });
});

describe('5 · RLS — a cancellation\'s levels are visible only with the cancellation', () => {
  it('a delegate of the manager reads neither the cancellation nor its copied steps', async () => {
    const id = await approvedWeekTwoLevels();
    const c = await requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [WED], today: APPLY_ON });
    const [deptS] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: b.companyId, name: 'Dept S' }).returning({ id: schema.department.id });
    const hireIn = (name: string) =>
      hireEmployee(adminCtx(b), { person: { fullName: name, primaryEmail: `r302cf_${randomUUID().slice(0, 8)}@t.local` }, companyId: b.companyId, departmentId: deptS.id, employmentType: 'full_time', hiredOn: '2024-01-01' });
    const stand = await hireIn('Stand In');
    const standSub = await hireIn('Stand In Report');
    await setReportingLine(adminCtx(b), { subordinateEmploymentId: standSub.employmentId, managerEmploymentId: stand.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
    await setReportingLine(adminCtx(b), { subordinateEmploymentId: manager.employmentId, managerEmploymentId: stand.employmentId, lineType: 'delegate', validFrom: '2024-01-01', validTo: null });
    const standCtx = await ctxOf(stand, 'manager');
    const parent = await withTenant(standCtx, (tx) => tx.select({ id: schema.leaveCancellationRequest.id }).from(schema.leaveCancellationRequest).where(eq(schema.leaveCancellationRequest.id, c.cancellationRequestId)));
    const steps = await withTenant(standCtx, (tx) => tx.select({ id: schema.leaveCancellationStep.id }).from(schema.leaveCancellationStep).where(eq(schema.leaveCancellationStep.cancellationRequestId, c.cancellationRequestId)));
    expect(parent).toEqual([]);
    expect(steps).toEqual([]);
    // Non-vacuous: the steps exist, and the manager (who can read the cancellation) reads them.
    const mgrSteps = await withTenant(mgrCtx, (tx) => tx.select({ id: schema.leaveCancellationStep.id }).from(schema.leaveCancellationStep).where(eq(schema.leaveCancellationStep.cancellationRequestId, c.cancellationRequestId)));
    expect(mgrSteps).toHaveLength(2);
  });
});
