/** AI-native rebuild, slice S7 — the person's AI helper runs on Today, and the card a run waits on (ADR 2026-12-14,
 * S7 addendum section 6; S7 brief item 4).
 *
 * readTodayAgentRuns: the caller's own runs that are open or finished in the last 3 days, at most 10, the open ones
 * first, newest first, then the finished ones, most recently finished first, in one statement (app.ai_agent_run_today,
 * 9540): codes and ids, the waiting card's contract, expiry and state, and for an open run the goal's dates, half-day
 * code and leave type name. The screen keeps that order (components/today/agent-runs-slot.tsx orderedTodayRuns).
 *
 * openAgentRunCard: the card a run of the caller's waits on, opened on demand. One statement finds the run on the
 * caller's Today; then the checkpoint's own starter open (core/checkpoint openContractChangeAsStarterTx) nominates its
 * waiting card (app.ai_change_review_nominate: the caller must be its starter, the grantor), opens the input it holds
 * sealed with the checkpoint's own envelope and checks, and gives the owner's preview, under the caller, of the change
 * the agent prepared. Nothing is recorded.
 *
 * confirmAgentRunCard: the person confirms the card (core/checkpoint confirmContractChange) with a fresh confirm key
 * and only the contract's own human inputs (for leave.apply, the reason and remark). Everything is checked again
 * there, under the person's fresh session: the record is theirs and prepared, the guards, the mandate (personRunServer's
 * mandateTx), the owner's preview and the AI controls. discardAgentRunCard: "Don't do it", the card declined
 * (declineChange). Either ends the card; the 9520 trigger wakes the run and the resume tick continues it. Cancel stays
 * cancelAgentRun (./admit.ts).
 *
 * Only the grantor may open, confirm or discard: every entry point first finds the run and card among the caller's own
 * runs (the Today reader filters on the grantor), and the checkpoint refuses anyone who is not the record's starter.
 *
 * READ BUDGET. Today: one statement. Open: the Access lock (shared), the run on Today, the assistant guard, the custody
 * statement and the owner's preview, in one transaction. Confirm and discard: one statement that finds the card on the caller's Today,
 * then S3's own paths. test/agent-run-today-db.test.ts counts them. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {AiAllowanceError} from '../../lib/ai/types';
import {lockAccessConfigurationTx} from '../access-configuration-lock';
import {confirmContractChange,declineChange,openContractChangeAsStarterTx} from '../checkpoint/contract-path';
import {ChangeGuardRefusal,type ChangeConfirmed} from '../checkpoint/path';
import {ChangeReviewError} from '../checkpoint/record';
import {toolByName} from '../tool-contract';

/** Runs Today lists at most (the reader's own bound). */
export const TODAY_AGENT_RUNS_MAX=10;
export const AGENT_RUN_STATES=Object.freeze(['proposed','running','awaiting_human','completed','refused','failed','cancelled','uncertain'] as const);
export type AgentRunState=(typeof AGENT_RUN_STATES)[number];

export type TodayAgentRunCard=Readonly<{contract:string;expiresAt:string;state:string}>;
export type TodayAgentRunGoal=Readonly<{intent:string|null;startDate:string|null;endDate:string|null;durationType:string|null;leaveTypeName:string|null}>;
export type TodayAgentRun=Readonly<{runId:string;state:AgentRunState;reason:string|null;skillKey:string;companyId:string;createdAt:string;
 finishedAt:string|null;waitingReviewId:string|null;card:TodayAgentRunCard|null;goal:TodayAgentRunGoal|null}>;

export class AgentRunCardError extends Error{
 constructor(readonly code:'invalid'|'not_yours'|'unavailable'){super('This card is not available.');this.name='AgentRunCardError';}
}

const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX64=/^[a-f0-9]{64}$/;
const guid=(value:unknown):string|null=>typeof value==='string'&&GUID.test(value)?value.toLowerCase():null;
const str=(value:unknown):string|null=>typeof value==='string'&&value!==''?value:null;
const obj=(value:unknown):Record<string,unknown>|null=>typeof value==='object'&&value!==null&&!Array.isArray(value)?value as Record<string,unknown>:null;
const malformed=():never=>{throw new AgentRunCardError('unavailable');};

function todayRun(value:unknown):TodayAgentRun{
 const v=obj(value)??malformed();
 const runId=guid(v.runId)??malformed(),companyId=guid(v.companyId)??malformed();
 const state=(AGENT_RUN_STATES as readonly string[]).includes(v.state as string)?v.state as AgentRunState:malformed();
 const card=obj(v.card),goal=obj(v.goal);
 return Object.freeze({runId,state,reason:str(v.reason),skillKey:str(v.skillKey)??malformed(),companyId,createdAt:str(v.createdAt)??malformed(),
  finishedAt:str(v.finishedAt),waitingReviewId:guid(v.waitingReviewId),
  card:card?Object.freeze({contract:str(card.contract)??malformed(),expiresAt:str(card.expiresAt)??malformed(),state:str(card.state)??malformed()}):null,
  goal:goal?Object.freeze({intent:str(goal.intent),startDate:str(goal.startDate),endDate:str(goal.endDate),durationType:str(goal.durationType),
   leaveTypeName:str(goal.leaveTypeName)}):null});
}

