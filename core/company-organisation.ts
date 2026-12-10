/** One dated company-to-organisation owner. SQL owns approval, snapshots, staging and publication. */
import {sql} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {BULK_JOB_BEING_INSTALLED,BulkJobError,bulkJobAdmissionReadinessTx,enqueueBulkJobTx} from './bulk-job';
import {refreshOrganisationAdmission} from '../lib/internal-auth/organisation-admission';
import {isCalendarDate} from '../lib/calendar-date';
import {contractPostingHistorySourceTx,assertContractPostingHistoryWriteTx} from './contract-posting-history-source';
export type OrganisationTagTrigger='hire'|'correction'|'transfer'|'restructure'|'import'|'retag'|'assignment'|'movement';
export type CompanyOrganisationTags={companyId:string;businessUnitId:string|null;parentCompanyId:string|null;businessGroupId:string|null;mappingVersionId:string|null;status:'legacy'|'ready'|'pending';reason:string|null};
export type CompanyOrganisationChange={companyId:string;businessUnitId:string|null;parentCompanyId:string|null};
export type CompanyOrganisationRunInput={kind:'mapping'|'restructure'|'retag';companyIds:string[];effectiveOn:string;changes?:CompanyOrganisationChange[]};
/** A run as the 2126 run view shows it. Board bdaae643: 8230 added the retired Organization page change ('business_unit',
 * one company per run) and 'closed' (a proposal closed without publication, e.g. when the page was removed); both stay
 * as history and the legacy decide/process refuse a closed run. */
export type CompanyOrganisationRun={id:string;kind:CompanyOrganisationRunInput['kind']|'business_unit';effectiveOn:string;state:'prepared'|'approved'|'staging'|'publishing'|'published'|'stale'|'rejected'|'closed';digest:string;requestedBy:string;checkedBy:string|null;counts:{total:number;changed:number;unchanged:number;skipped:number;failed:number;staged:number};companyIds:string[];structure?:{companyId:string;company:string;before:CompanyOrganisationTags;after:CompanyOrganisationTags;beforeDisplay:Record<string,string|null>;afterDisplay:Record<string,string|null>}[];failure:string|null;canApprove:boolean;canProcess:boolean;
 /** Board 87757bca (8630): the background publication, when Publish started one. 'publishing' while it updates employees. */
 publication?:CompanyOrganisationPublication|null;publishBlocked?:boolean};
/** Progress of a background publication (migration 8630). total/updated/failed count the employees whose tags change. */
export type CompanyOrganisationPublication={status:'queued'|'running'|'stopped'|'finished';attempt:number;startedAt:string;finishedAt:string|null;total:number;updated:number;failed:number;canRetry:boolean;
 failures:{employmentId:string;employee:string;employeeCode:string|null;company:string;reason:string|null}[]};
function day(value:string){if(!isCalendarDate(value))throw Error('Choose a valid organisation effective date.');return value;}
export async function deriveCompanyOrganisationTx(tx:Tx,_ctx:SessionContext,p:{companyId:string;asOf:string}):Promise<CompanyOrganisationTags>{
 const source=contractPostingHistorySourceTx(tx);
 if(source){
  await assertContractPostingHistoryWriteTx(tx,source.employmentId);
  const[row]=await tx.execute<{tags:CompanyOrganisationTags}>(sql`select app.contract_posting_company_org_tags(${source.jobId}::uuid,${source.employmentId}::uuid,${p.companyId}::uuid,${day(p.asOf)}::date) as tags`);
  if(!row?.tags)throw Error('Company organisation is unavailable.');return row.tags;
 }
 const [row]=await tx.execute<{tags:CompanyOrganisationTags}>(sql`select app.company_organisation_tags(${p.companyId}::uuid,${day(p.asOf)}::date) tags`);if(!row?.tags)throw Error('Company organisation is unavailable.');return row.tags;
}
export async function employmentOrganisationTagsTx(tx:Tx,_ctx:SessionContext,p:{employmentId:string;asOf:string}):Promise<CompanyOrganisationTags>{
 const source=contractPostingHistorySourceTx(tx);
 if(source){
  await assertContractPostingHistoryWriteTx(tx,p.employmentId);
  const[row]=await tx.execute<{tags:CompanyOrganisationTags}>(sql`select app.contract_posting_employment_org_tags(${source.jobId}::uuid,${p.employmentId}::uuid,${day(p.asOf)}::date) as tags`);
  if(!row?.tags)throw Error('Employee organisation is unavailable.');return row.tags;
 }
 const [row]=await tx.execute<{tags:CompanyOrganisationTags}>(sql`select app.employment_organisation_tags(${p.employmentId}::uuid,${day(p.asOf)}::date) tags`);if(!row?.tags)throw Error('Employee organisation is unavailable.');return row.tags;
}
/** Invoke inside the existing native writer transaction after its authoritative company/assignment effect.
 * Legacy mode records nothing; reviewed mode records one idempotent classification, no active interval. */
