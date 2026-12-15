/** AI-native rebuild, slice S7 — the person's helper runs on Today, the card a run waits on, and the AI helpers page's
 * reads (core/agent-run/today.ts and helpers.ts; S7 brief items 4 and 5), against the real definers (9520, 9540) and the
 * real runner with the production planner factory (plannerRouter, the procedure planner: no record id reaches a planner).
 * Fictional people only.
 *  1. Today: one statement; only the grantor's own runs, newest first, each waiting run with its card and its goal.
 *  2. Only the grantor may act: a colleague and a group administrator can neither open, confirm nor discard the card,
 *     and the grantor cannot answer one run with another run's card. Nothing is decided or written.
 *  3. The grantor opens the card (the owner's preview under the grantor) and confirms it with only the contract's human
 *     inputs: the leave request is theirs, the card committed, the run woken; the run then waits on no card.
 *  4. "Don't do it" declines the card, which can never be confirmed afterwards; nothing is written.
 *  5. The helpers page: the grantor's helper with its companies and key 1, and keyset pages of their runs, in at most
 *     three statements; an administrator's page of a company's runs.
 *  6. At the group's shape (71 companies, 1,000 employments, 200 runs of 40 other grantors newer than the caller's): one
 *     statement, the newest ten of the caller's own runs open or finished in the last three days, newest first. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {
 AgentRunCardError,TODAY_AGENT_RUNS_MAX,agentRunHandler,confirmAgentRunCard,createAgent,discardAgentRunCard,grantAgentMandate,openAgentRunCard,
 plannerRouter,readAgentRunsAdmin,readMyAgentHelpers,readMyAgentRuns,readTodayAgentRuns,startLeaveSkillRun,
} from '../core/agent-run';
import {ledgerYears,leaveYearWeekdays} from './helpers/leave-year-days';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {driveJob,enableAgentSkill,ensureAgentPrincipal,installAgentRunKind,seedAgent,seedAgentMandate} from './helpers/agent-run-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Login=Readonly<{employmentId:string;personId:string;userId:string;ctx:SessionContext}>;
type Waiting=Readonly<{runId:string;cardId:string;day:string}>;
const LIMITS={changesPerDay:10,changesPerRun:3,runsPerDay:20,stepsPerRun:8};
let b:Base,group:SessionContext,companyB:string;
let emp:Login,bob:Login,hrGroup:Login,mandateId='';
let days:string[],first:Waiting,second:Waiting;

async function login(name:string,role:'employee'|'hr_admin'):Promise<Login>{
 const hired=await hireEmployee(group,{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 const ctx={...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext;
 await grantAssistant(group,{appUserId:userId});
 return Object.freeze({employmentId:hired.employmentId,personId:hired.personId,userId,ctx});
}
/** A run of the grantor's, started with Run now (its goal written with planner `procedure`) and driven by the kind's real
 * handler with the production factory to the "ask me" card the procedure prepares: the balance, the preview, the change. */
