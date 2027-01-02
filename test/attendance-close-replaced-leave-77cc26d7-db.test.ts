/** Board 77cc26d7, step 2, with a57a182b — approved Sick Leave takes its dates out of approved Annual Leave, on dates HR closed.
 *
 * One approval tells Payroll twice: the Annual Leave is replaced, then the Sick Leave is approved. A closed date gets one mark from it, which
 * names both leave types, and keeps what was stored. Dates of neither leave get none. May 2026 as in the other tests of this item, with the
 * real application, approval, check and close. All names are invented. */
import {and,asc,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import {decideLeave,decideLeaveDate,requestLeave} from '../core/leave';
import {setLeaveApprovalPolicy} from '../core/leave-approval-policy';
import {setReportingLine} from '../core/org';
import {attendanceCloseHistory,attendanceCloseStates} from '../packs/attendance/service';
import {closeAll,migrateTestDb,owner} from './harness';
import {checkClose,closeCheck,closeNow,personWith,storedRows} from './helpers/attendance-close-fixture';
import {deductionBase,may,present,worker,type Deductions} from './helpers/attendance-deduction-fixture';

const MAY={from:may(1),to:may(31)},ANNUAL='Annual Leave',SICK='Fictional Medical Leave';
let f:Deductions,id:string,me:SessionContext,manager:SessionContext,sick:string;
beforeAll(migrateTestDb);
beforeEach(async()=>{
 f=await deductionBase();
 const who=await worker(f,{ruleId:null,name:'Fictional subject'}),boss=await worker(f,{ruleId:null,name:'Fictional manager'});
 id=who.employmentId;me=await personWith(f,'employee',[null],who.personId);manager=await personWith(f,'manager',[null],boss.personId);
 await setReportingLine(f.ctx,{subordinateEmploymentId:id,managerEmploymentId:boss.employmentId,lineType:'administrative',validFrom:'2026-01-01'});
 await setLeaveApprovalPolicy(f.ctx,{companyId:f.b.companyId,levels:['direct_manager']});
 const rules={counting:'working_days' as const,durations:['full_day'],allowNegativeBalance:true,maxNegativeBalance:'30'};
 await owner.db.update(s.leaveType).set({...rules,role:'annual',name:ANNUAL}).where(eq(s.leaveType.id,f.b.annualLeaveTypeId));
 sick=(await owner.db.insert(s.leaveType).values({tenantId:f.b.tenantId,code:'MC',name:SICK,paid:true,replacesAnnualLeave:true,...rules}).returning({id:s.leaveType.id}))[0].id;
 await owner.db.insert(s.leaveLedger).values([f.b.annualLeaveTypeId,sick].map(leaveTypeId=>({tenantId:f.b.tenantId,employmentId:id,leaveTypeId,entryType:'accrual' as const,days:'14.00',effectiveOn:'2026-01-01'})));
},120_000);
afterAll(closeAll);

const ask=async(leaveTypeId:string,from:number,to:number)=>(await requestLeave(me,{employmentId:id,leaveTypeId,startDate:may(from),endDate:may(to),durationType:'full_day',today:'2026-04-10'})).leaveRequestId;
const approve=(leaveRequestId:string)=>decideLeave(manager,{leaveRequestId,decision:'approved'});
const approved=async(leaveTypeId:string,from:number,to:number)=>{const leave=await ask(leaveTypeId,from,to);await approve(leave);return leave;};
const workedBut=(...days:number[])=>present(f,id,{except:days.map(may)});
const close=()=>closeNow(f.ctx,{companyIds:[f.b.companyId],employmentIds:[id],...MAY});
/** Every mark there is, by date: the database's own rows, so that a second one cannot hide. */
const marks=async()=>{
 const rows=await owner.db.select({date:s.attendanceCloseEvent.attendanceDate,action:s.attendanceCloseEvent.leaveAction}).from(s.attendanceCloseEvent)
  .where(and(eq(s.attendanceCloseEvent.employmentId,id),eq(s.attendanceCloseEvent.kind,'leave_changed'))).orderBy(asc(s.attendanceCloseEvent.attendanceDate),asc(s.attendanceCloseEvent.createdAt));
 return rows.map(row=>[row.date,row.action]);
};
const stored=async()=>{const {attendance_close_event:_events,...rest}=await storedRows(f.b.tenantId);return rest;};
/** What HR reads about the leave of a date. */
const told=async(day:number)=>(await attendanceCloseHistory(f.ctx,{employmentId:id,date:may(day)})).flatMap(entry=>entry.kind==='leave_changed'?[{action:entry.action,leave:entry.leave?.name??null,replacedBy:entry.replacedBy?.name??null}]:[]);
const statusOf=async(leave:string)=>(await owner.db.select({status:s.leaveRequest.status}).from(s.leaveRequest).where(eq(s.leaveRequest.id,leave)))[0].status;

describe('77cc26d7 · Sick Leave replaces Annual Leave on closed dates',()=>{
 it('the whole Annual Leave: each of its dates is marked once and names both leave types; the stored result stays',async()=>{
  const annual=await approved(f.b.annualLeaveTypeId,6,7);await workedBut(6,7);
  expect(await close()).toMatchObject({employees:1,days:31});const before=await stored();
  const illness=await ask(sick,6,7);expect(await marks(),'leave that waits changes nothing').toEqual([]);
  await approve(illness);
  expect([await statusOf(annual),await statusOf(illness)]).toEqual(['cancelled','approved']);
  expect(await marks()).toEqual([[may(6),'replacement'],[may(7),'replacement']]);
  for(const day of [6,7])expect(await told(day)).toEqual([{action:'replacement',leave:ANNUAL,replacedBy:SICK}]);
  expect(await told(5)).toEqual([]);expect(await stored()).toEqual(before);
 },240_000);

 it('a part of the Annual Leave: the date it keeps has no mark, and a date of the Sick Leave alone is marked as approved',async()=>{
  const annual=await approved(f.b.annualLeaveTypeId,5,7);await workedBut(5,6,7,8);
  expect(await close()).toMatchObject({employees:1,days:31});const before=await stored();
  await approved(sick,7,8);
  const parts=await owner.db.select({from:s.leaveRequest.startDate,to:s.leaveRequest.endDate,status:s.leaveRequest.status}).from(s.leaveRequest).where(and(eq(s.leaveRequest.employmentId,id),eq(s.leaveRequest.leaveTypeId,f.b.annualLeaveTypeId))).orderBy(asc(s.leaveRequest.startDate));
  expect(parts).toEqual([{from:may(5),to:may(6),status:'approved'},{from:may(7),to:may(7),status:'cancelled'}]);expect(await statusOf(annual)).toBe('approved');
  expect(await marks()).toEqual([[may(7),'replacement'],[may(8),'approval']]);
  expect(await told(7),'the part that was taken is a row of its own').toEqual([{action:'replacement',leave:ANNUAL,replacedBy:SICK}]);
  expect(await told(8)).toEqual([{action:'approval',leave:SICK,replacedBy:null}]);
  expect([await told(5),await told(6)]).toEqual([[],[]]);expect(await stored()).toEqual(before);
 },240_000);

 it('an Annual Leave that still waits gives up a date that was approved already: one mark, from the approval of the Sick Leave',async()=>{
  await owner.db.update(s.leaveType).set({perDateApproval:true}).where(eq(s.leaveType.id,f.b.annualLeaveTypeId));
  const annual=await ask(f.b.annualLeaveTypeId,5,7);await decideLeaveDate(manager,{leaveRequestId:annual,leaveDate:may(6),decision:'approved'});await workedBut(5,6,7);
  const dates=async()=>(await owner.db.select({date:s.leaveRequestDate.leaveDate,status:s.leaveRequestDate.status}).from(s.leaveRequestDate).where(eq(s.leaveRequestDate.leaveRequestId,annual)).orderBy(asc(s.leaveRequestDate.leaveDate))).map(row=>[row.date,row.status]);
  expect(await dates()).toEqual([[may(5),'pending'],[may(6),'approved'],[may(7),'pending']]);
  expect(await close()).toMatchObject({employees:1,days:31});const before=await stored();
  await approved(sick,6,6);
  expect(await dates(),'the date is given up, the others can still be decided').toEqual([[may(5),'pending'],[may(6),'cancelled'],[may(7),'pending']]);expect(await statusOf(annual)).toBe('pending');
  expect(await marks()).toEqual([[may(6),'approval']]);expect(await told(6)).toEqual([{action:'approval',leave:SICK,replacedBy:null}]);expect(await stored()).toEqual(before);
 },240_000);

 it('Sick Leave decided on two occasions: each decision marks a date once, and the list counts the date once',async()=>{
  await owner.db.update(s.leaveType).set({perDateApproval:true}).where(eq(s.leaveType.id,sick));
  await approved(f.b.annualLeaveTypeId,6,7);await workedBut(6,7);expect(await close()).toMatchObject({employees:1,days:31});
  const illness=await ask(sick,6,7),day=(date:string)=>decideLeaveDate(manager,{leaveRequestId:illness,leaveDate:date,decision:'approved'});
  await day(may(6));expect(await marks()).toEqual([[may(6),'approval']]);
  // The Annual Leave goes with the last decision, for both dates.
  await day(may(7));expect(await marks()).toEqual([[may(6),'approval'],[may(6),'replacement'],[may(7),'replacement']]);
  expect(await told(6),'the history shows both').toEqual([{action:'approval',leave:SICK,replacedBy:null},{action:'replacement',leave:ANNUAL,replacedBy:SICK}]);
  expect((await attendanceCloseStates(f.ctx,{employmentIds:[id],...MAY})).get(id)).toMatchObject({status:'closed',closed:31,leaveChanged:2});
 },240_000);

 it('between the check and the close: nobody is closed with the old answer, and a new check closes them without a mark',async()=>{
  await approved(f.b.annualLeaveTypeId,6,7);await workedBut(6,7);
  const scope={companyIds:[f.b.companyId],employmentIds:[id],...MAY},{checkId}=await checkClose(f.ctx,scope);
  await approved(sick,6,7);
  expect(await closeCheck(f.ctx,checkId)).toMatchObject({employees:0,days:0,changed:[{employmentId:id,reason:'attendance',dates:[may(6),may(7)]}]});
  expect(await marks(),'an open date needs no mark').toEqual([]);
  expect(await closeNow(f.ctx,scope)).toMatchObject({employees:1,days:31,changed:[]});expect(await marks()).toEqual([]);
 },240_000);
});
