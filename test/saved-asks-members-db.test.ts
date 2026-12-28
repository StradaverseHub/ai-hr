/** AI-native rebuild P4-5 — saved asks for a team's people, in the floating chat (owner, 22 December 2026: group
 * administrators build saved asks; the team's people run them; "ship, members next"). Through the floating chat's server
 * actions (app/assistant/launcher-actions.ts savedAsksForChatAction and runSavedAskFromChatAction) as real fixture logins
 * on fictional data. Run goes through the real conversation switch and permit, the real gateway admission and
 * provider-data capture, the real tool session and disclosure; only the provider adapter's network call is scripted, and
 * every request it is handed is captured. The provider-data review lookup is isolated as in test/saved-asks-db.test.ts:
 * `askPage` stands for the owner's staging approval of ask_page_turn_v1. No approval is claimed by this file.
 *
 *  1. A member lists exactly the saved asks of the active teams they are on, teams in name order: not a team they are not
 *     on, an archived team or a team with no ask. A group administrator lists only the teams they are on here.
 *  2. Kept out by the database read itself: a login of this tenant on no team, and a member of another tenant's team,
 *     list nothing of this tenant's and cannot Run its asks; row security alone shows them no row of it.
 *  3. Off: nothing listed, and nothing read, while either setting lists no company or holds a malformed entry; nothing
 *     listed while the settings do not list the chat's company or the contract is not approved, and Run is refused.
 *  4. Run from the chat, as a member, is the Teams page's Run: the provider is first sent exactly what the same question
 *     typed in the floating chat sends, on the ask's tools the person's own catalogue offers.
 *  5. Statements: the list is the session, the chat's company and one read-only transaction of two statements, with no
 *     lock; Run from the chat sends no more than the typed question plus the saved-ask read, and takes its locks only. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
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
import {readMemberSavedAsks,readSavedAsk} from '../core/teams/own-teams';
import {archiveOwnTeamAction,createOwnTeamAction,createSavedAskAction} from '../app/control-tower/teams/actions';
import {savedAskRunCompany} from '../app/control-tower/teams/own-teams-scope';
import {runSavedAskFromChatAction,savedAsksForChatAction} from '../app/assistant/launcher-actions';
import {assistantBrowserConversationScope} from '../app/assistant/conversation-scope';
import {replyLinksFor} from '../app/assistant/reply-links';
import {ConversationReply} from '../components/ai-centre/conversation-reply';
import {openrouterAdapter} from '../lib/ai/providers/openrouter';
import type {ConverseArgs,ConverseResult} from '../lib/ai/types';
import {todayInKualaLumpur} from '../lib/hr-date';
import {explainStatements,observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';
import {stubOperatorAiAccount} from './helpers/operator-ai-account';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,seedEntitlement,setModule,type Base} from './harness';

const FIXED=['find','describe','read','preview','run','final_answer'];
const INSTRUCTION='How much annual leave can I still apply for, and which leave tools can I use?';
/** In an administrator's menu only (Personnel), so an employee's catalogue never holds it. */
const ADMIN_ONLY='employees.compliance_deadlines';
const NOT_FOUND='This saved ask was removed, or you are not on its team.',NOT_AVAILABLE='Saved asks cannot be run here yet.';
let b:Base,other:Base,hr:string,worker:string,outsider:string,stranger:string,companies:string[];
/** The teams, by the letter of their fictional name; Foxtrot is another tenant's. */
const team={alpha:'',bravo:'',charlie:'',delta:'',echo:'',foxtrot:''};
const group=(base:Base)=>({...adminCtx(base),grants:[{role:'hr_admin' as const,companyId:null}]});
async function hire(base:Base,name:string){
 return hireEmployee(group(base),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
}
async function login(name:string,role:'hr_admin'|'employee'){
 const hired=await hire(b,name);
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 await grantAssistant(group(b),{appUserId:userId});
 await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId:hired.employmentId,leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'17.25',effectiveOn:todayInKualaLumpur()});
 return userId;
}
const as=async(who:string)=>{browser.selected=who;return getBrowserCommandSession();};
async function newTeam(name:string,members:readonly string[]):Promise<string>{
 await as(hr);
 expect(await createOwnTeamAction({name,job:'Answers leave questions',loops:['payroll.salary'],dial:'suggest',
  members:members.map(appUserId=>({appUserId,duty:'approves'}))})).toEqual({kind:'saved'});
 const [row]=await owner.client<{id:string}[]>`select id::text from public.ai_own_team where tenant_id=${b.tenantId}::uuid and name=${name} and archived_at is null`;
 return row.id;
}
async function addAsk(teamId:string,tools:readonly string[],instruction=INSTRUCTION):Promise<void>{
 await as(hr);
 expect(await createSavedAskAction({teamId,instruction,tools:[...tools]})).toEqual({kind:'saved'});
}
const storedAsks=async(teamId:string)=>(await owner.client<{asks:unknown}[]>`select asks from public.ai_own_team where id=${teamId}::uuid`)[0].asks as {id:string;instruction:string;tools:string[]}[];
/** What a person lists for a team: as stored, its tools in the rules' order. */
const listed=async(teamId:string,teamName:string)=>({teamId,teamName,asks:await storedAsks(teamId)});
const names=(teams:readonly {teamName:string}[])=>teams.map(row=>row.teamName);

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
const call=(name:string,input:Record<string,unknown>={}):Partial<ConverseResult>=>({toolCalls:[{id:'p-'+randomUUID().slice(0,8),name,input}],stop:'tool_use'});
const final=(reply:string)=>call('final_answer',{mode:'answer',slot:null,reply});
const toolTexts=(args:ConverseArgs)=>args.turns.flatMap(row=>row.role==='tool'?row.results.map(result=>result.content):[]);
const unfenced=(content:string):unknown=>JSON.parse(content.split('\n').slice(1,-1).join('\n'));
const lastTool=(args:ConverseArgs)=>unfenced(toolTexts(args).at(-1)!) as Record<string,unknown>;
const providerInput=(args:ConverseArgs)=>JSON.stringify({system:args.system,turns:args.turns,tools:args.tools});
const exchanges=async()=>Number((await owner.client<{n:string}[]>`select count(*)::text as n from public.assistant_exchange where tenant_id=${b.tenantId}::uuid`)[0].n);
// The driver's own array-type lookup, sent once on each connection the pool newly opens, is connection set-up.
const counted=<T extends {sql:string}>(statements:readonly T[])=>statements.filter(statement=>!/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(statement.sql));
const count=(statements:readonly {sql:string}[])=>counted(statements).length;
/** A row or table lock, and the exclusive advisory lock (the Access configuration lock's write mode). */
const LOCKING=/\bfor\s+(?:no\s+key\s+)?(?:update|share)\b|\block\s+table\b/i,EXCLUSIVE=/pg_(?:try_)?advisory_xact_lock\(/i;
const ID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** Each lock a statement takes, as its text and its parameters with ids blanked: the same lock whoever takes it. */
const locks=(statements:readonly {sql:string;params:readonly unknown[]}[])=>statements.filter(row=>EXCLUSIVE.test(row.sql)||LOCKING.test(row.sql))
 .map(row=>(row.sql.replace(/\s+/g,' ').trim()+' '+JSON.stringify(row.params)).replace(ID,':id')).sort();

function secrets(){
 vi.stubEnv('AI_CONFIG_SECRET','fictional-member-ask-passphrase-0123456789');
 vi.stubEnv('TERAS_PROPOSAL_SECRET','fictional-member-ask-proposal-secret-0123456789abcdef');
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
 hr=await login('Fictional Crew Administrator','hr_admin');
 worker=await login('Fictional Crew Member','employee');
 outsider=await login('Fictional Crew Outsider','employee');
 await setWorkerSwitch(await as(hr),{workerId:'conversation',enabled:true});
 // Created out of name order, so the list's order is the statement's.
 team.bravo=await newTeam('Fictional crew Bravo',[worker]);
 await addAsk(team.bravo,['leave.balance',ADMIN_ONLY]);
 await addAsk(team.bravo,['leave.team_away'],'Who is away this week?');
 team.alpha=await newTeam('Fictional crew Alpha',[hr,worker]);
 await addAsk(team.alpha,['leave.balance'],'How much annual leave do I have left?');
 team.charlie=await newTeam('Fictional crew Charlie',[hr]);
 await addAsk(team.charlie,['leave.requests_to_decide'],'Which leave requests wait for me?');
 team.delta=await newTeam('Fictional crew Delta',[worker]);
 team.echo=await newTeam('Fictional crew Echo',[worker]);
 await addAsk(team.echo,['leave.balance'],'An archived team\'s ask');
 await as(hr);
 expect(await archiveOwnTeamAction({id:team.echo})).toEqual({kind:'saved'});
 // Another tenant's team, with its own member, written as a fixture row past the service.
 const hired=await hire(other,'Fictional Other Tenant Member');
 stranger=await createAppUser(other.tenantId,hired.personId,'employee');
 const [foxtrot]=await owner.client<{id:string}[]>`insert into public.ai_own_team(tenant_id,name,job,loops,members,dial,created_by_user_id,changed_by_user_id,asks)
  values(${other.tenantId}::uuid,'Fictional crew Foxtrot','Answers leave questions','{payroll.salary}'::text[],${JSON.stringify([{appUserId:stranger,duty:'approves'}])}::jsonb,'suggest',
   ${other.adminUserId}::uuid,${other.adminUserId}::uuid,${JSON.stringify([{id:randomUUID(),instruction:'Who is away in the other tenant?',tools:['leave.team_away']}])}::jsonb)
  returning id::text as id`;
 team.foxtrot=foxtrot.id;
},240_000);
beforeEach(()=>{stubs();review.askPage=true;});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();});
afterAll(closeAll);

