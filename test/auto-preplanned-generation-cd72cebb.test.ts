/**
 * Board cd72cebb Stage 2 — the Auto Pre-Planned Overtime job (core/attendance-auto-overtime-worker.ts) on real PostgreSQL, real
 * row security, real workflows and real worker ticks. The calendar is pinned to Monday 01-Feb-2027 09:00 Kuala Lumpur, so the
 * window is 01-Feb to 15-Feb-2027 and every expected date below is written out by hand.
 *
 * One plan per working day and employee; a rerun, an overlap and days without a run end in the same place; rest day, off day,
 * public holiday, replacement holiday, full-day leave and the employee's own plan are skipped; a changed time, shift, day or
 * leave replaces or withdraws only plans nobody acted on; switching off keeps what exists. All names are invented.
 */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {cancelPlannedOvertime,decideAttendanceCorrection,requestAttendanceCorrection} from '../core/attendance';
import {autoPreplannedWindow} from '../core/attendance-auto-overtime';
import {createHoliday} from '../core/admin';
import {decideLeave,requestLeave} from '../core/leave';
import {assignDefaultShift,assignShift,setRestDay} from '../core/roster';
import {closeAll,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {MONDAY,WINDOW_END,WORKING_DAYS,applicationsOf,autoPlansOf,clockAt,datesOf,drain,employeeCtx,groupAdmin,hhmm,hireOn,participantApprover,planOn,runNightly,seedAutoPreplannedBase,shiftOf,switchOff,switchOn} from './helpers/auto-preplanned-fixture';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{await resetDb();clockAt(MONDAY);b=await seedAutoPreplannedBase();ctx=groupAdmin(b);});
afterEach(()=>{vi.useRealTimers();});

const without=(...dates:string[])=>WORKING_DAYS.filter(date=>!dates.includes(date));
const leave=async(employmentId:string,date:string,durationType:'full_day'|'half_day_am')=>{
 await owner.db.insert(schema.leaveLedger).values({tenantId:b.tenantId,employmentId,leaveTypeId:b.annualLeaveTypeId,entryType:'accrual',days:'10.00',effectiveOn:'2027-01-01'});
 const request=await requestLeave(ctx,{employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:date,endDate:date,durationType});
 await decideLeave(ctx,{leaveRequestId:request.leaveRequestId,decision:'approved'});
};

