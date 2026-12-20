/**
 * Board 87757bca — the background half of a Group structure publication ('company_organisation_publication', migration
 * 8630, default lane). Admission is core/company-organisation.ts publishCompanyOrganisationRun (and Retry failed
 * employees): queued by the HR doer in the transaction that published the dated mapping, so derived readers
 * (app.company_org_mapping_at and everything built on it) already show the new structure from its effective date.
 *
 * This job only brings each changed employee's stored assignment and organisation tags in line, through the native
 * owners, exactly as the old in-request publication did: core/org.ts projectEmploymentOrganisationAssignmentTx (trigger
 * 'restructure') and app.company_organisation_publication_record (the old finish's per-employee check, one
 * classification keyed organisation-run:<run>:<employment> and its employment.organisation-tagged event).
 *
 * ONE STEP PER EMPLOYEE, 'per-step': an employee who moved company or left after the check is recorded on the run with
 * the reason and everyone else carries on; a step the kernel refuses is recorded by finalize. Short chunk transactions
 * (about 100 ms, at most 25 employees). The plan is one set-based read (app.company_organisation_publication_plan),
 * which re-checks the doer's authority once. Idempotent: an employee already brought in line is skipped, and the
 * classification key never records anyone twice, so Retry and a re-run never update anyone twice.
 */
import {sql} from 'drizzle-orm';
import {withTenant} from '../db/client';
import type {BulkJobHandler,BulkJobStepOutcome} from './bulk-job-worker';
import {COMPANY_ORGANISATION_PUBLICATION_JOB} from './company-organisation';

type Step={employmentId:string};
type StepCheck={done?:boolean;failed?:boolean;reason?:string;projectionOn?:string|null};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const day=(value:unknown)=>value instanceof Date?value.toISOString().slice(0,10):String(value).slice(0,10);

function runOf(job:{input:unknown}){
 const runId=(job.input as {runId?:unknown}|null)?.runId;
 if(typeof runId!=='string'||!UUID.test(runId))throw new Error('This Group structure publication is not valid.');
 return runId;
}

export const companyOrganisationPublicationJobHandler:BulkJobHandler<Step>={
 kind:COMPANY_ORGANISATION_PUBLICATION_JOB,
 mode:'per-step',
 chunkBudgetMs:100,
 maxStepsPerChunk:25,
 transientStepLimit:20,
 phaseOf:()=>'employees',
 stepRef:step=>step.payload.employmentId,
 async prepare(ctx,job){
  const runId=runOf(job);
  const rows=await withTenant(ctx,tx=>tx.execute<{employment_id:string;company_id:string}>(sql`select employment_id,company_id from app.company_organisation_publication_plan(${runId}::uuid,${job.id}::uuid)`));
  const steps=[...rows].map((row,i)=>({kind:'employee',rowNum:i+1,payload:{employmentId:row.employment_id} satisfies Step}));
  return {steps,plan:{runId},counters:{total:steps.length},companyIds:[...new Set([...rows].map(row=>row.company_id))]};
 },
 async applyStepTx(tx,ctx,job,step):Promise<BulkJobStepOutcome>{
  const runId=runOf(job),{employmentId}=step.payload;
  const [check]=await tx.execute<{step:StepCheck}>(sql`select app.company_organisation_publication_step(${runId}::uuid,${job.id}::uuid,${employmentId}::uuid) as step`);
  if(check.step.done)return {counters:{already:1}};
  if(check.step.failed)return {result:{reason:check.step.reason??null},counters:{refused:1}};
  if(check.step.projectionOn){
   const {projectEmploymentOrganisationAssignmentTx}=await import('./org');
   await projectEmploymentOrganisationAssignmentTx(tx,ctx,{employmentId,effectiveOn:day(check.step.projectionOn),trigger:'restructure'});
  }
  await tx.execute(sql`select app.company_organisation_publication_record(${runId}::uuid,${job.id}::uuid,${employmentId}::uuid)`);
  return {counters:{updated:1}};
 },
 async finalize(ctx,job){
  const runId=runOf(job);
  // Steps the kernel refused (a database refusal inside the projection, or a step that kept failing) carry the
  // employment id as their reference: the run records each as failed with its message.
  const errors=(job.errors??[]).filter(error=>UUID.test(error.ref)).map(error=>({ref:error.ref,message:error.message}));
  const [row]=await withTenant(ctx,tx=>tx.execute<{counts:{updated:number;failed:number}}>(sql`select app.company_organisation_publication_finish(${runId}::uuid,${job.id}::uuid,${JSON.stringify(errors)}::text::jsonb) as counts`));
  return {result:{runId,updated:Number(row?.counts.updated??0),failed:Number(row?.counts.failed??0)}};
 },
};
