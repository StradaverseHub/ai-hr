/** AI-native rebuild, slice S3 — the one change path (ADR 2026-12-14 AI-native rebuild, S3 addendum, section 2).
 *
 * Every change an agent asks for goes: prepare (the checkpoint decides) → card → confirm (the contract's owner writes)
 * or a recorded refusal. The owner keeps its preview and its write; this module owns the order, the locks around them,
 * the digests, the sealed input and the record. Part 1 is dormant: no live tool calls it until S3b converts a contract.
 *
 * Lock order (the same as the screen path and the AI Centre's stop switch, so none can deadlock another):
 *  1. Access: at confirm the owner's own lock in the owner's mode (ChangeOwnerSteps.lockTx); at prepare Access shared,
 *     which every later check (the server's guard, the owner's preview) joins. Prepare never takes it exclusively;
 *  2. at confirm, the record row FOR UPDATE NOWAIT: it never waits, so it cannot close a cycle;
 *  3. the AI control check, last, just before the write: it joins the Access mode held, never upgrades, and takes the
 *     tenant's AI-control lock, which is then held only from there to commit, so prepares and confirms of one tenant
 *     do not queue behind each other's previews. Every holder of that lock takes Access first (the stop switch takes
 *     it exclusively), so a stop waits for a prepare or confirm that already holds Access, and one that comes after
 *     a stop waits on Access and then sees it. An owner that reads the AI pause itself (the own-leave source behind
 *     leave.edit_own_request and leave.cancel_own_request) takes that lock at its preview, still after Access, so
 *     the order holds but the lock is held from the preview on; a pause it reports is recorded as ai_stopped.
 * At confirm, between the record row and the AI control check: the server's guards under the confirmer's fresh
 * session, the owner's preview again (its digest must equal the one the card showed and the one reviewed) and the
 * rule again; after it, the owner's write and the receipt, all in that one transaction. The contract and rule
 * versions are compared first, before the sealed input is read with today's schema. Any refusal rolls the
 * transaction back; a second short transaction records the refusal (ADR-0084). "Busy", "not yours" and faults (a
 * timeout, a lost connection) are not recorded, and the card stays open.
 *
 * A mandate run (slice S4, core/agent-run) uses the same order. Its server supplies the record writers for a session
 * acting for an agent (9520's acting definers) and its own step guard; prepare may then record "do it" with its sealed
 * input, and commitMandateChange carries it out as the agent in a second transaction, under the release gate. A person
 * run never records "do it".
 *
 * Human inputs (a reason, a decision) are never part of what the model asks for: prepare refuses an input that carries
 * one, the intent digest covers the model's input only, and the person types them on the card. Confirm merges them in,
 * checks the whole input with the contract's own schema, and hands it to the owner's preview and write; the owner's
 * reviewed digest leaves them out. */
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {withTenant,type SessionContext,type Tx} from '../../db/client';
import {lockAccessConfigurationTx} from '../access-configuration-lock';
import {assertAiCentreRunningSharedTx,assertAiCentreRunningTx} from '../ai-centre-control';
import {AiAllowanceError} from '../../lib/ai/types';
import {createReviewEnvelope} from '../assistant-actions/review-envelope';
import {
 CHECKPOINT_RULE_VERSION,checkpointNeedsUnusual,decideCheckpoint,
 type CheckpointAffects,type CheckpointAlwaysAPerson,type CheckpointDecision,type CheckpointDial,type CheckpointFacts,type CheckpointRun,
} from './rule';
import {
 ChangeReviewError,closeChangeReviewTx,completeChangeReviewTx,lockChangeReviewTx,nominateChangeReviewTx,openChangeReviewAsApproverTx,
 prepareChangeReviewTx,publicChangeReview,type ChangeReviewActingWriters,
 type ChangeReviewApproverInput,type ChangeReviewCustody,type ChangeReviewReceipt,type ChangeReviewRecord,type ChangeReviewRefusal,
 type SealedChangeInput,
} from './record';

/** The facts a contract declares once (part 2 maps the S1 tool-contract facts onto these). */
export type ChangeStaticFacts=Readonly<{undo:boolean;movesMoney:boolean;affects:CheckpointAffects;regulated:boolean;
 alwaysAPerson:CheckpointAlwaysAPerson|null;changesControls:boolean;decision:boolean}>;
/** What the owner's preview may add for this one change. Live facts only ever tighten the declared ones. */
export type ChangeLiveFacts=Readonly<{cannotUndo?:true;movesMoney?:true;affects?:CheckpointAffects}>;
export type ChangeSubject=Readonly<{kind:string;id:string|null;employmentId:string|null}>;
/** The owner's preview under one person. `allowed` false is the owner's refusal for that person (no authority). */
export type ChangePreview=Readonly<{allowed:true;reviewedDigest:string;companyId:string;subject:ChangeSubject|null;live?:ChangeLiveFacts;
  /** What the card shows; the record never stores it. */
  review?:unknown}>
 |Readonly<{allowed:false;companyId:string|null;subject:ChangeSubject|null;
  /** The owner's refusal, by its code, when it named one. Returned to the caller of prepare; the record says no_authority. */
  code?:string|null;
  /** It refuses only what the person typed or chose on the card, not the change. At their confirm nothing is recorded then
   * and the card stays open (`answer_refused`), as for an answer that is missing. */
  answerOnly?:true}>;
