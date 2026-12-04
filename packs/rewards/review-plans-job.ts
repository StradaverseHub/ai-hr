/** One company per fenced worker transaction; a crash cannot duplicate a review or its checkpoint. */
import 'server-only';
import {sql} from 'drizzle-orm';
import type {BulkJobHandler,BulkJobStepOutcome} from '../../core/bulk-job-worker';
import {lockAccessConfigurationReadTx} from '../../core/access-configuration-lock';
import {withTenant} from '../../db/client';
import {appendEvent,actorOf} from '../../db/events';
import {policySchema} from './model';
import {setupReadTenant} from './setup-data';
import {recordRewardConfigChangeTx,rewardConfigSummary} from './config-change';
import {REWARD_PLAN_REVIEWS_JOB} from './review-plans';
import type {RewardReviewPlanRow} from './review-plans-model';
type ReviewStep={companyId:string;year:number};
export const rewardPlanReviewsJobHandler:BulkJobHandler<ReviewStep>={
 kind:REWARD_PLAN_REVIEWS_JOB,mode:'per-step',chunkBudgetMs:100,maxStepsPerChunk:1,
 stepRef:step=>step.payload.companyId,phaseOf:()=>'companies',
 async prepare(ctx,job){const input=job.input as {year:number;companyIds:string[]};const rows=await setupReadTenant(ctx,async tx=>{const[r]=await tx.execute<{rows:RewardReviewPlanRow[]}>(sql`select app.reward_review_plan_selected(${input.year},${JSON.stringify(input.companyIds)}::jsonb) as rows`);return r.rows;});return{steps:rows.map((r,i)=>({kind:'company',rowNum:i+1,payload:{companyId:r.companyId,year:input.year}})),counters:{total:rows.length},plan:{year:input.year}};},
 async beginChunkTx(tx,ctx){await lockAccessConfigurationReadTx(tx,ctx.tenantId);},
 async applyStepTx(tx,ctx,_job,step):Promise<BulkJobStepOutcome>{const p=step.payload;const [r]=await tx.execute<{rows:RewardReviewPlanRow[]}>(sql`select app.reward_review_plan_selected(${p.year},${JSON.stringify([p.companyId])}::jsonb) as rows`);const row=r.rows[0];if(!row)throw Error('Company is no longer available.');
  // The native owner rechecks current creation authority and all plan/own-pay conditions, never the stored admission.
  // 9f987772: Group Rewards create seated; CTRO and HR Admin with Full on the plan page create without a seat.
  const [authority]=await tx.execute<{allowed:boolean;seated:boolean}>(sql`select app.reward_config_review_creation_allowed(${p.companyId}::uuid) as allowed,coalesce(app.reward_setup_allowed(${p.companyId}::uuid,'manage'),false) as seated`);if(!authority?.allowed)throw Error('Rewards review creation authority is required.');
  if(row.reviewUnitId)return{result:{unitId:row.reviewUnitId,skipped:'already-reviewed'},counters:{skipped:1}};
  // The viewer's own row: a creator without a seat sees 'own-pay' or 'no-group-rewards' instead of 'ready'.
  if(row.status==='own-pay'||row.status==='no-group-rewards'||row.status==='uploaded-group-rewards')return{result:{skipped:row.status},counters:{skipped:1}};
  if(row.planType==='no_awards'||row.status!=='ready'||!row.planVersionId||!row.businessUnitId)return{result:{skipped:'not-ready'},counters:{skipped:1}};
  // Uploaded awards keep their Group Rewards uploader (app.reward_create_uploaded_unit is purpose-owned and seats them).
  if(row.planType==='uploaded'&&!authority.seated)return{result:{skipped:'uploaded-group-rewards'},counters:{skipped:1}};
  await tx.execute(sql`select app.reward_review_plan_activate(${p.year},${p.companyId}::uuid)`);
  let unitId:string;
  if(row.planType==='uploaded'){
   const [settings]=await tx.execute<{settings:Record<string,unknown>;snapshotDate:string}>(sql`select settings,settings->>'snapshotDate' as "snapshotDate" from reward_plan_year where tenant_id=app.current_tenant_id() and year=${p.year}`);
   // Board 3ce28eef: the review joins the reward year's cycle (app.reward_year_cycle_id, 8170); NULL before the year has one.
   const {snapshotDate:_snapshot,...policySettings}=settings.settings;const policy=policySchema.parse({...policySettings,year:p.year});
   const [created]=await tx.execute<{id:string}>(sql`select app.reward_create_uploaded_unit(${p.companyId}::uuid,${row.businessUnitId}::uuid,app.reward_year_cycle_id(${p.year}),${p.year},${settings.snapshotDate}::date,${JSON.stringify(policy)}::jsonb,${'Rewards '+p.year}) as id`);unitId=created.id;
  }else{const [created]=await tx.execute<{id:string}>(sql`select app.reward_config_create_planned_unit(${row.planVersionId}::uuid,${p.companyId}::uuid,${row.businessUnitId}::uuid) as id`);unitId=created.id;
   // The same completion as createRewardUnitTx, in this step's transaction: confidentiality floors, OneHR results,
   // architecture, governance with its projection, PAT basis and digest, and the reward-unit.created stamp. The uploaded
   // branch above needs none: app.reward_create_uploaded_unit snapshots its roster with floors in SQL, exactly as the
   // Uploaded awards page (createUploadedRewards) has always called it.
   const {completePlannedRewardUnitTx}=await import('./service');await completePlannedRewardUnitTx(tx,ctx,unitId);}
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'reward-plan',aggregateId:row.planVersionId,eventType:'reward-plan.review-created',actor:actorOf(ctx),payload:{year:p.year,companyId:p.companyId,unitId,planType:row.planType,seated:authority.seated}});
  return{result:{unitId,companyId:p.companyId,company:row.company,seated:authority.seated},counters:{created:1}};
 },
 /** 9f987772: reviews created without a seat (CTRO or HR Admin) are written to the change log and told to the
  *  co-administrators, Group Rewards included, once per run: one row and one rewards-config.changed notice for all the
  *  run's companies, recorded once (the plan flag, in the same fenced transaction) however often finalize runs. */
 async finalize(ctx,job,unit){
  const year=(job.plan as {year:number}).year;
  if((job.counters.created??0)>0&&!(job.plan as {noticeRecorded?:boolean}|null)?.noticeRecorded)await withTenant(ctx,async tx=>{
   await unit.fenceTx(tx);
   const [fresh]=await tx.execute<{recorded:boolean}>(sql`select coalesce((plan->>'noticeRecorded')::boolean,false) as recorded from bulk_job where id=${job.id}::uuid`);
   if(fresh?.recorded)return;
   const created=await tx.execute<{companyId:string;company:string;unitId:string}>(sql`select result->>'companyId' as "companyId",result->>'company' as company,result->>'unitId' as "unitId"
    from bulk_job_step where job_id=${job.id}::uuid and state='applied' and result ? 'unitId' and not result ? 'skipped' and result->>'seated'='false'
     and app.reward_config_editor((result->>'companyId')::uuid) order by seq`);
   if(created.length){
    const itemLabel=`Review Plans ${year}`;
    await recordRewardConfigChangeTx(tx,ctx,{area:'plan',action:'reviews-created',itemId:null,itemLabel,companyIds:created.map(c=>c.companyId),
     reason:'Reviews created from the active plans; set-up waiting for Group Rewards',
     summary:rewardConfigSummary({area:'plan',itemLabel,lines:created.map(c=>({key:c.companyId,label:c.company,before:null,after:'Review created, set-up waiting'}))})});
   }
   await unit.set(tx,{planMerge:{noticeRecorded:true}});
  });
  return{result:{year,created:job.counters.created??0,skipped:job.counters.skipped??0,failed:job.errors.length}};
 },
};
