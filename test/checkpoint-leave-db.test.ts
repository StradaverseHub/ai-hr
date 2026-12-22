/** AI-native rebuild, slice S3a part 2 — the Leave change contracts on the one change path, end to end, as real fixture
 * users on fictional data. Nothing here is wired to a runner: the run tool and the checkpoint are called directly.
 *
 *  1. run prepares a change: one transaction, an "ask me" card whose record id leaves held, and no Leave row written.
 *     Its statement count is logged as the read budget and held under a ceiling.
 *  2. A human input (a reason, a decision) is the person's: the run tool refuses it as a key the schema does not
 *     declare, before anything is sent; prepare refuses it; confirm takes it, and only the contract's own keys.
 *  3. Each bound Leave change commits through its owner at confirm, as the person: apply, edit, withdraw, decide and
 *     ask for approved dates back. The same confirm key returns the same receipt; another key reads the record closed.
 *  4. Deciding needs the person's decision: a confirm without one, or a rejection without a reason, is refused as
 *     malformed and leaves the card open.
 *  5. A stale card is refused, and so is a card whose owner now says no; each refusal is recorded on its own and
 *     nothing of the change is written.
 *  6. The guards: a person without the Assistant gets `not_allowed` and nothing is recorded; a context claiming a role
 *     its login does not hold gets `caller_not_confirmed`.
 *  7. Undo, checked live: usable only by the affected person, and only through contracts that can run here.
 *  8. A retried run this turn (same change, same input) is one record; outside text counts unless the runner says not.
 *  9. The owner's date gate for asking dates back is read at prepare; a refusal that names no subject employment keeps
 *     no input in its digest.
 * 10. Two real connections on a real Leave owner: a double submit writes one request, and a stop during a confirm
 *     waits for that confirm, after which a confirm is refused as ai_stopped.
 * 11. The path's own AI checks on a real owner whose preview reads no pause (leave.decide_request): an AI Centre stop
 *     after prepare is refused by the path's own check, and a pause of the Assistant feature alone by the server's AI
 *     gate (aiGateTx), each recorded as ai_stopped with nothing written. (The own-leave changes read the pause in their
 *     preview, so their stop refusal in 10 is the owner's, not the path's.) */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {z} from 'zod';
import * as schema from '../db/schema';
import {withTenant,type SessionContext} from '../db/client';
import {hireEmployee,setReportingLine} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {decideLeave,lockLeaveDependenciesWaitTx,requestLeave} from '../packs/leave/service';
import {lockAccessConfigurationTx} from '../core/access-configuration-lock';
import {setMandateStopSwitch} from '../core/mandates/mandates';
import {setAiFeature} from '../core/ai-management';
import {assertAiActionUnpausedTx} from '../core/ai-governance';
import {changeIntentDigest} from '../core/checkpoint/path';
import {CHECKPOINT_RULE_VERSION} from '../core/checkpoint/rule';
import {signal} from './helpers/checkpoint-fixture';
import {giveBackWeekdays,leaveYearWeekdays,ledgerYears} from './helpers/leave-year-days';
import {openToolSession,runTool,type FixedToolReply} from '../core/tool-catalogue';
import {defineTool,revealHeld,toolByName,type HeldValue,type ToolContract,type ToolDefinition,type ToolOwner} from '../core/tool-contract';
import {changeUndoUsable,confirmContractChange,contractChangeSteps,prepareContractChange} from '../core/checkpoint/contract-path';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Role='employee'|'manager'|'hr_admin';
type Login={employmentId:string;personId:string;userId:string;ctx:SessionContext};
let b:Base,hr:Login,applicant:Login,outsider:Login;
let days:string[],giveBack:string;
const requests:Record<'withdraw'|'stale'|'edit',string>={withdraw:'',stale:'',edit:''};

/** A ceiling on what preparing one change sends, identity statement included. A first value: the logged count is the
 * figure to report, and the ceiling only stops it growing unnoticed. */
const PREPARE_STATEMENTS_MAX=40;

