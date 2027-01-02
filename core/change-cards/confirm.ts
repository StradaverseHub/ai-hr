/** AI-native rebuild, slice S3b — the person confirms or discards a chat change card.
 *
 * Confirm opens the card's sealed token for this session (./token.ts), checks what the person typed against the card's
 * own human inputs, and calls the checkpoint's confirm (core/checkpoint/contract-path.ts confirmContractChange) with the
 * card's confirm key and the digest of the preview the card showed. Everything is checked again there, under this
 * person's fresh session, in one transaction: the record is theirs and still prepared, the guards, the owner's preview
 * (its digest must equal the reviewed one and the one shown), the rule, the AI controls at the generation stored at
 * prepare, then the owner's write. A refusal is recorded on its own (ADR-0084). The answer is a plain outcome for the
 * card; nothing of the record leaves.
 *
 * The confirm runs as an Assistant review-route command for the card's registry action (core/agent-action-pause-scope.ts),
 * as the signed-proposal confirms do: the AI gate's pause check then also reads that action's own pause key, so an
 * administrator who paused only that action stops its cards at confirm.
 *
 * Discard closes the record as declined: the change is not made, and the card cannot be confirmed later.
 *
 * Nothing here reads or writes before the token opens: another person's card, a forged or changed token, and one past
 * its expiry are answered without a database read. Server-only. */
import '../../packs/register-tools';
import type {SessionContext} from '../../db/client';
import {AiAllowanceError} from '../../lib/ai/types';
import {toolByName} from '../tool-contract';
import {confirmContractChange,declineChange} from '../checkpoint/contract-path';
import {ChangeGuardRefusal} from '../checkpoint/path';
import {ChangeReviewError} from '../checkpoint/record';
import {withAgentActionPauseScope} from '../agent-action-pause-scope';
import {CHAT_CHANGE_CONTRACTS,type ChangeCardDone,type ChangeCardHumanInput,type ChangeCardRefusal,type ChangeCardResult,type ChatChangeAction} from './card';
export type {ChangeCardDone,ChangeCardRefusal,ChangeCardResult} from './card';
import {ChangeCardTokenRefused,openChangeCard} from './token';

const TEXT_MAX=2000;
const refused=(reason:ChangeCardRefusal,href?:string):ChangeCardResult=>Object.freeze({kind:'refused' as const,reason,...(href?{href}:{})});
/** The page each contract's change is checked on, for a refusal the person should look into there. */
const PAGE:Readonly<Record<string,string>>=Object.freeze({'leave.apply':'/leave','leave.cancel_own_request':'/leave','leave.request_cancellation':'/leave',
 'leave.decide_request':'/approvals'});
/** The owner refuses the answer the person chose, not the change, by its code: what the card then says. Anything else is the
 * owner's plain refusal. */
const ANSWER_REFUSED:Readonly<Record<string,ChangeCardRefusal>>=Object.freeze({replaces_annual_leave:'openApprovals'});

/** Only the card's own human inputs, as the person typed them: trimmed, empty left out, bounded. A decision is one of
 * the two answers; a rejection needs the person's reason. Anything else posted is ignored. */
function humanOf(allowed:readonly ChangeCardHumanInput[],posted:unknown):Readonly<{ok:true;human:Record<string,string>}>|Readonly<{ok:false;reason:ChangeCardRefusal}>{
 const given=typeof posted==='object'&&posted!==null&&!Array.isArray(posted)?posted as Record<string,unknown>:{};
 const human:Record<string,string>={};
 for(const key of allowed){
  const value=given[key];
  if(value===undefined||value===null)continue;
  if(typeof value!=='string')return {ok:false,reason:'invalid'};
  const trimmed=value.trim();
  if(trimmed.length>TEXT_MAX)return {ok:false,reason:'invalid'};
  if(trimmed)human[key]=trimmed;
 }
 if(allowed.includes('decision')){
  if(human.decision!=='approved'&&human.decision!=='rejected')return {ok:false,reason:'decisionRequired'};
  if(human.decision==='rejected'&&!human.rejectReason)return {ok:false,reason:'reasonRequired'};
  // An approval carries no rejection reason.
  if(human.decision==='approved')delete human.rejectReason;
 }
 return {ok:true,human};
}

