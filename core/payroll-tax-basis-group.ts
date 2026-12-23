import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {assertModuleGate} from './module-gate';
import {createHash} from 'node:crypto';
import {bulkJobProgress,bulkJobTx,enqueueBulkJobTx,type BulkJobRow} from './bulk-job';
import type {BulkJobPreparedStepHandler} from './bulk-job-worker';
import {calculateTaxBasisPreview,continueTaxBasisBatch,planTaxBasisPreviewTx,prepareReviewedTaxBasisConfirmation,saveTaxBasisPreviewTx,type TaxBasisSubject} from './payroll-tax-basis';
import {PayrollTaxBasisError,TAX_BASIS_HISTORY_CHANGED,TAX_BASIS_JOB_PAGE_SIZE,TAX_BASIS_PREVIEW_CHUNK_SIZE,taxBasisJobReference,taxBasisJobStatus,taxBasisProgressPercent,type TaxBasisEmployee,type TaxBasisHistoryRow,type TaxBasisJobCursor,type TaxBasisJobRow,type TaxBasisJobSummary,type TaxBasisPreview,type TaxBasisSelection} from '../lib/payroll-tax-basis';

const KIND='payroll_tax_basis_group';
const validId=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const ids=(values:readonly string[])=>sql`array[${sql.join(values.map(value=>sql`${value}::uuid`),sql`,`)}]::uuid[]`;
const unavailable=()=>new PayrollTaxBasisError('The selected companies or recalculation preview are unavailable.');
type PreviewRef={companyId:string;previewId:string;previewHash:string;selectionMode?:TaxBasisPreview['selection']};
export const TAX_BASIS_GROUP_PAGE_SIZE=30;
type BatchRef={companyId:string;id:string|null};
type GroupResult=({phase:'preview';refs:PreviewRef[]}|{phase:'confirmation';outcomes:(BatchRef&{error:string|null})[]})&{summary?:TaxBasisJobSummary};
type CompanyProgress={companyId:string;name:string;state:'pending'|'processing'|'completed'|'failed';total:number;processed:number;failures:number};
type Input={selections:TaxBasisSelection[]}|{previewJobId:string};
type Step=(TaxBasisSelection&{selectionMode?:TaxBasisPreview['selection']})|PreviewRef;

function validateSelections(selections:TaxBasisSelection[]){
 if(!Array.isArray(selections)||selections.length<1||selections.length>500)throw unavailable();
 const first=selections[0];
 if(selections.some(s=>!s||!validId(s.companyId)||!Number.isInteger(s.year)||s.year<1900||s.year>2999||
  !Number.isInteger(s.upToMonth)||s.upToMonth<1||s.upToMonth>12||s.year!==first.year||s.upToMonth!==first.upToMonth||
  (s.employmentIds!==null&&(!Array.isArray(s.employmentIds)||s.employmentIds.length>1000||
   s.employmentIds.some(id=>!validId(id))||new Set(s.employmentIds).size!==s.employmentIds.length)))||
  new Set(selections.map(s=>s.companyId)).size!==selections.length)throw unavailable();
}

async function checkCompanies(tx:Tx,ctx:SessionContext,companyIds:string[]){
 assertModuleGate(ctx,'payroll');
 if(!ctx.userId||!companyIds.length||companyIds.length>500)throw unavailable();
 const [row]=await tx.execute<{allowed:boolean}>(sql`
   select app.principal_snapshot_current() and count(*)=${companyIds.length} and
    coalesce(bool_and(app.can_admin_payroll_for(id)
      and app.payroll_tax_basis_permission(id,'payroll.tax-basis.view')
      and app.payroll_tax_basis_permission(id,'payroll.tax-basis.recalculate')),false) as allowed
   from company where tenant_id=${ctx.tenantId}::uuid and id=any(${ids(companyIds)}) and archived_at is null`);
 if(!row?.allowed)throw unavailable();
}

