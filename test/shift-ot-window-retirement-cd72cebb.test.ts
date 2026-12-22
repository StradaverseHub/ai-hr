/** Board cd72cebb, Stage 1 — "Overtime windows of a shift": the page app/admin/attendance/[shiftId]/overtime-windows/page.tsx and
 * its three server actions (ADR 0181 read budgets), on the fictional 71-company group fixture.
 *
 *  - starting the check queues exactly one background job and compares nothing in the request; reading the page, accepting 200
 *    employees and ending the windows stay within BUDGETS;
 *  - forged posts are refused on the server: an administrator granted every company one by one, a one-company administrator, an
 *    employee, another customer's shift;
 *  - the windows cannot be ended without a finished check, with an open difference, after a setting or a closed month changed, or
 *    on a date that is not in the future; each refusal changes nothing;
 *  - the database says the same without the service, keeps finished reports as they are and dated windows as history.
 * What the check finds is test/shift-ot-window-comparison-cd72cebb.test.ts. All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/admin/attendance'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),notFound:()=>{throw new Error('NEXT_NOT_FOUND');}}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import ShiftOvertimeWindowsPage from '../app/admin/attendance/[shiftId]/overtime-windows/page';
import {acceptShiftWindowDifferencesAction,endShiftWindowsAction,startShiftWindowCheckAction} from '../app/admin/attendance/[shiftId]/overtime-windows/actions';
import {createShift,deleteShift,updateShift} from '../core/roster';
import {shiftWindowRetirementView,shiftWindowSettingsTx} from '../core/shift-ot-window-retirement';
import type {ActionNavigation} from '../lib/action-navigation';
import {formatDmy} from '../lib/date-display';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';
import {seedShiftOtWindows,shiftOtWindowRows} from './helpers/shift-ot-windows';
import {closeMonth,monthBefore} from './helpers/shift-window-fixture';
import {explainStatements,observeStatements} from './helpers/statement-observer';

type Key='page'|'start'|'accept'|'end';
/** The measured values. Budgets only go down. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 page:{transactions:1,statements:8},
 start:{transactions:1,statements:6},
 accept:{transactions:1,statements:6},
 end:{transactions:1,statements:12},
};
const DIFFERING=230,EMPLOYEES=250;
const hrDay=createPinnedHrDay(),day=hrDay.day;
let b:Base,other:Base,fixture:ScaleFixture,shiftId:string,shiftInput:Parameters<typeof createShift>[1],foreignShift:string;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 other=await seedBase();
 foreignShift=(await createShift(adminCtx(other),{code:'THEIRS',name:'Fictional other customer',startTime:'09:00',endTime:'18:00',weeklyPattern:[1,2,3,4,5]})).id;
 await seedShiftOtWindows(other.tenantId,foreignShift,[{startTime:'18:00',endTime:'19:00'}]);
 hrDay.pin();
},600_000);
afterAll(async()=>{hrDay.release();await closeAll();});
beforeEach(async()=>{
 await owner.client`delete from bulk_job`;
 const code='OW_'+randomUUID().slice(0,6);
 shiftInput={code,name:`Fictional ${code}`,startTime:'09:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5]};
 shiftId=(await createShift(adminCtx(b),shiftInput)).id;
 await seedShiftOtWindows(b.tenantId,shiftId,[{label:'Before',startTime:'07:00',endTime:'09:00'},{label:'Evening',startTime:'18:00',endTime:'19:00'}]);
 as('group');
});

const session=(persona:'group'|'multi'|'single')=>({...fixture.personas[persona]}) as SessionContext;
const as=(persona:'group'|'multi'|'single')=>{state.session=session(persona);};
const employee=():SessionContext=>({...session('single'),roles:['employee'],grants:[{role:'employee',companyId:null}]});
const act=async(action:(form:FormData)=>Promise<ActionNavigation>,fields:[string,string][],on=shiftId)=>{
 const form=new FormData();form.set('shiftId',on);for(const [key,value] of fields)form.append(key,value);
 const {navigate}=await action(form),url=new URL(navigate,'https://fixture.invalid');
 return {path:url.pathname,toast:url.searchParams.get('toast'),error:url.searchParams.get('error')};
};
const start=(on?:string)=>act(startShiftWindowCheckAction,[],on);
const accept=(comparisonId:string,employmentIds:readonly string[],reason='Fictional reason')=>act(acceptShiftWindowDifferencesAction,[['comparisonId',comparisonId],['reason',reason],...employmentIds.map((id):[string,string]=>['employmentId',id])]);
const end=(comparisonId:string,retiredFrom=day(5))=>act(endShiftWindowsAction,[['comparisonId',comparisonId],['retiredFrom',retiredFrom]]);
const refused=(code:string)=>({toast:null,error:`admin.shiftWindows.refused.${code}`});
const page=()=>serverTreeSnapshot(createElement(ShiftOvertimeWindowsPage,{params:Promise.resolve({shiftId}),searchParams:Promise.resolve({})}));
const dates=async(on=shiftId)=>(await shiftOtWindowRows(on)).map(row=>row.retiredFrom);
/** A finished check of the shift as the worker leaves it, in which the first `differing` of `employees` employees differ. */
async function finishedCheck(differing=0,employees=differing){
 const ctx=session('group'),id=randomUUID(),month=`${monthBefore(hrDay.today(),1)}-01`;
 await withTenant(ctx,async tx=>{
  const {digest,months}=await shiftWindowSettingsTx(tx,ctx,shiftId);
  await tx.insert(schema.shiftOtWindowComparison).values({id,tenantId:b.tenantId,shiftId,bulkJobId:randomUUID(),months,settingsDigest:digest,createdByUserId:ctx.userId!});
  if(employees)await tx.insert(schema.shiftOtWindowComparisonLine).values(fixture.employmentIds.slice(0,employees).map((employmentId,index)=>({comparisonId:id,employmentId,month,tenantId:b.tenantId,
   recordedMinutes:60,proposedMinutes:index<differing?120:60,daysCompared:1,daysDiffering:index<differing?1:0,days:index<differing?[{date:month,recorded:60,without:120}]:[]})));
  await tx.update(schema.shiftOtWindowComparison).set({completedAt:sql`now()`}).where(eq(schema.shiftOtWindowComparison.id,id));
 });
 return id;
}
async function measure<T>(key:Key,work:()=>Promise<T>){
 const run=await observeStatements(work);
 let dbMs=0;
 for(const row of await explainStatements(run.statements))if(row.executionMs!==null)dbMs+=row.executionMs+(row.planningMs??0);
 console.log('SHIFT_WINDOWS_BUDGET '+JSON.stringify({key,transactions:run.transactions,statements:run.statements.length,dbMs:Math.round(dbMs*100)/100}));
 expect(run.transactions,`${key} transactions`).toBeGreaterThan(0);
 expect(run.transactions,`${key} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(run.statements.length,`${key} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return run.result;
}

describe('cd72cebb: the page and its actions at group scale',()=>{
 it('queues one check and compares nothing in the request; the page follows it',async()=>{
  // Warm the connection first: the driver's one-time type lookup must not be counted.
  await start();await owner.client`delete from bulk_job`;
  expect(await measure('start',()=>start())).toEqual({path:`/admin/attendance/${shiftId}/overtime-windows`,toast:'admin.shiftWindows.started',error:null});
  const jobs=await owner.client<{kind:string;state:string;input:{shiftId:string}}[]>`select kind,state,input from bulk_job`;
  expect(jobs.map(job=>[job.kind,job.state,job.input.shiftId])).toEqual([['shift_ot_window_comparison','queued',shiftId]]);
  expect(await owner.db.$count(schema.shiftOtWindowComparison)).toBe(0);
  const seen=JSON.stringify(await page());
  expect(seen).toContain('admin.shiftWindows.jobQueued');expect(seen).toContain('admin.shiftWindows.blockedRunning');
  expect(seen,'no second start while it waits').not.toContain('admin.shiftWindows.run"');
 },600_000);

 it('shows a report of 250 employees 200 at a time, accepts them in two rounds, and ends every window on one date',async()=>{
  const id=await finishedCheck(DIFFERING,EMPLOYEES);
  await page();
  const seen=JSON.stringify(await measure('page',page));
  expect(seen).toContain('admin.shiftWindows.stateApplies');
  expect(seen).toContain(`admin.shiftWindows.listed{\\"shown\\":200,\\"total\\":${EMPLOYEES}}`);
  expect(seen).toContain(`admin.shiftWindows.blockedDifferences{\\"count\\":${DIFFERING}}`);
  expect(seen,'no end date to choose yet').not.toContain('"name":"retiredFrom"');
  expect(await end(id)).toMatchObject(refused('differences'));

  const listed=async()=>(await shiftWindowRetirementView(session('group'),shiftId))!.check!.report!.rows.filter(row=>row.differs&&row.accepted===null).map(row=>row.employmentId);
  const first=await listed();expect(first).toHaveLength(200);
  const all=(ids:readonly string[]):[string,string][]=>[['comparisonId',id],['reason','Fictional reason'],['allListed','1'],...ids.map((employmentId):[string,string]=>['listedId',employmentId])];
  expect(await measure('accept',()=>act(acceptShiftWindowDifferencesAction,all(first)))).toMatchObject({toast:'admin.shiftWindows.acceptedToast{"count":200}',error:null});
  const rest=await listed();expect(rest).toHaveLength(DIFFERING-200);
  expect(await end(id)).toMatchObject(refused('differences'));
  expect(await act(acceptShiftWindowDifferencesAction,all(rest))).toMatchObject({toast:`admin.shiftWindows.acceptedToast{"count":${DIFFERING-200}}`});
  const open=JSON.stringify(await page());expect(open).toContain('"name":"retiredFrom"');expect(open).not.toContain('admin.shiftWindows.blocked');

  expect(await measure('end',()=>end(id))).toEqual({path:`/admin/attendance/${shiftId}/overtime-windows`,toast:`admin.shiftWindows.endedToast${JSON.stringify({date:formatDmy(day(5))})}`,error:null});
  expect(await dates()).toEqual([day(5),day(5)]);
  const after=JSON.stringify(await page());
  expect(after).toContain('admin.shiftWindows.stateEnds');expect(after).not.toContain('admin.shiftWindows.endTitle');expect(after).not.toContain('admin.shiftWindows.run');
  // Once ended, nothing about it can be done again.
  expect(await start()).toMatchObject(refused('alreadyEnded'));
  expect(await accept(id,first.slice(0,1))).toMatchObject(refused('alreadyEnded'));
  expect(await end(id,day(9))).toMatchObject(refused('alreadyEnded'));
  expect(await dates()).toEqual([day(5),day(5)]);
 },600_000);

 it('refuses forged posts, and everyone else reads the windows without the check',async()=>{
  const id=await finishedCheck(1);
  const posts=[()=>start(),()=>accept(id,fixture.employmentIds.slice(0,1)),()=>end(id)];
  for(const ctx of [session('multi'),session('single'),employee()]){
   state.session=ctx;
   for(const post of posts)expect(await post()).toMatchObject(refused('notAllowed'));
  }
  as('single');
  const seen=JSON.stringify(await page());
  expect(seen).toContain('admin.shiftWindows.readOnly');expect(seen).toContain('Evening');
  for(const hidden of ['admin.shiftWindows.checkTitle','admin.shiftWindows.recorded',fixture.employmentIds[0]])expect(seen).not.toContain(hidden);
  state.session=employee();await expect(page()).rejects.toThrow();
  // Another customer's shift, an unknown one and a made-up id name no windows, and only ever become one path segment.
  as('group');
  for(const target of [foreignShift,randomUUID(),'../../payroll']){
   const answer=await start(target);
   expect(answer).toMatchObject(refused('noWindows'));expect(answer.path.startsWith('/admin/attendance/')).toBe(true);
  }
  expect(await dates(foreignShift)).toEqual([null]);
  expect(await dates()).toEqual([null,null]);
  expect(await owner.db.$count(schema.shiftOtWindowComparisonAcceptance,eq(schema.shiftOtWindowComparisonAcceptance.comparisonId,id))).toBe(0);
  expect(await owner.client`select id from bulk_job`).toHaveLength(0);
 },300_000);

 it('refuses a date that is not in the future, a reason or a choice that does not fit, and a check that no longer matches',async()=>{
  expect(await end(randomUUID()),'no check yet').toMatchObject(refused('notFinished'));
  const old=await finishedCheck(),id=await finishedCheck(1,2),differs=fixture.employmentIds.slice(0,1);
  expect(await end(old),'a newer check has replaced it').toMatchObject(refused('changed'));
  for(const [reason,ids,code] of [['   ',differs,'reason'],['x'.repeat(501),differs,'reason'],['Fictional',[],'choice'],['Fictional',[randomUUID()],'choice'],['Fictional',['nobody'],'choice'],
   ['Fictional',fixture.employmentIds.slice(0,2),'choice']] as const)expect(await accept(id,ids,reason)).toMatchObject(refused(code));
  expect(await accept(id,differs)).toMatchObject({toast:'admin.shiftWindows.acceptedToast{"count":1}'});
  for(const [date,code] of [['','date'],['2027-02-30','date'],[day(0),'pastDate'],[day(-1),'pastDate'],[day(367),'tooFar']] as const)expect(await end(id,date),date).toMatchObject(refused(code));
  // The shift's own hours change, then change back; its name is not a setting the check rests on.
  await updateShift(adminCtx(b),{shiftId,...shiftInput,endTime:'17:30'});
  expect(await end(id)).toMatchObject(refused('changed'));
  expect((await shiftWindowRetirementView(session('group'),shiftId))?.check?.report).toMatchObject({current:false});
  expect(JSON.stringify(await page())).toContain('admin.shiftWindows.blockedStale');
  await updateShift(adminCtx(b),{shiftId,...shiftInput,name:'Fictional renamed shift'});
  expect((await shiftWindowRetirementView(session('group'),shiftId))?.check?.report).toMatchObject({current:true});
  // A payroll month is closed after the check.
  const batch=await closeMonth(b,monthBefore(hrDay.today(),1),[],fixture.operatingCompanyIds[10]);
  expect(await end(id)).toMatchObject(refused('changed'));
  // Taken back with the row guard held off: a closed payroll run cannot be removed.
  await owner.client.begin(async tx=>{await tx`set local session_replication_role=replica`;await tx`delete from payroll_batch where id=${batch}::uuid`;});
  expect(await dates()).toEqual([null,null]);
  expect(await end(id,day(366))).toMatchObject({error:null});
  expect(await dates()).toEqual([day(366),day(366)]);
 },300_000);
});

describe('cd72cebb: the database holds the same rules without the service',()=>{
 const code=(work:Promise<unknown>)=>work.then(()=>'accepted',(error:{cause?:{code?:string}})=>error.cause?.code??String(error));
 const retire=(ctx:SessionContext,date:string)=>withTenant(ctx,tx=>tx.update(schema.shiftOtWindow).set({retiredFrom:date}).where(eq(schema.shiftOtWindow.shiftId,shiftId)));
 it('ends windows only for a group-wide administrator, after a finished check without an open difference, on a future date',async()=>{
  expect(await code(retire(session('group'),day(5))),'no check').toBe('23514');
  const id=await finishedCheck(1);
  expect(await code(retire(session('group'),day(5))),'an open difference').toBe('23514');
  for(const persona of ['multi','single'] as const)expect(await code(retire(session(persona),day(5))),persona).toBe('42501');
  await accept(id,fixture.employmentIds.slice(0,1));
  expect(await code(retire(session('group'),day(0))),'today').toBe('23514');
  expect(await code(withTenant(session('group'),tx=>tx.update(schema.shiftOtWindow).set({retiredFrom:day(5),endTime:'20:00'}).where(eq(schema.shiftOtWindow.shiftId,shiftId)))),'the date and nothing else').toBe('23514');
  expect(await code(retire(session('group'),day(5)))).toBe('accepted');
  // From then on the rows are history: not changed, not undated, not removed, also for the previous release's save.
  expect(await code(retire(session('group'),day(9)))).toBe('23514');
  expect(await code(withTenant(session('group'),tx=>tx.update(schema.shiftOtWindow).set({retiredFrom:null}).where(eq(schema.shiftOtWindow.shiftId,shiftId))))).toBe('23514');
  expect(await code(withTenant(session('group'),tx=>tx.delete(schema.shiftOtWindow).where(eq(schema.shiftOtWindow.shiftId,shiftId))))).toBe('23514');
  expect(await dates()).toEqual([day(5),day(5)]);
  // A shift nobody ever used can still be deleted, and takes its rows with it.
  await deleteShift(adminCtx(b),{shiftId});
  expect(await shiftOtWindowRows(shiftId)).toEqual([]);
 },300_000);

 it('keeps a finished check as it is, readable by the group-wide administrators of the customer only',async()=>{
  const id=await finishedCheck(1,2),[first,second,third]=fixture.employmentIds,group=session('group');
  const line=(employmentId:string)=>({comparisonId:id,employmentId,month:`${monthBefore(hrDay.today(),2)}-01`,tenantId:b.tenantId,recordedMinutes:0,proposedMinutes:0,daysCompared:1,daysDiffering:0,days:[]});
  const acceptance=(employmentId:string,ctx=group)=>withTenant(ctx,tx=>tx.insert(schema.shiftOtWindowComparisonAcceptance).values({comparisonId:id,employmentId,tenantId:b.tenantId,reason:'Fictional',acceptedByUserId:ctx.userId!}));
  expect(await code(withTenant(group,tx=>tx.insert(schema.shiftOtWindowComparisonLine).values(line(third))))).toBe('23514');
  expect(await code(withTenant(group,tx=>tx.update(schema.shiftOtWindowComparisonLine).set({proposedMinutes:60})))).toBe('42501');
  expect(await code(withTenant(group,tx=>tx.delete(schema.shiftOtWindowComparison)))).toBe('42501');
  expect(await code(acceptance(second)),'no difference to accept').toBe('23514');
  expect(await code(acceptance(first,session('multi')))).toBe('42501');
  expect(await code(acceptance(first))).toBe('accepted');
  const read=(ctx:SessionContext)=>withTenant(ctx,async tx=>[(await tx.select({id:schema.shiftOtWindowComparison.id}).from(schema.shiftOtWindowComparison)).length,
   (await tx.select({id:schema.shiftOtWindowComparisonLine.employmentId}).from(schema.shiftOtWindowComparisonLine)).length,(await tx.select({id:schema.shiftOtWindowComparisonAcceptance.employmentId}).from(schema.shiftOtWindowComparisonAcceptance)).length]);
  expect((await read(group)).every(count=>count>0)).toBe(true);
  for(const [label,ctx] of [['multi',session('multi')],['single',session('single')],['employee',employee()],['another customer',adminCtx(other)]] as const)expect(await read(ctx),label).toEqual([0,0,0]);
 },300_000);
});