/** The caller's own helper runs for Today. One statement. */
export async function readTodayAgentRuns(ctx:SessionContext):Promise<readonly TodayAgentRun[]>{
 const [row]=await withTenant(ctx,tx=>tx.execute<{v:unknown}>(sql`select app.ai_agent_run_today(${TODAY_AGENT_RUNS_MAX}::integer) as v`),
  {readOnlySnapshot:true});
 const list=Array.isArray(row?.v)?row.v:[];
 return Object.freeze(list.map(todayRun));
}

// ── The card ──

export type AgentRunCardOpened=
 /** The card: the owner's preview of the change, under the person now (`review` is the owner's own card content). */
 |Readonly<{kind:'card';runId:string;reviewId:string;contract:string;expiresAt:string;humanInputs:readonly string[];reviewedDigest:string;
  review:unknown}>
 /** The owner refuses the change for the person now, by its code: confirming would be refused too. */
 |Readonly<{kind:'owner_refused';runId:string;reviewId:string;contract:string;expiresAt:string;code:string|null}>
 /** The contract has a newer revision than the card: confirming is refused as version_changed. */
 |Readonly<{kind:'changed';runId:string;reviewId:string;contract:string;expiresAt:string}>
 /** The run waits on no card now (it moved on, or the card ended). */
 |Readonly<{kind:'no_card';runId:string}>;

const reviewError=(error:unknown):AgentRunCardError|null=>{
 if(error instanceof AgentRunCardError)return error;
 if(error instanceof ChangeReviewError)return new AgentRunCardError(error.code==='not_yours'?'not_yours':error.code==='malformed'?'invalid':'unavailable');
 const code=(error as {code?:string;cause?:{code?:string}})?.code??(error as {cause?:{code?:string}})?.cause?.code;
 return code==='42501'?new AgentRunCardError('not_yours'):null;
};

/** Opens the card a run of the caller's waits on: the owner's preview under the caller, for the card. 'not_yours' when
 * the run is not on the caller's Today or the card is not theirs to answer. */
export async function openAgentRunCard(ctx:SessionContext,runId:string):Promise<AgentRunCardOpened>{
 const run=guid(runId);
 if(!run)throw new AgentRunCardError('invalid');
 if(!ctx.userId||ctx.agent)throw new AgentRunCardError('not_yours');
 try{
  return await withTenant(ctx,async tx=>{
   // The owner's preview may lock the owner's records: Access first, shared, as an approver's open takes it.
   await lockAccessConfigurationTx(tx,ctx.tenantId);
   const [row]=await tx.execute<{run:unknown}>(sql`select x as run from jsonb_array_elements(app.ai_agent_run_today(${TODAY_AGENT_RUNS_MAX}::integer)) x
    where x->>'runId'=${run} limit 1`);
   if(!row?.run)throw new AgentRunCardError('not_yours');
   const today=todayRun(row.run);
   if(!today.waitingReviewId||!today.card)return Object.freeze({kind:'no_card' as const,runId:run});
   const contract=toolByName(today.card.contract),terms=contract?.change;
   if(!contract||!terms)throw new AgentRunCardError('unavailable');
   // The checkpoint's own starter open: the record nominated as the caller's, its sealed input opened and checked.
   const opened=await openContractChangeAsStarterTx(tx,ctx,contract,today.waitingReviewId);
   const record=opened.record;
   if(record.runKind!=='mandate'||record.runId.toLowerCase()!==run||record.id.toLowerCase()!==today.waitingReviewId)throw new AgentRunCardError('not_yours');
   if(opened.kind==='closed')return Object.freeze({kind:'no_card' as const,runId:run});
   const base={runId:run,reviewId:record.id,contract:record.contract,expiresAt:record.expiresAt};
   if(opened.kind==='changed')return Object.freeze({kind:'changed' as const,...base});
   const preview=opened.preview;
   if(!preview.allowed)return Object.freeze({kind:'owner_refused' as const,...base,code:preview.code??null});
   return Object.freeze({kind:'card' as const,...base,humanInputs:Object.freeze(terms.humanInputs.slice()),reviewedDigest:preview.reviewedDigest,
    review:preview.review??null});
  });
 }catch(error){
  if(error instanceof ChangeGuardRefusal)throw new AgentRunCardError('not_yours');
  throw reviewError(error)??error;
 }
}

/** What a confirm or a discard came to, for the card. */
export type AgentRunCardRefusal='expired'|'retired'|'changed'|'access'|'aiStopped'|'ownerRefused'|'busy'|'tryLater'|'invalid'|'unavailable';
export type AgentRunCardAnswer=Readonly<{kind:'done'}>|Readonly<{kind:'discarded'}>|Readonly<{kind:'refused';reason:AgentRunCardRefusal}>;
const refusedAs=(reason:AgentRunCardRefusal):AgentRunCardAnswer=>Object.freeze({kind:'refused' as const,reason});
const TEXT_MAX=2000;

