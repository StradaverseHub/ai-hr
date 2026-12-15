/** AI-native rebuild, slice S7 — Run now for the Leave helper (core/agent-run/start.ts; S7 brief item 3), against the real
 * admission and goal definers (9520, 9540). Fictional people in a two-company group. The grantor is employed in both
 * companies, under different employment categories; a leave type is eligible only to company B's category.
 *  1. The form's options in each company are that company's employment's own: the leave types its balance offers (the
 *     company B type only in B) and its own pending requests (never B's in A, never a colleague's). Nobody else may
 *     read them through the grantor's mandate, and a company outside the mandate is refused.
 *  2. Run now refuses, before anything is admitted: a malformed ask; company B's leave type or pending request in
 *     company A; a colleague's request; a request that is not pending; another person using the grantor's mandate.
 *  3. Run now admits the run and writes its goal in one transaction: the goal names the company's own employment and
 *     the planner is 'procedure'. The read budget is counted.
 *  4. A double submit (the same operation key, at once and again later) gives one run, one job and one goal.
 *  5. The AI helpers page's Run now (the S7 UI): the form action draws the owner's options with a fresh operation key per
 *     drawing and adds no statement to the owner's read; Run now adds only its AI Centre access check to the owner's
 *     admission, starts one run per drawing with the form's goal, and refuses before admitting anything that is not the
 *     person's. A malformed ask sends no statement. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

// The actions read the browser's session through lib/session: the test names it.
const browser=vi.hoisted(()=>({ctx:undefined as unknown}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>browser.ctx,getBrowserCommandSession:async()=>browser.ctx}));
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {AgentRunStartError,createAgent,grantAgentMandate,leaveSkillFormOptions,startLeaveSkillRun,type LeaveSkillRunRequest} from '../core/agent-run';
import {ledgerYears,leaveYearWeekdays} from './helpers/leave-year-days';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {enableAgentSkill,installAgentRunKind} from './helpers/agent-run-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {agentHelperRunFormAction,startAgentHelperRunAction,type HelperRunInput} from '../app/assistant/helpers/actions';

type Login=Readonly<{employmentId:string;personId:string;userId:string;ctx:SessionContext}>;
const LIMITS={changesPerDay:10,changesPerRun:3,runsPerDay:20,stepsPerRun:8};
const B_ONLY='Fictional Company B Category Leave';
let b:Base,group:SessionContext,companyB:string,deptB:string,companyC:string;
let dual:Login,colleague:Login,inB='',bOnlyType='',mandateId='';
let ownPending='',ownApproved='',pendingInB='',colleaguePending='';
let days:string[];

async function login(name:string):Promise<Login>{
 const hired=await hireEmployee(group,{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 const ctx={...await entitledCtx(b,['employee']),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
 await grantAssistant(group,{appUserId:userId});
 return Object.freeze({employmentId:hired.employmentId,personId:hired.personId,userId,ctx});
}
async function pendingRow(employmentId:string,day:string,status:'pending'|'approved'='pending'):Promise<string>{
 const [row]=await owner.db.insert(schema.leaveRequest).values({tenantId:b.tenantId,employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:day,
  endDate:day,days:'1.00',status}).returning({id:schema.leaveRequest.id});
 return row.id;
}
const fail=(promise:Promise<unknown>)=>promise.then(()=>'admitted',(error:unknown)=>error instanceof AgentRunStartError?error.code:'other:'+String(error));
const apply=(over:Partial<LeaveSkillRunRequest>={}):LeaveSkillRunRequest=>({mandateId,companyId:b.companyId,intent:'apply',
 leaveTypeId:b.annualLeaveTypeId,startDate:days[0],endDate:days[0],operationKey:randomUUID(),...over});
const cancel=(leaveRequestId:string,over:Partial<LeaveSkillRunRequest>={}):LeaveSkillRunRequest=>({mandateId,companyId:b.companyId,intent:'cancel',
 leaveRequestId,operationKey:randomUUID(),...over});
async function runsOf(id:string){
 return owner.client<{id:string;state:string;company_id:string;subject:string|null;operation_key:string}[]>`select id::text,state,company_id::text,
  subject_employment_id::text as subject,operation_key::text from app.ai_agent_run where mandate_id=${id}::uuid order by created_at,id`;
}
async function goalOf(runId:string){
 return owner.client<{goal:Record<string,unknown>;planner:string;skill_key:string}[]>`select goal,planner,skill_key from app.ai_agent_run_goal
  where run_id=${runId}::uuid`;
}

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-change-review-storage-master-passphrase-12345');
 await migrateTestDb();
 await resetDb();
 b=await seedBase();
 group={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
 await setModule(b.tenantId,'assistant','active');
 const [other,third]=await owner.db.insert(schema.company).values([{tenantId:b.tenantId,legalName:'Fictional Start Other Sdn Bhd'},
  {tenantId:b.tenantId,legalName:'Fictional Start Third Sdn Bhd'}]).returning({id:schema.company.id});
 companyB=other.id;companyC=third.id;
 const [dept]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:companyB,name:'Fictional Start Finance'})
  .returning({id:schema.department.id});
 deptB=dept.id;
 const [type]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:'FXBONLY',name:B_ONLY,paid:true,visibleToEmployee:true,
  employeeCanApply:true,allowNegativeBalance:true,aiSensitive:false,eligibility:{employmentCategory:['FX-CATEGORY-B']} as never})
  .returning({id:schema.leaveType.id});
 bOnlyType=type.id;
 dual=await login('Fictional Helper Employed Twice');
 colleague=await login('Fictional Helper Colleague');
 inB=(await hireEmployee(group,{person:{id:dual.personId},companyId:companyB,departmentId:deptB,employmentType:'part_time',hiredOn:'2020-01-01'}))
  .employmentId;
 await owner.db.update(schema.employment).set({employmentCategory:'FX-CATEGORY-A'}).where(eq(schema.employment.id,dual.employmentId));
 await owner.db.update(schema.employment).set({employmentCategory:'FX-CATEGORY-B'}).where(eq(schema.employment.id,inB));
 // Weekdays of today's leave year through the HR date owner (./helpers/leave-year-days), in calendar order, so a later
 // index is a later day; each employment's opening balance where they fall.
 days=leaveYearWeekdays(8).sort();
 for(const {effectiveOn} of ledgerYears(days))for(const employmentId of [dual.employmentId,inB,colleague.employmentId])
  await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId,leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'20',effectiveOn});
 ownPending=await pendingRow(dual.employmentId,days[5]);
 ownApproved=await pendingRow(dual.employmentId,days[6],'approved');
 pendingInB=await pendingRow(inB,days[4]);
 colleaguePending=await pendingRow(colleague.employmentId,days[4]);
 await installAgentRunKind();
 await enableAgentSkill(b,{runsPerDay:24,stepsPerRun:8,changesPerDay:20});
 const agentId=await createAgent(group,'leave');
 mandateId=await grantAgentMandate(dual.ctx,{agentId,skill:'leave.apply_for_me',companyIds:[b.companyId,companyB],
  validUntil:new Date(Date.now()+7*86_400_000),notify:'each_action',limits:LIMITS});
},180_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});

describe('the form',()=>{
 it('offers each company\'s own employment\'s leave types and pending requests, in one read-only transaction',async()=>{
  const observed=await observeStatements(()=>leaveSkillFormOptions(dual.ctx,{mandateId,companyId:b.companyId}));
  console.info('[read budget] Leave helper form options: '+observed.statements.filter(s=>!isIdentityStatement(s.sql)).length+' statements, '
   +observed.transactions+' transaction(s)');
  expect(observed.transactions).toBe(1);
  const inA=observed.result;
  expect(inA.employmentId).toBe(dual.employmentId);
  const typesA=inA.leaveTypes.map(t=>t.name);
  expect(typesA).toContain('Annual Leave');
  expect(typesA).not.toContain(B_ONLY);
  expect(inA.leaveTypes.find(t=>t.leaveTypeId===b.annualLeaveTypeId)).toMatchObject({annualLeave:expect.any(Boolean),canApplyFor:expect.any(Number)});
  expect(inA.pendingRequests).toEqual([{leaveRequestId:ownPending,leaveTypeId:b.annualLeaveTypeId,leaveTypeName:'Annual Leave',startDate:days[5],
   endDate:days[5],durationType:'full_day',days:1}]);

  const bSide=await leaveSkillFormOptions(dual.ctx,{mandateId,companyId:companyB});
  expect(bSide.employmentId).toBe(inB);
  expect(bSide.leaveTypes.map(t=>t.leaveTypeId)).toContain(bOnlyType);
  expect(bSide.pendingRequests.map(r=>r.leaveRequestId)).toEqual([pendingInB]);
 });
 it('refuses another person, a company outside the mandate and a malformed scope',async()=>{
  expect(await fail(leaveSkillFormOptions(colleague.ctx,{mandateId,companyId:b.companyId}))).toBe('not_allowed');
  expect(await fail(leaveSkillFormOptions(dual.ctx,{mandateId,companyId:companyC}))).toBe('not_allowed');
  expect(await fail(leaveSkillFormOptions(dual.ctx,{mandateId:'nope',companyId:b.companyId}))).toBe('invalid');
  expect(await fail(leaveSkillFormOptions(dual.ctx,{mandateId:randomUUID(),companyId:b.companyId}))).toBe('not_allowed');
 });
});

describe('Run now',()=>{
 it('refuses, before anything is admitted, a malformed ask and anything that is not the company\'s own employment\'s',async()=>{
  // Each ask starts only when it is checked: one at a time, nothing left unawaited.
  const asks:[string,()=>Promise<unknown>,string][]=[
   ['end before start',()=>startLeaveSkillRun(dual.ctx,apply({startDate:days[2],endDate:days[1]})),'invalid'],
   ['no such day',()=>startLeaveSkillRun(dual.ctx,apply({startDate:'2027-02-30',endDate:'2027-02-30'})),'invalid'],
   ['apply naming a request',()=>startLeaveSkillRun(dual.ctx,apply({leaveRequestId:ownPending})),'invalid'],
   ['cancel naming a type',()=>startLeaveSkillRun(dual.ctx,cancel(ownPending,{leaveTypeId:b.annualLeaveTypeId})),'invalid'],
   ['unknown half day',()=>startLeaveSkillRun(dual.ctx,apply({durationType:'evening' as never})),'invalid'],
   ['no operation key',()=>startLeaveSkillRun(dual.ctx,apply({operationKey:'again'})),'invalid'],
   ['company B type in A',()=>startLeaveSkillRun(dual.ctx,apply({leaveTypeId:bOnlyType})),'not_allowed'],
   ['company B request in A',()=>startLeaveSkillRun(dual.ctx,cancel(pendingInB)),'not_allowed'],
   ['a colleague\'s request',()=>startLeaveSkillRun(dual.ctx,cancel(colleaguePending)),'not_allowed'],
   ['an approved request',()=>startLeaveSkillRun(dual.ctx,cancel(ownApproved)),'not_allowed'],
   ['a company outside the mandate',()=>startLeaveSkillRun(dual.ctx,apply({companyId:companyC})),'not_allowed'],
   ['someone else\'s mandate',()=>startLeaveSkillRun(colleague.ctx,apply({startDate:days[1],endDate:days[1]})),'not_allowed'],
   ['someone else\'s mandate, their own request',()=>startLeaveSkillRun(colleague.ctx,cancel(colleaguePending)),'not_allowed'],
  ];
  for(const [name,ask,code] of asks)expect(await fail(ask()),name).toBe(code);
  expect(await runsOf(mandateId)).toEqual([]);
 });
 it('admits the run and writes its goal in one transaction, for the company\'s own employment',async()=>{
  const key=randomUUID();
  const observed=await observeStatements(()=>startLeaveSkillRun(dual.ctx,apply({operationKey:key,durationType:'half_day_am'})));
  console.info('[read budget] Run now (apply): '+observed.statements.filter(s=>!isIdentityStatement(s.sql)).length+' statements, '
   +observed.transactions+' transaction(s)');
  expect(observed.transactions).toBe(2);
  const admitted=observed.result;
  expect(admitted.existing).toBe(false);
  expect(await runsOf(mandateId)).toEqual([{id:admitted.runId,state:'proposed',company_id:b.companyId,subject:dual.employmentId,operation_key:key}]);
  expect(await goalOf(admitted.runId)).toEqual([{skill_key:'leave.apply_for_me',planner:'procedure',goal:{intent:'apply',employmentId:dual.employmentId,
   leaveTypeId:b.annualLeaveTypeId,startDate:days[0],endDate:days[0],durationType:'half_day_am'}}]);
  const [job]=await owner.client<{kind:string;run:string}[]>`select kind,input->>'runId' as run from public.bulk_job where id=${admitted.jobId}::uuid`;
  expect(job).toEqual({kind:'ai_agent_run',run:admitted.runId});

  // Company B: the B type, for B's employment; a cancel of the grantor's own pending A request.
  const inBRun=await startLeaveSkillRun(dual.ctx,apply({companyId:companyB,leaveTypeId:bOnlyType,startDate:days[3],endDate:days[3]}));
  expect(await goalOf(inBRun.runId)).toEqual([{skill_key:'leave.apply_for_me',planner:'procedure',goal:{intent:'apply',employmentId:inB,
   leaveTypeId:bOnlyType,startDate:days[3],endDate:days[3]}}]);
  const withdraw=await startLeaveSkillRun(dual.ctx,cancel(ownPending));
  expect(await goalOf(withdraw.runId)).toEqual([{skill_key:'leave.apply_for_me',planner:'procedure',goal:{intent:'cancel',employmentId:dual.employmentId,
   leaveRequestId:ownPending}}]);
  expect((await runsOf(mandateId)).map(run=>[run.id,run.company_id,run.subject])).toEqual([[admitted.runId,b.companyId,dual.employmentId],
   [inBRun.runId,companyB,inB],[withdraw.runId,b.companyId,dual.employmentId]]);
 });
 it('gives one run, one job and one goal for a double submit',async()=>{
  const ask=apply({startDate:days[2],endDate:days[2]});
  const before=(await runsOf(mandateId)).length;
  const [first,second]=await Promise.all([startLeaveSkillRun(dual.ctx,ask),startLeaveSkillRun(dual.ctx,ask)]);
  expect(second.runId).toBe(first.runId);
  expect(second.jobId).toBe(first.jobId);
  expect([first.existing,second.existing].filter(Boolean)).toHaveLength(1);
  const later=await startLeaveSkillRun(dual.ctx,ask);
  expect(later).toMatchObject({runId:first.runId,jobId:first.jobId,existing:true});
  const runs=await runsOf(mandateId);
  expect(runs).toHaveLength(before+1);
  expect(runs.filter(run=>run.operation_key===ask.operationKey).map(run=>run.id)).toEqual([first.runId]);
  expect(await goalOf(first.runId)).toHaveLength(1);
  const [jobs]=await owner.client<{n:number}[]>`select count(*)::int as n from public.bulk_job where kind='ai_agent_run' and input->>'runId'=${first.runId}`;
  expect(jobs.n).toBe(1);
 });
});

describe('the AI helpers page\'s Run now',()=>{
 const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
 const reads=(statements:readonly {sql:string}[])=>statements.filter(s=>!isIdentityStatement(s.sql)).length;
 async function drawn(companyId:string){
  const form=await agentHelperRunFormAction({helperId:mandateId,companyId});
  if(form.kind!=='form')throw new Error('no form: '+form.reason);
  return form;
 }
 it('draws the owner\'s options with a fresh operation key each time, adding nothing to the owner\'s read',async()=>{
  browser.ctx=dual.ctx;
  const service=await observeStatements(()=>leaveSkillFormOptions(dual.ctx,{mandateId,companyId:b.companyId}));
  const observed=await observeStatements(()=>agentHelperRunFormAction({helperId:mandateId,companyId:b.companyId}));
  console.info('[read budget] Leave helper form (action): '+reads(observed.statements)+' statements, '+observed.transactions+' transaction(s); owner '
   +reads(service.statements));
  expect(observed.transactions).toBe(1);
  expect(reads(observed.statements)).toBeLessThanOrEqual(reads(service.statements));
  const form=observed.result;
  if(form.kind!=='form')throw new Error('no form: '+form.reason);
  expect(form.operationKey).toMatch(GUID);
  expect(form.leaveTypes).toEqual(service.result.leaveTypes.map(type=>({leaveTypeId:type.leaveTypeId,name:type.name,canApplyFor:type.canApplyFor})));
  expect(form.leaveTypes.map(type=>type.name)).toContain('Annual Leave');
  expect(form.leaveTypes.map(type=>type.name)).not.toContain(B_ONLY);
  expect(form.pendingRequests).toEqual(service.result.pendingRequests.map(request=>({leaveRequestId:request.leaveRequestId,
   leaveTypeName:request.leaveTypeName,startDate:request.startDate,endDate:request.endDate,durationType:request.durationType,days:request.days})));
  expect(form.pendingRequests.map(request=>request.leaveRequestId)).not.toContain(pendingInB);
  expect(form.pendingRequests.map(request=>request.leaveRequestId)).not.toContain(colleaguePending);
  // Each drawing has its own key; company B offers B's own type.
  expect((await drawn(b.companyId)).operationKey).not.toBe(form.operationKey);
  expect((await drawn(companyB)).leaveTypes.map(type=>type.leaveTypeId)).toContain(bOnlyType);
  // Refused: a colleague through the grantor's helper; a company outside it; a malformed ask, before any statement.
  browser.ctx=colleague.ctx;
  expect(await agentHelperRunFormAction({helperId:mandateId,companyId:b.companyId})).toEqual({kind:'refused',reason:'notAllowed'});
  browser.ctx=dual.ctx;
  expect(await agentHelperRunFormAction({helperId:mandateId,companyId:companyC})).toEqual({kind:'refused',reason:'notAllowed'});
  expect(await observeStatements(()=>agentHelperRunFormAction({helperId:'nope',companyId:b.companyId})))
   .toMatchObject({result:{kind:'refused',reason:'invalid'},statements:[]});
  browser.ctx=undefined;
  expect(await observeStatements(()=>agentHelperRunFormAction({helperId:mandateId,companyId:b.companyId})))
   .toMatchObject({result:{kind:'refused',reason:'notAllowed'},statements:[]});
 });
 it('starts one run per drawing with the form\'s goal, and refuses before admitting anything that is not the person\'s',async()=>{
  browser.ctx=dual.ctx;
  const form=await drawn(b.companyId);
  const ask:HelperRunInput={helperId:mandateId,companyId:b.companyId,operationKey:form.operationKey,intent:'apply',leaveTypeId:b.annualLeaveTypeId,
   startDate:days[7],endDate:days[7],durationType:'half_day_pm'};
  const service=await observeStatements(()=>startLeaveSkillRun(dual.ctx,apply({startDate:days[1],endDate:days[1]})));
  const started=await observeStatements(()=>startAgentHelperRunAction(ask));
  console.info('[read budget] Run now (action): '+reads(started.statements)+' statements, '+started.transactions+' transaction(s); owner '
   +reads(service.statements)+' in '+service.transactions);
  expect(started.result).toEqual({kind:'started',existing:false});
  // The page's own check that the person may use AI Centre, then the owner's admission.
  expect(started.transactions).toBe(service.transactions+1);
  expect(reads(started.statements)).toBeLessThanOrEqual(reads(service.statements)+1);
  const runs=(await runsOf(mandateId)).filter(run=>run.operation_key===form.operationKey);
  expect(runs.map(run=>[run.state,run.company_id,run.subject])).toEqual([['proposed',b.companyId,dual.employmentId]]);
  expect(await goalOf(runs[0].id)).toEqual([{skill_key:'leave.apply_for_me',planner:'procedure',goal:{intent:'apply',employmentId:dual.employmentId,
   leaveTypeId:b.annualLeaveTypeId,startDate:days[7],endDate:days[7],durationType:'half_day_pm'}}]);
  // The same drawing submitted again is the same run.
  expect(await startAgentHelperRunAction(ask)).toEqual({kind:'started',existing:true});
  expect((await runsOf(mandateId)).filter(run=>run.operation_key===form.operationKey)).toHaveLength(1);

  // Cancelling one of the person's own pending requests: a new pending request, through a fresh drawing.
  const own=await pendingRow(dual.employmentId,days[1]);
  const withdraw=await drawn(b.companyId);
  expect(withdraw.pendingRequests.map(request=>request.leaveRequestId)).toContain(own);
  expect(await startAgentHelperRunAction({helperId:mandateId,companyId:b.companyId,operationKey:withdraw.operationKey,intent:'cancel',leaveRequestId:own}))
   .toEqual({kind:'started',existing:false});
  const [cancelRun]=(await runsOf(mandateId)).filter(run=>run.operation_key===withdraw.operationKey);
  expect(await goalOf(cancelRun.id)).toEqual([{skill_key:'leave.apply_for_me',planner:'procedure',goal:{intent:'cancel',employmentId:dual.employmentId,
   leaveRequestId:own}}]);

  // Refused, and nothing admitted.
  const before=(await runsOf(mandateId)).length;
  const fresh=async()=>(await drawn(b.companyId)).operationKey;
  expect(await startAgentHelperRunAction({...ask,operationKey:await fresh(),leaveTypeId:bOnlyType})).toEqual({kind:'refused',reason:'notAllowed'});
  expect(await startAgentHelperRunAction({helperId:mandateId,companyId:b.companyId,operationKey:await fresh(),intent:'cancel',leaveRequestId:pendingInB}))
   .toEqual({kind:'refused',reason:'notAllowed'});
  expect(await startAgentHelperRunAction({...ask,operationKey:await fresh(),startDate:days[2],endDate:days[1]})).toEqual({kind:'refused',reason:'invalid'});
  for(const bad of [{operationKey:'again'},{intent:'edit'},{startDate:undefined},{leaveTypeId:'nope'},{helperId:'nope'}]){
   const observed=await observeStatements(()=>startAgentHelperRunAction({...ask,...bad} as never));
   expect(observed,JSON.stringify(bad)).toMatchObject({result:{kind:'refused',reason:'invalid'},statements:[]});
  }
  expect(await observeStatements(()=>startAgentHelperRunAction({...ask,intent:'cancel',leaveRequestId:undefined})))
   .toMatchObject({result:{kind:'refused',reason:'invalid'},statements:[]});
  browser.ctx=colleague.ctx;
  expect(await startAgentHelperRunAction({...ask,operationKey:randomUUID()})).toEqual({kind:'refused',reason:'notAllowed'});
  expect((await runsOf(mandateId)).length).toBe(before);
 });
});
