/**
 * Board cd72cebb (review, item 5) — an auto plan nobody has decided is not the employee's request, so it does not stop them
 * correcting their clocking or claiming a Replacement Credit for that date. The two wait side by side in either order. What a
 * person files keeps the rule of one waiting request per date, two waiting requests for overtime are still refused, and a day
 * is still paid as overtime or banked as a credit, never both.
 * Real PostgreSQL, workflows and worker ticks; the calendar is pinned to February 2027. All names are invented.
 */
import {and,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {AttendanceCorrectionPendingError,checkIn,checkOut,decideAttendanceCorrection,readAttendanceRecordDay,requestAttendanceCorrection} from '../core/attendance';
import {setCompensation} from '../core/comp';
import {ClaimOverlapError} from '../core/credit-ot-overlap';
import {decideReplacementLeaveRequest,submitReplacementLeaveRequest} from '../core/replacement-request';
import {setToilPolicy} from '../core/toil';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {MONDAY,WORKING_DAYS,applicationsOf,autoPlansOf,clockAt,datesOf,drain,employeeCtx,groupAdmin,hireOn,planOn,runNightly,seedAutoPreplannedBase,shiftOf,switchOn} from './helpers/auto-preplanned-fixture';

const TUESDAY='2027-02-02';
let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{await resetDb();clockAt(MONDAY);b=await seedAutoPreplannedBase();await setModule(b.tenantId,'toil','active');ctx=groupAdmin(b);});
afterEach(()=>{vi.useRealTimers();});

/** One employee on an 08:00 to 16:00 shift planned 16:00 to 19:00, with their plans filed. */
async function planned(){
 const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId),me=await employeeCtx(b,worker.personId);
 await switchOn(ctx,shiftId);await drain(b);
 return {shiftId,me,employmentId:worker.employmentId};
}
const worked=async(employmentId:string,date:string,from:string,to:string)=>{
 await checkIn(adminCtx(b),{employmentId,date,time:from});await checkOut(adminCtx(b),{employmentId,date,time:to});
};
const dayOf=async(employmentId:string,date:string)=>(await owner.db.select().from(schema.attendance).where(and(eq(schema.attendance.employmentId,employmentId),eq(schema.attendance.attendanceDate,date))))[0];
const decide=(correctionId:string,decision:'approved'|'rejected')=>decideAttendanceCorrection(ctx,{correctionId,decision,expectedStageIndex:0,...(decision==='rejected'?{rejectReason:'Not needed'}:{})});
const correct=(me:SessionContext,employmentId:string,date:string,from:string,to:string)=>requestAttendanceCorrection(me,{employmentId,date,checkIn:from,checkOut:to,reason:'I forgot to clock',requestKind:'incomplete_entry'});