describe('the list in the floating chat',()=>{
 it('holds exactly the saved asks of the active teams the person is on, teams in name order',async()=>{
  await as(worker);
  expect(await savedAsksForChatAction()).toEqual([await listed(team.alpha,'Fictional crew Alpha'),await listed(team.bravo,'Fictional crew Bravo')]);
  // Independently: the stored rows the worker is on include a team with no ask and an archived one, neither listed.
  const rows=await owner.client<{name:string;archived:boolean;asks:number}[]>`select name,archived_at is not null as archived,jsonb_array_length(asks) as asks
   from public.ai_own_team where tenant_id=${b.tenantId}::uuid and members @> ${JSON.stringify([{appUserId:worker}])}::jsonb order by name`;
  expect(rows).toEqual([{name:'Fictional crew Alpha',archived:false,asks:1},{name:'Fictional crew Bravo',archived:false,asks:2},
   {name:'Fictional crew Delta',archived:false,asks:0},{name:'Fictional crew Echo',archived:true,asks:1}]);
  // The asks as stored: the tools in the rules' order, each ask whole.
  expect((await storedAsks(team.bravo)).map(ask=>({instruction:ask.instruction,tools:ask.tools})))
   .toEqual([{instruction:INSTRUCTION,tools:[ADMIN_ONLY,'leave.balance']},{instruction:'Who is away this week?',tools:['leave.team_away']}]);
 },120_000);
 it('gives a group administrator only the teams they are on here, though they may read every team',async()=>{
  const session=await as(hr);
  expect(names(await savedAsksForChatAction())).toEqual(['Fictional crew Alpha','Fictional crew Charlie']);
  const seen=await withTenant(session,tx=>tx.execute<{name:string}>(sql`select name from public.ai_own_team where archived_at is null order by name`));
  expect(seen.map(row=>row.name)).toEqual(['Fictional crew Alpha','Fictional crew Bravo','Fictional crew Charlie','Fictional crew Delta']);
 },120_000);
});

