/** AI-native rebuild P4-4 — saved asks on a customer's own team (migration 10510; owner D2, 22 December 2026), through the
 * Teams page's server actions as real fixture logins on fictional data. Run goes through the real conversation switch and
 * permit, the real gateway admission and provider-data capture, the real tool session and disclosure; only the provider
 * adapter's network call is scripted, and every request it is handed is captured. The provider-data review lookup is
 * isolated as in test/ask-page-db.test.ts: `askPage` stands for the owner's staging approval of ask_page_turn_v1. No approval
 * is claimed by this file.
 *
 *  1. A group administrator adds, changes and removes a saved ask; each change is recorded once, in the same transaction,
 *     under the Access configuration lock. An unchanged edit records nothing.
 *  2. Refused: a one-company administrator and an employee (the action, the service, row security), another tenant, the
 *     switch off, an eleventh ask, a bad instruction, a tool that is not a read. The column's own check refuses a malformed
 *     value past the service.
 *  3. Run, as a member: one Ask turn with the instruction as the question, on the five fixed tools under ask_page_turn_v1,
 *     sent exactly as the same typed question is. The session holds only the ask's tools the person's own catalogue offers:
 *     find sees nothing else, a tool outside it answers as no tool, and a tool outside the person's menu area is not theirs.
 *     A group administrator runs it with their own catalogue; someone neither on the team nor a group administrator cannot.
 *  4. None of its tools open: one plain line, and no provider call, allowance or accounting row.
 *  5. Off (either setting, or the contract not approved): one plain line, no provider call.
 *  6. Statements: Run sends no more than the same question asked in the floating chat plus the saved-ask read, and takes
 *     no lock of its own: the read none, Run exactly the Ask turn's own; a ceiling for each write.
 *  7. a708233b: an ask stored with a tool the catalogue no longer has still opens and runs with its other tools; one that
 *     names only removed tools is not shown, fails nothing and stays as stored; neither stops the team's other asks. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
const review=vi.hoisted(()=>({askPage:true}));
const browser=vi.hoisted(()=>({selected:undefined as string|undefined}));
vi.mock('../lib/ai/provider-data-reviews',async original=>{const actual=await original<typeof import('../lib/ai/provider-data-reviews')>();
 const {AiPrivacyGateError}=await import('../lib/ai/provider-privacy-error');
 const approved=(contractId:string)=>contractId==='teras_harness_turn_v1'||(contractId==='ask_page_turn_v1'&&review.askPage);
 const withheld=(contractId:string)=>contractId==='ask_page_turn_v1'&&!review.askPage;
 return{...actual,providerDataReviewStatus:(contractId:string)=>approved(contractId)?'approved':withheld(contractId)?'pending':actual.providerDataReviewStatus(contractId),
  assertProviderDataContractReviewed:(contractId:string,digest:string)=>{if(approved(contractId))return;
   if(withheld(contractId))throw new AiPrivacyGateError('unreviewed');actual.assertProviderDataContractReviewed(contractId,digest);}};});
vi.mock('next/headers',()=>({cookies:async()=>({get:(name:string)=>name==='dev_user'&&browser.selected?{value:browser.selected}:undefined,getAll:()=>[],has:()=>false}),
 headers:async()=>new Headers()}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('../lib/workos',()=>({currentWorkosSession:async()=>null}));
vi.mock('next-intl/server',async()=>{
 const [{createFormatter,createTranslator},{enWithAiCentre}]=await Promise.all([import('next-intl'),import('./helpers/ai-centre-messages')]);
 return{getLocale:async()=>'en',getFormatter:async()=>createFormatter({locale:'en',timeZone:'Asia/Kuala_Lumpur'}),
  getTranslations:async(arg?:string|{namespace?:string})=>createTranslator({locale:'en',messages:enWithAiCentre as never,namespace:(typeof arg==='string'?arg:arg?.namespace) as never})};
});
import * as schema from '../db/schema';
import {withTenant} from '../db/client';
import {getBrowserCommandSession} from '../lib/session';
import {grantAssistant} from '../core/assistant-grant';
import {hireEmployee} from '../core/org';
import {setWorkerSwitch} from '../core/agent-registry/controls';
import {conversationRoute} from '../core/teras-wiring/switch';
import {runConversationTurn} from '../core/teras-wiring/turn';
import {ASK_PAGE_COMPANIES_VAR} from '../core/teras-wiring/ask-page';
import {openToolSession} from '../core/tool-catalogue';
import {createSavedAsk,editSavedAsk,readMemberSavedAsks,readOwnTeams,readSavedAsk} from '../core/teams/own-teams';
import {createOwnTeamAction,createSavedAskAction,editSavedAskAction,removeSavedAskAction,runSavedAskAction} from '../app/control-tower/teams/actions';
import {assistantBrowserConversationScope} from '../app/assistant/conversation-scope';
import {replyLinksFor} from '../app/assistant/reply-links';
import {ConversationReply} from '../components/ai-centre/conversation-reply';
import {openrouterAdapter} from '../lib/ai/providers/openrouter';
import type {ConverseArgs,ConverseResult} from '../lib/ai/types';
import {todayInKualaLumpur} from '../lib/hr-date';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';
import {stubOperatorAiAccount} from './helpers/operator-ai-account';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,seedEntitlement,setModule,type Base} from './harness';

/** Ceilings for each write, as measured for an own team's (test/own-teams-db.test.ts). */
const MAX={create:12,edit:12,remove:12};
const FIXED=['find','describe','read','preview','run','final_answer'];
const INSTRUCTION='How much annual leave can I still apply for, and which leave tools can I use?';
/** In an administrator's menu only (Personnel), so an employee's catalogue never holds it. */
const ADMIN_ONLY='employees.compliance_deadlines';
/** Two tools the catalogue had until a708233b: a team can still hold an ask that names one. */
const REMOVED=['leave.team_minimums','leave.team_presence_for_request'];
/** In an employee's own catalogue, but not chosen for the ask. */
const NOT_CHOSEN='attendance.own_requests';
let b:Base,other:Base,hr:string,one:string,worker:string,outsider:string,companies:string[];
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]});
async function login(name:string,role:'hr_admin'|'employee',companyId:string|null=null){
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 if(companyId)await owner.db.update(schema.roleAssignment).set({companyId}).where(eq(schema.roleAssignment.appUserId,userId));
 await grantAssistant(group(),{appUserId:userId});
 await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId:hired.employmentId,leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'17.25',effectiveOn:todayInKualaLumpur()});
 return userId;
}
const as=async(who:string)=>{browser.selected=who;return getBrowserCommandSession();};
const events=async(teamId:string)=>(await owner.db.select({type:schema.domainEvent.eventType,payload:schema.domainEvent.payload,actor:schema.domainEvent.actorId})
 .from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId,teamId)).orderBy(schema.domainEvent.occurredAt)).filter(row=>row.type.startsWith('ai-own-team.ask'));
