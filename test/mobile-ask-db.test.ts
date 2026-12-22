/** AI-native P2-8, Ask on mobile (owner D5, 22 December 2026: "web first, then the mobile Ask screen in the next slice,
 * using the same server turn") — the app's Ask route and Home's Ask flag, end to end on fictional data through the REAL
 * route handlers (app/api/mobile/v2/ask, app/api/mobile/v2/home/summary): real fixture logins, the real mobile admission
 * budget, conversation switch and permit, gateway admission, provider-data capture, tool session, disclosure, checkpoint
 * and owners. Only the bearer session resolution and the provider adapter's network call are injected, and every request
 * the adapter is handed is captured. The provider-data review lookup is isolated as in test/ask-page-db.test.ts: `askPage`
 * holds the owner's staging approval of ask_page_turn_v1 (22 Dec 2026), and false stands for an installation without it.
 *
 *  1. Not available: the setting off, another company listed, the contract not approved, or the conversation closed to
 *     the person answer `not_available` with no provider call (the phone has no old chat), and Home does not offer Ask.
 *     With the setting off, Home's summary sends no statement for Ask.
 *  2. The body names the question and the continuation only: a company, a person or anything else is 400, before a turn.
 *  3. Switched on: the provider is sent exactly what the web's floating chat sends for the same question (the five fixed
 *     tools, the caller's own catalogue; nothing new), and another person's record is refused.
 *  4. Leakage: no record id, exact figure, note or identity in what the provider is sent; the phone gets its own figure
 *     and no record id.
 *  5. The reply arrives as plain text with its screens; the continuation carries the conversation; a bad one is the turn's
 *     own refusal, before any provider call.
 *  6. Leave card (D3): prepared, nothing changes, and the phone gets its summary without its record id, digest or key.
 *  7. Statements per question: no more than the web's streamed turn sends for the same question.
 *  8. The deadline (inside the proxy's read timeout): a model still answering when it passes gives `took_too_long` at
 *     once; the turn then makes no further provider call and runs no tool, stores and learns nothing, and keeps its
 *     trace and the spend of the call in flight, as the web's turn does for a person who left. */
import {randomUUID} from 'node:crypto';
import {and,count,desc,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
const review=vi.hoisted(()=>({askPage:true}));
// As test/ask-page-db.test.ts: teras_harness_turn_v1 held approved so these tests do not depend on this branch's
// provider-data manifest (the coordinator re-binds it). ask_page_turn_v1 has the owner's staging approval since 22 Dec 2026
// (01:11:34Z): `askPage` true holds it approved; false stands for an installation or a transform digest without that
// approval, so the not-approved path stays tested: pending, and the gate refuses it as the real gate refuses a contract
// with no record ('unreviewed').
vi.mock('../lib/ai/provider-data-reviews',async original=>{const actual=await original<typeof import('../lib/ai/provider-data-reviews')>();
 const {AiPrivacyGateError}=await import('../lib/ai/provider-privacy-error');
 const approved=(contractId:string)=>contractId==='teras_harness_turn_v1'||(contractId==='ask_page_turn_v1'&&review.askPage);
 const withheld=(contractId:string)=>contractId==='ask_page_turn_v1'&&!review.askPage;
 return{...actual,providerDataReviewStatus:(contractId:string)=>approved(contractId)?'approved':withheld(contractId)?'pending':actual.providerDataReviewStatus(contractId),
  assertProviderDataContractReviewed:(contractId:string,digest:string)=>{if(approved(contractId))return;
   if(withheld(contractId))throw new AiPrivacyGateError('unreviewed');actual.assertProviderDataContractReviewed(contractId,digest);}};});
let caller:SessionContext|undefined;
vi.mock('../lib/session',async original=>({...await original<typeof import('../lib/session')>(),getMobileSession:async()=>caller}));
import * as schema from '../db/schema';
import {terasOutcomeRecord} from '../db/teras-schema';
import {terasChat} from '../db/teras-chat-schema';
import type {SessionContext} from '../db/client';
import {grantAssistant} from '../core/assistant-grant';
import {hireEmployee,setReportingLine} from '../core/org';
import {allowedCompanies} from '../core/read';
import {homeSummaryV2} from '../core/mobile-notifications';
import {myCurrentLeaveCards} from '../packs/leave/service';
import {requestAttendanceCorrection} from '../packs/attendance/service';
import {setWorkerSwitch} from '../core/agent-registry/controls';
import {conversationRoute} from '../core/teras-wiring/switch';
import {runConversationTurn,type ConversationStream,type ConversationTurn} from '../core/teras-wiring/turn';
import {ASK_PAGE_COMPANIES_VAR} from '../core/teras-wiring/ask-page';
import {openToolSession} from '../core/tool-catalogue';
import {storeTurn} from '../app/assistant/turn-stream';
import {askOffered,askOnMobile} from '../lib/mobile-api/ask-routes';
import {AskResultV2} from '../lib/mobile-api/v2/ask';
import {openrouterAdapter} from '../lib/ai/providers/openrouter';
import type {ConverseArgs,ConverseResult,ConverseStreamEvent} from '../lib/ai/types';
import {todayInKualaLumpur} from '../lib/hr-date';
import {bookableWeekdays} from './helpers/leave-year-days';
import {observeStatements} from './helpers/statement-observer';
import {stubOperatorAiAccount} from './helpers/operator-ai-account';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,seedEntitlement,setModule,type Base} from './harness';

