/** AI-native rebuild, slice S3 — the review record (migration 9510; ADR 2026-12-14 AI-native rebuild, S3 addendum,
 * section 3). Thin, typed calls to the owner-only definers. Every function takes the caller's transaction; none opens
 * one, takes a lock of its own or decides anything. The path (core/checkpoint/path.ts) owns the order.
 *
 * The record holds closed codes, ids, instants and digests only. Reader results never carry a digest or a key; the
 * nomination result carries the sealed input and is SERVER-ONLY: never serialise it to a client. */
import {sql} from 'drizzle-orm';
import type {Tx} from '../../db/client';
import {pgSqlState} from '../../lib/db-error';
import {
 CHECKPOINT_AFFECTS,CHECKPOINT_ALWAYS_A_PERSON,CHECKPOINT_ANSWERS,CHECKPOINT_DIALS,CHECKPOINT_REASONS,CHECKPOINT_RUNS,
 type CheckpointDecision,type CheckpointFacts,type CheckpointRun,
} from './rule';

export const CHANGE_REVIEW_STATES=Object.freeze(['prepared','committed','declined','expired','refused'] as const);
export type ChangeReviewState=(typeof CHANGE_REVIEW_STATES)[number];
/** Why a prepared record was refused at confirm (never "erased": only person erasure closes with that). */
export const CHANGE_REVIEW_REFUSALS=Object.freeze(['stale','access_changed','mandate_ended','ai_stopped','version_changed',
 'owner_refused','answer_changed'] as const);
export type ChangeReviewRefusal=(typeof CHANGE_REVIEW_REFUSALS)[number];
export type ChangeReviewClosedReason=ChangeReviewRefusal|'erased';
export type ChangeReviewPart='starter'|'approver';
export type ChangeReviewRunKind='person'|'mandate';

export type ChangeReviewRecord=Readonly<{
 id:string;tenantId:string;companyId:string|null;
 contract:string;contractRevision:number;ruleVersion:string;unusualVersion:string|null;
 runKind:ChangeReviewRunKind;runId:string;runStep:number;mandateId:string|null;agentIdentityId:string|null;starterUserId:string;
 subjectKind:string|null;subjectId:string|null;subjectEmploymentId:string|null;
 facts:CheckpointFacts;decision:CheckpointDecision;
 state:ChangeReviewState;closedReason:ChangeReviewClosedReason|null;
 aiGeneration:number;createdAt:string;expiresAt:string;closedAt:string|null;
 decidedAt:string|null;decidedByUserId:string|null;decidedAs:'starter'|'approver'|'agent'|null;
 /** The mandate version an agent's commit acted under (S4); null for a person's decision. */
 mandateVersion:number|null;
 receiptKind:string|null;receiptTargetId:string|null;receiptEventId:string|null;undoesReviewId:string|null;erased:boolean;
}>;
/** The server's own view: the record with its digests and confirm key. Never sent to a client. */
export type ChangeReviewCustody=ChangeReviewRecord&Readonly<{intentDigest:string|null;reviewedDigest:string|null;confirmKey:string|null}>;
export type ChangeReviewApproverRow=Readonly<{state:'open'|'acted'|'stale';source:'step_approver'|'delegate';stepId:string;openedDigest:string|null}>;
export type SealedChangeInput=Readonly<{formatVersion:1;kid:string;wrappedDek:string;ciphertext:string}>;

/** What the path writes at prepare. The starter, agent identity, prepare key, times and state are the definer's. */
export type ChangeReviewPrepare=Readonly<{
 id:string;contract:string;contractRevision:number;ruleVersion:string;unusualVersion:string|null;
 runKind:ChangeReviewRunKind;runId:string;runStep:number;mandateId:string|null;
 companyId:string|null;subjectKind:string|null;subjectId:string|null;subjectEmploymentId:string|null;
 facts:CheckpointFacts;decision:CheckpointDecision;intentDigest:string;reviewedDigest:string|null;aiGeneration:number;
 undoesReviewId:string|null;
}>;
export type ChangeReviewApproverInput=Readonly<{userId:string;source:'step_approver'|'delegate';stepId:string}>;
export type ChangeReviewReceipt=Readonly<{kind:string;targetId:string;eventId:string|null;
 subjectKind:string|null;subjectId:string|null;subjectEmploymentId:string|null}>;