/** The card's contract, when the run is on the caller's Today and waits on that very card. One statement. */
async function ownCard(ctx:SessionContext,runId:unknown,reviewId:unknown):Promise<Readonly<{reviewId:string;contract:string}>>{
 const run=guid(runId),review=guid(reviewId);
 if(!run||!review)throw new AgentRunCardError('invalid');
 if(!ctx.userId||ctx.agent)throw new AgentRunCardError('not_yours');
 const [row]=await withTenant(ctx,tx=>tx.execute<{contract:string|null}>(sql`select x->'card'->>'contract' as contract
   from jsonb_array_elements(app.ai_agent_run_today(${TODAY_AGENT_RUNS_MAX}::integer)) x
   where x->>'runId'=${run} and x->>'waitingReviewId'=${review} limit 1`),{readOnlySnapshot:true});
 if(!row?.contract)throw new AgentRunCardError('not_yours');
 return {reviewId:review,contract:row.contract};
}

/** Only the contract's own human inputs, as the person typed them: trimmed, empty left out, at most 2000 characters.
 * Anything else posted is ignored. Null when a value is not text or is too long. */
function humanInputsOf(allowed:readonly string[],posted:unknown):Record<string,string>|null{
 const given=obj(posted)??{};
 const human:Record<string,string>={};
 for(const key of allowed){
  const value=given[key];
  if(value===undefined||value===null)continue;
  if(typeof value!=='string')return null;
  const trimmed=value.trim();
  if(trimmed.length>TEXT_MAX)return null;
  if(trimmed)human[key]=trimmed;
 }
 return human;
}
function answered(result:ChangeConfirmed):AgentRunCardAnswer{
 switch(result.outcome){
  case 'committed':return Object.freeze({kind:'done' as const});
  case 'closed':return refusedAs(result.record.state==='expired'?'expired':'retired');
  case 'refused':
   switch(result.reason){
    case 'expired':return refusedAs('expired');
    case 'stale':case 'answer_changed':case 'version_changed':return refusedAs('changed');
    case 'access_changed':case 'mandate_ended':return refusedAs('access');
    case 'ai_stopped':return refusedAs('aiStopped');
    case 'owner_refused':return refusedAs('ownerRefused');
    default:return refusedAs('unavailable');
   }
  case 'busy':return refusedAs('busy');
  case 'reopen':return refusedAs('changed');
  // The owner refuses the answer, not the change. A helper's card asks no decision (agents.ts NEVER_AN_AGENT_SKILL), so there is no
  // other answer to send the person to here, as the chat's card does (core/change-cards/confirm.ts).
  case 'answer_refused':return refusedAs('ownerRefused');
  case 'try_later':return refusedAs('tryLater');
  // A new outcome fails the type check until it has its own answer here.
  default:result satisfies never;return refusedAs('unavailable');
 }
}
function answerError(error:unknown):AgentRunCardAnswer|null{
 if(error instanceof ChangeReviewError){
  const code=error.code;
  return code==='not_yours'?refusedAs('access'):code==='malformed'?refusedAs('invalid'):code==='busy'?refusedAs('busy'):refusedAs('unavailable');
 }
 if(error instanceof ChangeGuardRefusal)return refusedAs(error.code==='ai_stopped'?'aiStopped':'access');
 if(error instanceof AiAllowanceError)return refusedAs('aiStopped');
 return null;
}

/** Confirm: the person answers the card of their own run with what they typed (`human`; only the contract's human
 * inputs are taken). `shownDigest` is the reviewedDigest openAgentRunCard returned, when the card was drawn from it: a
 * card drawn on other facts is then refused as changed instead of committing. 'not_yours' (AgentRunCardError) when the
 * run is not on the caller's Today or waits on another card. */
export async function confirmAgentRunCard(ctx:SessionContext,runId:string,reviewId:string,human:unknown={},shownDigest?:string):Promise<AgentRunCardAnswer>{
 if(shownDigest!==undefined&&(typeof shownDigest!=='string'||!HEX64.test(shownDigest)))throw new AgentRunCardError('invalid');
 const card=await ownCard(ctx,runId,reviewId);
 const contract=toolByName(card.contract);
 if(!contract?.change)return refusedAs('unavailable');
 const typed=humanInputsOf(contract.change.humanInputs,human);
 if(!typed)return refusedAs('invalid');
 try{
  return answered(await confirmContractChange(ctx,contract,card.reviewId,randomUUID(),typed,shownDigest===undefined?{}:{shownDigest}));
 }catch(error){
  const known=answerError(error);
  if(known)return known;
  throw error;
 }
}

/** "Don't do it": the card of the person's own run is declined, so it can never be confirmed later. */
export async function discardAgentRunCard(ctx:SessionContext,runId:string,reviewId:string):Promise<AgentRunCardAnswer>{
 const card=await ownCard(ctx,runId,reviewId);
 try{
  const result=await declineChange(ctx,card.reviewId);
  if(result.outcome==='closed')return result.record.state==='declined'?Object.freeze({kind:'discarded' as const}):refusedAs(result.record.state==='expired'?'expired':'retired');
  return answered(result);
 }catch(error){
  const known=answerError(error);
  if(known)return known;
  throw error;
 }
}