describe('a clock correction and a waiting auto plan',()=>{
 it('the employee corrects the day while the plan waits, and both are then decided',async()=>{
  const {me,employmentId}=await planned();
  clockAt(TUESDAY);
  expect((await readAttendanceRecordDay(me,employmentId,MONDAY)).pending,'the day form is open').toBe(false);
  const fix=await correct(me,employmentId,MONDAY,'08:00','19:00');
  expect((await readAttendanceRecordDay(me,employmentId,MONDAY)).pending,'their own request closes it').toBe(true);
  expect(datesOf(await applicationsOf(employmentId),'pending').filter(date=>date===MONDAY)).toEqual([MONDAY,MONDAY]);
  await decide(fix.correctionId,'approved');
  const plan=planOn(await autoPlansOf(employmentId),MONDAY);
  expect(plan.status,'the correction decided nothing about the plan').toBe('pending');
  await decide(plan.id,'approved');
  expect(await dayOf(employmentId,MONDAY)).toMatchObject({checkInAt:'08:00:00',checkOutAt:'19:00:00',otMinutes:180});
 },240_000);
 it('an approved plan keeps its hours when the waiting correction is approved after it',async()=>{
  const {me,employmentId}=await planned();
  clockAt(TUESDAY);
  await worked(employmentId,MONDAY,'08:20','19:00');
  const fix=await correct(me,employmentId,MONDAY,'08:00','19:00');
  await decide(planOn(await autoPlansOf(employmentId),MONDAY).id,'approved');
  await decide(fix.correctionId,'approved');
  expect(planOn(await autoPlansOf(employmentId),MONDAY)).toMatchObject({status:'approved',approvedOtMinutes:180});
  expect(await dayOf(employmentId,MONDAY)).toMatchObject({checkInAt:'08:00:00',checkOutAt:'19:00:00',otMinutes:180});
 },240_000);
 it('the job plans a date whose clock correction is still waiting',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId),me=await employeeCtx(b,worker.personId);
  await requestAttendanceCorrection(me,{employmentId:worker.employmentId,date:MONDAY,checkIn:'08:00',reason:'I forgot to clock in',requestKind:'incomplete_entry'});
  await switchOn(ctx,shiftId);
  expect((await drain(b)).result).toMatchObject({created:WORKING_DAYS.length,skipped:0,refused:0});
  expect(datesOf(await autoPlansOf(worker.employmentId),'pending')).toEqual(WORKING_DAYS);
 },240_000);
 it('everything else keeps the one waiting request: two of the employee\'s own, and two that ask for overtime',async()=>{
  const {me,employmentId,shiftId}=await planned();
  clockAt(TUESDAY);
  await expect(requestAttendanceCorrection(me,{employmentId,date:MONDAY,requestedOtMinutes:60,plannedStartTime:'16:00',plannedEndTime:'17:00',reason:'Mine'})).rejects.toBeInstanceOf(AttendanceCorrectionPendingError);
  await expect(requestAttendanceCorrection(me,{employmentId,date:MONDAY,checkIn:'08:00',checkOut:'19:00',requestedOtMinutes:60,reason:'With overtime'})).rejects.toBeInstanceOf(AttendanceCorrectionPendingError);
  await correct(me,employmentId,MONDAY,'08:00','19:00');
  await expect(correct(me,employmentId,MONDAY,'08:05','19:00')).rejects.toBeInstanceOf(AttendanceCorrectionPendingError);
  // The database holds the same rule when two submissions pass the check at the same moment.
  const row=(over:Partial<typeof schema.attendanceCorrection.$inferInsert>)=>owner.db.insert(schema.attendanceCorrection).values({tenantId:b.tenantId,employmentId,attendanceDate:MONDAY,reason:'fixture',status:'pending',...over});
  const refusedBy=(constraint_name:string)=>({cause:{code:'23505',constraint_name}});
  await expect(row({proposedCheckIn:'08:00',proposedCheckOut:'19:00'})).rejects.toMatchObject(refusedBy('attendance_correction_one_pending_uq'));
  const overtime={requestedOtMinutes:180,plannedStartTime:'16:00',plannedEndTime:'19:00'};
  await expect(row({attendanceDate:TUESDAY,...overtime})).rejects.toMatchObject(refusedBy('attendance_correction_one_pending_ot_uq'));
  await expect(row({attendanceDate:TUESDAY,...overtime,autoPreplannedShiftId:shiftId})).rejects.toMatchObject({cause:{code:'23505'}});
 },240_000);
});

