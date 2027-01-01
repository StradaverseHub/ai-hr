/** ADR 0181 read budgets for board a32e894e revision 4 (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read
 * cost"; docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3):
 *  - app/admin/leave-config/types/page.tsx, as the list of leave types (no leave type in the address) and as one leave
 *    type's screen on its Basic Information, Leave Policy and Application Rules (565e61c4) tabs;
 *  - checkLeaveTypeInactiveAction and checkLeaveTypeDeleteAction (app/admin/leave-config/types/leave-type-check-actions.ts),
 *    what the two prompts ask for one leave type when they open;
 *  - archiveLeaveTypeAction and deleteLeaveTypeAction (app/admin/actions.ts), the switch and Delete.
 *
 * On the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts, 2,000 employments), each is called
 * as the browser calls it (real modules; session and translations mocked at the Next.js edge only) for the group
 * administrator, the administrator granted all 71 companies one by one, and a company-scoped administrator, and its
 * statements and transactions are counted with observeStatements. The driver's own array-type lookup on a newly opened
 * connection is counted apart (`connectionsOpened`), as the 16282297 budgets do. It proves:
 *  - budget: no measurement exceeds BUDGETS (transactions, statements). Budgets only go down;
 *  - the list costs the same with twenty more leave types, so no read is made per row, and no more statements than one
 *    leave type's Basic Information, which is what this address drew before (with every leave type's panel);
 *  - no per-company or per-employee loop: over 71 companies each costs no more statements than over one;
 *  - the answers are right, and a forged post from somebody who is no administrator is refused before anything is read
 *    or written.
 * No screen reads a company's escalation setting: that read, one per company, left with boards d8f83691 and ba72bef2.
 * Every measurement is printed as one `SCREENS32E894E_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {isValidElement} from 'react';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/leave-config/types'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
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
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`,url});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import LeaveConfigTypesPage,{generateMetadata} from '../app/admin/leave-config/types/page';
import {LeaveTypeListScreen} from '../app/admin/leave-config/types/leave-type-list-screen';
import {checkLeaveTypeDeleteAction,checkLeaveTypeInactiveAction} from '../app/admin/leave-config/types/leave-type-check-actions';
import {archiveLeaveTypeAction,deleteLeaveTypeAction} from '../app/admin/actions';
import {tableCarryCardHref} from '../lib/leave-configuration-tabs';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';
import {observeStatements} from './helpers/statement-observer';

type Key='list'|'typeScreen'|'policyScreen'|'applicationScreen'|'inactiveCheck'|'deleteCheck'|'archive'|'delete';
/** Recorded budgets: the largest (transactions, statements) over every persona below. Budgets only go down; raising one
 * needs an ADR note (ADR 0181 or ADR-0057). Measured in CI runs 51256660620 and 51268151694 (the two for Delete), the same
 * for all three personas. 4a310717: Leave Policy reads no table and no employee any more (it was 23 / 49), measured in CI
 * run 52217533108. 565e61c4: the Review & Activate page and its budget (5 / 15) are gone; Application Rules is what was the
 * lower half of Leave Policy, drawn from the same reads, so it has the same budget. e0a606e2: the page no longer reads the leave type's AI name mark
 * (one tenant transaction of two statements), so typeScreen, policyScreen and payrollScreen each drop by 1 / 2.
 * ba72bef2: the approval read-out and the priority rules left Basic Information (it was 10 / 22), measured in CI run 52320353380.
 * ea12f4c1: "Who is eligible" left Basic Information, so no tab reads the organisation choices any more, and only Application
 * Rules reads the companies (each one tenant transaction of two statements); measured in CI run 52363613178.
 * d5444f97: Payroll Impact and its budget (6 / 12) are gone. Leave Policy shows the pay items and reads what that tab read for them, one
 * tenant transaction of two statements, so it costs what Payroll Impact cost (docs/adr/2026-12-18-leave-configuration-tabs.md).
 * 10581fd1: the three steps are one page drawn from one read-only snapshot (core/leave-type-screen.ts), whichever of them is asked for,
 * so each goes from 6 / 12 to 4 / 11, measured in CI run 52965406069. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 list:{transactions:6,statements:12},
 typeScreen:{transactions:4,statements:11},
 policyScreen:{transactions:4,statements:11},
 applicationScreen:{transactions:4,statements:11},
 inactiveCheck:{transactions:1,statements:3},
 deleteCheck:{transactions:1,statements:10},
 archive:{transactions:1,statements:5},
 delete:{transactions:1,statements:22},
};
type Persona='group'|'multi'|'single';
const PERSONAS:Persona[]=['group','multi','single'];
let b:Base,fixture:ScaleFixture,member:SessionContext;
const measured:Record<string,{transactions:number;statements:number}>={};
const escalationRead=(text:string)=>/"escalation_enabled"/.test(text)&&/from "company" where/.test(text);
const driverSetUp=(text:string)=>/^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

async function newType(name:string,values:Partial<typeof schema.leaveType.$inferInsert>={}){
 const [lt]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:`L${randomUUID().slice(0,7).toUpperCase()}`,name,paid:true,counting:'calendar_days',...values})
  .returning({id:schema.leaveType.id});
 return lt.id;
}
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:2000,events:200});
 member={...adminCtx(b),roles:['employee'],grants:[{role:'employee',companyId:null}]};
 await owner.client.unsafe('analyze public.employment, public.person, public.company, public.leave_type, public.leave_request, public.leave_ledger');
},600_000);
afterAll(async()=>{console.log('SCREENS32E894E_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
async function measure<T>(key:Key,label:string,persona:Persona,work:()=>Promise<T>){
 state.session=personaCtx(persona);
 const observed=await observeStatements(work);
 const sent=observed.statements.filter(s=>!driverSetUp(s.sql));
 expect(sent.filter(s=>escalationRead(s.sql)),`${key}: no escalation setting is read`).toEqual([]);
 const row={key,label,persona,transactions:observed.transactions,statements:sent.length,connectionsOpened:observed.statements.length-sent.length,ms:Math.round(observed.ms)};
 console.log('SCREENS32E894E_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}|${persona}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
 expect.soft(row.transactions,`${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect.soft(row.statements,`${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
type Search=Parameters<typeof LeaveConfigTypesPage>[0]['searchParams'] extends Promise<infer P>?P:never;
/** The page as a server render runs it: every server component inside it is awaited. */
const draw=async(search:Search)=>serverTreeSnapshot(await LeaveConfigTypesPage({searchParams:Promise.resolve(search)}));
/** Every node of a snapshot whose props carry `key`. */
function nodesWith(node:unknown,key:string,out:Record<string,unknown>[]=[]):Record<string,unknown>[]{
 if(Array.isArray(node)){for(const child of node)nodesWith(child,key,out);return out;}
 if(node&&typeof node==='object'){
  const record=node as Record<string,unknown>;
  if(key in record)out.push(record);
  for(const value of Object.values(record))nodesWith(value,key,out);
 }
 return out;
}
type Row={id:string;name:string;archived:boolean};
/** The rows the list screen hands its client table, as they are (a snapshot drops booleans). */
function drawnRows(node:unknown):Row[]{
 if(Array.isArray(node))return node.flatMap(drawnRows);
 if(!isValidElement(node))return [];
 const props=node.props as {rows?:Row[];children?:unknown};
 return props.rows??drawnRows(props.children);
}
const rowsOf=(tree:unknown)=>nodesWith(tree,'rows').map(n=>n.rows).find((r):r is Row[]=>Array.isArray(r)&&r.length>0&&typeof (r[0] as Row).name==='string'&&'balanceSourceName' in (r[0] as object))??[];
const fd=(fields:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(fields))f.set(k,v);return f;};
const stored=async(id:string)=>(await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id,id)))[0];
async function landing(run:()=>Promise<unknown>):Promise<string>{
 try{await run();}catch(e){const url=(e as {url?:string}).url;if(url)return url;throw e;}
 throw new Error('expected a redirect');
}

