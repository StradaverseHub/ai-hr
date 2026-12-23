/** Board cd72cebb, Stage 1 — "Overtime windows of a shift": the page app/admin/attendance/[shiftId]/overtime-windows/page.tsx and
 * its server actions, with the shift page's own save of the windows (ADR 0181 read budgets), on the fictional 71-company group
 * fixture.
 *
 *  - starting the check queues exactly one background job and compares nothing in the request; reading the page, accepting 200
 *    employees, accepting companies, saving the windows and ending them stay within BUDGETS;
 *  - forged posts are refused on the server: an administrator granted every company one by one, a one-company administrator, an
 *    employee, a group-wide administrator without every company's payroll, another customer's shift;
 *  - the windows cannot be ended without a finished check, while anybody's check of the shift runs, with an open difference, with a
 *    company of fewer than three closed months or without a compared day nobody accepted, after a setting or a closed month changed, or on a date that is
 *    not in the future; each refusal changes nothing;
 *  - a check stops counting as running when its job is over or gone, also when no worker was there to say so;
 *  - until they have an end date the windows can be changed, never emptied, and a change makes the check out of date;
 *  - the database says the same without the service, once per statement, keeps finished reports as they are and dated windows as
 *    history.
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
import {acceptShiftWindowCompaniesAction,acceptShiftWindowDifferencesAction,endShiftWindowsAction,saveShiftWindowsAction,startShiftWindowCheckAction} from '../app/admin/attendance/[shiftId]/overtime-windows/actions';
import {requestBulkJobCancel} from '../core/bulk-job';
import {BULK_JOB_HANDLERS} from '../core/bulk-job-handlers';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {createShift,deleteShift,updateShift} from '../core/roster';
import {shiftWindowRetirementView,shiftWindowSettingsTx,startShiftWindowComparison} from '../core/shift-ot-window-retirement';
import type {ActionNavigation} from '../lib/action-navigation';
import {formatDmy} from '../lib/date-display';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';
import {seedShiftOtWindows,shiftOtWindowRows} from './helpers/shift-ot-windows';
import {closeMonth,groupAdmin,monthBefore} from './helpers/shift-window-fixture';
import {explainStatements,observeStatements} from './helpers/statement-observer';

type Key='page'|'start'|'accept'|'acceptCompanies'|'end'|'save';
/** Budgets only go down, except with a reason: after the review of 22 December 2026 the page also reads the companies (+1), a
 * start locks the shift and stores its unfinished report (+2), accepting asks for payroll authority (+1), and ending reads the
 * companies of the report and those with people on the shift now (+2). `save` writes two windows. Each is the number measured on
 * CI (run 51032964608, the SHIFT_WINDOWS_BUDGET lines), with nothing to spare. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 page:{transactions:1,statements:9},
 start:{transactions:1,statements:8},
 accept:{transactions:1,statements:7},
 acceptCompanies:{transactions:1,statements:7},
 end:{transactions:1,statements:14},
 save:{transactions:1,statements:10},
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
const acceptCompanies=(comparisonId:string,companyIds:readonly string[],reason='Fictional reason')=>act(acceptShiftWindowCompaniesAction,[['comparisonId',comparisonId],['reason',reason],...companyIds.map((id):[string,string]=>['companyId',id])]);
const save=(windows:readonly Record<string,unknown>[],on?:string)=>act(saveShiftWindowsAction,[['otWindows',JSON.stringify(windows)]],on);
const end=(comparisonId:string,retiredFrom=day(5))=>act(endShiftWindowsAction,[['comparisonId',comparisonId],['retiredFrom',retiredFrom]]);
const refused=(code:string)=>({toast:null,error:`admin.shiftWindows.refused.${code}`});
const page=()=>serverTreeSnapshot(createElement(ShiftOvertimeWindowsPage,{params:Promise.resolve({shiftId}),searchParams:Promise.resolve({})}));
const dates=async(on=shiftId)=>(await shiftOtWindowRows(on)).map(row=>row.retiredFrom);
type Company={companyId:string;months:number;people:number};
/** A finished check of the shift as the worker leaves it, in which the first `differing` of `employees` employees differ. They are
 * all of one company with three closed months unless `companies` says otherwise. */
