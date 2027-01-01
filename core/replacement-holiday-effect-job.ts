/** 274894d1 — what a rule for replacement public holidays would do, worked out before it is saved, on the shared bulk-job kernel (kind
 * 'replacement_holiday_effect', migration 11180, default lane).
 *
 * It only reads: the planner of the daily check answers with the rule laid over the saved ones, so the figures are the days that would be
 * assigned, moved, taken back or left to HR. Both ways to choose the rest days come from one reading of the schedules. A step takes no
 * lock, so rosters, clocking and payroll carry on. It has a result only when every employee is in it. */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {isAdmin} from '../lib/authz-model';
import {policyOn,type ReplacementPolicy} from '../lib/holiday-replacement';
import {EMPTY_EFFECT_YEAR,REPLACEMENT_REST_MODES,addEffectYears,type ReplacementEffectResult,type ReplacementEffectYears,type ReplacementRestMode,type ReplacementRuleChoice} from '../lib/replacement-holiday-rule';
import type {BulkJobRow} from './bulk-job';
import type {BulkJobHandler,BulkJobPrepared,BulkJobRefused,BulkJobStepOutcome} from './bulk-job-worker';
import {openReplacementPlannerTx,type ReplacementPlan} from './holiday-replacement-plan';
import {replacementRuleAuthorityTx,replacementRulesDigestTx} from './replacement-holiday-rule';

export const REPLACEMENT_EFFECT_JOB='replacement_holiday_effect';
/** Employees per step: read together, so a step costs the same statements for one as for all of them. */
export const REPLACEMENT_EFFECT_STEP=50;
/** The unsaved rule. */
const NEW='00000000-0000-4000-8000-000000000000';
type Input={choices:ReplacementRuleChoice};
type Step={employmentIds:string[]};
type StepResult={modes:ReplacementEffectResult['modes']};
type Plan={choice:ReplacementRuleChoice;rules:string;employees:number};
const REFUSED='The effect can no longer be worked out for this rule. Open the page and start it again.';
const label=(tx:Tx,phase:string)=>tx.execute(sql`select set_config('application_name',${`aihr-bulk:${REPLACEMENT_EFFECT_JOB}:${phase}`},true)`);
const choiceOf=(job:BulkJobRow):ReplacementRuleChoice=>{const choice=(job.input as Input|null)?.choices;if(!choice||choice.action==='off')throw new Error(REFUSED);return choice;};

/** The saved rules with the choice laid over them. */
function rulesWith(saved:readonly ReplacementPolicy[],choice:ReplacementRuleChoice,restMode:ReplacementRestMode):ReplacementPolicy[]{
 return [...saved,{id:NEW,companyId:choice.companyId,followsOrganisation:choice.action==='follow',effectiveFrom:choice.effectiveFrom,regime:'company_confirmed',confirmed:choice.action==='on',restMode,halfEligible:true,searchDays:366}];
}
type Leave=ReadonlyMap<string,readonly {from:string;to:string}[]>;
/** Requests that count working days and not public holidays: the days a new public holiday on them would change. */
async function leaveOfTx(tx:Tx,ids:readonly string[],from:string):Promise<Leave>{
 const out=new Map<string,{from:string;to:string}[]>();
 for(const row of await tx.execute<{employment_id:string;from:string;to:string}>(sql`select q.employment_id,q.start_date::text as "from",q.end_date::text as "to" from leave_request q
  join leave_type t on t.id=q.leave_type_id and t.counting='working_days' and not coalesce((t.day_type_inclusion->>'publicHoliday')::boolean,false)
  where q.employment_id=any(${`{${ids.join(',')}}`}::uuid[]) and q.status in ('pending','approved') and q.end_date>=${from}::date`)){
  const own=out.get(row.employment_id);if(own)own.push(row);else out.set(row.employment_id,[row]);
 }
 return out;
}
/** Only the public holidays this choice decides: another company's own rule, and a day before it starts, are not its effect. */
function effectOf(plans:ReadonlyMap<string,ReplacementPlan>,policies:readonly ReplacementPolicy[],choice:ReplacementRuleChoice,leave:Leave):ReplacementEffectYears{
 const out:ReplacementEffectYears={};
 for(const plan of plans.values()){
  const counted=new Set<string>();
  for(const outcome of plan.outcomes){
   const date=outcome.source.date,{status,reason,replacementDate:to}=outcome.values,from=outcome.old?.replacementDate??null;
   const decided=choice.action==='follow'?outcome.sourceCompanyId===choice.companyId&&date>=choice.effectiveFrom:policyOn(policies,date,outcome.sourceCompanyId)?.id===NEW;
   if(!decided)continue;
   const year=out[date.slice(0,4)]??={...EMPTY_EFFECT_YEAR};
   if(to){year.days++;if(!counted.has(date.slice(0,4))){counted.add(date.slice(0,4));year.employees++;}}
   if(to!==from){
    if(!to)year.takenBack++;else if(from)year.moved++;else year.given++;
    if(to&&leave.get(plan.employmentId)?.some(own=>to>=own.from&&to<=own.to))year.leave++;
   }
   if(status==='review'&&(to||reason!=='policy_unconfirmed'&&reason!=='source_unconfirmed'))year.review++;
  }
 }
 return out;
}

