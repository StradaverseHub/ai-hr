/** AI-native rebuild, slice S7 — the runner's refusals of a planner's step and how a run ends (ADR 2026-12-14, S7 addendum,
 * sections 1 to 3, and section 14, revisions 7 and 9). The real kind handler, 9540's goal, the real Leave contracts and
 * fictional people in a two-company group; scripted planners that name records by the handles their input gave them.
 *
 *  1. A record id (even the grantor's own) ends the run `raw_id`, in a step or a finish. Another kind's handle is
 *     `wrong_handle`, one never issued or another run's `unknown_handle`, a placeholder handed back `placeholder`: each
 *     a refused step, and two in a row end the run.
 *  2. An earlier unit's handle, used after the run's wake, is `stale_handle`.
 *  3. The goal fence: other dates, a cancellation's run applying (whatever the dates) and a half-day goal's step that
 *     leaves durationType out are `off_goal`, and the run ends.
 *  4. A finish after a refused step ends the run refused with that step's code: the runner's, or the owner's when the
 *     change's own preview refused it at prepare (no card waits).
 *  5. Each way a card ends: confirmed `completed`, declined `completed declined`, expired `completed expired`, refused
 *     at confirm `refused` with the card's closed reason.
 *  6. A leave type marked sensitive, and a strict company: the procedure applies by the type's handle and the planner
 *     never reads the type's name.
 *  7. The two-company grantor names company B no way: the goal cannot name B's employment or request (9540 refuses the
 *     put, and the run with no goal fails closed), a run in B is not admitted, and B's ids in a step are `raw_id`.
 *  8. What a planner throws: a model run with no reviewed model planner `planner_unreviewed`, unavailable
 *     `planner_unavailable`, refused for spend `spend_limit`, a factory that gives none `planner_unavailable`; a
 *     decision the runner cannot read is refused in memory (`invalid_plan`, two in a row end the run); no goal at all
 *     `goal_missing`. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee,setReportingLine} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {requestLeave} from '../packs/leave/service';
import {toolByName,type ToolContract} from '../core/tool-contract';
import {confirmContractChange} from '../core/checkpoint/contract-path';
import {declineChange} from '../core/checkpoint/path';
import {AgentRunAdmissionError,PlannerInvalid,PlannerRefused,PlannerUnavailable,admitAgentRun,agentRunHandler,createAgent,grantAgentMandate,plannerRouter,
 runAgentResumeTick,type AgentPlanner,type AgentPlannerFactory,type PlannerDecision,type PlannerGoalView,type PlannerInput,type PlannerKind,
 type StoredGoal} from '../core/agent-run';
import {setAiStrictDisclosure} from '../core/ai-sensitivity';
import {HARNESS_SPEC} from '../core/harness/spec';
import {runAiRetentionTick} from '../scripts/ai-retention-runner';
import {ledgerYears,leaveYearWeekdays} from './helpers/leave-year-days';
import {AGENT_RUN_KIND,admitAgentRunWithGoal,driveJob,enableAgentSkill,installAgentRunKind,putAgentRunGoal} from './helpers/agent-run-fixture';
import {PlannerRecorder,expectNoRecordIds} from './helpers/agent-run-recorder';
import {ageReview} from './helpers/checkpoint-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

const SKILL='leave.apply_for_me';
type Login=Readonly<{employmentId:string;personId:string;userId:string;ctx:SessionContext}>;
let b:Base,group:SessionContext,companyB='',deptB='',agentId='';
let ann:Login,cid:Login,dual:Login,inB='',pendingB='';
const mandates=new Map<string,string>();
let days:string[];
let dayCursor=2;
/** days[0] and days[1] are kept for the requests this file files (in today's leave year); goals take the rest. */
const nextDay=()=>{const day=days[dayCursor++];if(!day)throw Error('The fixture has no weekday left: raise leaveYearWeekdays.');return day;};
const TEXT=new RegExp('^'+HARNESS_SPEC.disclosure.textPlaceholder.replace(/[{}]/g,'\\$&').replace('#','\\d+')+'$');