async function login(base:Base,name:string,role:Role,assistant:boolean):Promise<Login>{
 const hired=await hireEmployee(adminCtx(base),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,role);
 const ctx={...await entitledCtx(base,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext;
 if(assistant)await grantAssistant({...adminCtx(base),grants:[{role:'hr_admin',companyId:null}]},{appUserId:userId});
 return {employmentId:hired.employmentId,personId:hired.personId,userId,ctx};
}
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
const run=()=>({runId:randomUUID(),step:0,outsideText:false});
const sessionOf=(who:Login)=>openToolSession(who.ctx,{companyId:b.companyId,run:{runId:randomUUID()}});
const cardOf=(reply:FixedToolReply):string=>{
 if(!reply.ok||reply.tool!=='run')throw Error('expected a card, got '+JSON.stringify(reply));
 return revealHeld(reply.card as HeldValue) as string;
};
async function stored(id:string){
 const [row]=await owner.client<{state:string;closed_reason:string|null;contract:string;starter_user_id:string;company_id:string|null;subject_id:string|null;
  subject_employment_id:string|null;receipt_kind:string|null;receipt_target_id:string|null;outside_text:boolean;facts:Record<string,unknown>}[]>`select state::text,
  closed_reason::text,contract,starter_user_id::text,company_id::text,subject_id::text,subject_employment_id::text,receipt_kind,receipt_target_id::text,outside_text,
  jsonb_build_object('undo',undo,'movesMoney',moves_money,'affects',affects,'regulated',regulated,'decision',decision,
   'changesControls',changes_controls) as facts
  from app.ai_change_review where id=${id}::uuid`;
 return row;
}
async function leaveRow(id:string){
 const [row]=await owner.db.select({status:schema.leaveRequest.status,startDate:schema.leaveRequest.startDate,endDate:schema.leaveRequest.endDate,
  reason:schema.leaveRequest.reason,employmentId:schema.leaveRequest.employmentId}).from(schema.leaveRequest).where(eq(schema.leaveRequest.id,id));
 return row;
}
async function counts(){
 const [row]=await owner.client<{requests:string;cancellations:string;reviews:string;events:string}[]>`select
  (select count(*) from public.leave_request)::text as requests,(select count(*) from public.leave_cancellation_request)::text as cancellations,
  (select count(*) from app.ai_change_review)::text as reviews,(select count(*) from public.domain_event)::text as events`;
 return {...row};
}
/** Events written about Leave (its requests, steps and cancellations): a switch's own audit event is not one. */
async function leaveEvents():Promise<string>{
 const [row]=await owner.client<{n:string}[]>`select count(*)::text as n from public.domain_event where aggregate_type like 'leave%'`;
 return row.n;
}
const own=async(who:Login,day:string,reason:string)=>(await requestLeave(who.ctx,{employmentId:who.employmentId,leaveTypeId:b.annualLeaveTypeId,
 startDate:day,endDate:day,durationType:'full_day',reason})).leaveRequestId;

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-change-review-storage-master-passphrase-12345');
 await migrateTestDb();
 await resetDb();
 b=await seedBase();
 await setModule(b.tenantId,'assistant','active');
 // The employee may ask for approved dates back, and a person approves that (phase 0 refuses an automatic approval).
 await owner.db.update(schema.leaveType).set({employeeCancelApproved:true,cancelAutoApprove:false,cancelNoticeDays:0}).where(eq(schema.leaveType.id,b.annualLeaveTypeId));
 hr=await login(b,'Fictional Checkpoint Administrator','hr_admin',true);
 applicant=await login(b,'Fictional Checkpoint Applicant','employee',true);
 outsider=await login(b,'Fictional Checkpoint Colleague Without Assistant','employee',false);
 await setReportingLine(adminCtx(b),{subordinateEmploymentId:applicant.employmentId,managerEmploymentId:hr.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
 // Days through the HR date owner (./helpers/leave-year-days): the applicant applies only in today's leave year, so
 // these are its weekdays, after today and then before it; the day given back must still lie ahead, so it is the first
 // weekday after today, which the administrator books for the applicant (in the leave year's last days it is next year's).
 giveBack=giveBackWeekdays(1)[0];
 days=leaveYearWeekdays(11,{except:[giveBack]});
 // Fourteen days in every leave year the fixture's dates touch, so no day becomes unpaid.
 for(const {effectiveOn} of ledgerYears([...days,giveBack])){
  for(const who of [applicant,outsider])await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId:who.employmentId,
   leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'14',effectiveOn});
 }
 requests.withdraw=await own(applicant,days[0],'Fictional withdrawn day');
 requests.stale=await own(applicant,days[1],'Fictional stale day');
 requests.edit=await own(applicant,days[2],'Fictional moved day');
},120_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});

