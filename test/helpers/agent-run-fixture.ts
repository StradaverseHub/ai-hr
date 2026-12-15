/** Fixtures for slice S4 (core/agent-run, migration 9520): the `ai_agent_run` kind's row, the agent job type, a named
 * agent and an agent mandate, and a real acting step inside a real bulk job's finalize unit. Fictional people only.
 *
 * 9540 (S7) adds the `bulk_job_kind` row for the kind, so installAgentRunKind only checks it is there as the migration
 * wrote it. Everything else goes through the real definers: a run is admitted by
 * its grantor (app.ai_agent_run_admit), claimed by its job under the job's lease (app.ai_agent_run_claim), and a step
 * acts only after app.ai_agent_step_begin in its own transaction. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type Grant,type SessionContext,type Tx} from '../../db/client';
import type {BulkJobRow} from '../../core/bulk-job';
import {runBulkJobTick,type BulkJobHandler,type BulkJobUnit} from '../../core/bulk-job-worker';
import {admitAgentRun,type AgentRunAdmission,type AgentRunAdmitted} from '../../core/agent-run/admit';
import type {PlannerKind,StoredGoal} from '../../core/agent-run/planner-contract';
import {AgentStepRefused,narrowedContext} from '../../core/agent-run/runner';
import {CHANGE_REVIEW_ACTING_WRITERS} from '../../core/checkpoint/record';
import {ChangeGuardRefusal,type ChangePathServer,type ChangeRun} from '../../core/checkpoint/path';
import type {MandateAct} from '../../core/checkpoint/contract-path';
import {owner,type Base} from '../harness';

export const AGENT_RUN_KIND='ai_agent_run';
/** The kind's row as 9540 adds it: no exclusivity (the claim definer keeps two runners off one run). Writes nothing;
 * throws when the row is missing or differs, so a test never runs against a kind the migration did not install. */
export async function installAgentRunKind():Promise<void>{
 const rows=await owner.client<{scope_kind:string|null;exclusive:string;shape:boolean;input_max_bytes:number;finalize_owner:boolean}[]>`
  select scope_kind,exclusive,input_shape='{"runId":"string","companyId":"string"}'::jsonb as shape,input_max_bytes,finalize_owner
  from public.bulk_job_kind where kind=${AGENT_RUN_KIND}`;
 const row=rows[0];
 const actual=row?[row.scope_kind,row.exclusive,row.shape,Number(row.input_max_bytes),row.finalize_owner]:null;
 if(JSON.stringify(actual)!==JSON.stringify([null,'none',true,1024,false]))
  throw new Error(`bulk_job_kind ${AGENT_RUN_KIND} is not the row 9540 installs: ${JSON.stringify(actual)}`);
}
/** One owner transaction with the tenant bound (the control tables' triggers read it). */
async function asOwner<T>(tenantId:string,fn:(tx:typeof owner.client)=>Promise<T>):Promise<T>{
 return owner.client.begin(async tx=>{
  await tx`select set_config('app.tenant_id',${tenantId},true)`;
  return fn(tx as unknown as typeof owner.client);
 }) as unknown as Promise<T>;
}
export type AgentCaps=Readonly<{runsPerDay?:number;stepsPerRun?:number;changesPerDay?:number;enabled?:boolean}>;
/** The tenant's agent job type, enabled (or not) with its caps. */
export async function enableAgentSkill(base:Base,caps:AgentCaps={}):Promise<void>{
 await asOwner(base.tenantId,tx=>tx`insert into public.teras_mandate_job_type_enablement(tenant_id,job_type,enabled,max_validity_days,
   max_runs_per_day,max_steps_per_run,max_changes_per_day,changed_by_user_id)
  values(${base.tenantId}::uuid,'agent_skill',${caps.enabled??true},90,${caps.runsPerDay??24},${caps.stepsPerRun??8},${caps.changesPerDay??20},
   ${base.adminUserId}::uuid)
  on conflict(tenant_id,job_type) do update set enabled=excluded.enabled,max_runs_per_day=excluded.max_runs_per_day,
   max_steps_per_run=excluded.max_steps_per_run,max_changes_per_day=excluded.max_changes_per_day,changed_by_user_id=excluded.changed_by_user_id`);
}
/** The tenant's agent principal (the outcome records' author). */
export async function ensureAgentPrincipal(tenantId:string):Promise<string>{
 const [row]=await owner.client`insert into app.ai_agent_principal(tenant_id) values(${tenantId}::uuid)
  on conflict(tenant_id) do update set tenant_id=excluded.tenant_id returning id`;
 return String(row.id);
}
/** A named agent, as the owner would seed it in a test (the real path is createAgent by a group administrator). */
export async function seedAgent(base:Base,key='leave'):Promise<string>{
 const [row]=await asOwner(base.tenantId,tx=>tx`insert into app.ai_agent(tenant_id,agent_key,created_by_user_id)
  values(${base.tenantId}::uuid,${key},${base.adminUserId}::uuid) returning id`);
 return String(row.id);
}
export type SeededMandate=Readonly<{agentId:string;grantorUserId:string;grantorPersonId:string;companyIds:readonly string[];
 contracts:readonly string[];skills?:readonly string[];limits?:Readonly<Record<string,number>>}>;