describe('one plan per working day and employee',()=>{
 it('files a pending Self Overtime plan for every working day of today and the next 14 days, and a rerun files none',async()=>{
  expect(autoPreplannedWindow()).toEqual({from:MONDAY,to:WINDOW_END});
  const shiftId=await shiftOf(b,{code:'DAY'}),other=await shiftOf(b);
  const one=await hireOn(b,shiftId),two=await hireOn(b,shiftId),elsewhere=await hireOn(b,other);
  expect(await switchOn(ctx,shiftId)).toEqual({queued:true});
  const first=await drain(b);
  for(const who of [one,two]){
   const rows=await applicationsOf(who.employmentId);
   expect(datesOf(rows)).toEqual(WORKING_DAYS);
   for(const row of rows){
    expect(row).toMatchObject({status:'pending',autoPreplannedShiftId:shiftId,requestedOtMinutes:180,proposedCheckIn:null,proposedCheckOut:null,
     reason:'Auto pre-planned overtime (DAY)',approvedOtMinutes:null,appliedAt:null});
    expect([hhmm(row.plannedStartTime),hhmm(row.plannedEndTime)]).toEqual(['16:00','19:00']);
   }
  }
  expect(await applicationsOf(elsewhere.employmentId)).toEqual([]);
  expect(first.result).toMatchObject({from:MONDAY,to:WINDOW_END,trigger:'setting',employees:2,created:22,withdrawn:0,kept:0,skipped:0,refused:0,failed:0,refusals:[]});
  expect((await owner.db.select().from(schema.attendance).where(eq(schema.attendance.tenantId,b.tenantId))),'a plan writes no attendance').toEqual([]);

  const second=await runNightly(b,ctx);
  expect(second.result).toMatchObject({trigger:'nightly',created:0,withdrawn:0,skipped:0,refused:0});
  expect(await autoPlansOf(one.employmentId)).toHaveLength(WORKING_DAYS.length);
 },240_000);

 it('skips a public holiday, replacement holiday, rest day, full-day leave and the employee\'s own plan; a half-day leave is still planned',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId),me=await employeeCtx(b,worker.personId);
  const [original]=await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,country:'MY',state:null,holidayDate:'2027-01-24',name:'Fictional Sunday Holiday'}).returning();
  const [policy]=await owner.db.insert(schema.replacementHolidayPolicy).values({tenantId:b.tenantId,companyId:b.companyId,effectiveFrom:'2027-01-01',regime:'MY_EA_60D',
   confirmed:true,restMode:'scheduled_rest',searchDays:30,reason:'Fictional replacement policy',createdBy:'fixture'}).returning();
  await owner.db.insert(schema.replacementHoliday).values({tenantId:b.tenantId,employmentId:worker.employmentId,companyId:b.companyId,sourceHolidayId:original.id,policyId:policy.id,
   sourceDate:'2027-01-24',sourceName:original.name,replacementDate:'2027-02-10',status:'allocated',inputDigest:'0'.repeat(64),reason:'fixture'});
  await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,country:'MY',state:null,holidayDate:'2027-02-03',name:'Fictional Public Holiday'});
  await setRestDay(ctx,{employmentId:worker.employmentId,shiftDate:'2027-02-09'});
  await leave(worker.employmentId,'2027-02-04','full_day');
  await leave(worker.employmentId,'2027-02-05','half_day_am');
  const mine=await requestAttendanceCorrection(me,{employmentId:worker.employmentId,date:'2027-02-08',requestedOtMinutes:60,plannedStartTime:'16:00',plannedEndTime:'17:00',reason:'My own plan'});

  await switchOn(ctx,shiftId);
  const run=await drain(b);
  expect(datesOf(await autoPlansOf(worker.employmentId))).toEqual(without('2027-02-03','2027-02-04','2027-02-08','2027-02-09','2027-02-10'));
  expect(run.result).toMatchObject({created:6,refused:0,refusals:[]});
  const own=(await applicationsOf(worker.employmentId)).filter(row=>row.autoPreplannedShiftId===null);
  expect(own.map(row=>[row.id,row.status,row.requestedOtMinutes])).toEqual([[mine.correctionId,'pending',60]]);
 },240_000);

 it('puts a 22:00 to 02:00 plan on its start date as 240 minutes, and leaves today alone once the start has passed',async()=>{
  clockAt(MONDAY,'22:30');
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  await switchOn(ctx,shiftId,'22:00','02:00');
  await drain(b);
  const rows=await autoPlansOf(worker.employmentId);
  expect(datesOf(rows)).toEqual(without(MONDAY));
  expect(rows.every(row=>row.requestedOtMinutes===240&&hhmm(row.plannedStartTime)==='22:00'&&hhmm(row.plannedEndTime)==='02:00')).toBe(true);
 },240_000);

 it('plans from the setting\'s own start date only',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  await switchOn(ctx,shiftId,'16:00','19:00','2027-02-10');
  await drain(b);
  expect(datesOf(await autoPlansOf(worker.employmentId))).toEqual(['2027-02-10','2027-02-11','2027-02-12','2027-02-15']);
 },240_000);

 it('catches up after days without a run, and does not touch dates that have passed',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  await switchOn(ctx,shiftId);await drain(b);
  const before=await autoPlansOf(worker.employmentId);
  // No run from 02-Feb to 11-Feb. On Friday 12-Feb the window is 12-Feb to 26-Feb.
  clockAt('2027-02-12');
  const run=await runNightly(b,ctx);
  expect(run.result).toMatchObject({from:'2027-02-12',to:'2027-02-26',created:9,withdrawn:0});
  const after=await autoPlansOf(worker.employmentId);
  expect(datesOf(after)).toEqual([...WORKING_DAYS,'2027-02-16','2027-02-17','2027-02-18','2027-02-19','2027-02-22','2027-02-23','2027-02-24','2027-02-25','2027-02-26']);
  expect(after.filter(row=>row.attendanceDate<='2027-02-15').map(row=>[row.id,row.status])).toEqual(before.map(row=>[row.id,row.status]));
 },240_000);

 it('two runs at once file one plan each date',async()=>{
  const shiftId=await shiftOf(b),people=await Promise.all([hireOn(b,shiftId),hireOn(b,shiftId),hireOn(b,shiftId)]);
  await switchOn(ctx,shiftId);
  await switchOn(ctx,shiftId);
  // Two workers tick at the same time until both jobs are done.
  await Promise.all([drain(b),drain(b)]);
  const jobs=await owner.client<{state:string;counters:Record<string,number>}[]>`select state,counters from bulk_job where tenant_id=${b.tenantId}::uuid order by created_at`;
  expect(jobs.map(job=>job.state)).toEqual(['completed','completed']);
  expect(jobs.reduce((sum,job)=>sum+(job.counters.created??0),0)).toBe(33);
  for(const who of people)expect(datesOf(await autoPlansOf(who.employmentId))).toEqual(WORKING_DAYS);
 },240_000);
});

