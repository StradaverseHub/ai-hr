/** Board 9f7e15ef (Stage 1) — Self Overtime as a server render runs it: what is on the page, what each address opens,
 * and what it costs (ADR 0181 read budgets; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * The clock is fixed at 22 December 2026, noon in Malaysia, the approved plan's example day: the page opens on 1 September to
 * 31 December 2026 and the employee has applied for 4 to 8 January 2027.
 *  - BUDGETS are the CI measurements of the main page (each view), of the form inside it, and of the form's old address;
 *  - more applications do not mean more statements;
 *  - an employee cannot open somebody else's form by address, and never sees a colleague's applications.
 * All names are invented. */
import {createElement} from 'react';
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/attendance/plan-ot'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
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
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),getSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import SelfOvertimePage from '../app/attendance/plan-ot/page';
import ApplyOtPlanPage from '../app/attendance/plan-ot/apply/page';
import {overtimeMonthFigures} from '../app/attendance/plan-ot/month-card';
import {decideAttendanceCorrection,requestAttendanceCorrection} from '../core/attendance';
import {resolveEntitlementsTx} from '../core/entitlements';
import {hireEmployee} from '../core/org';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,type Base} from './harness';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

const TODAY='2026-12-22';
/** Measured on CI (run 51246324130). `card` is what the This month card adds to the main page by itself, and is part of
 * each view's figure; the later-applications count is one more transaction on the two list views. */
const BUDGETS={
 card:{transactions:2,statements:6},
 records:{transactions:6,statements:27},
 applications:{transactions:7,statements:25},
 calendar:{transactions:6,statements:35},
 // Stage 2 (measured in run 51370891817: 60, 102, 66 and 46 statements): the table of dates is one more transaction of 24
 // statements, held by itself in test/overtime-application-9f7e15ef.test.ts.
 apply:{transactions:7,statements:62},
 // A date that has happened also reads its attendance day.
 applyPast:{transactions:8,statements:105},
 onBehalf:{transactions:7,statements:68},
 // Several dates: the block about one day and its reads are not there; a second month has its own line.
 applyRange:{transactions:7,statements:48},
};
type Actor={employmentId:string;ctx:SessionContext};
type Params=Record<string,string>;
let b:Base,me:Actor,colleague:Actor,hr:Actor;

async function hire(name:string,role:'employee'|'hr_admin'='employee'):Promise<Actor>{
 const e=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:`${randomUUID()}@example.invalid`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,e.personId,role);
 if(role==='hr_admin')await owner.db.update(schema.roleAssignment).set({companyId:b.companyId}).where(eq(schema.roleAssignment.appUserId,userId));
 const entitlements=await owner.db.transaction(tx=>resolveEntitlementsTx(tx,b.tenantId));
 const ctx:SessionContext={...adminCtx(b),userId,personId:e.personId,roles:[role],grants:[{role,companyId:role==='hr_admin'?b.companyId:null}],entitlements};
 return {employmentId:e.employmentId,ctx};
}
const day=(who:Actor,date:string,otMinutes:number)=>owner.db.insert(schema.attendance).values({tenantId:b.tenantId,employmentId:who.employmentId,attendanceDate:date,
 checkInAt:'09:00:00',checkOutAt:'20:30:00',workedMinutes:600,otMinutes,calcTrace:{v:1,overtime:{rawMinutes:otMinutes}} as never});
const file=async(who:Actor,date:string,minutes=60)=>(await requestAttendanceCorrection(who.ctx,{employmentId:who.employmentId,date,requestedOtMinutes:minutes,reason:`Overtime ${date}`,
 plannedStartTime:'18:00',plannedEndTime:`${18+minutes/60}:00`})).correctionId;

