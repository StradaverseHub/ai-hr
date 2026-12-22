/**
 * Board cd72cebb Stage 2 — an auto plan is an ordinary Self Overtime application: the same approval route as a plan the employee
 * files, the same notices, the same visibility. The approver always wins a race with a run, and nothing approved is withdrawn.
 * Real PostgreSQL, row security, workflows and worker ticks; the calendar is pinned to Monday 01-Feb-2027. All names are invented.
 */
import {and,asc,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import * as schema from '../db/schema';
import {cancelPlannedOvertime,decideAttendanceCorrection,fileAutoPreplannedOvertimeTx,myOvertimePlans,requestAttendanceCorrection,withdrawUntouchedAutoPreplannedTx} from '../core/attendance';
import {autoPreplannedSponsorTx,saveShiftAutoOvertime,startNightlyAutoPreplannedOvertime} from '../core/attendance-auto-overtime';
import {ownAttendanceApplicationsPage} from '../core/mobile-attendance';
import {dispatchNotifications} from '../core/notifications';
import {AttendanceApplicationSummaryV2} from '../lib/mobile-api/v2/attendance';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {MONDAY,WORKING_DAYS,applicationsOf,autoPlansOf,clockAt,datesOf,drain,employeeCtx,groupAdmin,hhmm,hireOn,planOn,reportsTo,seedAutoPreplannedBase,shiftOf,switchOff,switchOn} from './helpers/auto-preplanned-fixture';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{await resetDb();clockAt(MONDAY);b=await seedAutoPreplannedBase();ctx=groupAdmin(b);});
afterEach(()=>{vi.useRealTimers();});

const approve=(as:SessionContext,correctionId:string,expectedStageIndex=0)=>decideAttendanceCorrection(as,{correctionId,decision:'approved',expectedStageIndex});
const routeOf=async(correctionId:string)=>{
 const [row]=await owner.db.select().from(schema.attendanceWorkflowRequest).where(eq(schema.attendanceWorkflowRequest.correctionId,correctionId));
 const {id:_id,correctionId:_correction,createdAt:_created,stageReachedAt:_reached,...route}=row;
 return route;
};
const eventsOf=(correctionId:string)=>owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.tenantId,b.tenantId),
 eq(schema.domainEvent.aggregateId,correctionId))).orderBy(asc(schema.domainEvent.sequence));
const waiters=async()=>Number((await owner.client<{n:string}[]>`select count(*) as n from pg_locks l join pg_stat_activity a on a.pid=l.pid
 where l.locktype='advisory' and not l.granted and a.datname=current_database()`)[0].n);