describe('who is kept out, by the database read',()=>{
 it('lists nothing for a login of this tenant on no team, and row security alone shows it no team',async()=>{
  const session=await as(outsider);
  expect(await savedAsksForChatAction()).toEqual([]);
  expect(await readMemberSavedAsks(session,companies)).toEqual([]);
  // Without the statement's own filter: the table's row security returns no row at all to this login.
  const seen=await withTenant(session,tx=>tx.execute<{id:string}>(sql`select id::text from public.ai_own_team`));
  expect(seen).toEqual([]);
 },120_000);
 it('lists nothing of this tenant for a member of another tenant\'s team, and this tenant\'s member nothing of theirs',async()=>{
  const session=await as(stranger);
  const theirs=await savedAsksForChatAction();
  expect(names(theirs)).toEqual(['Fictional crew Foxtrot']);
  expect(theirs[0].teamId).toBe(team.foxtrot);
  const seen=await withTenant(session,tx=>tx.execute<{id:string}>(sql`select id::text from public.ai_own_team where tenant_id=${b.tenantId}::uuid`));
  expect(seen).toEqual([]);
  // Even handed this tenant's companies, the read is bounded by the caller's own tenant.
  expect(names(await readMemberSavedAsks(session,companies))).toEqual(['Fictional crew Foxtrot']);
  await as(worker);
  expect(names(await savedAsksForChatAction())).not.toContain('Fictional crew Foxtrot');
 },120_000);
 it('refuses Run to someone not on the team, with no provider call',async()=>{
  const [ask]=await storedAsks(team.bravo),[theirs]=await storedAsks(team.foxtrot),[charlie]=await storedAsks(team.charlie);
  const adapter=script([()=>final('Should not be asked.')]);
  for(const who of [outsider,stranger]){
   await as(who);
   expect(await runSavedAskFromChatAction({teamId:team.bravo,askId:ask.id}),who).toEqual({kind:'refused',message:NOT_FOUND});
  }
  await as(worker);
  expect(await runSavedAskFromChatAction({teamId:team.charlie,askId:charlie.id})).toEqual({kind:'refused',message:NOT_FOUND});
  expect(await runSavedAskFromChatAction({teamId:team.foxtrot,askId:theirs.id})).toEqual({kind:'refused',message:NOT_FOUND});
  expect(await runSavedAskFromChatAction({teamId:team.bravo,askId:randomUUID()})).toEqual({kind:'refused',message:NOT_FOUND});
  expect(await runSavedAskFromChatAction({teamId:'not-a-team',askId:ask.id})).toEqual({kind:'refused',message:NOT_FOUND});
  expect(adapter).not.toHaveBeenCalled();
 },120_000);
});