const askRoute=await import('../app/api/mobile/v2/ask/route');
const homeRoute=await import('../app/api/mobile/v2/home/summary/route');

type Person=Readonly<{ctx:SessionContext;employmentId:string;personId:string;userId:string}>;
let b:Base,other:Base,hr:Person,manager:Person,employee:Person,outsider:Person,correctionId:string;
/** The reason the employee typed on their own attendance request: a note no contract sends. */
const NOTE='Fictional ask-mobile forgotten clock';
const FIXED=['find','describe','read','preview','run','final_answer'];
/** A record id anywhere: dashed or as 32 hex standing alone. */
const RECORD_ID=/(?<![0-9a-f])[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}(?![0-9a-f])/i;
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]});
function calendarDate(offset:number){const value=new Date(todayInKualaLumpur()+'T12:00:00Z');value.setUTCDate(value.getUTCDate()+offset);return value.toISOString().slice(0,10);}

async function hire(name:string,role:'employee'|'manager'|'hr_admin',departmentId:string,assistant=true):Promise<Person>{
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);if(assistant)await grantAssistant(group(),{appUserId:userId});
 await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId:hired.employmentId,leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'17.25',effectiveOn:todayInKualaLumpur()});
 return{ctx:{...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:null}]} as SessionContext,
  employmentId:hired.employmentId,personId:hired.personId,userId};
}

type Step=(args:ConverseArgs,index:number)=>Partial<ConverseResult>;
/** Every request the provider was handed, in order, counted when the call starts (a call in flight counts). */
const sent:ConverseArgs[]=[];
/** The provider adapter, scripted for both ways a turn calls it: streamed (the web's chat and the phone's turn, each
 * call's tool calls as one fragment) and whole. `delayMs` holds a call's answer back: a slow model. */
function script(steps:readonly Step[],options:Readonly<{delayMs?:(index:number)=>number;returned?:(index:number)=>void}>={}){
 sent.length=0;
 const answer=async(args:ConverseArgs):Promise<ConverseResult>=>{
  const index=sent.length;sent.push(JSON.parse(JSON.stringify(args)));
  const wait=options.delayMs?.(index)??0;if(wait>0)await new Promise(done=>setTimeout(done,wait));
  const step=steps[index]??(()=>final('Script ended.'));
  options.returned?.(index);
  return{text:'',toolCalls:[],stop:'tool_use',usage:{inputTokens:120,outputTokens:30,cachedInputTokens:0},usageReported:true,...step(args,index)} as ConverseResult;
 };
 vi.spyOn(openrouterAdapter as Required<typeof openrouterAdapter>,'converseStream').mockImplementation(async(_cfg,args,onEvent:(event:ConverseStreamEvent)=>void)=>{
  const result=await answer(args);onEvent({kind:'response'});
  for(const [index,row] of result.toolCalls.entries())onEvent({kind:'tool_call',index,name:row.name,arguments:JSON.stringify(row.input)});
  return result;
 });
 vi.spyOn(openrouterAdapter,'converse').mockImplementation(async(_cfg,args)=>answer(args));
}
const calls=(...rows:readonly (readonly [string,Record<string,unknown>])[]):Partial<ConverseResult>=>
 ({toolCalls:rows.map(([name,input])=>({id:'p-'+randomUUID().slice(0,8),name,input})),stop:'tool_use'});
