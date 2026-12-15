/** AI-native rebuild, slice S4 — the multi-step runner (docs/adr/2026-12-14-ai-native-rebuild.md, S4 addendum,
 * sections 3 and 4, and its build adjustments 10 to 14).
 *
 * One call is one bounded unit of an `ai_agent_run` bulk job (finalize-driven; core/agent-run/handler.ts). Every
 * transaction the run writes in is fenced on the job's lease (unit.fenceTx), so a worker that lost its lease writes
 * nothing. In order:
 *  1. claim the run (app.ai_agent_run_claim): the run, the grantor's grants narrowed to the run's company, the frozen
 *     contracts, the recorded steps and, for a woken run, how its card ended. Two runners never both run it;
 *  2. recover what a lost worker left: a change step whose prepare wrote its record is settled from that record (its
 *     card waits, its "do it" is carried out, its refusal counts), one that wrote none ends the run uncertain, a card
 *     step recorded but not yet waited on waits, and a read left planned fails; carry out a prepared "do it" as the
 *     run's own `commit` step;
 *  3. ask the planner (a port: scripted in tests, a model in S7) for the next step, and refuse at once a tool the
 *     skill does not declare, an input that names a record other than the grantor's own in the run's company (each
 *     subject field the contract declares in ./subjects.ts: an employment, a leave request or a leave cancellation),
 *     or a change outside the narrowed caller's catalogue;
 *  4. plan the step (app.ai_agent_step_plan) before anything runs, then run it: a read or preview through the fixed
 *     tools under the narrowed grantor, its output's subjects (held values included) checked before the planner sees
 *     it (fail closed), and
 *     the output disclosed by the chat's rules and S6b's policy for the run's company (core/tool-catalogue/disclose.ts:
 *     a type marked sensitive never reaches the planner, a strict company sends no person's or type's name, and a
 *     failed policy read is strict); a change through the checkpoint's mandate path, whose step guard makes that one
 *     transaction act for the agent;
 *  5. record the step (codes and ids only), and end the run, or leave it waiting on its card.
 * The grantor's stop (app.ai_agent_run_cancel) is read at every planning and step begin: the run ends cancelled, and a
 * card it had just prepared is declined by its finish, so no open card is left. After a card it was woken by committed,
 * the stop only ends the steps after it and the run completes (the change was really made).
 * Models propose; the checkpoint, the owners and the database decide. Nothing the planner returns is stored.
 *
 * Slice S7 (ADR 2026-12-14, S7 addendum, sections 1 to 3, and section 14):
 *  - the run's goal (./goal.ts) is read in the claim's transaction (app.ai_agent_run_goal_read, 9540). A run without
 *    one, or with one this file cannot read, fails closed (`goal_missing`, `goal_invalid`);
 *  - one handle table per unit (./handles.ts): the goal's records get the first handles, and the record ids a disclosed
 *    reply carries at a declared path become handles. A planner's decision is resolved before S4's subject check, which
 *    then runs on the real ids: a uuid anywhere in it ends the run (`raw_id`); a placeholder, another kind's handle, an
 *    earlier unit's or one never issued refuses the step. Then the goal fence (`off_goal`, which ends the run);
 *  - before every planner call the serialised PlannerInput must hold no uuid, dashed or not, or the run fails closed
 *    (`planner_input_refused`);
 *  - the planner is chosen after the claim, by the goal's planner kind, through an AgentPlannerFactory (./handler.ts
 *    plannerRouter), with the narrowed grantor. What it throws is mapped: PlannerRefused ends the run refused with its
 *    code, PlannerUnavailable fails it (`planner_unavailable`), PlannerInvalid (or a decision that is not one) refuses
 *    the step `invalid_plan` in memory, and two refusals in a row end the run;
 *  - a finish ends the run by what happened: after a wake, by how the card ended (committed: completed; declined or
 *    expired: completed with that reason; refused: refused with the card's reason); with no change prepared and a
 *    refused last step, refused with that refusal's code (the owner's when the owner refused, else `owner_refused`);
 *    otherwise completed. A change the owner refused at prepare (the checkpoint's `no_authority` under a mandate) is
 *    recorded with the owner's code and counts as one refusal, so the planner can finish with it. */
import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type Grant,type SessionContext,type Tx} from '../../db/client';
import {AiAllowanceError} from '../../lib/ai/types';
import {agentContext} from '../agent-principal';
import {writeOutcomeRecordTx} from '../outcome-record/record';
import {ChangeGuardRefusal,PHASE_ZERO_DIAL,closeMandateContractChange,commitMandateContractChange,prepareMandateContractChange,
 type MandateAct,type MandateRun} from '../checkpoint/contract-path';
import {canonicalChangeJson} from '../checkpoint/path';
import {ChangeReviewError,type ChangeReviewRefusal} from '../checkpoint/record';
import {openToolSession,outputStringsAt,previewTool,readTool,replyDiscloser,sessionTool,type DisclosedReply,type ToolSession} from '../tool-catalogue';
import {agentSkill,skillUse,type AgentSkill} from './agents';
import {goalFence,goalView,storedGoalOf} from './goal';
import {HandleTable,declaredHandle,holdsRawId,resolveDecision} from './handles';
import {PlannerInvalid,PlannerRefused,PlannerUnavailable,RAW_ID_PATTERN,type HandleKind,type PlannerGoalView,type PlannerKind} from './planner-contract';
import {namedSubjects,plainStrings,readsForSubjects,subjectDeclaration,type NamedSubject} from './subjects';

