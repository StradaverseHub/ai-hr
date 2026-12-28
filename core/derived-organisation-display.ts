import {organisationManagedTx} from './organisation-write-policy';
/** Read-only, purpose-authorized organisation metadata for forms and import review. */
import {and,desc,eq,sql} from 'drizzle-orm';
import {assignment,businessUnit,employment} from '../db/schema';
import {visibleLabelIdsCondition} from './system-labels';
import type {SessionContext,Tx} from '../db/client';
import {withPersonnelRead} from './personnel-read-bounds';
import {isCalendarDate} from '../lib/calendar-date';
import {todayInKualaLumpur} from '../lib/hr-date';
import {WorkforceAccessError,workforceEmploymentPredicate} from './workforce-access';
import {deriveCompanyOrganisationTx,employmentOrganisationTagsTx,type CompanyOrganisationTags} from './company-organisation';
export type DerivedOrganisationDisplay=CompanyOrganisationTags&{managed:boolean;businessUnitName:string|null;parentCompanyName:string|null;businessGroupName:string|null;asOf:string};
export async function organisationDisplayTx(tx:Tx,ctx:SessionContext,tags:CompanyOrganisationTags,asOf:string):Promise<DerivedOrganisationDisplay>{
 const [bu]=tags.businessUnitId?await tx.select({name:sql<string>`coalesce(nullif(trim(${businessUnit.label}),''),nullif(trim(${businessUnit.code}),''),${businessUnit.name})`}).from(businessUnit).where(and(eq(businessUnit.id,tags.businessUnitId),eq(businessUnit.tenantId,ctx.tenantId),visibleLabelIdsCondition(businessUnit,'business_unit',[tags.companyId]))):[];
 const [row]=await tx.execute<{parentCompanyName:string|null;businessGroupName:string|null}>(sql`select
 (select c.legal_name from company c where c.id=${tags.parentCompanyId}::uuid and c.tenant_id=${ctx.tenantId}::uuid and app.access_workforce_company(c.id,'workforce.view')) as "parentCompanyName",
 (select c.legal_name from company c where c.id=${tags.businessGroupId}::uuid and c.tenant_id=${ctx.tenantId}::uuid and app.access_workforce_company(c.id,'workforce.view')) as "businessGroupName"`);
 return {...tags,...row,managed:await organisationManagedTx(tx),businessUnitName:bu?.name??null,asOf};
}
/** The Business Unit an employment takes back when it is recorded in this company again, on a day no mapping covers: the one
 * it was last recorded with there, or none. The assignment trigger (migration 2126, company_org_assignment_guard) decides
 * what is stored by the same lookup; test/hire-other-company-group.test.ts holds the two together. */
async function retainedBusinessUnitTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;companyId:string;asOf:string}){
 const [row]=await tx.select({id:assignment.businessUnitId}).from(assignment).innerJoin(employment,and(eq(employment.id,assignment.employmentId),eq(employment.tenantId,assignment.tenantId)))
  .where(and(eq(assignment.tenantId,ctx.tenantId),eq(assignment.employmentId,p.employmentId),sql`coalesce(${assignment.companyId},${employment.companyId})=${p.companyId}::uuid`,
   sql`${assignment.validFrom}<=${p.asOf}::date and (${assignment.validTo} is null or (${assignment.validTo}>${assignment.validFrom} and ${assignment.validTo}>=${p.asOf}::date))`))
  .orderBy(desc(assignment.validFrom),sql`(${assignment.supersededAt} is null) desc`,sql`${assignment.supersededAt} desc nulls last`,desc(assignment.id)).limit(1);
 return row?.id??null;
}
/** With an employment: what Group structure says about it on that day. When the form names another company for it (Correct
 * hire details), the answer is that company's, as the correction would be saved; the caller must maintain that company too. */