/** The owner refused at commit, by its code (for a contract, a declared refusal). Confirm records it as owner_refused. */
export class ChangeOwnerRefusal extends Error{
 constructor(readonly code:string){super('The owner refused the change.');this.name='ChangeOwnerRefusal';}
}

/** The contract's owner, as the path sees it. Every step runs in the path's transaction under the given session. */
export interface ChangeOwnerSteps<I>{
 readonly contract:string;
 readonly revision:number;
 readonly facts:ChangeStaticFacts;
 /** Optional input keys only a person gives, on the card. A prepared input never carries them. */
 readonly humanInputs:readonly string[];
 /** Strict input check: throws on anything that is not this contract's input. */
 parseInput(value:unknown):I;
 /** Confirm step 1: the owner's own lock, in the owner's mode (for Leave, lockLeaveRequestDependenciesTx). It MUST take
  * the Access configuration lock (shared or exclusive): the record row is locked only after Access is held
  * (app.ai_change_review_lock refuses otherwise, and every confirm would then answer not_yours). */
 lockTx(tx:Tx,ctx:SessionContext,input:I):Promise<void>;
 /** The owner's preview under `ctx`: its digest, the subject and live facts, or its refusal. Reads only. */
 previewTx(tx:Tx,ctx:SessionContext,input:I):Promise<ChangePreview>;
 /** Is this change unusual for the company (one bounded statement)? Read only when "do it" is otherwise possible. */
 unusualTx?(tx:Tx,ctx:SessionContext,input:I):Promise<boolean>;
 readonly unusualVersion?:string;
 /** A decision contract's native deciders for this input (the owner's resolver, one statement). */
 approversTx?(tx:Tx,ctx:SessionContext,input:I):Promise<readonly ChangeReviewApproverInput[]>;
 /** The owner's write under the confirmer, after every check, in the confirm transaction. Throws ChangeOwnerRefusal
  * for a refusal the owner names. */
 commitTx(tx:Tx,ctx:SessionContext,input:I,preview:Extract<ChangePreview,{allowed:true}>):Promise<ChangeReviewReceipt>;
}

/** What the server knows about the run; the model supplies none of it. */
export type ChangeRun=Readonly<{kind:'person';runId:string;step:number;dial:CheckpointDial;outsideText:boolean}>
 |Readonly<{kind:'mandate';runId:string;step:number;dial:CheckpointDial;outsideText:boolean;mandateId:string;
  mandate:'covers'|'outside'|'ended'}>;
/** Why the server's guard refused, by its code: a typed refusal is recorded at confirm (`ai_stopped` as itself, any
 * other code as `access_changed`); any other error a guard throws is a fault, thrown and not recorded. */
export type ChangeGuardCode='caller_not_confirmed'|'not_allowed'|'ai_stopped';
export class ChangeGuardRefusal extends Error{
 constructor(readonly code:ChangeGuardCode){super('The change cannot be asked for now.');this.name='ChangeGuardRefusal';}
}
/** The server's own guards, checked at prepare and again under the confirmer at confirm. */
export type ChangePathServer=Readonly<{
 /** Principal, grant and module. Runs early, under Access only: it must not take the AI-control lock. */
 guardTx(tx:Tx,ctx:SessionContext):Promise<void>;
 /** The server's AI pause checks, run with the AI control check just before the write. They may take the AI-control
  * lock. Throws ChangeGuardRefusal('ai_stopped') or AiAllowanceError. */
 aiGateTx?(tx:Tx,ctx:SessionContext):Promise<void>;
 /** A mandate run's mandate now: does it still cover this contract, for this run? 'ended' also when the run was stopped. */
 mandateTx?(tx:Tx,ctx:SessionContext,mandateId:string,contract:string,runId:string):Promise<'covers'|'outside'|'ended'>;
 /** A mandate run's record writers (slice S4): the acting definers, for a session acting for an agent. Present exactly
  * on a mandate run's server; a person run's server never has them. */
 records?:ChangeReviewActingWriters;
 /** A mandate run's lease fence (the bulk-job capability), run first in every transaction of the run. */
 fenceTx?(tx:Tx):Promise<void>;
}>;

const HEX64=/^[a-f0-9]{64}$/;
/** Canonical JSON: keys sorted at every level, no undefined, finite numbers only. */
export function canonicalChangeJson(value:unknown):string{
 if(value===null||typeof value==='boolean'||typeof value==='string')return JSON.stringify(value);
 if(typeof value==='number'){if(!Number.isFinite(value))throw new TypeError('Not canonical JSON.');return JSON.stringify(value);}
 if(Array.isArray(value))return '['+value.map(canonicalChangeJson).join(',')+']';
 if(typeof value==='object'){
  const record=value as Record<string,unknown>;
  return '{'+Object.keys(record).filter(key=>record[key]!==undefined).sort().map(key=>JSON.stringify(key)+':'+canonicalChangeJson(record[key])).join(',')+'}';
 }
 throw new TypeError('Not canonical JSON.');
}
/** The intent digest: contract, revision, rule version, input and the subject ids, fixed at prepare. */
export function changeIntentDigest(v:Readonly<{contract:string;revision:number;ruleVersion:string;input:unknown;companyId:string|null;
 subjectKind:string|null;subjectId:string|null;subjectEmploymentId:string|null}>):string{
 return createHash('sha256').update(canonicalChangeJson({v:1,contract:v.contract,revision:v.revision,ruleVersion:v.ruleVersion,input:v.input,
  companyId:v.companyId,subject:{kind:v.subjectKind,id:v.subjectId,employmentId:v.subjectEmploymentId}}),'utf8').digest('hex');
}

