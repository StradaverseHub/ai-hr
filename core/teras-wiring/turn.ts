import {withAiCentreActivity} from '../ai-centre-control';
import {stopSignals} from './stop-signal';
/** ADR-0169 §5.1 and ADR-0170 §11.3 change 4 — one live-chat turn through the Teras harness.
 *
 * Reached only from the chat command when ./switch.ts routed this caller to the harness (the tenant's Noveri
 * conversation switch is on and not stopped, and the caller holds the Assistant grant). In order:
 *  1. the continuation, if any, is verified (./history.ts): history is the model-side transcript only;
 *  2. the tenant's active provider is resolved for `hr_assistant` and must be compliant (below), else the turn
 *     is refused before any read or model call;
 *  3. the Assistant question root and the per-user daily question allowance are reserved, as for the closed
 *     grammar (core/ai-spend-task.ts), and every model call is admitted by the gateway under ADR-0116;
 *  4. runTurn with the switch's single-use permit, task memory in the step 5a store keyed by the conversation;
 *  5. the turn's outcome record (core/harness/trace-persistence.ts), kinds and counts only;
 *  6. accounting in all cases: one assistant_exchange row born retired (no question, answer or tool input, the
 *     shape the retirement check pins) with the turn's tokens, the period usage and the question budget
 *     completion, in one transaction, so the allowances count a harness turn exactly like a closed-grammar one.
 * Nothing here confirms or writes an HR change: a card links to its review page, where the owner re-checks.
 *
 * AI-native S5 (spec v34): a streamed surface (`stream`, the streamed chat route) is sent the first progress line as soon
 * as this is called, before admission or any model call, then the runner's progress keys, released reply text and
 * retractions. While text is being sent the AI Centre stop switch is read again at most once a second (one shared-lock
 * read; a stop withdraws the text and ends the turn after the call in flight, as `ai_control`). A person who leaves ends
 * the turn after the call in flight; its trace is stored with `disconnected`, and accounting always runs. The trace's
 * timing gains the surface's first event and the moment the card was ready (`firstEventMs`, `doneMs`).
 *
 * AI-native P2-7, Ask on every page (web): a floating-chat turn (`page` posted) whose company is switched on (./ask-page.ts)
 * runs on the five fixed tools (./fixed-tools.ts, loaded only then) under spec v35's fixedTools instructions, and its
 * model calls are prepared under ask_page_turn_v1. Until that contract is approved, the turn runs exactly as before and
 * carries `askPage: 'unavailable'`, which the reply shows as a plain note. Every other turn is unchanged.
 *
 * AI-native P4-4, saved asks (owner D2, 22 December 2026): Run on a saved ask is one such turn (`tools` posted: the ask's
 * chosen read tools; its instruction is the question). It takes the fixed tools or nothing: unless the company is switched
 * on and ask_page_turn_v1 is approved it is refused (SavedAskRefused 'not_available') before anything is admitted. Its
 * session is opened first, as the caller, holding only the chosen tools their own catalogue offers (./fixed-tools.ts
 * openSavedAskSession, the turn's one session statement); when that leaves none it is refused ('no_tools') with no
 * allowance reserved, no spend bound, no permit used and no model call. Otherwise it runs exactly as a floating-chat turn
 * with no page area, on that session: the same instructions, contract, disclosure, trace and accounting. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {assistantExchange,assistantUsage} from '../../db/schema';
import type {TerasAttestedProvider} from '../../db/teras-schema';
import {isSensitiveReason} from '../../lib/product-context/request-gate';
import {AiAllowanceError,type AiProvider} from '../../lib/ai/types';
import {chatTermsCompliant,operatorAttestedDirectProvider} from '../../lib/ai/registry';
import {AiPrivacyGateError} from '../../lib/ai/provider-privacy-request';
import {resolveActiveAiConfig} from '../ai-config';
import {bindAiSpendTaskTx} from '../ai-spend-task';
import {assistantQuestionBudgetBinding,AssistantQuestionBudgetError,completeAssistantQuestionBudgetTx,type AssistantQuestionBudget} from '../assistant-question-budget';
import type {HarnessPermit} from '../harness/permit';
import {runTurn,type TurnResult,type TurnStream,type TurnStreamEvent} from '../harness/runner';
import {HARNESS_SPEC} from '../harness/spec';
import type {TurnHalt,TurnTrace} from '../harness/trace';
import {PostgresTaskMemoryStore} from '../harness/task-memory-store';
import {nativeToolProvider,type ToolProvider} from '../harness/tools';
import {registeredWorker} from '../agent-registry/workers';
import {persistTurnTrace} from '../harness/trace-persistence';
import {PRIVATE_CASE_START_PATH,privateCaseRouteAvailable} from '../private-case-route';
import {ContinuationRefused,issueConversationContinuation,newConversation,verifyConversationContinuation} from './history';
import {gatewayModelClient,type ModelClientTotals} from './model-client';
import type {ChatImportFile} from '../../lib/chat-import';
import {isPageMenuArea} from '../../lib/ai/page-menu-area';
import {askPageRoute} from './ask-page';

export type ConversationErrorCode='invalid_question'|'continuation_invalid'|'not_configured'|'provider_not_compliant'|'budget_daily'|'budget_monthly'|'ai_control'|'protected_input'|'provider_error';
export class ConversationTurnError extends Error{constructor(readonly code:ConversationErrorCode){super('conversation:'+code);this.name='ConversationTurnError';}}
/** P4-4: a saved ask's turn refused before admission, with nothing reserved or sent. 'not_available': the company is not
 * switched on for Ask on every page or its contract is not approved; 'no_tools': none of the ask's tools is open to the caller. */