export function derivedOrganisationForForm(ctx:SessionContext,p:{companyId?:string;employmentId?:string;asOf?:string}){
 const {companyId,employmentId,asOf:requestedOn}=p;
 const targetId=employmentId||companyId;
 return withPersonnelRead(ctx,async tx=>{
  let asOf=requestedOn??todayInKualaLumpur();
  if(!isCalendarDate(asOf))throw new Error('Select a valid organisation reference date.');
  if(!targetId)throw new Error('Select an available company.');

  // The form requires the same native maintenance capability as before. The display
  // reads that permission and the dated facts from one database-enforced snapshot.
  const assertMaintained=async(target:{employmentId:string}|{companyId:string})=>{
   const allowed='employmentId' in target
    ? workforceEmploymentPredicate(sql`${target.employmentId}::uuid`,'maintain')
    : sql`app.access_workforce_company(${target.companyId}::uuid,'workforce.maintain')`;
   const [scope]=await tx.execute<{allowed:boolean}>(sql`select ${allowed} as allowed`);
   if(!scope?.allowed)throw new WorkforceAccessError();
  };
  await assertMaintained(employmentId?{employmentId}:{companyId:targetId});

  if(employmentId){
   if(!requestedOn){
    const [row]=await tx.execute<{hiredOn:string}>(sql`select hired_on::text as "hiredOn" from employment where id=${employmentId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
    if(!row)throw new Error('Employment is unavailable.');
    asOf=row.hiredOn;
   }
   const tags=await employmentOrganisationTagsTx(tx,ctx,{employmentId,asOf});
   if(!companyId||companyId===tags.companyId)return organisationDisplayTx(tx,ctx,tags,asOf);
   await assertMaintained({companyId});
   const chosen=await deriveCompanyOrganisationTx(tx,ctx,{companyId,asOf});
   const businessUnitId=chosen.status==='legacy'&&await organisationManagedTx(tx)?await retainedBusinessUnitTx(tx,ctx,{employmentId,companyId,asOf}):chosen.businessUnitId;
   return organisationDisplayTx(tx,ctx,{...chosen,businessUnitId},asOf);
  }
  const tags=await deriveCompanyOrganisationTx(tx,ctx,{companyId:targetId,asOf});
  return organisationDisplayTx(tx,ctx,tags,asOf);
 });
}
export async function organisationImportWarningsTx(tx:Tx,ctx:SessionContext,p:{companyId:string;asOf:string;businessUnit?:string;parentCompany?:string}){
 const tags=await deriveCompanyOrganisationTx(tx,ctx,p),managed=await organisationManagedTx(tx),warnings:string[]=[];if(tags.status==='legacy'){if(managed)warnings.push('No reviewed mapping applies on '+p.asOf+'; manual organisation values are ignored and no historical Business Unit is invented.');if(p.parentCompany?.trim())warnings.push('parent_company: imported value ignored; parent company changes require the Group structure owner (legacy configuration, '+p.asOf+').');return {tags,managed,warnings};}
 const display=await organisationDisplayTx(tx,ctx,tags,p.asOf),version=tags.mappingVersionId??'pending';
 warnings.push(`Group structure reference: version ${version}; effective date ${p.asOf}; Business Unit ${display.businessUnitName??'unassigned'}; parent ${display.parentCompanyName??(tags.parentCompanyId?'restricted company':'top-level company')}; group ${display.businessGroupName??'unavailable'}.`);
 if(p.businessUnit?.trim())warnings.push(`business_unit: imported value ignored; set from Group structure to ${display.businessUnitName??(tags.businessUnitId?'Assigned Business Unit':'Company not in Group structure')} (version ${version}, ${p.asOf}).`);
 if(p.parentCompany?.trim())warnings.push(`parent_company: imported value ignored; set from Group structure to ${display.parentCompanyName??tags.parentCompanyId??(tags.status==='ready'?'Top-level company — no parent':'Company not in Group structure')} (version ${version}, ${p.asOf}).`);
 if(tags.status==='pending')warnings.push(`Company not in Group structure; organisation tagging is pending and Rewards/payroll grouping is blocked (version ${version}, ${p.asOf}).`);
 return {tags,managed,warnings};
}