async function finishedCheck(differing=0,employees=differing,companies:readonly Company[]=[{companyId:fixture.operatingCompanyIds[0],months:3,people:employees}]){
 const ctx=session('group'),id=randomUUID(),month=`${monthBefore(hrDay.today(),1)}-01`;
 await withTenant(ctx,async tx=>{
  const {digest}=await shiftWindowSettingsTx(tx,ctx,shiftId);
  await tx.insert(schema.shiftOtWindowComparison).values({id,tenantId:b.tenantId,shiftId,bulkJobId:randomUUID(),createdByUserId:ctx.userId!});
  await tx.insert(schema.shiftOtWindowComparisonCompany).values(companies.map(row=>({comparisonId:id,companyId:row.companyId,tenantId:b.tenantId,people:row.people,
   months:[1,2,3].slice(0,row.months).map(back=>monthBefore(hrDay.today(),back))})));
  if(employees)await tx.insert(schema.shiftOtWindowComparisonLine).values(fixture.employmentIds.slice(0,employees).map((employmentId,index)=>({comparisonId:id,employmentId,companyId:companies[0].companyId,month,tenantId:b.tenantId,
   recordedMinutes:60,proposedMinutes:index<differing?120:60,daysCompared:1,daysDiffering:index<differing?1:0,daysNotCompared:0,days:index<differing?[{date:month,recorded:60,without:120}]:[]})));
  await tx.update(schema.shiftOtWindowComparison).set({completedAt:sql`now()`,settingsDigest:digest}).where(eq(schema.shiftOtWindowComparison.id,id));
 });
 return id;
}
/** Runs the real worker until this check's report says how it ended. */
async function finishedOrStopped(jobId:string){
 for(let i=0;i<2_000;i++){
  const [row]=await owner.client<{ended:boolean;stopped:boolean}[]>`select (completed_at is not null or stopped_at is not null) as ended,stopped_at is not null as stopped from shift_ot_window_comparison where bulk_job_id=${jobId}::uuid`;
  if(row.ended)return row.stopped?'stopped':'finished';
  if(!await runBulkJobTick(owner.client,{handlers:BULK_JOB_HANDLERS}))await new Promise(resolve=>setTimeout(resolve,20));
 }
 throw new Error('The check did not end');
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
  await start();await owner.client`delete from bulk_job`;await owner.client`delete from shift_ot_window_comparison`;
  expect(await measure('start',()=>start())).toEqual({path:`/admin/attendance/${shiftId}/overtime-windows`,toast:'admin.shiftWindows.started',error:null});
  const jobs=await owner.client<{kind:string;state:string;input:{shiftId:string}}[]>`select kind,state,input from bulk_job`;
  expect(jobs.map(job=>[job.kind,job.state,job.input.shiftId])).toEqual([['shift_ot_window_comparison','queued',shiftId]]);
  expect(await owner.db.select().from(schema.shiftOtWindowComparison),'one unfinished report for the others to see').toMatchObject([{shiftId,settingsDigest:null,completedAt:null,stoppedAt:null}]);
  expect(await owner.db.$count(schema.shiftOtWindowComparisonLine)).toBe(0);
  const seen=JSON.stringify(await page());
  expect(seen).toContain('admin.shiftWindows.jobQueued');expect(seen).toContain('admin.shiftWindows.blockedRunning');expect(seen,'their own check').not.toContain('admin.shiftWindows.runningElsewhere');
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
  const posts=[()=>start(),()=>accept(id,fixture.employmentIds.slice(0,1)),()=>acceptCompanies(id,fixture.operatingCompanyIds.slice(0,1)),()=>end(id)];
  for(const ctx of [session('multi'),session('single')]){
   state.session=ctx;
   for(const post of posts)expect(await post()).toMatchObject(refused('notAllowed'));
  }
  // Somebody who is no administrator goes home before the form is read (requireAdmin); the services refuse them too
  // (test/tier-a-delete-admin-checks.test.ts).
  state.session=employee();
  for(const post of [...posts,()=>save([{startTime:'18:00',endTime:'20:00'}])])await expect(post()).rejects.toMatchObject({digest:expect.stringMatching(/^NEXT_REDIRECT;(?:push|replace);\/;/)});
  // Changing the windows is every administrator's, as any other shift save, and nobody else's.
  const before=await shiftOtWindowRows(shiftId);
  as('group');
  const foreign=await save([{startTime:'18:00',endTime:'20:00'}],foreignShift);expect(foreign.toast).toBeNull();expect(foreign.error).toBeTruthy();
  expect(await shiftOtWindowRows(shiftId)).toEqual(before);expect(await shiftOtWindowRows(foreignShift)).toMatchObject([{endTime:'19:00:00'}]);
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

 it('shows each company\'s closed months and people, and waits for a reason where people are on the shift with fewer than three, or without a compared day',async()=>{
  const [full,one,none,empty,idle]=fixture.operatingCompanyIds;
  const id=await finishedCheck(0,3,[{companyId:full,months:3,people:3},{companyId:one,months:1,people:2},{companyId:none,months:0,people:4},{companyId:empty,months:2,people:0},{companyId:idle,months:3,people:6}]);
  const {companies,openCompanies}=(await shiftWindowRetirementView(session('group'),shiftId))!.check!.report!,months=(count:number)=>[3,2,1].slice(3-count).map(back=>monthBefore(hrDay.today(),back));
  expect(openCompanies).toBe(3);
  expect(companies.slice(0,3).every(row=>row.asks!==null&&row.accepted===null),'the open ones first').toBe(true);
  expect(new Map(companies.map(row=>[row.companyId,[row.people,row.compared,row.months,row.asks]]))).toEqual(new Map([[full,[3,3,months(3),null]],[one,[2,0,months(1),'fewMonths']],[none,[4,0,[],'fewMonths']],[idle,[6,0,months(3),'nothingCompared']]]));
  const seen=JSON.stringify(await page());
  expect(seen).toContain('admin.shiftWindows.blockedCompanies{\\"count\\":3}');expect(seen).toContain('admin.shiftWindows.noClosedMonths');
  expect(seen).toContain('admin.shiftWindows.reasonFewMonths{\\"months\\":3}');expect(seen).toContain('admin.shiftWindows.reasonNoDay');expect(seen).toContain('admin.shiftWindows.enoughMonths');expect(seen).toContain('admin.shiftWindows.people');
  expect(seen,'no end date to choose yet').not.toContain('"name":"retiredFrom"');
  expect(await end(id)).toMatchObject(refused('companies'));
  for(const [reason,ids,code] of [[' ',[one],'reason'],['x'.repeat(501),[one],'reason'],['Fictional',[],'companyChoice'],['Fictional',['nobody'],'companyChoice'],['Fictional',[randomUUID()],'companyChoice'],
   ['Fictional',[one,full],'companyChoice'],['Fictional',[empty],'companyChoice']] as const)expect(await acceptCompanies(id,ids,reason)).toMatchObject(refused(code));
  expect(await measure('acceptCompanies',()=>acceptCompanies(id,[one],' New team, first month '))).toMatchObject({toast:'admin.shiftWindows.companiesAcceptedToast{"count":1}',error:null});
  expect(await end(id),'two companies are still open').toMatchObject(refused('companies'));
  expect(await acceptCompanies(id,[one,none])).toMatchObject({toast:'admin.shiftWindows.companiesAcceptedToast{"count":1}'});
  expect(await end(id),'three closed months, and no day compared').toMatchObject(refused('companies'));
  expect(await acceptCompanies(id,[idle],'Nobody worked on it yet')).toMatchObject({toast:'admin.shiftWindows.companiesAcceptedToast{"count":1}'});
  expect(JSON.stringify(await page())).toContain('New team, first month');
  const events=await owner.db.select({payload:schema.domainEvent.payload}).from(schema.domainEvent).where(sql`${schema.domainEvent.aggregateId}=${shiftId} and ${schema.domainEvent.eventType}='shift.ot-windows.companies-accepted'`).orderBy(schema.domainEvent.occurredAt);
  expect(events.map(event=>event.payload)).toEqual([{comparisonId:id,companies:[{companyId:one,months:[monthBefore(hrDay.today(),1)],people:2,asks:'fewMonths'}],reason:'New team, first month'},{comparisonId:id,companies:[{companyId:none,months:[],people:4,asks:'fewMonths'}],reason:'Fictional reason'},
   {comparisonId:id,companies:[{companyId:idle,months:[1,2,3].map(back=>monthBefore(hrDay.today(),back)),people:6,asks:'nothingCompared'}],reason:'Nobody worked on it yet'}]);
  expect(await end(id)).toMatchObject({error:null});
  expect(await dates()).toEqual([day(5),day(5)]);
 },300_000);

 it('asks payroll authority over every company to accept, as to check and to end',async()=>{
  const [first,short]=fixture.operatingCompanyIds,id=await finishedCheck(1,1,[{companyId:first,months:3,people:1},{companyId:short,months:1,people:1}]);
  // Group-wide for HR, with one company's payroll.
  state.session={...session('group'),roles:['super_admin'],grants:[{role:'super_admin',companyId:first}]} satisfies SessionContext;
  for(const post of [()=>start(),()=>accept(id,fixture.employmentIds.slice(0,1)),()=>acceptCompanies(id,[short]),()=>end(id)])expect(await post()).toMatchObject(refused('payroll'));
  expect(await owner.db.$count(schema.shiftOtWindowComparisonAcceptance,eq(schema.shiftOtWindowComparisonAcceptance.comparisonId,id))).toBe(0);
  expect(await owner.db.$count(schema.shiftOtWindowComparisonCompanyAcceptance,eq(schema.shiftOtWindowComparisonCompanyAcceptance.comparisonId,id))).toBe(0);
  as('group');
  expect(await accept(id,fixture.employmentIds.slice(0,1))).toMatchObject({error:null});expect(await acceptCompanies(id,[short])).toMatchObject({error:null});
 },300_000);

 it('waits for another administrator\'s check of the shift, and not for one that stopped or for another shift\'s',async()=>{
  const id=await finishedCheck(),colleague=groupAdmin(b),elsewhere=(await createShift(adminCtx(b),{...shiftInput,code:'OWX_'+randomUUID().slice(0,6),name:`Fictional ${randomUUID()}`})).id;
  await seedShiftOtWindows(b.tenantId,elsewhere,[{startTime:'18:00',endTime:'19:00'}]);
  expect(colleague.userId).not.toBe(session('group').userId);
  const {jobId}=await startShiftWindowComparison(colleague,{shiftId});
  expect(await end(id)).toMatchObject(refused('running'));
  const seen=JSON.stringify(await page());
  expect(seen).toContain('admin.shiftWindows.runningElsewhere');expect(seen,'no end date to choose').not.toContain('"name":"retiredFrom"');
  await requestBulkJobCancel(colleague,jobId);
  expect(await finishedOrStopped(jobId)).toBe('stopped');
  expect(JSON.stringify(await page())).not.toContain('admin.shiftWindows.runningElsewhere');
  // One whose administrator has lost the role meanwhile ends too, although nobody can act for them any more.
  const roles=await owner.db.select().from(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId,b.adminUserId));expect(roles.length).toBeGreaterThan(0);
  const lost=await startShiftWindowComparison(colleague,{shiftId});
  await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId,b.adminUserId));
  try{
   expect(await end(id)).toMatchObject(refused('running'));
   expect(await finishedOrStopped(lost.jobId)).toBe('stopped');
  }finally{await owner.db.insert(schema.roleAssignment).values(roles);}
  await startShiftWindowComparison(colleague,{shiftId:elsewhere});
  expect(await end(id)).toMatchObject({error:null});
  expect(await dates()).toEqual([day(5),day(5)]);
 },600_000);

 it('does not wait for a check whose job is over or gone, although no worker was there to write it',async()=>{
  const id=await finishedCheck(),colleague=groupAdmin(b),waits=async()=>JSON.stringify(await page()).includes('admin.shiftWindows.runningElsewhere');
  const report=async(jobId:string)=>(await owner.db.select({completed:schema.shiftOtWindowComparison.completedAt,stopped:schema.shiftOtWindowComparison.stoppedAt}).from(schema.shiftOtWindowComparison).where(eq(schema.shiftOtWindowComparison.bulkJobId,jobId)))[0];
  // The kernel gives up on a job's own follow-up after a day; a job row can also be removed with its history.
  const ways={
   failed:(jobId:string)=>owner.client`update bulk_job set state='failed',error='Fictional outage',finished_at=now()-interval '2 days',settled_at=now(),notified_at=now() where id=${jobId}::uuid`,
   cancelled:(jobId:string)=>owner.client`update bulk_job set state='cancelled',finished_at=now(),notified_at=now() where id=${jobId}::uuid`,
   'completed without a report':(jobId:string)=>owner.client`update bulk_job set state='completed',finished_at=now(),notified_at=now() where id=${jobId}::uuid`,
   removed:(jobId:string)=>owner.client`delete from bulk_job where id=${jobId}::uuid`,
  };
  for(const [way,finish] of Object.entries(ways)){
   const {jobId}=await startShiftWindowComparison(colleague,{shiftId});
   expect(await waits(),way).toBe(true);expect(await end(id),way).toMatchObject(refused('running'));
   // Any other change of the job leaves it running.
   await owner.client`update bulk_job set state='preparing',updated_at=now() where id=${jobId}::uuid`;
   expect(await report(jobId),way).toEqual({completed:null,stopped:null});expect(await end(id),way).toMatchObject(refused('running'));
   await finish(jobId);
   expect(await report(jobId),way).toEqual({completed:null,stopped:expect.any(Date)});expect(await waits(),way).toBe(false);
  }
  expect(await end(id)).toMatchObject({error:null});
  expect(await dates()).toEqual([day(5),day(5)]);
 },300_000);

 it('keeps a finished report when its job is removed later',async()=>{
  const {jobId}=await startShiftWindowComparison(session('group'),{shiftId});
  expect(await finishedOrStopped(jobId)).toBe('finished');
  for(let i=0;i<200;i++){const [job]=await owner.client<{state:string}[]>`select state from bulk_job where id=${jobId}::uuid`;if(job.state==='completed')break;await runBulkJobTick(owner.client,{handlers:BULK_JOB_HANDLERS});}
  const read=()=>owner.db.select().from(schema.shiftOtWindowComparison).where(eq(schema.shiftOtWindowComparison.bulkJobId,jobId)),before=await read();
  expect(before).toMatchObject([{completedAt:expect.any(Date),stoppedAt:null}]);
  await owner.client`delete from bulk_job where id=${jobId}::uuid`;
  expect(await read()).toEqual(before);
 },300_000);

 it('lets the windows be changed until they have an end date, never emptied, and a change makes the check out of date',async()=>{
  const id=await finishedCheck(),[before,evening]=await shiftOtWindowRows(shiftId);
  const grid=(endTime:string)=>[{id:before.id,label:'Before',startTime:'07:00',endTime:'09:00',endNextDay:false},{id:evening.id,label:'Evening',startTime:'18:00',endTime,endNextDay:false}];
  // Any administrator may, and nothing changed: the check still stands.
  as('single');
  expect(await save(grid('19:00'))).toEqual({path:`/admin/attendance/${shiftId}`,toast:'admin.shiftWindows.windowsSaved',error:null});
  as('group');
  expect((await shiftWindowRetirementView(session('group'),shiftId))?.check?.report).toMatchObject({current:true});
  expect(await measure('save',()=>save(grid('20:00')))).toMatchObject({toast:'admin.shiftWindows.windowsSaved'});
  expect((await shiftOtWindowRows(shiftId)).map(row=>[row.id,row.endTime])).toEqual([[before.id,'09:00:00'],[evening.id,'20:00:00']]);
  expect((await shiftWindowRetirementView(session('group'),shiftId))?.check?.report).toMatchObject({current:false});
  expect(await end(id)).toMatchObject(refused('changed'));
  expect(await save([])).toMatchObject(refused('lastWindow'));
  const plain=(await createShift(adminCtx(b),{...shiftInput,code:'OWP_'+randomUUID().slice(0,6),name:`Fictional ${randomUUID()}`})).id;
  expect(await save([{startTime:'18:00',endTime:'19:00'}],plain),'a shift without windows gets none').toMatchObject(refused('noWindows'));
  expect(await shiftOtWindowRows(plain)).toEqual([]);
  expect(await end(await finishedCheck())).toMatchObject({error:null});
  expect(await save(grid('21:00'))).toMatchObject(refused('alreadyEnded'));
  expect((await shiftOtWindowRows(shiftId)).map(row=>[row.endTime,row.retiredFrom])).toEqual([['09:00:00',day(5)],['20:00:00',day(5)]]);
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
  const short=fixture.operatingCompanyIds[1],second=await finishedCheck(0,0,[{companyId:short,months:2,people:1}]);
  expect(await code(retire(session('group'),day(5))),'a company with two closed months').toBe('23514');
  await acceptCompanies(second,[short]);
  // Three closed months, and not one of the company's days in the check: the same reason is asked for, and can be given.
  const idle=fixture.operatingCompanyIds[2],third=await finishedCheck(0,1,[{companyId:fixture.operatingCompanyIds[0],months:3,people:1},{companyId:idle,months:3,people:1}]),group=session('group');
  const companyAcceptance=(companyId:string)=>withTenant(group,tx=>tx.insert(schema.shiftOtWindowComparisonCompanyAcceptance).values({comparisonId:third,companyId,tenantId:b.tenantId,reason:'Fictional',acceptedByUserId:group.userId!}));
  expect(await code(retire(group,day(5))),'a company without a compared day').toBe('23514');
  expect(await code(companyAcceptance(fixture.operatingCompanyIds[0])),'three months and a compared day').toBe('23514');
  expect(await code(retire(group,day(5)))).toBe('23514');
  expect(await code(companyAcceptance(idle))).toBe('accepted');
  await startShiftWindowComparison(groupAdmin(b),{shiftId});
  expect(await code(retire(session('group'),day(5))),'another administrator\'s check is running').toBe('23514');
  await owner.client`update shift_ot_window_comparison set stopped_at=now() where shift_id=${shiftId}::uuid and completed_at is null`;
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
  const line=(employmentId:string)=>({comparisonId:id,employmentId,companyId:fixture.operatingCompanyIds[0],month:`${monthBefore(hrDay.today(),2)}-01`,tenantId:b.tenantId,recordedMinutes:0,proposedMinutes:0,daysCompared:1,daysDiffering:0,daysNotCompared:0,days:[]});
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

 it('checks the rows a statement adds once, and one wrong row refuses them all',async()=>{
  const group=session('group'),month=`${monthBefore(hrDay.today(),2)}-01`,[one,two,three]=fixture.employmentIds,[first,short,third]=fixture.operatingCompanyIds;
  const triggers=await owner.client<{name:string;per_row:boolean}[]>`select t.tgname as name,(t.tgtype&1)=1 as per_row from pg_trigger t join pg_class c on c.oid=t.tgrelid
   where c.relname like 'shift_ot_window_comparison%' and not t.tgisinternal order by 1`;
  expect(triggers.map(row=>row.name)).toEqual(['shift_ot_window_comparison_acceptance_guard','shift_ot_window_comparison_company_acceptance_guard','shift_ot_window_comparison_company_guard','shift_ot_window_comparison_line_guard']);
  expect(triggers.filter(row=>row.per_row),'none asks the protected tables per row').toEqual([]);

  const finished=await finishedCheck(1,2,[{companyId:first,months:3,people:2},{companyId:short,months:1,people:1}]);
  const [open,foreign]=[randomUUID(),randomUUID()],header=(id:string,createdByUserId:string)=>({id,tenantId:b.tenantId,shiftId,bulkJobId:randomUUID(),createdByUserId});
  await withTenant(group,tx=>tx.insert(schema.shiftOtWindowComparison).values(header(open,group.userId!)));
  await owner.db.insert(schema.shiftOtWindowComparison).values(header(foreign,b.adminUserId));
  const company=(comparisonId:string,companyId:string)=>({comparisonId,companyId,tenantId:b.tenantId,months:[],people:1});
  const line=(comparisonId:string,employmentId:string)=>({comparisonId,employmentId,companyId:first,month,tenantId:b.tenantId,recordedMinutes:60,proposedMinutes:60,daysCompared:1,daysDiffering:0,daysNotCompared:0,days:[]});
  const put=(rows:ReturnType<typeof company>[])=>withTenant(group,tx=>tx.insert(schema.shiftOtWindowComparisonCompany).values(rows)),putLines=(rows:ReturnType<typeof line>[])=>withTenant(group,tx=>tx.insert(schema.shiftOtWindowComparisonLine).values(rows));
  expect(await code(put([company(open,first),company(finished,third)])),'one company of a finished check').toBe('23514');
  expect(await code(put([company(open,first),company(foreign,first)])),'one of another administrator\'s check').toBe('23514');
  expect(await code(put([company(open,first),company(randomUUID(),first)])),'one of no check at all').toBe('23503');
  expect(await owner.db.$count(schema.shiftOtWindowComparisonCompany,eq(schema.shiftOtWindowComparisonCompany.comparisonId,open)),'none was kept').toBe(0);
  expect(await code(put([company(open,first),company(open,short)]))).toBe('accepted');
  expect(await code(putLines([line(open,one),line(open,two),line(finished,three)])),'one line of a finished check').toBe('23514');
  expect(await owner.db.$count(schema.shiftOtWindowComparisonLine,eq(schema.shiftOtWindowComparisonLine.comparisonId,open)),'none was kept').toBe(0);
  expect(await code(putLines([line(open,one),line(open,two)]))).toBe('accepted');

  const by={tenantId:b.tenantId,reason:'Fictional',acceptedByUserId:group.userId!};
  const people=(rows:{comparisonId:string;employmentId:string}[])=>withTenant(group,tx=>tx.insert(schema.shiftOtWindowComparisonAcceptance).values(rows.map(row=>({...row,...by}))));
  const companies=(rows:{comparisonId:string;companyId:string}[])=>withTenant(group,tx=>tx.insert(schema.shiftOtWindowComparisonCompanyAcceptance).values(rows.map(row=>({...row,...by}))));
  expect(await code(people([{comparisonId:finished,employmentId:one},{comparisonId:finished,employmentId:two}])),'the second has no difference').toBe('23514');
  expect(await code(people([{comparisonId:finished,employmentId:one},{comparisonId:open,employmentId:one}])),'the second check is not finished').toBe('23514');
  expect(await code(companies([{comparisonId:finished,companyId:short},{comparisonId:finished,companyId:first}])),'the second has three closed months').toBe('23514');
  expect(await owner.db.$count(schema.shiftOtWindowComparisonAcceptance,eq(schema.shiftOtWindowComparisonAcceptance.comparisonId,finished)),'none was kept').toBe(0);
  expect(await owner.db.$count(schema.shiftOtWindowComparisonCompanyAcceptance,eq(schema.shiftOtWindowComparisonCompanyAcceptance.comparisonId,finished)),'none was kept').toBe(0);
  expect(await code(people([{comparisonId:finished,employmentId:one}]))).toBe('accepted');
  expect(await code(companies([{comparisonId:finished,companyId:short}]))).toBe('accepted');
 },300_000);
});