async function waitingOnCard(day:string):Promise<Waiting>{
 const admitted=await startLeaveSkillRun(emp.ctx,{mandateId,companyId:b.companyId,intent:'apply',leaveTypeId:b.annualLeaveTypeId,startDate:day,
  endDate:day,operationKey:randomUUID()});
 expect(await driveJob(admitted.jobId,[agentRunHandler(plannerRouter({}))])).toBe('completed');
 const steps=await owner.client<{tool:string;contract:string;state:string}[]>`select tool,contract,state from app.ai_agent_run_step
  where run_id=${admitted.runId}::uuid order by seq`;
 expect(steps.map(step=>[step.tool,step.contract,step.state])).toEqual([['read','leave.balance','done'],['preview','leave.preview_application','done'],
  ['run','leave.apply','done']]);
 const cards=await owner.client<{id:string}[]>`select id::text from app.ai_change_review where run_id=${admitted.runId}::uuid`;
 expect(cards).toHaveLength(1);
 const [run]=await owner.client<{state:string;waiting:string|null}[]>`select state,waiting_review_id::text as waiting from app.ai_agent_run
  where id=${admitted.runId}::uuid`;
 expect(run).toEqual({state:'awaiting_human',waiting:cards[0].id});
 return Object.freeze({runId:admitted.runId,cardId:cards[0].id,day});
}
async function cardState(id:string){
 const [row]=await owner.client<{state:string;decided_by:string|null}[]>`select state::text,decided_by_user_id::text as decided_by
  from app.ai_change_review where id=${id}::uuid`;
 return row;
}
async function requestsOn(employmentId:string,day:string):Promise<number>{
 const [row]=await owner.client<{n:number}[]>`select count(*)::int as n from public.leave_request where employment_id=${employmentId}::uuid
  and start_date=${day}::date`;
 return row.n;
}
const refusal=(promise:Promise<unknown>)=>promise.then(()=>'answered',(error:unknown)=>error instanceof AgentRunCardError?error.code:'other:'+String(error));
const work=(statements:readonly {sql:string}[])=>statements.filter(s=>!isIdentityStatement(s.sql)&&!/^select set_config\(/i.test(s.sql.trim()));

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-change-review-storage-master-passphrase-12345');
 await migrateTestDb();
 await resetDb();
 b=await seedBase();
 group={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
 await setModule(b.tenantId,'assistant','active');
 const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Today Other Sdn Bhd'})
  .returning({id:schema.company.id});
 companyB=other.id;
 emp=await login('Fictional Today Grantor','employee');
 bob=await login('Fictional Today Colleague','employee');
 hrGroup=await login('Fictional Today Group Administrator','hr_admin');
 // Weekdays of today's leave year through the HR date owner (./helpers/leave-year-days), with an opening balance there.
 days=leaveYearWeekdays(4);
 for(const {effectiveOn} of ledgerYears(days))await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId:emp.employmentId,
  leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'20',effectiveOn});
 await installAgentRunKind();
 await enableAgentSkill(b,{runsPerDay:24,stepsPerRun:8,changesPerDay:20});
 await ensureAgentPrincipal(b.tenantId);
 const agentId=await createAgent(group,'leave');
 mandateId=await grantAgentMandate(emp.ctx,{agentId,skill:'leave.apply_for_me',companyIds:[b.companyId,companyB],
  validUntil:new Date(Date.now()+7*86_400_000),notify:'each_action',limits:LIMITS});
 first=await waitingOnCard(days[0]);
 second=await waitingOnCard(days[1]);
},240_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});

describe('Today',()=>{
 it('lists the grantor\'s own runs in one statement, newest first, each with the card it waits on and its goal',async()=>{
  const observed=await observeStatements(()=>readTodayAgentRuns(emp.ctx));
  console.info('[read budget] Today helper runs: '+work(observed.statements).length+' statements, '+observed.transactions+' transaction(s), '
   +Math.round(observed.ms)+' ms');
  expect(observed.transactions).toBe(1);
  expect(work(observed.statements)).toHaveLength(1);
  const runs=observed.result;
  expect(runs.map(run=>run.runId)).toEqual([second.runId,first.runId]);
  for(const [run,waiting] of [[runs[0],second],[runs[1],first]] as const){
   expect(run).toMatchObject({state:'awaiting_human',reason:null,skillKey:'leave.apply_for_me',companyId:b.companyId,finishedAt:null,
    waitingReviewId:waiting.cardId,card:{contract:'leave.apply',state:'prepared'},
    goal:{intent:'apply',startDate:waiting.day,endDate:waiting.day,durationType:null,leaveTypeName:'Annual Leave'}});
   expect(Date.parse(run.card!.expiresAt)).toBeGreaterThan(Date.now());
  }
  expect(await readTodayAgentRuns(bob.ctx)).toEqual([]);
  expect(await readTodayAgentRuns(hrGroup.ctx)).toEqual([]);
 });
});