type Contract=Parameters<typeof prepareMandateContractChange>[1];
const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE=/^[a-z][a-z0-9_]{0,39}$/;
const CONTRACT=/^[a-z][a-z0-9_]{0,39}(\.[a-z][a-z0-9_]{0,39}){1,3}$/;

/** What a unit needs from the bulk-job kernel: the lease fence. */
export type AgentRunUnit=Readonly<{fenceTx(tx:Tx):Promise<void>}>;
/** The run step's own refusal from app.ai_agent_step_begin (a revoked mandate, a retired agent, a stop, a limit, a
 * grantor no longer authorised, a lost lease). Never a record refusal: see build adjustment 13. */
export class AgentStepRefused extends Error{
 constructor(readonly code:string){super('The agent step cannot act now.');this.name='AgentStepRefused';}
}
/** A wiring fault the runner refuses to continue past (malformed job input, a definer's unexpected answer). */
export class AgentRunFault extends Error{constructor(message:string){super(message);this.name='AgentRunFault';}}

export type AgentStepView=Readonly<{seq:number;tool:string;contract:string|null;state:string;answer:string|null;reason:string|null}>;
export type ResumedCard=Readonly<{reviewId:string;state:string;closedReason:string|null;receiptKind:string|null}>;
/** How the run's card ended, as the planner reads it: codes only. The card's record id is the product's, never the
 * planner's (the semantic model's rule for record ids; a fixed tool holds it as `record_id`). */
export type PlannerResumed=Readonly<{state:string;closedReason:string|null;receiptKind:string|null}>;
/** The planner's last step this unit, as it reads it:
 *  - a read or preview: its reply, disclosed (figures banded, personal facts and type names not released as
 *    placeholders, record ids at declared paths as handles, other held values held);
 *  - a change the checkpoint answered or refused at prepare: the answer code, or the refusal code;
 *  - slice S7: a step the runner refused itself, by its code: before any tool ran (the skill, a handle, the goal fence, a
 *    subject, the catalogue; `name` null for a plan it could not read, `invalid_plan`), or a reply it withheld
 *    (`too_many_records`). */
export type PlannerLast=
 |Readonly<{tool:'read'|'preview';name:string;reply:DisclosedReply}>
 |Readonly<{tool:'run';name:string;answer:string|null;refused:string|null}>
 |Readonly<{tool:'refused';name:string|null;refused:string}>;
/** What the planner sees: the goal with handles, codes, and its own last step this unit, never a stored output. No
 * record, run or company id: the serialised input is checked for any uuid before every call. */
export type PlannerInput=Readonly<{skill:string;goal:PlannerGoalView;steps:readonly AgentStepView[];last:PlannerLast|null;resumed:PlannerResumed|null}>;
export type PlannerDecision=Readonly<{tool:'read'|'preview'|'run';name:string;input:Readonly<Record<string,unknown>>}>|Readonly<{tool:'finish'}>;
/** The planner port. It proposes; it never decides, writes or carries authority. It may throw PlannerRefused,
 * PlannerUnavailable or PlannerInvalid (./planner-contract.ts); anything else fails the job. */
export type AgentPlanner=Readonly<{next(input:PlannerInput):Promise<PlannerDecision>}>;
/** Slice S7: the unit's planner, chosen after the claim by the goal's planner kind, with the grantor narrowed to the run's
 * company (./handler.ts plannerRouter). */
export type AgentPlannerFactory=(scope:Readonly<{ctx:SessionContext;runId:string;companyId:string;planner:PlannerKind}>)=>AgentPlanner;
export type AgentRunResult=Readonly<{runId:string;state:string;reason:string|null;steps:number}>;
/** `dial` is for tests only (test/agent-run-dormancy.test.ts fails any other caller): production runs every step at
 * PHASE_ZERO_DIAL, whose rule never answers "do it". */
export type AgentRunOptions=Readonly<{dial?:MandateRun['dial'];now?:()=>Date}>;

type Claimed=Readonly<{runId:string;state:string;refusal:string|null;mandateId:string;mandateVersion:number;agentId:string;companyId:string;stepsDone:number;
 skillKey:string;agentKey:string;principalId:string;grants:readonly Grant[];agentIdentityId:string;personId:string|null;contracts:readonly string[];
 lastCard:ResumedCard|null;openRecord:Readonly<{seq:number;reviewId:string;answer:string;reason:string;state:string}>|null;
 steps:readonly (AgentStepView&Readonly<{reviewId:string|null;began:boolean}>)[]}>;

/** Ends of a run that a step refusal forces at once (an authority refusal; S7: a record id in a decision, a step off the
 * goal); any other refusal counts towards two in a row. */
const AUTHORITY_REFUSALS=new Set(['no_authority','mandate_ended','mandate_outside','agent_retired','job_type_off','ai_stopped','outside_skill',
 'subject_outside','not_in_catalogue','access_changed','lease_lost','step_limit','change_limit','gate_closed','cancelled','raw_id','off_goal']);
/** The fixed tools a decision may name; `finish` ends the plan. Anything else is a plan the runner cannot read. */
const PLAN_TOOLS:ReadonlySet<string>=new Set(['find','describe','read','preview','run']);
const isPlain=(value:unknown):value is Readonly<Record<string,unknown>>=>typeof value==='object'&&value!==null&&!Array.isArray(value)
 &&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null);
