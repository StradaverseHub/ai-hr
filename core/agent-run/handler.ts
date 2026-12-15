/** AI-native rebuild, slice S4 — the `ai_agent_run` bulk-job kind (ADR 2026-12-14, S4 addendum, section 3; build
 * adjustment 2). Finalize-driven: prepare plans no steps, and each finalize call is one bounded unit of the run
 * (core/agent-run/runner.ts). Slice S7: 9540 adds the kind's row, and core/bulk-job-handlers.ts registers this handler,
 * bound to plannerRouter with the gateway's model planner (./planner-gateway.ts), in the `default` lane
 * (core/bulk-job-lanes.ts). No completion notice: Today shows the run (quietNotice).
 *
 * settle, for every job that ends (completed, failed or cancelled): a run the job left running ends with it
 * (app.ai_agent_run_settle, on the owner's connection attributed to the job, the job's tenant bound), and the definer
 * reports what of the ended run's outcome records is missing: its summary, and the card or committed change of a step
 * whose worker was lost before writing its record. Each is written, once, if the creator's session still resolves
 * (writeRunOutcome checks again under its per-mandate lock). An erased run asks for none.
 *
 * Slice S7: the handler takes a planner (tests) or a factory. plannerRouter is the production factory: the goal's planner
 * kind picks the fixed procedure planner (no model, no spend) or the model planner its caller supplies; without one, a
 * `model` run is refused `planner_unreviewed`. */
import type {SessionContext} from '../../db/client';
import type {BulkJobRow} from '../bulk-job';
import type {BulkJobHandler,BulkJobSettleUnit,BulkJobUnit} from '../bulk-job-worker';
import {PlannerRefused} from './planner-contract';
import {procedurePlanner} from './procedure-planner';
import {runAgentUnit,writeRunOutcome,type AgentPlanner,type AgentPlannerFactory} from './runner';

export const AGENT_RUN_JOB_KIND='ai_agent_run' as const;

type Missing=Readonly<{kind?:unknown;reviewId?:unknown;contract?:unknown;receiptKind?:unknown;at?:unknown}>;
type Settled=Readonly<{runId?:string;state?:string;reason?:string|null;changed?:boolean;ended?:boolean;mandateId?:string;companyId?:string;
 skillKey?:string;stepsDone?:number;createdAt?:string;finishedAt?:string|null;agentIdentityId?:string|null;principalId?:string|null;
 summaryMissing?:boolean;missing?:readonly Missing[]}>;

/** A planner that refuses every step: a `model` run with no model planner bound. */
const UNREVIEWED:AgentPlanner=Object.freeze({async next():Promise<never>{throw new PlannerRefused('planner_unreviewed');}});

/** The production factory: `procedure` runs the fixed procedure planner; `model` runs `modelPlannerFor`'s planner, built
 * for the unit with the narrowed grantor, or, with none given, a planner that refuses (`planner_unreviewed`). */
export function plannerRouter(options:{modelPlannerFor?:(scope:Readonly<{ctx:SessionContext;runId:string;companyId:string}>)=>AgentPlanner}):AgentPlannerFactory{
 const model=options.modelPlannerFor;
 return scope=>{
  if(scope.planner==='procedure')return procedurePlanner();
  if(scope.planner==='model')return model?model(Object.freeze({ctx:scope.ctx,runId:scope.runId,companyId:scope.companyId})):UNREVIEWED;
  return UNREVIEWED;
 };
}

/** The kind's handler, bound to a planner or a planner factory (plannerRouter in production). Production passes no
 * runner options: every step runs at PHASE_ZERO_DIAL. */
export function agentRunHandler(planner:AgentPlanner|AgentPlannerFactory):BulkJobHandler{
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
  // S7 addendum (Handler): the kind has no completion notice; the run, its card and its outcome are on Today.
  quietNotice:()=>true,
  async settle(ctx:SessionContext|null,job:BulkJobRow,unit:BulkJobSettleUnit){
   if(job.state!=='completed'&&job.state!=='failed'&&job.state!=='cancelled')return;
   const reason=job.state==='failed'?'job_failed':job.state==='cancelled'?'job_cancelled':null;
   const settled=await unit.ownerTx(async owner=>{
    await owner`select set_config('app.tenant_id',${job.tenant_id},true)`;
    const [row]=await owner<{v:Settled}[]>`select app.ai_agent_run_settle(${job.id}::uuid,${job.state},${reason}) as v`;
    return row?.v??null;
   });
   if(!ctx||!settled?.ended||!settled.runId||!settled.mandateId||!settled.companyId||!settled.skillKey||!settled.agentIdentityId||!settled.principalId)return;
   const claim={runId:settled.runId,mandateId:settled.mandateId,companyId:settled.companyId,principalId:settled.principalId,
    agentIdentityId:settled.agentIdentityId,skillKey:settled.skillKey};
   const finishedAt=new Date(settled.finishedAt??Date.now());
   for(const lost of settled.missing??[]){
    const kind=lost.kind==='card'?'card' as const:lost.kind==='change'?'change' as const:null;
    if(!kind||typeof lost.reviewId!=='string'||typeof lost.contract!=='string')continue;
    const at=typeof lost.at==='string'?new Date(lost.at):finishedAt;
    await writeRunOutcome(ctx,claim,{kind,reviewId:lost.reviewId,contract:lost.contract,
     receiptKind:typeof lost.receiptKind==='string'?lost.receiptKind:null,startedAt:at,finishedAt:at});
   }
   if(settled.summaryMissing===true)
    await writeRunOutcome(ctx,claim,{kind:'summary',state:String(settled.state),reason:settled.reason??null,steps:Number(settled.stepsDone??0),
     startedAt:new Date(settled.createdAt??Date.now()),finishedAt});
  },
 };
 return Object.freeze(handler);
}