type SealMeta=Readonly<{tenantId:string;reviewId:string;contract:string;intentDigest:string}>;
const sealedSchema=z.object({formatVersion:z.literal(1),kid:z.string().regex(/^[a-f0-9]{16}$/),wrappedDek:z.string().min(1).max(512),
 ciphertext:z.string().min(1).max(65536)}).strict();
/** The contract input, sealed under a per-record key whose wrapping and body are bound to the tenant, the record, the
 * contract and the intent digest: a sealed body moved to another record does not open. */
function envelopeFor<I>(steps:ChangeOwnerSteps<I>){
 return createReviewEnvelope<SealMeta,I,SealedChangeInput>({sealed:sealedSchema as unknown as z.ZodType<SealedChangeInput>,maxBytes:32768,
  identity:m=>({wrapAad:`ai-change-review:v1:wrap:${m.tenantId}:${m.reviewId}:${m.contract}`,
   bodyAad:`ai-change-review:v1:body:${m.tenantId}:${m.reviewId}:${m.contract}:${m.intentDigest}`}),
  checked:(_m,value)=>steps.parseInput(value),wire:body=>body,unavailable:()=>{throw new ChangeReviewError('unavailable');}});
}

function tightened(base:ChangeStaticFacts,live:ChangeLiveFacts|undefined){
 const rank:Record<CheckpointAffects,number>={self:0,others:1,many:2};
 const affects=live?.affects&&rank[live.affects]>rank[base.affects]?live.affects:base.affects;
 return {undo:base.undo&&live?.cannotUndo!==true,movesMoney:base.movesMoney||live?.movesMoney===true,affects};
}
const runState=(run:ChangeRun):CheckpointRun=>run.kind==='person'?'person':run.mandate==='covers'?'mandate_covers':run.mandate==='outside'?'mandate_outside':'mandate_ended';

export type ChangePrepared=Readonly<{record:ChangeReviewRecord;replayed:boolean;
 /** The owner's refusal code when its preview refused the starter; null otherwise. */
 ownerCode:string|null}>;
const carriesHumanInput=(steps:Readonly<{humanInputs:readonly string[]}>,value:unknown)=>
 typeof value==='object'&&value!==null&&steps.humanInputs.some(key=>Object.prototype.hasOwnProperty.call(value,key));
/** Prepare: one transaction, Access shared only. The server's guard, the input check, the owner's preview as the
 * starter, live facts, approvers when needed, the rule, then (last, see the lock order) the AI control check and the
 * server's AI gate, and the record (and, for "ask me" and "send to approver", the sealed input). "Do it" is not carried
 * out in S3 and throws `not_enabled`.
 *
 * A refusal at birth whose owner named no subject employment keeps no input in its intent digest: erasure finds a
 * record by its subject employment or its starter, so a digest over someone else's ids and dates would outlive their
 * erasure. */
