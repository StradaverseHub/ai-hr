/** Board b0cdd1da — templates of OT Claimable Condition as HR saves them, salaries as history keeps them, and what was recorded for a
 * request. Every name is invented; every date is counted from the HR date owner's today. */
import {randomUUID} from 'node:crypto';
import {asc,eq} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import * as s from '../../db/schema';
import type {OvertimeClaimTemplateInput} from '../../lib/overtime-claim';
import {saveOvertimeClaimTemplate,setOvertimeClaimTemplateActive} from '../../packs/attendance/service';
import {setCompensation} from '../../core/comp';
import {overtimeClaimsForDatesTx} from '../../core/attendance';
import {adminCtx,owner,type Base} from '../harness';
import type {Actor} from './overtime-application-fixture';

export type TemplateOver=Partial<OvertimeClaimTemplateInput>&{active?:boolean};
export const claimInput=(over:Partial<OvertimeClaimTemplateInput>={}):OvertimeClaimTemplateInput=>({
 code:`T_${randomUUID().slice(0,8)}`,name:'Fictional template',description:'',allCompanies:true,companyIds:[],criteria:{},shiftIds:[],scheduleGroupIds:[],
 salaryFrom:'',salaryTo:'',salaryCurrency:'MYR',entitlement:'none',legalNoteChecked:false,...over,
});
/** Saved, and switched on unless `active` is false: the two steps HR takes. */
export async function template(ctx:SessionContext,{active=true,...over}:TemplateOver={}){
 const input=claimInput(over),{id}=await saveOvertimeClaimTemplate(ctx,{template:null,input});
 const [row]=await owner.db.select().from(s.overtimeClaimTemplate).where(eq(s.overtimeClaimTemplate.id,id));
 if(active)await setOvertimeClaimTemplateActive(ctx,{id,versionId:row.currentVersionId,active:true});
 return{id,versionId:row.currentVersionId,input};
}
export const templateRow=async(id:string)=>(await owner.db.select().from(s.overtimeClaimTemplate).where(eq(s.overtimeClaimTemplate.id,id)))[0];
/** The monthly salary from a date on, written by the owner of compensation history. */
export const salary=(b:Base,who:Actor,basicSalary:number,effectiveFrom='2020-01-01',more:Partial<Parameters<typeof setCompensation>[1]>={})=>
 setCompensation(adminCtx(b),{employmentId:who.employmentId,basicSalary,effectiveFrom,...more});
/** What `ctx` is answered for these dates: the matcher every door asks. */
export const claimsOf=(ctx:SessionContext,employmentId:string,...dates:string[])=>withTenant(ctx,tx=>overtimeClaimsForDatesTx(tx,{employmentId,dates}));
export const entitlementOf=async(ctx:SessionContext,employmentId:string,date:string)=>(await claimsOf(ctx,employmentId,date)).get(date)?.entitlement;
/** What was recorded, oldest worked date first. */
export const decisions=(employmentId:string)=>owner.db.select().from(s.overtimeClaimDecision).where(eq(s.overtimeClaimDecision.employmentId,employmentId)).orderBy(asc(s.overtimeClaimDecision.workedDate));
/** Makes `who` an HR administrator of these companies and of no other. */
export async function scopedHr(b:Base,who:Actor,companyIds:readonly string[]):Promise<SessionContext>{
 await owner.db.delete(s.roleAssignment).where(eq(s.roleAssignment.appUserId,who.userId));
 await owner.db.insert(s.roleAssignment).values(companyIds.map(companyId=>({tenantId:b.tenantId,appUserId:who.userId,role:'hr_admin' as const,companyId})));
 return{...adminCtx(b),userId:who.userId,personId:who.personId,roles:['hr_admin'],grants:companyIds.map(companyId=>({role:'hr_admin' as const,companyId}))};
}
/** Another company of the tenant, in Malaysia and in ringgit like the first one. */
export async function otherCompany(b:Base,legalName='Fictional Second Sdn Bhd'){
 const [company]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName}).returning({id:s.company.id});
 const [department]=await owner.db.insert(s.department).values({tenantId:b.tenantId,companyId:company.id,name:'Fictional department'}).returning({id:s.department.id});
 return{companyId:company.id,departmentId:department.id};
}