const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
const pgCode=(error:unknown):string|null=>{
 const e=error as {code?:unknown;cause?:{code?:unknown}}|null;
 return typeof e?.code==='string'?e.code:typeof e?.cause?.code==='string'?e.cause.code:null;
};
async function login(name:string,role:'employee'|'hr_admin',companyId:string,departmentId:string):Promise<Login>{
 const hired=await hireEmployee(group,{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId,departmentId,employmentType:'full_time',
  hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 const ctx={...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext;
 await grantAssistant(group,{appUserId:userId});
 return Object.freeze({employmentId:hired.employmentId,personId:hired.personId,userId,ctx});
}
async function accrue(employmentId:string,amount='20'):Promise<void>{
 for(const {effectiveOn} of ledgerYears(days))await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId,
  leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:amount,effectiveOn});
}

/** A scripted planner: each turn is a function of the planner's input (and every input so far); then "finish". */
type Turn=(input:PlannerInput,inputs:readonly PlannerInput[])=>PlannerDecision|Promise<PlannerDecision>;
type Scripted=AgentPlanner&{inputs:PlannerInput[]};
function scripted(turns:readonly Turn[]):Scripted{
 const inputs:PlannerInput[]=[];
 return {inputs,async next(input){inputs.push(input);const turn=turns[inputs.length-1];return turn?turn(input,inputs):{tool:'finish'};}};
}
const thrower=(error:Error):AgentPlanner=>({async next(){throw error;}});
const balance=(employmentId:unknown):PlannerDecision=>({tool:'read',name:'leave.balance',input:{employmentId}});
const previewOf=(input:Record<string,unknown>):PlannerDecision=>({tool:'preview',name:'leave.preview_application',input});
const change=(name:string,input:Record<string,unknown>):PlannerDecision=>({tool:'run',name,input});
/** The goal's application, by its handles, with some parts replaced. */
const applicationOf=(goal:PlannerGoalView,over:Record<string,unknown>={})=>({employmentId:goal.employment,leaveTypeId:goal.leaveType,startDate:goal.startDate,
 endDate:goal.endDate,...(goal.durationType?{durationType:goal.durationType}:{}),...over});
const applyGoal=(who:Login,day:string,over:Partial<StoredGoal>={}):StoredGoal=>
 ({intent:'apply',employmentId:who.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:day,endDate:day,...over});
/** The annual type's handle in the balance reply the planner just read. */
function annualHandle(input:PlannerInput):string{
 const last=input.last;
 if(!last||last.tool!=='read'||!last.reply.ok)throw Error('the planner read no balance');
 const row=(last.reply.output as readonly Readonly<Record<string,unknown>>[]).find(item=>item.annualLeave===true);
 if(typeof row?.leaveTypeId!=='string')throw Error('no annual row');
 return row.leaveTypeId;
}
async function stepsOf(runId:string){
 return owner.client<{tool:string;state:string;answer:string|null;reason:string|null}[]>`select tool,state,answer,reason from app.ai_agent_run_step
  where run_id=${runId}::uuid order by seq`;
}
async function cardsOf(runId:string){
 return owner.client<{id:string;state:string;closed_reason:string|null;contract:string}[]>`select id::text,state::text,closed_reason::text,contract
  from app.ai_change_review where run_id=${runId}::uuid order by created_at`;
}
async function runOf(runId:string){
 const [row]=await owner.client<{state:string;reason:string|null}[]>`select state,outcome_reason as reason from app.ai_agent_run where id=${runId}::uuid`;
 return row;
}
async function leaveRequests():Promise<number>{
 const [row]=await owner.client<{n:number}[]>`select count(*)::int as n from public.leave_request where tenant_id=${b.tenantId}::uuid`;
 return row.n;
}
/** Admits a run of `who`'s mandate with `goal` (none: admitted with no goal) and drives its job to the end. */
async function start(who:Login,goal:StoredGoal|null,planner:AgentPlanner|AgentPlannerFactory,kind:PlannerKind='procedure'){
 const admission={mandateId:String(mandates.get(who.userId)),companyId:b.companyId,skill:SKILL,trigger:'now' as const,operationKey:randomUUID()};
 const admitted=goal?await admitAgentRunWithGoal(who.ctx,admission,goal,kind):await admitAgentRun(who.ctx,admission);
 const jobState=await driveJob(admitted.jobId,[agentRunHandler(planner)]);
 return {...admitted,jobState,run:await runOf(admitted.runId),steps:await stepsOf(admitted.runId)};
}
const stepCodes=(steps:readonly {tool:string;state:string;reason:string|null}[])=>steps.map(step=>[step.tool,step.state,step.reason]);
/** The resume tick in `who`'s session for `runId` alone (no other run is due here), then the woken run's job. */
async function wake(who:Login,runId:string,planner:AgentPlanner|AgentPlannerFactory):Promise<string|null>{
 const tick=await runAgentResumeTick(owner.client,async due=>due.runId===runId&&due.grantorUserId===who.userId?who.ctx:null);
 expect(tick.admitted).toEqual([runId]);
 const [job]=await owner.client<{id:string}[]>`select id::text from public.bulk_job where kind=${AGENT_RUN_KIND} and input->>'runId'=${runId}
  and state in ('queued','preparing','running','finalizing') order by created_at desc limit 1`;
 return job?driveJob(job.id,[agentRunHandler(planner)]):null;
}

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-change-review-storage-master-passphrase-12345');
 await migrateTestDb();
 await resetDb();
 b=await seedBase();
 group={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
 await setModule(b.tenantId,'assistant','active');
 const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Handle Other Sdn Bhd'}).returning({id:schema.company.id});
 companyB=other.id;
 const [dept]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:companyB,name:'Fictional Handle Other Finance'})
  .returning({id:schema.department.id});
 deptB=dept.id;
 // Weekdays of today's leave year through the HR date owner (./helpers/leave-year-days): an ordinary employee applies
 // only there. Two kept for requests, then one for each nextDay() of the file (24 today), with room for more.
 days=leaveYearWeekdays(32);
 const boss=await login('Fictional Handle Line Manager','hr_admin',b.companyId,b.deptA);
 ann=await login('Fictional Handle Applicant','employee',b.companyId,b.deptA);
 cid=await login('Fictional Handle Card Holder','employee',b.companyId,b.deptA);
 dual=await login('Fictional Handle Employed Twice','employee',b.companyId,b.deptA);
 for(const who of [ann,cid,dual]){
  await setReportingLine(group,{subordinateEmploymentId:who.employmentId,managerEmploymentId:boss.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
  await accrue(who.employmentId);
 }
 const second=await hireEmployee(group,{person:{id:dual.personId},companyId:companyB,departmentId:deptB,employmentType:'part_time',hiredOn:'2020-01-01'});
 inB=second.employmentId;
 await accrue(inB,'500');
 const [request]=await owner.db.insert(schema.leaveRequest).values({tenantId:b.tenantId,employmentId:inB,leaveTypeId:b.annualLeaveTypeId,startDate:days[0],
  endDate:days[0],days:'1.00',status:'pending'}).returning({id:schema.leaveRequest.id});
 pendingB=request.id;
 await installAgentRunKind();
 await enableAgentSkill(b,{runsPerDay:24,stepsPerRun:8,changesPerDay:20});
 agentId=await createAgent(group,'leave');
 // One mandate each, granted once (a grant revokes the grantor's previous one, 9540).
 for(const who of [ann,cid,dual])mandates.set(who.userId,await grantAgentMandate(who.ctx,{agentId,skill:SKILL,companyIds:[b.companyId],
  validUntil:new Date(Date.now()+7*86_400_000),notify:'each_action',limits:{changesPerDay:10,changesPerRun:3,runsPerDay:20,stepsPerRun:8}}));
},180_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});