type Plan=Readonly<{kind:'finish'}>|Readonly<{kind:'step';tool:string;name:string;input:Readonly<Record<string,unknown>>}>;
/** A planner's decision as the runner reads it, or null when it is not one (`invalid_plan`). */
function planOf(decision:unknown):Plan|null{
 if(!isPlain(decision))return null;
 const tool:unknown=decision.tool,name:unknown=decision.name,input:unknown=decision.input===undefined?{}:decision.input;
 if(tool==='finish')return Object.freeze({kind:'finish' as const});
 if(typeof tool!=='string'||!PLAN_TOOLS.has(tool)||typeof name!=='string'||!isPlain(input))return null;
 return Object.freeze({kind:'step' as const,tool,name,input});
}
/** The records a read or preview output would name by handle: each id at a path AGENT_HANDLES declares (held values read). */
function handleRecordsOf(contract:string,output:unknown):readonly Readonly<{kind:HandleKind;id:string}>[]{
 return outputStringsAt(output,path=>declaredHandle(contract,path)!==null)
  .map(({path,value})=>Object.freeze({kind:declaredHandle(contract,path) as HandleKind,id:value}));
}
/** The owner's own refusal code in a read or preview reply, when it gave one. */
function ownerCodeOf(reply:Readonly<{ok:boolean;refusal?:unknown}>):string|null{
 const refusal=reply.ok?null:reply.refusal as {kind?:unknown;code?:unknown}|undefined;
 return refusal?.kind==='owner_refused'&&typeof refusal.code==='string'&&CODE.test(refusal.code)?refusal.code:null;
}
/** A step guard's refusal, as the reason its prepared record is closed with (null: leave it to the next lease holder). */
function closeReason(code:string):ChangeReviewRefusal|null{
 if(code==='lease_lost')return null;
 if(code==='ai_stopped')return 'ai_stopped';
 // The grantor stopped the run: its authority for the record ends with it.
 if(code==='mandate_ended'||code==='agent_retired'||code==='job_type_off'||code==='cancelled')return 'mandate_ended';
 return 'access_changed';
}

const digest=(value:unknown)=>createHash('sha256').update(canonicalChangeJson(value)).digest('hex');
/** The run step's commit key: the same on every retry of that step. */
export function agentCommitKey(runId:string,seq:number,reviewId:string):string{
 const h=createHash('sha256').update(`ai-agent-commit:${runId}:${seq}:${reviewId}`).digest('hex');
 return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
}
/** The grantor narrowed to the run's company: exactly the grants the database returned, their roles and nothing else. */
export function narrowedContext(ctx:SessionContext,grants:readonly Grant[],personId:string|null):SessionContext{
 const copy=grants.map(grant=>({role:grant.role,companyId:grant.companyId}));
 return {...ctx,personId:personId??ctx.personId??null,roles:[...new Set(copy.map(grant=>grant.role))].sort(),grants:copy};
}
async function one<T>(tx:Tx,query:ReturnType<typeof sql>):Promise<T>{
 const [row]=await tx.execute<{v:T}>(query);
 return row?.v as T;
}
/** The subjects a step names are the grantor's own records in the run's company: each employment, leave request or
 * leave cancellation resolved to its employment, under the narrowed grantor's own visibility (one statement). */
async function subjectsOwnTx(tx:Tx,skill:AgentSkill,subjects:readonly NamedSubject[],personId:string|null,companyId:string):Promise<boolean>{
 if(!subjects.length)return true;
 if(skill.subject!=='self'||!personId)return false;
 const kinds=`{${subjects.map(subject=>subject.kind).join(',')}}`,ids=`{${subjects.map(subject=>subject.id).join(',')}}`;
 const [row]=await tx.execute<{own:number}>(sql`select count(*)::int as own from unnest(${kinds}::text[],${ids}::uuid[]) as s(kind,id)
  join public.employment e on e.id=case s.kind when 'employment' then s.id
   when 'leave_request' then (select q.employment_id from public.leave_request q where q.id=s.id)
   when 'leave_cancellation' then (select c.employment_id from public.leave_cancellation_request c where c.id=s.id) end
  where e.person_id=${personId}::uuid and e.company_id=${companyId}::uuid`);
 return row?.own===subjects.length;
}
/** The subjects a step's input names: its contract's declared subject fields, and any field named for a subject. */
export function inputSubjects(contract:string,input:unknown):NamedSubject[]{
 return namedSubjects(subjectDeclaration(contract)?.input??{},plainStrings(input));
}
/** The subjects a reply's output (its classified value) names, held values read: declared subject fields, and any field
 * named for a subject. */
export function outputSubjectsOf(contract:string,output:unknown):NamedSubject[]{
 const fields=subjectDeclaration(contract)?.output??{};
 return namedSubjects(fields,outputStringsAt(output,path=>readsForSubjects(fields,path)));
}

/** One bounded unit of an agent run. Returns 'more' when a prepared "do it" waits for the run's next unit. `planner`: a
 * planner (tests), or a factory that picks one by the goal's planner kind after the claim (./handler.ts). */