describe('off',()=>{
 it('lists nothing and reads nothing while either setting lists no company or holds a malformed entry',async()=>{
  for(const [name,value] of [[ASK_PAGE_COMPANIES_VAR,''],['AIHR_OWN_TEAMS_COMPANIES',''],[ASK_PAGE_COMPANIES_VAR,companies[0]+',not-a-company'],['AIHR_OWN_TEAMS_COMPANIES','not-a-company']] as const){
   stubs();vi.stubEnv(name,value);
   await as(worker);
   const off=await observeStatements(()=>savedAsksForChatAction());
   expect(off.result,`${name}=${value}`).toEqual([]);
   expect(count(off.statements),`${name}=${value}`).toBe(0);
  }
 },120_000);
 it('lists nothing, and Run is refused, while the settings do not list the chat\'s company or the contract is not approved',async()=>{
  const [ask]=await storedAsks(team.bravo);
  const adapter=script([()=>final('Should not be asked.')]);
  for(const off of [()=>vi.stubEnv('AIHR_OWN_TEAMS_COMPANIES',other.companyId),()=>vi.stubEnv(ASK_PAGE_COMPANIES_VAR,other.companyId),()=>{review.askPage=false;}]){
   stubs();review.askPage=true;off();
   await as(worker);
   expect(await savedAsksForChatAction()).toEqual([]);
   expect(await runSavedAskFromChatAction({teamId:team.bravo,askId:ask.id})).toEqual({kind:'refused',message:NOT_AVAILABLE});
  }
  expect(adapter).not.toHaveBeenCalled();
 },120_000);
});

