/** AI-native rebuild, slice S3b — a converted Leave change prepared from the chat, through the checkpoint.
 *
 * The chat's suggest binding (the harness's tools.ts) resolves what the person asked for from their own records and words
 * (core/proposals/suggested.ts: the leave type from their own menu, the dates by the HR date owner, the one request
 * they mean). For a converted kind it then prepares the change here, as a person's run at the dial "Ask first" (every
 * phase-0 run), through the checkpoint's one path (core/checkpoint/path.ts prepareChange with the contract's steps and
 * the person-run server, exactly as core/checkpoint/contract-path.ts prepareContractChange does). One transaction:
 * Access shared, the guards, the owner's preview, the rule, the AI control check and the record. Nothing changes:
 * the person confirms on the card (./confirm.ts).
 *
 * The card shows the owner's own preview: the steps are wrapped only to keep the preview prepare already ran, so the
 * card and its `shownDigest` are exactly what the record's reviewed digest was drawn from, with no second read. The
 * decision card adds the approver context the old card showed (core/proposals/leave-decide.ts leaveDecisionContext).
 *
 * The model input carries selectors only: the record ids and dates the chat resolved. The person's own reason, a
 * decision or a rejection reason are human inputs, typed on the card; the checkpoint refuses an input that carries one.
 * Server-only. */
import '../../packs/register-tools';
import {randomUUID} from 'node:crypto';
import type {SessionContext,Tx} from '../../db/client';
import {AiAllowanceError} from '../../lib/ai/types';
import {toolByName} from '../tool-contract';
import {contractChangeSteps,personRunServer} from '../checkpoint/contract-path';
import {ChangeGuardRefusal,prepareChange,type ChangeOwnerSteps,type ChangePreview} from '../checkpoint/path';
import {ChangeReviewError} from '../checkpoint/record';
import {leaveDecisionContext} from '../proposals/leave-decide';
import {withAgentActionPauseScope} from '../agent-action-pause-scope';
import {
 CHANGE_CARD_HUMAN_INPUTS,emptyChangeCardView,isRecommendationCheck,
 type ChangeCardHumanInput,type ChangeCardView,type ChatChangeAsk,type ChatChangeContract,type ChatChangeRefusal,type ChatChangeRequest,
} from './card';
export type {ChatChangeRequest} from './card';

/** Phase 0 runs every person at "Ask first" (ADR 2026-12-14, S3 addendum §5; core/checkpoint/contract-path.ts). */
const PERSON_DIAL='ask_first' as const;

/** The run the chat's turn is: a run id per turn, a step per distinct change asked for, and whether the turn read an
 * attached file. */
export type ChatChangeRun=Readonly<{runId:string;step:number;outsideText:boolean}>;
export type ChatChangePrepared=
 |Readonly<{kind:'card';card:ChatChangeAsk}>
 /** The checkpoint refused at birth (recorded). `card` points to the page when the owner named one. */
 |Readonly<{kind:'refused';reason:string;code:string|null;card:ChatChangeRefusal|null}>
 /** Nothing was recorded: a guard, the AI controls or the record refused, by code. */
 |Readonly<{kind:'unavailable';code:string}>;

const PAGE_CODES:Readonly<Record<string,string>>=Object.freeze({use_leave_page:'/leave',use_approvals_page:'/approvals'});
const PAGE:Readonly<Record<ChatChangeContract,string>>=Object.freeze({'leave.apply':'/leave','leave.cancel_own_request':'/leave',
 'leave.request_cancellation':'/leave','leave.decide_request':'/approvals'});
const hrefOf=(request:ChatChangeRequest)=>typeof request.pageHref==='string'&&/^\/(?![/\\])[^\s\\]{0,299}$/.test(request.pageHref)?request.pageHref:PAGE[request.contract];
const OUTCOME:Readonly<Record<ChatChangeContract,string>>=Object.freeze({'leave.apply':'submitted_not_approved','leave.cancel_own_request':'withdrawn_now',
 'leave.request_cancellation':'give_back_requested','leave.decide_request':'decision_if_confirmed'});

const str=(value:unknown,max=200)=>typeof value==='string'&&value.length>0?value.slice(0,max):null;
const num=(value:unknown)=>{const n=typeof value==='number'?value:typeof value==='string'&&value.trim()!==''?Number(value):NaN;return Number.isFinite(n)?n:null;};
const day=(value:unknown)=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)?value:null;

/** The card's view from the owner's review (each contract's own shape, packs/leave/changes.ts). A refusal has no review:
 * its card names what was asked (the input's dates, the leave type the chat matched). */
