/**
 * Board bdaae643 — test fixture: publish company Business Units through the Organization page owner
 * (core/company-business-unit.ts) the way a doer and an independent checker do, then run the background re-tag job to
 * the end with the real kernel (runBulkJobTick). It replaces the removed Group structure page's
 * prepare/decide/process fixture. Parents are not part of a Business Unit change: a test that needs a parent sets
 * company.parent_company_id before the first change (the mapping copies it).
 *
 * Fictional data only.
 */
import {sql} from 'drizzle-orm';
import {runBulkJobTick} from '../../core/bulk-job-worker';
import {companyBusinessUnitRetagJobHandler} from '../../core/company-business-unit-retag-job';
import {decideBusinessUnitChange,requestBusinessUnitChange,startBusinessUnitRetag,type BusinessUnitDecision} from '../../core/company-business-unit';
import type {SessionContext} from '../../db/client';
import {owner} from '../harness';

/** Run every queued Business Unit re-tag job to the end (bounded). */
export async function drainBusinessUnitRetag(maxTicks=2000){
 for(let i=0;i<maxTicks;i++){
  if(!await runBulkJobTick(owner.client,{handlers:[companyBusinessUnitRetagJobHandler]})){
   const [open]=await owner.db.execute<{n:number}>(sql`select count(*)::int n from bulk_job where kind='company_business_unit_retag' and state not in('completed','failed','cancelled')`);
   if(!open.n)return;
   await new Promise(resolve=>setTimeout(resolve,20));
  }
 }
 throw new Error('Business Unit re-tag did not finish');
}

/** Request (doer) and confirm (checker) one batch, then re-tag. When a Group Rewards checker confirmed (the re-tag is
 * owed: the doer lost HR authority), the doer (an HR Admin) starts it, as on the Organization page. Returns the batch id and the decision. */
export async function publishBusinessUnits(doer:SessionContext,checker:SessionContext,input:{effectiveOn:string;changes:readonly {companyId:string;businessUnitId:string}[];reason?:string;retag?:boolean}):Promise<{batchId:string;decision:BusinessUnitDecision}>{
 const batchId=await requestBusinessUnitChange(doer,{lines:input.changes.map(c=>({companyId:c.companyId,businessUnitId:c.businessUnitId,effectiveOn:input.effectiveOn})),reason:input.reason??'Fictional Business Unit change for a test',source:input.changes.length>1?'bulk':'single'});
 const decision=await decideBusinessUnitChange(checker,{batchId,approve:true,reason:'Checked the fictional Business Unit change'});
 if(decision.published.length!==input.changes.length)throw new Error(`Business Unit change not published: ${JSON.stringify(decision)}`);
 if(input.retag!==false){
  if(decision.retag==='owed')await startBusinessUnitRetag(doer,batchId);
  await drainBusinessUnitRetag();
 }
 return {batchId,decision};
}

/** Owner fixture: a mapping published earlier by the removed Group structure page (kept as history), e.g. an explicit
 * "no Business Unit" mapping, which the Organization page can no longer write. Returns the run id. */
export async function publishLegacyGroupStructureMapping(input:{tenantId:string;requestedBy:string;checkedBy:string;effectiveOn:string;companyId:string;businessUnitId:string|null;parentCompanyId?:string|null}){
 const parent=input.parentCompanyId??null;
 const mapping=JSON.stringify({[input.companyId]:{companyId:input.companyId,businessUnitId:input.businessUnitId,parentCompanyId:parent}});
 const [run]=await owner.client<{id:string}[]>`insert into company_organisation_run(tenant_id,kind,effective_on,state,company_ids,authority_company_ids,mapping,source_epoch,digest,requested_by,checked_by,checked_at,published_at)
  values(${input.tenantId},'mapping',${input.effectiveOn},'published',${[input.companyId]}::uuid[],${[input.companyId]}::uuid[],${mapping}::jsonb,0,'fictional-legacy-group-structure',${input.requestedBy},${input.checkedBy},now(),now()) returning id`;
 await owner.client`insert into company_organisation_mapping(run_id,tenant_id,company_id,business_unit_id,parent_company_id,business_group_id)
  values(${run.id},${input.tenantId},${input.companyId},${input.businessUnitId},${parent},${parent??input.companyId})`;
 return run.id;
}