export async function runAgentUnit(ctx:SessionContext,job:Readonly<{id:string;input:unknown}>,unit:AgentRunUnit,planner:AgentPlanner|AgentPlannerFactory,
 options:AgentRunOptions={}):Promise<'more'|AgentRunResult>{
 const input=job.input as {runId?:unknown;companyId?:unknown}|null;
 if(!input||typeof input.runId!=='string'||!GUID.test(input.runId)||typeof input.companyId!=='string'||!GUID.test(input.companyId))
  throw new AgentRunFault('Agent run input malformed.');
 const runId=input.runId,now=options.now??(()=>new Date()),startedAt=now();
 // The claim and, for a run it lets go on, the run's goal (S7), in one fenced transaction.
 const claimed=await withTenant(ctx,async tx=>{
  await unit.fenceTx(tx);
  const answer=await one<Record<string,unknown>>(tx,sql`select app.ai_agent_run_claim(${runId}::uuid,${job.id}::uuid) as v`);
  if(!answer||typeof answer.refused==='string'||typeof answer.refusal==='string')return {answer,goal:null as unknown};
  return {answer,goal:await one<unknown>(tx,sql`select app.ai_agent_run_goal_read(${runId}::uuid) as v`)};
 });
 const raw=claimed.answer;
 if(typeof raw?.refused==='string')return Object.freeze({runId,state:String(raw.state),reason:raw.refused,steps:0});
 const claim=raw as unknown as Claimed;
 const skill=agentSkill(claim.skillKey),narrowed=narrowedContext(ctx,claim.grants,claim.personId);
 const fenced=<T>(fn:(tx:Tx)=>Promise<T>)=>withTenant(narrowed,async tx=>{await unit.fenceTx(tx);return fn(tx);});
 const steps:(AgentStepView&{reviewId:string|null;began:boolean})[]=claim.steps.map(step=>({...step}));
 const out=(state:string,reason:string|null)=>Object.freeze({runId,state,reason,steps:steps.length});
 /** After a wake (2c below): how the card the run waited on ended. */
 let resumed:PlannerResumed|null=null;
 /** Ends the run, or leaves it waiting on its card; the summary is written by whoever ended it. The grantor's stop
  * ends it cancelled (and declines a card it would have waited on), except after the card it was woken by committed:
  * the change was really made, so the stop only ends the steps after it and the run completes (the phase 0
  * coordinator's ruling of 15 December 2026). A run that may no longer wait (its mandate or agent ended while its step
  * ran) is ended by the database instead of waiting: refused mandate_ended, its card closed (9540's finish). Returns
  * the state the run now has. */
 const finish=async(state:'completed'|'refused'|'failed'|'uncertain'|'awaiting_human',reason:string|null,review:string|null=null)=>{
  const stopAfterCommit=state==='refused'&&reason==='cancelled'&&resumed?.state==='committed';
  const wanted=stopAfterCommit?'completed':state==='refused'&&reason==='cancelled'?'cancelled':state,asked=stopAfterCommit?null:reason;
  const done=await fenced(tx=>one<{state?:unknown;reason?:unknown;changed?:unknown}|null>(tx,sql`select app.ai_agent_run_finish(${runId}::uuid,${wanted},
   ${asked},${review}::uuid) as v`));
  const ended=typeof done?.state==='string'?done.state:wanted,why=typeof done?.reason==='string'?done.reason:done?.state?null:asked;
  // A run someone else ended (erasure, the kind's settle) is theirs to record; the settle writes a summary still missing.
  if(done?.changed===true&&ended!=='awaiting_human')
   await writeRunOutcome(ctx,claim,{kind:'summary',state:ended,reason:why,steps:steps.length,startedAt,finishedAt:now()});
  return out(ended,why);
 };
 const record=(seq:number,state:'done'|'refused'|'failed',answer:string|null,reason:string|null,review:string|null,receipt:{kind:string;targetId:string}|null=null)=>
  fenced(async tx=>{await one(tx,sql`select app.ai_agent_step_record(${runId}::uuid,${seq}::integer,${state},${answer},${reason},${review}::uuid,
   ${receipt?.kind??null},${receipt?.targetId??null}::uuid) as v`);});
 /** How a woken run ends by the card it waited on, once that card has ended: committed, it completed; declined or
  * expired, it completed with that code; refused, it was refused for the card's reason. */
 const fromCard=(card:Readonly<{state:string;closedReason:string|null}>):Promise<AgentRunResult>=>
  card.state==='declined'||card.state==='expired'?finish('completed',card.state)
   :card.state==='refused'?finish('refused',card.closedReason&&CODE.test(card.closedReason)?card.closedReason:'refused')
   :finish('completed',null);
 /** The card the run's last step prepared ("ask me" or "send to approver"), as the claim read it, or null. */
 const lastCard=():ResumedCard|null=>{
  const card=claim.lastCard,tail=steps.at(-1);
  return card&&typeof card.reviewId==='string'&&tail&&tail.reviewId===card.reviewId&&tail.state==='done'
   &&(tail.answer==='ask_me'||tail.answer==='send_to_approver')?card:null;
 };
 if(claim.refusal){
  // A woken run whose card ended before its mandate did (the grantor confirmed, then the helper was revoked or
  // renewed, or it expired, agent skills went off or the stop switch went on before the tick resumed it) ends by that
  // card, without the planner: the change was decided while the mandate held, so a committed card completes the run.
  // With no card, the run ends refused for the claim's reason; with it still prepared, see below. The grantor's own stop
  // (cancelled) wins over a card that did not commit; over a committed one it only ends the steps after it, and the run
  // completes (the phase 0 coordinator's ruling of 15 December 2026).
  const ended=lastCard();
  if(ended&&ended.state!=='prepared'&&(claim.refusal!=='cancelled'||ended.state==='committed'))
   return fromCard({state:String(ended.state),closedReason:ended.closedReason??null});
  // Its card still prepared (a finish that answered busy and was retried, or a worker lost before the run waited): the
  // run goes to wait on it, and the finish re-checks the run under its agent and mandate rows and ends it as a waiting
  // run ends, refused mandate_ended with the card closed refused mandate_ended (9540; PR 515 review, round 3, item 1).
  // Ended here for the claim's own reason instead, the card would stay open until it expired. The grantor's stop
  // declines it at the finish below.
  if(ended&&ended.state==='prepared'&&claim.refusal!=='cancelled'){
   await writeRunOutcome(ctx,claim,{kind:'card',reviewId:ended.reviewId,contract:steps.at(-1)?.contract??'unknown.contract',startedAt,finishedAt:now()});
   return finish('awaiting_human',null,ended.reviewId);
  }
  return finish('refused',claim.refusal);
 }
 // The skill must be the run's own agent's: an agent never runs another agent's skill.
 if(!skill||skill.key.split('.')[0]!==claim.agentKey)return finish('refused','outside_skill');
 // S7: the goal (none, or one this file cannot read: the run fails closed), its records the unit's first handles, and
 // the unit's planner, chosen by the goal's planner kind under the narrowed grantor.
 const stored=storedGoalOf(claimed.goal);
 if(!stored)return finish('failed',claimed.goal===null||claimed.goal===undefined?'goal_missing':'goal_invalid');
 if(typeof claim.stepsDone!=='number'||!Number.isInteger(claim.stepsDone)||claim.stepsDone<0)throw new AgentRunFault('Agent run claim malformed.');
 const handles=new HandleTable(runId,claim.stepsDone);
 const goal=goalView(stored.goal,handles);
 /** How the run ends for what a planner threw; null for anything the runner does not map. A planner that could not
  * answer after the card the run was woken by committed may have been refused for the grantor's stop (the gateway
  * refuses a stopped run's call, app.ai_agent_run_stopped): the stop then ends the run as it does after a committed card,
  * completed (finish above). One read, on that path only. */
 const unavailable=async():Promise<AgentRunResult>=>resumed?.state==='committed'
  &&await fenced(tx=>one<boolean|null>(tx,sql`select app.ai_agent_run_stopped(${runId}::uuid) as v`))===true
  ?finish('refused','cancelled'):finish('failed','planner_unavailable');
 const plannerEnded=(error:unknown):Promise<AgentRunResult>|null=>
  error instanceof PlannerRefused?finish('refused',CODE.test(error.code)?error.code:'refused')
   :error instanceof PlannerUnavailable?unavailable():null;
 let port:AgentPlanner;
 try{port=typeof planner==='function'?planner(Object.freeze({ctx:narrowed,runId,companyId:claim.companyId,planner:stored.planner})):planner;}
 catch(error){
  const ended=plannerEnded(error)??(error instanceof PlannerInvalid?finish('failed','planner_unavailable'):null);
  if(ended)return ended;
  throw error;
 }
 let session:ToolSession|null=null;
 // outsideText stays true for every agent step: the planner's input is outside text to the checkpoint. With it, phase 0's
 // rule never answers "do it", so the do_it, commit and change-outcome path below is unverified end to end until a
 // test route exists (ADR build adjustment 21): it must be tested before the release gate opens.
 const toolSession=async()=>session??=await openToolSession(narrowed,{companyId:claim.companyId,run:{runId,firstStep:0,outsideText:true}});
 // One ledger per unit; S6b's policy is read once, under the narrowed grantor, at the first reply the planner reads.
 const discloser=replyDiscloser(narrowed,{companyId:claim.companyId,ledgerKey:'agent-run:'+runId});
 const act=(seq:number):MandateAct=>Object.freeze({fenceTx:unit.fenceTx,async stepTx(tx:Tx){
  const answer=await one<{refused?:string}|null>(tx,sql`select app.ai_agent_step_begin(${runId}::uuid,${seq}::integer) as v`);
  if(!answer||typeof answer.refused==='string')throw new AgentStepRefused(answer?.refused??'unavailable');
 }});
 let previous:PlannerLast|null=null,refusedInRow=0;
 /** The code of the last refusal this unit: the owner's when it gave one, else the runner's (for a finish). */
 let lastRefusal:string|null=null;

 /** The run's own "do it" commit step for a prepared record. */
 const commit=async(seq:number,contractName:string,reviewId:string):Promise<'more'|AgentRunResult|null>=>{
  const contract=sessionTool(await toolSession(),contractName)?.contract;
  if(!contract){await record(seq,'refused',null,'not_in_catalogue',reviewId);return finish('refused','not_in_catalogue');}
  let done:Awaited<ReturnType<typeof commitMandateContractChange>>;
  try{done=await commitMandateContractChange(narrowed,contract,reviewId,agentCommitKey(runId,seq,reviewId),act(seq));}
  catch(error){
   if(!(error instanceof AgentStepRefused))throw error;
   if(error.code==='lease_lost')throw error;
   const reason=closeReason(error.code);
   if(reason)await closeMandateContractChange(narrowed,contract,reviewId,reason,act(seq));
   await record(seq,'refused',null,error.code,reviewId);
   return finish('refused',error.code);
  }
  if(done.outcome==='busy')return 'more';
  if(done.outcome==='committed'){
   const receipt=done.record.receiptKind&&done.record.receiptTargetId?{kind:done.record.receiptKind,targetId:done.record.receiptTargetId}:null;
   await record(seq,'done','do_it',null,reviewId,receipt);
   steps[steps.length-1]={...steps[steps.length-1],state:'done',answer:'do_it'};
   await writeRunOutcome(ctx,claim,{kind:'change',reviewId,contract:contractName,receiptKind:receipt?.kind??null,startedAt,finishedAt:now()});
   return null;
  }
  const reason=done.outcome==='gate_closed'?'gate_closed':done.outcome==='try_later'?'try_later':done.outcome==='refused'?done.reason:'closed';
  await record(seq,'refused',null,reason,reviewId);
  return finish('refused',reason);
 };
 /** A change step's prepared record, settled: recorded, then its card waits, its "do it" is carried out next unit, or
  * its refusal counts. The main loop after prepare, and the recovery of a step whose worker was lost after prepare.
  * `ownerCode`: the owner's refusal code when its preview refused the change (S7): under a mandate the checkpoint then
  * answers `no_authority`, which is the owner's refusal, not the run's authority. The step keeps the owner's code and
  * counts as one refusal. Unknown (a recovered step): the rule's reason, as in S4. */
 const settlePrepared=async(seq:number,name:string,answer:string,reason:string,reviewId:string,ownerCode:string|null=null):Promise<'more'|AgentRunResult|null>=>{
  const byOwner=answer==='refuse'&&reason==='no_authority'&&ownerCode!==null&&CODE.test(ownerCode);
  const code=answer!=='refuse'?null:byOwner?ownerCode as string:CODE.test(reason)?reason:'refused';
  await record(seq,answer==='refuse'?'refused':'done',answer,code,reviewId);
  steps[steps.length-1]={...steps[steps.length-1],state:answer==='refuse'?'refused':'done',answer,reason:code,reviewId,began:true};
  if(answer==='ask_me'||answer==='send_to_approver'){
   await writeRunOutcome(ctx,claim,{kind:'card',reviewId,contract:name,startedAt,finishedAt:now()});
   return finish('awaiting_human',null,reviewId);
  }
  if(answer==='do_it')return 'more';
  const refused=code??'refused';
  previous={tool:'run',name,answer,refused};
  lastRefusal=refused;
  refusedInRow++;
  if(!byOwner&&(AUTHORITY_REFUSALS.has(reason)||reason.startsWith('mandate_')))return finish('refused',refused);
  if(refusedInRow>=2)return finish('refused',refused);
  return null;
 };

 // 2a. A step a lost worker left planned.
 const open=steps.at(-1);
 if(open&&open.state==='planned'){
  if(open.tool==='commit'&&open.reviewId&&open.contract){const ended=await commit(open.seq,open.contract,open.reviewId);if(ended)return ended;}
  else if(open.tool==='run'&&open.began){
   // Its prepare wrote a record (the run's record index): settle the step from it. None: what happened is unknown.
   const prepared=claim.openRecord&&claim.openRecord.seq===open.seq?claim.openRecord:null;
   if(!prepared||!open.contract)return finish('uncertain','interrupted');
   const ended=await settlePrepared(open.seq,open.contract,prepared.answer,prepared.reason,prepared.reviewId);
   if(ended)return ended;
  }
  else{await record(open.seq,'failed',null,'interrupted',null);steps[steps.length-1]={...open,state:'failed',reason:'interrupted'};}
 }
 // 2b. A prepared "do it" is carried out by the run's own next step, never by the planner.
 const last=steps.at(-1);
 if(last&&last.tool==='run'&&last.state==='done'&&last.answer==='do_it'&&last.reviewId&&last.contract){
  const seq=last.seq+1;
  const planned=await fenced(tx=>one<{planned?:boolean;refused?:string}>(tx,sql`select app.ai_agent_step_plan(${runId}::uuid,${seq}::integer,'commit',
   ${last.contract},null,${last.reviewId}::uuid,true) as v`));
  if(planned?.refused){
   // The prepared record is closed with the run (a stop, a revocation): nothing is left open.
   const contract=sessionTool(await toolSession(),last.contract)?.contract,reason=closeReason(planned.refused);
   if(contract&&reason)await closeMandateContractChange(narrowed,contract,last.reviewId,reason,act(seq));
   return finish('refused',planned.refused);
  }
  steps.push({seq,tool:'commit',contract:last.contract,state:'planned',answer:null,reason:null,reviewId:last.reviewId,began:false});
  const ended=await commit(seq,last.contract,last.reviewId);
  if(ended)return ended;
 }
 // 2c. The last step's card: still open, the run waits on it (again: a worker lost between recording the step and
 // leaving the run waiting); ended, it is how the card the run waited on ended (`resumed`), which the planner reads.
 const card=lastCard(),tail=steps.at(-1);
 if(card&&tail){
  if(card.state==='prepared'){
   await writeRunOutcome(ctx,claim,{kind:'card',reviewId:card.reviewId,contract:tail.contract??'unknown.contract',startedAt,finishedAt:now()});
   return finish('awaiting_human',null,card.reviewId);
  }
  resumed=Object.freeze({state:String(card.state),closedReason:card.closedReason??null,receiptKind:card.receiptKind??null});
 }

 // 3-5. Plan, run and record, step by step, until the run waits, ends or needs its next unit.
 const view=()=>Object.freeze(steps.map(({seq,tool,contract,state,answer,reason})=>Object.freeze({seq,tool,contract,state,answer,reason})));
 /** The planner finished: the run ends by what happened (S7 addendum section 1). */
 const finished=():Promise<AgentRunResult>=>{
  // After a wake, by how the card it waited on ended.
  if(resumed)return fromCard({state:resumed.state,closedReason:resumed.closedReason});
  // A run that prepared no change and whose last step was refused did nothing: it never ends "completed".
  const prepared=steps.some(step=>step.state==='done'&&(step.tool==='commit'||(step.tool==='run'&&step.answer!=='refuse')));
  const lastStep=steps.at(-1);
  if(!prepared&&lastStep?.state==='refused'){
   const code=lastRefusal??lastStep.reason;
   return finish('refused',code&&CODE.test(code)?code:'owner_refused');
  }
  return finish('completed',null);
 };
 for(;;){
  const asked:PlannerInput=Object.freeze({skill:skill.key,goal,steps:view(),last:previous,resumed});
  // No record id ever reaches a planner, whatever a reply or a step carried: checked on what would be sent, fail closed.
  let serialised:string|null=null;
  try{serialised=JSON.stringify(asked)??null;}catch{serialised=null;}
  if(serialised===null||RAW_ID_PATTERN.test(serialised))return finish('failed','planner_input_refused');
  let decision:unknown=null;
  try{decision=await port.next(asked);}
  catch(error){
   const ended=plannerEnded(error);
   if(ended)return ended;
   if(!(error instanceof PlannerInvalid))throw error;
   decision=null;
  }
  const plan=planOf(decision);
  // A record id anywhere in what the planner returned ends the run, whatever else it is.
  const rawId=holdsRawId(decision);
  if(!plan||plan.kind==='finish'){
   if(rawId)return finish('refused','raw_id');
   if(plan)return finished();
   // A plan the runner cannot read is refused in memory: nothing is planned or recorded. Two refusals in a row end the run.
   previous=Object.freeze({tool:'refused' as const,name:null,refused:'invalid_plan'});
   lastRefusal='invalid_plan';
   if(++refusedInRow>=2)return finish('refused','invalid_plan');
   continue;
  }
  const seq=(steps.at(-1)?.seq??0)+1;
  const name=plan.name,tool=plan.tool,use=skillUse(skill,name);
  const contractCode=CONTRACT.test(name)?name:null;
  // The runner's own refusals, in order: a record id anywhere in the decision (the run ends), a tool the skill does not
  // offer, the handles (a placeholder, another kind, an earlier unit's, one never issued), then the goal fence. The
  // subject check, the mandate and the owners then see the resolved input only.
  let refusal:string|null=null,stepInput:Readonly<Record<string,unknown>>=plan.input;
  if(rawId)refusal='raw_id';
  else if(use===null||use!==tool||!contractCode)refusal='outside_skill';
  else{
   const resolved=resolveDecision(handles,decision,name,plan.input);
   if(!resolved.ok)refusal=resolved.code;
   else{stepInput=resolved.input;refusal=goalFence(stored.goal,use,name,stepInput);}
  }
  let callDigest:string|null=null;
  try{callDigest=digest({tool,name,input:stepInput});}catch{callDigest=null;}
  if(callDigest===null)refusal??='outside_skill';
  // The session (its own read-only transaction) before the fenced one, never inside it.
  const revision=tool==='run'&&!refusal?sessionTool(await toolSession(),name)?.contract.change?.revision??0:0;
  // Plan first (the step exists before anything runs), with the refusals the runner owns.
  const planned=await fenced(async tx=>{
   const answer=await one<{planned?:boolean;refused?:string}>(tx,sql`select app.ai_agent_step_plan(${runId}::uuid,${seq}::integer,${tool},
    ${tool==='run'||contractCode?contractCode??'unknown.contract':null},${callDigest},null,true) as v`);
   if(answer?.refused||refusal)return {answer,own:refusal,covers:null as string|null};
   // Every record the input names (an employment, a leave request, a cancellation) is the grantor's own here.
   const own=await subjectsOwnTx(tx,skill,inputSubjects(name,stepInput),claim.personId,claim.companyId)?null:'subject_outside';
   const covers=tool==='run'&&!own?await one<string>(tx,sql`select app.ai_agent_mandate_covers(${claim.mandateId}::uuid,${name},${revision}::integer) as v`):null;
   return {answer,own,covers};
  });
  if(planned.answer?.refused)return finish('refused',planned.answer.refused);
  steps.push({seq,tool,contract:contractCode??'unknown.contract',state:'planned',answer:null,reason:null,reviewId:null,began:false});
  /** The runner refused the step: before any tool ran, or (`ran`) a change's prepare refused it. */
  const refuseStep=async(code:string,ran=false)=>{
   await record(seq,'refused',null,code,null);
   steps[steps.length-1]={...steps[steps.length-1],state:'refused',reason:code};
   previous=ran?{tool:'run',name,answer:null,refused:code}:{tool:'refused',name:contractCode,refused:code};
   lastRefusal=code;
   refusedInRow++;
   if(AUTHORITY_REFUSALS.has(code)||refusedInRow>=2)return finish('refused',code);
   return null;
  };
  if(planned.own){const ended=await refuseStep(planned.own);if(ended)return ended;continue;}
  if(tool==='read'||tool==='preview'){
   const reply=tool==='read'?await readTool(await toolSession(),{name,input:stepInput}):await previewTool(await toolSession(),{name,input:stepInput});
   const value=reply.ok?(reply as {output?:{value?:unknown}}).output?.value:undefined;
   // Every record the reply would name by handle must fit the unit's table, or the whole reply is withheld.
   const fits=handles.fits(handleRecordsOf(name,value));
   // The output's subjects (held values read) and the step's record in one fenced transaction; a read whose check or
   // record fails is withheld from the planner.
   const kept=await fenced(async tx=>{
    const own=reply.ok?await subjectsOwnTx(tx,skill,outputSubjectsOf(name,value),claim.personId,claim.companyId):true;
    const reason=!own?'subject_outside':!fits?'too_many_records':reply.ok?null:'owner_refused';
    await one(tx,sql`select app.ai_agent_step_record(${runId}::uuid,${seq}::integer,${reason===null?'done':'refused'},null,
     ${reason},null::uuid,null,null::uuid) as v`);
    return {own,reason};
   });
   if(!kept.own){steps[steps.length-1]={...steps[steps.length-1],state:'refused',reason:'subject_outside'};return finish('refused','subject_outside');}
   steps[steps.length-1]={...steps[steps.length-1],state:kept.reason===null?'done':'refused',reason:kept.reason};
   if(!fits){
    previous={tool:'refused',name,refused:'too_many_records'};
    lastRefusal='too_many_records';
   }
   else{
    previous={tool,name,reply:await discloser.disclose(reply,sessionTool(await toolSession(),name)?.contract.output,handles.issuer)};
    lastRefusal=reply.ok?null:ownerCodeOf(reply)??'owner_refused';
   }
   refusedInRow=kept.reason===null?0:refusedInRow+1;
   if(refusedInRow>=2)return finish('refused',kept.reason??'owner_refused');
   continue;
  }
  // A change: through the checkpoint's mandate path under the narrowed grantor, acting for the agent at this step.
  const contract:Contract|undefined=sessionTool(await toolSession(),name)?.contract;
  if(!contract){const ended=await refuseStep('not_in_catalogue');if(ended)return ended;continue;}
  const run:MandateRun={runId,step:seq,outsideText:true,mandateId:claim.mandateId,
   mandate:planned.covers==='covers'||planned.covers==='outside'?planned.covers:'ended',dial:options.dial??PHASE_ZERO_DIAL};
  let prepared:Awaited<ReturnType<typeof prepareMandateContractChange>>;
  try{prepared=await prepareMandateContractChange(narrowed,contract,run,stepInput,act(seq));}
  catch(error){
   const code=error instanceof AgentStepRefused?error.code:error instanceof ChangeGuardRefusal?(error.code==='ai_stopped'?'ai_stopped':'no_authority')
    :error instanceof AiAllowanceError?'ai_stopped':error instanceof ChangeReviewError?(error.code==='admission'?'admission':error.code==='busy'?'busy':'unavailable'):null;
   if(code===null)throw error;
   if(code==='lease_lost')throw error;
   const ended=await refuseStep(code,true);if(ended)return ended;continue;
  }
  const ended=await settlePrepared(seq,name,prepared.record.decision.answer,prepared.record.decision.reason,prepared.record.id,prepared.ownerCode);
  if(ended)return ended;
 }
}