let named=0;
async function newTeam(members:readonly string[]=[]):Promise<string>{
 await as(hr);
 const name='Fictional saved-ask team '+(++named);
 expect(await createOwnTeamAction({name,job:'Answers leave questions',loops:['payroll.salary'],dial:'suggest',
  members:members.map(appUserId=>({appUserId,duty:'approves'}))})).toEqual({kind:'saved'});
 const [row]=await owner.client<{id:string}[]>`select id::text from public.ai_own_team where tenant_id=${b.tenantId}::uuid and name=${name}`;
 return row.id;
}
const storedAsks=async(teamId:string)=>(await owner.client<{asks:unknown}[]>`select asks from public.ai_own_team where id=${teamId}::uuid`)[0].asks as {id:string;instruction:string;tools:string[]}[];
async function addAsk(teamId:string,tools:readonly string[],instruction=INSTRUCTION):Promise<string>{
 await as(hr);
 expect(await createSavedAskAction({teamId,instruction,tools:[...tools]})).toEqual({kind:'saved'});
 return (await storedAsks(teamId)).at(-1)!.id;
}

type Step=(args:ConverseArgs,index:number)=>Partial<ConverseResult>;
const sent:ConverseArgs[]=[];
function script(steps:readonly Step[]){
 sent.length=0;
 // spyOn hands back the spy already in place: its earlier calls are cleared so each script counts its own.
 const spy=vi.spyOn(openrouterAdapter,'converse');spy.mockClear();
 return spy.mockImplementation(async(_cfg,args)=>{
  const index=sent.length;sent.push(JSON.parse(JSON.stringify(args)));
  const step=steps[index]??(()=>final('Script ended.'));
  return{text:'',toolCalls:[],stop:'tool_use',usage:{inputTokens:120,outputTokens:30,cachedInputTokens:0},usageReported:true,...step(args,index)};
 });
}
const calls=(...rows:readonly (readonly [string,Record<string,unknown>])[]):Partial<ConverseResult>=>
 ({toolCalls:rows.map(([name,input])=>({id:'p-'+randomUUID().slice(0,8),name,input})),stop:'tool_use'});