describe('a planner\'s step, refused by the runner',()=>{
 it('refuses a record id, another kind\'s handle, one never issued, another run\'s and a placeholder; two in a row end the run',async()=>{
  // A record id, even the grantor's own employment's: the run ends at once.
  const own=scripted([()=>balance(ann.employmentId)]);
  const raw=await start(ann,applyGoal(ann,nextDay()),own);
  expect(raw.run).toEqual({state:'refused',reason:'raw_id'});
  expect(stepCodes(raw.steps)).toEqual([['read','refused','raw_id']]);
  expect(own.inputs).toHaveLength(1);
  // In a finish too: nothing is recorded.
  const finishing=scripted([()=>({tool:'finish',note:ann.employmentId}) as unknown as PlannerDecision]);
  const rawFinish=await start(ann,applyGoal(ann,nextDay()),finishing);
  expect(rawFinish.run).toEqual({state:'refused',reason:'raw_id'});
  expect(rawFinish.steps).toEqual([]);
  // Another kind's handle, then one this unit never issued: two refused steps in a row end the run.
  const two=scripted([input=>balance(input.goal.leaveType),input=>balance('H9-'+input.goal.employment.split('-')[1])]);
  const twice=await start(ann,applyGoal(ann,nextDay()),two);
  expect(stepCodes(twice.steps)).toEqual([['read','refused','wrong_handle'],['read','refused','unknown_handle']]);
  expect(twice.run).toEqual({state:'refused',reason:'unknown_handle'});
  expect(two.inputs).toHaveLength(2);
  expect(two.inputs[1].last).toEqual({tool:'refused',name:'leave.balance',refused:'wrong_handle'});
  // Another run's handle is no handle here.
  const foreign=own.inputs[0].goal.employment;
  const borrowing=scripted([()=>balance(foreign)]);
  const borrowed=await start(ann,applyGoal(ann,nextDay()),borrowing);
  expect(borrowing.inputs[0].goal.employment).not.toBe(foreign);
  expect(stepCodes(borrowed.steps)).toEqual([['read','refused','unknown_handle']]);
  expect(borrowed.run).toEqual({state:'refused',reason:'unknown_handle'});
  // A placeholder handed back as the type: refused before any owner reads it.
  const placeholder=scripted([input=>previewOf(applicationOf(input.goal,{leaveTypeId:'{{T1}}'}))]);
  const held=await start(ann,applyGoal(ann,nextDay()),placeholder);
  expect(stepCodes(held.steps)).toEqual([['preview','refused','placeholder']]);
  expect(held.run).toEqual({state:'refused',reason:'placeholder'});
  for(const done of [raw,rawFinish,twice,borrowed,held])expect(await cardsOf(done.runId)).toEqual([]);
 });
 it('refuses an earlier unit\'s handle as stale after the run\'s wake',async()=>{
  const p=scripted([input=>change('leave.apply',applicationOf(input.goal)),(input,inputs)=>balance(inputs[0].goal.employment)]);
  const first=await start(ann,applyGoal(ann,nextDay()),p);
  expect(first.run).toEqual({state:'awaiting_human',reason:null});
  const [card]=await cardsOf(first.runId);
  expect(card).toMatchObject({state:'prepared',contract:'leave.apply'});
  expect(await declineChange(ann.ctx,card.id)).toMatchObject({outcome:'closed'});
  expect(await wake(ann,first.runId,p)).toBe('completed');
  expect(p.inputs).toHaveLength(3);
  expect(p.inputs[1].resumed).toMatchObject({state:'declined'});
  // The woken unit's handles carry another tag.
  expect(p.inputs[1].goal.employment).not.toBe(p.inputs[0].goal.employment);
  expect((await stepsOf(first.runId)).map(step=>[step.tool,step.state,step.answer,step.reason])).toEqual([['run','done','ask_me',null],
   ['read','refused',null,'stale_handle']]);
  // A woken run ends from its card, whatever the planner did after.
  expect(await runOf(first.runId)).toEqual({state:'completed',reason:'declined'});
 });
});