async function reviewedTx(tx:Tx,ctx:SessionContext,id:string){
 const job=await bulkJobTx(tx,id,{kind:KIND});
 await checkCompanies(tx,ctx,job.company_ids);
 const result=job.result as GroupResult|null;
 if(job.state!=='completed'||result?.phase!=='preview'||job.counters.failed)throw unavailable();
 const rows=await tx.execute<{preview:Omit<TaxBasisPreview,'employees'>;count:number}>(sql`
  select (p.preview-'employees')||jsonb_build_object('selection',
    coalesce(r.ref->>'selectionMode',p.preview->>'selection')) as preview,jsonb_array_length(p.preview->'employees') as count
   from jsonb_array_elements(${JSON.stringify(result.refs)}::jsonb) with ordinality r(ref,ord)
   join payroll_tax_basis_preview p on p.id=(r.ref->>'previewId')::uuid
     and p.preview_hash=r.ref->>'previewHash' and p.company_id=(r.ref->>'companyId')::uuid
   where p.tenant_id=${ctx.tenantId}::uuid and p.created_by=${ctx.userId??null}::uuid
     and p.company_id=any(${ids(job.company_ids)})
   order by r.ord`);
 const settings=new Map<string,string>();
 for(const {preview} of rows){
  const previous=settings.get(preview.companyId);
  if(previous&&previous!==preview.settingsHash)throw new PayrollTaxBasisError('Pay Item settings changed while the preview was running. Generate a fresh preview.');
  settings.set(preview.companyId,preview.settingsHash);
 }
 if(rows.length!==result.refs.length||new Set(result.refs.map(ref=>ref.previewId)).size!==rows.length||
    settings.size!==job.company_ids.length)throw unavailable();
 const expiresAt=new Date(new Date(job.finished_at??job.updated_at).getTime()+15*60_000);
 return {job,rows,expiresAt};
}

export async function requestTaxBasisGroupPreview(ctx:SessionContext,selections:TaxBasisSelection[],operationKey:string){
 validateSelections(selections);
 const requested=selections.map(s=>s.companyId);
 return withTenant(ctx,async tx=>{
  await checkCompanies(tx,ctx,requested);
  const {row}=await enqueueBulkJobTx(tx,ctx,{kind:KIND,companyIds:requested,operationKey,input:{selections} satisfies Input});
  return row.id;
 });
}

export async function requestTaxBasisGroupConfirmation(ctx:SessionContext,id:string){
 if(!validId(id))throw unavailable();
 return withTenant(ctx,async tx=>{
  const existing=await tx.execute<{id:string;companyIds:string[]}>(sql`
   select id,company_ids as "companyIds" from bulk_job where kind=${KIND} and operation_key=${id}::uuid
    and created_by=${ctx.userId??null}::uuid and tenant_id=${ctx.tenantId}::uuid`);
  if(existing[0]){await checkCompanies(tx,ctx,existing[0].companyIds);return existing[0].id;}
  const {job,rows,expiresAt}=await reviewedTx(tx,ctx,id);
  if(expiresAt.getTime()<Date.now()||!rows.some(row=>row.preview.eligibleCount))throw unavailable();
  const {row}=await enqueueBulkJobTx(tx,ctx,{kind:KIND,companyIds:job.company_ids,operationKey:id,input:{previewJobId:id} satisfies Input});
  return row.id;
 });
}

