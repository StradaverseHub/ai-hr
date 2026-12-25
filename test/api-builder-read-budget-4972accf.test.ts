/** ADR 0181 read budgets for board 4972accf, API Builder stage 1 (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database
 * read cost"; docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3):
 *  - pages: app/admin/settings/api-builder/page.tsx (API actions), new/page.tsx, [id]/page.tsx (one action),
 *    connections/page.tsx, connections/new/page.tsx, connections/[id]/page.tsx, runs/page.tsx and runs/[id]/page.tsx;
 *  - actions (app/admin/settings/api-builder/actions.ts): saveConnectionAction, archiveConnectionAction, testTokenAction,
 *    saveActionAction, deleteActionAction, setActionPausedAction, requestApprovalAction, decideApprovalAction,
 *    withdrawApprovalAction, sendTestAction and runNowAction.
 *
 * On the fictional 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts) with one
 * connection and one action per company plus a group-wide pair, and finished runs, each page is rendered as one server
 * render and each action is called as the browser calls it (real modules; session, cookies and translations mocked at
 * the Next.js edge only; sending goes to an offline client, so nothing leaves the test), and their statements and
 * transactions are counted with observeStatements. It proves:
 *  - budget: no measurement exceeds BUDGETS (transactions, statements). Budgets only go down;
 *  - no per-company or per-row loop: the person granted API Builder in 71 companies one by one costs no more than the
 *    person granted it once for the whole group, on every list;
 *  - the reads are right: the list shows every action, equal to an independent owner count.
 * Every measurement is printed as one `APIBUILDER4972_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>,path:'/admin/settings/api-builder'}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':state.path}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,
  getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));
// Offline: every name fails to resolve, so a send is recorded as failed without leaving the machine.
vi.mock('../lib/outbound/egress',async importOriginal=>{
 const real=await importOriginal<typeof import('../lib/outbound/egress')>();
 return {...real,outboundEgress:real.createEgressClient({...real.PRODUCTION_EGRESS_POLICY,lookup:async()=>{throw new Error('offline test');}})};
});

import type {SessionContext} from '../db/client';
import ApiActionsPage from '../app/admin/settings/api-builder/page';
import NewApiActionPage from '../app/admin/settings/api-builder/new/page';
import ApiActionPage from '../app/admin/settings/api-builder/[id]/page';
import ApiConnectionsPage from '../app/admin/settings/api-builder/connections/page';
import NewApiConnectionPage from '../app/admin/settings/api-builder/connections/new/page';
import ApiConnectionPage from '../app/admin/settings/api-builder/connections/[id]/page';
import ApiRunsPage from '../app/admin/settings/api-builder/runs/page';
import ApiRunPage from '../app/admin/settings/api-builder/runs/[id]/page';
import {archiveConnectionAction,decideApprovalAction,deleteActionAction,requestApprovalAction,runNowAction,saveActionAction,saveConnectionAction,
 sendTestAction,setActionPausedAction,testTokenAction,withdrawApprovalAction} from '../app/admin/settings/api-builder/actions';
import {createAction,readAction} from '../core/api-builder/actions';
import {decideApproval,requestApproval} from '../core/api-builder/approval';
import {createConnection,readConnection} from '../core/api-builder/connections';
import {apiDeliveryRunJobHandler,runNow,sendTest} from '../core/api-builder/run';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='actions'|'newAction'|'action'|'connections'|'newConnection'|'connection'|'runs'|'run'
 |'saveConnectionAction'|'archiveConnectionAction'|'testTokenAction'|'saveActionAction'|'deleteActionAction'|'setActionPausedAction'
 |'requestApprovalAction'|'decideApprovalAction'|'withdrawApprovalAction'|'sendTestAction'|'runNowAction';
/** Recorded budgets: the largest (transactions, statements) over every persona below. Budgets only go down; raising one
 * needs an ADR note. First values are the ceilings this change was built to; the CI runner's measured values are
 * printed (APIBUILDER4972_BUDGET) and recorded here once measured. */
