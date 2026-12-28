/**
 * 3fb1a611 (r299) · THE LEAVE CREDIT HISTORY IS DERIVED FROM THE LEDGER, AND IT ADDS UP.
 *
 * One ledger: listLeaveCreditMovements reads the Replacement Leave type's leave_ledger rows and describes each
 * one by what it links to — nothing is stored twice. The running total runs per (employee, leave type) in
 * effective_on, created_at, id order, so every row's "after" must equal the balance of the ledger rows up to it
 * in that order, and the last row's "after" must equal leaveBalance.
 *
 * Also here: Leave Adjustments refuses the Replacement Leave type (gap 8), and the Apply form's Expiring soon
 * figure (gap 9).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { recordWorkedHours } from './helpers/replacement-credit-claims';
import { hireEmployee, setReportingLine } from '../core/org';
import { setCompensation } from '../core/comp';
import { updateLeaveType } from '../core/admin';
import { setRestDay } from '../core/roster';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { adminCancelLeave, decideLeave, decideLeaveCancellation, leaveBalance, leaveTypeApplySummary, requestLeave, requestLeaveCancellation } from '../core/leave';
import { applyLeaveAdjustmentBatch, LeaveAdjustmentError } from '../core/leave-adjustment';
import { commitLeaveImport, validateLeaveImport } from '../core/leave-import';
import { addDays, leaveBookingFrame } from './helpers/leave-booking-frame';
import {
  EXPIRING_SOON_DAYS,
  grantLeaveCredit,
  listEarnedLeaveCredits,
  listOwnEarnedLeaveCredits,
  reverseLeaveCredit,
  runToilExpiry,
  setToilPolicy,
} from '../core/toil';
import { listLeaveCreditMovements } from '../core/leave-credit-movements';
import { decideReplacementLeaveRequest, submitReplacementLeaveRequest } from '../core/replacement-request';

let b: Base;
let admin: SessionContext;

/**
 * Replacement Leave is booked a few weeks ahead by an ordinary employee: one day at least 14 days out (SOON), or
 * Mon–Wed at least 21 days out (LATER). Each frame's applyOn is the day the employee applies (and asks to cancel)
 * on — today, or 1 January when the booking falls in next year, so the flat future-leave-year gate never refuses
 * it (test/helpers/leave-booking-frame.ts). TODAY stays the real HR day: credits are earned, added, reversed,
 * swept and listed on it.
 */
const SOON = leaveBookingFrame({ leadDays: 14, lastOffset: 0 });
const LATER = leaveBookingFrame({ leadDays: 21, lastOffset: 2 });
const TODAY = SOON.today;
const LAST_MONTH = (() => {
  const [y, m] = TODAY.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
})();