const call=(name:string,input:Record<string,unknown>={})=>calls([name,input]);
const final=(reply:string,mode='answer')=>call('final_answer',{mode,slot:null,reply});
const pairs=(input:Record<string,string>)=>Object.entries(input).map(([name,value])=>({name,value}));
const toolTexts=(args:ConverseArgs)=>args.turns.flatMap(row=>row.role==='tool'?row.results.map(result=>result.content):[]);
const unfenced=(content:string):unknown=>JSON.parse(content.split('\n').slice(1,-1).join('\n'));
const lastTool=(args:ConverseArgs)=>unfenced(toolTexts(args).at(-1)!) as Record<string,unknown>;
const providerInput=(args:ConverseArgs)=>JSON.stringify({system:args.system,turns:args.turns,tools:args.tools});
/** The request as a whole, with the two values that differ on every run by design: the turn's fence nonce and the
 * scripted call ids. */
const comparable=(args:ConverseArgs)=>providerInput(args).replace(/nonce=\\"[A-Za-z0-9_-]+\\"/g,'nonce').replace(/p-[0-9a-f]{8}/g,'p-id');
const toolNames=(args:ConverseArgs)=>args.tools.map(tool=>tool.name);

const URL0='http://localhost/api/mobile/v2';
/** One question from the app, as it sends it: a bearer session (injected), JSON, the app's language. */
async function post(who:Person,body:unknown){
 caller=who.ctx;
 const res=await askRoute.POST(new Request(URL0+'/ask',{method:'POST',headers:{'content-type':'application/json','accept-language':'en'},body:JSON.stringify(body)}));
 const json=await res.json() as Record<string,unknown>;
 return{status:res.status,body:json,answer:res.status===200?AskResultV2.parse(json):null};
}
async function home(who:Person){
 caller=who.ctx;
 const res=await homeRoute.GET(new Request(URL0+'/home/summary'));
 return{status:res.status,body:await res.json() as Record<string,unknown>};
}
/** The web's streamed writer for a person who stays to the end (app/assistant/turn-stream.ts handleTurnStream). */
const webWriter=():ConversationStream=>({origin:Date.now(),gone:()=>false,emit:()=>undefined});
/** The web's floating chat for the same person and question, with no page area, streamed as the browser's chat is
 * (core/teras-wiring/turn.ts, as app/assistant/turn-stream.ts runs it). */
async function webAsk(who:Person,question:string):Promise<ConversationTurn>{
 const route=await conversationRoute(who.ctx);if(route.route!=='harness')throw Error('Expected the harness route.');
 return runConversationTurn(who.ctx,route,{question,companyId:b.companyId,locale:'en',page:{area:null}},webWriter());
}
const reviewIds=async()=>(await owner.client<{id:string}[]>`select id::text as id from app.ai_change_review where tenant_id=${b.tenantId}::uuid`).map(row=>row.id);
const leaveRows=()=>owner.db.select({id:schema.leaveRequest.id,status:schema.leaveRequest.status}).from(schema.leaveRequest).where(eq(schema.leaveRequest.tenantId,b.tenantId));
const exchangesOf=async(who:Person)=>(await owner.db.select({n:count()}).from(schema.assistantExchange).where(eq(schema.assistantExchange.appUserId,who.userId)))[0].n;
const latestTraceOf=async(who:Person)=>{const [row]=await owner.db.select({trace:terasOutcomeRecord.trace}).from(terasOutcomeRecord)
 .where(eq(terasOutcomeRecord.askedByUserId,who.userId)).orderBy(desc(terasOutcomeRecord.recordedAt)).limit(1);
 return row?.trace as {budgets:{timing:Record<string,unknown>};outcome:{fallback:boolean};calls:{tool:string}[]}|undefined;};
const chatsOf=async(who:Person)=>(await owner.db.select({n:count()}).from(terasChat).where(and(eq(terasChat.tenantId,b.tenantId),eq(terasChat.appUserId,who.userId))))[0].n;
const until=async(check:()=>Promise<boolean>,label:string,ms=15_000)=>{const end=Date.now()+ms;
 while(!await check()){if(Date.now()>end)throw Error('Timed out waiting for '+label+'.');await new Promise(done=>setTimeout(done,25));}};