// Exactly what focused run 51564735702 measured on 24 December 2026; only a decrease may change a line.
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 actions:{transactions:4,statements:9},
 newAction:{transactions:3,statements:7},
 action:{transactions:7,statements:27},
 connections:{transactions:3,statements:7},
 newConnection:{transactions:2,statements:5},
 connection:{transactions:4,statements:12},
 runs:{transactions:4,statements:9},
 run:{transactions:4,statements:10},
 saveConnectionAction:{transactions:2,statements:9},
 archiveConnectionAction:{transactions:2,statements:7},
 testTokenAction:{transactions:3,statements:9},
 saveActionAction:{transactions:3,statements:17},
 deleteActionAction:{transactions:2,statements:7},
 setActionPausedAction:{transactions:2,statements:7},
 requestApprovalAction:{transactions:2,statements:10},
 decideApprovalAction:{transactions:2,statements:11},
 withdrawApprovalAction:{transactions:4,statements:20},
 sendTestAction:{transactions:3,statements:16},
 runNowAction:{transactions:4,statements:23},
};
/** group: granted once for the whole group; multi: granted in each of the 71 companies one by one; single: one company. */
type Persona='group'|'multi'|'single';
let b:Base,fixture:ScaleFixture,groupConnection:string,groupAction:string,runId:string;
const measured:Record<string,{transactions:number;statements:number}>={};
const ALL=['integration.api_view','integration.api_manage','integration.api_approve'];

async function grant(ctx:SessionContext,capabilities:readonly string[],companyIds:readonly (string|null)[]){
 const group=randomUUID();
 await owner.db.execute(sql`insert into access_group(id,tenant_id,name) values(${group}::uuid,${b.tenantId}::uuid,${'Fictional API group '+group.slice(0,8)})`);
 for(const capability of capabilities)
  await owner.db.execute(sql`insert into access_group_grant(tenant_id,group_id,capability_id) values(${b.tenantId}::uuid,${group}::uuid,${capability})`);
 for(const companyId of companyIds)
  await owner.db.execute(sql`insert into access_membership(tenant_id,group_id,user_id,company_id) values(${b.tenantId}::uuid,${group}::uuid,${ctx.userId}::uuid,${companyId}::uuid)`);
}
const connectionSettings=(companyIds:readonly string[],name:string)=>({name,companyIds:[...companyIds],baseUrl:'https://receiver.example.test',
 receiverName:'Fictional Receiver Sdn Bhd',receiverCountry:'MY',purpose:'Fictional directory sync',signIn:{kind:'fixed' as const,headerName:'X-Api-Key',prefix:null},
 secrets:{value:'fictional-receiver-key-0123456789'}});
const actionSettings=(connectionId:string,companyIds:readonly string[],name:string)=>({name,companyIds:[...companyIds],connectionId,population:'current' as const,
 fields:[{id:'profile.personal_details.employeecode',key:'employeeId'},{id:'profile.personal_details.fullname',key:'name'}],
 method:'POST' as const,path:'/employees',headers:[],shape:'envelope' as const,batchSize:100});

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-api-builder-budget-passphrase-0123456789');
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const {group,multi,single}=fixture.personas;
 await grant(group,ALL,[null]);
 await grant(multi,ALL,fixture.companyIds);
 await grant(single,['integration.api_view','integration.api_manage'],[fixture.singleCompanyId]);
 // One connection and one action per company, plus the group-wide pair; the group pair approved and run twice.
 for(const [n,companyId] of fixture.companyIds.entries()){
  const {id}=await createConnection(group,connectionSettings([companyId],`Fictional receiver ${n}`));
  await createAction(group,actionSettings(id,[companyId],`Fictional action ${n}`));
 }
 groupConnection=(await createConnection(group,connectionSettings(fixture.companyIds,'Fictional group receiver'))).id;
 groupAction=(await createAction(group,actionSettings(groupConnection,fixture.companyIds,'Fictional group action'))).id;
 const request=await requestApproval(group,groupAction,(await readAction(group,groupAction)).currentVersion.id,'Fictional request');
 await decideApproval(multi,request.id,'approved','Fictional approval');
 for(let r=0;r<2;r++){
  runId=(await runNow(group,groupAction)).runId;
  for(let i=0;i<20;i++){
   await runBulkJobTick(owner.client,{handlers:[apiDeliveryRunJobHandler]});
   const [row]=await owner.db.execute<{state:string}>(sql`select state from api_run where id=${runId}::uuid`);
   if(row.state!=='queued'&&row.state!=='running')break;
  }
 }
 await sendTest(group,groupAction);
 await owner.db.execute(sql`analyze public.api_connection, public.api_connection_version, public.api_action, public.api_action_version, public.api_approval, public.api_run, public.api_run_batch`);
},600_000);
afterAll(async()=>{console.log('APIBUILDER4972_BUDGET_SUMMARY '+JSON.stringify(measured));vi.unstubAllEnvs();await closeAll();});