export async function prepareChange<I>(ctx:SessionContext,server:ChangePathServer,steps:ChangeOwnerSteps<I>,run:ChangeRun,
 rawInput:unknown,options:Readonly<{undoesReviewId?:string|null}>={}):Promise<ChangePrepared>{
 if(carriesHumanInput(steps,rawInput))throw new ChangeReviewError('malformed');
 // A mandate run is recorded only through its server's acting writers; a person run never through them.
 const mandateRun=run.kind==='mandate';
 if(mandateRun!==(server.records!==undefined))throw new ChangeReviewError('not_enabled');
 return withTenant(ctx,async tx=>{
  // Access shared first: the guard and the owner's preview join it, and nothing here takes it exclusively.
  await lockAccessConfigurationTx(tx,ctx.tenantId);
  await server.guardTx(tx,ctx);
  const input=steps.parseInput(rawInput);
  const preview=await steps.previewTx(tx,ctx,input);
  const live=tightened(steps.facts,preview.allowed?preview.live:undefined);
  const holdsAuthority=preview.allowed;
  const state=runState(run);
  let approvers:readonly ChangeReviewApproverInput[]=[];
  if(steps.facts.decision&&run.kind==='mandate'&&state==='mandate_covers'&&!holdsAuthority&&steps.approversTx)
   approvers=await steps.approversTx(tx,ctx,input);
  const facts:CheckpointFacts={...steps.facts,...live,unusual:false,run:state,dial:run.dial,outsideText:run.outsideText,
   holdsAuthority,otherDecider:approvers.length>0};
  const unusual=checkpointNeedsUnusual(facts)&&steps.unusualTx?await steps.unusualTx(tx,ctx,input):null;
  const final:CheckpointFacts={...facts,unusual};
  const decision=decideCheckpoint(final);
  if(decision.answer==='do_it'&&!mandateRun)throw new ChangeReviewError('not_enabled');
  // The AI control check last: its tenant-wide lock is held only for the write that follows.
  const generation=await assertAiCentreRunningSharedTx(tx,ctx);
  await server.aiGateTx?.(tx,ctx);
  const id=randomUUID(),companyId=preview.companyId,subject=preview.subject;
  // A refusal at birth keeps no sealed input, so nothing needs its input digested; a sealed answer's digest is
  // checked against the sealed input at confirm.
  const digested=decision.answer==='refuse'&&!subject?.employmentId?null:input;
  const intentDigest=changeIntentDigest({contract:steps.contract,revision:steps.revision,ruleVersion:CHECKPOINT_RULE_VERSION,input:digested,
   companyId,subjectKind:subject?.kind??null,subjectId:subject?.id??null,subjectEmploymentId:subject?.employmentId??null});
  // "Do it" (a mandate run's only) is sealed too: the agent's commit is a second transaction that reads it back.
  const sealedAnswer=decision.answer==='ask_me'||decision.answer==='send_to_approver'||decision.answer==='do_it';
  const sealed=sealedAnswer?envelopeFor(steps).seal({tenantId:ctx.tenantId,reviewId:id,contract:steps.contract,intentDigest},input):null;
  const write=server.records?.prepareTx??prepareChangeReviewTx;
  const prepared=await write(tx,{record:{id,contract:steps.contract,contractRevision:steps.revision,
   ruleVersion:CHECKPOINT_RULE_VERSION,unusualVersion:unusual===null?null:steps.unusualVersion??null,runKind:run.kind,runId:run.runId,
   runStep:run.step,mandateId:run.kind==='mandate'?run.mandateId:null,companyId,subjectKind:subject?.kind??null,
   subjectId:subject?.id??null,subjectEmploymentId:subject?.employmentId??null,facts:final,decision,intentDigest,
   reviewedDigest:(decision.answer==='ask_me'||decision.answer==='do_it')&&preview.allowed?preview.reviewedDigest:null,aiGeneration:generation,
   undoesReviewId:options.undoesReviewId??null},sealed,approvers:decision.answer==='send_to_approver'?approvers:null});
  return Object.freeze({record:publicChangeReview(prepared.record),replayed:prepared.replayed,
   ownerCode:preview.allowed?null:typeof preview.code==='string'?preview.code:null});
 });
}

/** A confirm-time refusal: thrown inside the confirm transaction so it rolls back, then recorded on its own. */
class Refused extends Error{constructor(readonly reason:ChangeReviewRefusal|'expired'){super('Refused.');}}

/** The owner refuses the answer the person gave on the card, not the change: answered with the owner's code, never recorded. */
class AnswerRefused extends Error{constructor(readonly code:string|null){super('Answer refused.');}}

export type ChangeConfirmed=
 |Readonly<{outcome:'committed';record:ChangeReviewRecord;replayed:boolean}>
 /** Already ended before this confirm: committed under another confirm key, declined, expired or refused. */
 |Readonly<{outcome:'closed';record:ChangeReviewRecord}>
 |Readonly<{outcome:'refused';reason:ChangeReviewRefusal|'expired';record:ChangeReviewRecord|null;recorded:boolean}>
 /** Another confirm holds the record: read the card for the result, never confirm again blindly. */
 |Readonly<{outcome:'busy'}>
 /** The card was drawn on an older preview of a change that is otherwise still valid (an older tab): nothing is recorded,
  * the card stays open for everyone; draw it again. */
 |Readonly<{outcome:'reopen'}>
 /** The owner refuses the answer the person gave, by its code, and not the change: nothing is recorded and the card stays open for
  * another answer. */
 |Readonly<{outcome:'answer_refused';code:string|null}>
 /** A temporary AI limit (daily, monthly or concurrent) stopped this confirm: nothing is recorded and the card stays
  * open. Only a pause is recorded, as ai_stopped. */
 |Readonly<{outcome:'try_later';reason:'daily_limit'|'monthly_limit'|'concurrent_limit'}>;

function settled(record:ChangeReviewCustody,ctx:SessionContext,confirmKey:string):ChangeConfirmed{
 if(record.state==='committed'&&record.confirmKey===confirmKey&&record.decidedByUserId===ctx.userId)
  return Object.freeze({outcome:'committed',record:publicChangeReview(record),replayed:true});
 return Object.freeze({outcome:'closed',record:publicChangeReview(record)});
}

/** What the card that asks for the confirm showed. `shownDigest` is the digest of the owner's preview the card was drawn
 * with: an approver's card carries the one openChangeAsApprover returned (required); a starter's card may carry the
 * prepare preview's. Confirm compares it with the record's and with the owner's preview now, so a card drawn on other
 * facts (an older tab) never commits what a later one showed. */
export type ChangeCard=Readonly<{shownDigest?:string}>;

const versionsMoved=(record:ChangeReviewCustody,steps:Readonly<{revision:number;unusualVersion?:string}>)=>
 record.contractRevision!==steps.revision||record.ruleVersion!==CHECKPOINT_RULE_VERSION
 ||(record.unusualVersion!==null&&record.unusualVersion!==(steps.unusualVersion??null));