describe('the employee\'s and the approver\'s own decisions stand',()=>{
 it('never files again a date the employee withdrew or the approver rejected',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId),me=await employeeCtx(b,worker.personId);
  await switchOn(ctx,shiftId);await drain(b);
  const rows=await autoPlansOf(worker.employmentId);
  expect(await cancelPlannedOvertime(me,{correctionId:planOn(rows,'2027-02-02').id})).toEqual({status:'cancelled'});
  await decideAttendanceCorrection(ctx,{correctionId:planOn(rows,'2027-02-03').id,decision:'rejected',rejectReason:'Not needed',expectedStageIndex:0});
  await decideAttendanceCorrection(ctx,{correctionId:planOn(rows,'2027-02-04').id,decision:'approved',expectedStageIndex:0});
  const run=await runNightly(b,ctx);
  expect(run.result).toMatchObject({created:0,withdrawn:0});
  const after=await autoPlansOf(worker.employmentId);
  expect(after).toHaveLength(WORKING_DAYS.length);
  expect([planOn(after,'2027-02-02').status,planOn(after,'2027-02-03').status,planOn(after,'2027-02-04').status]).toEqual(['cancelled','rejected','approved']);
 },240_000);
});

describe('changes after plans exist (owner decision D5)',()=>{
 it('a changed time replaces only the plans nobody acted on, from its start date; approved, rejected and earlier plans stay',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  await switchOn(ctx,shiftId);await drain(b);
  const before=await autoPlansOf(worker.employmentId);
  await decideAttendanceCorrection(ctx,{correctionId:planOn(before,'2027-02-09').id,decision:'approved',expectedStageIndex:0});
  await decideAttendanceCorrection(ctx,{correctionId:planOn(before,'2027-02-10').id,decision:'rejected',rejectReason:'Not needed',expectedStageIndex:0});
  await switchOn(ctx,shiftId,'17:00','20:00','2027-02-08');
  const run=await drain(b);
  expect(run.result).toMatchObject({created:4,withdrawn:4,kept:0});
  const after=await autoPlansOf(worker.employmentId);
  for(const date of ['2027-02-01','2027-02-02','2027-02-03','2027-02-04','2027-02-05'])expect([hhmm(planOn(after,date).plannedStartTime),planOn(after,date).status],date).toEqual(['16:00','pending']);
  expect([planOn(after,'2027-02-09').status,hhmm(planOn(after,'2027-02-09').plannedStartTime)]).toEqual(['approved','16:00']);
  expect([planOn(after,'2027-02-10').status,hhmm(planOn(after,'2027-02-10').plannedStartTime)]).toEqual(['rejected','16:00']);
  for(const date of ['2027-02-08','2027-02-11','2027-02-12','2027-02-15']){
   const old=planOn(after,date,'cancelled'),now=planOn(after,date,'pending');
   expect(old,date).toMatchObject({cancellationKind:'withdrawn',cancellationReason:'auto-preplanned:timeChanged',cancelledByUserId:b.adminUserId});
   expect([hhmm(now.plannedStartTime),hhmm(now.plannedEndTime),now.requestedOtMinutes],date).toEqual(['17:00','20:00',180]);
  }
 },240_000);

 it('switching off keeps every plan and makes no new ones; the same calendar with the setting on does make them',async()=>{
  const stopped=await shiftOf(b),running=await shiftOf(b),a=await hireOn(b,stopped),c=await hireOn(b,running);
  await switchOn(ctx,stopped);await switchOn(ctx,running);await drain(b);
  const first=await autoPlansOf(a.employmentId);
  await decideAttendanceCorrection(ctx,{correctionId:planOn(first,'2027-02-02').id,decision:'approved',expectedStageIndex:0});
  expect(await switchOff(ctx,stopped)).toEqual({queued:false});
  clockAt('2027-02-04');
  await runNightly(b,ctx);
  const kept=await autoPlansOf(a.employmentId);
  expect(kept.map(row=>row.id)).toEqual(first.map(row=>row.id));
  expect(kept.map(row=>row.status)).toEqual(first.map(row=>row.attendanceDate==='2027-02-02'?'approved':'pending'));
  expect(datesOf(await autoPlansOf(c.employmentId)).filter(date=>date>WINDOW_END)).toEqual(['2027-02-16','2027-02-17','2027-02-18']);
 },240_000);

 it('a different shift, a rest day, approved leave or a leaving date withdraws the untouched plan, and a shift with its own setting gets a new one',async()=>{
  const day=await shiftOf(b),plain=await shiftOf(b),late=await shiftOf(b),worker=await hireOn(b,day),leaver=await hireOn(b,day);
  await switchOn(ctx,day);await switchOn(ctx,late,'20:00','21:30');await drain(b);
  const before=await autoPlansOf(worker.employmentId);
  expect(before).toHaveLength(WORKING_DAYS.length);
  await decideAttendanceCorrection(ctx,{correctionId:planOn(before,'2027-02-11').id,decision:'approved',expectedStageIndex:0});
  await assignShift(ctx,{employmentId:worker.employmentId,shiftDate:'2027-02-02',shiftId:plain});
  await assignShift(ctx,{employmentId:worker.employmentId,shiftDate:'2027-02-03',shiftId:late});
  await setRestDay(ctx,{employmentId:worker.employmentId,shiftDate:'2027-02-04'});
  await leave(worker.employmentId,'2027-02-05','full_day');
  await setRestDay(ctx,{employmentId:worker.employmentId,shiftDate:'2027-02-11'});
  await createHoliday(ctx,{country:'MY',holidayDate:'2027-02-12',name:'Fictional New Holiday'});
  await owner.db.update(schema.employment).set({terminatedOn:'2027-02-09'}).where(eq(schema.employment.id,leaver.employmentId));

  const run=await runNightly(b,ctx);
  const after=await autoPlansOf(worker.employmentId);
  const reason=(date:string)=>planOn(after,date,'cancelled').cancellationReason;
  expect([reason('2027-02-02'),reason('2027-02-03'),reason('2027-02-04'),reason('2027-02-05'),reason('2027-02-12')]).toEqual(
   ['auto-preplanned:shiftChanged','auto-preplanned:shiftChanged','auto-preplanned:dayChanged','auto-preplanned:onLeave','auto-preplanned:dayChanged']);
  expect(planOn(after,'2027-02-03','pending')).toMatchObject({autoPreplannedShiftId:late,requestedOtMinutes:90});
  expect(planOn(after,'2027-02-11').status,'an approved plan is never withdrawn').toBe('approved');
  expect(datesOf(after,'pending')).toEqual(['2027-02-01','2027-02-03','2027-02-08','2027-02-09','2027-02-10','2027-02-15']);
  const left=await autoPlansOf(leaver.employmentId);
  expect(left.filter(row=>row.attendanceDate>'2027-02-09').map(row=>row.cancellationReason)).toEqual(Array(4).fill('auto-preplanned:notEmployed'));
  expect(datesOf(left,'pending')).toEqual(['2027-02-01','2027-02-02','2027-02-03','2027-02-04','2027-02-05','2027-02-08','2027-02-09']);
  expect(run.result).toMatchObject({created:1,withdrawn:9,kept:0});

  // The rest day is a working day again: the job's own withdrawal does not block the date.
  await assignShift(ctx,{employmentId:worker.employmentId,shiftDate:'2027-02-04',shiftId:day});
  expect((await runNightly(b,ctx)).result).toMatchObject({created:1,withdrawn:0});
  expect(planOn(await autoPlansOf(worker.employmentId),'2027-02-04','pending').autoPreplannedShiftId).toBe(day);
 },300_000);

 it('moving an employee to another default shift is followed on every open date',async()=>{
  const day=await shiftOf(b),plain=await shiftOf(b),worker=await hireOn(b,day);
  await switchOn(ctx,day);await drain(b);
  await assignDefaultShift(ctx,{employmentId:worker.employmentId,shiftId:plain});
  expect((await runNightly(b,ctx)).result).toMatchObject({created:0,withdrawn:WORKING_DAYS.length});
  expect(datesOf(await autoPlansOf(worker.employmentId),'pending')).toEqual([]);
 },240_000);
});