const untilWaiting=async()=>{for(let i=0;i<500;i++){if(await waiters())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('nobody ever waited');};
/** Runs `act` in a transaction that has done its work and is not committed yet, until `commit` is called. */
async function uncommitted<T>(act:(tx:Tx)=>Promise<T>){
 let release!:()=>void;const released=new Promise<void>(resolve=>{release=resolve;});
 let reached!:(value:T)=>void,failed!:(error:unknown)=>void;const acted=new Promise<T>((resolve,reject)=>{reached=resolve;failed=reject;});
 const done=withTenant(ctx,async tx=>{reached(await act(tx));await released;});
 done.catch(failed);
 return {value:await acted,commit:async()=>{release();await done;}};
}

describe('routing, visibility and notices are those of a plan the employee files',()=>{
 it('freezes the same workflow, levels and approvers as the employee\'s own plan',async()=>{
  const shiftId=await shiftOf(b),manager=await hireOn(b,null,{name:'Fictional Manager'}),worker=await hireOn(b,shiftId),me=await employeeCtx(b,worker.personId);
  await reportsTo(b,worker.employmentId,manager.employmentId);await employeeCtx(b,manager.personId,'manager');
  const own=await requestAttendanceCorrection(me,{employmentId:worker.employmentId,date:'2027-02-02',requestedOtMinutes:180,plannedStartTime:'16:00',plannedEndTime:'19:00',reason:'My own plan'});
  await switchOn(ctx,shiftId);await drain(b);
  const auto=planOn(await autoPlansOf(worker.employmentId),'2027-02-03');
  const mine=await routeOf(own.correctionId),theirs=await routeOf(auto.id);
  expect(theirs).toEqual(mine);
  expect(theirs.stages.length).toBeGreaterThan(0);
  expect(JSON.stringify(theirs.stages)).toContain(manager.employmentId);
  // The audit trail names the administrator whose setting made the plan, on the ordinary event.
  const [requested]=await eventsOf(auto.id);
  expect(requested).toMatchObject({eventType:'attendance-correction.requested',subjectEmploymentId:worker.employmentId});
  expect(JSON.stringify(requested.actor)).toContain(b.adminUserId);
 },240_000);

 it('tells the manager once per plan, tells the employee when it is decided, and sends nothing when the job withdraws',async()=>{
  await setModule(b.tenantId,'notifications','active');
  const shiftId=await shiftOf(b),manager=await hireOn(b,null),worker=await hireOn(b,shiftId);
  await reportsTo(b,worker.employmentId,manager.employmentId);
  ctx=groupAdmin(b);
  const count=async(employmentId:string,kind:string)=>Number((await owner.client<{n:string}[]>`select count(*) as n from notification where recipient_employment_id=${employmentId}::uuid and kind=${kind}`)[0].n);
  await switchOn(ctx,shiftId);await drain(b);await dispatchNotifications(ctx,{});
  expect(await count(manager.employmentId,'attendance.ot-requested')).toBe(WORKING_DAYS.length);
  expect(await count(worker.employmentId,'attendance.ot-requested')).toBe(0);
  await approve(ctx,planOn(await autoPlansOf(worker.employmentId),'2027-02-02').id);
  await dispatchNotifications(ctx,{});
  expect(await count(worker.employmentId,'attendance.ot-approved')).toBe(1);
  const all=async()=>Number((await owner.client<{n:string}[]>`select count(*) as n from notification where tenant_id=${b.tenantId}::uuid and kind like 'attendance.%'`)[0].n);
  const before=await all();
  await switchOn(ctx,shiftId,'17:00','20:00');
  const run=await drain(b);await dispatchNotifications(ctx,{});
  expect(run.result).toMatchObject({withdrawn:10,created:10});
  expect(await all(),'ten new plans announced, ten withdrawals silent').toBe(before+10);
 },240_000);

 it('an employee sees and withdraws only their own plans; another employee, customer or company sees none',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId),peer=await hireOn(b,shiftId);
  const [second]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Second Sdn Bhd'}).returning();
  await switchOn(ctx,shiftId);await drain(b);
  const me=await employeeCtx(b,worker.personId),them=await employeeCtx(b,peer.personId);
  const plans=await myOvertimePlans(me,worker.employmentId);
  expect(plans.map(plan=>plan.attendanceDate).sort()).toEqual(WORKING_DAYS);
  expect(plans.every(plan=>plan.autoPreplanned===true)).toBe(true);
  // The phone reads the same label as an optional field; a plan the employee filed does not carry it at all.
  const own=await requestAttendanceCorrection(me,{employmentId:worker.employmentId,date:'2027-02-06',requestedOtMinutes:60,plannedStartTime:'09:00',plannedEndTime:'10:00',reason:'My own Saturday plan'});
  const phone=await ownAttendanceApplicationsPage(me,worker.employmentId,{limit:50,cursor:null});
  expect(phone.items.every(item=>AttendanceApplicationSummaryV2.safeParse(item).success)).toBe(true);
  expect(phone.items.filter(item=>item.autoPreplanned===true).map(item=>item.date).sort()).toEqual(WORKING_DAYS);
  expect(phone.items.find(item=>item.id===own.correctionId)).not.toHaveProperty('autoPreplanned');
  const visible=(as:SessionContext)=>withTenant(as,async tx=>(await tx.select({employmentId:schema.attendanceCorrection.employmentId}).from(schema.attendanceCorrection)).map(row=>row.employmentId));
  expect(new Set(await visible(me))).toEqual(new Set([worker.employmentId]));
  expect(new Set(await visible(them))).toEqual(new Set([peer.employmentId]));
  await expect(cancelPlannedOvertime(them,{correctionId:planOn(await autoPlansOf(worker.employmentId),'2027-02-02').id})).rejects.toThrow();
  // An administrator of another company of the same customer, and another customer's administrator.
  const scopedUser=await createAppUser(b.tenantId,null,'hr_admin');
  await owner.db.update(schema.roleAssignment).set({companyId:second.id}).where(eq(schema.roleAssignment.appUserId,scopedUser));
  const scoped:SessionContext={...adminCtx(b),userId:scopedUser,grants:[{role:'hr_admin',companyId:second.id}]};
  expect(await visible(scoped)).toEqual([]);
  expect(await visible(adminCtx(await seedAutoPreplannedBase()))).toEqual([]);
  // Reading the setting itself is for administrators; an employee reads none of it.
  const settings=(as:SessionContext)=>withTenant(as,async tx=>(await tx.select().from(schema.shiftAutoOvertime)).length);
  expect([await settings(ctx),await settings(scoped),await settings(me)]).toEqual([1,1,0]);
 },240_000);
});