const call=(name:string,input:Record<string,unknown>={})=>calls([name,input]);
const final=(reply:string)=>call('final_answer',{mode:'answer',slot:null,reply});
const toolTexts=(args:ConverseArgs)=>args.turns.flatMap(row=>row.role==='tool'?row.results.map(result=>result.content):[]);
const unfenced=(content:string):unknown=>JSON.parse(content.split('\n').slice(1,-1).join('\n'));
const lastTool=(args:ConverseArgs)=>unfenced(toolTexts(args).at(-1)!) as Record<string,unknown>;
const providerInput=(args:ConverseArgs)=>JSON.stringify({system:args.system,turns:args.turns,tools:args.tools});
const toolNames=(args:ConverseArgs)=>args.tools.map(tool=>tool.name);
const exchanges=async()=>Number((await owner.client<{n:string}[]>`select count(*)::text as n from public.assistant_exchange where tenant_id=${b.tenantId}::uuid`)[0].n);
/** The tenant's accounted questions and tokens, all periods. */
const usage=async()=>(await owner.client<{questions:string;tokens:string}[]>`select coalesce(sum(exchange_count),0)::text as questions,
 coalesce(sum(input_tokens+output_tokens),0)::text as tokens from public.assistant_usage where tenant_id=${b.tenantId}::uuid`)[0];
const NO_TOOLS='None of this ask\'s tools are open to you.',NOT_AVAILABLE='Saved asks cannot be run here yet.';
// The driver's own array-type lookup, sent once on each connection the pool newly opens, is connection set-up.
const counted=(statements:readonly {sql:string}[])=>statements.filter(statement=>!/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(statement.sql));
/** A row or table lock, and the exclusive advisory lock (the Access configuration lock's write mode). */
const LOCKING=/\bfor\s+(?:no\s+key\s+)?(?:update|share)\b|\block\s+table\b/i,EXCLUSIVE=/pg_(?:try_)?advisory_xact_lock\(/i;
const ID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** Each lock a statement takes, as its text and its parameters with ids blanked: the same lock whoever takes it. */
const locks=(statements:readonly {sql:string;params:readonly unknown[]}[])=>statements.filter(row=>EXCLUSIVE.test(row.sql)||LOCKING.test(row.sql))
 .map(row=>(row.sql.replace(/\s+/g,' ').trim()+' '+JSON.stringify(row.params)).replace(ID,':id')).sort();

function secrets(){
 vi.stubEnv('AI_CONFIG_SECRET','fictional-saved-ask-passphrase-0123456789');
 vi.stubEnv('TERAS_PROPOSAL_SECRET','fictional-saved-ask-proposal-secret-0123456789abcdef');
 stubOperatorAiAccount({provider:'openrouter',model:'fictional/model',apiKey:'fictional-no-network-key',allowedProviders:['azure'],allowFallbacks:false,sort:'latency'});
}
function stubs(){
 secrets();
 vi.stubEnv(ASK_PAGE_COMPANIES_VAR,[...companies,other.companyId].join(','));
 vi.stubEnv('AIHR_OWN_TEAMS_COMPANIES',[...companies,other.companyId].join(','));
}
beforeAll(async()=>{
 secrets();
 await migrateTestDb();await resetDb();
 b=await seedAttendanceSubmissionBase();
 for(const code of ['assistant','attendance'])await setModule(b.tenantId,code,'active');
 await seedEntitlement(adminCtx(b),{leaveTypeId:b.annualLeaveTypeId,annualDays:17.25,validFrom:'2020-01-01'});
 other=await seedBase();
 companies=(await owner.client<{id:string}[]>`select id::text from public.company where tenant_id=${b.tenantId}::uuid order by id`).map(row=>row.id);
 stubs();
 hr=await login('Fictional Saved Ask Administrator','hr_admin');
 one=await login('Fictional Saved Ask Company Administrator','hr_admin',b.companyId);
 worker=await login('Fictional Saved Ask Worker','employee');
 outsider=await login('Fictional Saved Ask Outsider','employee');
 await setWorkerSwitch(await as(hr),{workerId:'conversation',enabled:true});
},180_000);
beforeEach(()=>{stubs();review.askPage=true;});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});
afterAll(closeAll);

