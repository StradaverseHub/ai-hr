/**
 * Board bdaae643 — the background re-tag of a confirmed Business Unit change ('company_business_unit_retag', migration
 * 8230, default lane). Admission is core/company-business-unit.ts: queued in the confirming transaction (under the HR
 * checker, or under the doer when a Group Rewards user confirmed), or started by an HR Admin when the lines are owed.
 *
 * Derived reads (app.company_business_unit_facts, app.employment_organisation_tags) are right from the effective date as
 * soon as the change is confirmed. This job only aligns the stored assignment Business Unit and records each
 * employment's organisation tags, through the native owners: core/org.ts projectEmploymentOrganisationAssignmentTx
 * (trigger 'restructure': supersedes and splits the assignment at the effective date and at the next dated change, so
 * earlier history keeps the old Business Unit) and record_employment_organisation_tags.
 *
 * ONE STEP PER EMPLOYMENT, 'per-step' (one employee that refuses never stops the others), short chunk transactions
 * (the kernel's 250 ms budget, at most 25 employments each). The plan is one set-based read
 * (app.company_business_unit_retag_plan). Idempotent: an employment whose stored Business Unit already matches is
 * skipped and its tags are recorded once (record_employment_organisation_tags is keyed), so running it again never
 * double-tags anyone.
 */
import {sql} from 'drizzle-orm';
import {withTenant} from '../db/client';
import type {BulkJobHandler,BulkJobStepOutcome} from './bulk-job-worker';
import {employmentOrganisationTagsTx,recordEmploymentOrganisationTagsTx} from './company-organisation';
import {COMPANY_BUSINESS_UNIT_RETAG_JOB} from './company-business-unit';

type Step={employmentId:string;companyId:string;effectiveOn:string;runId:string};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const day=(value:unknown)=>value instanceof Date?value.toISOString().slice(0,10):String(value).slice(0,10);

function batchOf(job:{input:unknown}){
 const batchId=(job.input as {batchId?:unknown}|null)?.batchId;
 if(typeof batchId!=='string'||!UUID.test(batchId))throw new Error('This Business Unit re-tag is not valid.');
 return batchId;
}

export const companyBusinessUnitRetagJobHandler:BulkJobHandler<Step>={
 kind:COMPANY_BUSINESS_UNIT_RETAG_JOB,
 mode:'per-step',
 maxStepsPerChunk:25,
 transientStepLimit:20,
 phaseOf:()=>'employees',
 stepRef:step=>step.payload.employmentId,
 async prepare(ctx,job){
  const batchId=batchOf(job);
  // Once per job, set-based: the creator still holds HR administration with workforce.maintain over every company. When
  // not (a doer whose authority went after a Group Rewards confirmation), the lines are released to 'owed' for an HR
  // Admin's Start tagging and the job ends with nothing to do.
  const [check]=await withTenant(ctx,tx=>tx.execute<{authorised:boolean}>(sql`select app.company_business_unit_retag_authorised(${batchId}::uuid,${job.id}::uuid) as authorised`));
  if(!check?.authorised)return {steps:[],plan:{batchId,owed:true},counters:{total:0}};
  const rows=await withTenant(ctx,tx=>tx.execute<{run_id:string;company_id:string;employment_id:string;effective_on:string}>(sql`select * from app.company_business_unit_retag_plan(${batchId}::uuid)`));
  const steps=[...rows].map((row,i)=>({kind:'retag',rowNum:i+1,payload:{employmentId:row.employment_id,companyId:row.company_id,effectiveOn:day(row.effective_on),runId:row.run_id} satisfies Step}));
  return {steps,plan:{batchId},counters:{total:steps.length},companyIds:[...new Set(steps.map(s=>s.payload.companyId))]};
 },
 async applyStepTx(tx,ctx,_job,step):Promise<BulkJobStepOutcome>{
  const {employmentId,companyId,effectiveOn}=step.payload;
  const {projectEmploymentOrganisationAssignmentTx}=await import('./org');
  const projected=await projectEmploymentOrganisationAssignmentTx(tx,ctx,{employmentId,effectiveOn,trigger:'restructure'});
  // The employment's company on the date is the changed company: record its tags (idempotent, a no-op when recorded).
  const tags=await employmentOrganisationTagsTx(tx,ctx,{employmentId,asOf:effectiveOn});
  if(tags.companyId===companyId&&tags.status!=='legacy')await recordEmploymentOrganisationTagsTx(tx,ctx,{employmentId,companyId,asOf:effectiveOn,trigger:'restructure'});
  return {result:{changed:projected.changed},counters:projected.changed>0?{changed:1}:{unchanged:1}};
 },
 async finalize(_ctx,job){
  const counters=job.counters??{};
  return {result:{batchId:batchOf(job),changed:Number(counters.changed??0),unchanged:Number(counters.unchanged??0)}};
 },
};