/** A temporary AI limit: answered, never recorded (the card stays open). */
class TryLater extends Error{constructor(readonly reason:'daily_limit'|'monthly_limit'|'concurrent_limit'){super('Try later.');}}
/** An AI allowance refusal: a pause is recorded as `ai_stopped`; a daily, monthly or concurrent limit is temporary and
 * answered unrecorded, so it never closes a card for good. */
function allowance(error:AiAllowanceError):Error{return error.reason==='paused'?new Refused('ai_stopped'):new TryLater(error.reason);}
/** A guard's typed refusal becomes a recorded refusal (a pause is `ai_stopped`, anything else it names
 * `access_changed`); any other error (a statement timeout, a lost connection) is a fault: thrown, not recorded, and
 * the card stays open. */
async function guardedAgain(work:()=>Promise<void>):Promise<void>{
 try{await work();}
 catch(error){
  if(error instanceof ChangeGuardRefusal)throw new Refused(error.code==='ai_stopped'?'ai_stopped':'access_changed');
  if(error instanceof AiAllowanceError)throw allowance(error);
  throw error;
 }
}
/** The owner's own step, with a pause it reports (AiAllowanceError) recorded as `ai_stopped`; anything else thrown. */
async function ownerPaused<T>(work:()=>Promise<T>):Promise<T>{
 try{return await work();}
 catch(error){if(error instanceof AiAllowanceError)throw allowance(error);throw error;}
}

/** Confirm a prepared record as its starter ("ask me") or an open approver ("send to approver"). `confirmKey` is the
 * random id the card drew: the same key again returns the same receipt. `human` holds what the person typed on the card,
 * only keys of the contract's human inputs (anything else is `malformed`). `card` says what the card showed. */
export async function confirmChange<I>(ctx:SessionContext,server:ChangePathServer,steps:ChangeOwnerSteps<I>,
 reviewId:string,confirmKey:string,human:Readonly<Record<string,unknown>>={},card:ChangeCard={}):Promise<ChangeConfirmed>{
 if(typeof human!=='object'||human===null||Array.isArray(human)||Object.keys(human).some(key=>!steps.humanInputs.includes(key)))
  throw new ChangeReviewError('malformed');
 const shown=card?.shownDigest;
 if(shown!==undefined&&(typeof shown!=='string'||!HEX64.test(shown)))throw new ChangeReviewError('malformed');
 try{
  return await withTenant(ctx,async tx=>{
   const nominated=await nominateChangeReviewTx(tx,reviewId),stored=nominated.record;
   if(stored.contract!==steps.contract)throw new ChangeReviewError('not_yours');
   if(stored.state!=='prepared')return settled(stored,ctx,confirmKey);
   // The contract and rule versions the record was made under come first: a card from before a revision is refused
   // as version_changed (and recorded), never lost as unreadable under today's schema.
   if(versionsMoved(stored,steps))throw new Refused('version_changed');
   if(!nominated.sealed||!stored.intentDigest||!HEX64.test(stored.intentDigest))throw new ChangeReviewError('unavailable');
   const sealedInput=envelopeFor(steps).unseal({tenantId:ctx.tenantId,reviewId:stored.id,contract:stored.contract,intentDigest:stored.intentDigest},nominated.sealed);
   if(carriesHumanInput(steps,sealedInput)||changeIntentDigest({contract:stored.contract,revision:stored.contractRevision,ruleVersion:stored.ruleVersion,
    input:sealedInput,companyId:stored.companyId,subjectKind:stored.subjectKind,subjectId:stored.subjectId,subjectEmploymentId:stored.subjectEmploymentId})!==stored.intentDigest)
    throw new ChangeReviewError('unavailable');
   // What the person typed on the card joins the model's input here; the contract's own schema checks the whole.
   const input=Object.keys(human).length?steps.parseInput({...(sealedInput as object),...human}):sealedInput;
   // 1. The owner's lock, in the owner's mode.
   await steps.lockTx(tx,ctx,input);
   // 2. The record row, NOWAIT. It may have ended while this confirm waited on the owner's lock.
   const locked=await lockChangeReviewTx(tx,reviewId),record=locked.record;
   if(record.state!=='prepared')return settled(record,ctx,confirmKey);
   const approverOpen=locked.part==='approver'&&locked.approver?.state==='open';
   if(record.decision.answer==='ask_me'?locked.part!=='starter':!(record.decision.answer==='send_to_approver'&&approverOpen))
    throw new ChangeReviewError('not_yours');
   // An approver confirms the preview their card showed: a card that does not say which is not a confirm.
   if(record.decision.answer==='send_to_approver'&&shown===undefined)throw new ChangeReviewError('malformed');
   if(locked.expired)throw new Refused('expired');
   // 3. The guards again under this session, and a mandate run's mandate again.
   await guardedAgain(()=>server.guardTx(tx,ctx));
   if(record.runKind==='mandate'){
    const now=record.mandateId&&server.mandateTx?await server.mandateTx(tx,ctx,record.mandateId,record.contract,record.runId):'ended';
    if(now!=='covers')throw new Refused('mandate_ended');
   }
   // 4. The owner's preview again, under the confirmer. Its digest must equal the one the record holds (prepare's for
   // the starter, the approver's latest open for an approver) and the one this card showed; the subject is the same.
   // An owner may read the AI pause itself (the own-leave source does): a pause it reports is the AI stopped, recorded.
   const preview=await ownerPaused(()=>steps.previewTx(tx,ctx,input));
   if(!preview.allowed)throw preview.answerOnly&&Object.keys(human).length?new AnswerRefused(preview.code??null):new Refused('owner_refused');
   const reviewed=record.decision.answer==='ask_me'?record.reviewedDigest:locked.approver?.openedDigest??null;
   const sameSubject=preview.companyId===record.companyId&&(record.subjectId===null||preview.subject?.id===record.subjectId);
   // A card drawn on an older preview of a change whose current preview still matches the record (an older tab): the
   // newer card is still good, so nothing is recorded and this one is drawn again.
   if(reviewed&&shown!==undefined&&shown!==reviewed&&preview.reviewedDigest===reviewed&&sameSubject)return Object.freeze({outcome:'reopen' as const});
   if(!reviewed||(shown!==undefined&&shown!==reviewed)||preview.reviewedDigest!==reviewed||!sameSubject)throw new Refused('stale');
   // 5. The rule again, with the live facts now. The answer must not have changed.
   const live=tightened(steps.facts,preview.live);
   const again:CheckpointDecision=decideCheckpoint({...record.facts,...live});
   if(again.answer!==record.decision.answer)throw new Refused('answer_changed');
   // 6. The AI control check, last before the write, at the generation stored at prepare, with the server's AI gate.
   try{await assertAiCentreRunningTx(tx,ctx,stored.aiGeneration);}
   catch(error){if(error instanceof AiAllowanceError)throw allowance(error);throw error;}
   if(server.aiGateTx)await guardedAgain(()=>server.aiGateTx!(tx,ctx));
   // 7. The owner's write, then the receipt, in this transaction.
   let receipt:ChangeReviewReceipt;
   try{receipt=await steps.commitTx(tx,ctx,input,preview);}
   catch(error){
    if(error instanceof ChangeOwnerRefusal)throw new Refused('owner_refused');
    if(error instanceof AiAllowanceError)throw allowance(error);
    throw error;
   }
   const done=await completeChangeReviewTx(tx,reviewId,confirmKey,reviewed,receipt);
   return Object.freeze({outcome:'committed',record:publicChangeReview(done.record),replayed:done.replayed});
  });
 }catch(error){
  if(error instanceof ChangeReviewError&&error.code==='busy')return Object.freeze({outcome:'busy'});
  if(error instanceof TryLater)return Object.freeze({outcome:'try_later',reason:error.reason});
  if(error instanceof AnswerRefused)return Object.freeze({outcome:'answer_refused',code:error.code});
  if(!(error instanceof Refused))throw error;
  return recordRefusal(ctx,reviewId,error.reason);
 }
}