describe('a Leave change through the checkpoint',()=>{
 let applied='';

 it('run prepares "ask me" in one transaction, holds the card id and writes no Leave row; confirm applies with the person\'s reason',async()=>{
  const session=await sessionOf(applicant),before=await counts();
  const input={employmentId:applicant.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:days[4],endDate:days[4]};
  const observed=await observeStatements(()=>runTool(session,{name:'leave.apply',input}));
  console.info('[read budget] run leave.apply prepare: '+observed.statements.length+' statements, '+observed.transactions+' transaction(s)');
  expect(observed.result).toMatchObject({ok:true,tool:'run',name:'leave.apply',answer:'ask_me',reason:'dial_ask_first',changed:false});
  expect(observed.transactions).toBe(1);
  expect(observed.statements.filter(statement=>isIdentityStatement(statement.sql))).toHaveLength(1);
  expect(observed.statements.length).toBeLessThanOrEqual(PREPARE_STATEMENTS_MAX);
  const id=cardOf(observed.result);
  // The card leaves as a placeholder: the model never reads the record id.
  expect(JSON.stringify(observed.result)).not.toContain(id);
  expect(JSON.stringify(observed.result)).toContain('"card":{"held":"record_id"}');
  expect(await counts()).toEqual({...before,reviews:String(Number(before.reviews)+1)});
  expect(await stored(id)).toMatchObject({state:'prepared',contract:'leave.apply',starter_user_id:applicant.userId,company_id:b.companyId,subject_id:null,
   subject_employment_id:applicant.employmentId,facts:{undo:true,movesMoney:false,regulated:true,affects:'others',decision:false,changesControls:false}});

  const key=randomUUID(),confirmed=await confirmContractChange(applicant.ctx,contract('leave.apply'),id,key,{reason:'Fictional family day'});
  if(confirmed.outcome!=='committed')throw Error('expected a commit, got '+JSON.stringify(confirmed));
  expect(confirmed.replayed).toBe(false);
  expect(confirmed.record).toMatchObject({state:'committed',decidedByUserId:applicant.userId,decidedAs:'starter',receiptKind:'leave_request_submitted',
   subjectEmploymentId:applicant.employmentId});
  applied=confirmed.record.receiptTargetId as string;
  expect(confirmed.record.subjectId).toBe(applied);
  expect(await leaveRow(applied)).toMatchObject({status:'pending',startDate:days[4],endDate:days[4],reason:'Fictional family day',employmentId:applicant.employmentId});
  const after=await counts();
  // The same key again is the same receipt, and writes nothing; another key reads the record closed.
  expect(await confirmContractChange(applicant.ctx,contract('leave.apply'),id,key,{reason:'Fictional family day'}))
   .toMatchObject({outcome:'committed',replayed:true,record:{id,receiptTargetId:applied}});
  expect(await confirmContractChange(applicant.ctx,contract('leave.apply'),id,randomUUID(),{reason:'Fictional family day'}))
   .toMatchObject({outcome:'closed',record:{id,state:'committed'}});
  expect(await counts()).toEqual(after);
 });

 it('refuses a human input from the model before anything is sent, and confirm takes only the contract\'s own human inputs',async()=>{
  const session=await sessionOf(applicant),before=await counts();
  const input={employmentId:applicant.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:days[5],endDate:days[5]};
  for(const extra of [{reason:'Fictional reason the model wrote'},{employeeRemark:'Fictional remark the model wrote'}]){
   const observed=await observeStatements(()=>runTool(session,{name:'leave.apply',input:{...input,...extra}}));
   expect(observed.result).toEqual({ok:false,tool:'run',name:'leave.apply',refusal:{kind:'invalid_input',issues:[{path:'',code:'unrecognized_keys'}]}});
   expect(JSON.stringify(observed.result)).not.toContain('Fictional');
   expect(observed.statements).toEqual([]);
   await expect(prepareContractChange(applicant.ctx,contract('leave.apply'),run(),{...input,...extra})).rejects.toMatchObject({code:'malformed'});
  }
  const id=cardOf(await runTool(session,{name:'leave.apply',input}));
  for(const human of [{startDate:days[0]},{decision:'approved'},{reason:''}])
   await expect(confirmContractChange(applicant.ctx,contract('leave.apply'),id,randomUUID(),human),JSON.stringify(human)).rejects.toMatchObject({code:'malformed'});
  expect(await stored(id)).toMatchObject({state:'prepared'});
  expect(await counts()).toEqual({...before,reviews:String(Number(before.reviews)+1)});
 });

 it('decides only with the person\'s decision: without one, or a rejection without a reason, the card stays open',async()=>{
  // One step HR decides, so the request's outcome is known: approved at the one decision.
  await owner.db.delete(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId,applied));
  await owner.db.insert(schema.leaveApprovalStep).values({tenantId:b.tenantId,leaveRequestId:applied,subjectEmploymentId:applicant.employmentId,stepIndex:0,approverKind:'hr_admin'});
  const session=await sessionOf(hr);
  const smuggled=await observeStatements(()=>runTool(session,{name:'leave.decide_request',input:{leaveRequestId:applied,decision:'approved'}}));
  expect(smuggled.result).toMatchObject({ok:false,refusal:{kind:'invalid_input',issues:[{path:'',code:'unrecognized_keys'}]}});
  expect(smuggled.statements).toEqual([]);
  const observed=await observeStatements(()=>runTool(session,{name:'leave.decide_request',input:{leaveRequestId:applied}}));
  console.info('[read budget] run leave.decide_request prepare: '+observed.statements.length+' statements, '+observed.transactions+' transaction(s)');
  expect(observed.result).toMatchObject({ok:true,answer:'ask_me',reason:'dial_ask_first'});
  expect(observed.transactions).toBe(1);
  expect(observed.statements.length).toBeLessThanOrEqual(PREPARE_STATEMENTS_MAX);
  const id=cardOf(observed.result),decide=contract('leave.decide_request');
  expect(await stored(id)).toMatchObject({state:'prepared',subject_id:applied,subject_employment_id:applicant.employmentId,company_id:b.companyId,
   facts:{decision:true,movesMoney:true,undo:false,affects:'others'}});
  const before=await counts();
  await expect(confirmContractChange(hr.ctx,decide,id,randomUUID())).rejects.toMatchObject({code:'malformed'});
  await expect(confirmContractChange(hr.ctx,decide,id,randomUUID(),{decision:'rejected'})).rejects.toMatchObject({code:'malformed'});
  await expect(confirmContractChange(hr.ctx,decide,id,randomUUID(),{decision:'rejected',rejectReason:'   '})).rejects.toMatchObject({code:'malformed'});
  expect(await stored(id)).toMatchObject({state:'prepared'});
  expect(await counts()).toEqual(before);
  expect((await leaveRow(applied)).status).toBe('pending');
  const confirmed=await confirmContractChange(hr.ctx,decide,id,randomUUID(),{decision:'approved'});
  expect(confirmed).toMatchObject({outcome:'committed',record:{state:'committed',decidedByUserId:hr.userId,receiptKind:'leave_request_decided',receiptTargetId:applied}});
  expect((await leaveRow(applied)).status).toBe('approved');
  const [event]=await owner.client<{actor_id:string}[]>`select actor_id::text from public.domain_event where aggregate_id=${applied}::uuid
   and event_type='leave-request.approved' order by occurred_at desc limit 1`;
  expect(event?.actor_id).toBe(hr.userId);
 });

 it('asks for approved dates back with the person\'s reason, waiting for an approver',async()=>{
  // Approved leave of the applicant's on the weekday ahead, booked for them by the administrator (on every date, so the
  // fixture takes one path all year) and approved at one step HR decides.
  const approved=(await requestLeave(hr.ctx,{employmentId:applicant.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:giveBack,endDate:giveBack,
   durationType:'full_day',reason:'Fictional day to give back'})).leaveRequestId;
  await owner.db.delete(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId,approved));
  await owner.db.insert(schema.leaveApprovalStep).values({tenantId:b.tenantId,leaveRequestId:approved,subjectEmploymentId:applicant.employmentId,stepIndex:0,approverKind:'hr_admin'});
  await decideLeave(hr.ctx,{leaveRequestId:approved,decision:'approved'});
  expect(await leaveRow(approved)).toMatchObject({status:'approved',startDate:giveBack,employmentId:applicant.employmentId});
  // The owner's date gate is read at prepare: a date nearer than the type's notice gets no card.
  await owner.db.update(schema.leaveType).set({cancelNoticeDays:365}).where(eq(schema.leaveType.id,b.annualLeaveTypeId));
  try{
   expect(await runTool(await sessionOf(applicant),{name:'leave.request_cancellation',input:{leaveRequestId:approved,cancelDates:[giveBack]}}))
    .toEqual({ok:false,tool:'run',name:'leave.request_cancellation',refusal:{kind:'checkpoint_refused',reason:'no_authority',code:'too_close',changed:false}});
  }finally{await owner.db.update(schema.leaveType).set({cancelNoticeDays:0}).where(eq(schema.leaveType.id,b.annualLeaveTypeId));}
  const session=await sessionOf(applicant),before=await counts();
  const id=cardOf(await runTool(session,{name:'leave.request_cancellation',input:{leaveRequestId:approved,cancelDates:[giveBack]}}));
  expect(await stored(id)).toMatchObject({state:'prepared',subject_id:approved,facts:{movesMoney:true,regulated:true,undo:false}});
  const confirmed=await confirmContractChange(applicant.ctx,contract('leave.request_cancellation'),id,randomUUID(),{reason:'Fictional plans changed'});
  if(confirmed.outcome!=='committed')throw Error('expected a commit, got '+JSON.stringify(confirmed));
  expect(confirmed.record).toMatchObject({receiptKind:'leave_cancellation_requested',subjectId:approved});
  const [cancellation]=await owner.db.select({status:schema.leaveCancellationRequest.status,reason:schema.leaveCancellationRequest.reason})
   .from(schema.leaveCancellationRequest).where(eq(schema.leaveCancellationRequest.id,confirmed.record.receiptTargetId as string));
  expect(cancellation).toMatchObject({status:'pending',reason:'Fictional plans changed'});
  // Nothing takes effect before a person decides: the leave is still approved.
  expect((await leaveRow(approved)).status).toBe('approved');
  expect(Number((await counts()).cancellations)).toBe(Number(before.cancellations)+1);
 });

 it('moves an own pending request with the person\'s new reason; undo is the person\'s own, through a contract that runs here',async()=>{
  const session=await sessionOf(applicant);
  const id=cardOf(await runTool(session,{name:'leave.edit_own_request',input:{leaveRequestId:requests.edit,startDate:days[3],endDate:days[3]}}));
  expect(await stored(id)).toMatchObject({state:'prepared',subject_id:requests.edit,facts:{undo:true,affects:'self'}});
  const confirmed=await confirmContractChange(applicant.ctx,contract('leave.edit_own_request'),id,randomUUID(),{reason:'Fictional new reason'});
  expect(confirmed).toMatchObject({outcome:'committed',record:{receiptKind:'leave_request_edited',receiptTargetId:requests.edit}});
  expect(await leaveRow(requests.edit)).toMatchObject({status:'pending',startDate:days[3],endDate:days[3],reason:'Fictional new reason'});
 });

 it('refuses a stale card at confirm, records the refusal on its own and writes nothing',async()=>{
  const session=await sessionOf(applicant);
  const id=cardOf(await runTool(session,{name:'leave.edit_own_request',input:{leaveRequestId:requests.stale,startDate:days[5],endDate:days[5]}}));
  // The request changed after the card was drawn: what the person reviewed is no longer what would change.
  await owner.db.update(schema.leaveRequest).set({reason:'Fictional reason changed elsewhere'}).where(eq(schema.leaveRequest.id,requests.stale));
  const before=await counts();
  const refused=await confirmContractChange(applicant.ctx,contract('leave.edit_own_request'),id,randomUUID());
  expect(refused).toMatchObject({outcome:'refused',reason:'stale',recorded:true,record:{id,state:'refused',closedReason:'stale'}});
  expect(await stored(id)).toMatchObject({state:'refused',closed_reason:'stale',receipt_kind:null});
  expect(await leaveRow(requests.stale)).toMatchObject({status:'pending',startDate:days[1],endDate:days[1]});
  expect(await counts()).toEqual(before);
 });

 it('withdraws an own pending request, and a second card on the same request is then refused by its owner',async()=>{
  const session=await sessionOf(applicant);
  const withdraw=cardOf(await runTool(session,{name:'leave.cancel_own_request',input:{leaveRequestId:requests.withdraw}}));
  const edit=cardOf(await runTool(session,{name:'leave.edit_own_request',input:{leaveRequestId:requests.withdraw,startDate:days[5],endDate:days[5]}}));
  expect(await stored(withdraw)).toMatchObject({state:'prepared',facts:{undo:false,affects:'self'}});
  expect(await confirmContractChange(applicant.ctx,contract('leave.cancel_own_request'),withdraw,randomUUID()))
   .toMatchObject({outcome:'committed',record:{receiptKind:'leave_request_withdrawn',receiptTargetId:requests.withdraw}});
  expect((await leaveRow(requests.withdraw)).status).toBe('cancelled');
  const before=await counts();
  expect(await confirmContractChange(applicant.ctx,contract('leave.edit_own_request'),edit,randomUUID()))
   .toMatchObject({outcome:'refused',reason:'owner_refused',recorded:true,record:{state:'refused',closedReason:'owner_refused'}});
  expect(await leaveRow(requests.withdraw)).toMatchObject({status:'cancelled',startDate:days[0]});
  expect(await counts()).toEqual(before);
 });

 it('an owner refusal at prepare is a refusal at birth, with the owner\'s code and no card',async()=>{
  const session=await sessionOf(applicant);
  // Someone else's request: not the caller's own leave.
  const input={employmentId:outsider.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:days[5],endDate:days[5]};
  const reply=await runTool(session,{name:'leave.apply',input});
  expect(reply).toEqual({ok:false,tool:'run',name:'leave.apply',refusal:{kind:'checkpoint_refused',reason:'no_authority',code:'own_leave_only',changed:false}});
  // The owner named no subject, so erasure of the colleague could not find this record: its digest holds none of
  // their ids or dates.
  const [row]=await owner.client<{intent_digest:string;company_id:string|null;subject_employment_id:string|null}[]>`select intent_digest,
   company_id::text,subject_employment_id::text from app.ai_change_review where starter_user_id=${applicant.userId}::uuid and contract='leave.apply'
   order by created_at desc limit 1`;
  const digestOf=(digested:unknown)=>changeIntentDigest({contract:'leave.apply',revision:3,ruleVersion:CHECKPOINT_RULE_VERSION,input:digested,
   companyId:null,subjectKind:null,subjectId:null,subjectEmploymentId:null});
  expect(row).toMatchObject({company_id:null,subject_employment_id:null});
  // Pinned, not recomputed by the code under test: sha256 of the canonical JSON
  // {"companyId":null,"contract":"leave.apply","input":null,"revision":3,"ruleVersion":"checkpoint-rule:v1",
  //  "subject":{"employmentId":null,"id":null,"kind":null},"v":1} (computed independently when this test was written;
  //  revision 2 since b19e17cd added the optional halfDayEdge input — revision 1's pin was 771b5771…6212 — and
  //  revision 3 since it accepts 'both' — revision 2's pin was c5c29d9a…2047).
  expect(CHECKPOINT_RULE_VERSION).toBe('checkpoint-rule:v1');
  expect(row.intent_digest).toBe('8569e44639fcbba411fed8f71c9408aa1f53b669dcfa32bdeab3c066b1430a3d');
  expect(row.intent_digest).not.toBe(digestOf(input));
 });

 it('asks once for a run retried this turn, and counts outside text unless the runner says otherwise',async()=>{
  const before=await counts(),reviews=(added:number)=>({...before,reviews:String(Number(before.reviews)+added)});
  const input={employmentId:applicant.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:days[5],endDate:days[5]};
  // No run named: outside text fails closed.
  const session=await openToolSession(applicant.ctx,{companyId:b.companyId});
  const first=cardOf(await runTool(session,{name:'leave.apply',input}));
  expect(cardOf(await runTool(session,{name:'leave.apply',input:{...input}}))).toBe(first);
  expect(await counts()).toEqual(reviews(1));
  expect(await stored(first)).toMatchObject({state:'prepared',outside_text:true});
  // Another input is another step, and another record.
  await runTool(session,{name:'leave.apply',input:{...input,startDate:days[6],endDate:days[6]}});
  expect(await counts()).toEqual(reviews(2));
  // A run the runner names as free of outside text.
  const clean=await openToolSession(applicant.ctx,{companyId:b.companyId,run:{runId:randomUUID(),outsideText:false}});
  expect(await stored(cardOf(await runTool(clean,{name:'leave.apply',input})))).toMatchObject({outside_text:false});
  expect(await counts()).toEqual(reviews(3));
 });
});