describe('the card a run waits on',()=>{
 it('is the grantor\'s alone: nobody else opens, confirms or discards it, and no run answers with another\'s card',async()=>{
  for(const who of [bob,hrGroup]){
   expect(await refusal(openAgentRunCard(who.ctx,first.runId)),who.userId).toBe('not_yours');
   expect(await refusal(confirmAgentRunCard(who.ctx,first.runId,first.cardId,{reason:'Fictional'})),who.userId).toBe('not_yours');
   expect(await refusal(discardAgentRunCard(who.ctx,first.runId,first.cardId)),who.userId).toBe('not_yours');
  }
  expect(await refusal(confirmAgentRunCard(emp.ctx,first.runId,second.cardId,{reason:'Fictional'}))).toBe('not_yours');
  expect(await refusal(discardAgentRunCard(emp.ctx,second.runId,first.cardId))).toBe('not_yours');
  expect(await refusal(openAgentRunCard(emp.ctx,'not-a-run'))).toBe('invalid');
  expect(await refusal(confirmAgentRunCard(emp.ctx,first.runId,first.cardId,{},'not-a-digest'))).toBe('invalid');
  for(const card of [first,second])expect(await cardState(card.cardId)).toEqual({state:'prepared',decided_by:null});
  for(const card of [first,second])expect(await requestsOn(emp.employmentId,card.day)).toBe(0);
 });
 it('opens for the grantor with the owner\'s preview, and is confirmed with only the contract\'s human inputs',async()=>{
  const observed=await observeStatements(()=>openAgentRunCard(emp.ctx,first.runId));
  console.info('[read budget] Today card open: '+work(observed.statements).length+' statements, '+observed.transactions+' transaction(s)');
  expect(observed.transactions).toBe(1);
  const opened=observed.result;
  expect(opened).toMatchObject({kind:'card',runId:first.runId,reviewId:first.cardId,contract:'leave.apply'});
  if(opened.kind!=='card')throw new Error('no card');
  expect(opened.reviewedDigest).toMatch(/^[a-f0-9]{64}$/);
  expect(opened.humanInputs.length).toBeGreaterThan(0);
  const answer=await confirmAgentRunCard(emp.ctx,first.runId,first.cardId,{reason:'Fictional confirmed on Today',employmentId:bob.employmentId,
   planted:'ignored'},opened.reviewedDigest);
  expect(answer).toEqual({kind:'done'});
  expect(await cardState(first.cardId)).toEqual({state:'committed',decided_by:emp.userId});
  expect(await requestsOn(emp.employmentId,first.day)).toBe(1);
  expect(await requestsOn(bob.employmentId,first.day)).toBe(0);
  const [run]=await owner.client<{state:string;woken:boolean}[]>`select state,resume_after is not null as woken from app.ai_agent_run
   where id=${first.runId}::uuid`;
  expect(run).toEqual({state:'awaiting_human',woken:true});
  expect(await openAgentRunCard(emp.ctx,first.runId)).toEqual({kind:'no_card',runId:first.runId});
  // Answered again, it writes nothing more.
  await confirmAgentRunCard(emp.ctx,first.runId,first.cardId,{reason:'Fictional again'});
  expect(await requestsOn(emp.employmentId,first.day)).toBe(1);
 });
 it('is declined by "Don\'t do it", and can never be confirmed afterwards',async()=>{
  expect(await discardAgentRunCard(emp.ctx,second.runId,second.cardId)).toEqual({kind:'discarded'});
  expect(await cardState(second.cardId)).toMatchObject({state:'declined'});
  expect(await confirmAgentRunCard(emp.ctx,second.runId,second.cardId,{reason:'Fictional change of mind'})).toMatchObject({kind:'refused'});
  expect(await cardState(second.cardId)).toMatchObject({state:'declined'});
  expect(await requestsOn(emp.employmentId,second.day)).toBe(0);
 });
});