type OutcomeEvent=
 |Readonly<{kind:'summary';state:string;reason:string|null;steps:number;startedAt:Date;finishedAt:Date}>
 |Readonly<{kind:'change'|'card';reviewId:string;contract:string;receiptKind?:string|null;startedAt:Date;finishedAt:Date}>;
/** The run's outcome records, as the tenant's agent principal under the mandate (0924's policy): one per committed or
 * carded change (run id = the change review's id) and one summary per run. Idempotent: a per-mandate lock and an
 * existence check, so a retry or the kind's settle writes only what is missing. */
export async function writeRunOutcome(ctx:SessionContext,claim:Pick<Claimed,'runId'|'mandateId'|'companyId'|'principalId'|'agentIdentityId'|'skillKey'>&{grantorUserId?:string},
 event:OutcomeEvent):Promise<boolean>{
 if(!ctx.entitlements||!claim.principalId)return false;
 const agent=agentContext(ctx.tenantId,claim.principalId,ctx.entitlements);
 const recordRun=event.kind==='summary'?claim.runId:event.reviewId;
 return withTenant(agent,async tx=>{
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'ai-agent-outcome:'+ctx.tenantId+':'+claim.mandateId},0))`);
  const [state]=await tx.execute<{exists:boolean;version:number|null;grantor:string|null}>(sql`select
   exists(select 1 from public.teras_outcome_record o where o.tenant_id=${ctx.tenantId}::uuid and o.run_id=${recordRun}::uuid) as exists,
   (select m.version from public.teras_mandate m where m.tenant_id=${ctx.tenantId}::uuid and m.id=${claim.mandateId}::uuid) as version,
   (select m.grantor_user_id::text from public.teras_mandate m where m.tenant_id=${ctx.tenantId}::uuid and m.id=${claim.mandateId}::uuid) as grantor`);
  if(!state||state.exists||state.version===null||!state.grantor)return false;
  const outcome:Record<string,string|number|boolean|null>=event.kind==='summary'
   ?{runId:claim.runId,skill:claim.skillKey,state:event.state,reason:event.reason,steps:event.steps}
   :{runId:claim.runId,skill:claim.skillKey,reviewId:event.reviewId,contract:event.contract,receipt:event.kind==='change'?event.receiptKind??null:null};
  await writeOutcomeRecordTx(tx,agent,{runId:recordRun,runKind:'mandate_run',companyId:claim.companyId,startedAt:event.startedAt,finishedAt:event.finishedAt,
   authority:{kind:'mandate',mandateId:claim.mandateId,mandateVersion:state.version,grantorUserId:state.grantor},
   agentIdentity:'mandate-agent:'+claim.agentIdentityId,reads:[],checks:[],
   replay:{model:null,provider:null,instructionSet:null,specVersion:null,specDigest:null,toolCatalogue:null},
   outcomeKind:event.kind==='summary'?(event.state==='completed'?'done':event.state==='refused'?'refused':'stopped'):event.kind==='change'?'done':'prepared',
   outcome,humanInvolvement:event.kind==='card'?'reviewed':'none',notice:'not_applicable'});
  return true;
 });
}
