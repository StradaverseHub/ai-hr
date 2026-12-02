/** Board e19d105a — "Refresh from Employee Core" for a whole cycle, as one background job (ADR 0181 J1, default lane).
 *
 * The per-review refresh plan already exists (previewRewardSourceRefresh / saveRewardSourceRefresh in service.ts: names
 * only, digest-bound, leavers kept). This job runs it for every review of the cycle that has not yet opened to its
 * Company CEO, one review per step, so a large group never runs a per-company loop inside a request:
 *  - mode 'preview' records each review's plan (digest, categories and names, no pay figure) as the step result;
 *  - mode 'apply' takes exactly the reviews and digests of a completed preview by the same person and applies each
 *    one; a review whose sources or revision changed since refuses on its own step ("preview again"), the others go on.
 * Each step rechecks the creator's current authority (whole-group Group Rewards, snapshot.refresh) in its own
 * transaction. After an apply the cycle's data certification is cleared (migration 7970). */
import 'server-only';
import {sql} from 'drizzle-orm';
import {z} from 'zod';
import type {BulkJobHandler,BulkJobStepOutcome} from '../../core/bulk-job-worker';
import {isTransientBulkJobError} from '../../core/bulk-job-worker';
import {lockAccessConfigurationReadTx} from '../../core/access-configuration-lock';
import {withRewardsTenant} from '../../core/module-gate';
import {publicErrorMessage} from '../../lib/public-error';
import type {Tx} from '../../db/client';

export const REWARD_CYCLE_REFRESH_KIND='reward_cycle_refresh';
/** Names kept per category and review in a preview step (counts are always complete). */
export const REWARD_CYCLE_REFRESH_NAMES=50;
export type RewardCycleRefreshInput={cycleId:string;mode:'preview'|'apply';previewJobId?:string};
type Step={unitId:string;revision:number;asOf?:string;digest?:string};
export type RewardCycleRefreshStepResult={unitId:string;revision:number;asOf:string;digest:string;changed:number;
 counts:Record<string,number>;people:Record<string,{name:string;employeeCode:string}[]>};
const inputSchema=z.object({cycleId:z.uuid(),mode:z.enum(['preview','apply']),previewJobId:z.uuid().optional()}).strict();

export async function rewardCycleRefreshAuthorityTx(tx:Tx){
 const [row]=await tx.execute<{allowed:boolean}>(sql`select app.principal_snapshot_current() and app.reward_not_viewing_as() and coalesce(app.reward_cycle_readiness_allowed(),false) as allowed`);
 if(!row?.allowed)throw Error('Group Rewards with whole-group configuration authority is required to refresh the cycle.');
}
/** The reviews a cycle refresh covers: live annual reviews of the cycle not yet open to their Company CEO. */
export async function rewardCycleRefreshUnitsTx(tx:Tx,cycleId:string){
 return[...await tx.execute<{unitId:string;revision:number}>(sql`select u.id as "unitId",u.revision from reward_unit u
  left join reward_governance g on g.unit_id=u.id and g.tenant_id=u.tenant_id
  where u.tenant_id=app.current_tenant_id() and u.cycle_id=${cycleId}::uuid and u.kind='annual' and u.deleted_at is null and u.status='draft'
   and u.preparation_required and coalesce(g.state->'preparation'->>'state','preparing')<>'released'
   and not exists(select 1 from reward_uploaded_review x where x.unit_id=u.id and x.tenant_id=u.tenant_id)
   -- 44c00a5d: or the whole-group full set-up authority, which refreshes a review without a seat (migration 8080).
   and ((select coalesce(app.reward_full_config_admin(),false)) or 'gr' in (select app.reward_roles(u.id)))
  order by u.id`)];
}
/** The completed preview an apply takes its plan from: the creator's own job (row-level security), same cycle. */
export async function rewardCycleRefreshPreviewStepsTx(tx:Tx,previewJobId:string,cycleId:string){
 const [job]=await tx.execute<{state:string;input:RewardCycleRefreshInput}>(sql`select state,input from bulk_job where id=${previewJobId}::uuid and kind=${REWARD_CYCLE_REFRESH_KIND}`);
 if(!job||job.state!=='completed'||job.input.mode!=='preview'||job.input.cycleId!==cycleId)return null;
 const steps=await tx.execute<{state:string;result:RewardCycleRefreshStepResult|null;error:string|null}>(sql`select state,result,error from bulk_job_step where job_id=${previewJobId}::uuid order by seq`);
 return steps.map(step=>({state:step.state,result:step.result,error:step.error}));
}

