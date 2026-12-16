/** AI-native rebuild, slice S7 — the production model client of the agent planner
 * (docs/adr/2026-12-14-ai-native-rebuild.md, S7 addendum, section 3, and section 14, revisions 2 and 3).
 *
 * Every call goes through the shared gateway, under the run's narrowed grantor session, as core/module-agent-releases.ts
 * does for its candidates:
 *  - the configuration is the governed one resolved for `agent_skill_planning` (core/ai-config.ts), so the feature's
 *    AI Centre switch, the company's and the grantor's own allowances (question 13), concurrency and any USD cap apply;
 *  - it is bound to the strict spend root `kind:'agent'` rooted at the run id: the database accepts that root only for a
 *    running agent run of the tenant whose grantor is the caller (9540 `app._ai_optional_root_allowed`);
 *  - one more admission check per call, in the admission transaction: the run is not stopped (app.ai_agent_run_stopped);
 *  - each call is prepared under the contract `agent_planner_step_v1` (lib/ai/agent-planner-policy.ts) with the step's
 *    planner source, conversed and disposed. The prepared conversation must be exactly the request the planner built.
 * The contract has no approval record, so the gateway refuses every send before admission (AiPrivacyGateError
 * 'unreviewed'). Phase 0 shipped with main's provider-data generator, so this file is not yet a root of the
 * provider-data closure (scripts/ai-provider-data-source-manifest.mjs); the controller change that adds it lands on main
 * after phase 0, and before any record for agent_planner_step_v1 may be created.
 *
 * Errors, as the runner maps them (S7 addendum section 3): 'unreviewed' -> PlannerRefused('planner_unreviewed'); an AI
 * Centre stop or a paused feature -> PlannerRefused('ai_stopped'); a daily, monthly or concurrency limit ->
 * PlannerRefused('spend_limit'); any other privacy refusal, no provider configured, or a session wider than the run's
 * company -> PlannerUnavailable. A provider failure passes on, and the model planner tries the call once more before
 * PlannerUnavailable. Touches nothing in core/teras-wiring or core/harness but a type import of the ModelClient port, through
 * the wiring's harness bridge (core/teras-wiring/harness-bridge.ts). */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {converse} from '../../lib/ai';
import {AGENT_PLANNER_CONTRACT} from '../../lib/ai/agent-planner-policy';
import type {AiFeatureId} from '../../lib/ai/features';
import {AiPrivacyGateError} from '../../lib/ai/provider-privacy-error';
import {AiAllowanceError,type ConverseArgs,type ConverseResult} from '../../lib/ai/types';
import {resolveActiveAiConfig} from '../ai-config';
import {bindStrictAiSpendRoot,preparePrivateAiTask,withAiAdmissionCheck} from '../ai-governance';
import type {ModelClient,ModelRequest,ModelResponse} from '../teras-wiring/harness-bridge';
import {modelPlannerOver,type AgentPlannerSource} from './model-planner';
import {PlannerInvalid,PlannerRefused,PlannerUnavailable} from './planner-contract';
import type {AgentPlanner} from './runner';

const FEATURE:AiFeatureId='agent_skill_planning';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type PlannerGatewayScope=Readonly<{ctx:SessionContext;runId:string;companyId:string}>;

/** The grantor's session narrowed to the run's company (core/agent-run/runner.ts narrowedContext): a login, at least
 * one grant, every grant for that company, and no super_admin. Anything wider never reaches a model. */
