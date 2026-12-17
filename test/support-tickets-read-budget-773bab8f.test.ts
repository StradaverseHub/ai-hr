/** ADR 0181 read budgets for board 773bab8f, Support Tickets stage 1 (docs/architecture/FUTURE-BUILD-CONTRACT.md
 * "Database read cost"; docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3):
 *  - pages: app/support/tickets/page.tsx (My Tickets), app/support/tickets/new/page.tsx (Submit a Ticket, blank and a
 *    draft), app/support/tickets/[id]/page.tsx (one of my tickets), app/support/desk/page.tsx (the Support Desk queue)
 *    and app/support/desk/[id]/page.tsx (one ticket at the desk);
 *  - actions: saveSupportTicketAction, deleteSupportTicketDraftAction, replySupportTicketAction, confirmSupportTicketAction
 *    (app/support/tickets/actions.ts) and deskUpdateSupportTicketAction, deskMessageSupportTicketAction,
 *    deskResolveSupportTicketAction, deskCloseOrReopenSupportTicketAction, deskCopySupportTicketToFeedbackAction
 *    (app/support/desk/actions.ts).
 *
 * On the fictional 71-company / 1,000-employment group fixture (test/helpers/ai-centre-scale-fixture.ts) with two
 * submitted tickets on every company and one worked ticket (files, replies, a note, history), each page is rendered as
 * one server render and each action is called as the browser calls it (real modules; session, company switcher cookie
 * and translations mocked at the Next.js edge only), and their statements and transactions are counted with
 * observeStatements. It proves:
 *  - budget: no measurement exceeds BUDGETS (transactions, statements). Budgets only go down;
 *  - no per-company or per-row loop: the desk queue over all 71 companies costs no more than over one company, and the
 *    administrator granted 71 companies one by one costs no more than the single-company administrator;
 *  - the reads are right: the queue's counters and rows equal an independent owner count for the persona's companies.
 * Every measurement is printed as one `TICKETS773_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>,path:'/support/tickets'}));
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

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import MyTicketsPage from '../app/support/tickets/page';
import SubmitTicketPage from '../app/support/tickets/new/page';
import MyTicketPage from '../app/support/tickets/[id]/page';
import SupportDeskPage from '../app/support/desk/page';
import SupportDeskTicketPage from '../app/support/desk/[id]/page';
import {saveSupportTicketAction,deleteSupportTicketDraftAction,replySupportTicketAction,confirmSupportTicketAction} from '../app/support/tickets/actions';
import {deskUpdateSupportTicketAction,deskMessageSupportTicketAction,deskResolveSupportTicketAction,deskCloseOrReopenSupportTicketAction,
 deskCopySupportTicketToFeedbackAction} from '../app/support/desk/actions';
import {postSupportTicketDeskMessage,stageSupportTicketUpload,submitSupportTicket} from '../packs/support-tickets/service';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='myTickets'|'submitTicket'|'myTicket'|'desk'|'deskTicket'|'saveSupportTicketAction'|'deleteSupportTicketDraftAction'|'replySupportTicketAction'
 |'confirmSupportTicketAction'|'deskUpdateSupportTicketAction'|'deskMessageSupportTicketAction'|'deskResolveSupportTicketAction'
 |'deskCloseOrReopenSupportTicketAction'|'deskCopySupportTicketToFeedbackAction';
/** Recorded budgets: the largest (transactions, statements) over every persona and scope below. Budgets only go down;
 * raising one needs an ADR note. First values are the ceilings this change was built to; the CI runner's measured
 * values are printed (TICKETS773_BUDGET) and recorded here once measured. */
