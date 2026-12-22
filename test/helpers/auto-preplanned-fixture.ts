/** Board cd72cebb — shared setup of the Auto Pre-Planned Overtime suites: one fictional customer, the calendar pinned to
 * Monday 01-Feb-2027 09:00 Kuala Lumpur (only `Date` is replaced; timers and the database clock stay real), real workflows,
 * and real ticks of the bulk-job worker. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,asc,eq,isNotNull} from 'drizzle-orm';
import {expect,vi} from 'vitest';
import {withTenant,type SessionContext} from '../../db/client';
import * as schema from '../../db/schema';
import {saveAttendanceWorkflow,setAttendanceWorkflowEnabled} from '../../core/attendance-workflow';
import {resolveEntitlementsTx} from '../../core/entitlements';
import {hireEmployee,setReportingLine} from '../../core/org';
import {assignDefaultShift,createShift} from '../../core/roster';
import {AUTO_PREPLANNED_JOB,saveShiftAutoOvertime,type AutoPreplannedJobInput} from '../../core/attendance-auto-overtime';
import {enqueueBulkJobTx} from '../../core/bulk-job';
import {runBulkJobTick} from '../../core/bulk-job-worker';
import {BULK_JOB_HANDLERS} from '../../core/bulk-job-handlers';
import type {AutoPreplannedRunResult} from '../../lib/auto-preplanned-overtime';
import {adminCtx,createAppUser,owner,seedBase,setModule,type Base} from '../harness';
import {configureAttendanceSubmissionFixtures} from './attendance-submission-fixture';

export const MONDAY='2027-02-01';
/** Today and 14 days ahead: 01-Feb-2027 to 15-Feb-2027. The Monday to Friday days in it, counted by hand. */
export const WINDOW_END='2027-02-15';
export const WORKING_DAYS=['2027-02-01','2027-02-02','2027-02-03','2027-02-04','2027-02-05','2027-02-08','2027-02-09','2027-02-10','2027-02-11','2027-02-12','2027-02-15'];

/** Pins the calendar. Kuala Lumpur wall clock. */
export function clockAt(date:string,time='09:00'){
 vi.useFakeTimers({toFake:['Date'],now:new Date(`${date}T${time}:00+08:00`)});
}
/** `levels: 2` saves a two-level Self Overtime workflow (the manager, then an HR administrator) in place of the one-level one. */
export async function seedAutoPreplannedBase(p:{levels?:1|2}={}){
 const b=await seedBase();
 await setModule(b.tenantId,'attendance','active');
 if(p.levels!==2){await configureAttendanceSubmissionFixtures(b);return b;}
 await saveAttendanceWorkflow(adminCtx(b),{companyId:b.companyId,code:'TWO_LEVELS',name:'Fictional two levels',description:'Fictional',applicationType:'self_overtime',
  priority:1,criteria:{},active:true,stages:[
   {name:'Manager',level:{kind:'direct_manager',employmentId:null,alternates:[]}},
   {name:'HR',level:{kind:'hr_admin',employmentId:null,alternates:[]}}]});
 await setAttendanceWorkflowEnabled(adminCtx(b),b.companyId,'self_overtime',true);
 return b;
}
export type Approver={ctx:SessionContext;expectedParticipantSlot?:string};
/** Puts a one-level participant workflow (routing version 3, one named HR approver from another department) in front of the
 *  seeded one, for department A, as the approval screens save it today. Only its final decisions carry the receipt the Overtime Setting's plan methods ask for.
 *  `plain` names someone without an HR role instead, for another department. */
export async function participantApprover(b:Base,plain?:{code:string;departmentId:string}):Promise<Approver>{
 const reviewer=await hireOn(b,null,{name:plain?`Fictional Approver ${plain.code}`:'Fictional Approver',departmentId:b.deptB});
 const ctx=plain?await employeeCtx(b,reviewer.personId,'manager'):{...groupAdmin(b),userId:await createAppUser(b.tenantId,reviewer.personId,'hr_admin'),personId:reviewer.personId};
 await saveAttendanceWorkflow(adminCtx(b),{companyId:b.companyId,routingVersion:3,code:plain?.code??'PARTICIPANT',name:'Fictional participant review',applicationType:'self_overtime',
  priority:1,criteria:{departmentIds:[plain?.departmentId??b.deptA]},active:true,stages:[{name:'Review',mode:'sequential',source:{kind:'specific_employee',employmentIds:[reviewer.employmentId]},hrAlternative:false}]});
 return {ctx,expectedParticipantSlot:'0:0'};
}
/** A group-wide HR administrator, as getSession carries one. */
export const groupAdmin=(b:Base):SessionContext=>({...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]});