describe('"nobody has acted on it" is decided under the row lock',()=>{
 it('an approver who acts while a run is at work wins: the plan stays approved with its times',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  await switchOn(ctx,shiftId);await drain(b);
  const plan=planOn(await autoPlansOf(worker.employmentId),'2027-02-02');
  await switchOn(ctx,shiftId,'17:00','20:00');
  const decision=await uncommitted(tx=>decideAttendanceCorrection(ctx,{correctionId:plan.id,decision:'approved',expectedStageIndex:0},tx));
  // The run still reads the plan as pending, wants to replace it, and has to wait for the approver.
  const run=drain(b);
  await untilWaiting();
  expect(planOn(await autoPlansOf(worker.employmentId),'2027-02-02').status).toBe('pending');
  await decision.commit();
  expect((await run).result).toMatchObject({withdrawn:10,created:10,refused:0,failed:0});
  const after=planOn(await autoPlansOf(worker.employmentId),'2027-02-02');
  expect([after.id,after.status,hhmm(after.plannedStartTime),after.approvedOtMinutes]).toEqual([plan.id,'approved','16:00',180]);
 },240_000);

 it('a withdrawal that gets there first stands, and the late decision is refused instead of reviving the plan',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  await switchOn(ctx,shiftId);await drain(b);
  const plan=planOn(await autoPlansOf(worker.employmentId),'2027-02-02');
  const withdrawal=await uncommitted(tx=>withdrawUntouchedAutoPreplannedTx(tx,ctx,{correctionId:plan.id,cause:'timeChanged'}));
  expect(withdrawal.value).toBe('withdrawn');
  const decision=approve(ctx,plan.id).then(()=>'decided',(error:Error)=>`refused: ${error.message}`);
  await untilWaiting();
  await withdrawal.commit();
  expect(await decision).toMatch(/^refused: /);
  expect(planOn(await autoPlansOf(worker.employmentId),'2027-02-02')).toMatchObject({id:plan.id,status:'cancelled',approvedOtMinutes:null});
  // The next run files the date again, because the withdrawal was the system's own.
  await switchOn(ctx,shiftId,'17:00','20:00');
  expect((await drain(b)).result).toMatchObject({withdrawn:10,created:11});
  expect(hhmm(planOn(await autoPlansOf(worker.employmentId),'2027-02-02','pending').plannedStartTime)).toBe('17:00');
 },240_000);

 it('a plan whose first level has approved is kept although it is still pending',async()=>{
  await resetDb();b=await seedAutoPreplannedBase({levels:2});ctx=groupAdmin(b);
  const shiftId=await shiftOf(b),manager=await hireOn(b,null),worker=await hireOn(b,shiftId);
  await reportsTo(b,worker.employmentId,manager.employmentId);
  const managerCtx=await employeeCtx(b,manager.personId,'manager');
  await switchOn(ctx,shiftId);await drain(b);
  const plan=planOn(await autoPlansOf(worker.employmentId),'2027-02-02');
  await approve(managerCtx,plan.id);
  expect(planOn(await autoPlansOf(worker.employmentId),'2027-02-02').status).toBe('pending');
  await switchOn(ctx,shiftId,'17:00','20:00');
  expect((await drain(b)).result).toMatchObject({kept:1,withdrawn:10,created:10});
  expect(planOn(await autoPlansOf(worker.employmentId),'2027-02-02')).toMatchObject({id:plan.id,status:'pending'});
 },240_000);

 it('the two writers refuse anyone but a group-wide administrator, keep approved plans and plans filed by people, and two writers at once file one plan',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId),me=await employeeCtx(b,worker.personId);
  const p={employmentId:worker.employmentId,date:'2027-02-02',shiftId,startTime:'16:00',endTime:'19:00',reason:'fixture'};
  await expect(withTenant(me,tx=>fileAutoPreplannedOvertimeTx(tx,me,p))).rejects.toThrow('group-wide');
  const both=await Promise.allSettled([1,2].map(()=>withTenant(ctx,tx=>fileAutoPreplannedOvertimeTx(tx,ctx,p))));
  expect(both.map(outcome=>outcome.status).sort()).toEqual(['fulfilled','rejected']);
  const plan=planOn(await autoPlansOf(worker.employmentId),'2027-02-02');
  await expect(withTenant(me,tx=>withdrawUntouchedAutoPreplannedTx(tx,me,{correctionId:plan.id,cause:'timeChanged'}))).rejects.toThrow('group-wide');
  await approve(ctx,plan.id);
  expect(await withTenant(ctx,tx=>withdrawUntouchedAutoPreplannedTx(tx,ctx,{correctionId:plan.id,cause:'timeChanged'}))).toBe('kept');
  const own=await requestAttendanceCorrection(me,{employmentId:worker.employmentId,date:'2027-02-03',requestedOtMinutes:60,plannedStartTime:'16:00',plannedEndTime:'17:00',reason:'My own plan'});
  expect(await withTenant(ctx,tx=>withdrawUntouchedAutoPreplannedTx(tx,ctx,{correctionId:own.correctionId,cause:'timeChanged'}))).toBe('kept');
  expect((await applicationsOf(worker.employmentId)).map(row=>[row.attendanceDate,row.status])).toEqual([['2027-02-02','approved'],['2027-02-03','pending']]);
 },240_000);
});

