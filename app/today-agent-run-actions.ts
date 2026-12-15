'use server';

import type {SessionContext} from '@/db/client';
import {getBrowserCommandSession} from '@/lib/session';
import {AgentRunAdmissionError,AgentRunCardError,cancelAgentRun,confirmAgentRunCard,discardAgentRunCard,openAgentRunCard,
 type AgentRunCardAnswer} from '@/core/agent-run';
import {RUN_DURATIONS,isCardRefusal,type CardRefusal} from '@/components/agent-helpers/run-words';

/** AI-native S7: the actions of Today's "Your AI helpers" section and of the AI helpers page's runs (ADR 2026-12-14, S7
 * addendum section 6).
 *
 * Each checks on the server that the caller is a signed-in login and not an agent, then calls the owner
 * (core/agent-run/today.ts, admit.ts), which answers only for the caller's own run: a run or card that is not theirs is
 * refused there, whatever the browser sent. Confirm passes what the person typed and the digest of the card they were
 * shown, so a card drawn on other facts is refused as changed instead of committed. Values only, never a redirect. */

const DAY=/^\d{4}-\d{2}-\d{2}$/;
const TEXT_MAX=2000;

async function signedIn():Promise<SessionContext|null>{
 let ctx:SessionContext;
 try{ctx=await getBrowserCommandSession();}catch{return null;}
 return ctx?.userId&&!ctx.agent?ctx:null;
}
const text=(value:unknown,max=200):string|null=>typeof value==='string'&&value.length>0?value.slice(0,max):null;
const day=(value:unknown):string|null=>typeof value==='string'&&DAY.test(value)?value:null;
const num=(value:unknown):number|null=>{
 const n=typeof value==='number'?value:typeof value==='string'&&value.trim()!==''?Number(value):NaN;
 return Number.isFinite(n)?n:null;
};

/** What the card shows, projected from the owner's own preview: no ids, only the leave's words and figures. */
export type AgentRunCardView=Readonly<{leaveType:string|null;startDate:string|null;endDate:string|null;days:number|null;durationType:string|null;
 balanceAfter:number|null}>;
export type AgentRunCardOpenResult=
 |Readonly<{kind:'card';reviewId:string;shownDigest:string;change:'apply'|'cancel'|'other';expiresAt:string;reasonField:boolean;remarkField:boolean;
   view:AgentRunCardView}>
 |Readonly<{kind:'ownerRefused';reviewId:string;expiresAt:string}>
 |Readonly<{kind:'changed';reviewId:string;expiresAt:string}>
 |Readonly<{kind:'noCard'}>
 |Readonly<{kind:'refused';reason:'access'|'invalid'|'unavailable'}>;

function viewOf(review:unknown,apply:boolean):AgentRunCardView&Readonly<{remarkRequired:boolean}>{
 const r=(typeof review==='object'&&review!==null?review:{}) as Record<string,unknown>;
 const duration=text(r.durationType,20);
 return Object.freeze({leaveType:text(r.leaveTypeName),startDate:day(r.startDate),endDate:day(r.endDate)??day(r.startDate),days:num(r.days),
  durationType:duration&&(RUN_DURATIONS as readonly string[]).includes(duration)?duration:null,balanceAfter:apply?num(r.availableAfter):null,
  remarkRequired:apply&&r.remarkRequired===true});
}
const cardRefusal=(error:unknown):AgentRunCardOpenResult|null=>error instanceof AgentRunCardError
 ?{kind:'refused',reason:error.code==='invalid'?'invalid':error.code==='not_yours'?'access':'unavailable'}:null;

