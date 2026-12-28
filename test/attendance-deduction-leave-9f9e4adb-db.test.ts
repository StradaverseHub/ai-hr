/** Board 9f9e4adb — a decision after payroll was processed. Leave approved for a date that a payslip charged as late, early or
 * absent, leave cancelled for a date it had covered, and an attendance correction, all ask for that employee to be processed again.
 * A closed month never changes: its leave goes to Payroll's list of leave to follow up. The people who decide leave have no payroll
 * rights, and learn nothing about pay. May 2026; everything is invented. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {adminCancelLeave,decideLeave,requestLeave} from '../core/leave';
import {setLeaveApprovalPolicy} from '../core/leave-approval-policy';
import {hireEmployee,setReportingLine} from '../core/org';
import {listPayrollLeaveExceptions} from '../core/payroll-leave';
import {decideAttendanceCorrection,requestAttendanceCorrection} from '../packs/attendance/service';
import {closeBatch} from '../packs/payroll/service';
import {closeAll,createAppUser,harnessSnapshot,migrateTestDb,owner} from './harness';
import {again,clocked,daysItem,deductionBase,group,lines,may,minutesItem,present,processed,savedSetting,worker,type Deductions} from './helpers/attendance-deduction-fixture';

let f:Deductions,late:string,days:string,ruleId:string,id:string,run:string,employee:SessionContext,manager:SessionContext;
const types:Record<'paid'|'unpaid',string>={paid:'',unpaid:''};
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 f=await deductionBase();late=await minutesItem(f);days=await daysItem(f);ruleId=await group(f,'Fictional group');
 const hired=await worker(f,{ruleId,name:'Fictional subject'});id=hired.employmentId;
 const boss=await hireEmployee(f.ctx,{person:{fullName:'Fictional manager',primaryEmail:randomUUID()+'@fixture.invalid'},companyId:f.b.companyId,departmentId:f.b.deptA,employmentType:'full_time',hiredOn:'2025-01-01'});
 const of=async(personId:string,role:'employee'|'manager'):Promise<SessionContext>=>({tenantId:f.b.tenantId,userId:await createAppUser(f.b.tenantId,personId,role),personId,roles:[role],entitlements:harnessSnapshot(f.b.tenantId)});
 employee=await of(hired.personId,'employee');manager=await of(boss.personId,'manager');
 await setReportingLine(f.ctx,{subordinateEmploymentId:id,managerEmploymentId:boss.employmentId,lineType:'administrative',validFrom:'2026-01-01'});await setLeaveApprovalPolicy(f.ctx,{companyId:f.b.companyId,levels:['direct_manager']});
 for(const paid of [true,false]){const [type]=await owner.db.insert(s.leaveType).values({tenantId:f.b.tenantId,code:paid?'PAIDX':'UNPAIDX',name:paid?'Fictional paid':'Fictional unpaid',paid,counting:'working_days',allowNegativeBalance:true,maxNegativeBalance:'30',
  allowedDurations:['full_day','half_day_am','half_day_pm','hourly']} as typeof s.leaveType.$inferInsert).returning({id:s.leaveType.id});types[paid?'paid':'unpaid']=type.id;}
},120_000);
/** Late on the 4th and the 5th, absent on the 6th, there on every other working day; processed with both deductions on. */
async function month(){await savedSetting(f,{ruleId,from:may(1),minutes:late,absent:days});await clocked(f,id,may(4),'13:50','18:00');await clocked(f,id,may(5),'09:15','18:00');await present(f,id,{except:[may(4),may(5),may(6)]});run=await processed(f);}
const apply=async(date:number,type:'full_day'|'half_day_am'='full_day',paid:'paid'|'unpaid'='paid')=>(await requestLeave(employee,{employmentId:id,leaveTypeId:types[paid],startDate:may(date),endDate:may(date),durationType:type,today:'2026-04-10'})).leaveRequestId;
const approve=(leaveRequestId:string)=>decideLeave(manager,{leaveRequestId,decision:'approved'});
const owes=async()=>(await owner.db.select({ids:s.payrollBatch.recalcEmploymentIds}).from(s.payrollBatch).where(eq(s.payrollBatch.id,run)))[0].ids??[];
const facts=async()=>(await lines(id)).map(line=>[line.kind,line.days]);