export class SavedAskRefused extends Error{constructor(readonly code:'not_available'|'no_tools'){super('saved ask:'+code);this.name='SavedAskRefused';}}

const MAX_QUESTION_CHARS=2000;

/** Zero data retention and no training, decided from configuration alone. An OpenRouter route sends both on every
 * request; a direct upstream route is compliant only when the operator attested that provider's account terms on the
 * server (AI-native S8: the account is AI HR's, so a company administrator no longer attests it); an OpenAI-style
 * gateway's upstream is unknown, so it is not. The rule itself lives in lib/ai/registry.ts chatTermsCompliant, so the
 * screens that say whether chat can run apply the same one. */
export function compliantProvider(provider:AiProvider,attested:TerasAttestedProvider|null):boolean{
 return chatTermsCompliant(provider,attested);
}

export type ConversationTurn=Readonly<{
 turnId:string;reply:string;mode:string|null;slot:string|null;
 suggestion:TurnResult['suggestion'];
 /** Proposals this turn prepared, each verified by the harness for this caller. */
 proposals:TurnResult['proposals'];
 /** AI-native S3b: the checkpoint cards this turn prepared (core/change-cards/card.ts), each holding its record id on
  * the server only. Rendered with a sealed confirm token per card; never sent to a model. */
 changes:TurnResult['changes'];reads:readonly string[];
 /** The pre-read gate routed the turn to the HR contact (any sensitive topic), refused a judgement about someone, or met a crisis. */
 sensitive:boolean;refused:boolean;crisis:boolean;fallback:boolean;
 /** AI v2 W11: on a routed sensitive turn where the protected case route is set up for this person and company, the
  * intake form's path ("Start a private case with HR"); otherwise null. The AI never opens or fills that form. */
 caseRoute:string|null;
 continuation:string;
 /** S6b: the privacy notice shown under the reply (a messages key), or null. */
 privacyNotice:TurnResult['privacyNotice'];
 /** AI-native P2-7: 'unavailable' when the company is switched on for Ask on every page but its provider-data contract
  * is not approved, so this answer came from the usual tools; else null. A messages key, shown under the reply. */
 askPage:'unavailable'|null;
 /** For the server only (outcome evaluation): the turn's trace and its model-side transcript. Never rendered. */
 trace:TurnResult['trace'];modelTurn:TurnResult['modelTurn']}>;

/** AI-native S5: the streamed route's writer for one turn. `emit` writes one event; `gone` is true once the person has
 * left (the request was aborted or the stream cancelled); `origin` is Date.now() when the route received the request. */
export type ConversationStream=Readonly<{emit:(event:TurnStreamEvent)=>void;gone:()=>boolean;origin:number}>;
/** How often, at most, the stop switch is read again while text is being sent (S5 design §6). */
export const STOP_RECHECK_MS=1_000;