/** Opens the card a run of the caller's waits on, on demand. */
export async function openAgentRunCardAction(runId:unknown):Promise<AgentRunCardOpenResult>{
 const ctx=await signedIn();
 if(!ctx)return {kind:'refused',reason:'access'};
 if(typeof runId!=='string')return {kind:'refused',reason:'invalid'};
 try{
  const opened=await openAgentRunCard(ctx,runId);
  switch(opened.kind){
   case 'card':{
    const apply=opened.contract==='leave.apply',cancel=opened.contract==='leave.cancel_own_request';
    const {remarkRequired,...view}=viewOf(opened.review,apply);
    return {kind:'card',reviewId:opened.reviewId,shownDigest:opened.reviewedDigest,change:apply?'apply':cancel?'cancel':'other',expiresAt:opened.expiresAt,
     reasonField:opened.humanInputs.includes('reason'),remarkField:remarkRequired&&opened.humanInputs.includes('employeeRemark'),view};
   }
   case 'owner_refused':return {kind:'ownerRefused',reviewId:opened.reviewId,expiresAt:opened.expiresAt};
   case 'changed':return {kind:'changed',reviewId:opened.reviewId,expiresAt:opened.expiresAt};
   default:return {kind:'noCard'};
  }
 }catch(error){
  const known=cardRefusal(error);
  if(known)return known;
  throw error;
 }
}

export type AgentRunCardResult=Readonly<{kind:'done'}>|Readonly<{kind:'discarded'}>|Readonly<{kind:'refused';reason:CardRefusal}>;
function answerOf(answer:AgentRunCardAnswer):AgentRunCardResult{
 if(answer.kind==='refused')return {kind:'refused',reason:isCardRefusal(answer.reason)?answer.reason:'unavailable'};
 return answer.kind==='done'?{kind:'done'}:{kind:'discarded'};
}
const answerRefusal=(error:unknown):AgentRunCardResult|null=>error instanceof AgentRunCardError
 ?{kind:'refused',reason:error.code==='invalid'?'invalid':error.code==='not_yours'?'access':'unavailable'}:null;

/** Confirm: the card of the caller's own run, with what they typed and the digest of the card they were shown. */
export async function confirmAgentRunCardAction(input:Readonly<{runId:string;reviewId:string;shownDigest:string;reason?:string;employeeRemark?:string}>)
 :Promise<AgentRunCardResult>{
 const ctx=await signedIn();
 if(!ctx)return {kind:'refused',reason:'access'};
 if(typeof input?.runId!=='string'||typeof input.reviewId!=='string'||typeof input.shownDigest!=='string')return {kind:'refused',reason:'invalid'};
 const human:Record<string,string>={};
 for(const key of ['reason','employeeRemark'] as const){
  const value=input[key];
  if(value===undefined||value===null||value==='')continue;
  if(typeof value!=='string'||value.length>TEXT_MAX)return {kind:'refused',reason:'invalid'};
  human[key]=value;
 }
 try{return answerOf(await confirmAgentRunCard(ctx,input.runId,input.reviewId,human,input.shownDigest));}
 catch(error){
  const known=answerRefusal(error);
  if(known)return known;
  throw error;
 }
}

/** "Don't do it": declines the card of the caller's own run, so it can never be confirmed later. */
export async function discardAgentRunCardAction(input:Readonly<{runId:string;reviewId:string}>):Promise<AgentRunCardResult>{
 const ctx=await signedIn();
 if(!ctx)return {kind:'refused',reason:'access'};
 if(typeof input?.runId!=='string'||typeof input.reviewId!=='string')return {kind:'refused',reason:'invalid'};
 try{return answerOf(await discardAgentRunCard(ctx,input.runId,input.reviewId));}
 catch(error){
  const known=answerRefusal(error);
  if(known)return known;
  throw error;
 }
}

export type AgentRunCancelResult=Readonly<{kind:'cancelled';ended:boolean}>|Readonly<{kind:'refused';reason:'access'|'invalid'}>;
/** Cancel: stops one of the caller's own open runs; a card it prepared is declined with it. */
export async function cancelAgentRunAction(runId:unknown):Promise<AgentRunCancelResult>{
 const ctx=await signedIn();
 if(!ctx)return {kind:'refused',reason:'access'};
 if(typeof runId!=='string')return {kind:'refused',reason:'invalid'};
 try{
  const cancelled=await cancelAgentRun(ctx,runId);
  // A run that is not mid-step ends at once (its card declined with it); a running one stops after its step.
  return {kind:'cancelled',ended:cancelled.state!=='running'};
 }catch(error){
  if(error instanceof AgentRunAdmissionError)return {kind:'refused',reason:error.code==='invalid'?'invalid':'access'};
  throw error;
 }
}