describe('the guards of a person\'s run',()=>{
 it('gives a person without the Assistant "not allowed", and records nothing',async()=>{
  const session=await sessionOf(outsider),before=await counts();
  const reply=await runTool(session,{name:'leave.apply',input:{employmentId:outsider.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:days[5],endDate:days[5]}});
  expect(reply).toEqual({ok:false,tool:'run',name:'leave.apply',refusal:{kind:'checkpoint_unavailable',code:'not_allowed',changed:false}});
  expect(await counts()).toEqual(before);
 });

 it('refuses a context that claims a role its login does not hold, before any owner step',async()=>{
  const claimed={...applicant.ctx,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]} as SessionContext,before=await counts();
  await expect(prepareContractChange(claimed,contract('leave.cancel_own_request'),run(),{leaveRequestId:requests.stale}))
   .rejects.toMatchObject({name:'ChangeGuardRefusal',code:'caller_not_confirmed'});
  expect(await counts()).toEqual(before);
 });

 it('sets the company\'s minimum people present through its owner (slice S3b), and the same number again is no change',async()=>{
  const minimum=async()=>(await owner.db.select({value:schema.company.leaveTeamMinimumPresent}).from(schema.company).where(eq(schema.company.id,b.companyId)))[0]?.value??null;
  const was=await minimum(),target=(was??0)+3;
  const session=await sessionOf(hr),before=await counts();
  const observed=await observeStatements(()=>runTool(session,{name:'leave.set_team_minimum',input:{companyId:b.companyId,minimum:target}}));
  console.info('[read budget] run leave.set_team_minimum prepare: '+observed.statements.length+' statements, '+observed.transactions+' transaction(s)');
  expect(observed.result).toMatchObject({ok:true,tool:'run',name:'leave.set_team_minimum',answer:'ask_me',reason:'dial_ask_first',changed:false});
  expect(observed.transactions).toBe(1);
  expect(observed.statements.length).toBeLessThanOrEqual(PREPARE_STATEMENTS_MAX);
  const id=cardOf(observed.result);
  // The subject is the company, not a person: nobody's erasure needs to find it.
  expect(await stored(id)).toMatchObject({state:'prepared',contract:'leave.set_team_minimum',starter_user_id:hr.userId,company_id:b.companyId,
   subject_id:b.companyId,subject_employment_id:null});
  expect(await minimum()).toBe(was);
  expect(await counts()).toEqual({...before,reviews:String(Number(before.reviews)+1)});
  const confirmed=await confirmContractChange(hr.ctx,contract('leave.set_team_minimum'),id,randomUUID());
  expect(confirmed).toMatchObject({outcome:'committed',record:{state:'committed',receiptKind:'leave_team_minimum_set',receiptTargetId:b.companyId}});
  expect(await minimum()).toBe(target);
  // The owner's own audit event, before and after, is the receipt's.
  const [event]=await owner.client<{payload:Record<string,unknown>}[]>`select payload from public.domain_event
   where id=${confirmed.outcome==='committed'?confirmed.record.receiptEventId:null}::uuid and event_type='company.leave-team-minimum.changed'`;
  expect(event?.payload).toEqual({before:was,after:target});
  // The same number again: the owner says it is unchanged, so the record is born refused and there is nothing to confirm.
  expect(await runTool(session,{name:'leave.set_team_minimum',input:{companyId:b.companyId,minimum:target}}))
   .toEqual({ok:false,tool:'run',name:'leave.set_team_minimum',refusal:{kind:'checkpoint_refused',reason:'no_authority',code:'unchanged',changed:false}});
  // An employee administers no company: refused at birth by the owner, and nothing changes.
  expect(await prepareContractChange(applicant.ctx,contract('leave.set_team_minimum'),run(),{companyId:b.companyId,minimum:null}))
   .toMatchObject({record:{state:'refused',decision:{answer:'refuse',reason:'no_authority'}},ownerCode:'not_allowed'});
  expect(await minimum()).toBe(target);
 });
});