/** The native tool provider, without the explainers worker's tools while its switch is off or the tenant is stopped. */
export function conversationTools(explainers:boolean):ToolProvider{
 const record=registeredWorker('explainers')?.record,withheld=new Set(record?.kind==='outcome_record'?record.tools??[]:[]);
 return explainers?nativeToolProvider:async(ctx,scope,actions)=>{const candidates=await nativeToolProvider(ctx,scope,actions);
  return Object.freeze({...candidates,bindings:Object.freeze(candidates.bindings.filter(binding=>!withheld.has(binding.name)))});};
}

type TurnRoute=Readonly<{permit:HarnessPermit;attestedProvider:TerasAttestedProvider|null;explainers:boolean}>;
type TurnInput=Readonly<{question:unknown;continuation?:unknown;companyId:string;locale:string;
 /** AI v2 slice 3: a file attached to this turn for an import (lib/chat-import.ts). Only prepare_import's native
  * preparer reads it; it is never sent to the model, stored with the chat or traced. */
 importFile?:ChatImportFile;
 /** AI-native P2-7: posted by the floating chat only. `area` is the open page's menu area (lib/ai/page-menu-area.ts); only
  * a closed key is kept, anything else is none. It orders find's results and is never sent or stored. */
 page?:Readonly<{area:unknown}>;
 /** AI-native P4-4: a saved ask's chosen tools (catalogue names). The turn runs only on those its caller's own catalogue
  * offers; never sent or stored as such. */
 tools?:readonly string[]}>;