async function measure<T>(key:Key,label:string,persona:Persona,work:()=>Promise<T>){
 state.session={...fixture.personas[persona]};state.cookies={};
 const observed=await observeStatements(()=>work().catch((error:unknown)=>{
  const digest=(error as {digest?:unknown})?.digest;if(typeof digest==='string'&&digest.startsWith('NEXT_'))return {redirect:digest} as T;throw error;}));
 const row={key,label,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('APIBUILDER4972_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
const noWider=(wide:{row:{statements:number;transactions:number}},narrow:{row:{statements:number;transactions:number}})=>{
 expect(wide.row.statements,'statements').toBeLessThanOrEqual(narrow.row.statements);
 expect(wide.row.transactions,'transactions').toBeLessThanOrEqual(narrow.row.transactions);
};
const form=(fields:Record<string,string>)=>{const data=new FormData();for(const [k,v] of Object.entries(fields))data.set(k,v);return data;};
const redirected=(result:unknown)=>decodeURIComponent((result as {redirect?:string}).redirect??'');
const page=(element:unknown,props:Record<string,unknown>)=>()=>serverTreeSnapshot(createElement(element as never,{searchParams:Promise.resolve({}),...props} as never));

describe('4972accf: API Builder at group scale',()=>{
 it('renders every page in a bounded number of reads, the 71-grant person costing no more than the group grant',async()=>{
  // Warm the module graph once so the first measurement is not the import.
  state.session={...fixture.personas.group};await page(ApiActionsPage,{})();
  const lists:[Key,unknown,string][]=[['actions',ApiActionsPage,'/admin/settings/api-builder'],['connections',ApiConnectionsPage,'/admin/settings/api-builder/connections'],
   ['runs',ApiRunsPage,'/admin/settings/api-builder/runs']];
  for(const [key,element,path] of lists){
   state.path=path;
   const group=await measure(key,'list','group',page(element,{})),multi=await measure(key,'list','multi',page(element,{}));
   await measure(key,'list','single',page(element,{}));
   noWider(multi,group);
   if(key==='actions'){
    const [{n}]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from api_action where tenant_id=${b.tenantId}::uuid and deleted_at is null`);
    expect(n).toBe(fixture.companyIds.length+1);
    const text=JSON.stringify(group.result);
    for(let i=0;i<fixture.companyIds.length;i++)expect(text,`action ${i} listed`).toContain(`Fictional action ${i}`);
    expect(text).toContain('Fictional group action');
   }
  }
  const singles:[Key,unknown,Record<string,unknown>][]=[['newAction',NewApiActionPage,{}],['newConnection',NewApiConnectionPage,{}],
   ['action',ApiActionPage,{params:Promise.resolve({id:groupAction})}],['connection',ApiConnectionPage,{params:Promise.resolve({id:groupConnection})}],
   ['run',ApiRunPage,{params:Promise.resolve({id:runId})}]];
  for(const [key,element,props] of singles){
   const group=await measure(key,'one','group',page(element,props)),multi=await measure(key,'one','multi',page(element,props));
   noWider(multi,group);
  }
 },600_000);

 it('saves every write in a bounded number of reads',async()=>{
  const ok=(result:{result:unknown},path:RegExp)=>expect(redirected(result.result)).toMatch(path);
  // Connections: create, change, test the token, archive (a spare, unused).
  const created=await measure('saveConnectionAction','create','group',()=>saveConnectionAction(form({payload:JSON.stringify({id:null,expectedVersionId:null,
   ...connectionSettings(fixture.companyIds,'Fictional spare receiver')})})));
  ok(created,/^NEXT_REDIRECT;replace;\/admin\/settings\/api-builder\/connections\/[0-9a-f-]{36}\?toast=/);
  const spare=/connections\/([0-9a-f-]{36})/.exec(redirected(created.result))![1];
  const version=(await readConnection(fixture.personas.group,spare)).currentVersion.id;
  ok(await measure('saveConnectionAction','change','multi',()=>saveConnectionAction(form({payload:JSON.stringify({id:spare,expectedVersionId:version,
   ...connectionSettings(fixture.companyIds,'Fictional spare receiver'),purpose:'Fictional changed purpose',secrets:{}})}))),/\?toast=/);
  ok(await measure('testTokenAction','not needed','group',()=>testTokenAction(form({id:spare}))),/\?toast=/);
  ok(await measure('archiveConnectionAction','archive','group',()=>archiveConnectionAction(form({id:spare}))),/connections\?toast=/);
  // Actions: create, change, request, withdraw, request again, approve (another person), pause, resume, send test, run, delete.
  const made=await measure('saveActionAction','create','group',()=>saveActionAction(form({payload:JSON.stringify({id:null,expectedVersionId:null,
   ...actionSettings(groupConnection,fixture.companyIds,'Fictional measured action')})})));
  ok(made,/^NEXT_REDIRECT;replace;\/admin\/settings\/api-builder\/[0-9a-f-]{36}\?toast=/);
  const action=/api-builder\/([0-9a-f-]{36})/.exec(redirected(made.result))![1];
  const first=(await readAction(fixture.personas.group,action)).currentVersion.id;
  ok(await measure('saveActionAction','change','multi',()=>saveActionAction(form({payload:JSON.stringify({id:action,expectedVersionId:first,
   ...actionSettings(groupConnection,fixture.companyIds,'Fictional measured action'),batchSize:250})}))),/\?toast=/);
  const current=(await readAction(fixture.personas.group,action)).currentVersion.id;
  ok(await measure('requestApprovalAction','request','group',()=>requestApprovalAction(form({id:action,versionId:current,note:'Fictional request'}))),/\?toast=/);
  const pendingId=async()=>(await readAction(fixture.personas.group,action)).approvals.find(a=>a.outcome==='pending')!.id;
  ok(await measure('withdrawApprovalAction','withdraw','group',async()=>withdrawApprovalAction(form({actionId:action,approvalId:await pendingId()}))),/\?toast=/);
  await requestApproval(fixture.personas.group,action,current,null);
  const approvalId=await pendingId();
  // A second person decides: the group-grant person requested it and the 71-grant person wrote this version, so the
  // single-company person is granted Approve for the whole group here and decides.
  const {single}=fixture.personas;await grant(single,['integration.api_approve','integration.api_view'],[null]);
  ok(await measure('decideApprovalAction','approve','single',()=>decideApprovalAction(form({actionId:action,approvalId,outcome:'approved',note:'Fictional approval'}))),/\?toast=/);
  ok(await measure('setActionPausedAction','pause','group',()=>setActionPausedAction(form({id:action,paused:'true'}))),/\?toast=/);
  ok(await measure('setActionPausedAction','resume','multi',()=>setActionPausedAction(form({id:action,paused:'false'}))),/\?toast=/);
  ok(await measure('sendTestAction','offline','group',()=>sendTestAction(form({id:action}))),/runs\/[0-9a-f-]{36}$/);
  ok(await measure('runNowAction','queue','group',()=>runNowAction(form({id:action}))),/runs\/[0-9a-f-]{36}$/);
  // The queued run ends (offline: failed at the data step) before the action can be deleted.
  for(let i=0;i<20;i++){
   await runBulkJobTick(owner.client,{handlers:[apiDeliveryRunJobHandler]});
   const [busy]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from api_run where action_id=${action}::uuid and state in ('queued','running')`);
   if(!busy.n)break;
  }
  ok(await measure('deleteActionAction','delete','multi',()=>deleteActionAction(form({id:action}))),/api-builder\?toast=/);
  const [row]=await owner.db.execute<{deleted:boolean;runs:number}>(sql`select a.deleted_at is not null as deleted,
   (select count(*)::int from api_run r where r.action_id=a.id) as runs from api_action a where a.id=${action}::uuid`);
  expect(row).toEqual({deleted:true,runs:2});
 },600_000);
});