/** ADR-0084: the refusal in its own short transaction, after the confirm rolled back. Row lock NOWAIT only. */
async function recordRefusal(ctx:SessionContext,reviewId:string,reason:ChangeReviewRefusal|'expired'):Promise<ChangeConfirmed>{
 try{
  const closed=await withTenant(ctx,tx=>closeChangeReviewTx(tx,reviewId,reason==='expired'?'expired':'refused',reason==='expired'?null:reason));
  return Object.freeze({outcome:'refused',reason,record:publicChangeReview(closed.record),recorded:closed.changed});
 }catch(error){
  if(error instanceof ChangeReviewError&&error.code==='busy')return Object.freeze({outcome:'refused',reason,record:null,recorded:false});
  throw error;
 }
}

/** Not now (the starter) or Decline (an open approver; the starter may also withdraw). Closes the card only. */
export async function declineChange(ctx:SessionContext,reviewId:string):Promise<ChangeConfirmed>{
 try{
  const closed=await withTenant(ctx,tx=>closeChangeReviewTx(tx,reviewId,'declined',null));
  return Object.freeze({outcome:'closed',record:publicChangeReview(closed.record)});
 }catch(error){
  if(error instanceof ChangeReviewError&&error.code==='busy')return Object.freeze({outcome:'busy'});
  throw error;
 }
}

/** An open approver opens a "send to approver" card: the owner's preview under the approver, whose digest that
 * approver's confirm must match. Returns the preview for the card, or the owner's refusal. */
export async function openChangeAsApprover<I>(ctx:SessionContext,server:ChangePathServer,steps:ChangeOwnerSteps<I>,reviewId:string)
 :Promise<Readonly<{record:ChangeReviewRecord;preview:ChangePreview}>>{
 return withTenant(ctx,async tx=>{
  await lockAccessConfigurationTx(tx,ctx.tenantId);
  await server.guardTx(tx,ctx);
  const nominated=await nominateChangeReviewTx(tx,reviewId),stored=nominated.record;
  if(stored.contract!==steps.contract||nominated.part!=='approver'||nominated.approver?.state!=='open'||stored.state!=='prepared'
   ||!nominated.sealed||!stored.intentDigest)throw new ChangeReviewError('not_yours');
  const input=envelopeFor(steps).unseal({tenantId:ctx.tenantId,reviewId:stored.id,contract:stored.contract,intentDigest:stored.intentDigest},nominated.sealed);
  const preview=await steps.previewTx(tx,ctx,input);
  if(preview.allowed){
   // The AI pause, last before the write (as at prepare and confirm): with the AI stopped no approver's preview is kept.
   await assertAiCentreRunningSharedTx(tx,ctx);
   await server.aiGateTx?.(tx,ctx);
   await openChangeReviewAsApproverTx(tx,reviewId,preview.reviewedDigest);
  }
  return Object.freeze({record:publicChangeReview(stored),preview});
 });
}