/** An agent mandate written by the owner, for a contract only a test registers (the real path, grantAgentMandate,
 * freezes registered contracts from the grantor's catalogue). One active helper per person per agent (9540): as the
 * grant does, the grantor's previous unrevoked mandate for the agent is revoked first, as the grantor, in the same
 * transaction (its open runs end refused mandate_ended). */
export async function seedAgentMandate(base:Base,m:SeededMandate):Promise<string>{
 const limits=m.limits??{changesPerDay:20,changesPerRun:3,runsPerDay:10,stepsPerRun:8};
 const [row]=await asOwner(base.tenantId,async tx=>{
  await tx`update public.teras_mandate set revoked_at=now(),revoked_by_user_id=grantor_user_id,revoked_by='grantor'
   where tenant_id=${base.tenantId}::uuid and job_type='agent_skill' and grantor_user_id=${m.grantorUserId}::uuid
    and agent_id=${m.agentId}::uuid and revoked_at is null`;
  return tx`insert into public.teras_mandate(tenant_id,job_type,grantor_user_id,grantor_person_id,scope,
    limits,schedule,notify,valid_from,valid_until,agent_id,company_ids,contracts)
   values(${base.tenantId}::uuid,'agent_skill',${m.grantorUserId}::uuid,${m.grantorPersonId}::uuid,
    ${JSON.stringify({skills:m.skills??['leave.apply_for_me']})}::jsonb,${JSON.stringify(limits)}::jsonb,'{}'::jsonb,'each_action',
    now()-interval '1 hour',now()+interval '30 days',${m.agentId}::uuid,${`{${m.companyIds.join(',')}}`}::uuid[],${`{${m.contracts.join(',')}}`}::text[])
   returning id`;
 });
 return String(row.id);
}

/** What an acting step's work receives: the grantor narrowed to the run's company, the run's step, its act (fence and
 * step guard) and the mandate run as the change path names it. */
export type ActingStep=Readonly<{ctx:SessionContext;runId:string;step:number;act:MandateAct;unit:BulkJobUnit;
 run:(mandate?:'covers'|'outside'|'ended',dial?:'ask_first'|'do_and_tell'|'suggest')=>Extract<ChangeRun,{kind:'mandate'}>;
 /** The run leaves the worker after the work: waiting on a card (awaiting_human) or ended. Default: waits on the card
  * the work returned, if any, else completed. */
 finish(state:'awaiting_human'|'completed'|'refused',reason:string|null,reviewId:string|null):Promise<void>}>;
type Claim=Readonly<{refused?:string;mandateId:string;grants:readonly Grant[];personId:string|null;steps:readonly unknown[]}>;

/** A mandate run's server for a test owner, through the acting record writers: fence, step guard, then the knobs. */
export function actingServer(act:MandateAct,o:Readonly<{mandate:()=>'covers'|'outside'|'ended';guardFails?:()=>boolean}>):ChangePathServer{
 return Object.freeze({
  fenceTx:act.fenceTx,
  async guardTx(tx:Tx,ctx:SessionContext){
   await act.fenceTx(tx);
   await act.stepTx(tx,ctx);
   if(o.guardFails?.())throw new ChangeGuardRefusal('not_allowed');
  },
  mandateTx:async()=>o.mandate(),
  records:CHANGE_REVIEW_ACTING_WRITERS,
 });
}

/** Tick the kernel until the job is terminal and settled (bounded). */
export async function driveJob(jobId:string,handlers:readonly BulkJobHandler[],max=400):Promise<string>{
 for(let i=0;i<max;i++){
  const [row]=await owner.client<{state:string;notified:boolean}[]>`select state,notified_at is not null as notified from bulk_job where id=${jobId}::uuid`;
  if(['completed','failed','cancelled'].includes(row.state)&&row.notified)return row.state;
  if(!await runBulkJobTick(owner.client,{handlers}))await new Promise(resolve=>setTimeout(resolve,40));
 }
 throw new Error('agent run job did not finish');
}

/** Admits a run of `mandateId` by its grantor, then runs `work` as step 1 ('run' of `contract`) inside the run's real
 * bulk job: the claim under the job's lease, the step planned, and `act` making a transaction act for the agent. */