let codes=0;
export async function shiftOf(b:Base,over:{code?:string;startTime?:string;endTime?:string;weeklyPattern?:number[]}={}){
 const code=over.code??`AP${++codes}`;
 const row=await createShift(adminCtx(b),{code,name:`Fictional ${code}`,startTime:over.startTime??'08:00',endTime:over.endTime??'16:00',breakMinutes:0,
  weeklyPattern:over.weeklyPattern??[1,2,3,4,5]});
 return row.id;
}
export async function hireOn(b:Base,shiftId:string|null,over:{name?:string;companyId?:string;departmentId?:string}={}){
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:over.name??'Fictional Shift Worker',primaryEmail:`ap-${randomUUID().slice(0,8)}@fixture.test`},
  companyId:over.companyId??b.companyId,departmentId:over.departmentId??b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
 if(shiftId)await assignDefaultShift(adminCtx(b),{employmentId:hired.employmentId,shiftId});
 return hired;
}
export const reportsTo=(b:Base,subordinateEmploymentId:string,managerEmploymentId:string)=>
 setReportingLine(adminCtx(b),{subordinateEmploymentId,managerEmploymentId,lineType:'administrative',validFrom:'2024-01-01'});
/** The person's own sign-in: the one they have, else a new one. */
export async function employeeCtx(b:Base,personId:string,role:'employee'|'manager'='employee'):Promise<SessionContext>{
 const [known]=await owner.db.select({id:schema.appUser.id}).from(schema.appUser).where(and(eq(schema.appUser.tenantId,b.tenantId),eq(schema.appUser.personId,personId))).limit(1);
 const userId=known?.id??await createAppUser(b.tenantId,personId,role);
 const entitlements=await owner.db.transaction(tx=>resolveEntitlementsTx(tx,b.tenantId));
 return {tenantId:b.tenantId,userId,personId,roles:[role],entitlements};
}
export const switchOn=(ctx:SessionContext,shiftId:string,startTime='16:00',endTime='19:00',effectiveFrom=MONDAY)=>
 saveShiftAutoOvertime(ctx,{shiftId,enabled:true,startTime,endTime,effectiveFrom});
export const switchOff=(ctx:SessionContext,shiftId:string,effectiveFrom=MONDAY)=>
 saveShiftAutoOvertime(ctx,{shiftId,enabled:false,startTime:null,endTime:null,effectiveFrom});

export const tick=()=>runBulkJobTick(owner.client,{handlers:BULK_JOB_HANDLERS});
type JobRow={id:string;state:string;result:AutoPreplannedRunResult;error:string|null;counters:Record<string,number>};
/** Ticks the real worker until no planning job of this customer is open, and returns the last one finished. */
export async function drain(b:Base):Promise<JobRow>{
 for(let i=0;i<2000;i++){
  const open=await owner.client<{n:string}[]>`select count(*) as n from bulk_job where tenant_id=${b.tenantId}::uuid and kind=${AUTO_PREPLANNED_JOB} and state not in ('completed','failed','cancelled')`;
  if(open[0].n==='0'){
   const [last]=await owner.client<JobRow[]>`select id,state,result,error,counters from bulk_job where tenant_id=${b.tenantId}::uuid and kind=${AUTO_PREPLANNED_JOB} order by created_at desc, id limit 1`;
   expect(last?.state,last?.error??'a planning job ran').toBe('completed');
   return last;
  }
  if(!(await tick()))await new Promise(resolve=>setTimeout(resolve,20));
 }
 throw new Error('the planning job did not finish');
}
/** One nightly run under `ctx`, to its end. */
export async function runNightly(b:Base,ctx:SessionContext){
 await withTenant(ctx,tx=>enqueueBulkJobTx(tx,ctx,{kind:AUTO_PREPLANNED_JOB,input:{trigger:'nightly'} satisfies AutoPreplannedJobInput}));
 return drain(b);
}
export type PlanRow=typeof schema.attendanceCorrection.$inferSelect;
export const applicationsOf=(employmentId:string)=>owner.db.select().from(schema.attendanceCorrection)
 .where(eq(schema.attendanceCorrection.employmentId,employmentId)).orderBy(asc(schema.attendanceCorrection.attendanceDate),asc(schema.attendanceCorrection.createdAt));
export const autoPlansOf=(employmentId:string)=>owner.db.select().from(schema.attendanceCorrection)
 .where(and(eq(schema.attendanceCorrection.employmentId,employmentId),isNotNull(schema.attendanceCorrection.autoPreplannedShiftId)))
 .orderBy(asc(schema.attendanceCorrection.attendanceDate),asc(schema.attendanceCorrection.createdAt));
export const datesOf=(rows:readonly PlanRow[],status?:PlanRow['status'])=>rows.filter(row=>!status||row.status===status).map(row=>row.attendanceDate);
export const planOn=(rows:readonly PlanRow[],date:string,status?:PlanRow['status'])=>{
 const found=rows.filter(row=>row.attendanceDate===date&&(!status||row.status===status));
 expect(found,`one ${status??''} auto plan on ${date}`).toHaveLength(1);
 return found[0];
};
export const hhmm=(time:string|null)=>time?.slice(0,5)??null;