export const replacementEffectJobHandler:BulkJobHandler<Step>={
 kind:REPLACEMENT_EFFECT_JOB,
 mode:'per-step',
 chunkBudgetMs:100,
 maxStepsPerChunk:4,
 phaseOf:()=>'employees',
 async prepare(ctx,job):Promise<BulkJobPrepared|BulkJobRefused>{
  let choice:ReplacementRuleChoice;
  try{choice=choiceOf(job);}catch(error){return {refused:(error as Error).message};}
  if(!isAdmin(ctx))return {refused:REFUSED};
  return withTenant(ctx,async tx=>{
   await label(tx,'prepare');
   if(!await replacementRuleAuthorityTx(tx,choice.companyId))return {refused:REFUSED};
   // The employees a saved rule would queue (app.enqueue_replacement_holidays), as far as they were employed since it starts.
   const rows=await tx.execute<{id:string}>(sql`with a as materialized (select app.employment_admin_maps(true)->'a' as part)
    select e.id from employment e cross join a where e.tenant_id=${ctx.tenantId}::uuid and e.voided_at is null and e.import_pending_attempt_id is null
     and coalesce(jsonb_exists(a.part,'all') or jsonb_exists(a.part->'ids',e.company_id::text),false) and (e.terminated_on is null or e.terminated_on>=${choice.effectiveFrom}::date)
     and (${choice.companyId}::uuid is null or e.company_id=${choice.companyId}::uuid
      or exists(select 1 from assignment s where s.tenant_id=e.tenant_id and s.employment_id=e.id and s.company_id=${choice.companyId}::uuid and s.superseded_at is null))
    order by e.company_id,e.id`),ids=[...rows].map(row=>row.id);
   const steps=[];
   for(let at=0;at<ids.length;at+=REPLACEMENT_EFFECT_STEP)steps.push({kind:'employees',rowNum:null,payload:{employmentIds:ids.slice(at,at+REPLACEMENT_EFFECT_STEP)} satisfies Step});
   return {steps,plan:{choice,rules:await replacementRulesDigestTx(tx),employees:ids.length} satisfies Plan,counters:{employees:ids.length}};
  });
 },
 async applyStepTx(tx,ctx,job,step):Promise<BulkJobStepOutcome>{
  const choice=choiceOf(job),ids=step.payload.employmentIds;
  const planner=await openReplacementPlannerTx(tx,{employmentIds:ids}),leave=await leaveOfTx(tx,ids,choice.effectiveFrom),modes:StepResult['modes']={};
  for(const mode of choice.action==='follow'?['follow'] as const:REPLACEMENT_REST_MODES){
   const policies=rulesWith(planner.policies,choice,mode==='follow'?'scheduled_rest':mode);
   modes[mode]=effectOf(await planner.plan(policies),policies,choice,leave);
  }
  return {result:{modes} satisfies StepResult};
 },
 async finalize(ctx,job,unit){
  const plan=job.plan as Plan;
  return withTenant(ctx,async tx=>{
   await label(tx,'finalize');
   await unit.fenceTx(tx);
   const steps=await tx.execute<{state:string;result:StepResult|null}>(sql`select state,result from bulk_job_step where job_id=${job.id}::uuid order by seq`);
   if([...steps].some(step=>step.state!=='applied'||!step.result))throw new Error('The effect could not be worked out for every employee, so there is no result. Start it again.');
   const modes:ReplacementEffectResult['modes']={};
   for(const mode of plan.choice.action==='follow'?['follow'] as const:REPLACEMENT_REST_MODES)modes[mode]=[...steps].reduce((sum,step)=>addEffectYears(sum,step.result!.modes[mode]??{}),{} as ReplacementEffectYears);
   return {result:{choice:plan.choice,rules:plan.rules,employees:plan.employees,modes,finishedAt:new Date().toISOString()} satisfies ReplacementEffectResult};
  });
 },
};