describe('the goal fence',()=>{
 it('ends a run whose step leaves the goal: other dates, a cancellation\'s run applying, a half day left out',async()=>{
  const day=nextDay(),other=nextDay();
  const dates=scripted([input=>previewOf(applicationOf(input.goal,{startDate:other,endDate:other}))]);
  const moved=await start(ann,applyGoal(ann,day),dates);
  expect(stepCodes(moved.steps)).toEqual([['preview','refused','off_goal']]);
  expect(moved.run).toEqual({state:'refused',reason:'off_goal'});
  expect(dates.inputs).toHaveLength(1);
  // A cancellation's run: it may read its own balance (for a type handle), but applying is off the goal, any dates.
  const {leaveRequestId}=await requestLeave(ann.ctx,{employmentId:ann.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:days[0],endDate:days[0],
   durationType:'full_day'});
  const before=await leaveRequests();
  for(const [startDate,endDate] of [[days[0],days[0]],[other,other]]){
   const applying=scripted([input=>balance(input.goal.employment),input=>change('leave.apply',{employmentId:input.goal.employment,
    leaveTypeId:annualHandle(input),startDate,endDate})]);
   const cancelRun=await start(ann,{intent:'cancel',employmentId:ann.employmentId,leaveRequestId},applying);
   expect(applying.inputs[0].goal).toMatchObject({intent:'cancel'});
   expect(stepCodes(cancelRun.steps)).toEqual([['read','done',null],['run','refused','off_goal']]);
   expect(cancelRun.run).toEqual({state:'refused',reason:'off_goal'});
   expect(await cardsOf(cancelRun.runId)).toEqual([]);
  }
  expect(await leaveRequests()).toBe(before);
  // A half-day goal whose preview leaves durationType out: the owner would read a full day.
  const half=scripted([input=>previewOf({employmentId:input.goal.employment,leaveTypeId:input.goal.leaveType,startDate:input.goal.startDate,
   endDate:input.goal.endDate})]);
  const halfRun=await start(ann,applyGoal(ann,nextDay(),{durationType:'half_day_am'}),half);
  expect(half.inputs[0].goal.durationType).toBe('half_day_am');
  expect(stepCodes(halfRun.steps)).toEqual([['preview','refused','off_goal']]);
  expect(halfRun.run).toEqual({state:'refused',reason:'off_goal'});
 });
});

