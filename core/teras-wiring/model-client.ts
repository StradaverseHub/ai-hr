/** ADR-0169 §5.1 and ADR-0170 §11.3 change 4 — the production ModelClient for a Noveri conversation turn.
 *
 * It calls the tenant's own active provider through the existing gateway: the configuration is the governed one
 * resolved for `hr_assistant` (core/ai-config.ts) and bound to the Assistant question root and budget
 * (core/ai-spend-task.ts), so every call passes the same admission as every other provider call: pauses,
 * per-company and per-user allowances, the monthly token ceiling, concurrency and any USD cap (ADR-0116), with
 * actual usage settled afterwards. Each call is prepared under the reviewed contract `teras_harness_turn_v1`
 * (lib/ai/teras-harness-policy.ts): the gateway refuses it unless the owner approval binds the current
 * provider-data source digest. No provider adapter is added; the route is the one the tenant chose. OpenRouter
 * requests carry data_collection=deny and zdr=true (lib/ai/providers/openrouter-policy.ts); the direct routes are
 * admitted only when the administrator attested their account terms (./turn.ts).
 *
 * AI-native P2-7: a turn on the five fixed tools (./fixed-tools.ts, Ask on every page) is prepared under its own contract
 * `ask_page_turn_v1` (lib/ai/ask-page-policy.ts) instead, with the same admission, settlement and limits. Declared and not
 * approved: the gateway refuses it as unreviewed until the owner approves it, so ./turn.ts does not choose it before then. */
import {converse,converseStream} from '../../lib/ai';
import {fromStrictArguments,TERAS_HARNESS_CONTRACT} from '../../lib/ai/teras-harness-policy';
import {ASK_PAGE_CONTRACT} from '../../lib/ai/ask-page-policy';
import type {ConverseStreamEvent,ResolvedAiConfig} from '../../lib/ai/types';
import {preparePrivateAiTask,withAiRunObserver} from '../ai-governance';
import type {HarnessMessage,ModelClient,ModelRequest,ModelResponse,ModelStreamEvent} from '../harness/model-client';
import {HARNESS_SPEC} from '../harness/spec';

const STREAM_LIMITS=Object.freeze({firstTokenMs:HARNESS_SPEC.stream.firstTokenMs,idleMs:HARNESS_SPEC.stream.idleMs});
export type ModelClientTotals={calls:number;inputTokens:number;outputTokens:number;cachedInputTokens:number;costUsd:number};

/** The harness message in the contract's exact shape (an assistant message always lists its tool calls). */
function sourceMessage(message:HarnessMessage){
 if(message.role==='assistant')return{role:'assistant' as const,content:message.content??null,toolCalls:(message.toolCalls??[]).map(call=>({id:call.id,name:call.name,arguments:call.arguments}))};
 if(message.role==='tool')return{role:'tool' as const,toolCallId:message.toolCallId,content:message.content};
 return{role:message.role,content:message.content};
}

/** AI-native S5: a gateway hint as the harness's hint. Only a call's argument fragments carry text; the harness reads
 * the final answer's reply from them under its own checks (core/harness/stream-release.ts). */
function harnessEvent(event:ConverseStreamEvent):ModelStreamEvent{
 if(event.kind==='tool_call')return{kind:'tool_arguments',index:event.index,name:event.name,fragment:event.arguments};
 return event.kind==='response'?{kind:'response'}:{kind:'content'};
}

export function gatewayModelClient(configuration:ResolvedAiConfig,totals:ModelClientTotals,contract:'teras_harness'|'ask_page'='teras_harness'):ModelClient{
 let lastCredits=0;
 // OpenRouter reports its account charge per call; it is the turn's spend figure for the harness budget.
 const observed=withAiRunObserver(configuration,{observation(value){lastCredits=value.accountCostCredits??0;}});
 /** One call, whole or (AI-native S5) streamed: the same prepared contract, admission and settlement either way. */
 async function exchange(request:ModelRequest,onEvent:((event:ModelStreamEvent)=>void)|null):Promise<ModelResponse>{
  if(request.signal.aborted)throw new Error('The turn time limit was reached.');
  const declared=new Map(request.tools.map(tool=>[tool.name,tool.parameters as Record<string,unknown>]));
  const source={version:1 as const,messages:request.messages.map(sourceMessage),tools:request.tools.map(tool=>({name:tool.name,description:tool.description,parameters:tool.parameters})),
   maxOutputTokens:request.maxOutputTokens,timeoutMs:Math.min(HARNESS_SPEC.budgets.callTimeoutMs,120_000)};
  const prepared=contract==='ask_page'?await preparePrivateAiTask(observed,ASK_PAGE_CONTRACT,async()=>source)
   :await preparePrivateAiTask(observed,TERAS_HARNESS_CONTRACT,async()=>source);
  try{
   if(prepared.operation!=='conversation')throw new Error('The prepared AI request could not be confirmed.');
   lastCredits=0;totals.calls++;
   // Spec v34: the streamed call's first-token and idle limits are the harness spec's.
   const result=onEvent?await converseStream(prepared.configuration,prepared.args,event=>onEvent(harnessEvent(event)),STREAM_LIMITS):await converse(prepared.configuration,prepared.args);
   totals.inputTokens+=result.usage.inputTokens;totals.outputTokens+=result.usage.outputTokens;totals.cachedInputTokens+=result.usage.cachedInputTokens;totals.costUsd+=lastCredits;
   return{content:result.text||null,
    toolCalls:result.toolCalls.map(call=>({id:call.id,name:call.name,arguments:call.input===undefined?'':JSON.stringify(fromStrictArguments(declared.get(call.name),call.input))})),
    finish:result.stop==='max_tokens'?'length':result.stop==='tool_use'?'tool_calls':result.stop==='end'?'stop':'other',
    usage:{inputTokens:result.usage.inputTokens+result.usage.cachedInputTokens,outputTokens:result.usage.outputTokens,costUsd:lastCredits}};
  }finally{prepared.dispose();}
 }
 return{
  modelId:configuration.provider+'/'+configuration.model,
  complete:request=>exchange(request,null),
  stream:(request,onEvent)=>exchange(request,onEvent),
 };
}