describe('what the job leaves alone and what it reports',()=>{
 it('makes no plan in a company without Attendance or in another customer',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  const [dark]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Dark Sdn Bhd'}).returning();
  const [department]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:dark.id,name:'Dark'}).returning();
  const hidden=await hireOn(b,shiftId,{companyId:dark.id,departmentId:department.id});
  const other=await seedAutoPreplannedBase(),theirs=await shiftOf(other),stranger=await hireOn(other,theirs);
  await switchOn(ctx,shiftId);
  // The customer keeps Attendance for the one company only, between the save and the run.
  await setModule(b.tenantId,'attendance',null);await setModule(b.tenantId,'attendance','active',b.companyId);
  expect((await drain(b)).result).toMatchObject({employees:2,created:11,refused:0});
  expect(datesOf(await autoPlansOf(worker.employmentId))).toEqual(WORKING_DAYS);
  expect(await applicationsOf(hidden.employmentId)).toEqual([]);
  expect(await applicationsOf(stranger.employmentId)).toEqual([]);
  // The other customer's administrator can neither see the setting nor switch on this customer's shift.
  await expect(switchOn(groupAdmin(other),shiftId)).rejects.toMatchObject({code:'shiftNotFound'});
 },240_000);

 it('counts and lists the dates an ordinary submission would refuse, and files the rest',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  const [bare]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional No Workflow Sdn Bhd'}).returning();
  const [department]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:bare.id,name:'Bare'}).returning();
  const stuck=await hireOn(b,shiftId,{companyId:bare.id,departmentId:department.id});
  await switchOn(ctx,shiftId);
  const run=await drain(b);
  expect(datesOf(await autoPlansOf(worker.employmentId))).toEqual(WORKING_DAYS);
  expect(await applicationsOf(stuck.employmentId)).toEqual([]);
  expect(run.result).toMatchObject({created:11,refused:11,failed:0});
  expect(run.result.refusals).toHaveLength(11);
  expect(run.result.refusals.every(row=>WORKING_DAYS.includes(row.date)&&row.message.length>0)).toBe(true);
 },240_000);

 it('the database refuses a second live auto plan for a date, and leaves plans filed by people alone',async()=>{
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  const row=(over:Partial<typeof schema.attendanceCorrection.$inferInsert>)=>owner.db.insert(schema.attendanceCorrection).values({tenantId:b.tenantId,
   employmentId:worker.employmentId,attendanceDate:'2027-02-02',requestedOtMinutes:180,plannedStartTime:'16:00',plannedEndTime:'19:00',reason:'fixture',status:'approved',...over});
  await row({autoPreplannedShiftId:shiftId});
  await expect(row({autoPreplannedShiftId:shiftId})).rejects.toMatchObject({cause:{code:'23505',constraint_name:'attendance_correction_auto_preplanned_uq'}});
  await row({autoPreplannedShiftId:shiftId,status:'cancelled'});
  await row({});await row({});
  await expect(row({autoPreplannedShiftId:shiftId,attendanceDate:'2027-02-03',plannedStartTime:null}),'the marker is for overtime plans only').rejects.toMatchObject({cause:{code:'23514'}});
 });

 it('an approver\'s application keeps the marker it was made with',async()=>{
  await participantApprover(b);
  const shiftId=await shiftOf(b),worker=await hireOn(b,shiftId);
  await switchOn(ctx,shiftId);await drain(b);
  const plan=planOn(await autoPlansOf(worker.employmentId),'2027-02-02');
  for(const autoPreplannedShiftId of [randomUUID(),null])
   await expect(owner.db.update(schema.attendanceCorrection).set({autoPreplannedShiftId}).where(eq(schema.attendanceCorrection.id,plan.id))).rejects.toMatchObject({cause:{message:expect.stringContaining('inputs are frozen')}});
 },240_000);
});