export async function readTaxBasisGroupProgress(ctx:SessionContext,id:string,offset=0){
 if(!validId(id)||!Number.isSafeInteger(offset)||offset<0||offset>=500_000)throw unavailable();
 return withTenant(ctx,async tx=>{
  const job=await bulkJobTx(tx,id,{kind:KIND});
  await checkCompanies(tx,ctx,job.company_ids);
  const progress={...bulkJobProgress(job),result:null};
  if(job.state!=='completed'){
   if(job.state==='failed'||job.state==='cancelled')return {progress};
   // a16382b4 — employee-level counts from the work actually recorded, never an estimate. A preview step owns
   // its employee chunk (planTaxBasisPreviewTx) and is done once applied; a confirmation step owns the reviewed
   // preview's eligible employees, each done once its batch records employee_completed or employee_failed.
   // One set-based statement over this job's steps; bounded by the job's companies (at most 500).
   const companies=await tx.execute<CompanyProgress>(sql`
    select c.id as "companyId",c.legal_name as name,case
     when progress.failed then 'failed'
     when progress.done then 'completed'
     when progress.started then 'processing'
     else 'pending' end as state,
     coalesce(progress.total,0)::integer as total,coalesce(progress.processed,0)::integer as processed,
     coalesce(progress.failures,0)::integer as failures
    from company c cross join lateral (
     select bool_or(s.state='failed') as failed,
      bool_and(s.state='applied' and (s.result->>'id' is null or exists(
       select 1 from payroll_tax_basis_event e where e.batch_id=(s.result->>'id')::uuid
        and e.kind in ('completed','completed_with_errors','failed')
      ))) as done, bool_or(s.state='applied') as started,
      sum(case when s.kind='preview' then jsonb_array_length(coalesce(s.payload->'employmentIds','[]'::jsonb))
       else coalesce((select (p.preview->>'eligibleCount')::integer from payroll_tax_basis_preview p
        where p.id=(s.payload->>'previewId')::uuid and p.company_id=c.id),0) end) as total,
      sum(case when s.kind='preview' then case when s.state='applied' then jsonb_array_length(coalesce(s.payload->'employmentIds','[]'::jsonb)) else 0 end
       else coalesce(outcome.processed,0) end) as processed,
      sum(coalesce(outcome.failures,0)) as failures
     from bulk_job_step s left join lateral (
      select count(distinct e.employment_id) as processed,
       count(distinct e.employment_id) filter (where e.kind='employee_failed' and e.detail->>'outcome' is distinct from 'preview_outdated') as failures
      from payroll_tax_basis_event e
      where s.kind='confirm' and e.batch_id=(s.result->>'id')::uuid and e.kind in ('employee_completed','employee_failed')
     ) outcome on true
     where s.job_id=${id}::uuid and (s.payload->>'companyId')::uuid=c.id
    ) progress
    where c.tenant_id=${ctx.tenantId}::uuid and c.id=any(${ids(job.company_ids)})
    order by c.legal_name,c.id`);
   const total=companies.reduce((n,c)=>n+c.total,0),processed=companies.reduce((n,c)=>n+c.processed,0),failures=companies.reduce((n,c)=>n+c.failures,0);
   return {progress,companies:[...companies],counts:{processed,total,failures}};
  }
  const result=job.result as GroupResult|null;
  if(result?.phase==='preview'){
   if(job.counters.failed)return {progress};
   const {rows,expiresAt}=await reviewedTx(tx,ctx,id);
   const totalEmployees=rows.reduce((total,row)=>total+row.count,0);
   const end=offset+TAX_BASIS_GROUP_PAGE_SIZE;
   let from=0;
   const ranges:{previewId:string;companyId:string;companyName:string;ord:number;first:number;last:number}[]=[];
   for(const {preview,count} of rows){
    const to=from+count;
    if(to>offset&&from<end)ranges.push({previewId:preview.previewId,companyId:preview.companyId,companyName:preview.companyName,
     ord:from,first:Math.max(0,offset-from),last:Math.min(count,end-from)-1});
    from=to;
   }
   const page=ranges.length?await tx.execute<{employee:TaxBasisEmployee;companyId:string;companyName:string}>(sql`
    select p.preview->'employees'->n.index as employee,r."companyId",r."companyName"
     from jsonb_to_recordset(${JSON.stringify(ranges)}::jsonb)
       as r("previewId" uuid,"companyId" uuid,"companyName" text,ord int,first int,last int)
     join payroll_tax_basis_preview p on p.id=r."previewId" and p.company_id=r."companyId"
     cross join lateral generate_series(r.first,r.last) n(index) order by r.ord,n.index`):[];
   return {progress,previews:rows.map(({preview})=>({...preview,expiresAt:expiresAt.toISOString()})),totalEmployees,
    employees:page.map(row=>({...row.employee,companyId:row.companyId,companyName:row.companyName}))};
  }
  if(result?.phase!=='confirmation')throw unavailable();
  const companies=await tx.execute<{id:string;name:string}>(sql`select id,legal_name as name
   from company where tenant_id=${ctx.tenantId}::uuid and id=any(${ids(job.company_ids)})`);
  const names=new Map(companies.map(company=>[company.id,company.name]));
  // d5dca0c1 — a company refused because its inputs changed after the preview offers "Refresh preview" on the screen.
  return {progress,batches:result.outcomes.map(outcome=>({...outcome,companyName:names.get(outcome.companyId)??'',refreshable:!outcome.id&&outcome.error===TAX_BASIS_HISTORY_CHANGED}))};
 });
}

/** a16382b4 — companies of the caller's own active grouped confirmations that the worker has not reached yet. Bulk
 * jobs are readable only by their submitter (bulk_job_read), so other operators see the run once its first batch for a
 * company exists. Companies whose reviewed previews have no eligible employee never get a batch and are not listed.
 * One set-based statement, bounded to 500 rows. */
