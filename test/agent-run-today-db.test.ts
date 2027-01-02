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
 *     statement, ten of the caller's own runs open or finished in the last three days: open ones first, newest first,
 *     then finished ones, most recently finished first.
 *  7. The screens over these services (the S7 UI): the AI helpers page draws the person's own helper, key 1, the
 *     companies they may name and keyset pages of their runs within its recorded ceiling; Today's actions open, confirm
 *     and decline a run's card and cancel a run, adding nothing to the owner's reads, for the grantor alone; the page's
 *     actions turn the helper on again (replacing it) and stop it. Each action checks the caller before any statement. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

// The screens read the browser's session through lib/session and their words through next-intl: the test names the
// session, and the words are their keys.
const browser=vi.hoisted(()=>({ctx:undefined as unknown}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>browser.ctx,getBrowserCommandSession:async()=>browser.ctx}));
vi.mock('next-intl/server',()=>({getLocale:async()=>'en',getTranslations:async()=>((key:string)=>key)}));
// The checkpoint is real. Only where a test names an outcome that no helper's card can have today does it answer that one.
const checkpoint=vi.hoisted(()=>({answers:undefined as unknown}));
vi.mock('../core/checkpoint/contract-path',async importOriginal=>{
 const real=await importOriginal<typeof import('../core/checkpoint/contract-path')>();
 return {...real,confirmContractChange:(...args:Parameters<typeof real.confirmContractChange>)=>checkpoint.answers===undefined
  ?real.confirmContractChange(...args):Promise.resolve(checkpoint.answers as Awaited<ReturnType<typeof real.confirmContractChange>>)};
});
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
import AgentHelpersPage from '../app/assistant/helpers/page';
import {AgentHelpersScreen} from '../components/agent-helpers/helpers-screen';
import type {AgentHelpersPageData} from '../components/agent-helpers/reads';
import {cancelAgentRunAction,confirmAgentRunCardAction,discardAgentRunCardAction,openAgentRunCardAction} from '../app/today-agent-run-actions';
import {grantAgentHelperAction,stopAgentHelperAction} from '../app/assistant/helpers/actions';
import {orderedTodayRuns} from '../components/today/agent-runs-slot';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addCalendarDays} from '../lib/hr-date-calendar';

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
 // a57a182b: the checkpoint can refuse only the answer a person gave. Leave refused it, so the person reads that, and not that Today is unavailable.
 it('says that Leave refused it when the owner refuses the answer, and the card stays open',async()=>{
  checkpoint.answers={outcome:'answer_refused',code:'replaces_annual_leave'};
  try{
   expect(await confirmAgentRunCard(emp.ctx,first.runId,first.cardId,{reason:'Fictional'})).toEqual({kind:'refused',reason:'ownerRefused'});
   browser.ctx=emp.ctx;
   expect(await confirmAgentRunCardAction({runId:first.runId,reviewId:first.cardId,shownDigest:'a'.repeat(64),reason:'Fictional'})).toEqual({kind:'refused',reason:'ownerRefused'});
  }finally{checkpoint.answers=undefined;browser.ctx=undefined;}
  expect(await cardState(first.cardId)).toEqual({state:'prepared',decided_by:null});
  expect(await requestsOn(emp.employmentId,first.day)).toBe(0);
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

/** The props a component was given somewhere in a server-rendered tree (the page is not rendered further). */
function propsOf(node:unknown,type:unknown):Record<string,unknown>|null{
 if(Array.isArray(node)){for(const child of node){const found=propsOf(child,type);if(found)return found;}return null;}
 if(!node||typeof node!=='object')return null;
 const element=node as {type?:unknown;props?:Record<string,unknown>};
 if(element.type===type)return element.props??null;
 return element.props?propsOf(element.props.children,type):null;
}
async function helpersPage(query:Record<string,string>={}):Promise<AgentHelpersPageData>{
 const props=propsOf(await AgentHelpersPage({searchParams:Promise.resolve(query)}),AgentHelpersScreen);
 if(!props)throw new Error('the page drew no AI helpers screen');
 return props.data as AgentHelpersPageData;
}
/** Ceilings, first values: the logged counts are the figures to report, and a ceiling only stops them growing unnoticed.
 * The page sends, side by side: whether the person may use AI Centre, the stop switch, their helpers with key 1, a page
 * of runs; then the companies they may name and the agents (ADR 2026-12-14 S7 section 6 counts the first three services'
 * reads; the page's own access and stop checks, and the grant form's two reads, are the rest). */
const HELPERS_PAGE_STATEMENTS_MAX=8,HELPERS_PAGE_TRANSACTIONS_MAX=7;
/** Confirming or declining a card (identity statements included): the owner's card check, then the checkpoint's confirm
 * with the Leave owner's preview and write, as the chat's change cards (test/change-cards-db.test.ts, 80) plus the run's. */
const CARD_ANSWER_STATEMENTS_MAX=100;
/** Cancel (identity statements included): the definer, then the stopped run's summary. */
const CANCEL_STATEMENTS_MAX=30;
/** Turning the helper on: the person's access, key 1 and the agents side by side, then the grant's two statements. */
const GRANT_STATEMENTS_MAX=6;

describe('the screens over these services',()=>{
 it('draws the AI helpers page from the person\'s own helper, key 1, the companies they may name and keyset pages of runs',async()=>{
  const [company]=await owner.client<{name:string}[]>`select legal_name as name from public.company where id=${b.companyId}::uuid`;
  browser.ctx=emp.ctx;
  const observed=await observeStatements(()=>helpersPage());
  console.info('[read budget] AI helpers page (screen): '+work(observed.statements).length+' statements, '+observed.transactions+' transaction(s), '
   +Math.round(observed.ms)+' ms');
  expect(work(observed.statements).length).toBeLessThanOrEqual(HELPERS_PAGE_STATEMENTS_MAX);
  expect(observed.transactions).toBeLessThanOrEqual(HELPERS_PAGE_TRANSACTIONS_MAX);
  const data=observed.result;
  expect(data).toMatchObject({mayUse:true,enabled:true,aiStopped:false,paged:false,next:null,
   caps:{maxValidityDays:90,maxRunsPerDay:24,maxStepsPerRun:8,maxChangesPerDay:20}});
  expect(data.helpers.map(helper=>[helper.mandateId,helper.companies.map(c=>c.companyId).sort(),helper.limits,helper.notify]))
   .toEqual([[mandateId,[b.companyId,companyB].sort(),LIMITS,'each_action']]);
  expect(data.runs.map(run=>run.runId)).toEqual([second.runId,first.runId]);
  // Only the company where the grantor is employed is theirs to name; the Leave agent is set up.
  expect(data.grant).toEqual({companies:[{companyId:b.companyId,name:company.name}],agentReady:true});
  expect(data.today).toBe(todayInKualaLumpur());
  expect(data.maxDay).toBe(addCalendarDays(data.today,90));
  expect(data.defaultDay).toBe(addCalendarDays(data.today,30));
  // The next page from the newest run's cursor, as the "Older runs" link carries it.
  const later=await helpersPage({before:data.runs[0].createdAt,beforeId:data.runs[0].runId});
  expect(later.runs.map(run=>run.runId)).toEqual([first.runId]);
  expect(later.paged).toBe(true);
  // A colleague: no helper, no runs, and the form for their own company.
  browser.ctx=bob.ctx;
  const theirs=await helpersPage();
  expect([theirs.helpers,theirs.runs]).toEqual([[],[]]);
  expect(theirs.grant?.companies.map(c=>c.companyId)).toEqual([b.companyId]);
 });

 it('opens, confirms and declines a run\'s card through Today\'s actions, for the grantor alone',async()=>{
  const third=await waitingOnCard(days[2]),fourth=await waitingOnCard(days[3]);
  // Signed out, a colleague, a group administrator: refused, the first before any statement.
  browser.ctx=undefined;
  expect(await observeStatements(()=>openAgentRunCardAction(third.runId))).toMatchObject({result:{kind:'refused',reason:'access'},statements:[]});
  for(const who of [bob,hrGroup]){
   browser.ctx=who.ctx;
   expect(await openAgentRunCardAction(third.runId),who.userId).toEqual({kind:'refused',reason:'access'});
   expect(await confirmAgentRunCardAction({runId:third.runId,reviewId:third.cardId,shownDigest:'a'.repeat(64)}),who.userId)
    .toEqual({kind:'refused',reason:'access'});
   expect(await discardAgentRunCardAction({runId:fourth.runId,reviewId:fourth.cardId}),who.userId).toEqual({kind:'refused',reason:'access'});
  }
  for(const card of [third,fourth])expect(await cardState(card.cardId)).toEqual({state:'prepared',decided_by:null});

  browser.ctx=emp.ctx;
  const service=await observeStatements(()=>openAgentRunCard(emp.ctx,third.runId));
  const opened=await observeStatements(()=>openAgentRunCardAction(third.runId));
  console.info('[read budget] Today card open (action): '+work(opened.statements).length+' statements, '+opened.transactions+' transaction(s); owner '
   +work(service.statements).length);
  expect(opened.transactions).toBe(1);
  expect(work(opened.statements).length).toBeLessThanOrEqual(work(service.statements).length);
  const card=opened.result;
  if(card.kind!=='card'||service.result.kind!=='card')throw new Error('no card: '+card.kind);
  expect(card).toMatchObject({reviewId:third.cardId,change:'apply',reasonField:true,remarkField:false,
   view:{leaveType:'Annual Leave',startDate:third.day,endDate:third.day,days:1,durationType:'full_day'}});
  expect(card.shownDigest).toBe(service.result.reviewedDigest);
  expect(Date.parse(card.expiresAt)).toBeGreaterThan(Date.now());
  // A digest that is not one is refused by the owner; nothing is decided.
  expect(await confirmAgentRunCardAction({runId:third.runId,reviewId:third.cardId,shownDigest:'not-a-digest'})).toEqual({kind:'refused',reason:'invalid'});
  expect(await cardState(third.cardId)).toEqual({state:'prepared',decided_by:null});

  const confirmed=await observeStatements(()=>confirmAgentRunCardAction({runId:third.runId,reviewId:third.cardId,shownDigest:card.shownDigest,
   reason:'Fictional confirmed on the Today card'}));
  console.info('[read budget] Today card confirm (action): '+confirmed.statements.length+' statements, '+confirmed.transactions+' transaction(s)');
  expect(confirmed.result).toEqual({kind:'done'});
  expect(confirmed.statements.length).toBeLessThanOrEqual(CARD_ANSWER_STATEMENTS_MAX);
  expect(await cardState(third.cardId)).toEqual({state:'committed',decided_by:emp.userId});
  expect(await requestsOn(emp.employmentId,third.day)).toBe(1);
  expect(await openAgentRunCardAction(third.runId)).toEqual({kind:'noCard'});

  const discarded=await observeStatements(()=>discardAgentRunCardAction({runId:fourth.runId,reviewId:fourth.cardId}));
  console.info('[read budget] Today card discard (action): '+discarded.statements.length+' statements, '+discarded.transactions+' transaction(s)');
  expect(discarded.result).toEqual({kind:'discarded'});
  expect(discarded.statements.length).toBeLessThanOrEqual(CARD_ANSWER_STATEMENTS_MAX);
  expect(await cardState(fourth.cardId)).toMatchObject({state:'declined'});
  expect(await requestsOn(emp.employmentId,fourth.day)).toBe(0);
  expect(await confirmAgentRunCardAction({runId:fourth.runId,reviewId:fourth.cardId,shownDigest:card.shownDigest})).toMatchObject({kind:'refused'});
  expect(await requestsOn(emp.employmentId,fourth.day)).toBe(0);
 });

 it('cancels the grantor\'s own open run through Today\'s action, ending it at once',async()=>{
  const admitted=await startLeaveSkillRun(emp.ctx,{mandateId,companyId:b.companyId,intent:'apply',leaveTypeId:b.annualLeaveTypeId,startDate:days[3],
   endDate:days[3],operationKey:randomUUID()});
  browser.ctx=bob.ctx;
  expect(await cancelAgentRunAction(admitted.runId)).toEqual({kind:'refused',reason:'access'});
  browser.ctx=emp.ctx;
  expect(await observeStatements(()=>cancelAgentRunAction('not-a-run'))).toMatchObject({result:{kind:'refused',reason:'invalid'},statements:[]});
  const cancelled=await observeStatements(()=>cancelAgentRunAction(admitted.runId));
  console.info('[read budget] Today run cancel (action): '+cancelled.statements.length+' statements, '+cancelled.transactions+' transaction(s)');
  expect(cancelled.result).toEqual({kind:'cancelled',ended:true});
  expect(cancelled.statements.length).toBeLessThanOrEqual(CANCEL_STATEMENTS_MAX);
  const [run]=await owner.client<{state:string;reason:string|null}[]>`select state,outcome_reason as reason from app.ai_agent_run
   where id=${admitted.runId}::uuid`;
  expect(run).toEqual({state:'cancelled',reason:'cancelled'});
  // Again: it has ended, nothing more happens.
  expect(await cancelAgentRunAction(admitted.runId)).toEqual({kind:'cancelled',ended:true});
  // Today draws open runs first, newest first, then finished ones, most recently finished first: the cancelled run, the
  // only finished one, comes last.
  const expected=await owner.client<{id:string;state:string}[]>`select id::text,state from app.ai_agent_run where grantor_user_id=${emp.userId}::uuid
   order by finished_at is null desc,coalesce(finished_at,created_at) desc,id desc`;
  expect(expected.at(-1)).toEqual({id:admitted.runId,state:'cancelled'});
  expect(orderedTodayRuns(await readTodayAgentRuns(emp.ctx)).map(run=>[run.runId,run.state])).toEqual(expected.map(row=>[row.id,row.state]));
 });

 it('turns the helper on again, replacing it, and stops it through the AI helpers page\'s actions',async()=>{
  const validUntil=addCalendarDays(todayInKualaLumpur(),5);
  const ask={companyIds:[b.companyId],validUntil,runsPerDay:3,changesPerDay:4,stepsPerRun:6,notify:'daily_summary' as const};
  browser.ctx=undefined;
  expect(await observeStatements(()=>grantAgentHelperAction(ask))).toMatchObject({result:{kind:'refused',reason:'notAllowed'},statements:[]});
  browser.ctx=emp.ctx;
  for(const bad of [{companyIds:[]},{companyIds:['not-a-company']},{validUntil:'2020-01-01'},{validUntil:'tomorrow'},{runsPerDay:25},{changesPerDay:0},
   {stepsPerRun:9},{notify:'hourly'}])
   expect(await grantAgentHelperAction({...ask,...bad} as never),JSON.stringify(bad)).toEqual({kind:'refused',reason:'invalid'});
  expect((await readMyAgentHelpers(emp.ctx)).helpers.map(helper=>helper.mandateId)).toEqual([mandateId]);

  const granted=await observeStatements(()=>grantAgentHelperAction(ask));
  console.info('[read budget] AI helper grant (action): '+work(granted.statements).length+' statements, '+granted.transactions+' transaction(s)');
  expect(granted.result).toEqual({kind:'granted'});
  expect(work(granted.statements).length).toBeLessThanOrEqual(GRANT_STATEMENTS_MAX);
  const helpers=(await readMyAgentHelpers(emp.ctx)).helpers;
  expect(helpers).toHaveLength(1);
  const helper=helpers[0];
  expect(helper.mandateId).not.toBe(mandateId);
  expect(helper).toMatchObject({notify:'daily_summary',limits:{changesPerDay:4,changesPerRun:4,runsPerDay:3,stepsPerRun:6}});
  expect(helper.companies.map(c=>c.companyId)).toEqual([b.companyId]);
  // Until the end of the chosen day in Kuala Lumpur.
  expect(helper.validUntil).toBe(new Date(`${validUntil}T23:59:59.999+08:00`).toISOString());
  const [replaced]=await owner.client<{revoked_by:string|null}[]>`select revoked_by from public.teras_mandate where id=${mandateId}::uuid`;
  expect(replaced).toEqual({revoked_by:'grantor'});

  // Stopping: not a colleague's to stop; the grantor stops it at once; then it is gone.
  browser.ctx=bob.ctx;
  expect(await stopAgentHelperAction(helper.mandateId)).toMatchObject({kind:'refused'});
  browser.ctx=emp.ctx;
  expect(await observeStatements(()=>stopAgentHelperAction('not-a-helper'))).toMatchObject({result:{kind:'refused',reason:'invalid'},statements:[]});
  const stopped=await observeStatements(()=>stopAgentHelperAction(helper.mandateId));
  console.info('[read budget] AI helper stop (action): '+work(stopped.statements).length+' statements, '+stopped.transactions+' transaction(s)');
  expect(stopped.result).toEqual({kind:'stopped'});
  expect(stopped.transactions).toBe(1);
  const [ended]=await owner.client<{revoked_by:string|null}[]>`select revoked_by from public.teras_mandate where id=${helper.mandateId}::uuid`;
  expect(ended).toEqual({revoked_by:'grantor'});
  expect(await stopAgentHelperAction(helper.mandateId)).toEqual({kind:'refused',reason:'gone'});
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
    contracts:['leave.apply@3']});
   for(const [i,other] of others.entries())await seedAgentMandate(g,{agentId,grantorUserId:other.userId,grantorPersonId:other.personId,
    companyIds:[fixture.companyIds[i%fixture.companyIds.length]],contracts:['leave.apply@3']});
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

   // Expected, from the seeds alone: open, or finished within three days; the open ones first, newest first, then the
   // finished ones, most recently finished first; at most ten.
   const shown=mine.filter(run=>run.finished===null||run.finished<3*1440);
   const expected=[...shown.filter(run=>run.finished===null).sort((x,y)=>x.created-y.created),
    ...shown.filter(run=>run.finished!==null).sort((x,y)=>(x.finished??0)-(y.finished??0))].slice(0,TODAY_AGENT_RUNS_MAX);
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