describe('a32e894e revision 4 at group scale (71 companies, 2,000 employments)',()=>{
 it('the list: active A–Z then inactive A–Z, at the same cost with twenty more leave types and for every administrator',async()=>{
  const cost:Record<Persona,number>={} as never;
  for(const persona of PERSONAS){
   const few=await measure('list','as seeded',persona,()=>draw({}));
   cost[persona]=few.row.statements;
   expect(rowsOf(few.result).length,'the list is drawn').toBeGreaterThan(0);
  }
  const list=async()=>drawnRows(await LeaveTypeListScreen({s:personaCtx('group')}));
  const before=(await list()).length;
  for(let n=0;n<20;n++)await newType(`Fictional ${n%2?'zeta':'Alpha'} Leave ${String(n).padStart(2,'0')}`,n%4===3?{archivedAt:new Date('2026-01-01T00:00:00Z')}:{});
  const many=await measure('list','twenty more leave types','group',()=>draw({}));
  expect(rowsOf(many.result)).toHaveLength(before+20);
  const rows=await list();
  expect(rows).toHaveLength(before+20);
  expect(many.row.statements,'no read per leave type').toBe(cost.group);
  const names=(archived:boolean)=>rows.filter(r=>r.archived===archived).map(r=>r.name);
  expect(rows.map(r=>r.archived)).toEqual([...names(false).map(()=>false),...names(true).map(()=>true)]);
  for(const part of [names(false),names(true)]){
   expect(part.length).toBeGreaterThan(1);
   expect(part).toEqual([...part].sort((x,y)=>x.localeCompare(y,undefined,{sensitivity:'base'})));
  }
  expect(cost.group,'71 companies cost no more than one').toBeLessThanOrEqual(cost.single);
 },600_000);

 // ea12f4c1 — a tab reads no organisation choices any more. 10581fd1 — an opened leave type reads less than the list, which has its own budget.
 it('one leave type\'s screen, on each of the three steps drawn from its settings, makes no more reads than the list',async()=>{
  const list=await measure('list','before a leave type is opened','group',()=>draw({}));
  const views:[Key,Search][]=[
   ['typeScreen',{leaveType:b.annualLeaveTypeId}],
   ['policyScreen',{leaveType:b.annualLeaveTypeId,view:'policy'}],
   ['applicationScreen',{leaveType:b.annualLeaveTypeId,view:'application'}],
  ];
  for(const [key,search] of views){
   const cost:Record<Persona,number>={} as never;
   for(const persona of PERSONAS){
    const screen=await measure(key,'one leave type',persona,()=>draw(search));
    cost[persona]=screen.row.statements;
    expect(rowsOf(screen.result),`${key} is not the list`).toEqual([]);
    const text=JSON.stringify(screen.result);
    expect(text,key).toContain('"leave-type-header"');
    expect(text,key).toContain(`leaveType=${b.annualLeaveTypeId}`);
   }
   expect(cost.group,`${key}: 71 companies cost no more than one`).toBeLessThanOrEqual(cost.single);
   expect(cost.group,`${key} against the list`).toBeLessThanOrEqual(list.row.statements);
  }
 },600_000);

 it('an address that names no leave type of this organisation is the list, with one line that says so',async()=>{
  state.session=personaCtx('group');
  const gone=randomUUID();
  const tree=await draw({leaveType:gone});
  expect(rowsOf(tree).length).toBeGreaterThan(0);
  expect(JSON.stringify(tree)).toContain('admin.leaveTypeList.notFound');
  expect(JSON.stringify(await draw({}))).not.toContain('admin.leaveTypeList.notFound');
  expect(rowsOf(await draw({leaveType:'../../x'})).length,'a malformed value is never read').toBeGreaterThan(0);
  // The browser title is the leave type's name; without one the page keeps the application's.
  expect(await generateMetadata({searchParams:Promise.resolve({leaveType:b.annualLeaveTypeId})})).toEqual({title:(await stored(b.annualLeaveTypeId)).name});
  expect(await generateMetadata({searchParams:Promise.resolve({leaveType:gone})})).toEqual({});
  expect(await generateMetadata({searchParams:Promise.resolve({})})).toEqual({});
 },300_000);

 it('older addresses: a section goes to the tab that draws it, a scheme to its leave type, `openType` names the leave type and `duplicate` opens its prompt on the list',async()=>{
  state.session=personaCtx('group');
  const id=b.annualLeaveTypeId;
  expect(await landing(()=>draw({openType:id,openStep:'application'}))).toBe(`/admin/leave-config/types?view=application&leaveType=${id}&openStep=application`);
  // ea12f4c1: "Who is eligible" is gone, and a saved address of it opens Basic Information.
  for(const view of ['policy','application'])expect(await landing(()=>draw({leaveType:id,openStep:'eligibility',view}))).toBe(`/admin/leave-config/types?leaveType=${id}`);
  // d5444f97: Payroll Impact is gone, and every saved address of it opens Unpaid Leave on Leave Policy.
  for(const step of [{},{openStep:'eligibility'},{openStep:'review'}])expect(await landing(()=>draw({leaveType:id,view:'payroll',...step}))).toBe(`/admin/leave-config/types?view=policy&leaveType=${id}&openStep=unpaid`);
  expect(JSON.stringify(await draw({leaveType:id,openStep:'eligibility'}))).toContain('"leave-type-header"');
  const lineageId=randomUUID(),scheme=randomUUID();
  await owner.db.insert(schema.entitlementTemplate).values({id:lineageId,tenantId:b.tenantId,lineageId,leaveTypeId:id,name:'Fictional scheme table',serviceBands:[{fromYears:0,toYears:null,days:10}],validFrom:'2026-01-01'});
  await owner.db.insert(schema.entitlementEligibilityRule).values({id:scheme,tenantId:b.tenantId,lineageId:scheme,name:'Fictional scheme',templateLineageId:lineageId,criteria:{},validFrom:'2026-01-01'});
  // 4a310717: a table, and the scheme that says who gets it, open on the Entitlement Table step from every older address.
  // 10581fd1: with a leave type that step is a view of this same page; without one the tables of every leave type are where they were.
  const tables='/admin/leave-config/entitlement-tables',step=`/admin/leave-config/types?view=tables&leaveType=${id}`;
  for(const policy of [{},{view:'policy'}]){
   expect(await landing(()=>draw({editRule:scheme,...policy}))).toBe(`${step}&table=${lineageId}#select-${lineageId}`);
   expect(await landing(()=>draw({leaveType:id,editTemplate:lineageId,...policy}))).toBe(`${step}&table=${lineageId}#table-${lineageId}`);
   expect(await landing(()=>draw({editTemplate:lineageId,...policy}))).toBe(`${tables}?table=${lineageId}#table-${lineageId}`);
   expect(await landing(()=>draw({editRule:randomUUID(),...policy})),'a scheme that is gone names no table').toBe(tables);
   expect(await landing(()=>draw({leaveType:id,editRule:'../../x',...policy})),'a malformed one is never read').toBe(step);
   expect(await landing(()=>draw({leaveType:id,openStep:'tables',...policy}))).toBe(step);
   expect(await landing(()=>draw({leaveType:id,openStep:'carry',...policy}))).toBe(tableCarryCardHref(id));
   expect(await landing(()=>draw({leaveType:id,openStep:'applicationLimits',...policy}))).toBe(`/admin/leave-config/types?view=application&leaveType=${id}&openStep=applicationLimits`);
  }
  // 565e61c4: every older address of Review & Activate opens Basic Information, and reads nothing on the way.
  const basic=`/admin/leave-config/types?leaveType=${id}`;
  for(const [search,opens] of [
   [{leaveType:id,view:'review'},basic],[{leaveType:id,view:'review',error:'Fictional'},`${basic}&error=Fictional`],[{setup:id,step:'review'},basic],
   [{leaveType:id,openStep:'review',view:'policy'},basic],[{leaveType:id,openStep:'review',view:'application'},basic],
  ] as [Search,string][]){
   const sent=await observeStatements(()=>landing(()=>draw(search)));
   expect(sent.result,JSON.stringify(search)).toBe(opens);
   expect(sent.statements,JSON.stringify(search)).toEqual([]);
  }
  // Already Basic Information: drawn there, not sent on.
  expect(JSON.stringify(await draw({leaveType:id,openStep:'review'}))).toContain('"leave-type-header"');
  expect(JSON.stringify(await draw({openType:id}))).toContain('"leave-type-header"');
  // 10581fd1: Duplicate is on the list alone. Its older address opens the list with that prompt; beside a leave type or on another
  // step it is sent there first, and reads nothing on the way.
  const asked=(tree:unknown)=>nodesWith(tree,'duplicateNow').map(node=>node.duplicateNow);
  const prompt=await draw({duplicate:id});
  expect(rowsOf(prompt).length).toBeGreaterThan(0);
  expect([...new Set(asked(prompt))]).toEqual([id]);
  // d5444f97: a step that is gone is no step, so this one is the list with its prompt already.
  expect([...new Set(asked(await draw({duplicate:id,view:'payroll'})))]).toEqual([id]);
  expect(JSON.stringify(prompt)).not.toContain('admin.leaveTypeList.notFound');
  expect(JSON.stringify(await draw({duplicate:randomUUID()})),'one that is gone says so').toContain('admin.leaveTypeList.notFound');
  expect(asked(await draw({duplicate:'../../x'})),'a malformed one opens nothing').not.toContain('../../x');
  for(const search of [{leaveType:id,duplicate:id},{openType:id,duplicate:id},{duplicate:id,view:'application'},{duplicate:id,view:'policy'},{duplicate:id,view:'tables'}] as Search[]){
   const sent=await observeStatements(()=>landing(()=>draw(search)));
   expect(sent.result,JSON.stringify(search)).toBe(`/admin/leave-config/types?duplicate=${id}`);
   expect(sent.statements,JSON.stringify(search)).toEqual([]);
  }
 },300_000);

 it('the two prompts ask about one leave type, in one transaction, at the same cost over 71 companies as over one',async()=>{
  const id=await newType('Fictional Prompt Leave');
  const cost:Record<'inactiveCheck'|'deleteCheck',Record<Persona,number>>={inactiveCheck:{} as never,deleteCheck:{} as never};
  for(const persona of PERSONAS){
   const inactive=await measure('inactiveCheck','no application waits',persona,()=>checkLeaveTypeInactiveAction(id));
   expect(inactive.result,persona).toEqual({ok:true,pendingApplications:0});
   cost.inactiveCheck[persona]=inactive.row.statements;
   const used=await measure('deleteCheck','with records',persona,()=>checkLeaveTypeDeleteAction(b.annualLeaveTypeId));
   expect(used.result,persona).toMatchObject({allowed:false,reason:expect.stringMatching(/^admin\.leaveTypeList\.reason\./)});
   cost.deleteCheck[persona]=used.row.statements;
  }
  for(const key of ['inactiveCheck','deleteCheck'] as const)expect(cost[key].group,`${key}: 71 companies cost no more than one`).toBeLessThanOrEqual(cost[key].single);
  state.session=personaCtx('group');
  for(const none of [randomUUID(),'not-an-id','']){
   expect(await checkLeaveTypeInactiveAction(none)).toEqual({ok:false,error:'admin.leaveTypeList.reason.gone'});
   expect(await checkLeaveTypeDeleteAction(none)).toEqual({allowed:false,reason:'admin.leaveTypeList.reason.gone'});
  }
 },300_000);

 it('the switch and Delete, in one transaction each',async()=>{
  for(const persona of PERSONAS){
   const id=await newType(`Fictional Switch Leave ${persona}`);
   const off=await measure('archive','make inactive',persona,()=>archiveLeaveTypeAction(fd({id,archived:'true'})));
   expect(off.result,persona).toEqual({ok:true});
   expect((await stored(id)).archivedAt).not.toBeNull();
   const on=await measure('archive','make active',persona,()=>archiveLeaveTypeAction(fd({id,archived:'false'})));
   expect(on.result,persona).toEqual({ok:true});
   expect((await stored(id)).archivedAt).toBeNull();
   expect(await archiveLeaveTypeAction(fd({id,archived:'true'}))).toEqual({ok:true});
   const gone=await measure('delete','unused and inactive',persona,()=>deleteLeaveTypeAction(fd({id})));
   expect(gone.result,persona).toEqual({ok:true,navigate:'/admin/leave-config/types'});
   expect(await stored(id)).toBeUndefined();
   // Pressed again on a stale page: said plainly, nothing recorded.
   expect(await deleteLeaveTypeAction(fd({id}))).toEqual({ok:false,error:'admin.leaveTypeList.reason.gone'});
   expect(await archiveLeaveTypeAction(fd({id,archived:'true'}))).toEqual({ok:false,error:'admin.leaveTypeList.reason.gone'});
   // The longest way to a yes: active, with one table whose selection nobody matches, so every question is asked.
   const active=await newType(`Fictional Unmatched Leave ${persona}`),lineageId=randomUUID(),scheme=randomUUID();
   await owner.db.insert(schema.entitlementTemplate).values({id:lineageId,tenantId:b.tenantId,lineageId,leaveTypeId:active,name:'Fictional unmatched table',serviceBands:[{fromYears:0,toYears:null,days:10}],validFrom:'2026-01-01'});
   await owner.db.insert(schema.entitlementEligibilityRule).values({id:scheme,tenantId:b.tenantId,lineageId:scheme,name:'Fictional unmatched',templateLineageId:lineageId,criteria:{companyIds:[randomUUID()]},validFrom:'2026-01-01'});
   const asked=await measure('deleteCheck','active, a table nobody matches',persona,()=>checkLeaveTypeDeleteAction(active));
   expect(asked.result,persona).toMatchObject({allowed:true});
   const went=await measure('delete','active, a table nobody matches',persona,()=>deleteLeaveTypeAction(fd({id:active})));
   expect(went.result,persona).toEqual({ok:true,navigate:'/admin/leave-config/types'});
   expect(await stored(active)).toBeUndefined();
  }
 },300_000);

 it('"Make active" posted by a Review & Activate page that was open before 565e61c4 lands on Basic Information, with a refusal when there is one',async()=>{
  state.session=personaCtx('group');
  const id=await newType('Fictional Review Leave',{archivedAt:new Date('2026-01-01T00:00:00Z')});
  expect(await landing(()=>archiveLeaveTypeAction(fd({id,archived:'false',returnTo:'review'})))).toBe(`/admin/leave-config/types?leaveType=${id}`);
  expect((await stored(id)).archivedAt).toBeNull();
  const missing=randomUUID();
  // A page that was open before 4a310717 posts `policy`: Review & Activate was on Leave Policy then.
  for(const returnTo of ['review','policy'])expect(await landing(()=>archiveLeaveTypeAction(fd({id:missing,archived:'false',returnTo})))).toBe(`/admin/leave-config/types?leaveType=${missing}&error=admin.leaveTypeList.reason.gone`);
 },300_000);

 it('a forged call from somebody who is no administrator is turned away before anything is read or written',async()=>{
  const id=await newType('Fictional Guarded Leave');
  const calls:[string,()=>Promise<unknown>][]=[
   ['the list',()=>draw({})],
   ['one leave type',()=>draw({leaveType:id})],
   ['Leave Policy',()=>draw({leaveType:id,view:'policy'})],
   ['Entitlement Table',()=>draw({leaveType:id,view:'tables'})],
   ['Application Rules',()=>draw({leaveType:id,view:'application'})],
   ['an older Review & Activate address',()=>draw({leaveType:id,view:'review'})],
   ['an older scheme address',()=>draw({leaveType:id,editRule:randomUUID()})],
   ['the browser title',()=>generateMetadata({searchParams:Promise.resolve({leaveType:id})})],
   ['checkLeaveTypeInactiveAction',()=>checkLeaveTypeInactiveAction(id)],
   ['checkLeaveTypeDeleteAction',()=>checkLeaveTypeDeleteAction(id)],
   ['archiveLeaveTypeAction',()=>archiveLeaveTypeAction(fd({id,archived:'true'}))],
   ['deleteLeaveTypeAction',()=>deleteLeaveTypeAction(fd({id}))],
  ];
  for(const [name,call] of calls){
   state.session={...member};
   const seen=await observeStatements(()=>landing(call));
   expect(seen.result,name).toBe('/');
   expect(seen.statements.filter(s=>/leave_type/i.test(s.sql)),`${name} reads no leave type`).toEqual([]);
  }
  expect((await stored(id)).archivedAt).toBeNull();
 },300_000);
});