/** What a starter's open found (slice S7): `card`, their prepared "ask me" card with the owner's preview of it now (an
 * allowed preview, or the owner's refusal); `closed`, the record is no longer a prepared "ask me" card; `changed`, the
 * contract or the rule moved since it was made, so confirming would be refused as version_changed. */
export type ChangeStarterOpened=
 |Readonly<{kind:'card';record:ChangeReviewRecord;preview:ChangePreview}>
 |Readonly<{kind:'closed';record:ChangeReviewRecord}>
 |Readonly<{kind:'changed';record:ChangeReviewRecord}>;
/** Slice S7: the starter opens their own "ask me" card again, away from the chat that drew it (Today's card of a mandate
 * run): the server's guard, the record nominated as the caller's own (`not_yours` unless they are its starter and it is
 * this contract's), then the sealed input opened and checked as confirm checks it before its lock (the versions, the
 * sealed input and its envelope, no human input, the intent digest; else `unavailable`), and the owner's preview of it
 * under the starter. Read only: nothing is recorded, so a refusal is answered and the card stays as it is, and confirm
 * checks everything again. In the caller's transaction, which must already hold Access (shared), as an approver's open
 * takes it: the owner's preview may lock the owner's records. */
export async function openChangeAsStarterTx<I>(tx:Tx,ctx:SessionContext,server:ChangePathServer,steps:ChangeOwnerSteps<I>,reviewId:string)
 :Promise<ChangeStarterOpened>{
 await server.guardTx(tx,ctx);
 const nominated=await nominateChangeReviewTx(tx,reviewId),stored=nominated.record;
 if(stored.contract!==steps.contract||nominated.part!=='starter')throw new ChangeReviewError('not_yours');
 const record=publicChangeReview(stored);
 if(stored.state!=='prepared'||stored.decision.answer!=='ask_me')return Object.freeze({kind:'closed' as const,record});
 if(versionsMoved(stored,steps))return Object.freeze({kind:'changed' as const,record});
 if(!nominated.sealed||!stored.intentDigest||!HEX64.test(stored.intentDigest))throw new ChangeReviewError('unavailable');
 const input=envelopeFor(steps).unseal({tenantId:ctx.tenantId,reviewId:stored.id,contract:stored.contract,intentDigest:stored.intentDigest},nominated.sealed);
 if(carriesHumanInput(steps,input)||changeIntentDigest({contract:stored.contract,revision:stored.contractRevision,ruleVersion:stored.ruleVersion,
  input,companyId:stored.companyId,subjectKind:stored.subjectKind,subjectId:stored.subjectId,subjectEmploymentId:stored.subjectEmploymentId})!==stored.intentDigest)
  throw new ChangeReviewError('unavailable');
 return Object.freeze({kind:'card' as const,record,preview:await steps.previewTx(tx,ctx,input)});
}

/** What the agent's commit answered (slice S4). `committed` holds the receipt; `refused` was recorded on the record
 * (or the record had already ended); `gate_closed` means the database release gate for "do it" is off, so nothing was
 * written or recorded and the run falls back to asking; `busy` and `try_later` leave the record as it is. */
export type MandateCommitted=
 |Readonly<{outcome:'committed';record:ChangeReviewRecord;replayed:boolean}>
 |Readonly<{outcome:'closed';record:ChangeReviewRecord}>
 |Readonly<{outcome:'refused';reason:ChangeReviewRefusal|'expired';record:ChangeReviewRecord|null;recorded:boolean}>
 |Readonly<{outcome:'gate_closed'}>
 |Readonly<{outcome:'busy'}>
 |Readonly<{outcome:'try_later';reason:'daily_limit'|'monthly_limit'|'concurrent_limit'}>;

/** Carries out a prepared "do it" record of a mandate run as the agent: one transaction, S3's confirm order with the
 * agent as confirmer (ADR 2026-12-14, S4 addendum, section 4). `ctx` is the grantor narrowed to the run's company;
 * `server` is the mandate run's (its fence, its step guard and its acting writers). In order: the fence; the record
 * and its sealed input (no lock); the owner's lock; the step guard (which makes this transaction acting); the record row
 * NOWAIT; the versions; the owner's preview again, whose digest must equal the reviewed one; the rule again, which must
 * still answer "do it"; the AI control check at the stored generation and the server's AI gate; the owner's write; the
 * acting commit, which refuses while the release gate is off. A refusal is recorded in its own transaction. */