export async function recordEmploymentOrganisationTagsTx(tx:Tx,_ctx:SessionContext,p:{employmentId:string;companyId:string;asOf:string;trigger:OrganisationTagTrigger}):Promise<CompanyOrganisationTags>{
 const source=contractPostingHistorySourceTx(tx);
 if(source){
  await assertContractPostingHistoryWriteTx(tx,p.employmentId);
  const[row]=await tx.execute<{tags:CompanyOrganisationTags}>(sql`select app.contract_posting_record_org_tags(${source.jobId}::uuid,${p.employmentId}::uuid,${p.companyId}::uuid,${day(p.asOf)}::date,${p.trigger}) as tags`);
  if(!row?.tags)throw Error('Employee organisation is unavailable.');return row.tags;
 }
 const [row]=await tx.execute<{tags:CompanyOrganisationTags}>(sql`select app.record_employment_organisation_tags(${p.employmentId}::uuid,${p.companyId}::uuid,${day(p.asOf)}::date,${p.trigger}) tags`);if(!row?.tags)throw Error('Employee organisation is unavailable.');return row.tags;
}
export async function prepareCompanyOrganisationRun(ctx:SessionContext,input:CompanyOrganisationRunInput){await refreshOrganisationAdmission(ctx);return withTenant(ctx,async tx=>{
 const [row]=await tx.execute<{id:string}>(sql`select app.prepare_company_organisation_run(${JSON.stringify({...input,effectiveOn:day(input.effectiveOn)})}::jsonb) id`);return row.id;
});}
export async function decideCompanyOrganisationRun(ctx:SessionContext,p:{id:string;digest:string;approve:boolean;reason:string}){await refreshOrganisationAdmission(ctx,p.id);return withTenant(ctx,tx=>tx.execute(sql`select app.decide_company_organisation_run(${p.id}::uuid,${p.digest},${p.approve},${p.reason})`));}
/** One bounded checkpoint phase, followed by an atomic publication when every frozen row is staged. */
export async function processCompanyOrganisationRun(ctx:SessionContext,id:string){await refreshOrganisationAdmission(ctx,id);return withTenant(ctx,async tx=>{
 const [row]=await tx.execute<{run:CompanyOrganisationRun}>(sql`select app.process_company_organisation_run(${id}::uuid,200) run`);
 if(row.run.state!=='staging'||row.run.counts.staged<row.run.counts.total)return row.run;
 await tx.execute(sql`select app.begin_company_organisation_publication(${id}::uuid)`);
 const rows=await tx.execute<{employment_id:string;effective_on:string}>(sql`select employment_id,effective_on::text from app.company_organisation_projection_rows(${id}::uuid)`);
 const {projectEmploymentOrganisationAssignmentTx}=await import('./org');
 for(const item of rows)await projectEmploymentOrganisationAssignmentTx(tx,ctx,{employmentId:item.employment_id,effectiveOn:item.effective_on,trigger:'restructure'});
 const [published]=await tx.execute<{run:CompanyOrganisationRun}>(sql`select app.finish_company_organisation_publication(${id}::uuid) run`);return published.run;
});}
/** Board 87757bca — the background publication kind (migration 8630, core/company-organisation-publication-job.ts, default lane). */
export const COMPANY_ORGANISATION_PUBLICATION_JOB='company_organisation_publication';
/** A Publish or Retry the database refused without changing anything: 'worker' (no background worker is running),
 * 'busy' (another Group structure publication is still updating employees), 'stale' (the source changed, so the run is
 * now stale) or 'nothing' (no employee is left to update). */
export class CompanyOrganisationPublishError extends Error{constructor(readonly code:'worker'|'busy'|'stale'|'nothing'){super(`company-organisation-publish:${code}`);this.name='CompanyOrganisationPublishError';}}
/** Queue the background job in the caller's transaction and link it to the publication the definer started or reopened.
 * Refused before any write when no live worker serves the kind (nothing is queued that nothing can run). */
async function publicationReadyTx(tx:Tx){
 const readiness=await bulkJobAdmissionReadinessTx(tx,COMPANY_ORGANISATION_PUBLICATION_JOB);
 if(readiness==='installing')throw new BulkJobError(BULK_JOB_BEING_INSTALLED,503);
 if(readiness==='waiting')throw new CompanyOrganisationPublishError('worker');
}
async function queuePublicationTx(tx:Tx,ctx:SessionContext,id:string,companyIds:readonly string[]){
 const {row}=await enqueueBulkJobTx(tx,ctx,{kind:COMPANY_ORGANISATION_PUBLICATION_JOB,operationKey:randomUUID(),companyIds,input:{runId:id}});
 await tx.execute(sql`select app.company_organisation_publication_job(${id}::uuid,${row.id}::uuid)`);
 return row.id;
}
/** Board 87757bca — Publish: one command. The doer's authority, the checker and the frozen source are checked as the old
 * Continue checked them; the dated mapping applies from its effective date at once, and each changed employee is
 * brought in line by the background job queued in the same transaction. Returns at once. */
