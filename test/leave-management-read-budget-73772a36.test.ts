/** Board 73772a36 — Leave > Settings > Leave Management, the employee workspace, at group scale (ADR 0181 read budgets;
 * FUTURE-BUILD-CONTRACT "Database read cost"; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * The page (app/admin/leave-config/leave-management/page.tsx) is rendered as a server render runs it on the fictional
 * 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts) with 3,000 employments, for the group
 * administrator, an administrator granted all 71 companies one by one, and a one-company administrator:
 *  - transactions and statements stay within BUDGETS and do not grow with the persona's company count;
 *  - the panel's Position and Job Grade filters combine with each other (and the Employee ID sort orders the list),
 *    checked against independent reads of the fixture;
 *  - the header names the selected employee's company, department, the position of the assignment in force today,
 *    job grade and detailed status (independent expected values);
 *  - an employee outside a one-company administrator's companies cannot be selected by URL (non-vacuous: the group
 *    administrator sees that same employee);
 *  - the active tab is kept in every tab link and in the panel's selection links;
 *  - acb42d8f: Leave History reads its years, the list and the days taken, and with an application open its record and one
 *    balance, in the same snapshot; closed, it reads no balance;
 *  - 0c66303a: Export Balances is there with and without an employee and names the companies of this administrator. The leave
 *    types it can be narrowed by are read when its box is opened, and no view of the page reads them: that read is measured here too.
 *    The list of recalculations and the Replacement Leave answer are read on their own tab only.
 * BUDGETS are the CI measurements. All names are invented. */
import {createElement} from 'react';
import {and,asc,desc,eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/leave-config/leave-management'}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,
  getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace),
  getFormatter:async()=>({dateTime:(value:Date)=>new Date(value).toISOString(),number:(value:number)=>String(value),list:(values:string[])=>values.join(', ')})};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import LeaveManagementPage from '../app/admin/leave-config/leave-management/page';
import {todayInKualaLumpur} from '../lib/hr-date';
import {GET as exportLeaveTypes} from '../app/api/leave/inquiry/leave-types/route';
import {setToilPolicy} from '../core/toil';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {explainStatements,observeStatements,type Captured} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

/** The page with nobody chosen. Measured on CI (run 50014821056): 2 transactions and 27 statements.
 *  0c66303a adds to what this page shows and to none of its limits. */
const BUDGETS={
 page:{transactions:2,statements:27},
 // faec69d3: the Leave Entitlement tab adds the overview (Employee Balances' row read, the year inputs and the leave
 // years, and the ineligible-type count) to the same snapshot. Measured on CI (run 50018265680): 63 for every persona.
 // 0c66303a: and, where the customer has Replacement Leave, the answer whether the employee may ask for it today. To keep the limit
 // the employee's leave rows are read once (core/own-leave-inputs.ts) for both balance reads, the year inputs and the years. The
 // tenant of this test has two leave types since then, where the 63 were measured with one: each type costs its own breakdown.
 entitlement:{transactions:2,statements:63},
 // e69ea031: an open Details section adds one savepoint and up to three bounded record reads to that same snapshot
 // (63 + savepoint + 3 reads + release = 68).
 details:{transactions:2,statements:68},
 // acb42d8f: one tab does what Leave History (43) and Leave Taken (67) did. It reads the years with leave, Employee Leave
 // Record's keyset page with the parts and the type list, and the approved leave of the year with the leave owner's day
 // weights (schedule and holidays once). An open application adds four bounded reads of its record and, in one savepoint, the
 // balance of its leave type. Measured on CI (run 52502080289): 52, and 78 with an application open, for every persona.
 history:{transactions:2,statements:52},
 historyOpen:{transactions:2,statements:78},
 // a8ccc5ab: Adjustment History adds one ledger read. Measured on CI (run 50288221615): 38 for every persona.
 // 0c66303a: the entitlement recalculations under the list come with the adjustments, in the same statement.
 adjustments:{transactions:2,statements:38}};