export type ChangeReviewErrorCode='not_yours'|'malformed'|'admission'|'busy'|'not_enabled'|'unavailable';
/** A definer refused. `not_yours` covers not found, another tenant and not admitted alike (no existence oracle). */
export class ChangeReviewError extends Error{
 constructor(readonly code:ChangeReviewErrorCode){super('AI change review unavailable.');this.name='ChangeReviewError';}
}
const CODES:Readonly<Record<string,ChangeReviewErrorCode>>={'42501':'not_yours','22023':'malformed','22P02':'malformed',
 '23514':'malformed','23505':'malformed','54000':'admission','55P03':'busy','0A000':'not_enabled'};
/** Maps a definer failure to its closed code; anything else is `unavailable`. */
export function changeReviewErrorCode(error:unknown):ChangeReviewErrorCode{
 if(error instanceof ChangeReviewError)return error.code;
 return CODES[pgSqlState(error)??'']??'unavailable';
}
async function call<T>(work:()=>Promise<T>):Promise<T>{
 try{return await work();}catch(error){throw error instanceof ChangeReviewError?error:new ChangeReviewError(changeReviewErrorCode(error));}
}

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64=/^[a-f0-9]{64}$/;
const bad=():never=>{throw new ChangeReviewError('unavailable');};
const uuid=(v:unknown)=>typeof v==='string'&&UUID.test(v)?v:bad();
const uuidOrNull=(v:unknown)=>v===null?null:uuid(v);
const text=(v:unknown)=>typeof v==='string'&&v.length>0&&v.length<=200?v:bad();
const textOrNull=(v:unknown)=>v===null?null:text(v);
/** The sealed input's parts, to the bounds app.ai_change_review_pending holds (a contract input seals to far more than
 * a short text). */
const bounded=(v:unknown,max:number)=>typeof v==='string'&&v.length>0&&v.length<=max?v:bad();
const kid=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{16}$/.test(v)?v:bad();
const flag=(v:unknown)=>typeof v==='boolean'?v:bad();
const count=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:bad();
/** Instants stay exactly as PostgreSQL wrote them (microseconds and offset), so a keyset cursor round-trips. */
const instant=(v:unknown)=>typeof v==='string'&&v.length<=40&&Number.isFinite(Date.parse(v))?v:bad();
const instantOrNull=(v:unknown)=>v===null?null:instant(v);
const digestOrNull=(v:unknown)=>v===null?null:typeof v==='string'&&HEX64.test(v)?v:bad();
const oneOf=<T extends string>(list:readonly T[],v:unknown):T=>typeof v==='string'&&(list as readonly string[]).includes(v)?v as T:bad();
const object=(v:unknown):Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v)?v as Record<string,unknown>:bad();