const main=(sp:Params)=>serverTreeSnapshot(createElement(SelfOvertimePage,{searchParams:Promise.resolve(sp)}));
const oldAddress=(sp:Params)=>serverTreeSnapshot(createElement(ApplyOtPlanPage,{searchParams:Promise.resolve(sp)}));
async function measure(label:string,budget:keyof typeof BUDGETS,who:Actor,work:()=>Promise<unknown>){
 state.session=who.ctx;
 const observed=await observeStatements(work);
 const row={label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('SELF_OVERTIME_BUDGET '+JSON.stringify(row));
 expect(row.transactions,`${label} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${label} transactions`).toBeLessThanOrEqual(BUDGETS[budget].transactions);
 expect(row.statements,`${label} statements`).toBeLessThanOrEqual(BUDGETS[budget].statements);
 return {tree:observed.result,text:JSON.stringify(observed.result),...row};
}
const open=async(who:Actor,sp:Params,page=main)=>{state.session=who.ctx;const tree=await page(sp);return {tree,text:JSON.stringify(tree)};};
/** Every rendered node's props, in document order. */
function props(tree:unknown):Record<string,unknown>[]{
 const out:Record<string,unknown>[]=[];
 const walk=(node:unknown)=>{
  if(node===null||typeof node!=='object')return;
  if(Array.isArray(node)){node.forEach(walk);return;}
  const n=node as Record<string,unknown>;
  if(n.props&&typeof n.props==='object')out.push(n.props as Record<string,unknown>);
  Object.values(n).forEach(walk);
 };
 walk(tree);return out;
}
const hrefs=(tree:unknown)=>props(tree).map(p=>p.href).filter((h):h is string=>typeof h==='string');
const dates=(tree:unknown)=>Object.fromEntries(props(tree).filter(p=>p.type==='date'&&(p.name==='from'||p.name==='to')).map(p=>[p.name,p.defaultValue]));
const named=(tree:unknown,name:string)=>props(tree).filter(p=>p.name===name).map(p=>p.value);
const scope=(tree:unknown)=>{const found=props(tree).filter(p=>typeof p.hrefBeforeDate==='string');expect(found).toHaveLength(1);return found[0];};
const cancel=(tree:unknown)=>props(tree).find(p=>'data-apply-cancel' in p)?.href;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();
 vi.useFakeTimers({toFake:['Date'],now:new Date(`${TODAY}T04:00:00Z`)});
 b=await seedAttendanceSubmissionBase();
 me=await hire('Fictional Overtime Worker');colleague=await hire('Fictional Colleague');hr=await hire('Fictional HR','hr_admin');
 await day(me,'2026-12-01',90);await day(me,'2026-12-02',60);
 await decideAttendanceCorrection(adminCtx(b),{expectedStageIndex:0,correctionId:await file(me,'2026-12-24',120),decision:'approved'});
 await file(me,'2026-12-28',180);
 for(const date of ['2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08'])await file(me,date);
 await file(colleague,'2027-02-10');
},300_000);
afterAll(async()=>{vi.useRealTimers();await closeAll();});

describe('the main page',()=>{
 it('opens on the approved default range, with this month on top and the later applications said, within budget',async()=>{
  const page=await measure('records','records',me,()=>main({}));
  expect(dates(page.tree)).toEqual({from:'2026-09-01',to:'2026-12-31'});
  // This month: planned is waiting plus approved (2h + 3h), approved 2h, clocked 1h30 + 1h, and the limit counts
  // the clocked 2h30 and the approved 2h that is not worked yet.
  const card=JSON.stringify(props(page.tree).find(p=>p['data-overtime-month']==='card')??null);
  for(const want of ['me.otCalThisMonth','December 2026','"5h"','"2h"','"2h30m"','me.otCalOfCap{\\"used\\":\\"4h30m\\",\\"cap\\":\\"104h\\"}','me.otCalCountPending{\\"n\\":1}','me.otCalCountApproved{\\"n\\":1}'])expect(card,want).toContain(want);
  expect(page.text.indexOf('"data-overtime-month":"card"')).toBeLessThan(page.text.indexOf('me.otRecViewRecords'));
  // Five applications in January, none of the colleague's, and a link that brings them into the range.
  expect(page.text).toContain('me.otLaterApplications{\\"count\\":5,\\"date\\":\\"31-Dec-2026\\"}');
  expect(hrefs(page.tree)).toContain('/attendance/plan-ot?from=2026-09-01&to=2027-01-08');
  const shown=await open(me,{from:'2026-09-01',to:'2027-01-08'});
  expect(props(shown.tree).map(p=>p['data-record-date']).filter(Boolean)).toEqual(expect.arrayContaining(['2027-01-08','2027-01-04','2026-12-28','2026-12-24']));
  expect(shown.text).not.toContain('me.otLaterApplications');
  expect(JSON.stringify(shown.tree)).not.toContain('2027-02-10');
 },120_000);

 it('the shortcuts fill the two dates; a past month and an open end say nothing about later applications',async()=>{
  const page=await open(me,{});
  expect(hrefs(page.tree)).toEqual(expect.arrayContaining(['/attendance/plan-ot?from=2026-12-01&to=2026-12-31','/attendance/plan-ot?from=2026-11-01&to=2026-11-30']));
  const last=await open(me,{from:'2026-11-01',to:'2026-11-30'});
  expect(dates(last.tree)).toEqual({from:'2026-11-01',to:'2026-11-30'});
  expect(last.text).not.toContain('me.otLaterApplications');
  const openEnd=await open(me,{preset:'custom',from:'2026-12-01',to:''});
  expect(dates(openEnd.tree)).toEqual({from:'2026-12-01',to:''});
  expect(openEnd.text).not.toContain('me.otLaterApplications');
  expect(openEnd.text).toContain('2027-01-08');
 },120_000);

 it('Applications and Calendar stay, within budget; a calendar date opens the form for that date',async()=>{
  const applications=await measure('applications','applications',me,()=>main({view:'applications'}));
  expect(applications.text).toContain('me.otSummaryRequests{\\"count\\":2}');
  expect(applications.text).toContain('me.otWindowRange{\\"from\\":\\"01-Sep-2026\\",\\"to\\":\\"31-Dec-2026\\"}');
  expect(applications.text).toContain('me.otLaterApplications{\\"count\\":5');
  expect(hrefs(applications.tree)).toContain('/attendance/plan-ot?view=applications&from=2026-09-01&to=2027-01-08');
  const calendar=await measure('calendar','calendar',me,()=>main({view:'calendar',month:'2027-01'}));
  const grid=props(calendar.tree).find(p=>p.dayHrefBase!==undefined)!;
  expect(`${grid.dayHrefBase}?date=2027-01-11${grid.dayHrefSuffix}`).toBe('/attendance/plan-ot?date=2027-01-11&apply=1&view=calendar&month=2027-01');
 },120_000);

 it('costs no more with more applications',async()=>{
  const before=await measure('records few','records',me,()=>main({}));
  const list=await measure('applications few','applications',me,()=>main({view:'applications'}));
  for(let i=1;i<=12;i++)await file(me,`2027-03-${String(i).padStart(2,'0')}`);
  const after=await measure('records many','records',me,()=>main({}));
  const longList=await measure('applications many','applications',me,()=>main({view:'applications'}));
  expect(after.text).toContain('me.otLaterApplications{\\"count\\":17');
  expect([after.transactions,after.statements]).toEqual([before.transactions,before.statements]);
  expect([longList.transactions,longList.statements]).toEqual([list.transactions,list.statements]);
  // What the card itself adds, for the record.
  await measure('month card alone','card',me,()=>overtimeMonthFigures(me.ctx,me.employmentId,TODAY));
 },240_000);
});

