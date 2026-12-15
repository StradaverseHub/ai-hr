/** AI-native rebuild, slice S7 — no record id ever reaches an agent run's planner (ADR 2026-12-14, S7 addendum, section
 * 2). The real kind handler with the production factory (plannerRouter), the real Leave contracts, 9540's goal and a
 * fictional employee, every planner turn recorded (test/helpers/agent-run-recorder.ts):
 *
 *  - an application by the procedure planner: the balance read, the preview, the change carded; the grantor confirms
 *    the card and the woken run finishes;
 *  - a cancellation of the request that confirm made, carded;
 *  - a `model` run, its planner supplied to plannerRouter (a script standing in for the model): it reads the balance
 *    and previews the goal's type by the handle the reply gave it, then finishes.
 * Across all of them: the turns are the procedure's, in order; at least one reply named a record by handle and the
 * model's preview used it; nothing sent or answered matches RAW_ID_PATTERN; and no record of the fixture (people,
 * employments, the leave type, the request, the cards, the runs, the jobs, the mandate) appears in any form. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee,setReportingLine} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {toolByName,type ToolContract} from '../core/tool-contract';
import {confirmContractChange} from '../core/checkpoint/contract-path';
import {HANDLE_PATTERN,agentRunHandler,createAgent,grantAgentMandate,plannerRouter,runAgentResumeTick,type AgentPlanner,type PlannerDecision,
 type PlannerInput,type StoredGoal} from '../core/agent-run';
import {todayInKualaLumpur} from '../lib/hr-date';
import {AGENT_RUN_KIND,admitAgentRunWithGoal,driveJob,enableAgentSkill,installAgentRunKind} from './helpers/agent-run-fixture';
import {PlannerRecorder,expectNoRecordIds} from './helpers/agent-run-recorder';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

const SKILL='leave.apply_for_me';
let b:Base,group:SessionContext,agentId='';
let emp:Login;
let days:string[];

function weekdayAfter(after:string):string{
 const day=new Date(after+'T00:00:00Z');
 do{day.setUTCDate(day.getUTCDate()+1);}while([0,6].includes(day.getUTCDay()));
 return day.toISOString().slice(0,10);
}
type Login=Readonly<{employmentId:string;personId:string;userId:string;ctx:SessionContext}>;
async function login(name:string,role:'employee'|'hr_admin'):Promise<Login>{
 const hired=await hireEmployee(group,{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 const ctx={...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext;
 await grantAssistant(group,{appUserId:userId});
 return Object.freeze({employmentId:hired.employmentId,personId:hired.personId,userId,ctx});
}
const contract=(name:string):ToolContract=>{const found=toolByName(name);if(!found)throw Error('no contract named '+name);return found;};
async function stepsOf(runId:string){
 return owner.client<{tool:string;contract:string|null;state:string;answer:string|null}[]>`select tool,contract,state,answer from app.ai_agent_run_step
  where run_id=${runId}::uuid order by seq`;
}
async function cardsOf(runId:string){
 return owner.client<{id:string;state:string;contract:string}[]>`select id::text,state::text,contract from app.ai_change_review where run_id=${runId}::uuid
  order by created_at`;
}
async function runOf(runId:string){
 const [row]=await owner.client<{state:string;reason:string|null}[]>`select state,outcome_reason as reason from app.ai_agent_run where id=${runId}::uuid`;
 return row;
}
/** The woken run's job, admitted by the resume tick in the grantor's session, driven to the end. */
async function wake(runId:string,handler:ReturnType<typeof agentRunHandler>):Promise<string|null>{
 const tick=await runAgentResumeTick(owner.client,async due=>due.runId===runId&&due.grantorUserId===emp.userId?emp.ctx:null);
 expect(tick.admitted).toEqual([runId]);
 const [job]=await owner.client<{id:string}[]>`select id::text from public.bulk_job where kind=${AGENT_RUN_KIND} and input->>'runId'=${runId}
  and state in ('queued','preparing','running','finalizing') order by created_at desc limit 1`;
 return job?driveJob(job.id,[handler]):null;
}

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-change-review-storage-master-passphrase-12345');
 await migrateTestDb();
 await resetDb();
 b=await seedBase();
 group={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
 await setModule(b.tenantId,'assistant','active');
 const boss=await login('Fictional Scanned Line Manager','hr_admin');
 emp=await login('Fictional Scanned Applicant','employee');
 await setReportingLine(group,{subordinateEmploymentId:emp.employmentId,managerEmploymentId:boss.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
 days=[weekdayAfter(todayInKualaLumpur())];
 while(days.length<4)days.push(weekdayAfter(days[days.length-1]));
 for(const year of new Set(days.map(day=>day.slice(0,4))))await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId:emp.employmentId,
  leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'20',effectiveOn:year===todayInKualaLumpur().slice(0,4)?todayInKualaLumpur():year+'-01-01'});
 await installAgentRunKind();
 await enableAgentSkill(b,{runsPerDay:24,stepsPerRun:8,changesPerDay:20});
 agentId=await createAgent(group,'leave');
},180_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});

/** A stand-in for a model planner, as plannerRouter is given one: it reads the balance of the goal's employment, then
 * previews the goal by the type handle the balance reply carried for the goal's type, then finishes. */