/** Parses one record row (to_jsonb of app.ai_change_review, snake_case). Digests are kept only when present. */
function parseRow(value:unknown):ChangeReviewCustody{
 const r=object(value);
 const runState=oneOf<CheckpointRun>(CHECKPOINT_RUNS,r.run_state);
 const facts:CheckpointFacts=Object.freeze({undo:flag(r.undo),movesMoney:flag(r.moves_money),affects:oneOf(CHECKPOINT_AFFECTS,r.affects),
  regulated:flag(r.regulated),unusual:r.unusual===null?null:flag(r.unusual),
  alwaysAPerson:r.always_a_person===null?null:oneOf(CHECKPOINT_ALWAYS_A_PERSON,r.always_a_person),
  changesControls:flag(r.changes_controls),decision:flag(r.decision),run:runState,dial:oneOf(CHECKPOINT_DIALS,r.dial),
  outsideText:flag(r.outside_text),holdsAuthority:flag(r.holds_authority),otherDecider:flag(r.other_decider)});
 return Object.freeze({
  id:uuid(r.id),tenantId:uuid(r.tenant_id),companyId:uuidOrNull(r.company_id),
  contract:text(r.contract),contractRevision:count(r.contract_revision),ruleVersion:text(r.rule_version),unusualVersion:textOrNull(r.unusual_version),
  runKind:oneOf<ChangeReviewRunKind>(['person','mandate'],r.run_kind),runId:uuid(r.run_id),runStep:count(r.run_step),
  mandateId:uuidOrNull(r.mandate_id),agentIdentityId:uuidOrNull(r.agent_identity_id),starterUserId:uuid(r.starter_user_id),
  subjectKind:textOrNull(r.subject_kind),subjectId:uuidOrNull(r.subject_id),subjectEmploymentId:uuidOrNull(r.subject_employment_id),
  facts,decision:Object.freeze({answer:oneOf(CHECKPOINT_ANSWERS,r.answer),reason:oneOf(CHECKPOINT_REASONS,r.reason)}),
  state:oneOf(CHANGE_REVIEW_STATES,r.state),
  closedReason:r.closed_reason===null?null:oneOf<ChangeReviewClosedReason>([...CHANGE_REVIEW_REFUSALS,'erased'],r.closed_reason),
  aiGeneration:count(r.ai_generation),createdAt:instant(r.created_at),expiresAt:instant(r.expires_at),closedAt:instantOrNull(r.closed_at),
  decidedAt:instantOrNull(r.decided_at),decidedByUserId:uuidOrNull(r.decided_by_user_id),
  decidedAs:r.decided_as===null?null:oneOf<'starter'|'approver'|'agent'>(['starter','approver','agent'],r.decided_as),
  mandateVersion:r.mandate_version===null||r.mandate_version===undefined?null:count(r.mandate_version),
  receiptKind:textOrNull(r.receipt_kind),receiptTargetId:uuidOrNull(r.receipt_target_id),receiptEventId:uuidOrNull(r.receipt_event_id),
  undoesReviewId:uuidOrNull(r.undoes_review_id),erased:r.erased_at!==null&&r.erased_at!==undefined,
  intentDigest:digestOrNull(r.intent_digest??null),reviewedDigest:digestOrNull(r.reviewed_digest??null),
  confirmKey:r.confirm_key===undefined?null:uuidOrNull(r.confirm_key),
 });
}
/** The client-safe record: no digest, no key. */
export function publicChangeReview(record:ChangeReviewCustody|ChangeReviewRecord):ChangeReviewRecord{
 const {intentDigest:_i,reviewedDigest:_r,confirmKey:_c,...rest}=record as ChangeReviewCustody;
 return Object.freeze(rest);
}
function parseApprover(value:unknown):ChangeReviewApproverRow|null{
 if(value===null||value===undefined)return null;
 const r=object(value);
 return Object.freeze({state:oneOf<'open'|'acted'|'stale'>(['open','acted','stale'],r.state),
  source:oneOf<'step_approver'|'delegate'>(['step_approver','delegate'],r.source),stepId:uuid(r.stepId),openedDigest:digestOrNull(r.openedDigest)});
}
async function one(tx:Tx,query:ReturnType<typeof sql>):Promise<unknown>{
 const rows=await tx.execute<{result:unknown}>(query);
 return rows.length===1?rows[0]!.result:bad();
}

export type ChangeReviewPrepareInput=Readonly<{record:ChangeReviewPrepare;sealed:SealedChangeInput|null;
 approvers:readonly ChangeReviewApproverInput[]|null}>;
/** Writes the checkpoint's answer for a person run. Sealed input exactly for "ask me" and "send to approver"; approvers
 * exactly for "send to approver". A repeated call for the same tenant, starter, run, step and intent returns the first
 * record. */