export async function listQueuedTaxBasisRuns(ctx:SessionContext):Promise<TaxBasisHistoryRow[]>{
 assertModuleGate(ctx,'payroll');
 if(!ctx.userId)return [];
 return withTenant(ctx,async tx=>{
  const rows=await tx.execute<{runId:string;companyId:string;companyName:string;createdAt:string;actorName:string;year:number|null;upToMonth:number|null;employeeCount:number;notIncluded:number}>(sql`
   select j.id as "runId",c.id as "companyId",c.legal_name as "companyName",j.created_at::text as "createdAt",
    coalesce(actor.full_name,j.created_by::text) as "actorName",pv.year,pv.up_to_month as "upToMonth",
    pv.employee_count::integer as "employeeCount",pv.not_included::integer as "notIncluded"
   from bulk_job j
   cross join lateral unnest(j.company_ids) as jc(company_id)
   join company c on c.id=jc.company_id and c.tenant_id=j.tenant_id
   join bulk_job pj on pj.id=(j.input->>'previewJobId')::uuid and pj.kind=${KIND}
   cross join lateral (
    select min((p.preview->>'year')::integer) as year,min((p.preview->>'upToMonth')::integer) as up_to_month,
     coalesce(sum((p.preview->>'eligibleCount')::integer),0) as employee_count,
     coalesce(sum(coalesce((p.preview->>'skippedCount')::integer,0)+coalesce((p.preview->>'blockedCount')::integer,0)+coalesce((p.preview->>'unchangedCount')::integer,0)),0) as not_included
    from jsonb_array_elements(coalesce(pj.result->'refs','[]'::jsonb)) r(ref)
    join payroll_tax_basis_preview p on p.id=(r.ref->>'previewId')::uuid and p.company_id=c.id and p.tenant_id=j.tenant_id
   ) pv
   -- 0bf0b3f9 D3 option A: only the caller's own jobs are listed, so the one actor is the caller.
   left join app.actor_display_names(array[${ctx.userId}::uuid]) actor on actor.id=j.created_by
   where j.tenant_id=${ctx.tenantId}::uuid and j.created_by=${ctx.userId}::uuid and j.kind=${KIND} and j.input->>'previewJobId' is not null
    and j.state in ('queued','preparing','running','finalizing') and pv.employee_count>0
    and app.payroll_tax_basis_permission(c.id,'payroll.tax-basis.view')
    and not exists(select 1 from payroll_tax_basis_batch b where b.tenant_id=j.tenant_id and b.run_id=j.id and b.company_id=c.id)
   order by j.created_at desc,c.legal_name,c.id limit 500`);
  return rows.map(row=>({
   id:'queued:'+row.runId+':'+row.companyId,kind:'queued' as const,reference:null,companyId:row.companyId,companyName:row.companyName,
   year:row.year,upToMonth:row.upToMonth,status:'pending' as const,createdAt:row.createdAt,completedAt:null,actorName:row.actorName,
   employeeCount:row.employeeCount,processedCount:0,completedCount:0,failedCount:0,outdatedCount:0,notIncludedCount:row.notIncluded,interrupted:false,batches:[],
  }));
 },{readOnlySnapshot:true});
}

/** One worker step as finalize reads it (the kernel removes steps once the job finishes). */
type StepRow={kind:string;companyId:string;ref:PreviewRef|null;batchId:string|null;pending:boolean;error:string|null;failed:boolean;
 previewId:string|null;year:number|null;upToMonth:number|null;selectionMode:string|null;employees:number};
/** An employee with a month kept as processed (board 2431c098): a warning, counted as need attention, never as a clean success. */
const KEPT_MONTH='$.months[*] ? (@.provenance == "kept_as_processed")';
const whole=(value:unknown)=>Number(value)||0;

/** 8a648e1b — the criteria and employee counts of a finishing job, from its steps and the records they saved; read
 * once, by the worker, in at most two set-based statements. A preview counts the employees its steps covered: failed
 * when their step failed, need attention when blocked or warned. A confirmation counts the reviewed previews' eligible
 * employees by their recorded outcome: failed, or need attention when out of date, warned, or never reached because their
 * company was refused. */