/** 0c66303a: the leave types of Export Balances, when its box is opened: who asks, and the list. */
const LEAVE_TYPES={transactions:1,statements:2};
type Persona='group'|'multi'|'single';
let b:Base,fixture:ScaleFixture;
/** 0c66303a: the tenant has Replacement Leave, so its tab says whether the employee may ask for it. */
let replacement:string;
let leave:string,s1:string,s2:string,s3:string,outsider:string,p1:string,p2:string,g1:string,g2:string;
const measured:Record<string,unknown>={};

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'toil','active');
 fixture=await buildScaleFixture(b,{employments:3000,events:200});
 [{id:replacement}]=await owner.db.insert(schema.leaveType).values({tenantId:b.tenantId,code:'REPLACEMENT',name:'Fictional Replacement Leave'}).returning({id:schema.leaveType.id});
 // The whole question is asked: the company lets employees ask, so criteria, overtime and salary are read too.
 await setToilPolicy(fixture.personas.group,{companyId:fixture.singleCompanyId,enabled:true,accrualBasis:'hours_worked',expiryDays:90,onExpiry:'convert_to_pay',allowFirstScheduleEligible:false,autoAccrueOnApproval:false,carryForwardAtYearEnd:false,employeeRequestEnabled:true});
 const active=new Set(fixture.activeEmploymentIds);
 const rows=await owner.db.select({id:schema.employment.id,companyId:schema.employment.companyId}).from(schema.employment)
  .where(eq(schema.employment.tenantId,b.tenantId)).orderBy(asc(schema.employment.id));
 const inSingle=rows.filter(r=>active.has(r.id)&&r.companyId===fixture.singleCompanyId).map(r=>r.id);
 expect(inSingle.length,'the one-company administrator\'s company has staff').toBeGreaterThanOrEqual(3);
 [s1,s2,s3]=inSingle;
 outsider=rows.find(r=>active.has(r.id)&&r.companyId!==fixture.singleCompanyId)!.id;
 const c=fixture.singleCompanyId;
 const [dept]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:c,name:'Fictional Finance 73772a36'}).returning({id:schema.department.id});
 [{id:p1},{id:p2}]=await owner.db.insert(schema.position).values([
  {tenantId:b.tenantId,companyId:c,title:'Fictional Payroll Clerk'},{tenantId:b.tenantId,companyId:c,title:'Fictional Treasury Analyst'},
 ]).returning({id:schema.position.id});
 [{id:g1},{id:g2}]=await owner.db.insert(schema.jobGrade).values([
  {tenantId:b.tenantId,code:'FG5-73772a36',name:'Fictional Grade Five'},{tenantId:b.tenantId,code:'FG6-73772a36',name:'Fictional Grade Six'},
 ]).returning({id:schema.jobGrade.id});
 const a=(employmentId:string,positionId:string,validFrom:string,validTo:string|null)=>({tenantId:b.tenantId,employmentId,companyId:c,departmentId:dept.id,
  positionId,employmentType:'full_time' as const,validFrom,validTo});
 // s3 moved from Payroll Clerk to Treasury Analyst on 1 Jan 2025: the header and the filter read the CURRENT one.
 await owner.db.insert(schema.assignment).values([a(s1,p1,'2022-01-01',null),a(s2,p1,'2022-01-01',null),a(s3,p1,'2022-01-01','2025-01-01'),a(s3,p2,'2025-01-01',null)]);
 await owner.db.update(schema.employment).set({gradeId:g1,confirmationDate:'2022-04-01'}).where(eq(schema.employment.id,s1));
 await owner.db.update(schema.employment).set({gradeId:g2,confirmationDate:'2022-04-01',resignationDate:'2099-12-31'}).where(eq(schema.employment.id,s2));
 await owner.db.update(schema.employment).set({gradeId:g1,confirmationDate:'2022-04-01'}).where(eq(schema.employment.id,s3));
 // 639fc85c: the tab lists a leave type that a table gives the employee or that holds days. The fixture has no tables, so
 // the days are recorded.
 await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId:s1,leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'12',effectiveOn:`${todayInKualaLumpur().slice(0,4)}-01-01`});
 // acb42d8f: leave of this year and the year before: over several dates (so its days are weighed), rejected, and approved by a level.
 const thisYear=Number(todayInKualaLumpur().slice(0,4)),request=(startDate:string,endDate:string,status:'approved'|'rejected')=>
  ({tenantId:b.tenantId,employmentId:s1,leaveTypeId:b.annualLeaveTypeId,startDate,endDate,days:'3',status,decidedAt:new Date(`${thisYear-1}-11-20T02:00:00Z`),createdAt:new Date(`${thisYear-1}-11-10T02:00:00Z`)});
 const requests=await owner.db.insert(schema.leaveRequest).values([request(`${thisYear}-01-01`,`${thisYear}-01-03`,'approved'),request(`${thisYear}-02-01`,`${thisYear}-02-03`,'rejected'),
  request(`${thisYear-1}-12-01`,`${thisYear-1}-12-03`,'approved')]).returning({id:schema.leaveRequest.id,startDate:schema.leaveRequest.startDate});
 leave=requests.find(r=>r.startDate===`${thisYear}-01-01`)!.id;
 await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId:s1,leaveTypeId:b.annualLeaveTypeId,entryType:'debit',days:'-3',effectiveOn:`${thisYear}-01-01`,sourceRequestId:leave});
 await owner.db.insert(schema.leaveApprovalStep).values({tenantId:b.tenantId,leaveRequestId:leave,subjectEmploymentId:s1,stepIndex:0,approverKind:'hr_admin',status:'approved',decidedAt:new Date(`${thisYear-1}-11-20T02:00:00Z`)});
},600_000);
afterAll(async()=>{console.log('LEAVE_MANAGEMENT_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const personaCtx=(persona:Persona):SessionContext=>({...fixture.personas[persona]});
const render=(sp:Record<string,string>)=>serverTreeSnapshot(createElement(LeaveManagementPage,{searchParams:Promise.resolve(sp)}));
async function measure(label:string,persona:Persona,sp:Record<string,string>,budget:keyof typeof BUDGETS='page'){
 state.session=personaCtx(persona);state.cookies={};
 const observed=await observeStatements(()=>render(sp));
 const row={label,persona,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('LEAVE_MANAGEMENT_BUDGET '+JSON.stringify(row));
 measured[`${label}|${persona}`]=row;
 expect(row.transactions,`${label} ${persona} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[budget].transactions);
 expect(row.statements,`${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[budget].statements);
 return {...observed,row};
}
async function databaseMs(label:string,statements:readonly Captured[]){
 let total=0;
 for(const e of await explainStatements(statements)){
  if(e.executionMs!==null)total+=e.executionMs+(e.planningMs??0);
  if(e.executionMs!==null&&e.executionMs>5)console.log('LEAVE_MANAGEMENT_EXPLAIN '+JSON.stringify({label,sql:e.sql.slice(0,160),executionMs:e.executionMs,hotspots:e.hotspots.slice(0,6)}));
 }
 measured[`db|${label}`]=Math.round(total*100)/100;
}
/** Client islands (and host elements) of a rendered page, with their props. */
function leaves(tree:unknown,match:(node:Record<string,unknown>)=>boolean):Record<string,unknown>[]{
 const out:Record<string,unknown>[]=[];
 const walk=(node:unknown)=>{
  if(node===null||typeof node!=='object')return;
  if(Array.isArray(node)){node.forEach(walk);return;}
  const n=node as Record<string,unknown>;
  if(n.props&&match(n)){out.push(n.props as Record<string,unknown>);}
  Object.values(n).forEach(walk);
 };
 walk(tree);return out;
}
const byType=(tree:unknown,type:string)=>leaves(tree,n=>n.type===type);
const byTestId=(tree:unknown,id:string)=>leaves(tree,n=>(n.props as Record<string,unknown>)['data-testid']===id);
type Picker={initial:{rows:{employmentId:string;employeeCode:string|null}[];total:number;filters:Record<string,string>;positionOptions?:{id:string;name:string}[];gradeOptions?:{id:string;name:string}[]}};
const pickerOf=(tree:unknown)=>{const found=byType(tree,'EmployeeScopePanel');expect(found).toHaveLength(1);return found[0] as unknown as {remote:Picker;preserve:Record<string,string>;selectedId:string|null};};
const noWider=(wide:{row:{statements:number}},narrow:{row:{statements:number}})=>expect(wide.row.statements,'statements do not grow with scope').toBeLessThanOrEqual(narrow.row.statements);

describe('73772a36: Leave Management at group scale',()=>{
 it('renders the panel, the header and the tabs within budget, for every persona',async()=>{
  state.session=personaCtx('group');await render({emp:s1});
  const group=await measure('selected','group',{emp:s1,tab:'history'},'history');
  const multi=await measure('selected','multi',{emp:s1,tab:'history'},'history');
  const single=await measure('selected','single',{emp:s1,tab:'history'},'history');
  noWider(group,single);noWider(multi,single);
  await databaseMs('selected group',group.statements);
  // Leave of this year only: the approved and the rejected one.
  expect(byTestId(group.result,'leave-history-count')[0]['data-count']).toBe('2');
  const none=await measure('nobody','group',{});
  expect(byTestId(none.result,'leave-management-empty')).toHaveLength(1);
  expect(byTestId(none.result,'leave-management-header')).toHaveLength(0);
  expect(byTestId(none.result,'leave-management-tabs')).toHaveLength(0);
  // 0c66303a: the file of balances can be asked for with and without an employee, for the companies of who asks.
  expect(none.statements.filter(s=>/"leave_type"/.test(s.sql)),'the page reads no list of leave types for it').toEqual([]);
  const exported=(tree:unknown)=>byType(tree,'ExportBalances')[0] as unknown as {companies:string[];departments:{id:string}[];today:string};
  const ofSingle=(await owner.db.select({name:schema.company.legalName}).from(schema.company).where(eq(schema.company.id,fixture.singleCompanyId))).map(c=>c.name);
  for(const [who,run,count] of [['group, nobody',none,71],['group',group,71],['multi',multi,71]] as const)expect(exported(run.result).companies.length,who).toBe(count);
  expect(exported(single.result).companies).toEqual(ofSingle);
  expect(exported(none.result).today).toBe(todayInKualaLumpur());
  // The header: independent expected values for s1 (current assignment, grade, confirmed, no end date).
  for(const run of [group,single]){
   const header=byTestId(run.result,'leave-management-header');
   expect(header).toHaveLength(1);
   expect(header[0]['data-employment-id']).toBe(s1);
   const text=JSON.stringify(header[0]);
   for(const want of ['Fictional Finance 73772a36','Fictional Payroll Clerk','Fictional Grade Five','people.employeeStatus.active'])expect(text,want).toContain(want);
  }
  // The tab stays where it was: the tab strip, every tab link and the panel's selection links keep it.
  // The tab strip renders on the server; its links are client islands carrying their props.
  expect(byTestId(group.result,'leave-management-tabs')).toHaveLength(1);
  // The snapshot drops boolean props (aria-selected), so the selected tab is read from its data-state.
  const links=leaves(group.result,n=>(n.props as Record<string,unknown>|undefined)?.role==='tab') as {id:string;href:string;'data-state':string}[];
  const keys=links.map(l=>l.id.replace('leave-management-tab-',''));
  expect(keys).toEqual(['entitlement','history','adjustments']);
  expect(links.filter(l=>l['data-state']==='active').map(l=>l.id)).toEqual(['leave-management-tab-history']);
  links.forEach((l,i)=>{const url=new URL(l.href,'http://x');expect(url.pathname).toBe('/admin/leave-config/leave-management');expect(url.searchParams.get('emp')).toBe(s1);expect(url.searchParams.get('tab')).toBe(keys[i]);});
  expect(pickerOf(group.result).preserve).toEqual({tab:'history'});
  expect(byTestId(group.result,'leave-management-tabpanel')[0]['data-tab']).toBe('history');
 },600_000);

 it('0c66303a: the leave types of Export Balances are read when its box is opened, whoever asks, and by no view of the page',async()=>{
  for(const persona of ['group','multi','single'] as const){
   state.session=personaCtx(persona);
   const observed=await observeStatements(()=>exportLeaveTypes(new Request('https://hr.example/api/leave/inquiry/leave-types')));
   measured[`export leave types|${persona}`]={transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
   expect([observed.result.status,((await observed.result.json()) as {leaveTypes:{id:string}[]}).leaveTypes.map(t=>t.id).sort()],persona).toEqual([200,[b.annualLeaveTypeId,replacement].sort()]);
   expect(observed.transactions,persona).toBe(LEAVE_TYPES.transactions);
   expect(observed.statements.length,persona).toBeLessThanOrEqual(LEAVE_TYPES.statements);
   if(persona==='group')await databaseMs('export leave types group',observed.statements);
  }
 },120_000);

 it('a8ccc5ab: Adjustment History reads in the same snapshot, within budget, for every persona',async()=>{
  const runs=[] as Awaited<ReturnType<typeof measure>>[];
  for(const persona of ['group','multi','single'] as const)runs.push(await measure('adjustments',persona,{emp:s1,tab:'adjustments'},'adjustments'));
  noWider(runs[0],runs[2]);noWider(runs[1],runs[2]);
  for(const run of runs)expect(byTestId(run.result,'leave-management-tabpanel')[0]['data-tab']).toBe('adjustments');
  // 0c66303a: the recalculations are read here and on no other tab.
  const recalculations=(run:{statements:readonly Captured[]})=>run.statements.filter(s=>/entitlement_recalc|previous_grade/.test(s.sql)).length;
  expect(recalculations(runs[0]!)).toBeGreaterThan(0);
  state.session=personaCtx('group');
  expect(recalculations(await observeStatements(()=>render({emp:s1})))).toBe(0);
  await databaseMs('adjustments group',runs[0].statements);
 },600_000);

 it('acb42d8f: an open application on Leave History reads its record and one balance, within budget, for every persona',async()=>{
  const runs=[] as Awaited<ReturnType<typeof measure>>[];
  for(const persona of ['group','multi','single'] as const)runs.push(await measure('history open',persona,{emp:s1,tab:'history',open:leave},'historyOpen'));
  noWider(runs[0],runs[2]);noWider(runs[1],runs[2]);
  for(const run of runs){
   expect(byTestId(run.result,'leave-history-details')[0]?.['data-request-id']).toBe(leave);
   expect(leaves(run.result,n=>(n.props as Record<string,unknown>)['data-kind']==='row'),'the balance was read').toHaveLength(1);
  }
  await databaseMs('history open group',runs[0].statements);
 },600_000);

 it('acb42d8f: a link to the former Leave Taken tab opens Leave History for the year of its period',async()=>{
  state.session=personaCtx('single');
  const year=Number(todayInKualaLumpur().slice(0,4));
  for(const [sp,want] of [[{},year],[{period:'lastYear'},year-1],[{period:'custom',from:`${year-1}-03-01`,to:`${year}-02-28`},year-1],[{period:'custom',from:'nonsense'},year]] as const){
   const tree=await render({emp:s1,tab:'taken',...sp});
   expect(byTestId(tree,'leave-management-tabpanel')[0]['data-tab'],JSON.stringify(sp)).toBe('history');
   expect(byTestId(tree,'leave-history-tab')[0]['data-year'],JSON.stringify(sp)).toBe(String(want));
  }
 },600_000);

 it('faec69d3: the Leave Entitlement tab reads the overview in the same snapshot, within budget, for every persona',async()=>{
  const runs=[] as Awaited<ReturnType<typeof measure>>[];
  for(const persona of ['group','multi','single'] as const)runs.push(await measure('entitlement',persona,{emp:s1},'entitlement'));
  for(const run of runs){
   const [overview]=byTestId(run.result,'leave-entitlement-overview');
   expect(overview,'the overview renders').toBeTruthy();
   expect(Number(overview['data-leave-year'])).toBe(Number(String(overview['data-as-of']).slice(0,4)));
   expect(byTestId(run.result,'leave-management-tabpanel')[0]['data-tab']).toBe('entitlement');
  }
  noWider(runs[0],runs[2]);
  await databaseMs('entitlement group',runs[0].statements);
 },300_000);

 it('e69ea031: an open Details section reads its records in the same snapshot, within budget, for every persona',async()=>{
  state.session=personaCtx('single');
  const links=byTestId(await render({emp:s1,tab:'entitlement'}),'view-details');
  expect(links.length,'the employee has an overview row with View details').toBeGreaterThan(0);
  const type=new URL(String(links[0].href),'http://x').searchParams.get('type')!;
  const runs=[] as Awaited<ReturnType<typeof measure>>[];
  for(const persona of ['group','multi','single'] as const)runs.push(await measure('details',persona,{emp:s1,tab:'entitlement',type},'details'));
  for(const run of runs){
   const [section]=byTestId(run.result,'leave-entitlement-details');
   expect(section,'the Details section renders').toBeTruthy();
   expect(section['data-leave-type-id']).toBe(type);
   expect(byTestId(run.result,'leave-details-records-error'),'the records read succeeded').toHaveLength(0);
  }
  noWider(runs[0],runs[2]);
  await databaseMs('details group',runs[0].statements);
 },300_000);

 it('the header follows the assignment in force today and the detailed status',async()=>{
  state.session=personaCtx('single');
  const s3Header=JSON.stringify(byTestId(await render({emp:s3}),'leave-management-header'));
  expect(s3Header).toContain('Fictional Treasury Analyst');
  expect(s3Header).not.toContain('Fictional Payroll Clerk');
  const s2Header=JSON.stringify(byTestId(await render({emp:s2}),'leave-management-header'));
  expect(s2Header).toContain('people.employeeStatus.active_serving_notice');
  expect(s2Header).toContain('Fictional Grade Six');
 },300_000);

 it('Position and Job Grade combine, and the Employee ID sort orders the whole list, against independent reads',async()=>{
  const ids=(p:Picker)=>p.initial.rows.map(r=>r.employmentId).sort();
  const byPosition=await measure('position','single',{pickerPosition:p1});
  expect(ids(pickerOf(byPosition.result).remote as unknown as Picker)).toEqual([s1,s2].sort());
  const combined=await measure('position+grade','single',{pickerPosition:p1,pickerGrade:g1});
  expect(ids(pickerOf(combined.result).remote as unknown as Picker)).toEqual([s1]);
  state.session=personaCtx('single');
  // s3's OLD assignment was Payroll Clerk; only its current one (Treasury Analyst) counts.
  expect(ids(pickerOf(await render({pickerPosition:p2})).remote as unknown as Picker)).toEqual([s3]);
  // Combined with the active status and a search for one code.
  const [code]=await owner.db.select({code:schema.employment.employeeCode}).from(schema.employment).where(eq(schema.employment.id,s1));
  expect(ids(pickerOf(await render({pickerPosition:p1,pickerStatus:'active',pickerQ:code.code!})).remote as unknown as Picker)).toEqual([s1]);
  // The choices offered are the ones represented in the population.
  const initial=(pickerOf(byPosition.result).remote as unknown as Picker).initial;
  expect(initial.positionOptions?.map(o=>o.name)).toEqual(['Fictional Payroll Clerk','Fictional Treasury Analyst']);
  expect(initial.gradeOptions?.map(o=>o.name)).toEqual(['Fictional Grade Five','Fictional Grade Six']);
  // Employee ID descending: the first page is the company's 25 highest codes, in order (an independent read).
  const sorted=await measure('code_desc','single',{pickerSort:'code_desc'});
  const page=(pickerOf(sorted.result).remote as unknown as Picker).initial;
  const expected=await owner.db.select({id:schema.employment.id}).from(schema.employment)
   .where(and(eq(schema.employment.tenantId,b.tenantId),eq(schema.employment.companyId,fixture.singleCompanyId))).orderBy(desc(schema.employment.employeeCode)).limit(25);
  expect(expected.length).toBeGreaterThan(3);
  expect(page.rows.map(r=>r.employmentId)).toEqual(expected.map(r=>r.id));
  expect(page.filters.sort).toBe('code_desc');
  // Default order is Name A–Z.
  state.session=personaCtx('single');
  expect((pickerOf(await render({})).remote as unknown as Picker).initial.filters.sort).toBe('name_asc');
 },300_000);

 it('refuses an employee outside the administrator\'s companies, by URL',async()=>{
  // Non-vacuous: the group administrator sees that employee.
  state.session=personaCtx('group');
  const wide=await render({emp:outsider});
  expect(byTestId(wide,'leave-management-header')[0]?.['data-employment-id']).toBe(outsider);
  state.session=personaCtx('single');
  const narrow=await render({emp:outsider});
  expect(byTestId(narrow,'leave-management-refused')).toHaveLength(1);
  expect(byTestId(narrow,'leave-management-header')).toHaveLength(0);
  expect(JSON.stringify(narrow)).not.toContain(outsider);
  // A malformed id and an invalid position filter are refused the same way, never read.
  expect(byTestId(await render({emp:'not-a-uuid'}),'leave-management-refused')).toHaveLength(1);
  expect(byTestId(await render({pickerPosition:"x' or 1=1"}),'leave-management-refused')).toHaveLength(1);
 },300_000);

 it('refuses a signed-in employee who is not an administrator',async()=>{
  const [emp]=await owner.db.select({personId:schema.employment.personId}).from(schema.employment).where(eq(schema.employment.id,s1));
  state.session={...(await entitledCtx(b,['employee'])),personId:emp.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
  await expect(render({emp:s1})).rejects.toThrow(/NEXT_REDIRECT|Forbidden|forbidden|not authori[sz]ed/i);
 },120_000);
});