describe('how a run ends',()=>{
 it('a finish after a refused step is refused with that step\'s code: the runner\'s, or the owner\'s at prepare',async()=>{
  const p=scripted([input=>previewOf(applicationOf(input.goal,{employmentId:input.goal.leaveType}))]);
  const wrong=await start(ann,applyGoal(ann,nextDay()),p);
  expect(stepCodes(wrong.steps)).toEqual([['preview','refused','wrong_handle']]);
  expect(p.inputs).toHaveLength(2);
  expect(wrong.run).toEqual({state:'refused',reason:'wrong_handle'});
  // A type that needs a document: the change's own preview refuses it at prepare ("use the Leave page"). The step keeps
  // the owner's code, the procedure finishes, and the run ends with it; no card waits and nothing is written.
  const before=await leaveRequests();
  await owner.client`update public.leave_type set requires_document=true where id=${b.annualLeaveTypeId}::uuid`;
  try{
   const owned=await start(ann,applyGoal(ann,nextDay()),plannerRouter({}));
   expect(owned.steps.map(step=>[step.tool,step.state,step.answer,step.reason])).toEqual([['read','done',null,null],['preview','done',null,null],
    ['run','refused','refuse','use_leave_page']]);
   expect(owned.run).toEqual({state:'refused',reason:'use_leave_page'});
   expect((await cardsOf(owned.runId)).filter(card=>card.state==='prepared')).toEqual([]);
  }finally{await owner.client`update public.leave_type set requires_document=false where id=${b.annualLeaveTypeId}::uuid`;}
  expect(await leaveRequests()).toBe(before);
 });
 it('a woken run ends from how its card ended: confirmed, declined, expired, refused at confirm',async()=>{
  const recorder=new PlannerRecorder(),router=recorder.factory(plannerRouter({}));
  async function carded(day:string){
   const done=await start(cid,applyGoal(cid,day),router);
   expect(done.steps.map(step=>[step.tool,step.state,step.answer])).toEqual([['read','done',null],['preview','done',null],['run','done','ask_me']]);
   expect(done.run).toEqual({state:'awaiting_human',reason:null});
   const [card]=await cardsOf(done.runId);
   expect(card).toMatchObject({state:'prepared',contract:'leave.apply'});
   return {runId:done.runId,cardId:card.id};
  }
  /** Wakes the run, and returns how its card ended, what the planner read of it, and how the run ended. */
  async function ended(runId:string,cardId:string){
   expect(await wake(cid,runId,router)).toBe('completed');
   const [card]=(await cardsOf(runId)).filter(row=>row.id===cardId);
   return {card:card.state,closed:card.closed_reason,resumed:recorder.turns.at(-1)?.input.resumed?.state,run:await runOf(runId)};
  }
  const confirmed=await carded(days[1]);
  expect(await confirmContractChange(cid.ctx,contract('leave.apply'),confirmed.cardId,randomUUID(),{reason:'Fictional confirmed day'}))
   .toMatchObject({outcome:'committed'});
  expect(await ended(confirmed.runId,confirmed.cardId)).toEqual({card:'committed',closed:null,resumed:'committed',run:{state:'completed',reason:null}});
  const declined=await carded(nextDay());
  expect(await declineChange(cid.ctx,declined.cardId)).toMatchObject({outcome:'closed'});
  expect(await ended(declined.runId,declined.cardId)).toEqual({card:'declined',closed:null,resumed:'declined',run:{state:'completed',reason:'declined'}});
  const expired=await carded(nextDay());
  await ageReview(expired.cardId);
  await runAiRetentionTick(owner);
  expect(await ended(expired.runId,expired.cardId)).toMatchObject({card:'expired',resumed:'expired',run:{state:'completed',reason:'expired'}});
  // Refused at confirm: the type now needs a document, so the owner refuses the change the card holds.
  const refused=await carded(nextDay());
  await owner.client`update public.leave_type set requires_document=true where id=${b.annualLeaveTypeId}::uuid`;
  let answer:unknown=null;
  try{answer=await confirmContractChange(cid.ctx,contract('leave.apply'),refused.cardId,randomUUID(),{reason:'Fictional refused day'});}
  finally{await owner.client`update public.leave_type set requires_document=false where id=${b.annualLeaveTypeId}::uuid`;}
  expect(answer).toMatchObject({outcome:'refused'});
  const last=await ended(refused.runId,refused.cardId);
  expect(last.card).toBe('refused');
  expect(last.closed).toMatch(/^[a-z][a-z_]+$/);
  expect(last).toEqual({card:'refused',closed:last.closed,resumed:'refused',run:{state:'refused',reason:last.closed}});
  // Each run: the procedure's three steps, then its finish once woken.
  expect(recorder.turns.map(turn=>turn.decision?.tool)).toEqual(['read','preview','run','finish','read','preview','run','finish',
   'read','preview','run','finish','read','preview','run','finish']);
 });
 it('a sensitive leave type and a strict company: the procedure applies by the type\'s handle, and the planner never reads its name',async()=>{
  for(const setting of ['sensitive','strict'] as const){
   if(setting==='sensitive')await owner.client`update public.leave_type set ai_sensitive=true where id=${b.annualLeaveTypeId}::uuid`;
   else await setAiStrictDisclosure(group,b.companyId,true);
   try{
    const recorder=new PlannerRecorder();
    const done=await start(cid,applyGoal(cid,nextDay()),recorder.factory(plannerRouter({})));
    expect(done.steps.map(step=>[step.tool,step.state,step.answer]),setting).toEqual([['read','done',null],['preview','done',null],['run','done','ask_me']]);
    expect(done.run,setting).toEqual({state:'awaiting_human',reason:null});
    expect(recorder.turns).toHaveLength(3);
    const read=recorder.turns[1].input;
    const last=read.last;
    if(!last||last.tool!=='read'||!last.reply.ok)throw Error('the planner read no balance');
    const annual=(last.reply.output as readonly Readonly<Record<string,unknown>>[]).filter(row=>row.annualLeave===true);
    expect(annual).toHaveLength(1);
    expect(annual[0].leaveType,setting).toMatch(TEXT);
    expect(annual[0].leaveTypeId,setting).toBe(read.goal.leaveType);
    expect(recorder.turns.map(turn=>turn.sent).join('\n'),setting).not.toContain('Annual Leave');
    expectNoRecordIds(recorder,{ids:[cid.employmentId,cid.personId,b.annualLeaveTypeId,b.companyId,done.runId]});
   }finally{
    if(setting==='sensitive')await owner.client`update public.leave_type set ai_sensitive=false where id=${b.annualLeaveTypeId}::uuid`;
    else await setAiStrictDisclosure(group,b.companyId,false);
   }
  }
 });
});