async function jobSummaryTx(tx:Tx,ctx:SessionContext,job:BulkJobRow,rows:StepRow[]):Promise<TaxBasisJobSummary>{
 const errors=rows.filter(row=>row.failed||!!row.error).length;
 if(rows[0]?.kind==='preview'){
  const refs=rows.flatMap(row=>row.ref&&!row.failed?[row.ref]:[]);
  const total=rows.reduce((n,row)=>n+row.employees,0),failed=rows.reduce((n,row)=>n+(row.failed?row.employees:0),0);
  const [found]=refs.length?await tx.execute<{blocked:number;warned:number;ready:number}>(sql`
   select coalesce(sum(w.blocked),0)::integer as blocked,coalesce(sum(w.warned),0)::integer as warned,coalesce(sum(w.ready),0)::integer as ready
    from jsonb_array_elements(${JSON.stringify(refs)}::jsonb) r(ref)
    join payroll_tax_basis_preview p on p.id=(r.ref->>'previewId')::uuid and p.company_id=(r.ref->>'companyId')::uuid and p.tenant_id=${ctx.tenantId}::uuid
    cross join lateral (
     select count(*) filter (where e->>'status'='blocked') as blocked,count(*) filter (where e->>'status'='ready') as ready,
      count(*) filter (where e->>'status'<>'blocked' and jsonb_path_exists(e,${KEPT_MONTH}::jsonpath)) as warned
     from jsonb_array_elements(coalesce(p.preview->'employees','[]'::jsonb)) e
    ) w`):[{blocked:0,warned:0,ready:0}];
  const attention=whole(found?.blocked)+whole(found?.warned),mode=rows.find(row=>row.selectionMode)?.selectionMode;
  const selection=mode==='all'||mode==='selected'?mode:null;
  return {year:rows[0].year,upToMonth:rows[0].upToMonth,selection,selectedCount:selection==='selected'?total:null,eligible:whole(found?.ready),
   counts:{total,failed,attention,done:Math.max(0,total-failed-attention)},errors};
 }
 const refs=rows.map(row=>({previewId:row.previewId,companyId:row.companyId,batchId:row.batchId}));
 const [found]=await tx.execute<{year:number|null;upToMonth:number|null;eligible:number;completed:number;failed:number;outdated:number;warned:number;mode:string|null;selectedCount:number|null}>(sql`
  with refs as (
   select (r->>'previewId')::uuid as preview_id,(r->>'companyId')::uuid as company_id,(r->>'batchId')::uuid as batch_id
    from jsonb_array_elements(${JSON.stringify(refs)}::jsonb) r
  ), reviewed as (
   select refs.batch_id,(p.selection->>'year')::integer as year,(p.selection->>'upToMonth')::integer as up_to_month,
    coalesce((p.preview->>'eligibleCount')::integer,0) as eligible,
    coalesce((select array_agg((e->>'id')::uuid) from jsonb_array_elements(coalesce(p.preview->'employees','[]'::jsonb)) e
     where e->>'status'='ready' and jsonb_path_exists(e,${KEPT_MONTH}::jsonpath)),'{}'::uuid[]) as warned
   from refs join payroll_tax_basis_preview p on p.id=refs.preview_id and p.company_id=refs.company_id and p.tenant_id=${ctx.tenantId}::uuid
  ), outcome as (
   select e.batch_id,e.employment_id,bool_or(e.kind='employee_completed') as completed,
    bool_or(e.kind='employee_failed' and e.detail->>'outcome' is distinct from 'preview_outdated') as failed,
    bool_or(e.kind='employee_failed' and e.detail->>'outcome'='preview_outdated') as outdated
   from payroll_tax_basis_event e where e.batch_id in (select batch_id from refs where batch_id is not null)
    and e.kind in ('employee_completed','employee_failed') group by e.batch_id,e.employment_id
  )
  select (select min(year) from reviewed) as year,(select min(up_to_month) from reviewed) as "upToMonth",
   (select coalesce(sum(eligible),0) from reviewed)::integer as eligible,
   count(*) filter (where o.completed)::integer as completed,
   count(*) filter (where not o.completed and o.failed)::integer as failed,
   count(*) filter (where not o.completed and not o.failed and o.outdated)::integer as outdated,
   count(*) filter (where o.completed and exists(select 1 from reviewed r where r.batch_id=o.batch_id and o.employment_id=any(r.warned)))::integer as warned,
   (select pj.result->'refs'->0->>'selectionMode' from bulk_job pj where pj.id=${job.operation_key}::uuid and pj.kind=${KIND}) as mode,
   (select (pj.result->'summary'->>'selectedCount')::integer from bulk_job pj where pj.id=${job.operation_key}::uuid and pj.kind=${KIND}) as "selectedCount"
  from outcome o`);
 const total=whole(found?.eligible),completed=whole(found?.completed),failed=whole(found?.failed),outdated=whole(found?.outdated),warned=whole(found?.warned);
 const mode=found?.mode,selection=mode==='all'||mode==='selected'?mode:null;
 return {year:found?.year??null,upToMonth:found?.upToMonth??null,selection,selectedCount:selection==='selected'?found?.selectedCount??null:null,
  counts:{total,done:Math.max(0,completed-warned),failed,attention:outdated+warned+Math.max(0,total-completed-failed-outdated)},errors};
}