export function prepareChangeReviewTx(tx:Tx,input:ChangeReviewPrepareInput):Promise<{record:ChangeReviewCustody;replayed:boolean}>{
 return prepareWith(tx,input,'app.ai_change_review_prepare');
}
async function prepareWith(tx:Tx,input:ChangeReviewPrepareInput,definer:'app.ai_change_review_prepare'|'app.ai_change_review_prepare_acting')
 :Promise<{record:ChangeReviewCustody;replayed:boolean}>{
 return call(async()=>{
  const r=input.record,f=r.facts;
  const payload={id:r.id,contract:r.contract,contractRevision:r.contractRevision,ruleVersion:r.ruleVersion,unusualVersion:r.unusualVersion,
   runKind:r.runKind,runId:r.runId,runStep:r.runStep,mandateId:r.mandateId,companyId:r.companyId,subjectKind:r.subjectKind,
   subjectId:r.subjectId,subjectEmploymentId:r.subjectEmploymentId,undo:f.undo,movesMoney:f.movesMoney,affects:f.affects,
   regulated:f.regulated,unusual:f.unusual,outsideText:f.outsideText,alwaysAPerson:f.alwaysAPerson,changesControls:f.changesControls,
   decision:f.decision,dial:f.dial,holdsAuthority:f.holdsAuthority,otherDecider:f.otherDecider,runState:f.run,
   answer:r.decision.answer,reason:r.decision.reason,intentDigest:r.intentDigest,reviewedDigest:r.reviewedDigest,
   aiGeneration:r.aiGeneration,undoesReviewId:r.undoesReviewId};
  const s=input.sealed;
  const result=object(await one(tx,sql`select ${sql.raw(definer)}(${JSON.stringify(payload)}::jsonb,${s?.kid??null}::text,
   ${s?.wrappedDek??null}::text,${s?.ciphertext??null}::text,${input.approvers?JSON.stringify(input.approvers):null}::jsonb) as result`));
  return {record:parseRow(result.record),replayed:flag(result.replayed)};
 });
}

export type ChangeReviewNomination=Readonly<{record:ChangeReviewCustody;part:ChangeReviewPart;approver:ChangeReviewApproverRow|null;
 sealed:SealedChangeInput|null}>;
/** Nomination only, no lock: the record, the caller's part and, while prepared, the sealed input. */
export async function nominateChangeReviewTx(tx:Tx,id:string):Promise<ChangeReviewNomination>{
 return call(async()=>{
  const result=object(await one(tx,sql`select app.ai_change_review_nominate(${uuid(id)}::uuid) as result`));
  const sealed=result.sealed===null?null:object(result.sealed);
  return Object.freeze({record:parseRow(result.record),part:oneOf<ChangeReviewPart>(['starter','approver'],result.part),
   approver:parseApprover(result.approver),
   sealed:sealed===null?null:Object.freeze({formatVersion:1 as const,kid:kid(sealed.kid),wrappedDek:bounded(sealed.wrappedDek,512),
    ciphertext:bounded(sealed.ciphertext,65536)})});
 });
}

/** The record row FOR UPDATE NOWAIT. The transaction must already hold Access (the owner's lock takes it; the AI control
 * check comes last, before the write); a row being confirmed elsewhere answers `busy`. */
export async function lockChangeReviewTx(tx:Tx,id:string):Promise<Readonly<{record:ChangeReviewCustody;part:ChangeReviewPart;
 approver:ChangeReviewApproverRow|null;expired:boolean}>>{
 return call(async()=>{
  const result=object(await one(tx,sql`select app.ai_change_review_lock(${uuid(id)}::uuid) as result`));
  return Object.freeze({record:parseRow(result.record),part:oneOf<ChangeReviewPart>(['starter','approver'],result.part),
   approver:parseApprover(result.approver),expired:flag(result.expired)});
 });
}

/** Records the owner's receipt in the confirm transaction. The same confirm key again returns the committed record. */
export async function completeChangeReviewTx(tx:Tx,id:string,confirmKey:string,reviewedDigest:string,receipt:ChangeReviewReceipt)
 :Promise<{record:ChangeReviewCustody;replayed:boolean}>{
 return call(async()=>{
  const result=object(await one(tx,sql`select app.ai_change_review_complete(${uuid(id)}::uuid,${uuid(confirmKey)}::uuid,
   ${reviewedDigest}::text,${JSON.stringify(receipt)}::jsonb) as result`));
  return {record:parseRow(result.record),replayed:flag(result.replayed)};
 });
}