describe('9f9e4adb · leave decided after payroll was processed',()=>{
 it('paid leave for the day charged as Absent asks for the employee to be processed again, and then the day is not charged',async()=>{
  await month();expect(await facts()).toEqual([['absent',[[may(6),1]]],['late_early',[[may(4),290],[may(5),15]]]]);
  const leave=await apply(6);expect(await owes()).toEqual([]);await approve(leave);expect(await owes()).toEqual([id]);
  await expect(closeBatch(f.ctx,{batchId:run})).rejects.toThrow();
  await again(f,run,[id]);expect(await facts()).toEqual([['late_early',[[may(4),290],[may(5),15]]]]);expect(await owes()).toEqual([]);
 },180_000);

 it('a paid morning off for a day charged as late does too; leave on a day that charged nothing does not',async()=>{
  await month();await approve(await apply(7));expect(await owes()).toEqual([]);
  await approve(await apply(4,'half_day_am'));expect(await owes()).toEqual([id]);
  await again(f,run,[id]);expect((await facts()).find(([kind])=>kind==='late_early')).toEqual(['late_early',[[may(4),20],[may(5),15]]]);
 },180_000);

 it('unpaid leave approved for the day charged as Absent is charged once after processing again: the leave stays and the line goes',async()=>{
  await month();await approve(await apply(6,'full_day','unpaid'));expect(await owes()).toEqual([id]);
  await again(f,run,[id]);expect((await facts()).map(([kind])=>kind)).toEqual(['late_early']);
 },180_000);

 it('leave cancelled for a day it had covered asks for processing again, and the day is charged from then on',async()=>{
  await savedSetting(f,{ruleId,from:may(1),minutes:late,absent:days});await clocked(f,id,may(4),'13:50','18:00');await present(f,id,{except:[may(4),may(6)]});
  const half=await apply(4,'half_day_am'),full=await apply(6);await approve(half);await approve(full);run=await processed(f);
  expect(await facts()).toEqual([['late_early',[[may(4),20]]]]);
  await adminCancelLeave(f.ctx,{leaveRequestId:full,reason:'Fictional cancellation'});expect(await owes()).toEqual([id]);
  await again(f,run,[id]);expect(await facts()).toEqual([['absent',[[may(6),1]]],['late_early',[[may(4),20]]]]);
  await adminCancelLeave(f.ctx,{leaveRequestId:half,reason:'Fictional cancellation'});expect(await owes()).toEqual([id]);
  await again(f,run,[id]);expect((await facts()).at(-1)).toEqual(['late_early',[[may(4),290]]]);
 },180_000);

 it('a closed month is not changed: the leave opens a follow-up for Payroll that the manager cannot see, once',async()=>{
  await month();const leave=await apply(6,'full_day','unpaid');await closeBatch(f.ctx,{batchId:run});const before=await lines(id);
  await approve(leave);
  expect(await lines(id)).toEqual(before);expect(await owes()).toEqual([]);
  expect((await listPayrollLeaveExceptions(f.ctx,run)).map(row=>row.status)).toEqual(['open']);expect(await listPayrollLeaveExceptions(manager,run)).toEqual([]);
 },180_000);

 it('a closed month that charged the date as Absent is followed up for paid leave too',async()=>{
  await month();const [charged,free]=[await apply(6),await apply(7)];await closeBatch(f.ctx,{batchId:run});
  await approve(free);expect(await listPayrollLeaveExceptions(f.ctx,run)).toEqual([]);
  await approve(charged);expect(await listPayrollLeaveExceptions(f.ctx,run)).toHaveLength(1);
 },180_000);

 it('the answer the decision reads has dates and no minutes or amount, and nothing for somebody who may not decide the leave',async()=>{
  await month();const leave=await apply(6);
  const read=(as:SessionContext)=>withTenant(as,tx=>tx.execute(sql`select * from app.leave_attendance_deduction_days(array[${leave}::uuid],array[${run}::uuid])`));
  const [row]=await read(manager);expect(Object.keys(row).sort()).toEqual(['attendance_cut_off_day','batch_id','counted_dates','leave_dates','request_id']);expect(row).toMatchObject({counted_dates:[may(6)],leave_dates:[]});
  const outsider=await hireEmployee(f.ctx,{person:{fullName:'Fictional outsider',primaryEmail:randomUUID()+'@fixture.invalid'},companyId:f.b.companyId,departmentId:f.b.deptB,employmentType:'full_time',hiredOn:'2025-01-01'});
  const other:SessionContext={...manager,userId:await createAppUser(f.b.tenantId,outsider.personId,'manager'),personId:outsider.personId};expect(Array.from(await read(other))).toEqual([]);
 },180_000);
});

describe('9f9e4adb · attendance corrected after payroll was processed',()=>{
 it('a record added on the absent day asks for processing again, and the Absent line goes',async()=>{
  await month();
  const {correctionId}=await requestAttendanceCorrection(f.ctx,{employmentId:id,date:may(6),checkIn:'09:00',checkOut:'18:00',reason:'Fictional missed clocking'});
  await decideAttendanceCorrection(manager,{expectedStageIndex:0,correctionId,decision:'approved'});
  expect(await owes()).toEqual([id]);await again(f,run,[id]);expect((await facts()).map(([kind])=>kind)).toEqual(['late_early']);
 },180_000);
});