describe('the form inside the page',()=>{
 it('opens for the chosen date, carries the list it was opened over, and does not read that list',async()=>{
  const page=await measure('apply','apply',me,()=>main({apply:'1',date:'2027-01-05',view:'applications',status:'pending',from:'2026-12-01',to:'2026-12-31'}));
  const place='/attendance/plan-ot?view=applications&status=pending&from=2026-12-01&to=2026-12-31';
  expect(scope(page.tree)).toMatchObject({date:'2027-01-05',hrefBeforeDate:`${place}&apply=1&date=`});
  expect(cancel(page.tree)).toBe(place);
  expect(named(page.tree,'returnQuery')).toEqual([place.split('?')[1]]);
  // The month line is the chosen date's month, and the application already filed for the date is named.
  expect(page.text).toContain('"data-overtime-month":"line"');
  expect(page.text).toContain('January 2027');
  expect(page.text).toContain('me.otCalAlreadyFiled');
  expect(page.text).not.toContain('data-overtime-records');
  expect(page.text).not.toContain('me.otSummaryRequests');
 },120_000);

 it('opens on tomorrow without a date, or with one that does not exist, and says when nothing is filed',async()=>{
  for(const sp of [{apply:'1'},{apply:'1',date:'2026-02-30'}] as Params[]){
   const page=await open(me,sp);
   expect(scope(page.tree)).toMatchObject({date:'2026-12-23',hrefBeforeDate:'/attendance/plan-ot?apply=1&date='});
   expect(page.text).toContain('me.otApplyNothingFiled');
  }
 },120_000);

 it('shows what was clocked on a past date, within budget',async()=>{
  const page=await measure('apply past','applyPast',me,()=>main({apply:'1',date:'2026-12-01'}));
  expect(page.text).toContain('09:00 – 20:30');
  expect(page.text).toContain('"1h30m"');
 },120_000);
});

