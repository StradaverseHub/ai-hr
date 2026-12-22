/**
 * Board cd72cebb Stage 2 — how a run behaves: a change of time on the day itself never leaves the date without a plan, a plan that
 * can no longer be filed leaves the old one standing, each filing commits by itself, HR is told about a problem once and not every
 * night, and every administrator who may save the setting sees the last run. Real PostgreSQL, workflows and worker ticks; the
 * calendar is pinned to Monday 01-Feb-2027. All names are invented.
 */
import {and,eq,isNull} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {shiftAutoOvertimeView} from '../core/attendance-auto-overtime';
import {archiveAttendanceWorkflow,restoreAttendanceWorkflow} from '../core/attendance-workflow';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,type Base} from './harness';
import {MONDAY,WORKING_DAYS,autoPlansOf,clockAt,datesOf,drain,groupAdmin,hhmm,hireOn,planOn,runNightly,seedAutoPreplannedBase,shiftOf,switchOn} from './helpers/auto-preplanned-fixture';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{await resetDb();clockAt(MONDAY);b=await seedAutoPreplannedBase();ctx=groupAdmin(b);});
afterEach(()=>{vi.useRealTimers();});
const later=WORKING_DAYS.filter(date=>date!==MONDAY);
/** Archives the company's only Self Overtime workflow, so that no new request finds a route; requests already filed keep theirs.
 *  Returns what brings the workflow back. */
async function withoutRoute(){
 const template=schema.attendanceWorkflowTemplate,[route]=await owner.db.select({lineageId:template.lineageId,version:template.version}).from(template)
  .where(and(eq(template.companyId,b.companyId),eq(template.applicationType,'self_overtime'),isNull(template.supersededAt)));
 await archiveAttendanceWorkflow(adminCtx(b),route.lineageId,route.version);
 return ()=>restoreAttendanceWorkflow(adminCtx(b),route.lineageId,route.version,[b.companyId]);
}

describe('a changed time',()=>{
 it('on the day itself keeps today\'s plan when the new start has already passed, and replaces it when it has not',async()=>{
  const shiftId=await shiftOf(b,{endTime:'12:00'}),worker=await hireOn(b,shiftId);
  await switchOn(ctx,shiftId);await drain(b);
  const today=planOn(await autoPlansOf(worker.employmentId),MONDAY);
  // 14:00: the plan of 16:00 is still ahead, the new start of 13:00 is not.
  clockAt(MONDAY,'14:00');
  await switchOn(ctx,shiftId,'13:00','15:00');
  expect((await drain(b)).result).toMatchObject({withdrawn:10,created:10,kept:0});
  let plans=await autoPlansOf(worker.employmentId);
  expect(planOn(plans,MONDAY)).toMatchObject({id:today.id,status:'pending'});
  expect(datesOf(plans,'pending')).toEqual(WORKING_DAYS);
  for(const date of later)expect(hhmm(planOn(plans,date,'pending').plannedStartTime),date).toBe('13:00');
  // A start that is still to come does replace it.
  await switchOn(ctx,shiftId,'17:00','19:00');
  await drain(b);
  plans=await autoPlansOf(worker.employmentId);
  expect(planOn(plans,MONDAY,'cancelled').id).toBe(today.id);
  expect(hhmm(planOn(plans,MONDAY,'pending').plannedStartTime)).toBe('17:00');
 },240_000);

 it('keeps every old plan when the new ones cannot be filed',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  await switchOn(ctx,shiftId);await drain(b);
  const before=await autoPlansOf(worker.employmentId);
  const restore=await withoutRoute();
  await switchOn(ctx,shiftId,'17:00','20:00');
  expect((await drain(b)).result).toMatchObject({withdrawn:0,created:0,refused:WORKING_DAYS.length});
  expect((await autoPlansOf(worker.employmentId)).map(row=>[row.id,row.status])).toEqual(before.map(row=>[row.id,'pending']));
  // As soon as they can be filed again, the next run brings them in line.
  await restore();
  expect((await runNightly(b,ctx)).result).toMatchObject({withdrawn:WORKING_DAYS.length,created:WORKING_DAYS.length,refused:0});
 },240_000);
});