describe('a group administrator\'s saved asks',()=>{
 it('are added, changed and removed, each change recorded once under the lock; an unchanged edit records nothing',async()=>{
  const teamId=await newTeam([worker]);
  await as(hr);
  const created=await observeStatements(()=>createSavedAskAction({teamId,instruction:'  Who is away\nthis week?  ',tools:['leave.team_away','leave.balance']}));
  expect(created.result).toEqual({kind:'saved'});
  const [ask]=await storedAsks(teamId);
  expect(ask).toEqual({id:expect.stringMatching(/^[0-9a-f-]{36}$/),instruction:'Who is away this week?',tools:['leave.balance','leave.team_away']});
  const view=await readOwnTeams(await as(hr),companies);
  if(!view.enabled)throw Error('own teams are off');
  expect(view.teams.find(row=>row.id===teamId)?.asks).toEqual([ask]);

  await as(hr);
  const edit={teamId,askId:ask.id,instruction:'Who is away next week?',tools:['leave.team_away']};
  const edited=await observeStatements(()=>editSavedAskAction(edit));
  expect(edited.result).toEqual({kind:'saved'});
  expect(await editSavedAskAction(edit)).toEqual({kind:'saved'});
  expect(await storedAsks(teamId)).toEqual([{id:ask.id,instruction:'Who is away next week?',tools:['leave.team_away']}]);

  const removed=await observeStatements(()=>removeSavedAskAction({teamId,askId:ask.id}));
  expect(removed.result).toEqual({kind:'saved'});
  expect(await removeSavedAskAction({teamId,askId:ask.id})).toEqual({kind:'refused',reason:'notFound'});
  expect(await storedAsks(teamId)).toEqual([]);

  const recorded=await events(teamId);
  expect(recorded.map(row=>row.type)).toEqual(['ai-own-team.ask-added','ai-own-team.ask-changed','ai-own-team.ask-removed']);
  expect(recorded.every(row=>row.actor===hr)).toBe(true);
  expect(recorded[0].payload).toEqual({teamId,ask});
  expect(recorded[1].payload).toEqual({teamId,askId:ask.id,from:ask,to:{id:ask.id,instruction:'Who is away next week?',tools:['leave.team_away']}});
  expect(recorded[2].payload).toEqual({teamId,ask:{id:ask.id,instruction:'Who is away next week?',tools:['leave.team_away']}});
  console.log('SAVED_ASK_WRITE_BUDGET '+JSON.stringify({create:created.statements.length,edit:edited.statements.length,remove:removed.statements.length,
   transactions:{create:created.transactions,edit:edited.transactions,remove:removed.transactions}}));
  expect(created.statements.length).toBeLessThanOrEqual(MAX.create);
  expect(edited.statements.length).toBeLessThanOrEqual(MAX.edit);
  expect(removed.statements.length).toBeLessThanOrEqual(MAX.remove);
  for(const write of [created,edited,removed])expect(write.statements.some(row=>EXCLUSIVE.test(row.sql))).toBe(true);
 },120_000);
});

