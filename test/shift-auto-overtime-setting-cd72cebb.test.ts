/** Board cd72cebb Stage 2 — the "Auto Pre-Planned Overtime" section of the shift page: its save action
 * (app/admin/attendance/auto-overtime-actions.ts saveShiftAutoOvertimeAction, ADR 0181 read budget) and its reader
 * (core/attendance-auto-overtime.ts shiftAutoOvertimeView) on the fictional 71-company, 3,000-employment group fixture.
 *
 *  - the save stays within BUDGETS whatever the size of the customer, queues exactly one background job and files no plan in
 *    the request; switching off queues nothing;
 *  - forged posts are refused on the server: a company-scoped administrator, an administrator granted every company one by one,
 *    an employee, another customer's shift, equal or missing times, a past date, a date too far ahead, a made-up date;
 *  - revisions are append-only, and the application role can neither change nor delete one;
 *  - the reader shows the saved setting, what is in force until a later start, the Approved Overtime warning and who may save.
 * The calendar is pinned to Monday 01-Feb-2027. All names are invented. */
import {randomUUID} from 'node:crypto';
import {asc,eq,sql} from 'drizzle-orm';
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
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {saveShiftAutoOvertimeAction} from '../app/admin/attendance/auto-overtime-actions';
import {shiftAutoOvertimeView} from '../core/attendance-auto-overtime';
import {createShift} from '../core/roster';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {clockAt,MONDAY} from './helpers/auto-preplanned-fixture';
import {explainStatements,observeStatements} from './helpers/statement-observer';

/** Set for the first CI measurement, to be lowered to the measured values. Budgets only go down. */
const BUDGET={transactions:1,statements:14};
let b:Base,fixture:ScaleFixture,shiftId:string,foreignShift:string;
beforeAll(async()=>{
 await migrateTestDb();await resetDb();clockAt(MONDAY);b=await seedBase();await setModule(b.tenantId,'attendance','active');
 fixture=await buildScaleFixture(b,{employments:3000,events:200});
 const other=await seedBase();
 foreignShift=(await createShift(adminCtx(other),{code:'THEIRS',name:'Fictional other customer',startTime:'08:00',endTime:'16:00',weeklyPattern:[1,2,3,4,5]})).id;
},600_000);
afterAll(async()=>{vi.useRealTimers();await closeAll();});
beforeEach(async()=>{shiftId=(await createShift(adminCtx(b),{code:'AP_'+randomUUID().slice(0,6),name:'Fictional day shift',startTime:'08:00',endTime:'16:00',weeklyPattern:[1,2,3,4,5]})).id;});

const post=(over:Record<string,string>={})=>{
 const form=new FormData();
 for(const [key,value] of Object.entries({shiftId,enabled:'1',startTime:'16:00',endTime:'19:00',effectiveFrom:MONDAY,...over}))form.set(key,value);
 return form;
};
const as=(persona:'group'|'multi'|'single')=>{state.session={...fixture.personas[persona]} as SessionContext;};
const act=async(form:FormData)=>{
 const {navigate}=await saveShiftAutoOvertimeAction(form),url=new URL(navigate,'https://fixture.invalid');
 return {path:url.pathname+url.hash,toast:url.searchParams.get('toast'),error:url.searchParams.get('error')};
};
const revisions=()=>owner.db.select().from(schema.shiftAutoOvertime).where(eq(schema.shiftAutoOvertime.shiftId,shiftId)).orderBy(asc(schema.shiftAutoOvertime.revision));
const jobs=async()=>Array.from(await owner.client<{state:string;input:unknown}[]>`select state,input from bulk_job where tenant_id=${b.tenantId}::uuid and kind='auto_preplanned_overtime' and input->>'shiftId'=${shiftId}`);

