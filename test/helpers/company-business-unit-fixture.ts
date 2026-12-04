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
import {decideBusinessUnitChange,requestBusinessUnitChange,type BusinessUnitDecision} from '../../core/company-business-unit';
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

/** Request (doer) and confirm (checker) one batch, then re-tag. Returns the batch id and the decision. */
export async function publishBusinessUnits(doer:SessionContext,checker:SessionContext,input:{effectiveOn:string;changes:readonly {companyId:string;businessUnitId:string}[];reason?:string;retag?:boolean}):Promise<{batchId:string;decision:BusinessUnitDecision}>{
 const batchId=await requestBusinessUnitChange(doer,{lines:input.changes.map(c=>({companyId:c.companyId,businessUnitId:c.businessUnitId,effectiveOn:input.effectiveOn})),reason:input.reason??'Fictional Business Unit change for a test',source:input.changes.length>1?'bulk':'single'});
 const decision=await decideBusinessUnitChange(checker,{batchId,approve:true,reason:'Checked the fictional Business Unit change'});
 if(input.retag!==false)await drainBusinessUnitRetag();
 return {batchId,decision};
}