/** Ends a prepared record without a commit: declined, expired, or refused with its code. Unchanged when no longer
 * prepared. Run it in its own short transaction (ADR-0084: a refusal is recorded on its own). */
export async function closeChangeReviewTx(tx:Tx,id:string,state:'declined'|'expired'|'refused',reason:ChangeReviewRefusal|null)
 :Promise<{record:ChangeReviewCustody;changed:boolean}>{
 return call(async()=>{
  const result=object(await one(tx,sql`select app.ai_change_review_close(${uuid(id)}::uuid,${state}::text,${reason}::text) as result`));
  return {record:parseRow(result.record),changed:flag(result.changed)};
 });
}

/** An open approver opened the card: the digest of the owner's preview under that approver. */
export async function openChangeReviewAsApproverTx(tx:Tx,id:string,reviewedDigest:string):Promise<ChangeReviewApproverRow>{
 return call(async()=>parseApprover(await one(tx,sql`select app.ai_change_review_approver_open(${uuid(id)}::uuid,${reviewedDigest}::text) as result`))??bad());
}

export type ChangeReviewPageQuery=Readonly<{before?:Readonly<{createdAt:string;id:string}>|null;limit?:number}>;
export type ChangeReviewPage=Readonly<{rows:readonly ChangeReviewRecord[];next:Readonly<{createdAt:string;id:string}>|null}>;
const MAX_PAGE=100;
function page(value:unknown,limit:number):ChangeReviewPage{
 if(!Array.isArray(value)||value.length>limit)return bad();
 const rows=value.map(row=>publicChangeReview(parseRow(row)));
 const last=rows.at(-1);
 return Object.freeze({rows:Object.freeze(rows),next:rows.length===limit&&last?Object.freeze({createdAt:last.createdAt,id:last.id}):null});
}
const pageLimit=(q:ChangeReviewPageQuery)=>Math.min(Math.max(Math.trunc(q.limit??50),1),MAX_PAGE);
const before=(q:ChangeReviewPageQuery)=>q.before?{createdAt:instant(q.before.createdAt),id:uuid(q.before.id)}:{createdAt:null,id:null};

/** The caller's own records, newest first (one statement). */
export async function myChangeReviewsTx(tx:Tx,q:ChangeReviewPageQuery&Readonly<{waitingOnly?:boolean}>={}):Promise<ChangeReviewPage>{
 const limit=pageLimit(q),b=before(q);
 return call(async()=>page(await one(tx,sql`select app.ai_change_review_mine(${q.waitingOnly===true}::boolean,${b.createdAt}::timestamptz,
  ${b.id}::uuid,${limit}::integer) as result`),limit));
}
/** Records waiting for the caller as an open approver (one statement). */
export async function changeReviewsToApproveTx(tx:Tx,q:ChangeReviewPageQuery={}):Promise<ChangeReviewPage>{
 const limit=pageLimit(q),b=before(q);
 return call(async()=>page(await one(tx,sql`select app.ai_change_review_to_approve(${b.createdAt}::timestamptz,${b.id}::uuid,
  ${limit}::integer) as result`),limit));
}
/** An administrator's records: the tenant for a group administrator, workforce-scope companies otherwise (one statement). */
export async function adminChangeReviewsTx(tx:Tx,q:ChangeReviewPageQuery&Readonly<{companyId?:string|null}>={}):Promise<ChangeReviewPage>{
 const limit=pageLimit(q),b=before(q);
 return call(async()=>page(await one(tx,sql`select app.ai_change_review_admin(${q.companyId?uuid(q.companyId):null}::uuid,
  ${b.createdAt}::timestamptz,${b.id}::uuid,${limit}::integer) as result`),limit));
}
export type ChangeReviewCard=Readonly<{record:ChangeReviewRecord;viewer:ChangeReviewPart|'administrator';
 approverState:'open'|'acted'|'stale'|null}>;