describe('a grantor employed in both companies',()=>{
 it('names company B no way: not in the goal, not for a run in B, not by id in a step',async()=>{
  const admission={mandateId:String(mandates.get(dual.userId)),companyId:b.companyId,skill:SKILL,trigger:'now' as const};
  const goals:[string,StoredGoal][]=[
   ['B\'s employment',{intent:'apply',employmentId:inB,leaveTypeId:b.annualLeaveTypeId,startDate:days[2],endDate:days[2]}],
   ['B\'s request with A\'s employment',{intent:'cancel',employmentId:dual.employmentId,leaveRequestId:pendingB}],
   ['B\'s request with B\'s employment',{intent:'cancel',employmentId:inB,leaveRequestId:pendingB}],
  ];
  expect(goals).toHaveLength(3);
  for(const [label,goal] of goals){
   // Written with the admission (the start service's way): refused, and the admission with it. No run, no job.
   const key=randomUUID();
   await expect(admitAgentRunWithGoal(dual.ctx,{...admission,operationKey:key},goal),label).rejects.toBeInstanceOf(AgentRunAdmissionError);
   const [left]=await owner.client<{runs:number;jobs:number}[]>`select (select count(*)::int from app.ai_agent_run where operation_key=${key}::uuid) as runs,
    (select count(*)::int from public.bulk_job where kind=${AGENT_RUN_KIND} and operation_key=${key}::uuid) as jobs`;
   expect(left,label).toEqual({runs:0,jobs:0});
   // Written after it, in a transaction of its own: refused, and the run has no goal.
   const admitted=await admitAgentRun(dual.ctx,{...admission,operationKey:randomUUID()});
   const put=await putAgentRunGoal(dual.ctx,admitted.runId,goal).then(()=>'written',(error:unknown)=>pgCode(error));
   expect(put,label).toBe('42501');
   // With no goal the run fails closed at its first unit, before its planner is asked anything.
   const never=scripted([()=>{throw Error('a run with no goal never plans');}]);
   await driveJob(admitted.jobId,[agentRunHandler(never)]);
   expect(await runOf(admitted.runId),label).toEqual({state:'failed',reason:'goal_missing'});
   expect(never.inputs).toEqual([]);
   expect(await stepsOf(admitted.runId)).toEqual([]);
  }
  // A run in company B: the mandate covers company A only.
  await expect(admitAgentRun(dual.ctx,{...admission,companyId:companyB,operationKey:randomUUID()})).rejects.toBeInstanceOf(AgentRunAdmissionError);
  // B's records named by id in a step: refused before the subject check, any owner or a card.
  const before=await leaveRequests();
  for(const decision of [balance(inB),change('leave.cancel_own_request',{leaveRequestId:pendingB})]){
   const done=await start(dual,applyGoal(dual,nextDay()),scripted([()=>decision]));
   expect(done.run,JSON.stringify(decision)).toEqual({state:'refused',reason:'raw_id'});
   expect(done.steps.map(step=>[step.state,step.reason])).toEqual([['refused','raw_id']]);
   expect(await cardsOf(done.runId)).toEqual([]);
  }
  expect(await leaveRequests()).toBe(before);
  const [kept]=await owner.client<{status:string}[]>`select status::text as status from public.leave_request where id=${pendingB}::uuid`;
  expect(kept.status).toBe('pending');
 });
});