export const rewardCycleRefreshJobHandler:BulkJobHandler<Step>={
 kind:REWARD_CYCLE_REFRESH_KIND,mode:'per-step',chunkBudgetMs:200,maxStepsPerChunk:1,
 isTransient:isTransientBulkJobError,phaseOf:()=>'reviews',stepRef:step=>step.payload.unitId,
 async prepare(ctx,job){
  const parsed=inputSchema.safeParse(job.input);if(!parsed.success)return{refused:'The refresh request is not valid.'};
  const input=parsed.data;
  try{
   return await withRewardsTenant(ctx,async tx=>{
    await rewardCycleRefreshAuthorityTx(tx);
    if(input.mode==='preview'){
     const units=await rewardCycleRefreshUnitsTx(tx,input.cycleId);
     return{steps:units.map((u,i)=>({kind:'preview',rowNum:i+1,payload:{unitId:u.unitId,revision:u.revision}})),counters:{total:units.length},plan:{cycleId:input.cycleId,mode:input.mode}};
    }
    if(!input.previewJobId)return{refused:'Preview the refresh before applying it.'};
    const steps=await rewardCycleRefreshPreviewStepsTx(tx,input.previewJobId,input.cycleId);
    if(!steps)return{refused:'Preview the refresh again before applying it.'};
    const changed=steps.flatMap(step=>step.state==='applied'&&step.result&&step.result.changed>0?[step.result]:[]);
    return{steps:changed.map((r,i)=>({kind:'apply',rowNum:i+1,payload:{unitId:r.unitId,revision:r.revision,asOf:r.asOf,digest:r.digest}})),counters:{total:changed.length},plan:{cycleId:input.cycleId,mode:input.mode,previewJobId:input.previewJobId}};
   });
  }catch(error){if(isTransientBulkJobError(error))throw error;return{refused:publicErrorMessage(error)};}
 },
 async beginChunkTx(tx,ctx){await lockAccessConfigurationReadTx(tx,ctx.tenantId);await rewardCycleRefreshAuthorityTx(tx);},
 async applyStepTx(tx,ctx,_job,step):Promise<BulkJobStepOutcome>{
  const {previewRewardSourceRefreshTx,saveRewardSourceRefreshTx}=await import('./service');
  const p=step.payload;
  if(step.kind==='preview'){
   const preview=await previewRewardSourceRefreshTx(tx,ctx,p.unitId,p.revision);
   const counts=Object.fromEntries(Object.entries(preview.people).map(([k,v])=>[k,v.length]));
   const changed=new Set(Object.values(preview.people).flat().map(person=>person.employmentId)).size;
   const people=Object.fromEntries(Object.entries(preview.people).map(([k,v])=>[k,v.slice(0,REWARD_CYCLE_REFRESH_NAMES).map(x=>({name:x.name,employeeCode:x.employeeCode}))]));
   const result:RewardCycleRefreshStepResult={unitId:p.unitId,revision:p.revision,asOf:preview.asOf,digest:preview.digest,changed,counts,people};
   return{result,counters:{reviewed:1,...(changed?{withChanges:1}:{})}};
  }
  if(!p.asOf||!p.digest)throw Error('Preview the refresh again before applying it.');
  const applied=await saveRewardSourceRefreshTx(tx,ctx,p.unitId,p.revision,p.asOf,p.digest);
  return{result:{unitId:p.unitId,changed:applied.changed},counters:{applied:1}};
 },
 async finalize(ctx,job){
  const plan=job.plan as {cycleId:string;mode:'preview'|'apply'};
  if(plan.mode==='apply'&&(job.counters.applied??0)>0)await withRewardsTenant(ctx,tx=>tx.execute(sql`select app.reward_data_certification_clear(${plan.cycleId}::uuid)`));
  return{result:{cycleId:plan.cycleId,mode:plan.mode,reviews:job.steps_total,withChanges:job.counters.withChanges??0,applied:job.counters.applied??0,failed:job.errors.length}};
 },
 // The creator watches the job on the Data Centre page; a preview never needs a bell line.
 quietNotice:job=>(job.input as RewardCycleRefreshInput|null)?.mode==='preview',
};

/** Structural check used by the page: a step result as recorded by the preview step. */
export function isRewardCycleRefreshStepResult(value:unknown):value is RewardCycleRefreshStepResult{
 return!!value&&typeof value==='object'&&typeof (value as {unitId?:unknown}).unitId==='string'&&typeof (value as {digest?:unknown}).digest==='string';
}