function viewOf(request:ChatChangeRequest,review:unknown):ChangeCardView{
 const contract=request.contract,extra=request.view,input=request.input;
 const r=(typeof review==='object'&&review!==null?review:{}) as Record<string,unknown>;
 const base=emptyChangeCardView(OUTCOME[contract]);
 const own=contract==='leave.apply'||contract==='leave.request_cancellation';
 const startDate=day(r.startDate)??(review?null:day(input.startDate)),endDate=day(r.endDate)??(review?null:day(input.endDate)??startDate);
 // As the old card: other dates only for one day, never the chosen one, at most two.
 const otherDates=contract==='leave.apply'&&startDate&&startDate===endDate
  ?[...new Set((extra?.otherDates??[]).flatMap(value=>day(value)??[]))].filter(value=>value!==startDate).slice(0,2):[];
 return Object.freeze({...base,leaveType:str(r.leaveTypeName)??str(extra?.leaveType),startDate,endDate,days:num(r.days),
  durationType:str(r.durationType,20)??str(input.durationType,20)??(contract==='leave.apply'?'full_day':null),
  // The available balance after, as the Leave form shows it; the preview leaves it null where the type's employee view hides it.
  balanceAfter:contract==='leave.apply'?num(r.availableAfter):null,
  cancelDates:Object.freeze((Array.isArray(r.cancelDates)?r.cancelDates:review?[]:Array.isArray(input.cancelDates)?input.cancelDates:[]).flatMap(value=>day(value)??[]).slice(0,31)),
  remarkRequired:contract==='leave.apply'&&r.remarkRequired===true,
  reason:own?str(extra?.reason,2000):null,
  otherDates:Object.freeze(otherDates),
  applicant:contract==='leave.decide_request'?str(extra?.applicant):null});
}

/** Prepares one converted change for the chat. Never throws for a refusal or the AI controls; a fault is thrown. */
export async function prepareChatChange(supplied:SessionContext,request:ChatChangeRequest,run:ChatChangeRun):Promise<ChatChangePrepared>{
 const ctx:SessionContext={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
 const contract=toolByName(request.contract);
 if(!contract||!ctx.userId||ctx.agent)return Object.freeze({kind:'unavailable' as const,code:'not_enabled'});
 let steps:ChangeOwnerSteps<Readonly<Record<string,unknown>>>,seen:ChangePreview|null=null;
 try{
  const owner=contractChangeSteps(contract);
  // The same steps, keeping the preview prepare runs as the starter: the card shows it.
  steps=Object.freeze({...owner,previewTx:async(tx:Tx,caller:SessionContext,input:Readonly<Record<string,unknown>>)=>{
   const preview=await owner.previewTx(tx,caller,input);seen=preview;return preview;}});
 }catch(error){if(error instanceof ChangeReviewError)return Object.freeze({kind:'unavailable' as const,code:error.code});throw error;}
 let prepared:Awaited<ReturnType<typeof prepareChange>>;
 try{
  // In the action's own pause scope (WP12), as its confirm is: a paused action draws no card.
  prepared=await withAgentActionPauseScope(request.action,()=>prepareChange(ctx,personRunServer(contract.pack),steps,
   {kind:'person',runId:run.runId,step:run.step,dial:PERSON_DIAL,outsideText:run.outsideText},request.input));
 }catch(error){
  if(error instanceof ChangeGuardRefusal||error instanceof ChangeReviewError)return Object.freeze({kind:'unavailable' as const,code:error.code});
  // As the checkpoint answers (slice S4): a pause is the AI stopped; a daily, monthly or concurrent limit is temporary.
  if(error instanceof AiAllowanceError)return Object.freeze({kind:'unavailable' as const,code:error.reason==='paused'?'ai_stopped':'try_later'});
  throw error;
 }
 const record=prepared.record,preview=seen as ChangePreview|null;
 if(record.decision.answer==='refuse'){
  const code=prepared.ownerCode,page=code?PAGE_CODES[code]:undefined;
  const card:ChatChangeRefusal|null=code&&page?Object.freeze({cardId:randomUUID(),action:request.action,contract:request.contract,answer:'refuse' as const,
   code,href:code==='use_leave_page'?hrefOf(request):page,view:viewOf(request,null),createdAt:record.createdAt}):null;
  return Object.freeze({kind:'refused' as const,reason:record.decision.reason,code,card});
 }
 // Phase 0: a person's run at "Ask first" answers "ask me" or "refuse" only.
 if(record.decision.answer!=='ask_me'||record.state!=='prepared'||!preview?.allowed)return Object.freeze({kind:'unavailable' as const,code:'not_enabled'});
 let view=viewOf(request,preview.review);
 if(request.contract==='leave.decide_request'&&view.startDate&&view.endDate&&typeof request.input.leaveRequestId==='string'){
  const context=await leaveDecisionContext(ctx,{leaveRequestId:request.input.leaveRequestId,startDate:view.startDate,endDate:view.endDate});
  view=Object.freeze({...view,balanceNow:context.balanceNow,othersAway:context.othersAway,
   recommendation:context.recommendation?Object.freeze({verdict:context.recommendation.verdict,
    failedRules:Object.freeze(context.recommendation.failedRules.slice(0,32).flatMap(rule=>isRecommendationCheck(rule.check)?[Object.freeze({check:rule.check,blocking:rule.blocking===true,
     ruleVersion:typeof rule.ruleVersion==='string'?rule.ruleVersion.slice(0,120):null})]:[]))}):null});
 }
 const humanInputs=(contract.change?.humanInputs??[]).filter((input):input is ChangeCardHumanInput=>(CHANGE_CARD_HUMAN_INPUTS as readonly string[]).includes(input));
 return Object.freeze({kind:'card' as const,card:Object.freeze({cardId:randomUUID(),action:request.action,contract:request.contract,answer:'ask_me' as const,
  tenantId:ctx.tenantId,userId:ctx.userId,reviewId:record.id,shownDigest:preview.reviewedDigest,confirmKey:randomUUID(),
  createdAt:record.createdAt,expiresAt:record.expiresAt,humanInputs:Object.freeze(humanInputs),view,href:hrefOf(request)})});
}