const driverSetUp=(text:string)=>/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);
const counted=(statements:readonly {sql:string}[])=>statements.filter(statement=>!driverSetUp(statement.sql));

function stubs(){
 vi.stubEnv('AI_CONFIG_SECRET','fictional-ask-mobile-passphrase-0123456789');
 vi.stubEnv('TERAS_PROPOSAL_SECRET','fictional-ask-mobile-proposal-secret-0123456789abcdef');
 stubOperatorAiAccount({provider:'openrouter',model:'fictional/model',apiKey:'fictional-no-network-key',allowedProviders:['azure'],allowFallbacks:false,sort:'latency'});
}
beforeAll(async()=>{
 stubs();
 await migrateTestDb();await resetDb();
 b=await seedAttendanceSubmissionBase();
 for(const code of ['assistant','attendance'])await setModule(b.tenantId,code,'active');
 await seedEntitlement(adminCtx(b),{leaveTypeId:b.annualLeaveTypeId,annualDays:17.25,validFrom:'2020-01-01'});
 hr=await hire('Fictional Ask Mobile Administrator','hr_admin',b.deptB);
 manager=await hire('Fictional Ask Mobile Lead','manager',b.deptB);
 employee=await hire('Fictional Ask Mobile Employee','employee',b.deptA);
 outsider=await hire('Fictional Ask Mobile Outsider','employee',b.deptA,false);
 await setReportingLine(group(),{subordinateEmploymentId:employee.employmentId,managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:'2020-01-01'});
 correctionId=(await requestAttendanceCorrection(employee.ctx,{employmentId:employee.employmentId,date:calendarDate(-1),checkIn:'09:00',checkOut:'18:00',reason:NOTE,
  requestKind:'incomplete_entry'})).correctionId;
 other=await seedBase();
 await setWorkerSwitch(hr.ctx,{workerId:'conversation',enabled:true});
},180_000);
beforeEach(()=>{stubs();review.askPage=true;vi.stubEnv(ASK_PAGE_COMPANIES_VAR,b.companyId);});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();caller=undefined;});
afterAll(closeAll);

describe('not available: the phone has no old chat',()=>{
 it('the setting off, another company listed, or the contract not approved: not_available, no provider call, no Ask on Home',async()=>{
  for(const [setting,approved] of [['',true],[other.companyId,true],[b.companyId,false]] as const){
   vi.stubEnv(ASK_PAGE_COMPANIES_VAR,setting);review.askPage=approved;
   script([()=>final('Never asked.')]);
   const asked=await post(employee,{question:'How much annual leave do I have?'});
   expect({status:asked.status,body:asked.body},`${setting||'off'} approved=${approved}`).toEqual({status:200,body:{outcome:'refused',code:'not_available'}});
   expect(sent).toHaveLength(0);
   expect((await home(employee)).body.ask).toEqual({status:'ok',enabled:false});
  }
 },60_000);
 it('a person the conversation is closed to (no Assistant grant): not_available, no provider call, no Ask on Home',async()=>{
  script([()=>final('Never asked.')]);
  expect((await post(outsider,{question:'How much annual leave do I have?'})).body).toEqual({outcome:'refused',code:'not_available'});
  expect(sent).toHaveLength(0);
  expect((await home(outsider)).body.ask).toEqual({status:'ok',enabled:false});
  // The same company, a person it is open to: Home offers Ask.
  expect((await home(employee)).body.ask).toEqual({status:'ok',enabled:true});
 },60_000);
 it('with the setting off, Home\'s summary sends no statement for Ask; on, a bounded read with no lock',async()=>{
  vi.stubEnv(ASK_PAGE_COMPANIES_VAR,'');
  await homeSummaryV2(employee.ctx,askOffered);// warm: both runs below start from the same state
  const without=await observeStatements(()=>homeSummaryV2(employee.ctx));
  const off=await observeStatements(()=>homeSummaryV2(employee.ctx,askOffered));
  expect(off.result.ask).toEqual({status:'ok',enabled:false});
  expect(counted(off.statements).length).toBe(counted(without.statements).length);
  vi.stubEnv(ASK_PAGE_COMPANIES_VAR,b.companyId);
  const onlyAsk=await observeStatements(()=>askOffered(employee.ctx));
  console.info(`[read budget] Home's Ask part, switched on: ${counted(onlyAsk.statements).length} statements, ${onlyAsk.transactions} transaction(s)`);
  expect(onlyAsk.result).toBe(true);
  expect(onlyAsk.transactions).toBeLessThanOrEqual(2);
  for(const statement of onlyAsk.statements)expect(statement.sql).not.toMatch(/\bfor\s+(?:no\s+key\s+)?(?:update|share)\b|\block\s+table\b/i);
 },60_000);
});