type JobLogRow={id:string;state:string;created_at:string;finished_at:string|null;steps_total:number;steps_done:number;failed_steps:number;
 phase:'preview'|'confirmation';summary:TaxBasisJobSummary|null;active_criteria:Pick<TaxBasisJobSummary,'year'|'upToMonth'|'selection'|'selectedCount'>|null;
 reviewed_criteria:Pick<TaxBasisJobSummary,'year'|'upToMonth'|'selection'|'selectedCount'>|null;companies:{id:string;name:string}[];submitted_by:string;
 created_by_me:boolean;confirmed:boolean};

/** 8a648e1b — the Preview Recalculation Log: the preview and recalculation jobs of the companies the caller may view,
 * whoever submitted them, newest first, keyset paged. One call of app.payroll_tax_basis_job_log (migration 10120), which
 * computes the caller's permitted companies once in the database (payroll_tax_basis_permission, never a client list)
 * and lists a job only while every company in it is permitted, so a company the caller may not view never appears.
 * Counts come from the summary each job recorded as it finished, never by re-reading previews. Opening, confirming and
 * refreshing stay with the submitter (bulk_job_read is creator-only), so only the caller's own jobs carry a review
 * state; another user's job shows only whether it was confirmed. Reading the log never runs, confirms or re-queues a
 * job. */
export async function listTaxBasisJobs(ctx:SessionContext,{cursor=null}:{cursor?:TaxBasisJobCursor|null}={}):Promise<{rows:TaxBasisJobRow[];next:TaxBasisJobCursor|null}>{
 assertModuleGate(ctx,'payroll');
 if(!ctx.userId||cursor&&(!validId(cursor.id)||Number.isNaN(Date.parse(cursor.createdAt))))return {rows:[],next:null};
 const found=await withTenant(ctx,tx=>tx.execute<JobLogRow>(sql`
  select * from app.payroll_tax_basis_job_log(${cursor?.createdAt??null}::timestamptz,${cursor?.id??null}::uuid,${TAX_BASIS_JOB_PAGE_SIZE+1}::integer)`),{readOnlySnapshot:true});
 const now=Date.now();
 const rows=found.slice(0,TAX_BASIS_JOB_PAGE_SIZE).map((row):TaxBasisJobRow=>{
  const summary=row.state==='completed'?row.summary:null;
  const criteria=summary??row.active_criteria??row.reviewed_criteria??null;
  const status=taxBasisJobStatus(row.state,summary,row.failed_steps);
  const finished=status==='completed'||status==='completed_with_errors'||status==='failed';
  const confirmUntil=row.phase==='preview'&&row.state==='completed'&&row.finished_at?new Date(Date.parse(row.finished_at)+15*60_000).toISOString():null;
  const confirmable=row.failed_steps===0&&(summary?.eligible===undefined||summary.eligible>0);
  const review=!confirmUntil?null:row.confirmed?'confirmed':!row.created_by_me||!confirmable?null:Date.parse(confirmUntil)>=now?'open':'expired';
  return {id:row.id,reference:taxBasisJobReference(row.id),phase:row.phase,status,companies:row.companies,mine:row.created_by_me,
   year:criteria?.year??null,upToMonth:criteria?.upToMonth??null,selection:criteria?.selection??null,selectedCount:criteria?.selectedCount??null,
   submittedBy:row.submitted_by,submittedAt:new Date(row.created_at).toISOString(),finishedAt:row.finished_at?new Date(row.finished_at).toISOString():null,
   percent:taxBasisProgressPercent(row.steps_done,row.steps_total,finished),counts:summary?.counts??null,review,confirmUntil:review==='open'?confirmUntil:null};
 });
 const last=found.length>TAX_BASIS_JOB_PAGE_SIZE?found[TAX_BASIS_JOB_PAGE_SIZE-1]:null;
 return {rows,next:last?{createdAt:last.created_at,id:last.id}:null};
}

/** A stable idempotency key per refreshed job, so a repeated Refresh (a second click, a page reload) returns the same new
 * preview instead of starting another. Never equal to a job id, so it is never taken for that job's confirmation. */
