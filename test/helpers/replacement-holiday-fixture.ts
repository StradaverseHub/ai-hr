/** Board 274894d1 — fictional employees, shifts and public holidays for the replacement public holiday tests. Their dates are written for
 * 2026 and 2027 and stay valid afterwards: ./replacement-holiday-dates. November 2026 has its Sundays on 01, 08, 15, 22 and 29. */
import {randomUUID} from 'node:crypto';
import type {TransactionSql} from 'postgres';
import {eq,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import * as schema from '../../db/schema';
import {hireEmployee} from '../../core/org';
import {assignDefaultShift,createShift} from '../../core/roster';
import {addAlwaysOnReplacementPolicyTx} from '../../core/holiday-replacements';
import {setAttendancePolicy} from '../../packs/attendance/service';
import {adminCtx,createAppUser,owner,type Base} from '../harness';
import {RULE_START} from './replacement-holiday-dates';

/** The company calendar decides public holidays here; the state only has to be known. */
export async function replacementBase(b:Base){
 await owner.db.update(schema.company).set({defaultWorkState:'Selangor'}).where(eq(schema.company.id,b.companyId));
 await workingPolicy(b,b.companyId);
}
export const workingPolicy=(b:Base,companyId:string)=>setAttendancePolicy(adminCtx(b),{companyId,workStart:'09:00',workEnd:'18:00',breakMinutes:60,lateAfter:'09:00',halfDayBefore:'13:00',workingDays:[1,2,3,4,5,6,7]});
/** A shift worked on these ISO weekdays; every other weekday is a rest day. Default: Monday to Saturday. */
export async function weekShift(b:Base,weeklyPattern:number[]=[1,2,3,4,5,6]){
 return (await createShift(adminCtx(b),{name:`Fictional ${randomUUID().slice(0,8)}`,code:randomUUID().slice(0,8),startTime:'09:00',endTime:'18:00',breakMinutes:60,weeklyPattern})).id;
}
export async function rosteredEmployee(b:Base,p:{shiftId:string;name?:string;code?:string;companyId?:string;departmentId?:string;hiredOn?:string}){
 const ctx=adminCtx(b),hired=await hireEmployee(ctx,{person:{fullName:p.name??'Fictional Employee',primaryEmail:`${randomUUID()}@fixture.test`},companyId:p.companyId??b.companyId,departmentId:p.departmentId??b.deptA,employmentType:'full_time',hiredOn:p.hiredOn??'2025-01-01',...(p.code?{employeeCode:p.code}:{})});
 await assignDefaultShift(ctx,{employmentId:hired.employmentId,shiftId:p.shiftId});
 return hired;
}
export async function publicHoliday(b:Base,holidayDate:string,name='Fictional Holiday',companyId=b.companyId){
 return (await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,country:'MY',companyId,holidayDate,name}).returning())[0];
}
export async function secondCompany(b:Base,legalName='Fictional Beta Sdn Bhd'){
 const [row]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName,country:'MY',defaultWorkState:'Selangor'}).returning();
 const [department]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:row.id,name:'Fictional Operations'}).returning();
 await workingPolicy(b,row.id);
 return {companyId:row.id,departmentId:department.id};
}
type Version=Omit<typeof schema.replacementHolidayPolicy.$inferInsert,'id'|'tenantId'|'createdAt'>;
export const ruleInput=(over:Partial<Version>={}):Version=>({companyId:null,effectiveFrom:RULE_START,regime:'company_confirmed',confirmed:true,restMode:'scheduled_rest',halfEligible:true,searchDays:366,reason:'Fictional rule for every company.',createdBy:'fixture',...over});
/** A version of the rule, as HR saved one until revision 2; from then on nobody does. Without changes: switched on for every company since RULE_START. */
export const saveRule=async(b:Base,over:Partial<Version>={})=>(await owner.db.insert(schema.replacementHolidayPolicy).values({...ruleInput(over),tenantId:b.tenantId}).returning({id:schema.replacementHolidayPolicy.id}))[0];
/** A version as it was stored at its time: on any date, and without queueing anybody. */
export async function storedVersion(b:Base,over:Partial<Version>){
 return owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);return (await tx.insert(schema.replacementHolidayPolicy).values({...ruleInput(over),tenantId:b.tenantId}).returning({id:schema.replacementHolidayPolicy.id}))[0];});
}
/** What every organisation has: the version that is always on, from 1 November 2026. */
export const alwaysOn=(tenantId:string)=>owner.db.transaction(tx=>addAlwaysOnReplacementPolicyTx(tx as unknown as Tx,tenantId));
/** An HR administrator of one company, with a login and a grant of its own. */
export async function companyAdmin(b:Base,companyId:string):Promise<SessionContext>{
 const [person]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Company HR',primaryEmail:`${randomUUID()}@fixture.test`}).returning();
 const userId=await createAppUser(b.tenantId,person.id,'hr_admin');await owner.db.update(schema.roleAssignment).set({companyId}).where(eq(schema.roleAssignment.appUserId,userId));
 return {...adminCtx(b),userId,personId:person.id,grants:[{role:'hr_admin',companyId}]};
}
export async function employeeSession(b:Base,hired:{personId:string}):Promise<SessionContext>{
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 return {...adminCtx(b),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:b.companyId}]};
}
/** The 5,000 employments of buildScaleFixture get a department and a dated assignment, as every hired employee has. Runs inside the
 *  fixture's own transaction, without triggers. */
export async function scaleAssignments(tx:TransactionSql,tenantId:string){
 await tx`insert into department (tenant_id, company_id, name) select c.tenant_id, c.id, 'Fictional Operations' from company c where c.tenant_id = ${tenantId}::uuid and not exists (select 1 from department d where d.company_id = c.id)`;
 await tx`insert into assignment (tenant_id, employment_id, company_id, department_id, employment_type, valid_from)
  select e.tenant_id, e.id, e.company_id, (select d.id from department d where d.company_id = e.company_id order by d.id limit 1), 'full_time', e.hired_on from employment e
  where e.tenant_id = ${tenantId}::uuid and not exists (select 1 from assignment a where a.employment_id = e.id)`;
}
/** The stored cases of an employee, in calendar order, with what a reader of the list needs. */
export async function storedCases(employmentId:string){
 return (await owner.db.select().from(schema.replacementHoliday).where(eq(schema.replacementHoliday.employmentId,employmentId))).sort((a,b)=>a.sourceDate.localeCompare(b.sourceDate));
}
export const revisionCount=async(employmentId:string)=>(await owner.db.select().from(schema.replacementHolidayRevision).where(eq(schema.replacementHolidayRevision.employmentId,employmentId))).length;
export const holidayEventCount=async(tenantId:string)=>Number((await owner.client`select count(*)::int as n from domain_event where tenant_id=${tenantId}::uuid and event_type like 'holiday.replacement%'`)[0].n);