async function hire(name: string) {
  const e = await hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `r299h_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
  await setCompensation(adminCtx(b), { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  return e;
}

async function replacementTypeId() {
  const [lt] = await owner.db
    .select({ id: schema.leaveType.id })
    .from(schema.leaveType)
    .where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'REPLACEMENT')));
  return lt.id;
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
  await setModule(b.tenantId, 'toil', 'active');
  admin = await entitledCtx(b);
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager'] });
  await setToilPolicy(admin, {
    companyId: b.companyId,
    enabled: true,
    accrualBasis: 'hours_worked',
    expiryDays: 90,
    onExpiry: 'lapse',
    allowFirstScheduleEligible: false,
    autoAccrueOnApproval: false,
    carryForwardAtYearEnd: false,
    employeeRequestEnabled: true,
  });
});

describe('Leave Credit history — derived, classified, and the running total is the balance', () => {
  it('every movement type appears once, with who did it, and each row’s after equals the ledger balance up to it', async () => {
    const emp = await hire('Aisyah History');
    const mgr = await hire('Mahmud Manager');
    await setReportingLine(adminCtx(b), {
      subordinateEmploymentId: emp.employmentId,
      managerEmploymentId: mgr.employmentId,
      lineType: 'administrative',
      validFrom: '2024-01-01',
    });
    const subCtx: SessionContext = {
      tenantId: b.tenantId,
      userId: await createAppUser(b.tenantId, emp.personId, 'employee'),
      personId: emp.personId,
      roles: ['employee'],
      entitlements: admin.entitlements,
    };
    const mgrCtx: SessionContext = {
      tenantId: b.tenantId,
      userId: await createAppUser(b.tenantId, mgr.personId, 'manager'),
      personId: mgr.personId,
      roles: ['manager'],
      entitlements: admin.entitlements,
    };
    const worked = (d: number) => `${LAST_MONTH}-${String(d).padStart(2, '0')}`;
    for (const d of [2, 3, 4, 5, 6]) await setRestDay(adminCtx(b), { employmentId: emp.employmentId, shiftDate: worked(d) });

    // 1 · earned through a request, approved by the manager
    await recordWorkedHours(adminCtx(b), emp.employmentId, [{ workedDate: worked(2), days: 1 }]);
    const { requestId } = await submitReplacementLeaveRequest(subCtx, {
      employmentId: emp.employmentId,
      unit: 'day',
      lines: [{ workedDate: worked(2), days: 1 }],
      reason: 'Project deployment',
      today: TODAY,
    });
    await decideReplacementLeaveRequest(mgrCtx, { requestId, decision: 'approved' });
    // 2 · added by HR (x3: one to reverse, one to expire, one to use)
    const toReverse = await grantLeaveCredit(admin, { employmentId: emp.employmentId, workedDate: worked(3), days: 1, reason: 'Entered twice', today: TODAY });
    const toExpire = await grantLeaveCredit(admin, {
      employmentId: emp.employmentId,
      workedDate: worked(4),
      days: 0.5,
      reason: 'Half-day cover',
      expiresOn: addDays(TODAY, -1), // already past: the sweep below expires it
      today: TODAY,
    });
    // Expires 20 days after the application day, so it outlives the leave below (at most 20 days after it).
    await grantLeaveCredit(admin, { employmentId: emp.employmentId, workedDate: worked(5), days: 2, reason: 'Special approval', expiresOn: addDays(SOON.applyOn, 20), today: TODAY });
    // 3 · reversed
    await reverseLeaveCredit(admin, { accrualId: toReverse.accrualId, reason: 'Entered twice', today: TODAY });
    // 4 · expired (lapse policy)
    await runToilExpiry(admin, { today: TODAY });
    // 5 · used by Replacement Leave (approved by the manager), then 6 · returned by HR cancellation
    const mon = SOON.monday;
    const leave = await requestLeave(subCtx, {
      employmentId: emp.employmentId,
      leaveTypeId: await replacementTypeId(),
      startDate: mon,
      endDate: mon,
      reason: 'Personal',
      today: SOON.applyOn,
    });
    await decideLeave(mgrCtx, { leaveRequestId: leave.leaveRequestId, decision: 'approved' });
    const beforeReturn = await listEarnedLeaveCredits(admin,{companyIds:[b.companyId],employmentId:emp.employmentId,today:TODAY,limit:1});
    expect(beforeReturn.matched).toBe(4);expect(beforeReturn.rows).toHaveLength(1);
    // 939767d3: with the days paid out, and what expires first. The request's credit runs for longer than this one.
    const soonest=(days:number)=>({on:addDays(SOON.applyOn,20),days,employees:1,employeeName:'Aisyah History'});
    expect(beforeReturn.summary).toEqual({earned:4.5,used:1,expired:.5,available:2,paidOut:0,nextExpiry:soonest(1)});
    const usedCredit=(await listEarnedLeaveCredits(admin,{employmentId:emp.employmentId,status:'partially_used',today:TODAY})).rows[0];
    expect(usedCredit.workedDate).toBe(worked(5));expect(usedCredit.used).toBe(1);
    expect(usedCredit.usage).toEqual([{requestId:leave.leaveRequestId,date:mon,days:1}]);
    await adminCancelLeave(admin, { leaveRequestId: leave.leaveRequestId, reason: 'Plans changed' });
    const afterReturn=await listEarnedLeaveCredits(admin,{companyIds:[b.companyId],employmentId:emp.employmentId,today:TODAY});
    expect(afterReturn.rows).toHaveLength(4);expect(afterReturn.summary).toEqual({earned:4.5,used:0,expired:.5,available:3,paidOut:0,nextExpiry:soonest(2)});
    expect(afterReturn.rows.find(row=>row.workedDate===worked(2))).toMatchObject({actorName:'Mahmud Manager',actorIsSystem:false});
    expect(afterReturn.rows.find(row=>row.accrualId===usedCredit.accrualId)).toMatchObject({used:0,available:2,status:'available',usage:[]});
    expect(afterReturn.rows.find(row=>row.accrualId===toReverse.accrualId)).toMatchObject({status:'reversed',reversible:false});
    expect(afterReturn.rows.find(row=>row.accrualId===toExpire.accrualId)).toMatchObject({status:'expired',available:0,expired:.5});
    expect((await listEarnedLeaveCredits(admin,{employmentId:emp.employmentId,status:'available',today:TODAY})).summary.available).toBe(3);

    const { rows, matched } = await listLeaveCreditMovements(admin, { companyIds: [b.companyId], today: TODAY });
    expect(matched).toBe(rows.length);
    const movements = rows.map((r) => r.movement).sort();
    expect(movements).toEqual(
      ['added_hr', 'added_hr', 'added_hr', 'earned_request', 'expired', 'returned', 'reversed', 'used'].sort(),
    );

    const one = (m: string) => rows.filter((r) => r.movement === m);
    expect(one('earned_request')[0]).toMatchObject({ reason: 'Project deployment', actorName: 'Mahmud Manager', workedDayKind: 'rest_day', days: 1, status: 'available' });
    expect(one('reversed')[0]).toMatchObject({ reason: 'Entered twice', workedDate: worked(3), days: -1, status: 'reversed', expiresOn: null });
    expect(one('added_hr').find((r) => r.workedDate === worked(3))).toMatchObject({ status: 'reversed' });
    expect(one('added_hr').find((r) => r.workedDate === worked(4))).toMatchObject({ status: 'expired' });
    expect(one('added_hr').find((r) => r.workedDate === worked(5))).toMatchObject({ status: 'available', reason: 'Special approval' });
    // 939767d3: Reverse is offered on the credit in the list, never on its movements.
    expect(rows.some((r) => 'reversible' in r)).toBe(false);
    expect(afterReturn.rows.filter((r) => r.reversible).map((r) => r.workedDate)).toContain(worked(5));
    expect(one('expired')[0]).toMatchObject({ accrualId: toExpire.accrualId, days: -0.5, status: 'expired' });
    expect(one('used')[0]).toMatchObject({ reason: 'Personal', actorName: 'Mahmud Manager', days: -1, status: 'used' });
    expect(one('returned')[0]).toMatchObject({ days: 1 });

    // THE RUNNING TOTAL: replay the ledger in the stated order and compare every row.
    const ledger = await owner.db
      .select({ id: schema.leaveLedger.id, days: schema.leaveLedger.days })
      .from(schema.leaveLedger)
      .where(and(eq(schema.leaveLedger.employmentId, emp.employmentId), eq(schema.leaveLedger.leaveTypeId, await replacementTypeId())))
      .orderBy(asc(schema.leaveLedger.effectiveOn), asc(schema.leaveLedger.createdAt), asc(schema.leaveLedger.id));
    expect(ledger.length).toBe(rows.length);
    let running = 0;
    const expectedAfter = new Map<string, { before: number; after: number }>();
    for (const r of ledger) {
      const before = running;
      running = Math.round((running + Number(r.days)) * 100) / 100;
      expectedAfter.set(r.id, { before, after: running });
    }
    for (const row of rows) {
      expect({ before: row.balanceBefore, after: row.balanceAfter }, row.movement).toEqual(expectedAfter.get(row.ledgerEntryId));
      expect(Math.round((row.balanceBefore + row.days) * 100) / 100).toBe(row.balanceAfter);
    }
    const bal = await owner.db.transaction(async (tx) => leaveBalance(tx as never, emp.employmentId, await replacementTypeId()));
    expect(running).toBe(bal);
    expect(bal).toBe(3); // 1 (request) + 2 (still available) — reversed, expired and the returned leave net out

    // Filters: movement, and a date range that excludes everything.
    expect((await listLeaveCreditMovements(admin, { movement: 'reversed', today: TODAY })).rows).toHaveLength(1);
    expect((await listLeaveCreditMovements(admin, { from: addDays(TODAY, 400), today: TODAY })).rows).toHaveLength(0);
    expect((await listLeaveCreditMovements(admin, { employmentId: mgr.employmentId, today: TODAY })).rows).toHaveLength(0);
  });
  it('keeps submitted usage dates after the holiday calendar changes', async () => {
    const emp=await hire('Frozen credit dates'),manager=await hire('Frozen date manager');
    await setReportingLine(adminCtx(b),{subordinateEmploymentId:emp.employmentId,managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:'2024-01-01'});
    const employee:SessionContext={tenantId:b.tenantId,userId:await createAppUser(b.tenantId,emp.personId,'employee'),personId:emp.personId,roles:['employee'],entitlements:admin.entitlements};
    const approver:SessionContext={tenantId:b.tenantId,userId:await createAppUser(b.tenantId,manager.personId,'manager'),personId:manager.personId,roles:['manager'],entitlements:admin.entitlements};
    const workedDate=`${LAST_MONTH}-08`;
    await setRestDay(adminCtx(b),{employmentId:emp.employmentId,shiftDate:workedDate});
    const lot=await grantLeaveCredit(admin,{employmentId:emp.employmentId,workedDate,days:2,reason:'Frozen calendar source',expiresOn:addDays(TODAY,100),today:TODAY});
    const mon=LATER.monday,tue=addDays(mon,1),wed=addDays(mon,2),typeId=await replacementTypeId();
    const [holiday]=await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,companyId:b.companyId,country:'MY',holidayDate:tue,name:'Submitted excluded date'}).returning();
    const leave=await requestLeave(employee,{employmentId:emp.employmentId,leaveTypeId:typeId,startDate:mon,endDate:wed,today:LATER.applyOn});
    await decideLeave(approver,{leaveRequestId:leave.leaveRequestId,decision:'approved'});
    const [snapshot]=await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,leave.leaveRequestId),eq(schema.domainEvent.eventType,'leave-request.credit-dates.frozen')));
    expect(snapshot.payload).toMatchObject({creditDates:{totalDays:2,dates:[{date:mon,days:1},{date:wed,days:1}]}});
    await owner.db.delete(schema.holiday).where(eq(schema.holiday.id,holiday.id));
    await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,companyId:b.companyId,country:'MY',holidayDate:mon,name:'Later calendar edit'});
    const register=await listEarnedLeaveCredits(admin,{employmentId:emp.employmentId,today:TODAY});
    expect(await listOwnEarnedLeaveCredits(employee,{today:TODAY})).toEqual(register);
    expect(register.rows.find(row=>row.accrualId===lot.accrualId)).toMatchObject({used:2,unattributedUsed:0,usage:[{requestId:leave.leaveRequestId,date:mon,days:1},{requestId:leave.leaveRequestId,date:wed,days:1}]});
  });
  it('projects real split consumption over approved dates and returns the original lots after partial cancellation', async () => {
    const emp = await hire('Split credit employee');
    const manager = await hire('Split credit manager');
    await setReportingLine(adminCtx(b), { subordinateEmploymentId:emp.employmentId, managerEmploymentId:manager.employmentId, lineType:'administrative', validFrom:'2024-01-01' });
    const employee:SessionContext={tenantId:b.tenantId,userId:await createAppUser(b.tenantId,emp.personId,'employee'),personId:emp.personId,roles:['employee'],entitlements:admin.entitlements};
    const approver:SessionContext={tenantId:b.tenantId,userId:await createAppUser(b.tenantId,manager.personId,'manager'),personId:manager.personId,roles:['manager'],entitlements:admin.entitlements};
    const worked1=`${LAST_MONTH}-08`,worked2=`${LAST_MONTH}-09`;
    for(const workedDate of [worked1,worked2])await setRestDay(adminCtx(b),{employmentId:emp.employmentId,shiftDate:workedDate});
    const first=await grantLeaveCredit(admin,{employmentId:emp.employmentId,workedDate:worked1,days:.75,reason:'First lot',expiresOn:addDays(TODAY,90),today:TODAY});
    const second=await grantLeaveCredit(admin,{employmentId:emp.employmentId,workedDate:worked2,days:1.25,reason:'Second lot',expiresOn:addDays(TODAY,100),today:TODAY});
    const typeId=await replacementTypeId();
    await updateLeaveType(admin,{id:typeId,name:'Replacement Leave',employeeCancelApproved:true,cancelNoticeDays:0,cancelAutoApprove:false});
    const mon=LATER.monday,tue=addDays(mon,1);
    const leave=await requestLeave(employee,{employmentId:emp.employmentId,leaveTypeId:typeId,startDate:mon,endDate:tue,today:LATER.applyOn});
    await decideLeave(approver,{leaveRequestId:leave.leaveRequestId,decision:'approved'});
    const register=await listEarnedLeaveCredits(admin,{employmentId:emp.employmentId,today:TODAY});
    expect(await listOwnEarnedLeaveCredits(employee,{today:TODAY})).toEqual(register);
    expect(register.summary).toEqual({earned:2,used:2,expired:0,available:0,paidOut:0,nextExpiry:null});
    expect(register.rows.find(row=>row.accrualId===first.accrualId)?.usage).toEqual([{requestId:leave.leaveRequestId,date:mon,days:.75}]);
    expect(register.rows.find(row=>row.accrualId===second.accrualId)?.usage).toEqual([{requestId:leave.leaveRequestId,date:mon,days:.25},{requestId:leave.leaveRequestId,date:tue,days:1}]);
    expect(register.rows.every(row=>row.status==='fully_used'&&row.unattributedUsed===0)).toBe(true);
    await expect(listEarnedLeaveCredits(employee,{employmentId:emp.employmentId,today:TODAY})).rejects.toThrow(/HR administrators/);
    const cancel=await requestLeaveCancellation(employee,{leaveRequestId:leave.leaveRequestId,cancelDates:[mon],today:LATER.applyOn});
    await decideLeaveCancellation(approver,{cancellationRequestId:cancel.cancellationRequestId,decision:'approved'});
    const remaining=await listEarnedLeaveCredits(admin,{employmentId:emp.employmentId,today:TODAY});
    expect(await listOwnEarnedLeaveCredits(employee,{today:TODAY})).toEqual(remaining);
    const next=(on:string,days:number)=>({on,days,employees:1,employeeName:'Split credit employee'});
    expect(remaining.summary).toEqual({earned:2,used:1,expired:0,available:1,paidOut:0,nextExpiry:next(addDays(TODAY,100),1)});
    expect(remaining.rows.find(row=>row.accrualId===first.accrualId)).toMatchObject({used:.75,available:0,usage:[{date:tue,days:.75}]});
    expect(remaining.rows.find(row=>row.accrualId===second.accrualId)).toMatchObject({used:.25,available:1,usage:[{date:tue,days:.25}]});
    expect(remaining.rows.every(row=>row.unattributedUsed===0)).toBe(true);
    const survivor=remaining.rows.flatMap(row=>row.usage).find(usage=>usage.date===tue)!;
    await adminCancelLeave(admin,{leaveRequestId:survivor.requestId,reason:'Cancel remaining date'});
    const restored=await listEarnedLeaveCredits(admin,{employmentId:emp.employmentId,today:TODAY});
    expect(await listOwnEarnedLeaveCredits(employee,{today:TODAY})).toEqual(restored);
    expect(restored.summary).toEqual({earned:2,used:0,expired:0,available:2,paidOut:0,nextExpiry:next(addDays(TODAY,90),.75)});
    expect(restored.rows.find(row=>row.accrualId===first.accrualId)).toMatchObject({available:.75,usage:[]});
    expect(restored.rows.find(row=>row.accrualId===second.accrualId)).toMatchObject({available:1.25,usage:[]});
  });

});

describe('Leave Adjustments refuses the Replacement Leave type (gap 8)', () => {
  it('refuses a batch that names it, alone or beside another type, and writes nothing', async () => {
    const emp = await hire('Adjusted');
    // A credit first, so the tenant's Replacement Leave type exists (and the employee has a real balance on it).
    await setRestDay(adminCtx(b), { employmentId: emp.employmentId, shiftDate: `${LAST_MONTH}-07` });
    await grantLeaveCredit(admin, { employmentId: emp.employmentId, workedDate: `${LAST_MONTH}-07`, days: 1, reason: 'creates the type', today: TODAY });
    const replacement = await replacementTypeId();
    const before = await owner.db.select({ id: schema.leaveLedger.id }).from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, emp.employmentId));
    for (const leaveTypeIds of [[replacement], [b.annualLeaveTypeId, replacement]]) {
      const attempt = applyLeaveAdjustmentBatch(admin, {
        leaveTypeIds,
        days: 1,
        reason: 'Top up',
        effectiveOn: TODAY,
        targetMode: 'individual',
        employmentIds: [emp.employmentId],
      });
      await expect(attempt).rejects.toBeInstanceOf(LeaveAdjustmentError);
      await expect(attempt).rejects.toThrow(/Replacement Credit/);
    }
    const after = await owner.db.select({ id: schema.leaveLedger.id }).from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, emp.employmentId));
    expect(after.length).toBe(before.length);
    // Every other type still adjusts.
    await expect(
      applyLeaveAdjustmentBatch(admin, {
        leaveTypeIds: [b.annualLeaveTypeId],
        days: 1,
        reason: 'Top up',
        effectiveOn: TODAY,
        targetMode: 'individual',
        employmentIds: [emp.employmentId],
      }),
    ).resolves.toMatchObject({ written: 1 });
  });
});

describe('Leave import refuses the Replacement Leave type (same promise as gap 8)', () => {
  it('errors the row in the preview, commits nothing for it, and still imports another type', async () => {
    const emp = await hire('Imported');
    await setRestDay(adminCtx(b), { employmentId: emp.employmentId, shiftDate: `${LAST_MONTH}-08` });
    await grantLeaveCredit(admin, { employmentId: emp.employmentId, workedDate: `${LAST_MONTH}-08`, days: 1, reason: 'creates the type', today: TODAY });
    const [row] = await owner.db
      .select({ code: schema.employment.employeeCode })
      .from(schema.employment)
      .where(eq(schema.employment.id, emp.employmentId));
    const records = [
      { employee_id: row.code!, leave_type: 'REPLACEMENT', transaction_type: 'adjustment', days: '3', effective_date: TODAY },
      { employee_id: row.code!, leave_type: 'ANNUAL', transaction_type: 'adjustment', days: '1', effective_date: TODAY },
    ];
    const preview = await validateLeaveImport(admin, { records });
    expect(preview.rows[0].ok).toBe(false);
    expect(preview.rows[0].errors.join(' ')).toMatch(/Replacement Credit/);
    expect(preview.rows[1].ok).toBe(true);

    const replacement = await replacementTypeId();
    const ledger = () =>
      owner.db
        .select({ id: schema.leaveLedger.id })
        .from(schema.leaveLedger)
        .where(and(eq(schema.leaveLedger.employmentId, emp.employmentId), eq(schema.leaveLedger.leaveTypeId, replacement)));
    const before = (await ledger()).length;
    await commitLeaveImport(admin, { records });
    expect((await ledger()).length, 'no Replacement Leave row written by import').toBe(before);
    const annual = await owner.db
      .select({ id: schema.leaveLedger.id })
      .from(schema.leaveLedger)
      .where(and(eq(schema.leaveLedger.employmentId, emp.employmentId), eq(schema.leaveLedger.leaveTypeId, b.annualLeaveTypeId), eq(schema.leaveLedger.entryType, 'adjustment')));
    expect(annual.length, 'the valid row beside it is still imported').toBe(1);
  });
});

describe('Apply form: Expiring soon (gap 9)', () => {
  it('counts only the unused part of active credits expiring within the window, and only for Replacement Leave', async () => {
    const emp = await hire('Expiring');
    const worked = (d: number) => `${LAST_MONTH}-${String(d).padStart(2, '0')}`;
    for (const d of [8, 9, 10, 11]) await setRestDay(adminCtx(b), { employmentId: emp.employmentId, shiftDate: worked(d) });
    const soon = await grantLeaveCredit(admin, { employmentId: emp.employmentId, workedDate: worked(8), days: 2, reason: 'r', expiresOn: addDays(TODAY, 5), today: TODAY });
    await grantLeaveCredit(admin, { employmentId: emp.employmentId, workedDate: worked(9), days: 1, reason: 'r', expiresOn: addDays(TODAY, EXPIRING_SOON_DAYS), today: TODAY });
    await grantLeaveCredit(admin, { employmentId: emp.employmentId, workedDate: worked(10), days: 4, reason: 'r', expiresOn: addDays(TODAY, EXPIRING_SOON_DAYS + 1), today: TODAY });
    const reversed = await grantLeaveCredit(admin, { employmentId: emp.employmentId, workedDate: worked(11), days: 8, reason: 'r', expiresOn: addDays(TODAY, 3), today: TODAY });
    await reverseLeaveCredit(admin, { accrualId: reversed.accrualId, reason: 'x', today: TODAY });
    // Half of the soonest credit already used.
    await owner.db.update(schema.toilAccrual).set({ daysTaken: '0.50' }).where(eq(schema.toilAccrual.id, soon.accrualId));

    const rl = await leaveTypeApplySummary(admin, { employmentId: emp.employmentId, leaveTypeId: await replacementTypeId() });
    expect(rl.expiringSoon).toBe(2.5); // 1.5 left of the first + 1 at the window's last day; not the 4, not the reversed 8
    const annual = await leaveTypeApplySummary(admin, { employmentId: emp.employmentId, leaveTypeId: b.annualLeaveTypeId });
    expect(annual.expiringSoon).toBeNull();
  });
});

describe('Own earned credits stay personal even for privileged callers',()=>{
 it('HR sees colleagues in the admin register but only their own lots on the personal page',async()=>{
  const me=await hire('HR person'),other=await hire('Colleague');
  const userId=await createAppUser(b.tenantId,me.personId,'hr_admin');
  const hr:SessionContext={...admin,userId,personId:me.personId,roles:['hr_admin']};
  for(const e of [me,other]) {
   const workedDate=`${LAST_MONTH}-08`;
   await setRestDay(adminCtx(b),{employmentId:e.employmentId,shiftDate:workedDate});
   await grantLeaveCredit(admin,{employmentId:e.employmentId,workedDate,days:1,reason:'Owned credit',expiresOn:addDays(TODAY,90),today:TODAY});
  }
  expect((await listEarnedLeaveCredits(hr,{today:TODAY})).rows).toHaveLength(2);
  const mine=await listOwnEarnedLeaveCredits(hr,{today:TODAY});
  expect(mine.rows.map(row=>row.employmentId)).toEqual([me.employmentId]);
  await expect(listOwnEarnedLeaveCredits(hr,{employmentId:other.employmentId} as never)).rejects.toThrow(/cannot select another employee/);
  expect((await listOwnEarnedLeaveCredits({...hr,personId:null})).rows).toEqual([]);
  const otherTenant=await seedBase();
  expect((await listOwnEarnedLeaveCredits({...hr,tenantId:otherTenant.tenantId})).rows).toEqual([]);
 });
 it('pages past 500 without losing credits or lying about the total',async()=>{
  const me=await hire('Many credits'),userId=await createAppUser(b.tenantId,me.personId,'employee');
  const employee:SessionContext={...admin,userId,personId:me.personId,roles:['employee'],grants:[{role:'employee',companyId:b.companyId}]};
  await owner.db.insert(schema.toilAccrual).values(Array.from({length:505},(_,i)=>({tenantId:b.tenantId,employmentId:me.employmentId,workedDate:addDays(TODAY,-i-1),otMinutes:0,accrualBasis:'hours_worked' as const,dayType:'rest_day' as const,daysCredited:'0.50',daysTaken:'0.00',expiresOn:addDays(TODAY,90),status:'active' as const})));
  const first=await listOwnEarnedLeaveCredits(employee,{limit:500,today:TODAY});
  const next=await listOwnEarnedLeaveCredits(employee,{limit:25,offset:500,today:TODAY});
  expect(first.matched).toBe(505);expect(first.rows).toHaveLength(500);expect(next.matched).toBe(505);expect(next.rows).toHaveLength(5);
  expect(new Set([...first.rows,...next.rows].map(r=>r.accrualId)).size).toBe(505);
  expect(await listOwnEarnedLeaveCredits(employee,{limit:25,offset:500,today:TODAY})).toEqual(next);
 });
});