describe('undo, checked live',()=>{
 it('is usable only by the affected person, and only through contracts whose steps are bound',()=>{
  const apply=contract('leave.apply');
  expect(changeUndoUsable(apply,{subjectIsCaller:true})).toBe(true);
  expect(changeUndoUsable(apply,{subjectIsCaller:false})).toBe(false);
  // A change that cannot be undone stays so.
  expect(changeUndoUsable(contract('leave.cancel_own_request'),{subjectIsCaller:true})).toBe(false);
  // Undone with itself, whose steps slice S3b bound: anyone who may set it may set it back.
  expect(changeUndoUsable(contract('leave.set_team_minimum'),{subjectIsCaller:false})).toBe(true);
  const undoneWith=(name:string)=>defineTool({name:'leave.fixture_undo_check',pack:'leave',effect:'change',revision:1,
   purpose:'A fictional change, declared and never registered.',owner:'packs/leave/service.ts#requestLeave',ownerFunction:requestLeave,input:z.strictObject({}),
   facts:{undo:{possible:true,how:'With another contract.',with:[name]},movesMoney:false,affects:'self',regulated:false,alwaysAPerson:null,changesControls:false,decision:false},
   output:{shape:'object',audience:'self',fields:[{name:'label',type:'label',disclosure:'full',meaning:'A fictional label.'}]}} as unknown as ToolDefinition<z.ZodType,ToolOwner>);
  expect(changeUndoUsable(undoneWith('leave.cancel_own_request'),{subjectIsCaller:false})).toBe(true);
  expect(changeUndoUsable(undoneWith('leave.set_team_minimum'),{subjectIsCaller:false})).toBe(true);
  expect(changeUndoUsable(undoneWith('leave.no_such_contract'),{subjectIsCaller:false})).toBe(false);
 });
});