function refreshOperationKey(jobId:string){
 const h=createHash('sha256').update('payroll-tax-basis-refresh:'+jobId).digest('hex');
 return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-${(8|(parseInt(h[16],16)&3)).toString(16)}${h.slice(17,20)}-${h.slice(20,32)}`;
}

/** 8a648e1b — Refresh of a finished preview job (one past its 15-minute review window): the same companies, year, month
 * and employee choice, read from the job's saved previews, with a stable idempotency key. Null when the job is not the
 * caller's finished preview, or a company in it is no longer one the caller may recalculate. Reads only; the caller
 * queues the new preview through the existing request, which checks permission again. */
export async function readTaxBasisJobRefresh(ctx:SessionContext,id:string):Promise<{selections:TaxBasisSelection[];operationKey:string;employees:TaxBasisSubject[]}|null>{
 if(!validId(id))return null;
 assertModuleGate(ctx,'payroll');
 return withTenant(ctx,async tx=>{
  const [job]=await tx.execute<{companyIds:string[]}>(sql`select company_ids as "companyIds" from bulk_job
   where id=${id}::uuid and kind=${KIND} and state='completed' and result->>'phase'='preview' and jsonb_array_length(coalesce(result->'refs','[]'::jsonb))>0`);
  if(!job)return null;
  try{await checkCompanies(tx,ctx,job.companyIds);}catch(error){if(error instanceof PayrollTaxBasisError)return null;throw error;}
  const rows=await tx.execute<{companyId:string;year:number;upToMonth:number;all:boolean;employmentIds:string[]}>(sql`
   select p.company_id as "companyId",min((p.selection->>'year')::integer) as year,min((p.selection->>'upToMonth')::integer) as "upToMonth",
    bool_or(r.ref->>'selectionMode'='all') as all,
    coalesce(array_agg(e.id::uuid order by r.ord,e.ord) filter (where e.id is not null),'{}'::uuid[]) as "employmentIds"
   from bulk_job j cross join lateral jsonb_array_elements(j.result->'refs') with ordinality r(ref,ord)
   join payroll_tax_basis_preview p on p.id=(r.ref->>'previewId')::uuid and p.company_id=(r.ref->>'companyId')::uuid
    and p.tenant_id=j.tenant_id and p.created_by=j.created_by
   left join lateral jsonb_array_elements_text(case when jsonb_typeof(p.selection->'employmentIds')='array' then p.selection->'employmentIds' else '[]'::jsonb end)
    with ordinality e(id,ord) on true
   where j.id=${id}::uuid and j.kind=${KIND}
   group by p.company_id`);
  const byCompany=new Map(rows.map(row=>[row.companyId,row]));
  if(job.companyIds.some(companyId=>!byCompany.has(companyId)))return null;
  const selections=job.companyIds.map(companyId=>{const row=byCompany.get(companyId)!;
   return {companyId,year:row.year,upToMonth:row.upToMonth,employmentIds:row.all?null:[...new Set(row.employmentIds)]};});
  try{validateSelections(selections);}catch(error){if(error instanceof PayrollTaxBasisError)return null;throw error;}
  // The selected employees' name lines as the job's own previews recorded them (nothing is preloaded any more), so the
  // refreshed selection shows who is in it. One statement over the same saved previews.
  const employees=await tx.execute<TaxBasisSubject>(sql`
   select distinct on (p.company_id,x->>'id') x->>'id' as id,p.company_id as "companyId",coalesce(x->>'employeeNo','') as "employeeNo",coalesce(x->>'name','') as name
   from bulk_job j cross join lateral jsonb_array_elements(j.result->'refs') r(ref)
   join payroll_tax_basis_preview p on p.id=(r.ref->>'previewId')::uuid and p.company_id=(r.ref->>'companyId')::uuid
    and p.tenant_id=j.tenant_id and p.created_by=j.created_by
   cross join lateral jsonb_array_elements(case when jsonb_typeof(p.preview->'employees')='array' then p.preview->'employees' else '[]'::jsonb end) x
   where j.id=${id}::uuid and j.kind=${KIND} and jsonb_typeof(p.selection->'employmentIds')='array' and (p.selection->'employmentIds') @> jsonb_build_array(x->>'id')
   order by p.company_id,x->>'id'`);
  return {selections,operationKey:refreshOperationKey(id),employees:[...employees]};
 },{readOnlySnapshot:true});
}

export const taxBasisGroupJobHandler:BulkJobPreparedStepHandler<Step>={
 kind:KIND,
 mode:'per-step',
 quietNotice:()=>true,
 stepRef:step=>step.payload.companyId,
 async prepare(ctx,job){
  const input=job.input as Input|null;
  if(!input)throw unavailable();
  return withTenant(ctx,async tx=>{
   await checkCompanies(tx,ctx,job.company_ids);
   if('selections' in input){
    validateSelections(input.selections);
    if(input.selections.length!==job.company_ids.length||input.selections.some(s=>!job.company_ids.includes(s.companyId)))throw unavailable();
    const steps:{kind:'preview';payload:Step}[]=[];
    for(const selection of input.selections){
     const chunks=await planTaxBasisPreviewTx(tx,selection,TAX_BASIS_PREVIEW_CHUNK_SIZE);
     const selectionMode=selection.employmentIds===null?'all':'selected';
     for(const chunk of chunks)steps.push({kind:'preview',payload:{...chunk,selectionMode}});
    }
    return {steps};
   }
   if(!validId(input.previewJobId)||job.operation_key!==input.previewJobId)throw unavailable();
   const {rows,job:previewJob,expiresAt}=await reviewedTx(tx,ctx,input.previewJobId);
   if(new Date(job.created_at)>expiresAt||previewJob.company_ids.length!==job.company_ids.length||
      previewJob.company_ids.some(id=>!job.company_ids.includes(id)))throw unavailable();
   return {steps:rows.map(({preview})=>({kind:'confirm',payload:{
    companyId:preview.companyId,previewId:preview.previewId,previewHash:preview.previewHash,
   } satisfies PreviewRef}))};
  });
 },
 async prepareStep(ctx,job,step){
  const selection=step.payload;
  if(step.kind==='preview'&&'year' in selection){
   const {selectionMode,...criteria}=selection;
   const preview=await calculateTaxBasisPreview(ctx,criteria,{allowEmptySelection:true});
   return async tx=>{
    await saveTaxBasisPreviewTx(tx,ctx,criteria,preview);
    return {result:{companyId:preview.companyId,previewId:preview.previewId,previewHash:preview.previewHash,selectionMode} satisfies PreviewRef};
   };
  }
  if(step.kind!=='confirm'||!('previewId' in selection))throw unavailable();
  const confirm=await prepareReviewedTaxBasisConfirmation(ctx,selection,job.id);
  return async tx=>{
   const result=await confirm(tx);
   return {result:{companyId:selection.companyId,id:result.id} satisfies BatchRef};
  };
 },
 async finalize(ctx,job){
  const rows=await withTenant(ctx,async tx=>{
   await checkCompanies(tx,ctx,job.company_ids);
   return tx.execute<StepRow>(sql`
    select s.kind,s.payload->>'companyId' as "companyId",s.result as ref,s.error,s.result->>'id' as "batchId",
     s.state='applied' and s.result->>'id' is not null and not exists(
      select 1 from payroll_tax_basis_event e where e.batch_id=(s.result->>'id')::uuid
        and e.kind in ('completed','completed_with_errors','failed')
     ) as pending,s.state='failed' as failed,s.payload->>'previewId' as "previewId",
     (s.payload->>'year')::integer as year,(s.payload->>'upToMonth')::integer as "upToMonth",s.payload->>'selectionMode' as "selectionMode",
     jsonb_array_length(case when jsonb_typeof(s.payload->'employmentIds')='array' then s.payload->'employmentIds' else '[]'::jsonb end)::integer as employees
     from bulk_job_step s where s.job_id=${job.id}::uuid order by s.seq`);
  });
  const next=rows.find(row=>row.pending);
  if(next?.batchId){await continueTaxBasisBatch(ctx,next.batchId,{budgetMs:15000});return 'more';}
  // The bulk kernel removes step payloads after completion. Retain only the authorized references.
  const result:GroupResult=rows[0]?.kind==='preview'
   ?{phase:'preview',refs:rows.flatMap(row=>row.ref?[row.ref]:[])}
   :{phase:'confirmation',outcomes:rows.map(row=>({companyId:row.companyId,id:row.batchId,error:row.error}))};
  // 8a648e1b — the job's criteria and employee counts, recorded once as it finishes, for the Preview Recalculation Log.
  const summary=await withTenant(ctx,tx=>jobSummaryTx(tx,ctx,job,rows));
  return {result:{...result,summary}};
 },
};