describe('the AI helpers page',()=>{
 it('reads the grantor\'s helper, key 1 and a page of their runs in at most three statements, with keyset pages',async()=>{
  const observed=await observeStatements(async()=>({helpers:await readMyAgentHelpers(emp.ctx),runs:await readMyAgentRuns(emp.ctx,{limit:1})}));
  console.info('[read budget] AI helpers page: '+work(observed.statements).length+' statements, '+observed.transactions+' transaction(s)');
  expect(work(observed.statements).length).toBeLessThanOrEqual(3);
  const {helpers,runs}=observed.result;
  expect(helpers.spendLimits).toBeNull();
  expect(helpers.caps).toMatchObject({enabled:true,maxRunsPerDay:24,maxStepsPerRun:8,maxChangesPerDay:20});
  expect(helpers.helpers).toHaveLength(1);
  expect(helpers.helpers[0]).toMatchObject({mandateId,skills:['leave.apply_for_me'],limits:LIMITS,notify:'each_action'});
  expect(helpers.helpers[0].companies.map(c=>c.companyId).sort()).toEqual([b.companyId,companyB].sort());
  expect(runs.rows.map(row=>row.runId)).toEqual([second.runId]);
  expect(runs.next).toEqual({createdAt:runs.rows[0].createdAt,id:second.runId});
  const next=await readMyAgentRuns(emp.ctx,{limit:1,before:runs.next});
  expect(next.rows.map(row=>row.runId)).toEqual([first.runId]);
  expect(next.next).toBeNull();
  expect((await readMyAgentRuns(bob.ctx)).rows).toEqual([]);
  expect((await readMyAgentHelpers(bob.ctx)).helpers).toEqual([]);
  const admin=await readAgentRunsAdmin(hrGroup.ctx,{companyId:b.companyId});
  expect(admin.rows.map(row=>row.runId)).toEqual([second.runId,first.runId]);
  expect((await readAgentRunsAdmin(hrGroup.ctx,{companyId:companyB})).rows).toEqual([]);
 });
});