describe('who and what is refused',()=>{
 it('refuses a one-company administrator and an employee, in the action, the service and row security',async()=>{
  const teamId=await newTeam([worker]);
  const askId=await addAsk(teamId,['leave.balance']);
  for(const who of [one,worker]){
   await as(who);
   expect(await createSavedAskAction({teamId,instruction:'Fictional',tools:['leave.balance']}),who).toEqual({kind:'refused',reason:'access'});
   expect(await editSavedAskAction({teamId,askId,instruction:'Taken over',tools:['leave.balance']}),who).toEqual({kind:'refused',reason:'access'});
   expect(await removeSavedAskAction({teamId,askId}),who).toEqual({kind:'refused',reason:'access'});
   await expect(createSavedAsk(await as(who),companies,{id:teamId,instruction:'Fictional',tools:['leave.balance']})).rejects.toMatchObject({code:'not_administrator'});
  }
  const changed=await withTenant(await as(one),tx=>tx.execute(sql`update public.ai_own_team set asks='[]'::jsonb,changed_by_user_id=${one}::uuid where id=${teamId}::uuid returning id`));
  expect(changed.length).toBe(0);
  expect((await storedAsks(teamId)).map(row=>row.id)).toEqual([askId]);
  expect((await events(teamId)).map(row=>row.type)).toEqual(['ai-own-team.ask-added']);
 },120_000);
 it('keeps another tenant out: it reads and changes nothing here',async()=>{
  const teamId=await newTeam([worker]);
  const askId=await addAsk(teamId,['leave.balance']);
  const outside=await createAppUser(other.tenantId,null,'hr_admin');
  const stranger={tenantId:other.tenantId,userId:outside,roles:['hr_admin' as const],grants:[{role:'hr_admin' as const,companyId:null}]};
  expect(await readSavedAsk(stranger,[other.companyId],{id:teamId,askId})).toBeNull();
  await expect(editSavedAsk(stranger,[other.companyId],{id:teamId,askId,instruction:'Taken over',tools:['leave.balance']})).rejects.toMatchObject({code:expect.stringMatching(/^(not_found|not_administrator)$/)});
  const changed=await withTenant(stranger,tx=>tx.execute(sql`update public.ai_own_team set asks='[]'::jsonb,changed_by_user_id=${outside}::uuid where id=${teamId}::uuid returning id`));
  expect(changed.length).toBe(0);
  expect((await storedAsks(teamId)).map(row=>row.instruction)).toEqual([INSTRUCTION]);
 },120_000);
 it('refuses every change while the switch is off, and keeps what is stored',async()=>{
  const teamId=await newTeam();
  const askId=await addAsk(teamId,['leave.balance']);
  for(const setting of ['',randomUUID()]){
   vi.stubEnv('AIHR_OWN_TEAMS_COMPANIES',setting);
   await as(hr);
   expect(await createSavedAskAction({teamId,instruction:'Fictional',tools:['leave.balance']}),setting).toEqual({kind:'refused',reason:'off'});
   expect(await editSavedAskAction({teamId,askId,instruction:'Fictional',tools:['leave.balance']}),setting).toEqual({kind:'refused',reason:'off'});
   expect(await removeSavedAskAction({teamId,askId}),setting).toEqual({kind:'refused',reason:'off'});
   expect(await readSavedAsk(await as(hr),companies,{id:teamId,askId}),setting).toBeNull();
  }
  expect((await storedAsks(teamId)).map(row=>row.id)).toEqual([askId]);
 },120_000);
 it('names what is wrong: the instruction, a tool that is not a read, an eleventh ask, an ask that is gone',async()=>{
  const teamId=await newTeam();
  await as(hr);
  const post=(patch:Record<string,unknown>)=>createSavedAskAction({teamId,instruction:'Fictional',tools:['leave.balance'],...patch});
  expect(await post({instruction:' '})).toEqual({kind:'refused',reason:'instruction'});
  expect(await post({instruction:'x'.repeat(501)})).toEqual({kind:'refused',reason:'instruction'});
  for(const tools of [[],['leave.apply'],['leave.preview_application'],['fictional.no_such_tool'],['leave.balance','leave.balance']])
   expect(await post({tools}),JSON.stringify(tools)).toEqual({kind:'refused',reason:'tools'});
  for(let n=0;n<10;n++)expect(await post({instruction:'x'.repeat(500-n)}),String(n)).toEqual({kind:'saved'});
  expect(await post({})).toEqual({kind:'refused',reason:'full'});
  expect(await editSavedAskAction({teamId,askId:randomUUID(),instruction:'Fictional',tools:['leave.balance']})).toEqual({kind:'refused',reason:'notFound'});
  expect(await createSavedAskAction({teamId:randomUUID(),instruction:'Fictional',tools:['leave.balance']})).toEqual({kind:'refused',reason:'notFound'});
  expect(await storedAsks(teamId)).toHaveLength(10);
 },120_000);
 it('has the column refuse a malformed value past the service',async()=>{
  const teamId=await newTeam();
  const good=(patch:Record<string,unknown>={})=>({id:randomUUID(),instruction:'Fictional',tools:['leave.balance'],...patch});
  const write=(value:unknown)=>owner.client`update public.ai_own_team set asks=${JSON.stringify(value)}::jsonb where id=${teamId}::uuid`;
  for(const value of [{},[1],[{}],[good({id:'not-an-id'})],[good({instruction:''})],[good({instruction:' leading'})],[good({instruction:'x'.repeat(501)})],
   [good({instruction:'bell\u0007'})],[good({instruction:7})],[good({tools:[]})],[good({tools:'leave.balance'})],[good({tools:['Leave.Balance']})],[good({tools:[1]})],
   [good({tools:Array.from({length:11},(_,n)=>'leave.tool_'+n)})],[good({instruction:undefined})],Array.from({length:11},()=>good())])
   await expect(write(value),JSON.stringify(value).slice(0,80)).rejects.toThrow(/ai_own_team_asks_check/);
  await write(Array.from({length:10},()=>good({instruction:'x'.repeat(500),tools:Array.from({length:10},(_,n)=>'leave.tool_'+n)})));
  expect(await storedAsks(teamId)).toHaveLength(10);
 },120_000);
});