describe('the nightly start',()=>{
 // The nightly sweep's own context (scripts/review-sweep.ts): the customer, the HR administrator role and no login.
 const agent=():SessionContext=>({tenantId:b.tenantId,roles:['hr_admin'],entitlements:adminCtx(b).entitlements});
 it('queues one run as the administrator who saved the setting, and none while one is waiting or nothing is switched on',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  expect(await startNightlyAutoPreplannedOvertime(agent())).toBe('off');
  await switchOn(ctx,shiftId);await drain(b);
  clockAt('2027-02-02');
  expect(await startNightlyAutoPreplannedOvertime(agent())).toBe('queued');
  expect(await startNightlyAutoPreplannedOvertime(agent())).toBe('already_queued');
  const run=await drain(b);
  expect(run.result).toMatchObject({trigger:'nightly',created:1});
  expect(datesOf(await autoPlansOf(worker.employmentId)).at(-1)).toBe('2027-02-16');
  const [job]=await owner.client<{by:string}[]>`select created_by::text as by from bulk_job where id=${run.id}::uuid`;
  expect(job.by).toBe(b.adminUserId);
  // Switched off with plans still waiting: a run is still needed to follow shift and leave changes.
  await switchOff(ctx,shiftId,'2027-02-02');
  expect(await startNightlyAutoPreplannedOvertime(agent())).toBe('queued');
 },240_000);

 it('passes over a saver who lost group-wide access, and stops when nobody is left',async()=>{
  const shiftId=await shiftOf(b),second=await createAppUser(b.tenantId,null,'hr_admin');
  await switchOn(ctx,shiftId);
  const other:SessionContext={...groupAdmin(b),userId:second},shift2=await shiftOf(b);
  await saveShiftAutoOvertime(other,{shiftId:shift2,enabled:true,startTime:'16:00',endTime:'18:00',effectiveFrom:MONDAY});
  await owner.db.update(schema.shiftAutoOvertime).set({createdAt:new Date('2027-01-01T00:00:00Z')}).where(eq(schema.shiftAutoOvertime.shiftId,shiftId));
  await owner.db.update(schema.shiftAutoOvertime).set({createdAt:new Date('2027-01-02T00:00:00Z')}).where(eq(schema.shiftAutoOvertime.shiftId,shift2));
  await drain(b);
  const sponsor=()=>withTenant(agent(),tx=>autoPreplannedSponsorTx(tx,agent()));
  expect((await sponsor())?.userId).toBe(second);
  await owner.db.update(schema.roleAssignment).set({companyId:b.companyId}).where(eq(schema.roleAssignment.appUserId,second));
  expect((await sponsor())?.userId,'a company-scoped administrator does not qualify').toBe(b.adminUserId);
  await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId,b.adminUserId));
  expect(await sponsor()).toBeNull();
  expect(await startNightlyAutoPreplannedOvertime(agent())).toBe('no_sponsor');
 },240_000);

 it('a run whose administrator lost their role changes nothing',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  await switchOn(ctx,shiftId);
  await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId,b.adminUserId));
  await expect(drain(b)).rejects.toThrow();
  expect(await applicationsOf(worker.employmentId)).toEqual([]);
  const [job]=await owner.client<{state:string}[]>`select state from bulk_job where tenant_id=${b.tenantId}::uuid`;
  expect(job.state).toBe('failed');
 },240_000);
});