describe('a Replacement Credit claim and a waiting auto plan',()=>{
 const claimFor=(me:SessionContext,employmentId:string,date:string)=>submitReplacementLeaveRequest(me,{employmentId,unit:'day',today:TUESDAY,
  lines:[{workedDate:date,fromTime:'16:00',toTime:'20:00',sourceType:'extended_hours'}]});
 const statusOf=async(requestId:string)=>(await owner.db.select().from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.id,requestId)))[0].status;
 async function claiming(){
  await setToilPolicy(ctx,{companyId:b.companyId,enabled:true,accrualBasis:'hours_worked',expiryDays:90,onExpiry:'convert_to_pay',allowFirstScheduleEligible:false,autoAccrueOnApproval:false,
   carryForwardAtYearEnd:false,employeeRequestEnabled:true,extendedHoursEnabled:true,extendedHalfDayMinutes:240,extendedFullDayMinutes:480,extendedBreakMinutes:0,extendedGraceMinutes:0});
  const one=await planned();
  await setCompensation(ctx,{employmentId:one.employmentId,basicSalary:8000,monthlyAllowance:0,effectiveFrom:'2024-01-01'});
  clockAt(TUESDAY);
  await worked(one.employmentId,MONDAY,'08:00','20:00');
  const claim=await claimFor(one.me,one.employmentId,MONDAY);
  return {...one,claim,plan:planOn(await autoPlansOf(one.employmentId),MONDAY)};
 }
 it('the claim is filed beside the plan; neither can be approved over the other, and rejecting the plan lets the credit through',async()=>{
  const {employmentId,claim,plan}=await claiming();
  expect([plan.status,await statusOf(claim.requestId)]).toEqual(['pending','pending']);
  const planFirst=decide(plan.id,'approved');
  await expect(planFirst).rejects.toBeInstanceOf(ClaimOverlapError);
  await expect(planFirst).rejects.toThrow('01-Feb-2027');
  const creditFirst=decideReplacementLeaveRequest(ctx,{requestId:claim.requestId,decision:'approved'});
  await expect(creditFirst).rejects.toBeInstanceOf(ClaimOverlapError);
  await expect(creditFirst,'it says what to do').rejects.toThrow('Decide the auto pre-planned overtime plan for 01-Feb-2027 first.');
  expect([planOn(await autoPlansOf(employmentId),MONDAY).status,await statusOf(claim.requestId)],'both still wait').toEqual(['pending','pending']);
  await decide(plan.id,'rejected');
  expect(await decideReplacementLeaveRequest(ctx,{requestId:claim.requestId,decision:'approved'})).toMatchObject({status:'approved',daysCredited:0.5});
 },240_000);
 it('a changed time does not take the waiting plan off the date the claim holds: the old plan stays, the run says so, and it is replaced once the claim is rejected',async()=>{
  const {shiftId,employmentId,claim,plan}=await claiming();
  // Back to the morning of the day: the start of either plan is still ahead.
  clockAt(MONDAY);
  await switchOn(ctx,shiftId,'17:00','19:30');
  const {result}=await drain(b);
  expect(planOn(await autoPlansOf(employmentId),MONDAY),'one row, never withdrawn').toMatchObject({id:plan.id,status:'pending',plannedStartTime:'16:00:00',plannedEndTime:'19:00:00'});
  expect(result).toMatchObject({withdrawn:WORKING_DAYS.length-1,created:WORKING_DAYS.length-1,skipped:0,refused:1,refusals:[{date:MONDAY,message:expect.stringContaining('A Replacement Credit request is already open')}]});
  expect(await statusOf(claim.requestId)).toBe('pending');
  await decideReplacementLeaveRequest(ctx,{requestId:claim.requestId,decision:'rejected'});
  expect((await runNightly(b,ctx)).result).toMatchObject({withdrawn:1,created:1,refused:0});
  expect(planOn(await autoPlansOf(employmentId),MONDAY,'pending')).toMatchObject({plannedStartTime:'17:00:00',plannedEndTime:'19:30:00'});
 },240_000);
 it('rejecting the claim lets the plan through, and an approved plan blocks a claim as before',async()=>{
  const {me,employmentId,claim,plan}=await claiming();
  await decideReplacementLeaveRequest(ctx,{requestId:claim.requestId,decision:'rejected'});
  await decide(plan.id,'approved');
  expect(planOn(await autoPlansOf(employmentId),MONDAY).status).toBe('approved');
  // 16:00 to 20:00 as clocked: without an Overtime Setting or an attendance policy an approval counts the calculated minutes.
  expect(await dayOf(employmentId,MONDAY)).toMatchObject({otMinutes:240});
  await expect(claimFor(me,employmentId,MONDAY)).rejects.toBeInstanceOf(ClaimOverlapError);
 },240_000);
});