function scriptedModel():AgentPlanner&{used:string[]}{
 const used:string[]=[];
 return {used,async next(input:PlannerInput):Promise<PlannerDecision>{
  const goal=input.goal,last=input.last;
  if(!last)return {tool:'read',name:'leave.balance',input:{employmentId:goal.employment}};
  if(last.tool!=='read'||!last.reply.ok)return {tool:'finish'};
  const rows=last.reply.output as readonly Readonly<Record<string,unknown>>[];
  const type=rows.map(row=>row.leaveTypeId).find(handle=>handle===goal.leaveType);
  if(typeof type!=='string')return {tool:'finish'};
  used.push(type);
  return {tool:'preview',name:'leave.preview_application',input:{employmentId:goal.employment,leaveTypeId:type,startDate:String(goal.startDate),
   endDate:String(goal.endDate)}};
 }};
}

describe('what an agent run\'s planner is sent',()=>{
 it('holds no record id across an application, its wake, a cancellation and a model planner\'s run, and names records by handle',async()=>{
  const recorder=new PlannerRecorder();
  const model=scriptedModel();
  const handler=agentRunHandler(recorder.factory(plannerRouter({modelPlannerFor:()=>model})));
  const mandateId=await grantAgentMandate(emp.ctx,{agentId,skill:SKILL,companyIds:[b.companyId],validUntil:new Date(Date.now()+7*86_400_000),
   notify:'each_action',limits:{changesPerDay:10,changesPerRun:3,runsPerDay:20,stepsPerRun:8}});
  const admit=(goal:StoredGoal,planner:'procedure'|'model'='procedure')=>admitAgentRunWithGoal(emp.ctx,{mandateId,companyId:b.companyId,skill:SKILL,
   trigger:'now',operationKey:randomUUID()},goal,planner);

  // 1. An application by the procedure: read, preview, the change carded; then the grantor confirms and the run wakes.
  const applied=await admit({intent:'apply',employmentId:emp.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:days[0],endDate:days[0]});
  expect(await driveJob(applied.jobId,[handler])).toBe('completed');
  expect((await stepsOf(applied.runId)).map(s=>[s.tool,s.contract,s.state,s.answer])).toEqual([['read','leave.balance','done',null],
   ['preview','leave.preview_application','done',null],['run','leave.apply','done','ask_me']]);
  const [card]=await cardsOf(applied.runId);
  expect(card).toMatchObject({state:'prepared',contract:'leave.apply'});
  expect(await runOf(applied.runId)).toEqual({state:'awaiting_human',reason:null});
  expect(await confirmContractChange(emp.ctx,contract('leave.apply'),card.id,randomUUID(),{reason:'Fictional scanned day'})).toMatchObject({outcome:'committed'});
  expect(await wake(applied.runId,handler)).toBe('completed');
  expect(await runOf(applied.runId)).toEqual({state:'completed',reason:null});
  const [request]=await owner.client<{id:string}[]>`select id::text from public.leave_request where employment_id=${emp.employmentId}::uuid
   and start_date=${days[0]}::date and status='pending'`;
  expect(request?.id).toMatch(/^[0-9a-f-]{36}$/);

  // 2. A cancellation of that request: carded.
  const cancelled=await admit({intent:'cancel',employmentId:emp.employmentId,leaveRequestId:request.id});
  expect(await driveJob(cancelled.jobId,[handler])).toBe('completed');
  const [cancelCard]=await cardsOf(cancelled.runId);
  expect(cancelCard).toMatchObject({state:'prepared',contract:'leave.cancel_own_request'});

  // 3. A model run: the balance, then a preview naming the type by the handle the reply carried.
  const modelled=await admit({intent:'apply',employmentId:emp.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:days[1],endDate:days[1]},'model');
  expect(await driveJob(modelled.jobId,[handler])).toBe('completed');
  expect((await stepsOf(modelled.runId)).map(s=>[s.tool,s.state])).toEqual([['read','done'],['preview','done']]);
  expect(await runOf(modelled.runId)).toEqual({state:'completed',reason:null});
  expect(model.used).toHaveLength(1);
  expect(model.used[0]).toMatch(HANDLE_PATTERN);

  // The turns, in order: the procedure's three and its finish after the wake, the cancellation, the model's three.
  expect(recorder.turns.map(turn=>turn.decision?.tool??'thrown')).toEqual(['read','preview','run','finish','run','read','preview','finish']);
  expect(recorder.turns[3].input.resumed).toMatchObject({state:'committed'});
  // Each run's goal names its records by handle, the employment first.
  for(const turn of recorder.turns){
   expect(turn.input.goal.employment).toMatch(HANDLE_PATTERN);
   expect(turn.input.goal.employment.startsWith('H1-')).toBe(true);
  }
  // The scan, against the fixture's own records and every run, job, card and request of this test.
  const ids=[b.tenantId,b.companyId,b.annualLeaveTypeId,b.adminUserId,emp.employmentId,emp.personId,emp.userId,agentId,mandateId,request.id,card.id,
   cancelCard.id,applied.runId,applied.jobId,cancelled.runId,cancelled.jobId,modelled.runId,modelled.jobId];
  const jobs=await owner.client<{id:string}[]>`select id::text from public.bulk_job where kind=${AGENT_RUN_KIND}`;
  expect(jobs.length).toBeGreaterThanOrEqual(4);
  expectNoRecordIds(recorder,{ids:[...ids,...jobs.map(job=>job.id)]});
  expect(recorder.replyHandles()).toContain(model.used[0]);
 });
});