describe('Run',()=>{
 it('is one Ask turn as the member who pressed it, sent as the same typed question is, on their own tools of the ask only',async()=>{
  // Independently: the worker's own catalogue has the tool not chosen and lacks the administrators' one; the administrator's has it.
  const own=new Set((await openToolSession(await as(worker),{companyId:companies[0]})).tools.map(entry=>entry.name));
  const admin=new Set((await openToolSession(await as(hr),{companyId:companies[0]})).tools.map(entry=>entry.name));
  expect([own.has('leave.balance'),own.has(NOT_CHOSEN),own.has(ADMIN_ONLY),admin.has(ADMIN_ONLY),admin.has('leave.balance')]).toEqual([true,true,false,true,true]);
  const teamId=await newTeam([worker]);
  const askId=await addAsk(teamId,['leave.balance',ADMIN_ONLY]);

  // The same words typed in the floating chat, for what the provider is first sent.
  await as(worker);
  script([()=>final('Typed.')]);
  const chat=(JSON.parse(await assistantBrowserConversationScope(await as(worker))) as string[])[0];
  const route=await conversationRoute(await as(worker));if(route.route!=='harness')throw Error('Expected the harness route.');
  await runConversationTurn(await as(worker),route,{question:INSTRUCTION,companyId:chat,locale:'en',page:{area:null}});
  const typed=sent[0];

  let matches:{name:string}[]=[];
  const outside=(name:string)=>(['describe','read','preview','run'] as const).flatMap(tool=>[[tool,{name}],[tool,{name:'fictional.no_such_tool_'+name.length}]] as const);
  const adapter=script([()=>call('find',{query:'leave'}),
   args=>{matches=lastTool(args).matches as {name:string}[];return calls(...outside(NOT_CHOSEN));},
   ()=>calls(...outside(ADMIN_ONLY)),
   ()=>call('read',{name:'leave.balance'}),
   ()=>final('You can still apply for some annual leave.')]);
  await as(worker);
  const before=await exchanges();
  const result=await runSavedAskAction({teamId,askId});
  expect(result.kind).toBe('answered');
  if(result.kind!=='answered')throw Error('Expected an answer.');
  expect(JSON.stringify(await serverTreeSnapshot(result.answer))).toContain('You can still apply for some annual leave.');
  expect(adapter).toHaveBeenCalledTimes(5);
  // What the provider is sent: the five fixed tools under the Ask instructions, the instruction as the question, exactly as typed.
  for(const request of sent)expect(toolNames(request)).toEqual(FIXED);
  expect(providerInput(sent[0])).toBe(providerInput(typed));
  expect(JSON.stringify(sent[0].turns)).toContain(INSTRUCTION);
  // find sees only the ask's tools this person's catalogue offers.
  expect(matches.map(row=>row.name)).toEqual(['leave.balance']);
  // A tool of their own catalogue the ask did not choose, and one outside their menu, answer exactly as no tool at all.
  for(const [request,name] of [[sent[2],NOT_CHOSEN],[sent[3],ADMIN_ONLY]] as const){
   const answers=toolTexts(request).slice(-8).map(unfenced);
   for(let index=0;index<8;index+=2)expect(answers[index],name).toEqual(answers[index+1]);
   expect(JSON.stringify(answers)).not.toContain(name);
  }
  expect(lastTool(sent[4])).toMatchObject({ok:true,tool:'read',name:'leave.balance'});
  // One turn, accounted as an Ask turn is.
  expect(await exchanges()).toBe(before+1);
 },120_000);
 it('runs for a group administrator with their own catalogue, and not for someone neither on the team nor a group administrator',async()=>{
  const teamId=await newTeam([worker]);
  const askId=await addAsk(teamId,['leave.balance',ADMIN_ONLY]);
  let matches:{name:string}[]=[];
  script([()=>call('find',{query:'leave deadlines'}),args=>{matches=lastTool(args).matches as {name:string}[];return final('Two tools.');}]);
  await as(hr);
  expect(await runSavedAskAction({teamId,askId})).toMatchObject({kind:'answered'});
  expect(matches.map(row=>row.name).sort()).toEqual(['leave.balance',ADMIN_ONLY].sort());
  const adapter=script([()=>final('Should not be asked.')]);
  for(const who of [outsider,one]){
   await as(who);
   expect(await runSavedAskAction({teamId,askId}),who).toEqual({kind:'refused',message:'This saved ask was removed, or you are not on its team.'});
  }
  expect(await runSavedAskAction({teamId,askId:randomUUID()})).toEqual({kind:'refused',message:'This saved ask was removed, or you are not on its team.'});
  expect(adapter).not.toHaveBeenCalled();
 },120_000);
 it('answers one plain line, with no provider call and nothing accounted, when none of its tools are open to the person',async()=>{
  const teamId=await newTeam([worker]);
  const askId=await addAsk(teamId,[ADMIN_ONLY]);
  const adapter=script([()=>final('Should not be asked.')]);
  await as(worker);
  const before={exchanges:await exchanges(),usage:await usage()};
  expect(await runSavedAskAction({teamId,askId})).toEqual({kind:'refused',message:NO_TOOLS});
  expect(adapter).not.toHaveBeenCalled();
  expect({exchanges:await exchanges(),usage:await usage()}).toEqual(before);
 },120_000);
 it('answers one plain line, with no provider call, while either setting is off or the contract is not approved',async()=>{
  const teamId=await newTeam([worker]);
  const askId=await addAsk(teamId,['leave.balance']);
  const adapter=script([()=>final('Should not be asked.')]);
  for(const off of [()=>vi.stubEnv(ASK_PAGE_COMPANIES_VAR,''),()=>vi.stubEnv('AIHR_OWN_TEAMS_COMPANIES',other.companyId),()=>{review.askPage=false;}]){
   stubs();review.askPage=true;off();
   await as(worker);
   expect(await runSavedAskAction({teamId,askId})).toEqual({kind:'refused',message:NOT_AVAILABLE});
  }
  expect(adapter).not.toHaveBeenCalled();
 },120_000);
});