describe('Today at the group\'s shape',()=>{
 it('reads, in one statement, the newest ten of the caller\'s own runs open or finished in three days, among 71 companies and 1,000 employments',
  async()=>{
   const g=await seedBase();
   const fixture=await buildScaleFixture(g,{employments:1000,events:200});
   expect(fixture.companyIds.length).toBeGreaterThanOrEqual(70);
   expect(fixture.employmentIds.length).toBeGreaterThanOrEqual(1000);
   await enableAgentSkill(g,{runsPerDay:24,stepsPerRun:8,changesPerDay:20});
   await ensureAgentPrincipal(g.tenantId);
   const agentId=await seedAgent(g,'leave');
   const people=await owner.client<{person_id:string}[]>`select e.person_id::text from public.employment e
    where e.id=any(${[...fixture.activeEmploymentIds]}::uuid[]) and not exists(select 1 from public.app_user u where u.person_id=e.person_id)
    order by e.id limit 41`;
   expect(people).toHaveLength(41);
   const logins:{userId:string;personId:string}[]=[];
   for(const {person_id} of people)logins.push({userId:await createAppUser(g.tenantId,person_id,'employee'),personId:person_id});
   const [caller,...others]=logins;
   // A mandate names at most 50 companies (9520's check): the caller's covers the first 50 of the group's 71.
   const callerCompanies=fixture.companyIds.slice(0,50);
   const callerMandate=await seedAgentMandate(g,{agentId,grantorUserId:caller.userId,grantorPersonId:caller.personId,companyIds:callerCompanies,
    contracts:['leave.apply@1']});
   for(const [i,other] of others.entries())await seedAgentMandate(g,{agentId,grantorUserId:other.userId,grantorPersonId:other.personId,
    companyIds:[fixture.companyIds[i%fixture.companyIds.length]],contracts:['leave.apply@1']});
   // The caller's runs, across companies: open, finished in the window, and finished before it.
   const MIN=60_000,now=Date.now();
   type Seed={state:'proposed'|'running'|'completed'|'refused';created:number;finished:number|null};
   const planned:Seed[]=[
    {state:'proposed',created:10,finished:null},{state:'running',created:20,finished:null},{state:'completed',created:60,finished:30},
    {state:'refused',created:120,finished:100},{state:'completed',created:1500,finished:1440},{state:'refused',created:2940,finished:2880},
    {state:'completed',created:4500,finished:4380},{state:'completed',created:14_400,finished:14_300},
    ...Array.from({length:6},(_,i):Seed=>({state:'completed',created:200+i*100,finished:190+i*100})),
   ];
   const seeds=planned.map((seed,i)=>({...seed,companyId:callerCompanies[(i*7)%callerCompanies.length]}));
   const mine:{id:string;created:number;finished:number|null;companyId:string;state:string}[]=[];
   for(const seed of seeds){
    const id=randomUUID(),created=new Date(now-seed.created*MIN).toISOString(),finished=seed.finished===null?null:new Date(now-seed.finished*MIN).toISOString();
    const rows=await owner.client`insert into app.ai_agent_run(tenant_id,id,mandate_id,mandate_version,agent_id,grantor_user_id,company_id,skill_key,
      trigger,state,outcome_reason,ai_generation,operation_key,created_at,updated_at,finished_at)
     select m.tenant_id,${id}::uuid,m.id,m.version,m.agent_id,m.grantor_user_id,${seed.companyId}::uuid,'leave.apply_for_me','now',${seed.state},
      ${seed.state==='refused'?'no_authority':null},0,gen_random_uuid(),${created}::timestamptz,${created}::timestamptz,${finished}::timestamptz
     from public.teras_mandate m where m.id=${callerMandate}::uuid returning id`;
    expect(rows).toHaveLength(1);
    mine.push({id,created:seed.created,finished:seed.finished,companyId:seed.companyId,state:seed.state});
   }
   // Five newer runs for each of forty other grantors.
   const theirs=await owner.client<{n:number}[]>`with ins as (insert into app.ai_agent_run(tenant_id,id,mandate_id,mandate_version,agent_id,
     grantor_user_id,company_id,skill_key,trigger,state,ai_generation,operation_key,created_at,updated_at)
    select m.tenant_id,gen_random_uuid(),m.id,m.version,m.agent_id,m.grantor_user_id,m.company_ids[1],'leave.apply_for_me','now','proposed',0,
     gen_random_uuid(),clock_timestamp()-s*interval '1 second',clock_timestamp()-s*interval '1 second'
    from public.teras_mandate m cross join generate_series(1,5) s
    where m.tenant_id=${g.tenantId}::uuid and m.job_type='agent_skill' and m.grantor_user_id<>${caller.userId}::uuid returning 1)
    select count(*)::int as n from ins`;
   expect(theirs[0].n).toBe(200);

   // Expected, from the seeds alone: open, or finished within three days; newest first; at most ten.
   const expected=mine.filter(run=>run.finished===null||run.finished<3*1440).sort((x,y)=>x.created-y.created).slice(0,TODAY_AGENT_RUNS_MAX);
   expect(expected).toHaveLength(10);
   const ctx={...await entitledCtx(g,['employee']),userId:caller.userId,personId:caller.personId,roles:['employee'],
    grants:[{role:'employee',companyId:null}]} as SessionContext;
   const observed=await observeStatements(()=>readTodayAgentRuns(ctx));
   console.info('[read budget] Today helper runs at the group\'s shape: '+work(observed.statements).length+' statements, '+Math.round(observed.ms)+' ms');
   expect(observed.transactions).toBe(1);
   expect(work(observed.statements)).toHaveLength(1);
   expect(observed.result.map(run=>[run.runId,run.state,run.companyId])).toEqual(expected.map(run=>[run.id,run.state,run.companyId]));
   expect(observed.result.every(run=>run.card===null&&run.waitingReviewId===null)).toBe(true);
   // A group administrator of the group, with no runs of their own, sees none of anyone's.
   expect(await readTodayAgentRuns(fixture.personas.group)).toEqual([]);
  },240_000);
});