describe('the body',()=>{
 it('names the question and the continuation only: a company, a person or anything else is 400, before any turn',async()=>{
  script([()=>final('Never asked.')]);
  for(const body of [{question:'How much leave do I have?',companyId:other.companyId},{question:'How much leave do I have?',employmentId:manager.employmentId},
   {question:'How much leave do I have?',page:{area:'admin'}},{question:'   '},{question:'x'.repeat(2001)},{}]){
   const asked=await post(employee,body);
   expect({status:asked.status,body:asked.body},JSON.stringify(body).slice(0,80)).toEqual({status:400,body:{error:'bad_request'}});
  }
  expect(sent).toHaveLength(0);
 },60_000);
});

describe('switched on: the same turn as the web',()=>{
 it('sends the provider exactly what the web\'s floating chat sends: the five fixed tools and the caller\'s own catalogue',async()=>{
  const question='Which leave tools can I use?';
  let matches:{name:string}[]=[];
  script([()=>call('find',{query:'leave'}),args=>{matches=lastTool(args).matches as {name:string}[];return final('I can show you your leave.');}]);
  const asked=await post(employee,{question});
  expect(asked.answer).toMatchObject({outcome:'answered',reply:'I can show you your leave.',links:[],cards:[],privacyNotice:null});
  const phone=[...sent];
  expect(phone).toHaveLength(2);expect(toolNames(phone[0])).toEqual(FIXED);
  const own=new Set((await openToolSession(employee.ctx,{companyId:b.companyId})).tools.map(entry=>entry.name));
  expect(matches.length).toBeGreaterThan(0);
  for(const match of matches)expect(own.has(match.name),match.name).toBe(true);
  expect(own.has('payroll.runs')).toBe(false);
  // The web's floating chat, the same person and question, no page area: nothing new reaches the provider from the phone.
  script([()=>call('find',{query:'leave'}),()=>final('I can show you your leave.')]);
  const web=await webAsk(employee,question);
  expect(web.reply).toBe('I can show you your leave.');
  expect(providerInput(phone[0])).toBe(providerInput(sent[0]));
  expect(phone.map(comparable)).toEqual(sent.map(comparable));
 },60_000);
 it('refuses another person\'s record by id, and never echoes it',async()=>{
  script([()=>calls(['read',{name:'leave.balance',input:pairs({employmentId:manager.employmentId})}],['read',{name:'leave.balance',input:pairs({companyId:other.companyId})}]),
   ()=>final('Here is your own balance only.')]);
  const asked=await post(employee,{question:'How much leave does my manager have?'});
  expect(asked.answer).toMatchObject({outcome:'answered',reply:'Here is your own balance only.'});
  const refusals=toolTexts(sent[1]).map(unfenced) as {refusal:{kind:string;issues:{code:string}[]}}[];
  expect(refusals.map(row=>[row.refusal.kind,row.refusal.issues[0].code])).toEqual([['invalid_input','raw_id'],['invalid_input','raw_id']]);
  for(const text of toolTexts(sent[1]))for(const held of [manager.employmentId,other.companyId,'Fictional Ask Mobile Lead'])expect(text).not.toContain(held);
 },60_000);
});