/** The registry action a contract's card serves (./card.ts CHAT_CHANGE_CONTRACTS), or null. */
function actionOf(contract:string):ChatChangeAction|null{
 for(const [action,contracts] of Object.entries(CHAT_CHANGE_CONTRACTS) as [ChatChangeAction,readonly string[]][])if(contracts.includes(contract))return action;
 return null;
}

function doneFor(contract:string,human:Readonly<Record<string,string>>):ChangeCardDone{
 if(contract==='leave.cancel_own_request')return 'leaveWithdrawn';
 if(contract==='leave.request_cancellation')return 'cancellationRequested';
 if(contract==='leave.decide_request')return human.decision==='rejected'?'decisionRejected':'decisionRecorded';
 return 'leaveSubmitted';
}

/** Confirm a card as the person on it, with what they typed (`human`). */
export async function confirmChatChange(supplied:SessionContext,token:unknown,human:unknown,now=Date.now()):Promise<ChangeCardResult>{
 const ctx:SessionContext={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
 let card:ReturnType<typeof openChangeCard>;
 try{card=openChangeCard(ctx,token,now);}
 catch(error){if(error instanceof ChangeCardTokenRefused)return refused(error.reason);throw error;}
 const contract=toolByName(card.contract),action=actionOf(card.contract);
 if(!contract||!action)return refused('invalid');
 const typed=humanOf(card.humanInputs,human);
 if(!typed.ok)return refused(typed.reason);
 const page=PAGE[card.contract];
 try{
  const result=await withAgentActionPauseScope(action,()=>confirmContractChange(ctx,contract,card.reviewId,card.confirmKey,typed.human,{shownDigest:card.shownDigest}));
  if(result.outcome==='committed')return Object.freeze({kind:'done' as const,done:doneFor(card.contract,typed.human)});
  if(result.outcome==='closed'){
   return refused(result.record.state==='expired'?'expired':'retired',page);
  }
  if(result.outcome==='refused'){
   switch(result.reason){
    case 'expired':return refused('expired');
    case 'stale':case 'answer_changed':case 'version_changed':return refused('changed');
    case 'access_changed':case 'mandate_ended':return refused('access');
    case 'ai_stopped':return refused('aiStopped',page);
    case 'owner_refused':return refused('ownerRefused',page);
    default:return refused('unavailable');
   }
  }
  if(result.outcome==='busy')return refused('busy',page);
  // Nothing is recorded and the card stays open: the person may still give the other answer here.
  if(result.outcome==='answer_refused')return refused((result.code&&ANSWER_REFUSED[result.code])||'ownerRefused',page);
  // Slice S4: the card shows another preview than the one recorded while the change itself still matches the record (a
  // card the person was never given: prepare shows exactly the recorded preview). Nothing is recorded; ask again.
  if(result.outcome==='reopen')return refused('changed');
  // Slice S4: a daily, monthly or concurrent AI limit. Nothing is recorded and the record stays open; the page works.
  if(result.outcome==='try_later')return refused('aiStopped',page);
  // A new outcome fails the type check until it has its own answer here.
  result satisfies never;
  return refused('unavailable');
 }catch(error){
  if(error instanceof ChangeReviewError){
   if(error.code==='not_yours')return refused('access');
   if(error.code==='malformed')return refused('invalid');
   if(error.code==='busy')return refused('busy',page);
   return refused('unavailable');
  }
  if(error instanceof ChangeGuardRefusal)return refused(error.code==='ai_stopped'?'aiStopped':'access');
  if(error instanceof AiAllowanceError)return refused('aiStopped',page);
  throw error;
 }
}

/** Discard: the record is closed as declined, so the card cannot be confirmed later. */
export async function discardChatChange(supplied:SessionContext,token:unknown,now=Date.now()):Promise<ChangeCardResult>{
 const ctx:SessionContext={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
 let card:ReturnType<typeof openChangeCard>;
 try{card=openChangeCard(ctx,token,now);}
 catch(error){
  // A card past its expiry has nothing to decline: it is hidden all the same.
  if(error instanceof ChangeCardTokenRefused)return error.reason==='expired'?Object.freeze({kind:'discarded' as const}):refused('invalid');
  throw error;
 }
 try{
  const result=await declineChange(ctx,card.reviewId);
  if(result.outcome==='busy')return refused('busy',PAGE[card.contract]);
  return Object.freeze({kind:'discarded' as const});
 }catch(error){
  if(error instanceof ChangeReviewError)return error.code==='not_yours'?refused('access'):error.code==='busy'?refused('busy'):refused('unavailable');
  throw error;
 }
}