export async function commitMandateChange<I>(ctx:SessionContext,server:ChangePathServer,steps:ChangeOwnerSteps<I>,
 reviewId:string,confirmKey:string):Promise<MandateCommitted>{
 const records=server.records;
 if(!records||!server.fenceTx)throw new ChangeReviewError('not_enabled');
 try{
  return await withTenant(ctx,async tx=>{
   await server.fenceTx!(tx);
   const nominated=await records.nominateTx(tx,reviewId),stored=nominated.record;
   if(stored.contract!==steps.contract||stored.runKind!=='mandate'||stored.decision.answer!=='do_it')throw new ChangeReviewError('not_yours');
   if(stored.state!=='prepared')return settledAsAgent(stored,confirmKey);
   if(versionsMoved(stored,steps))throw new Refused('version_changed');
   if(!nominated.sealed||!stored.intentDigest||!HEX64.test(stored.intentDigest))throw new ChangeReviewError('unavailable');
   const input=envelopeFor(steps).unseal({tenantId:ctx.tenantId,reviewId:stored.id,contract:stored.contract,intentDigest:stored.intentDigest},nominated.sealed);
   if(carriesHumanInput(steps,input)||changeIntentDigest({contract:stored.contract,revision:stored.contractRevision,ruleVersion:stored.ruleVersion,
    input,companyId:stored.companyId,subjectKind:stored.subjectKind,subjectId:stored.subjectId,subjectEmploymentId:stored.subjectEmploymentId})!==stored.intentDigest)
    throw new ChangeReviewError('unavailable');
   // 1. The owner's lock (it takes Access), then the step guard: Access before the mandate's share lock, as at prepare.
   await steps.lockTx(tx,ctx,input);
   await guardedAgain(()=>server.guardTx(tx,ctx));
   // 2. The record row, NOWAIT.
   const locked=await records.lockTx(tx,reviewId),record=locked.record;
   if(record.state!=='prepared')return settledAsAgent(record,confirmKey);
   if(locked.expired)throw new Refused('expired');
   // 3. The mandate again: still in force and covering this contract.
   const now=record.mandateId&&server.mandateTx?await server.mandateTx(tx,ctx,record.mandateId,record.contract,record.runId):'ended';
   if(now!=='covers')throw new Refused('mandate_ended');
   // 4. The owner's preview again under the narrowed grantor: the same digest and subject.
   const preview=await ownerPaused(()=>steps.previewTx(tx,ctx,input));
   if(!preview.allowed)throw new Refused('owner_refused');
   if(!record.reviewedDigest||preview.reviewedDigest!==record.reviewedDigest||preview.companyId!==record.companyId
    ||(record.subjectId!==null&&preview.subject?.id!==record.subjectId))throw new Refused('stale');
   // 5. The rule again with the live facts now: it must still answer "do it".
   const again=decideCheckpoint({...record.facts,...tightened(steps.facts,preview.live)});
   if(again.answer!=='do_it')throw new Refused('answer_changed');
   // 6. The AI control check at the stored generation, with the server's AI gate.
   try{await assertAiCentreRunningTx(tx,ctx,stored.aiGeneration);}
   catch(error){if(error instanceof AiAllowanceError)throw allowance(error);throw error;}
   if(server.aiGateTx)await guardedAgain(()=>server.aiGateTx!(tx,ctx));
   // 7. The owner's write as the narrowed grantor, then the agent's commit, in this transaction.
   let receipt:ChangeReviewReceipt;
   try{receipt=await steps.commitTx(tx,ctx,input,preview);}
   catch(error){
    if(error instanceof ChangeOwnerRefusal)throw new Refused('owner_refused');
    if(error instanceof AiAllowanceError)throw allowance(error);
    throw error;
   }
   const done=await records.commitTx(tx,reviewId,confirmKey,record.reviewedDigest,receipt);
   return Object.freeze({outcome:'committed' as const,record:publicChangeReview(done.record),replayed:done.replayed});
  });
 }catch(error){
  if(error instanceof ChangeReviewError&&error.code==='busy')return Object.freeze({outcome:'busy'});
  if(error instanceof ChangeReviewError&&error.code==='not_enabled')return Object.freeze({outcome:'gate_closed'});
  if(error instanceof TryLater)return Object.freeze({outcome:'try_later',reason:error.reason});
  if(!(error instanceof Refused))throw error;
  return recordMandateRefusal(ctx,server,reviewId,error.reason);
 }
}
function settledAsAgent(record:ChangeReviewCustody,confirmKey:string):MandateCommitted{
 if(record.state==='committed'&&record.confirmKey===confirmKey&&record.decidedAs==='agent')
  return Object.freeze({outcome:'committed',record:publicChangeReview(record),replayed:true});
 return Object.freeze({outcome:'closed',record:publicChangeReview(record)});
}
/** The agent's refusal, in its own short transaction: fenced on the run's lease, row lock NOWAIT only. Closing only
 * ever makes a record refuse, so it needs the run's fence and grantor, not a step that may act (a revoked mandate's
 * prepared "do it" is closed this way). */
export async function recordMandateRefusal(ctx:SessionContext,server:ChangePathServer,reviewId:string,reason:ChangeReviewRefusal|'expired'):Promise<MandateCommitted>{
 if(!server.records||!server.fenceTx)throw new ChangeReviewError('not_enabled');
 try{
  const closed=await withTenant(ctx,async tx=>{
   await server.fenceTx!(tx);
   return server.records!.closeTx(tx,reviewId,reason==='expired'?'expired':'refused',reason==='expired'?null:reason);
  });
  return Object.freeze({outcome:'refused',reason,record:publicChangeReview(closed.record),recorded:closed.changed});
 }catch(error){
  if(error instanceof ChangeReviewError&&error.code==='busy')return Object.freeze({outcome:'refused',reason,record:null,recorded:false});
  throw error;
 }
}