describe('the path\'s own AI checks, on a real owner whose preview reads no pause (leave.decide_request)',()=>{
 const group=():SessionContext=>({...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]});
 /** A pending request of the applicant's with one HR step, and HR's "ask me" card to decide it. */
 async function decideCard(day:string){
  const request=await own(applicant,day,'Fictional day to decide');
  await owner.db.delete(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId,request));
  await owner.db.insert(schema.leaveApprovalStep).values({tenantId:b.tenantId,leaveRequestId:request,subjectEmploymentId:applicant.employmentId,stepIndex:0,approverKind:'hr_admin'});
  const id=cardOf(await runTool(await sessionOf(hr),{name:'leave.decide_request',input:{leaveRequestId:request}}));
  expect(await stored(id)).toMatchObject({state:'prepared',subject_id:request});
  return {request,id};
 }
 const centreGeneration=async()=>(await withTenant(hr.ctx,tx=>tx.execute<{generation:number|null}>(sql`select app.ai_centre_assert_running(null) as generation`)))[0]?.generation??null;
 /** The owner's own lock and preview for HR now, in a transaction of their own: whether the owner still says yes. */
 const ownerSaysYes=async(request:string)=>{
  // With the decision the person types on the card: the owner's lock refuses a confirm without one.
  const steps=contractChangeSteps(contract('leave.decide_request')),input=steps.parseInput({leaveRequestId:request,decision:'approved'});
  return (await withTenant(hr.ctx,async tx=>{await steps.lockTx(tx,hr.ctx,input);return steps.previewTx(tx,hr.ctx,input);})).allowed;
 };

 it('refuses ai_stopped at the server\'s AI gate when only the Assistant feature is paused at confirm',async()=>{
  const {request,id}=await decideCard(days[9]),before=await counts(),leaveBefore=await leaveEvents();
  await setAiFeature(group(),'hr_assistant',false);
  try{
   // Non-vacuity: the Assistant feature alone is paused, the AI Centre runs (the path's own check passes) and the
   // owner's preview still says yes: only the server's AI gate is left to refuse.
   await expect(withTenant(hr.ctx,tx=>assertAiActionUnpausedTx(tx,hr.ctx,'hr_assistant'))).rejects.toMatchObject({reason:'paused'});
   expect(await centreGeneration()).not.toBeNull();
   expect(await ownerSaysYes(request)).toBe(true);
   expect(await confirmContractChange(hr.ctx,contract('leave.decide_request'),id,randomUUID(),{decision:'approved'}))
    .toMatchObject({outcome:'refused',reason:'ai_stopped',recorded:true,record:{state:'refused'}});
  }finally{await setAiFeature(group(),'hr_assistant',true);}
  expect(await stored(id)).toMatchObject({state:'refused',closed_reason:'ai_stopped',receipt_kind:null});
  expect((await leaveRow(request)).status).toBe('pending');
  // Nothing of Leave and no record moved; the only new events are the switch's own audit, off and on again.
  expect({...await counts(),events:before.events}).toEqual(before);
  expect(await leaveEvents()).toBe(leaveBefore);
 });

 it('refuses ai_stopped at the path\'s own AI Centre check when the AI Centre stopped after prepare',async()=>{
  const {request,id}=await decideCard(days[10]),before=await counts(),leaveBefore=await leaveEvents();
  await setMandateStopSwitch(hr.ctx,true,{reason:'Fictional stop before a decision'});
  try{
   // Non-vacuity: the AI Centre is stopped, and this owner's preview reads no pause and still says yes, so it is the
   // path's own check that refuses.
   expect(await centreGeneration()).toBeNull();
   expect(await ownerSaysYes(request)).toBe(true);
   expect(await confirmContractChange(hr.ctx,contract('leave.decide_request'),id,randomUUID(),{decision:'approved'}))
    .toMatchObject({outcome:'refused',reason:'ai_stopped',recorded:true,record:{state:'refused'}});
  }finally{await setMandateStopSwitch(hr.ctx,false);}
  expect(await stored(id)).toMatchObject({state:'refused',closed_reason:'ai_stopped',receipt_kind:null});
  expect((await leaveRow(request)).status).toBe('pending');
  // Nothing of Leave and no record moved; the only new events are the switch's own audit, off and on again.
  expect({...await counts(),events:before.events}).toEqual(before);
  expect(await leaveEvents()).toBe(leaveBefore);
 });
});