describe('an ask stored with a tool that was removed (a708233b)',()=>{
 /** The asks as they were stored while the catalogue still had the tools: the service refuses them now. */
 const store=(teamId:string,asks:readonly {id:string;instruction:string;tools:readonly string[]}[])=>
  owner.client`update public.ai_own_team set asks=${JSON.stringify(asks)}::jsonb where id=${teamId}::uuid`;
 it('still opens and runs with the tool it has left; one that names only removed tools is not shown, and nothing fails',async()=>{
  const teamId=await newTeam([worker]);
  const mixed={id:randomUUID(),instruction:INSTRUCTION,tools:['leave.balance',...REMOVED]},only={id:randomUUID(),instruction:'How many people must be present?',tools:REMOVED};
  await store(teamId,[only,mixed]);
  const view=await readOwnTeams(await as(hr),companies);
  if(!view.enabled)throw Error('own teams are off');
  expect(view.teams.find(row=>row.id===teamId)?.asks).toEqual([{...mixed,tools:['leave.balance']}]);

  // The floating chat's list, for a member of the team.
  expect((await readMemberSavedAsks(await as(worker),companies)).find(row=>row.teamId===teamId)?.asks).toEqual([{...mixed,tools:['leave.balance']}]);
  let matches:{name:string}[]=[];
  script([()=>call('find',{query:'leave'}),args=>{matches=lastTool(args).matches as {name:string}[];return calls(...REMOVED.map(name=>['read',{name}] as const),['read',{name:'fictional.no_such_tool'}]);},
   ()=>final('You can still apply for some annual leave.')]);
  expect(await runSavedAskAction({teamId,askId:mixed.id})).toMatchObject({kind:'answered'});
  expect(matches.map(row=>row.name)).toEqual(['leave.balance']);
  // Asked for by name inside the run, a removed tool answers exactly as a name that never existed.
  const answers=toolTexts(sent[2]).slice(-3).map(unfenced);
  expect(answers).toHaveLength(3);
  expect(answers[0]).toEqual(answers[2]);expect(answers[1]).toEqual(answers[2]);

  const adapter=script([()=>final('Should not be asked.')]);
  expect(await runSavedAskAction({teamId,askId:only.id})).toEqual({kind:'refused',message:'This saved ask was removed, or you are not on its team.'});
  expect(adapter).not.toHaveBeenCalled();
  // Reading and running change no stored row.
  expect(await storedAsks(teamId)).toEqual([only,mixed]);
 },120_000);
 it('does not stand in the way of the team\'s other asks: they are added, changed and removed, and it stays as stored',async()=>{
  const teamId=await newTeam([worker]);
  const only={id:randomUUID(),instruction:'How many people must be present?',tools:REMOVED},mixed={id:randomUUID(),instruction:INSTRUCTION,tools:['leave.balance',...REMOVED]};
  await store(teamId,[only,mixed]);
  const added=await addAsk(teamId,['leave.team_away'],'Who is away this week?');
  await as(hr);
  // An edit saves the tools the form offers, so the removed ones leave the ask that is edited, and only that one.
  expect(await editSavedAskAction({teamId,askId:mixed.id,instruction:'How much leave is left?',tools:['leave.balance']})).toEqual({kind:'saved'});
  expect(await storedAsks(teamId)).toEqual([only,{id:mixed.id,instruction:'How much leave is left?',tools:['leave.balance']},{id:added,instruction:'Who is away this week?',tools:['leave.team_away']}]);
  expect(await removeSavedAskAction({teamId,askId:added})).toEqual({kind:'saved'});
  // Nobody can choose a removed tool again.
  for(const name of REMOVED)expect(await createSavedAskAction({teamId,instruction:'Fictional',tools:['leave.balance',name]}),name).toEqual({kind:'refused',reason:'tools'});
  expect((await storedAsks(teamId)).map(row=>row.id)).toEqual([only.id,mixed.id]);
 },120_000);
});