describe('Run from the floating chat',()=>{
 it('is the Teams page\'s Run: one Ask turn as the member, sent as the same typed question is, on their own tools of the ask',async()=>{
  const [ask]=await storedAsks(team.bravo);
  // The same words typed in the floating chat, for what the provider is first sent.
  script([()=>final('Typed.')]);
  const chat=(JSON.parse(await assistantBrowserConversationScope(await as(worker))) as string[])[0];
  const route=await conversationRoute(await as(worker));if(route.route!=='harness')throw Error('Expected the harness route.');
  await runConversationTurn(await as(worker),route,{question:INSTRUCTION,companyId:chat,locale:'en',page:{area:null}});
  const typed=sent[0];

  let matches:{name:string}[]=[];
  const adapter=script([()=>call('find',{query:'leave'}),
   args=>{matches=lastTool(args).matches as {name:string}[];return call('read',{name:'leave.balance'});},
   ()=>final('You can still apply for some annual leave.')]);
  await as(worker);
  const before=await exchanges();
  const result=await runSavedAskFromChatAction({teamId:team.bravo,askId:ask.id});
  expect(result.kind).toBe('answered');
  if(result.kind!=='answered')throw Error('Expected an answer.');
  expect(JSON.stringify(await serverTreeSnapshot(result.answer))).toContain('You can still apply for some annual leave.');
  expect(adapter).toHaveBeenCalledTimes(3);
  for(const request of sent)expect(request.tools.map(tool=>tool.name)).toEqual(FIXED);
  expect(providerInput(sent[0])).toBe(providerInput(typed));
  // find sees only the ask's tools this person's own catalogue offers: not the administrators' one the ask also chose.
  expect(matches.map(row=>row.name)).toEqual(['leave.balance']);
  expect(lastTool(sent[2])).toMatchObject({ok:true,tool:'read',name:'leave.balance'});
  expect(await exchanges()).toBe(before+1);
 },120_000);
});

describe('statements',()=>{
 it('reads the list in one read-only transaction of two statements beyond the session and the chat\'s company, with no lock',async()=>{
  await as(worker);
  const session=await observeStatements(()=>getBrowserCommandSession());
  const company=await observeStatements(()=>savedAskRunCompany(session.result));
  expect(companies).toContain(company.result);
  const read=await observeStatements(()=>readMemberSavedAsks(session.result,[company.result!]));
  expect(names(read.result)).toEqual(['Fictional crew Alpha','Fictional crew Bravo']);
  const list=await observeStatements(()=>savedAsksForChatAction());
  expect(list.result).toEqual(read.result);
  console.log('SAVED_ASK_CHAT_LIST_BUDGET '+JSON.stringify({list:{statements:count(list.statements),transactions:list.transactions},
   session:{statements:count(session.statements),transactions:session.transactions},company:{statements:count(company.statements),transactions:company.transactions},
   read:{statements:count(read.statements),transactions:read.transactions},ms:Math.round(list.ms)}));
  expect(read.transactions).toBe(1);
  expect(count(read.statements)).toBe(2);
  expect(count(list.statements)).toBeLessThanOrEqual(count(session.statements)+count(company.statements)+count(read.statements));
  expect(list.transactions).toBeLessThanOrEqual(session.transactions+company.transactions+read.transactions);
  expect(locks(read.statements)).toEqual([]);
  expect(locks(company.statements)).toEqual([]);
  expect(locks(list.statements)).toEqual(locks(session.statements));
  expect(list.statements.some(row=>EXCLUSIVE.test(row.sql))).toBe(false);
  // The read's own statement, replayed under EXPLAIN (ANALYZE) as this member: where its time goes.
  const plan=(await explainStatements(counted(read.statements))).find(row=>/ai_own_team/.test(row.sql));
  expect(plan?.error).toBeUndefined();
  console.log('SAVED_ASK_CHAT_LIST_PLAN '+JSON.stringify({executionMs:plan?.executionMs,planningMs:plan?.planningMs,hotspots:plan?.hotspots.slice(0,3)}));
 },120_000);
 it('sends no more for Run from the chat than the same question typed in the floating chat plus the saved-ask read',async()=>{
  const [ask]=await storedAsks(team.bravo);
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
  const run=await observeStatements(()=>runSavedAskFromChatAction({teamId:team.bravo,askId:ask.id}));
  expect(run.result.kind).toBe('answered');
  const session=await as(worker);
  const read=await observeStatements(()=>readSavedAsk(session,companies,{id:team.bravo,askId:ask.id}));
  expect(read.result).toMatchObject({id:ask.id});
  console.log('SAVED_ASK_CHAT_RUN_BUDGET '+JSON.stringify({typed:{statements:count(typed.statements),transactions:typed.transactions},
   run:{statements:count(run.statements),transactions:run.transactions},read:{statements:count(read.statements),transactions:read.transactions}}));
  expect(count(run.statements)).toBeLessThanOrEqual(count(typed.statements)+count(read.statements));
  expect(run.transactions).toBeLessThanOrEqual(typed.transactions+read.transactions);
  expect(locks(read.statements)).toEqual([]);
  expect(locks(run.statements)).toEqual(locks(typed.statements));
 },120_000);
});