describe('what the provider is sent, and what the phone gets (leakage)',()=>{
 it('no record id, exact figure, note or identity reaches the provider; the phone gets its own figure and no record id',async()=>{
  script([()=>calls(['read',{name:'attendance.own_requests'}],['read',{name:'leave.balance'}]),
   args=>{const row=(lastTool(args).output as {annualLeave:boolean;canApplyFor:string}[]).find(item=>item.annualLeave)!;
    return final('You can apply for '+/\{\{F\d+\}\}/.exec(row.canApplyFor)![0]+' days of annual leave.');}]);
  const asked=await post(employee,{question:'Show my attendance requests and my leave balance.'});
  const cards=await myCurrentLeaveCards(employee.ctx,employee.employmentId,{today:todayInKualaLumpur()});
  const figure=String(cards.find(card=>card.annualLeave)!.canApplyFor);
  expect(asked.answer).toMatchObject({outcome:'answered',reply:'You can apply for '+figure+' days of annual leave.'});
  for(const request of sent){
   const input=providerInput(request);
   expect(RECORD_ID.exec(input)?.[0]??null).toBeNull();
   for(const held of [figure,NOTE,correctionId,employee.employmentId,employee.personId,employee.userId,b.tenantId,b.companyId,b.annualLeaveTypeId,'@fixture.test'])
    expect(input,held).not.toContain(held);
  }
  // The phone's answer carries no record id either (its continuation is the turn's signed token, opaque to it).
  const {continuation,...shown}=asked.body as {continuation:string};
  expect(typeof continuation).toBe('string');
  expect(RECORD_ID.exec(JSON.stringify(shown))?.[0]??null).toBeNull();
 },60_000);
});

describe('the reply and the conversation',()=>{
 it('arrives as plain text with the screen it links, and the continuation carries the conversation',async()=>{
  script([()=>call('read',{name:'leave.balance'}),()=>final('See **your balance** on [My Leave](/leave).')]);
  const first=await post(employee,{question:'Where do I see my leave balance?'});
  expect(first.answer).toMatchObject({outcome:'answered',reply:'See your balance on My Leave.',links:[{screen:'leave'}],cards:[]});
  if(first.answer?.outcome!=='answered')throw Error('Expected an answer.');
  script([()=>final('Yes, on the same page.')]);
  const second=await post(employee,{question:'Is it on the same page?',continuation:first.answer.continuation});
  expect(second.answer).toMatchObject({outcome:'answered',reply:'Yes, on the same page.'});
  expect(JSON.stringify(sent[0].turns)).toContain('Where do I see my leave balance?');
 },60_000);
 it('a continuation that is not the turn\'s own is the turn\'s refusal, before any provider call',async()=>{
  script([()=>final('Never asked.')]);
  expect((await post(employee,{question:'And next month?',continuation:'fictional.not-a.token'})).body).toEqual({outcome:'refused',code:'continuation_invalid'});
  expect(sent).toHaveLength(0);
 },60_000);
});

describe('run: the Leave card (D3)',()=>{
 it('is prepared, changes nothing, and reaches the phone as its summary only',async()=>{
  const day=bookableWeekdays(1)[0],before={reviews:await reviewIds(),leave:await leaveRows()};
  script([()=>call('read',{name:'leave.balance'}),
   args=>{const row=(lastTool(args).output as {annualLeave:boolean;leaveTypeId:string}[]).find(item=>item.annualLeave)!;
    return call('run',{name:'leave.apply',input:pairs({leaveTypeId:row.leaveTypeId,startDate:day,endDate:day,durationType:'full_day'})});},
   ()=>final('A card is ready for you to review and confirm.','propose')]);
  const asked=await post(employee,{question:'Apply annual leave for me on '+day+'.'});
  if(asked.answer?.outcome!=='answered')throw Error('Expected an answer.');
  expect(asked.answer.cards).toHaveLength(1);
  expect(asked.answer.cards[0]).toMatchObject({kind:'apply',answer:'confirm',startDate:day,endDate:day,cancelDates:[],applicant:null,destination:null});
  expect(typeof asked.answer.cards[0].leaveType).toBe('string');
  expect(Object.keys((asked.body.cards as Record<string,unknown>[])[0]).sort())
   .toEqual(['answer','applicant','cancelDates','days','destination','endDate','kind','leaveType','startDate']);
  // One checkpoint record, prepared and waiting; no leave request was made.
  const added=(await reviewIds()).filter(id=>!before.reviews.includes(id));
  expect(added).toHaveLength(1);
  const [record]=await owner.client<{state:string}[]>`select state::text from app.ai_change_review where id=${added[0]}::uuid`;
  expect(record).toEqual({state:'prepared'});
  expect(await leaveRows()).toEqual(before.leave);
  const wire=JSON.stringify(asked.body);
  expect(wire).not.toContain(added[0]);
  for(const key of ['reviewId','shownDigest','confirmKey','expiresAt','href','tenantId','userId'])expect(wire).not.toContain(key);
 },60_000);
});

