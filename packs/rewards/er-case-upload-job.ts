/** Boards 5932fc04 + 8144aa3b — the IR / ER cases upload's save, as one background job on the bulk-job kernel (ADR 0181
 * J1, default lane). Each case write also recalculates the open reviews it touches and may queue an approver notice, so
 * a 2,000-row file is never applied inside one request:
 *  - the preview stays in the request (one set-based statement, app.reward_er_case_upload_check);
 *  - Save admits this job with the same file as its source and the preview token and reason as its input;
 *  - prepare repeats the preview as the creator and refuses if the token no longer matches (the file or the cases
 *    changed); each step is one chunk of accepted rows (at most REWARD_ER_CASE_UPLOAD_CHUNK), applied in its own short
 *    transaction by app.reward_er_case_upload_apply with the projection and notices; a row that changed since is
 *    rejected again there and counted;
 *  - finalize writes the upload's one change-log row (area er_case), idempotently per job.
 * Every chunk rechecks the creator's case-list authority; the worker never adopts its queue owner's authority. */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {BulkJobHandler,BulkJobStepOutcome} from '../../core/bulk-job-worker';
import {isTransientBulkJobError} from '../../core/bulk-job-worker';
import {lockAccessConfigurationReadTx} from '../../core/access-configuration-lock';
import {withRewardsTenant} from '../../core/module-gate';
import {publicErrorMessage} from '../../lib/public-error';
import {todayInKualaLumpur} from '../../lib/hr-date';
import type {Tx} from '../../db/client';
import type {RewardErCaseUploadResult,RewardErCaseUploadRow} from './er-case-model';

export const REWARD_ER_CASE_UPLOAD_KIND='reward_er_case_upload';
/** Accepted rows per step: one step is one short transaction (the rows, their projection and notices). */
export const REWARD_ER_CASE_UPLOAD_CHUNK=50;
export type RewardErCaseUploadInput={token:string;reason:string;fileName:string};
type Step={rows:RewardErCaseUploadRow[]};
const inputSchema=z.object({token:z.string().regex(/^[0-9a-f]{64}$/),reason:z.string().trim().min(10).max(2000),fileName:z.string().max(200)}).strict();

async function authorityTx(tx:Tx){
 const [row]=await tx.execute<{allowed:boolean}>(sql`select coalesce(app.reward_er_case_allowed(),false) as allowed`);
 if(!row?.allowed)throw Error('Only Group Rewards, HR Admin and the Group ER contact can upload IR / ER cases.');
}

export const rewardErCaseUploadJobHandler:BulkJobHandler<Step>={
 kind:REWARD_ER_CASE_UPLOAD_KIND,mode:'per-step',chunkBudgetMs:200,maxStepsPerChunk:1,
 isTransient:isTransientBulkJobError,phaseOf:()=>'cases',stepRef:step=>step.payload.rows.map(r=>r.employeeCode).slice(0,3).join(', ').slice(0,200),
 async prepare(ctx,job){
  const parsed=inputSchema.safeParse(job.input);if(!parsed.success)return{refused:'The upload request is not valid.'};
  try{
   const {previewRewardErCaseUpload}=await import('./er-cases');
   const preview=await previewRewardErCaseUpload(ctx,Buffer.from(job.source_content??Buffer.alloc(0)).toString('utf8'));
   if(preview.problem||preview.token!==parsed.data.token)return{refused:'The file or the cases changed after the preview. Preview it again.'};
   const accepted:RewardErCaseUploadRow[]=preview.rows.filter(r=>r.outcome==='add'||r.outcome==='update').map(r=>({line:r.line,employeeCode:r.employeeCode,caseRef:r.caseRef,
    recordedOn:r.recordedOn,rewardYear:r.rewardYear,promotion:r.promotion,bonus:r.bonus,increment:r.increment,status:r.status,note:r.note}));
   if(!accepted.length)return{refused:'The file has no rows to add or update.'};
   const steps:{kind:string;rowNum:number;payload:Step}[]=[];
   for(let i=0;i<accepted.length;i+=REWARD_ER_CASE_UPLOAD_CHUNK)steps.push({kind:'cases',rowNum:accepted[i].line,payload:{rows:accepted.slice(i,i+REWARD_ER_CASE_UPLOAD_CHUNK)}});
   return{steps,counters:{total:accepted.length,previewRejected:preview.counts.rejected,unchanged:preview.counts.unchanged}};
  }catch(error){if(isTransientBulkJobError(error))throw error;return{refused:publicErrorMessage(error)};}
 },
 async beginChunkTx(tx,ctx){await lockAccessConfigurationReadTx(tx,ctx.tenantId);await authorityTx(tx);},
 async applyStepTx(tx,_ctx,job,step):Promise<BulkJobStepOutcome>{
  const input=inputSchema.parse(job.input);
  const [row]=await tx.execute<{value:{added:number;updated:number;rejected:number;companies:string[]}}>(sql`select app.reward_er_case_upload_apply(
   ${JSON.stringify(step.payload.rows)}::jsonb,${input.reason},${todayInKualaLumpur()}::date) as value`);
  const v=row?.value;if(!v)throw Error('The upload was not saved.');
  return{result:{companies:v.companies??[]},counters:{added:Number(v.added)||0,updated:Number(v.updated)||0,rejected:Number(v.rejected)||0}};
 },
 async finalize(ctx,job,unit){
  const input=inputSchema.parse(job.input);
  const result:RewardErCaseUploadResult={added:job.counters.added??0,updated:job.counters.updated??0,
   rejected:(job.counters.previewRejected??0)+(job.counters.rejected??0),failed:job.errors.length};
  if(result.added+result.updated>0)await withRewardsTenant(ctx,async tx=>{
   await unit.fenceTx(tx);
   const companies=await tx.execute<{id:string}>(sql`select distinct c.value as id from bulk_job_step s cross join lateral jsonb_array_elements_text(coalesce(s.result->'companies','[]'::jsonb)) c(value)
    where s.job_id=${job.id}::uuid and s.state='applied' order by 1`);
   const ids=companies.map(c=>z.uuid().parse(c.id));
   await tx.execute(sql`select app.reward_er_case_upload_logged(${job.id}::uuid,${input.reason},${input.fileName||'file'},${result.added},${result.updated},${result.rejected},
    ${ids.length?sql`ARRAY[${sql.join(ids.map(id=>sql`${id}`),sql`, `)}]::uuid[]`:sql`'{}'::uuid[]`})`);
  });
  return{result};
 },
};