export async function inActingStep<T>(grantor:SessionContext,o:Readonly<{mandateId:string;companyId:string;contract:string;skill?:string}>,
 work:(step:ActingStep)=>Promise<T>):Promise<Readonly<{result:T;runId:string;jobId:string;jobState:string}>>{
 const admitted=await admitAgentRun(grantor,{mandateId:o.mandateId,companyId:o.companyId,skill:o.skill??'leave.apply_for_me',trigger:'now',operationKey:randomUUID()});
 let outcome:{value:T}|{error:unknown}|null=null;
 const handler:BulkJobHandler={
  kind:AGENT_RUN_KIND,mode:'per-step',
  async prepare(){return {steps:[]};},
  async applyStepTx():Promise<never>{throw new Error('no steps');},
  onFailure:()=>'fail',
  async finalize(ctx:SessionContext,job:BulkJobRow,unit:BulkJobUnit){
   // A lease lost inside the work hands the job to a later tick: the work ran once, and never runs again.
   if(outcome)return {result:{fixture:true}};
   try{
    const claim=await withTenant(ctx,async tx=>{
     await unit.fenceTx(tx);
     const [row]=await tx.execute<{v:Claim}>(sql`select app.ai_agent_run_claim(${admitted.runId}::uuid,${job.id}::uuid) as v`);
     return row.v;
    });
    if(claim.refused)throw new Error('claim refused: '+claim.refused);
    const narrowed=narrowedContext(ctx,claim.grants,claim.personId);
    const fenced=<R>(fn:(tx:Tx)=>Promise<R>)=>withTenant(narrowed,async tx=>{await unit.fenceTx(tx);return fn(tx);});
    const planned=await fenced(async tx=>(await tx.execute<{v:{planned?:boolean;refused?:string}}>(sql`select app.ai_agent_step_plan(${admitted.runId}::uuid,1,'run',
     ${o.contract},${'f'.repeat(64)},null,false) as v`))[0].v);
    if(!planned.planned)throw new Error('step not planned: '+JSON.stringify(planned));
    const act:MandateAct=Object.freeze({fenceTx:unit.fenceTx,async stepTx(tx:Tx){
     const [row]=await tx.execute<{v:{refused?:string}|null}>(sql`select app.ai_agent_step_begin(${admitted.runId}::uuid,1) as v`);
     if(!row?.v||typeof row.v.refused==='string')throw new AgentStepRefused(row?.v?.refused??'unavailable');
    }});
    let finished=false;
    const finish=async(state:'awaiting_human'|'completed'|'refused',reason:string|null,reviewId:string|null)=>{
     finished=true;
     await fenced(tx=>tx.execute(sql`select app.ai_agent_run_finish(${admitted.runId}::uuid,${state},${reason},${reviewId}::uuid)`));
    };
    const value=await work(Object.freeze({ctx:narrowed,runId:admitted.runId,step:1,act,unit,finish,
     run:(mandate:'covers'|'outside'|'ended'='covers',dial:'ask_first'|'do_and_tell'|'suggest'='ask_first')=>Object.freeze({kind:'mandate' as const,
      runId:admitted.runId,step:1,dial,outsideText:false,mandateId:claim.mandateId,mandate})}));
    if(!finished)await finish('completed',null,null);
    outcome={value};
   }catch(error){outcome={error};}
   return {result:{fixture:true}};
  },
 };
 const jobState=await driveJob(admitted.jobId,[handler]);
 if(!outcome)throw new Error('the acting step never ran (job '+jobState+')');
 const done=outcome as {value:T}|{error:unknown};
 if('error' in done)throw done.error;
 return Object.freeze({result:done.value,runId:admitted.runId,jobId:admitted.jobId,jobState});
}

/** Slice S7: a run's goal, written by its grantor as the start service does at admission (app.ai_agent_run_goal_put,
 * 9540), in a transaction of its own while the run is still proposed. */
export async function putAgentRunGoal(grantor:SessionContext,runId:string,goal:StoredGoal,planner:PlannerKind='procedure'):Promise<void>{
 await withTenant(grantor,tx=>tx.execute(sql`select app.ai_agent_run_goal_put(${runId}::uuid,${JSON.stringify(goal)}::jsonb,${planner})`));
}
/** Admits a run and writes its goal in the admission's own transaction, through admitAgentRun's hook, as the start
 * service does (core/agent-run/start.ts): a goal the definer refuses rolls the admission back, so no run and no queued
 * job is left. An admission that found its run already admitted writes none (it has one). */
export async function admitAgentRunWithGoal(grantor:SessionContext,admission:AgentRunAdmission,goal:StoredGoal,
 planner:PlannerKind='procedure'):Promise<AgentRunAdmitted>{
 return admitAgentRun(grantor,admission,async(tx,run)=>{
  if(!run.existing)await tx.execute(sql`select app.ai_agent_run_goal_put(${run.runId}::uuid,${JSON.stringify(goal)}::jsonb,${planner})`);
 });
}