export async function runConversationTurn(supplied:SessionContext,route:TurnRoute,input:TurnInput,stream?:ConversationStream):Promise<ConversationTurn>{
 // Preserve the server-issued permit identity while capturing the posted turn. The stream is the route's own writer.
 const ctx=structuredClone(supplied),captured={...route},posted=structuredClone(input);
 // Spec v34: the first line is written before admission or any model call, so it never waits for the model.
 const firstEventMs=stream?written(stream,{kind:'progress',key:HARNESS_SPEC.stream.progress.start}):null;
 return withAiCentreActivity(ctx,()=>runConversationTurnActivity(ctx,captured,posted,stream?{stream,firstEventMs}:null));
}
/** Writes one event; the route's writer failing never changes the turn. Returns the milliseconds since the request. */
function written(stream:ConversationStream,event:TurnStreamEvent):number{
 try{stream.emit(event);}catch{/* the route's writer is its own */}
 return Math.max(0,Date.now()-stream.origin);
}
async function runConversationTurnActivity(supplied:SessionContext,route:TurnRoute,input:TurnInput,
 streamed:Readonly<{stream:ConversationStream;firstEventMs:number|null}>|null):Promise<ConversationTurn>{
 const ctx:SessionContext={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
 const question=typeof input.question==='string'?input.question.trim():'';
 if(!ctx.userId||!question||question.length>MAX_QUESTION_CHARS||!input.companyId)throw new ConversationTurnError('invalid_question');
 const appUserId=ctx.userId;
 let conversation;
 try{conversation=input.continuation===undefined?newConversation():verifyConversationContinuation(ctx,input.continuation);}
 catch(error){if(error instanceof ContinuationRefused)throw new ConversationTurnError('continuation_invalid');throw error;}
 // P4-4: a saved ask's session, before anything is admitted, so a turn with none of its tools open costs nothing.
 const saved=input.tools===undefined?null:await savedAskSession(ctx,input);

 const admitted=await withTenant(ctx,async tx=>{
  const cfg=await resolveActiveAiConfig(tx,ctx,'hr_assistant');
  if(!cfg)throw new ConversationTurnError('not_configured');
  // S8: the operator's server setting, not the attestation a company administrator once stored on the switch.
  if(!compliantProvider(cfg.provider,operatorAttestedDirectProvider()))throw new ConversationTurnError('provider_not_compliant');
  const rooted=await bindAiSpendTaskTx(tx,ctx,cfg,{kind:'assistant_question'});
  return{configuration:rooted,...assistantQuestionBudgetBinding(ctx,rooted),provider:cfg.provider,model:cfg.model};
 }).catch(error=>{
  if(error instanceof ConversationTurnError)throw error;
  if(error instanceof AssistantQuestionBudgetError)throw new ConversationTurnError(error.budgetCode);
  if(error instanceof AiAllowanceError)throw new ConversationTurnError('ai_control');
  throw new ConversationTurnError('provider_error');
 });

 const totals:ModelClientTotals={calls:0,inputTokens:0,outputTokens:0,cachedInputTokens:0,costUsd:0};
 // P2-7: decided before the turn runs (its permit is single use, so there is no second try after a refusal). No read.
 const askPage=saved?'fixed':askPageRoute(input.companyId,input.importFile===undefined&&input.page!==undefined&&input.page!==null&&typeof input.page==='object');
 let result:TurnResult|undefined,failure:ConversationErrorCode|null=null;
 const surface=streamed?streamSurface(ctx,streamed.stream):null;
 try{
  const shared={enabled:route.permit,ctx,conversationId:conversation.conversationId,question,history:conversation.history,
   scope:{companyId:input.companyId,locale:input.locale,...(input.importFile?{importFile:input.importFile}:{})},memory:new PostgresTaskMemoryStore(ctx),
   caseRouteAvailable:()=>privateCaseRouteAvailable(ctx,input.companyId),...(surface?{stream:surface.turn}:{})};
  // P2-7: the fixed tools, their instructions and their contract, only for a switched-on company with an approved contract.
  const fixed=saved?.fixed??(askPage==='fixed'?await import('./fixed-tools'):null),area=saved?null:input.page?.area;
  result=fixed?await runTurn({...shared,model:gatewayModelClient(admitted.configuration,totals,'ask_page'),
   tools:fixed.fixedToolProvider({area:isPageMenuArea(area)?area:null,...(saved?{session:saved.session}:{})}),fixedTools:true})
   :await runTurn({...shared,model:gatewayModelClient(admitted.configuration,totals),tools:conversationTools(route.explainers)});
  // S5: the surface's first event and the moment the card is ready join the trace's timing before it is recorded.
  if(streamed&&surface)result={...result,trace:streamedTrace(result.trace,streamed.firstEventMs,surface.halt(),surface.stopChecks(),Math.max(0,Date.now()-streamed.stream.origin))};
  await persistTurnTrace(ctx,result.trace,{companyId:input.companyId});
  if(surface?.halt()==='stopped')failure='ai_control';
 }catch(error){
  failure=error instanceof AssistantQuestionBudgetError?error.budgetCode:error instanceof AiAllowanceError?'ai_control':error instanceof AiPrivacyGateError?'protected_input':'provider_error';
 }finally{
  await recordAccounting(ctx,appUserId,admitted,totals,result);
 }
 if(failure||!result)throw new ConversationTurnError(failure??'provider_error');
 const reason=result.trace.gate.reason;
 // Cards for what this turn prepared; proposals from earlier turns were shown with those turns.
 const started=Date.parse(result.trace.startedAt);
 return Object.freeze({turnId:result.trace.turnId,reply:result.reply,mode:result.mode,slot:result.slot,suggestion:result.suggestion,trace:result.trace,modelTurn:result.modelTurn,
  privacyNotice:result.privacyNotice,askPage:askPage==='unavailable'?'unavailable':null,
  proposals:result.proposals.filter(proposal=>Date.parse(proposal.body.createdAt)>=started),changes:result.changes,reads:result.reads,
  sensitive:isSensitiveReason(reason),refused:reason==='workplace_harm',crisis:reason==='sensitive_crisis',fallback:result.trace.outcome.fallback,
  caseRoute:result.caseRoute&&isSensitiveReason(reason)?PRIVATE_CASE_START_PATH:null,
  continuation:issueConversationContinuation(ctx,conversation.conversationId,[...conversation.history,...result.modelTurn])});
}

/** P4-4: the fixed tools and a saved ask's session, or the refusal. Never a file: a saved ask attaches none. */
async function savedAskSession(ctx:SessionContext,input:TurnInput){
 if(input.importFile!==undefined||askPageRoute(input.companyId,true)!=='fixed')throw new SavedAskRefused('not_available');
 const fixed=await import('./fixed-tools');
 const session=await fixed.openSavedAskSession(ctx,input.companyId,Array.isArray(input.tools)?input.tools.filter((name):name is string=>typeof name==='string'):[]);
 if(!session)throw new SavedAskRefused('no_tools');
 return {fixed,session};
}

/** The stop reads every open stream of a tenant in this process shares: one per tenant per STOP_RECHECK_MS. */
const stopReads=stopSignals(STOP_RECHECK_MS);
/** AI-native S5: the runner's view of the route's writer. Text is passed on until the turn halts; while text is being sent
 * the stop row is read again at most once per STOP_RECHECK_MS (core/teras-wiring/stop-signal.ts: one indexed read of the
 * tenant's stop and generation, shared by all its open streams; no Access lock and no per-function reads, which the
 * gateway's check after each call keeps). A stop withdraws everything shown (`retract` with attempt 0: the whole turn) and
 * ends the turn after the call in flight; a person who left ends it the same way. The trace counts the shared reads this
 * turn started (`stopChecks`): at most one per second of words, and none when another open chat of the tenant read it. */
function streamSurface(ctx:SessionContext,stream:ConversationStream){
 let halt:TurnHalt|null=null,shown=false;
 const current=()=>halt??(stream.gone()?'disconnected':null);
 const stop=stopReads.watch(ctx,()=>{if(!halt){halt='stopped';if(shown)written(stream,{kind:'retract',attempt:0});}});
 const turn:TurnStream={origin:stream.origin,halted:current,emit:event=>{
  if(current())return;
  if(event.kind==='text'){shown=true;stop.check();}
  written(stream,event);
 }};
 return{turn,halt:current,stopChecks:stop.reads};
}
function streamedTrace(trace:TurnTrace,firstEventMs:number|null,halt:TurnHalt|null,stopChecks:number,doneMs:number):TurnTrace{
 const timing=trace.budgets.timing;
 return Object.freeze({...trace,budgets:Object.freeze({...trace.budgets,timing:Object.freeze({...timing,firstEventMs,doneMs,stopChecks,
  disconnected:timing.disconnected||halt==='disconnected',stopped:timing.stopped||halt==='stopped'})})});
}

/** One retired exchange row, the period usage and the question budget completion, in one transaction. The row
 * keeps counts, tokens, provider and model only: the harness turn's words live nowhere in assistant_exchange. */
async function recordAccounting(ctx:SessionContext,appUserId:string,admitted:Readonly<{period:string;reservation:AssistantQuestionBudget;provider:string;model:string}>,
 totals:ModelClientTotals,result:TurnResult|undefined):Promise<void>{
 const id=randomUUID(),budgets=result?.trace.budgets;
 await withTenant(ctx,async tx=>{
  await tx.insert(assistantExchange).values({tenantId:ctx.tenantId,appUserId,id,question:'',answer:null,disclosureReceipt:null,toolCalls:[],
   contentRetiredAt:sql`clock_timestamp()`,turnCount:totals.calls,hitTurnCap:budgets?.exhausted==='steps',
   stop:result&&!result.trace.outcome.fallback?'end':'other',provider:admitted.provider,model:admitted.model,
   inputTokens:totals.inputTokens,outputTokens:totals.outputTokens,cachedInputTokens:totals.cachedInputTokens,error:null});
  await tx.insert(assistantUsage).values({tenantId:ctx.tenantId,period:admitted.period,inputTokens:totals.inputTokens,outputTokens:totals.outputTokens,cachedInputTokens:totals.cachedInputTokens,exchangeCount:1})
   .onConflictDoUpdate({target:[assistantUsage.tenantId,assistantUsage.period],set:{
    inputTokens:sql`${assistantUsage.inputTokens} + ${totals.inputTokens}`,outputTokens:sql`${assistantUsage.outputTokens} + ${totals.outputTokens}`,
    cachedInputTokens:sql`${assistantUsage.cachedInputTokens} + ${totals.cachedInputTokens}`,exchangeCount:sql`${assistantUsage.exchangeCount} + 1`,updatedAt:sql`now()`}});
  await completeAssistantQuestionBudgetTx(tx,ctx,admitted.reservation,id);
 });
}