it('commits every filing by itself, so a policy save never waits for an employee\'s whole window',async()=>{
 const shiftId=await shiftOf(b),people=[await hireOn(b,shiftId),await hireOn(b,shiftId)];
 await switchOn(ctx,shiftId);
 expect((await drain(b)).result).toMatchObject({created:22});
 for(const who of people){
  // created_at is the start of the transaction that wrote the row.
  const [row]=await owner.client<{plans:number;transactions:number}[]>`select count(*)::int as plans, count(distinct created_at)::int as transactions from attendance_correction where employment_id=${who.employmentId}::uuid`;
  expect(row).toEqual({plans:WORKING_DAYS.length,transactions:WORKING_DAYS.length});
 }
},240_000);

describe('what HR is told',()=>{
 /** Completion notices of the job: one event each. */
 const notices=async()=>Number((await owner.client<{n:string}[]>`select count(*) as n from domain_event where tenant_id=${b.tenantId}::uuid and event_type='bulk-job.finished' and payload->>'kind'='auto_preplanned_overtime'`)[0].n);
 /** An employee of a company without an approval workflow: no plan of theirs can ever be filed. */
 async function stuckOn(shiftId:string,legalName='Fictional No Workflow Sdn Bhd'){
  const [bare]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName}).returning();
  const [department]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:bare.id,name:'Bare'}).returning();
  return hireOn(b,shiftId,{companyId:bare.id,departmentId:department.id});
 }
 it('a plan that can never be filed is announced once, and again only when something new goes wrong',async()=>{
  const shiftId=await shiftOf(b);
  await hireOn(b,shiftId);await stuckOn(shiftId);
  await switchOn(ctx,shiftId);
  expect((await drain(b)).result).toMatchObject({refused:11,news:true});
  expect(await notices(),'a save always reports back').toBe(1);
  for(const date of ['2027-02-02','2027-02-03','2027-02-08']){
   clockAt(date);
   expect((await runNightly(b,ctx)).result,date).toMatchObject({news:false});
   expect(await notices(),date).toBe(1);
  }
  await stuckOn(shiftId,'Fictional Second Without Workflow Sdn Bhd');
  clockAt('2027-02-09');
  expect((await runNightly(b,ctx)).result).toMatchObject({news:true});
  expect(await notices(),'another employee').toBe(2);
  clockAt('2027-02-10');
  await runNightly(b,ctx);
  expect(await notices()).toBe(2);
 },300_000);

 it('a cause that went away and came back is news again',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  const restore=await withoutRoute();
  await switchOn(ctx,shiftId);
  expect((await drain(b)).result).toMatchObject({refused:WORKING_DAYS.length,news:true});
  clockAt('2027-02-02');
  await runNightly(b,ctx);
  expect(await notices()).toBe(1);
  await restore();
  await runNightly(b,ctx);
  expect(datesOf(await autoPlansOf(worker.employmentId)).length).toBeGreaterThan(0);
  expect(await notices(),'a run without problems is silent').toBe(1);
  await withoutRoute();
  clockAt('2027-02-03');
  // 17-Feb-2027 has come into the window and cannot be filed.
  expect((await runNightly(b,ctx)).result).toMatchObject({refused:1,news:true});
  expect(await notices()).toBe(2);
 },300_000);

 it('the last run is shown to every administrator who may save the setting, whoever it ran as',async()=>{
  const shiftId=await shiftOf(b);
  await stuckOn(shiftId);await switchOn(ctx,shiftId);await drain(b);
  const colleague:SessionContext={...groupAdmin(b),userId:await createAppUser(b.tenantId,null,'hr_admin')};
  expect(await shiftAutoOvertimeView(colleague,shiftId)).toMatchObject({running:false,lastRun:{shiftOnly:true,result:{trigger:'setting',refused:11}}});
  await runNightly(b,ctx);
  expect(await shiftAutoOvertimeView(colleague,shiftId)).toMatchObject({lastRun:{shiftOnly:false,result:{trigger:'nightly',refused:11}}});
  const scopedUser=await createAppUser(b.tenantId,null,'hr_admin');
  await owner.db.update(schema.roleAssignment).set({companyId:b.companyId}).where(eq(schema.roleAssignment.appUserId,scopedUser));
  expect((await shiftAutoOvertimeView({...adminCtx(b),userId:scopedUser,grants:[{role:'hr_admin',companyId:b.companyId}]},shiftId))?.lastRun).toBeNull();
 },240_000);
});