describe('cd72cebb: saving Auto Pre-Planned Overtime',()=>{
 it('saves within budget at group scale, queues one background job, and files no plan in the request',async()=>{
  as('group');
  // Warm the connection first: the driver's one-time type lookup must not be counted.
  await act(post({enabled:'',effectiveFrom:MONDAY}));
  const run=await observeStatements(()=>act(post()));
  let dbMs=0;
  for(const row of await explainStatements(run.statements))if(row.executionMs!==null)dbMs+=row.executionMs+(row.planningMs??0);
  console.log('AUTO_OVERTIME_BUDGET '+JSON.stringify({transactions:run.transactions,statements:run.statements.length,dbMs:Math.round(dbMs*100)/100}));
  expect(run.result).toEqual({path:`/admin/attendance/${shiftId}#auto-overtime`,toast:'admin.autoOvertime.savedQueued',error:null});
  expect(run.transactions).toBeGreaterThan(0);
  expect(run.transactions).toBeLessThanOrEqual(BUDGET.transactions);
  expect(run.statements.length).toBeLessThanOrEqual(BUDGET.statements);
  expect(await jobs()).toEqual([{state:'queued',input:{trigger:'setting',shiftId}}]);
  expect(await owner.db.select({id:schema.attendanceCorrection.id}).from(schema.attendanceCorrection).where(eq(schema.attendanceCorrection.tenantId,b.tenantId))).toEqual([]);
  const saved=await revisions();
  expect(saved.map(row=>[row.revision,row.enabled,row.startTime,row.endTime,row.effectiveFrom,row.savedByUserId])).toEqual([
   [1,false,null,null,MONDAY,fixture.personas.group.userId],[2,true,'16:00:00','19:00:00',MONDAY,fixture.personas.group.userId]]);
  const events=await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId,shiftId));
  expect(events.filter(event=>event.eventType==='shift.auto-overtime.saved')).toHaveLength(2);
 },600_000);

 it('switching off adds a revision and queues nothing',async()=>{
  as('group');
  await act(post());
  const queued=(await jobs()).length;
  expect(await act(post({enabled:'0',startTime:'16:00',endTime:'19:00',effectiveFrom:'2027-02-10'}))).toMatchObject({toast:'admin.autoOvertime.savedOff',error:null});
  expect((await revisions()).map(row=>[row.enabled,row.startTime,row.endTime,row.effectiveFrom])).toEqual([[true,'16:00:00','19:00:00',MONDAY],[false,null,null,'2027-02-10']]);
  expect(await jobs()).toHaveLength(queued);
 });

 it.each([
  ['equal times',{endTime:'16:00'},'equalTimes'],
  ['a missing time',{startTime:''},'times'],
  ['an impossible time',{startTime:'25:00'},'times'],
  ['a past date',{effectiveFrom:'2027-01-31'},'pastDate'],
  ['more than a year ahead',{effectiveFrom:'2028-02-03'},'tooFar'],
  ['a date that does not exist',{effectiveFrom:'2027-02-30'},'date'],
  ['no date',{effectiveFrom:''},'date'],
  ['an unknown shift',{shiftId:'00000000-0000-4000-8000-000000000000'},'shiftNotFound'],
  ['a made-up shift id',{shiftId:'../../payroll'},'shiftNotFound'],
 ])('refuses %s and saves nothing',async(_,over,code)=>{
  as('group');
  const answer=await act(post(over));
  expect(answer).toMatchObject({toast:null,error:`admin.autoOvertime.refused.${code}`});
  expect(answer.path.startsWith('/admin/attendance/')).toBe(true);
  expect(await revisions()).toEqual([]);
  expect(await jobs()).toEqual([]);
 });

 it('refuses a forged post by anyone who is not a group-wide HR administrator, and another customer\'s shift',async()=>{
  for(const persona of ['multi','single'] as const){
   as(persona);
   expect(await act(post()),persona).toMatchObject({toast:null,error:'admin.autoOvertime.refused.notAllowed'});
  }
  state.session={...fixture.personas.single,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
  expect(await act(post())).toMatchObject({error:'admin.autoOvertime.refused.notAllowed'});
  as('group');
  expect(await act(post({shiftId:foreignShift}))).toMatchObject({error:'admin.autoOvertime.refused.shiftNotFound'});
  expect(await owner.db.select().from(schema.shiftAutoOvertime).where(eq(schema.shiftAutoOvertime.shiftId,foreignShift))).toEqual([]);
  expect(await revisions()).toEqual([]);
  // Row security says the same without the service: only a group-wide administrator inserts, and nobody updates or deletes.
  const insert=(ctx:SessionContext)=>withTenant(ctx,tx=>tx.insert(schema.shiftAutoOvertime).values({tenantId:b.tenantId,shiftId,revision:1,effectiveFrom:MONDAY,enabled:false,savedByUserId:ctx.userId!}));
  for(const persona of ['multi','single'] as const)await expect(insert(fixture.personas[persona]),persona).rejects.toMatchObject({cause:{code:'42501'}});
  await insert(fixture.personas.group);
  await expect(withTenant(fixture.personas.group,tx=>tx.update(schema.shiftAutoOvertime).set({enabled:false}))).rejects.toMatchObject({cause:{code:'42501'}});
  await expect(withTenant(fixture.personas.group,tx=>tx.delete(schema.shiftAutoOvertime))).rejects.toMatchObject({cause:{code:'42501'}});
 });
});