describe('statements',()=>{
 it('sends no more than the same question in the floating chat plus the saved-ask read, and takes no lock of its own',async()=>{
  const teamId=await newTeam([worker]);
  const askId=await addAsk(teamId,['leave.balance','leave.team_away']);
  const steps=()=>script([()=>call('read',{name:'leave.balance'}),()=>final('Here is your leave balance.')]);
  await as(worker);
  // The floating chat as the chat command runs it: the session, the conversation scope, the route, the turn and its reply.
  steps();
  const typed=await observeStatements(async()=>{
   const session=await getBrowserCommandSession();
   const companyId=(JSON.parse(await assistantBrowserConversationScope(session)) as string[])[0];
   const route=await conversationRoute(session);if(route.route!=='harness')throw Error('Expected the harness route.');
   const turn=await runConversationTurn(session,route,{question:INSTRUCTION,companyId,locale:'en',page:{area:null}});
   return ConversationReply({turn,links:await replyLinksFor(session,turn.suggestion?.reviewRoute,turn.caseRoute)});
  });
  steps();
  const run=await observeStatements(()=>runSavedAskAction({teamId,askId}));
  expect(run.result.kind).toBe('answered');
  const session=await as(worker);
  const read=await observeStatements(()=>readSavedAsk(session,companies,{id:teamId,askId}));
  expect(read.result).toMatchObject({id:askId});
  const count=(statements:readonly {sql:string}[])=>counted(statements).length;
  console.log('SAVED_ASK_RUN_BUDGET '+JSON.stringify({typed:{statements:count(typed.statements),transactions:typed.transactions},
   run:{statements:count(run.statements),transactions:run.transactions},read:{statements:count(read.statements),transactions:read.transactions}}));
  expect(read.transactions).toBe(1);
  expect(count(run.statements)).toBeLessThanOrEqual(count(typed.statements)+count(read.statements));
  expect(run.transactions).toBeLessThanOrEqual(typed.transactions+read.transactions);
  // The saved-ask read takes no lock at all. Run takes exactly the locks the same typed question takes: the Ask turn's
  // own (its AI control and principal checks join the Access configuration lock in write mode, as they do for any turn
  // that writes its accounting afterwards; core/access-configuration-lock.ts withAccessDisplayRead), and no other.
  const runLocks=locks(run.statements),typedLocks=locks(typed.statements);
  console.log('SAVED_ASK_RUN_LOCKS '+JSON.stringify({typed:typedLocks.length,run:runLocks.length,kinds:[...new Set(runLocks)]}));
  expect(locks(read.statements)).toEqual([]);
  expect(runLocks).toEqual(typedLocks);
 },120_000);
});