export async function publishCompanyOrganisationRun(ctx:SessionContext,id:string):Promise<'started'|'stale'|'published'>{await refreshOrganisationAdmission(ctx,id);return withTenant(ctx,async tx=>{
 await publicationReadyTx(tx);
 const [row]=await tx.execute<{started:{outcome:'started'|'stale'|'busy'|'published';companyIds?:string[]}}>(sql`select app.company_organisation_publication_start(${id}::uuid) as started`);
 const {outcome,companyIds}=row.started;
 if(outcome==='busy')throw new CompanyOrganisationPublishError('busy');
 // 'stale': the stale marking commits, as the old Continue's did, and the run shows it. 'published': nothing to do.
 if(outcome==='started')await queuePublicationTx(tx,ctx,id,companyIds??[]);
 return outcome;
});}
/** Board 87757bca — Retry failed employees (or a stopped job's remaining employees): a new job for only those. */
export async function retryCompanyOrganisationPublication(ctx:SessionContext,id:string):Promise<void>{await refreshOrganisationAdmission(ctx,id);return withTenant(ctx,async tx=>{
 await publicationReadyTx(tx);
 const [row]=await tx.execute<{retry:{outcome:'retry'|'busy'|'nothing';companyIds?:string[]}}>(sql`select app.company_organisation_publication_retry(${id}::uuid) as retry`);
 if(row.retry.outcome!=='retry')throw new CompanyOrganisationPublishError(row.retry.outcome);
 await queuePublicationTx(tx,ctx,id,row.retry.companyIds??[]);
});}
export async function companyOrganisationRuns(ctx:SessionContext){await refreshOrganisationAdmission(ctx);
 const ids=await withTenant(ctx,tx=>tx.execute<{id:string}>(sql`select id from company_organisation_run where tenant_id=app.current_tenant_id() order by created_at desc,id limit 30`));
 for(const {id} of ids)await refreshOrganisationAdmission(ctx,id);
 return withTenant(ctx,async tx=>{
 const rows=await tx.execute<{run:CompanyOrganisationRun}>(sql`select app.company_organisation_run_view(id) run from company_organisation_run where tenant_id=app.current_tenant_id() order by created_at desc,id limit 30`);return rows.map(row=>row.run);
});}
export type CompanyOrganisationExportRow={employment_id:string;employee:string;employee_code:string|null;company_id:string;company:string;status:string;before_tags:CompanyOrganisationTags;after_tags:CompanyOrganisationTags;before_labels:Record<string,string|null>;after_labels:Record<string,string|null>;outcome:string;reason:string|null};
/** Board 87757bca — Download complete report: the run and every frozen row, admitted once, the rows in one statement
 * (no OFFSET pages, no per-page admission). Same rows and order as the paged report. */
export async function companyOrganisationRunExport(ctx:SessionContext,id:string){await refreshOrganisationAdmission(ctx,id);return withTenant(ctx,async tx=>{
 const [head]=await tx.execute<{run:CompanyOrganisationRun}>(sql`select app.company_organisation_run_view(${id}::uuid) as run`);
 const rows=await tx.execute<CompanyOrganisationExportRow>(sql`select * from app.company_organisation_run_report_rows(${id}::uuid)`);
 return {run:head.run,rows:[...rows]};
});}
export async function companyOrganisationRunReport(ctx:SessionContext,id:string,offset=0){await refreshOrganisationAdmission(ctx,id);return withTenant(ctx,async tx=>{
 const [row]=await tx.execute<{report:{run:CompanyOrganisationRun;rows:{employmentId:string;employee:string;employeeCode:string|null;companyId:string;company:string;projectionOn:string|null;beforeDisplay:Record<string,string|null>;afterDisplay:Record<string,string|null>;status:string;before:CompanyOrganisationTags;after:CompanyOrganisationTags;outcome:string;reason:string|null}[];hasMore:boolean}}>(sql`select app.company_organisation_run_report(${id}::uuid,${Math.max(0,Math.floor(offset))},100) report`);return row.report;
});}

export type CompanyOrganisationOptions={managed:boolean;companies:{id:string;name:string;parentCompanyId:string|null;businessUnitId:string|null;units:{id:string;name:string}[]}[]};
export async function companyOrganisationOptions(ctx:SessionContext){await refreshOrganisationAdmission(ctx);return withTenant(ctx,async tx=>{const [row]=await tx.execute<{options:CompanyOrganisationOptions}>(sql`select app.company_organisation_options() options`);return row.options;});}
