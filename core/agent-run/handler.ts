/** AI-native rebuild, slice S4 — the `ai_agent_run` bulk-job kind (ADR 2026-12-14, S4 addendum, section 3; build
 * adjustment 2). Finalize-driven: prepare plans no steps, and each finalize call is one bounded unit of the run
 * (core/agent-run/runner.ts). Not registered here: S7 adds the kind's row, registers this handler in the `default`
 * lane and binds the model planner. Until then no installation can enqueue a run of this kind.
 *
 * settle: a job that ended without finishing its run (failed or cancelled) ends the run with it
 * (app.ai_agent_run_settle, on the owner's connection attributed to the job, the job's tenant bound); then the run's
 * summary outcome record is written if the creator's session still resolves and it is missing. */
import type {SessionContext} from '../../db/client';
import type {BulkJobRow} from '../bulk-job';
import type {BulkJobHandler,BulkJobSettleUnit,BulkJobUnit} from '../bulk-job-worker';
import {runAgentUnit,writeRunOutcome,type AgentPlanner} from './runner';

export const AGENT_RUN_JOB_KIND='ai_agent_run' as const;

type Settled=Readonly<{runId?:string;state?:string;changed?:boolean;mandateId?:string;companyId?:string;skillKey?:string;stepsDone?:number;
 createdAt?:string;finishedAt?:string|null;agentIdentityId?:string|null;principalId?:string|null}>;

/** The kind's handler, bound to a planner. Production passes no runner options: every step runs at PHASE_ZERO_DIAL. */
export function agentRunHandler(planner:AgentPlanner):BulkJobHandler{
 const handler:BulkJobHandler={
  kind:AGENT_RUN_JOB_KIND,
  mode:'per-step',
  async prepare(){return {steps:[]};},
  async applyStepTx():Promise<never>{throw new Error('An agent run has no prepared steps.');},
  async finalize(ctx:SessionContext,job:BulkJobRow,unit:BulkJobUnit){
   const result=await runAgentUnit(ctx,{id:job.id,input:job.input},unit,planner);
   return result==='more'?'more':{result};
  },
  onFailure:()=>'fail',
  async settle(ctx:SessionContext|null,job:BulkJobRow,unit:BulkJobSettleUnit){
   if(job.state!=='failed'&&job.state!=='cancelled')return;
   const reason=job.state==='failed'?'job_failed':'job_cancelled';
   const settled=await unit.ownerTx(async owner=>{
    await owner`select set_config('app.tenant_id',${job.tenant_id},true)`;
    const [row]=await owner<{v:Settled}[]>`select app.ai_agent_run_settle(${job.id}::uuid,${job.state},${reason}) as v`;
    return row?.v??null;
   });
   if(!ctx||!settled?.changed||!settled.runId||!settled.mandateId||!settled.companyId||!settled.skillKey||!settled.agentIdentityId||!settled.principalId)return;
   await writeRunOutcome(ctx,{runId:settled.runId,mandateId:settled.mandateId,companyId:settled.companyId,principalId:settled.principalId,
    agentIdentityId:settled.agentIdentityId,skillKey:settled.skillKey},
    {kind:'summary',state:String(settled.state),reason,steps:Number(settled.stepsDone??0),startedAt:new Date(settled.createdAt??Date.now()),
     finishedAt:new Date(settled.finishedAt??Date.now())});
  },
 };
 return Object.freeze(handler);
}