const PAGE={transactions:12,statements:60},ACTION={transactions:4,statements:40};
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 myTickets:PAGE,submitTicket:PAGE,myTicket:PAGE,desk:PAGE,deskTicket:PAGE,
 saveSupportTicketAction:ACTION,deleteSupportTicketDraftAction:ACTION,replySupportTicketAction:ACTION,confirmSupportTicketAction:ACTION,
 deskUpdateSupportTicketAction:ACTION,deskMessageSupportTicketAction:ACTION,deskResolveSupportTicketAction:ACTION,
 deskCloseOrReopenSupportTicketAction:ACTION,deskCopySupportTicketToFeedbackAction:ACTION,
};
type Persona='writer'|'group'|'multi'|'single';
type Scope='all'|'one';
let b:Base,fixture:ScaleFixture,writer:SessionContext,worked:{id:string;ticketNo:string};
const measured:Record<string,{transactions:number;statements:number}>={};
const PNG=Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13]);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 // Before the fixture: its personas' entitlements are resolved when it builds them.
 await setModule(b.tenantId,'support_tickets','active');await setSetting(b.tenantId,'feedback.menu_enabled',true);
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 // The writer: a plain employee login of the single company.
 const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Ticket Writer WRT1',primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:p.id,companyId:fixture.singleCompanyId,employeeCode:'FX-WRT1',hiredOn:'2020-01-01'});
 const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:p.id}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,companyId:null,role:'employee'});
 writer={...await entitledCtx(b,['employee']),userId:u.id,personId:p.id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 // Two submitted tickets on every company (the guard numbers them), a third of them assigned to the group administrator.
 await owner.db.execute(sql`insert into support_ticket (tenant_id, company_id, reporter_user_id, category, module_code, priority, subject, description, status)
  select ${b.tenantId}::uuid, c, ${u.id}::uuid, case when g = 1 then 'how_to' else 'enhancement' end, 'leave',
   case when n % 4 = 0 then 'high' else 'normal' end, 'Fictional question ' || n || '.' || g, 'Fictional description', 'new'
  from unnest(${`{${fixture.companyIds.join(',')}}`}::uuid[]) with ordinality s(c, n) cross join generate_series(1, 2) g`);
 await owner.db.execute(sql`update support_ticket set status = 'assigned', assignee_user_id = ${fixture.personas.group.userId}::uuid
  where tenant_id = ${b.tenantId}::uuid and (('x' || substr(md5(id::text), 1, 6))::bit(24)::int) % 3 = 0`);
 // One worked ticket in the single company: a file, a desk reply, an internal note.
 const upload=await stageSupportTicketUpload(writer,{name:'leave-screen.png',bytes:PNG});
 const submitted=await submitSupportTicket(writer,{companyId:fixture.singleCompanyId,category:'enhancement',priority:'normal',moduleCode:'leave',
  subject:'Fictional worked ticket',description:'Fictional description of the worked ticket.',uploadIds:[upload.id]});
 worked={id:submitted.id,ticketNo:submitted.ticketNo};
 await postSupportTicketDeskMessage(fixture.personas.group,[...fixture.companyIds],{ticketId:worked.id,kind:'reply',body:'Fictional desk reply'});
 await postSupportTicketDeskMessage(fixture.personas.group,[...fixture.companyIds],{ticketId:worked.id,kind:'internal_note',body:'Fictional desk note'});
 await owner.db.execute(sql`analyze public.support_ticket, public.support_ticket_message, public.support_ticket_attachment, public.support_ticket_event`);
},300_000);
afterAll(async()=>{console.log('TICKETS773_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>persona==='writer'?{...writer}:{...fixture.personas[persona]};
async function measure<T>(key:Key,label:string,persona:Persona,scope:Scope,work:()=>Promise<T>){
 state.session=personaCtx(persona);
 state.cookies=scope==='one'?{company_scope:fixture.singleCompanyId}:{};
 const observed=await observeStatements(()=>work().catch((error:unknown)=>{
  const digest=(error as {digest?:unknown})?.digest;if(typeof digest==='string'&&digest.startsWith('NEXT_'))return {redirect:digest} as T;throw error;}));
 const row={key,label,persona,scope,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('TICKETS773_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}|${scope}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} ${persona} ${scope} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} ${persona} ${scope} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} ${persona} ${scope} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
const noWider=(wide:{row:{statements:number;transactions:number}},narrow:{row:{statements:number;transactions:number}})=>{
 expect(wide.row.statements,'statements').toBeLessThanOrEqual(narrow.row.statements);
 expect(wide.row.transactions,'transactions').toBeLessThanOrEqual(narrow.row.transactions);
};
const form=(fields:Record<string,string>)=>{const data=new FormData();data.set(ACTION_NAVIGATION_FIELD,'client');for(const [k,v] of Object.entries(fields))data.set(k,v);return data;};
const navigated=(result:unknown)=>(result as {navigate?:string}).navigate??'';
/** The props of the first element in a server tree snapshot that `match` accepts. */
function findProps(tree:unknown,match:(props:Record<string,unknown>)=>boolean):Record<string,unknown>|null{
 if(Array.isArray(tree)){for(const child of tree){const found=findProps(child,match);if(found)return found;}return null;}
 if(tree&&typeof tree==='object'){
  const node=tree as Record<string,unknown>,props=node.props as Record<string,unknown>|undefined;
  if(props&&typeof props==='object'&&match(props))return props;
  for(const value of Object.values(node)){const found=findProps(value,match);if(found)return found;}
 }
 return null;
}
async function ownerCount(where:ReturnType<typeof sql>){
 const [row]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from support_ticket t where t.tenant_id = ${b.tenantId}::uuid and ${where}`);
 return row.n;
}

describe('773bab8f: Support Tickets at group scale',()=>{
 it('renders the writer\'s pages in a bounded number of reads',async()=>{
  const render=(key:'myTickets'|'submitTicket'|'myTicket',label:string,element:Parameters<typeof createElement>[0],props:Record<string,unknown>)=>{
   state.path=key==='myTickets'?'/support/tickets':key==='submitTicket'?'/support/tickets/new':`/support/tickets/${worked.id}`;
   return measure(key,label,'writer','all',()=>serverTreeSnapshot(createElement(element as never,props as never)));
  };
  state.session=personaCtx('writer');await serverTreeSnapshot(createElement(MyTicketsPage,{searchParams:Promise.resolve({})}));
  const list=await render('myTickets','list',MyTicketsPage,{searchParams:Promise.resolve({})});
  const text=JSON.stringify(list.result);
  expect(text).toContain(worked.ticketNo);
  await render('myTickets','filtered',MyTicketsPage,{searchParams:Promise.resolve({status:'assigned',sort:'priority'})});
  await render('submitTicket','blank',SubmitTicketPage,{searchParams:Promise.resolve({})});
  const draft=await measure('saveSupportTicketAction','draft','writer','all',()=>saveSupportTicketAction(form({intent:'draft',companyId:fixture.singleCompanyId,
   category:'how_to',priority:'normal',moduleCode:'leave',subject:'Fictional draft',description:'Fictional draft description'})));
  const draftId=new URL(navigated(draft.result),'http://x').searchParams.get('draft')!;
  expect(navigated(draft.result)).toMatch(/toast=/);
  await render('submitTicket','draft',SubmitTicketPage,{searchParams:Promise.resolve({draft:draftId})});
  const deleted=await measure('deleteSupportTicketDraftAction','delete','writer','all',()=>deleteSupportTicketDraftAction(form({draftId})));
  expect(navigated(deleted.result)).toMatch(/^\/support\/tickets\?toast=/);
  const submitted=await measure('saveSupportTicketAction','submit','writer','all',()=>saveSupportTicketAction(form({intent:'submit',companyId:fixture.singleCompanyId,
   category:'payroll',priority:'high',moduleCode:'payroll',subject:'Fictional submitted',description:'Fictional submitted description'})));
  expect(navigated(submitted.result)).toMatch(/^\/support\/tickets\/[0-9a-f-]{36}\?toast=/);
  const detail=await render('myTicket','worked',MyTicketPage,{params:Promise.resolve({id:worked.id})});
  const detailText=JSON.stringify(detail.result);
  expect(detailText).toContain('Fictional desk reply');
  expect(detailText,'the writer never sees the note').not.toContain('Fictional desk note');
 },300_000);

 it('renders the desk queue in one bounded read whatever the company scope, with independent counts',async()=>{
  state.path='/support/desk';
  const render=(persona:Persona,scope:Scope,sp:Record<string,string>={})=>measure('desk',Object.keys(sp).join('+')||'queue',persona,scope,
   ()=>serverTreeSnapshot(createElement(SupportDeskPage,{searchParams:Promise.resolve(sp)})));
  state.session=personaCtx('group');state.cookies={};await serverTreeSnapshot(createElement(SupportDeskPage,{searchParams:Promise.resolve({})}));
  const groupAll=await render('group','all'),groupOne=await render('group','one'),multiAll=await render('multi','all'),single=await render('single','all');
  noWider(groupAll,groupOne);noWider(multiAll,single);
  await render('group','all',{status:'waiting',assignee:'me'});
  await render('group','all',{ticketNo:worked.ticketNo});
  // Independent counts: the queue's counters equal an owner count over the persona's companies.
  const all=await ownerCount(sql`t.status = 'new'`),one=await ownerCount(sql`t.status = 'new' and t.company_id = ${fixture.singleCompanyId}::uuid`);
  expect(all).toBeGreaterThan(one);expect(one).toBeGreaterThan(0);
  const counter=(tree:unknown)=>{
   const link=findProps(tree,p=>p['data-desk-counter']==='new');
   const figure=link&&findProps(link.children,p=>String(p.className??'').includes('text-2xl'));
   return figure?Number(figure.children):NaN;
  };
  expect(counter(groupAll.result)).toBe(all);
  expect(counter(single.result)).toBe(one);
  expect(counter(groupOne.result)).toBe(one);
 },300_000);

 it('opens one ticket at the desk and saves every desk action in a bounded number of reads',async()=>{
  state.path=`/support/desk/${worked.id}`;
  state.session=personaCtx('group');state.cookies={};await serverTreeSnapshot(createElement(SupportDeskTicketPage,{params:Promise.resolve({id:worked.id})}));
  const page=await measure('deskTicket','worked','group','all',()=>serverTreeSnapshot(createElement(SupportDeskTicketPage,{params:Promise.resolve({id:worked.id})})));
  expect(JSON.stringify(page.result)).toContain('Fictional desk note');
  await measure('deskTicket','worked','single','all',()=>serverTreeSnapshot(createElement(SupportDeskTicketPage,{params:Promise.resolve({id:worked.id})})));
  const ok=(result:{result:unknown})=>expect(navigated(result.result)).toMatch(new RegExp(`^/support/desk/${worked.id}\\?toast=`));
  ok(await measure('deskUpdateSupportTicketAction','assign','group','all',()=>deskUpdateSupportTicketAction(form({ticketId:worked.id,assigneeUserId:fixture.personas.group.userId!,priority:'high'}))));
  ok(await measure('deskMessageSupportTicketAction','note','group','all',()=>deskMessageSupportTicketAction(form({ticketId:worked.id,kind:'internal_note',body:'Fictional second note'}))));
  ok(await measure('deskMessageSupportTicketAction','ask','multi','all',()=>deskMessageSupportTicketAction(form({ticketId:worked.id,kind:'reply',body:'Fictional question back',requestInfo:'1'}))));
  const answered=await measure('replySupportTicketAction','answer','writer','all',()=>replySupportTicketAction(form({ticketId:worked.id,body:'Fictional answer'})));
  expect(navigated(answered.result)).toMatch(new RegExp(`^/support/tickets/${worked.id}\\?toast=`));
  ok(await measure('deskResolveSupportTicketAction','resolve','single','all',()=>deskResolveSupportTicketAction(form({ticketId:worked.id,resolutionSummary:'Fictional fix',rootCause:'',correctiveAction:''}))));
  const confirmed=await measure('confirmSupportTicketAction','no','writer','all',()=>confirmSupportTicketAction(form({ticketId:worked.id,answer:'no',comment:'Fictional still wrong'})));
  expect(navigated(confirmed.result)).toMatch(/toast=/);
  ok(await measure('deskResolveSupportTicketAction','resolve again','group','all',()=>deskResolveSupportTicketAction(form({ticketId:worked.id,resolutionSummary:'Fictional fix two'}))));
  ok(await measure('deskCloseOrReopenSupportTicketAction','close','group','all',()=>deskCloseOrReopenSupportTicketAction(form({ticketId:worked.id,to:'closed'}))));
  ok(await measure('deskCloseOrReopenSupportTicketAction','reopen','group','all',()=>deskCloseOrReopenSupportTicketAction(form({ticketId:worked.id,to:'reopened'}))));
  ok(await measure('deskCopySupportTicketToFeedbackAction','copy','group','all',()=>deskCopySupportTicketToFeedbackAction(form({ticketId:worked.id}))));
  const [row]=await owner.db.execute<{status:string;reopen_count:number;feedback_request_id:string|null}>(sql`select status, reopen_count, feedback_request_id from support_ticket where id = ${worked.id}::uuid`);
  expect(row.status).toBe('reopened');expect(row.reopen_count).toBe(2);expect(row.feedback_request_id).toBeTruthy();
 },300_000);
});
