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
 *  4. A double submit (the same operation key, at once and again later) gives one run, one job and one goal. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {AgentRunStartError,createAgent,grantAgentMandate,leaveSkillFormOptions,startLeaveSkillRun,type LeaveSkillRunRequest} from '../core/agent-run';
import {todayInKualaLumpur} from '../lib/hr-date';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {enableAgentSkill,installAgentRunKind} from './helpers/agent-run-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Login=Readonly<{employmentId:string;personId:string;userId:string;ctx:SessionContext}>;
const LIMITS={changesPerDay:10,changesPerRun:3,runsPerDay:20,stepsPerRun:8};
const B_ONLY='Fictional Company B Category Leave';
let b:Base,group:SessionContext,companyB:string,deptB:string,companyC:string;
let dual:Login,colleague:Login,inB='',bOnlyType='',mandateId='';
let ownPending='',ownApproved='',pendingInB='',colleaguePending='';
let days:string[];

function weekdayAfter(after:string):string{
 const day=new Date(after+'T00:00:00Z');
 do{day.setUTCDate(day.getUTCDate()+1);}while([0,6].includes(day.getUTCDay()));
 return day.toISOString().slice(0,10);
}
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
 days=[weekdayAfter(todayInKualaLumpur())];
 while(days.length<8)days.push(weekdayAfter(days[days.length-1]));
 for(const employmentId of [dual.employmentId,inB,colleague.employmentId])await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,
  employmentId,leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'20',effectiveOn:todayInKualaLumpur()});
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
