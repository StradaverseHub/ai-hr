/** Board 9f7e15ef, stage 2 — the people, shifts and dates the overtime application suites share. Every name is invented and
 * every date is counted from the HR date owner's today, far enough ahead that a suite running over midnight still means
 * future dates. The day shift covers all seven weekdays, so no expectation depends on the weekday a run falls on. */
import {randomUUID} from 'node:crypto';
import {and,asc,eq} from 'drizzle-orm';
import type {SessionContext} from '../../db/client';
import * as s from '../../db/schema';
import {hireEmployee,setReportingLine} from '../../core/org';
import {assignDefaultShift,createShift} from '../../core/roster';
import {overtimeApplicationPreview,submitOvertimeApplication,type OvertimeApplicationInput} from '../../packs/attendance/service';
import {todayInKualaLumpur} from '../../lib/hr-date';
import type {AttendanceV4Level,AttendanceV4WorkflowInput} from '../../lib/attendance-workflow-v4';
import {adminCtx,createAppUser,owner,type Base} from '../harness';

export const REASON='Fictional overtime application';
/** The day `offset` days from the HR day the suite started on. */
const started=todayInKualaLumpur();
export const day=(offset:number)=>new Date(Date.parse(`${started}T00:00:00Z`)+offset*86_400_000).toISOString().slice(0,10);
/** ISO weekday, 1 = Monday. */
export const weekday=(date:string)=>new Date(`${date}T00:00:00Z`).getUTCDay()||7;

export type Role='employee'|'manager'|'hr_admin';
export type Actor=Awaited<ReturnType<typeof actor>>;
export async function actor(b:Base,name:string,options:{role?:Role;companyId?:string;departmentId?:string;roleCompanyId?:string|null}={}){
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:`${randomUUID()}@example.invalid`},companyId:options.companyId??b.companyId,
  departmentId:options.departmentId??b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const role=options.role??'employee',roleCompanyId=options.roleCompanyId??null;
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 if(roleCompanyId)await owner.db.update(s.roleAssignment).set({companyId:roleCompanyId}).where(eq(s.roleAssignment.appUserId,userId));
 const ctx:SessionContext={...adminCtx(b),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:roleCompanyId}]};
 return{...hired,ctx,userId,name};
}
export const reports=(b:Base,subordinate:Actor,manager:Actor)=>setReportingLine(adminCtx(b),{subordinateEmploymentId:subordinate.employmentId,
 managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:'2020-01-01'});

const ALL=[1,2,3,4,5,6,7];
export async function shifts(b:Base){
 const make=(code:string,startTime:string,endTime:string,more:{weeklyPattern?:number[];offPattern?:number[];ruleId?:string}={})=>
  createShift(adminCtx(b),{code:`${code}_${randomUUID().slice(0,6)}`,name:`Fictional ${code}`,startTime,endTime,breakMinutes:0,weeklyPattern:ALL,...more});
 return{make,day:await make('DAY','08:30','17:30')};
}
/** An employee on the 08:30 to 17:30 shift, every day a working day, with a login. */
export async function worker(b:Base,name:string,shiftId:string,options:Parameters<typeof actor>[2]={}){
 const who=await actor(b,name,options);
 await assignDefaultShift(adminCtx(b),{employmentId:who.employmentId,shiftId});
 return who;
}

export const superior=(depth:number):AttendanceV4Level['sources'][number]=>({kind:'direct_manager',depth});
export const named=(...people:Actor[]):AttendanceV4Level['sources'][number]=>({kind:'specific_employee',employmentIds:people.map(p=>p.employmentId)});
export const level=(sources:AttendanceV4Level['sources'],patch:Partial<AttendanceV4Level>={}):AttendanceV4Level=>({name:'Level 1',mode:'any_one',sources,hrAlternative:false,...patch});
export const overtimeWorkflow=(b:Base,employees:Actor[],stages:AttendanceV4Level[]):AttendanceV4WorkflowInput=>({companyId:b.companyId,applicationType:'self_overtime',routingVersion:4,
 code:'OTA_'+randomUUID().slice(0,8),name:'Fictional overtime workflow',priority:100,active:true,criteria:{employeeIds:employees.map(e=>e.employmentId)},
 stages:stages.map((stage,index)=>({...stage,name:`Level ${index+1}`})),cc:[]});

export type Times={start:string;end:string};
/** What the form sends: the table is read first, and each chosen date goes back with what was seen of it. */
export async function ticked(ctx:SessionContext,employmentId:string,from:string,to:string,dates:readonly string[],times:Times|((date:string)=>Times)={start:'17:30',end:'19:30'},onBehalf=false){
 const rows=await overtimeApplicationPreview(ctx,{employmentId,onBehalf,from,to});
 if(!rows)throw new Error('No table for this range');
 return dates.map(date=>{
  const row=rows.find(r=>r.date===date);if(!row)throw new Error(`No row for ${date}`);
  return{date,...(typeof times==='function'?times(date):times),seen:row.seen};
 });
}
export async function apply(who:Actor,from:string,to:string,dates:readonly string[],more:Partial<OvertimeApplicationInput>={},times?:Times|((date:string)=>Times)){
 return submitOvertimeApplication(who.ctx,{employmentId:who.employmentId,onBehalf:false,from,to,dates:await ticked(who.ctx,who.employmentId,from,to,dates,times),reason:REASON,...more});
}
/** The same, for a submission that has to be saved. */
export async function applied(...args:Parameters<typeof apply>){
 const result=await apply(...args);
 if(result.state!=='submitted')throw new Error(`Refused: ${JSON.stringify(result.changed)}`);
 return result;
}

export const corrections=(employmentId:string)=>owner.db.select().from(s.attendanceCorrection).where(eq(s.attendanceCorrection.employmentId,employmentId)).orderBy(asc(s.attendanceCorrection.attendanceDate),asc(s.attendanceCorrection.createdAt));
export const applications=(employmentId:string)=>owner.db.select().from(s.overtimeApplication).where(eq(s.overtimeApplication.employmentId,employmentId));
export const requestEvents=(employmentId:string)=>owner.db.select().from(s.domainEvent).where(and(eq(s.domainEvent.subjectEmploymentId,employmentId),eq(s.domainEvent.eventType,'attendance-correction.requested'))).orderBy(asc(s.domainEvent.sequence));
export const workflowRequestOf=async(correctionId:string)=>(await owner.db.select().from(s.attendanceWorkflowRequest).where(eq(s.attendanceWorkflowRequest.correctionId,correctionId)))[0];