describe('the deadline (inside the proxy\'s read timeout)',()=>{
 it('answers took_too_long at the deadline while the model is still answering, and the turn then calls nothing more',async()=>{
  const before={exchanges:await exchangesOf(employee),chats:await chatsOf(employee),reviews:await reviewIds(),leave:await leaveRows()};
  let returned=false;
  // The model's first answer asks for a read, which would mean a second call; it arrives well after the deadline.
  script([()=>call('read',{name:'leave.balance'}),()=>final('Never reached.')],{delayMs:index=>index===0?3_500:0,returned:()=>{returned=true;}});
  caller=employee.ctx;
  const started=Date.now();
  const answered=await askOnMobile(employee.ctx,new Request(URL0+'/ask',{method:'POST',headers:{'content-type':'application/json','accept-language':'en'},
   body:JSON.stringify({question:'Summarise everything about my leave this year.'})}),2_000);
  const waited=Date.now()-started;
  expect(answered).toEqual({outcome:'refused',code:'took_too_long'});
  expect(AskResultV2.parse(answered)).toEqual(answered);
  // Answered at the deadline, without waiting for the call in flight.
  expect(returned).toBe(false);expect(waited).toBeGreaterThanOrEqual(1_900);expect(waited).toBeLessThan(3_500);
  expect(sent).toHaveLength(1);
  // The turn ends after the call in flight: no tool runs and no further call is made; its spend and trace are kept.
  await until(async()=>await exchangesOf(employee)>before.exchanges,'the accounting row');
  expect(returned).toBe(true);
  expect(sent).toHaveLength(1);
  const trace=await latestTraceOf(employee);
  expect(trace?.budgets.timing).toMatchObject({streamed:true,disconnected:true,stopped:false});
  expect(trace?.outcome.fallback).toBe(true);
  expect(trace?.calls.map(row=>row.tool)).toEqual([]);
  const [spend]=await owner.db.select({turns:schema.assistantExchange.turnCount,inputTokens:schema.assistantExchange.inputTokens}).from(schema.assistantExchange)
   .where(eq(schema.assistantExchange.appUserId,employee.userId)).orderBy(desc(schema.assistantExchange.createdAt)).limit(1);
  expect(spend).toEqual({turns:1,inputTokens:120});
  // Nothing stored, prepared or changed.
  expect(await chatsOf(employee)).toBe(before.chats);
  expect(await reviewIds()).toEqual(before.reviews);
  expect(await leaveRows()).toEqual(before.leave);
  await new Promise(done=>setTimeout(done,300));
  expect(sent).toHaveLength(1);
 },60_000);
});

describe('statements per question',()=>{
 it('sends no more statements than the web\'s streamed turn for the same question',async()=>{
  const question='How much annual leave do I have?';
  script([()=>call('read',{name:'leave.balance'}),()=>final('Here is your leave balance.')]);
  const phone=await observeStatements(()=>post(employee,{question}));
  expect(phone.result.answer).toMatchObject({outcome:'answered',reply:'Here is your leave balance.'});
  script([()=>call('read',{name:'leave.balance'}),()=>final('Here is your leave balance.')]);
  // handleTurnStream's own work after the session: the conversation scope, the route, the turn and the stored chat.
  const web=await observeStatements(async()=>{
   const conversationScope=JSON.stringify((await allowedCompanies(employee.ctx)).map(company=>company.id).sort());
   const route=await conversationRoute(employee.ctx);if(route.route!=='harness')throw Error('Expected the harness route.');
   const turn=await runConversationTurn(employee.ctx,route,{question,companyId:b.companyId,locale:'en',page:{area:null}},webWriter());
   await storeTurn(employee.ctx,{question,conversationScope,companyId:b.companyId,turn});
   return turn;
  });
  expect(web.result.reply).toBe('Here is your leave balance.');
  console.info(`[read budget] one question, phone (admission included): ${counted(phone.statements).length} statements, ${phone.transactions} transaction(s); `
   +`web streamed turn: ${counted(web.statements).length} statements, ${web.transactions} transaction(s)`);
  expect(counted(phone.statements).length).toBeLessThanOrEqual(counted(web.statements).length);
  expect(phone.transactions).toBeLessThanOrEqual(web.transactions);
 },60_000);
});