function narrowed(scope:PlannerGatewayScope):boolean{
 const grants=scope.ctx?.grants??[],company=scope.companyId.toLowerCase();
 return UUID.test(scope.runId)&&UUID.test(scope.companyId)&&typeof scope.ctx.userId==='string'&&grants.length>0
  &&grants.every(grant=>grant.role!=='super_admin'&&typeof grant.companyId==='string'&&grant.companyId.toLowerCase()===company)
  &&!(scope.ctx.roles??[]).includes('super_admin');
}
/** The prepared conversation is the planner's own request, byte for byte. */
function sameRequest(args:ConverseArgs,request:ModelRequest):boolean{
 const [system,user]=request.messages,[tool]=request.tools,[turn]=args.turns,[sent]=args.tools;
 return request.messages.length===2&&request.tools.length===1&&args.system.length===1&&args.turns.length===1&&args.tools.length===1
  &&system?.role==='system'&&args.system[0]===system.content&&user?.role==='user'&&turn?.role==='user'&&turn.content===user.content
  &&sent?.name===tool?.name&&sent?.description===tool?.description&&JSON.stringify(sent?.inputSchema)===JSON.stringify(tool?.parameters)
  &&args.maxTokens===request.maxOutputTokens;
}
function modelResponse(result:ConverseResult):ModelResponse{
 return Object.freeze({content:result.text||null,
  toolCalls:Object.freeze(result.toolCalls.map(call=>Object.freeze({id:call.id,name:call.name,arguments:call.input===undefined?'':JSON.stringify(call.input)}))),
  finish:result.stop==='max_tokens'?'length' as const:result.stop==='tool_use'?'tool_calls' as const:result.stop==='end'?'stop' as const:'other' as const,
  usage:Object.freeze({inputTokens:result.usage.inputTokens+result.usage.cachedInputTokens,outputTokens:result.usage.outputTokens,costUsd:0})});
}
/** The runner's planner errors for the gateway's refusals; anything else passes on unchanged. */
function plannerError(error:unknown):unknown{
 if(error instanceof PlannerRefused||error instanceof PlannerUnavailable||error instanceof PlannerInvalid)return error;
 if(error instanceof AiPrivacyGateError)return error.reason==='unreviewed'?new PlannerRefused('planner_unreviewed'):new PlannerUnavailable();
 if(error instanceof AiAllowanceError)return new PlannerRefused(error.reason==='paused'?'ai_stopped':'spend_limit');
 return error;
}

async function plannerCall(scope:PlannerGatewayScope,source:AgentPlannerSource,request:ModelRequest):Promise<ModelResponse>{
 try{
  if(request.signal.aborted)throw new Error('The planner step time limit was reached.');
  if(!narrowed(scope))throw new PlannerUnavailable();
  const resolved=await withTenant(scope.ctx,tx=>resolveActiveAiConfig(tx,scope.ctx,FEATURE));
  if(!resolved)throw new PlannerUnavailable();
  const rooted=bindStrictAiSpendRoot(resolved,{rootTaskId:scope.runId,kind:'agent'});
  const checked=withAiAdmissionCheck(rooted,FEATURE,async tx=>{
   const [row]=await tx.execute<{stopped:boolean}>(sql`select app.ai_agent_run_stopped(${scope.runId}::uuid) as stopped`);
   if(row?.stopped!==false)throw new Error('The agent run has stopped.');
  });
  const prepared=await preparePrivateAiTask(checked,AGENT_PLANNER_CONTRACT,async()=>source);
  try{
   if(prepared.operation!=='conversation'||!sameRequest(prepared.args,request))throw new Error('The prepared AI request could not be confirmed.');
   return modelResponse(await converse(prepared.configuration,prepared.args));
  }finally{prepared.dispose();}
 }catch(error){throw plannerError(error);}
}

/** The model planner for one run: its grantor's narrowed session, the run and its company. */
export function gatewayModelPlannerFor(scope:Readonly<{ctx:SessionContext;runId:string;companyId:string}>):AgentPlanner{
 const fixed:PlannerGatewayScope=Object.freeze({ctx:scope.ctx,runId:String(scope.runId).toLowerCase(),companyId:String(scope.companyId).toLowerCase()});
 return modelPlannerOver(source=>Object.freeze({modelId:'gateway/'+FEATURE,complete:(request:ModelRequest)=>plannerCall(fixed,source,request)}) satisfies ModelClient);
}