describe('what a planner throws, and a run with no goal',()=>{
 it('maps each to how the run ends, before any step',async()=>{
  const cases:[string,StoredGoal|null,PlannerKind,AgentPlanner|AgentPlannerFactory,Readonly<{state:string;reason:string}>][]=[
   ['a model run with no reviewed model planner',applyGoal(cid,nextDay()),'model',plannerRouter({}),{state:'refused',reason:'planner_unreviewed'}],
   ['the planner unavailable',applyGoal(cid,nextDay()),'procedure',thrower(new PlannerUnavailable()),{state:'failed',reason:'planner_unavailable'}],
   ['the planner refused for spend',applyGoal(cid,nextDay()),'procedure',thrower(new PlannerRefused('spend_limit')),{state:'refused',reason:'spend_limit'}],
   ['a factory that gives no planner',applyGoal(cid,nextDay()),'procedure',()=>{throw new PlannerInvalid();},{state:'failed',reason:'planner_unavailable'}],
   ['no goal',null,'procedure',plannerRouter({}),{state:'failed',reason:'goal_missing'}],
  ];
  expect(cases).toHaveLength(5);
  for(const [label,goal,kind,planner,expected] of cases){
   const done=await start(cid,goal,planner,kind);
   expect(done.run,label).toEqual(expected);
   expect(done.steps,label).toEqual([]);
  }
 });
 it('refuses a decision it cannot read in memory: two in a row end the run, one then a good step does not',async()=>{
  const invalid=scripted([()=>{throw new PlannerInvalid();},()=>({tool:'delete'}) as unknown as PlannerDecision]);
  const twice=await start(cid,applyGoal(cid,nextDay()),invalid);
  expect(twice.run).toEqual({state:'refused',reason:'invalid_plan'});
  expect(twice.steps).toEqual([]);
  expect(invalid.inputs).toHaveLength(2);
  expect(invalid.inputs[1].last).toEqual({tool:'refused',name:null,refused:'invalid_plan'});
  const once=scripted([()=>({tool:'read'}) as unknown as PlannerDecision,input=>balance(input.goal.employment)]);
  const recovered=await start(cid,applyGoal(cid,nextDay()),once);
  expect(stepCodes(recovered.steps)).toEqual([['read','done',null]]);
  expect(recovered.run).toEqual({state:'completed',reason:null});
  expect(once.inputs).toHaveLength(3);
 });
});