describe('two real connections on a real Leave owner',()=>{
 /** Backends of this test database waiting on a lock they have not been granted. */
 async function untilWaiting(count:number):Promise<void>{
  for(let attempt=0;attempt<300;attempt++){
   const [row]=await owner.client<{n:number}[]>`select count(distinct pid)::int as n from pg_locks where not granted
    and database=(select oid from pg_database where datname=current_database())`;
   if(row.n>=count)return;
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  throw Error('expected '+count+' waiting backend(s)');
 }
 /** Holds the applicant's leave dependencies, as requestLeave takes them (Access shared, then the employment's lock). */
 async function holdDependencies(){
  const held=signal(),release=signal();
  const done=withTenant(hr.ctx,async tx=>{
   await lockAccessConfigurationTx(tx,b.tenantId);await lockLeaveDependenciesWaitTx(tx,b.tenantId,[applicant.employmentId]);
   held.resolve();await release.promise;
  });
  await held.promise;
  return {release:async()=>{release.resolve();await done;}};
 }
 const cardFor=async(day:string)=>cardOf(await runTool(await sessionOf(applicant),
  {name:'leave.apply',input:{employmentId:applicant.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:day,endDate:day}}));
 const confirmApply=(id:string,key:string)=>confirmContractChange(applicant.ctx,contract('leave.apply'),id,key,{reason:'Fictional concurrent day'});

 it('serialises a double submit on the leave dependencies: one leave request, and the second confirm reads the commit',async()=>{
  for(const [day,sameKey] of [[days[6],false],[days[7],true]] as const){
   const id=await cardFor(day),firstKey=randomUUID(),secondKey=sameKey?firstKey:randomUUID(),before=await counts();
   const hold=await holdDependencies();
   const first=confirmApply(id,firstKey),second=confirmApply(id,secondKey);
   try{await untilWaiting(2);}finally{await hold.release();}
   const results=await Promise.all([first,second]);
   const committed=results.filter(result=>result.outcome==='committed'&&!result.replayed);
   expect(committed,JSON.stringify(results)).toHaveLength(1);
   expect(results.find(result=>result!==committed[0]))
    .toMatchObject(sameKey?{outcome:'committed',replayed:true}:{outcome:'closed',record:{state:'committed'}});
   expect(Number((await counts()).requests)).toBe(Number(before.requests)+1);
  }
 },30_000);

 it('a stop during a confirm waits for that confirm, which commits; the next confirm is refused as ai_stopped and writes nothing',async()=>{
  // The next card withdraws a pending request: its preview covers that request only, so the first commit leaves it
  // current. (Another application by the same person would be stale instead, and stale is checked first: the
  // commit moves the balance that card showed.)
  const pending=await own(applicant,days[5],'Fictional day kept through the stop');
  const id=await cardFor(days[8]),next=cardOf(await runTool(await sessionOf(applicant),{name:'leave.cancel_own_request',input:{leaveRequestId:pending}}));
  const before=await counts();
  const hold=await holdDependencies();
  const confirming=confirmApply(id,randomUUID());
  let stopping:Promise<unknown>|undefined;
  try{
   // The confirm holds Access shared and waits on the dependencies; the stop then waits on Access, behind it.
   await untilWaiting(1);
   stopping=setMandateStopSwitch(hr.ctx,true,{reason:'Fictional stop during a confirm'});
   await untilWaiting(2);
  }finally{await hold.release();}
  try{
   expect(await confirming).toMatchObject({outcome:'committed'});
   await stopping;
   expect(Number((await counts()).requests)).toBe(Number(before.requests)+1);
   expect(await confirmContractChange(applicant.ctx,contract('leave.cancel_own_request'),next,randomUUID()))
    .toMatchObject({outcome:'refused',reason:'ai_stopped',recorded:true,record:{state:'refused'}});
   expect(await stored(next)).toMatchObject({state:'refused',closed_reason:'ai_stopped',receipt_kind:null});
   expect((await leaveRow(pending)).status).toBe('pending');
   expect(Number((await counts()).requests)).toBe(Number(before.requests)+1);
  }finally{await stopping?.catch(()=>undefined);await setMandateStopSwitch(hr.ctx,false);}
 },30_000);
});