describe('cd72cebb: what the section shows',()=>{
 it('shows an empty setting, the last saved one with what is in force until it starts, and who may save',async()=>{
  const group=fixture.personas.group,single=fixture.personas.single;
  expect(await shiftAutoOvertimeView(group,shiftId)).toEqual({latest:null,inForce:null,maySave:true,approvedOvertimeGroups:[],stopped:false,lastRun:null});
  as('group');await act(post());await act(post({startTime:'17:00',endTime:'20:00',effectiveFrom:'2027-02-10'}));
  const view=await shiftAutoOvertimeView(group,shiftId);
  expect(view).toMatchObject({latest:{enabled:true,startTime:'17:00',endTime:'20:00',effectiveFrom:'2027-02-10'},inForce:{startTime:'16:00',effectiveFrom:MONDAY},maySave:true,stopped:false});
  expect(await shiftAutoOvertimeView(single,shiftId)).toMatchObject({latest:{startTime:'17:00'},maySave:false,lastRun:null});
  expect(await shiftAutoOvertimeView({...single,roles:['employee'],grants:[{role:'employee',companyId:null}]},shiftId)).toBeNull();
 });

 it('names the Schedule Groups that pay the full approved plan, by the revision in force or still to come',async()=>{
  const group=fixture.personas.group,companyId=fixture.singleCompanyId;
  const rule=async(name:string,methods:[string,string][])=>{
   const [row]=await owner.db.insert(schema.attendanceRule).values({tenantId:b.tenantId,name}).returning();
   await owner.db.execute(sql`insert into attendance_rule_shift(tenant_id,rule_id,shift_id) values (${b.tenantId}::uuid,${row.id}::uuid,${shiftId}::uuid)`);
   let ordinal=0;
   // History as it stands after its dates have passed: the table's own guard only accepts a future start, so it is set aside here.
   await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role='replica'`);
    for(const [effectiveFrom,autoMethod] of methods)await tx.execute(sql`insert into attendance_group_policy_revision(tenant_id,company_id,rule_id,ordinal,effective_from,policy,reason,created_by_user_id)
    values (${b.tenantId}::uuid,${companyId}::uuid,${row.id}::uuid,${++ordinal},${effectiveFrom}::date,${JSON.stringify({version:1,clock:{},overtime:{enabled:true,approval:'auto',autoMethod}})}::jsonb,'fixture',${group.userId}::uuid)`);
   });
  };
  await rule('Approved now',[['2027-01-01','preApproved']]);
  await rule('Approved later',[['2027-01-01','intersect'],['2027-03-01','preApproved']]);
  await rule('Approved before',[['2027-01-01','preApproved'],['2027-01-15','actual']]);
  await rule('Actual hours',[['2027-01-01','actual']]);
  expect((await shiftAutoOvertimeView(group,shiftId))?.approvedOvertimeGroups).toEqual(['Approved later','Approved now']);
 });
});