/** One record for its card, or null when the caller may not see it (one statement). */
export async function changeReviewCardTx(tx:Tx,id:string):Promise<ChangeReviewCard|null>{
 return call(async()=>{
  const value=await one(tx,sql`select app.ai_change_review_card(${uuid(id)}::uuid) as result`);
  if(value===null)return null;
  const r=object(value);
  return Object.freeze({record:publicChangeReview(parseRow(r)),
   viewer:oneOf<ChangeReviewPart|'administrator'>(['starter','approver','administrator'],r.viewer),
   approverState:r.approverState===null?null:oneOf<'open'|'acted'|'stale'>(['open','acted','stale'],r.approverState)});
 });
}

// ── A session acting for an agent under a mandate (slice S4, migration 9520) ──

function sealedOf(value:unknown):SealedChangeInput|null{
 if(value===null||value===undefined)return null;
 const sealed=object(value);
 return Object.freeze({formatVersion:1 as const,kid:kid(sealed.kid),wrappedDek:bounded(sealed.wrappedDek,512),ciphertext:bounded(sealed.ciphertext,65536)});
}
/** The record writers of a mandate run. Each refuses unless the transaction is acting for the agent at the run and
 * step the record names (app.ai_agent_acting, 9520); the run's own fence and the mandate are checked there. */
export type ChangeReviewActingWriters=Readonly<{
 prepareTx(tx:Tx,input:ChangeReviewPrepareInput):Promise<{record:ChangeReviewCustody;replayed:boolean}>;
 /** The run's own record and, while prepared, its sealed input. No lock; the run's fence must be held. */
 nominateTx(tx:Tx,id:string):Promise<Readonly<{record:ChangeReviewCustody;sealed:SealedChangeInput|null}>>;
 /** The record row FOR UPDATE NOWAIT, after Access. */
 lockTx(tx:Tx,id:string):Promise<Readonly<{record:ChangeReviewCustody;expired:boolean}>>;
 /** "Do it" carried out: the receipt, decided as the agent for the grantor. Refuses (not_enabled) while the database
  * release gate is off. The same commit key again returns the committed record. */
 commitTx(tx:Tx,id:string,commitKey:string,reviewedDigest:string,receipt:ChangeReviewReceipt):Promise<{record:ChangeReviewCustody;replayed:boolean}>;
 closeTx(tx:Tx,id:string,state:'expired'|'refused',reason:ChangeReviewRefusal|null):Promise<{record:ChangeReviewCustody;changed:boolean}>;
}>;
export const CHANGE_REVIEW_ACTING_WRITERS:ChangeReviewActingWriters=Object.freeze({
 prepareTx:(tx:Tx,input:ChangeReviewPrepareInput)=>prepareWith(tx,input,'app.ai_change_review_prepare_acting'),
 nominateTx:(tx:Tx,id:string)=>call(async()=>{
  const result=object(await one(tx,sql`select app.ai_change_review_nominate_acting(${uuid(id)}::uuid) as result`));
  return Object.freeze({record:parseRow(result.record),sealed:sealedOf(result.sealed)});
 }),
 lockTx:(tx:Tx,id:string)=>call(async()=>{
  const result=object(await one(tx,sql`select app.ai_change_review_lock_acting(${uuid(id)}::uuid) as result`));
  return Object.freeze({record:parseRow(result.record),expired:flag(result.expired)});
 }),
 commitTx:(tx:Tx,id:string,commitKey:string,reviewedDigest:string,receipt:ChangeReviewReceipt)=>call(async()=>{
  const result=object(await one(tx,sql`select app.ai_change_review_commit_acting(${uuid(id)}::uuid,${uuid(commitKey)}::uuid,
   ${reviewedDigest}::text,${JSON.stringify(receipt)}::jsonb) as result`));
  return {record:parseRow(result.record),replayed:flag(result.replayed)};
 }),
 closeTx:(tx:Tx,id:string,state:'expired'|'refused',reason:ChangeReviewRefusal|null)=>call(async()=>{
  const result=object(await one(tx,sql`select app.ai_change_review_close_acting(${uuid(id)}::uuid,${state}::text,${reason}::text) as result`));
  return {record:parseRow(result.record),changed:flag(result.changed)};
 }),
});