describe('several dates (stage 2)',()=>{
 it('draws the table for the range and both months, and costs the same for 2 and for 14 dates',async()=>{
  const place='/attendance/plan-ot?view=applications&status=pending&from=2026-12-01&to=2026-12-31',list={apply:'1',view:'applications',status:'pending',from:'2026-12-01',to:'2026-12-31'};
  const table=(tree:unknown)=>props(tree).find(p=>Array.isArray(p.rows)&&Array.isArray(p.months)) as {rows:{date:string;check:{state:string;reason?:string}}[];months:{month:string}[]};
  const two=await measure('apply 2 dates','applyRange',me,()=>main({...list,date:'2026-12-31',dateTo:'2027-01-01'}));
  const page=await measure('apply 14 dates','applyRange',me,()=>main({...list,date:'2026-12-25',dateTo:'2027-01-07'}));
  expect([page.transactions,page.statements]).toEqual([two.transactions,two.statements]);
  expect(scope(page.tree)).toMatchObject({date:'2026-12-25',dateTo:'2027-01-07',hrefBeforeDate:`${place}&apply=1&date=`});
  expect(cancel(page.tree)).toBe(place);
  const {rows,months}=table(page.tree);
  expect([rows.length,rows[0].date,rows[13].date]).toEqual([14,'2026-12-25','2027-01-07']);
  expect(months.map(m=>m.month)).toEqual(['2026-12','2027-01']);
  // The dates applied for in the fixture cannot be ticked, and nothing of the colleague is there.
  expect(rows.filter(row=>row.check.state==='blocked').map(row=>[row.date,row.check.reason])).toEqual(['2026-12-28','2027-01-04','2027-01-05','2027-01-06','2027-01-07'].map(date=>[date,'overtimeWaiting']));
  // One line a month; the block about one day gives way to the table.
  expect(page.text.split('"data-overtime-month":"line"')).toHaveLength(3);
  expect(page.text).not.toContain('me.otApplyNothingFiled');expect(page.text).not.toContain('me.otCalAlreadyFiled');
  expect(page.text).toContain('me.otRangeSubmitHelp');
 },240_000);
 it('a last date the form does not take opens the first date alone',async()=>{
  for(const dateTo of ['2027-01-24','2027-01-09','nonsense','2027-02-30']){
   const page=await open(me,{apply:'1',date:'2027-01-10',dateTo});
   expect(scope(page.tree),dateTo).toMatchObject({date:'2027-01-10',dateTo:'2027-01-10'});
  }
 },120_000);
 it('an employee cannot read a colleague’s table by address',async()=>{
  state.session=me.ctx;
  await expect(oldAddress({onBehalfOf:colleague.employmentId,date:'2027-02-09',dateTo:'2027-02-12'})).rejects.toThrow('NEXT_NOT_FOUND');
  const behalf=await measure('on behalf 14 dates','onBehalf',hr,()=>oldAddress({onBehalfOf:colleague.employmentId,date:'2027-02-01',dateTo:'2027-02-14'}));
  expect(scope(behalf.tree)).toMatchObject({date:'2027-02-01',dateTo:'2027-02-14',hrefBeforeDate:`/attendance/plan-ot/apply?onBehalfOf=${colleague.employmentId}&date=`});
 },120_000);
});

describe('the old Apply address',()=>{
 it('opens the same form with a chat card’s date and times',async()=>{
  const page=await measure('old address','apply',me,()=>oldAddress({date:'2027-01-11',start:'18:00',end:'21:00'}));
  expect(scope(page.tree)).toMatchObject({date:'2027-01-11',hrefBeforeDate:'/attendance/plan-ot/apply?date='});
  expect(props(page.tree).find(p=>p.startAsked!==undefined)).toMatchObject({startAsked:'18:00',endAsked:'21:00'});
  expect(cancel(page.tree)).toBe('/attendance/plan-ot');
  const refused=await open(me,{date:'2027-01-11',error:'Fictional refusal',start:'25:99'},oldAddress);
  expect(refused.text).toContain('Fictional refusal');
  expect(props(refused.tree).some(p=>p.startAsked!==undefined&&p.startAsked!==null)).toBe(false);
 },120_000);

 it('opens for a chosen employee on behalf, with that employee kept in every address and no link to the requester’s own list',async()=>{
  const page=await measure('on behalf','onBehalf',hr,()=>oldAddress({onBehalfOf:me.employmentId,date:'2027-01-05'}));
  expect(scope(page.tree)).toMatchObject({date:'2027-01-05',hrefBeforeDate:`/attendance/plan-ot/apply?onBehalfOf=${me.employmentId}&date=`});
  expect(named(page.tree,'onBehalfOf')).toEqual([me.employmentId]);
  expect(page.text).toContain('me.otCalAlreadyFiled');
  expect(page.text).not.toContain('me.otCalManageOnList');
 },120_000);

 it('an employee cannot open a colleague’s form by address',async()=>{
  state.session=me.ctx;
  await expect(oldAddress({onBehalfOf:colleague.employmentId})).rejects.toThrow('NEXT_NOT_FOUND');
  // The main page has no such parameter: it stays the reader's own.
  const own=await open(me,{apply:'1',onBehalfOf:colleague.employmentId});
  expect(named(own.tree,'onBehalfOf')).toEqual([]);
 },120_000);
});
