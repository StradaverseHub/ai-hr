/** Board cd72cebb, Stage 1 — a shift's overtime windows stop applying from a date, and the check before it, on real clockings,
 * closed pay months and the real background worker (core/attendance.ts, core/shift-ot-window-comparison-job.ts,
 * packs/attendance/shift-window-comparison.ts, core/shift-ot-window-retirement.ts, migration 10470).
 *
 *  - The engine: before the end date a day counts the minutes inside the windows exactly as it always did; from it, the time past
 *    the shift end, as on any shift without windows.
 *  - The check lists what the last three closed months of each company would have been without the windows, employee by employee,
 *    against figures worked out by hand here, and writes nothing but its own report.
 *  - A day neither way can work out is listed as not compared, with why, and never counted as the same.
 *  - Every company with employees on the shift is in the report; one with fewer than three closed months, or without one compared
 *    day, needs a reason. Imported payroll history and bonus runs are no closed months, and pay none of the days compared.
 *  - A company's attendance is read over its own closed months, never over another company's.
 *  - A day belongs to the month whose overtime cut-off holds it.
 *  - Days worked out by a Schedule Group's own overtime setting are compared through that owner, whether the calculation rules are
 *    the setting's own or an Overtime Pattern's (94b2edd0); a changed pattern makes the check out of date only for the latter.
 *  - After HR ends the windows, earlier days and closed payroll keep what they have.
 * The shift is 09:00 to 18:00 without a break, every day of the week; its windows are 07:00 to 09:00 and 18:00 to 19:00. All names
 * are invented. */
import {randomUUID} from 'node:crypto';
import {and,asc,eq,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {checkIn,checkOut,recomputeDayFigures,requestAttendanceCorrection} from '../core/attendance';
import {hireEmployee} from '../core/org';
import {assignDefaultShift,copyShift,createShift} from '../core/roster';
import {acceptShiftWindowCompanies,acceptShiftWindowDifferences,endShiftWindows,shiftWindowRetirementView} from '../core/shift-ot-window-retirement';
import {defaultScheduleOvertimeSetting,type ScheduleOvertimeSetting} from '../lib/schedule-overtime-setting';
import {SHIFT_WINDOW_NOT_COMPARED_REASONS,shiftWindowMonth,type ShiftWindowDay} from '../lib/shift-ot-window-retirement';
import {checkInTx,checkOutTx,ensureStandardRule,saveOvertimePatternAssignment,saveScheduleGroupOvertimeSetting,scheduleGroupOvertimeSetting} from '../packs/attendance/service';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {configureAttendanceSubmissionFixtures,restoreHistoricalAttendanceSubmission} from './helpers/attendance-submission-fixture';
import {participantApprover} from './helpers/auto-preplanned-fixture';
import {PLAIN_RULES,assignPattern,insertRevision,overtimeEarning,rulesPattern,versionOne} from './helpers/overtime-rules-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {seedShiftOtWindows,shiftOtWindowRows,type SeedWindow} from './helpers/shift-ot-windows';
import {attendanceAndPayDigest,checkShift,closeMonth,groupAdmin,monthBefore} from './helpers/shift-window-fixture';

const WINDOWS:SeedWindow[]=[{label:'Before',startTime:'07:00',endTime:'09:00'},{label:'Evening',startTime:'18:00',endTime:'19:00'}];
const hrDay=createPinnedHrDay(),day=hrDay.day;
let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{hrDay.pin();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'typed_pay_components',null);ctx=groupAdmin(b);});
afterEach(()=>hrDay.release());

let codes=0;
async function shiftWith(windows:readonly SeedWindow[]=WINDOWS,over:{ruleId?:string}={}){
 const code=`WIN_${++codes}`;
 const {id}=await createShift(adminCtx(b),{code,name:`Fictional ${code}`,startTime:'09:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5,6,7],...over});
 if(windows.length)await seedShiftOtWindows(b.tenantId,id,windows);
 return id;
}
async function hireOn(shiftId:string,name:string,over:{companyId?:string;departmentId?:string}={}){
 const {employmentId}=await hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:`win-${randomUUID().slice(0,8)}@fixture.test`},companyId:over.companyId??b.companyId,
  departmentId:over.departmentId??b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
 await assignDefaultShift(adminCtx(b),{employmentId,shiftId});
 return employmentId;
}
/** Clocks one day in and out and returns its overtime minutes. */
async function work(employmentId:string,date:string,inAt:string,outAt:string){
 await checkIn(adminCtx(b),{employmentId,date,time:inAt});
 return (await checkOut(adminCtx(b),{employmentId,date,time:outAt})).otMinutes;
}

describe('cd72cebb: a window applies to the dates before its end date only',()=>{
 it('counts the minutes inside the windows until the day before, and the time past the shift end from the date',async()=>{
  const ended='2026-07-09',shiftId=await shiftWith(WINDOWS.map(window=>({...window,retiredFrom:ended}))),plain=await shiftWith([]),open=await shiftWith();
  // 07:30 to 20:00. In the windows: 90 before 09:00 and 60 of the evening. Past the shift end: 120.
  const minutes=async(shift:string)=>{
   const employmentId=await hireOn(shift,'Fictional long day'),out:Record<string,number|null>={};
   for(const date of ['2026-07-07','2026-07-08','2026-07-09','2026-07-10'])out[date]=await work(employmentId,date,'07:30','20:00');
   return out;
  };
  expect(await minutes(shiftId)).toEqual({'2026-07-07':150,'2026-07-08':150,'2026-07-09':120,'2026-07-10':120});
  expect(await minutes(open),'windows without a date apply to every day').toEqual({'2026-07-07':150,'2026-07-08':150,'2026-07-09':150,'2026-07-10':150});
  expect(await minutes(plain),'the same as a shift without windows').toEqual({'2026-07-07':120,'2026-07-08':120,'2026-07-09':120,'2026-07-10':120});
  // A day before the date, worked out again later, still counts its windows.
  const again=await hireOn(shiftId,'Fictional recalculated');
  for(const date of ['2026-07-08','2026-07-09'])await work(again,date,'07:30','20:00');
  const recalculated=(date:string)=>withTenant(ctx,async tx=>(await recomputeDayFigures(tx,ctx,{employmentId:again,date,checkInAt:'07:30:00',checkOutAt:'20:00:00'})).columns.otMinutes);
  expect([await recalculated('2026-07-08'),await recalculated('2026-07-09')]).toEqual([150,120]);
 },240_000);

 it('a copied shift carries the windows and their end date',async()=>{
  const shiftId=await shiftWith(WINDOWS.map(window=>({...window,retiredFrom:'2026-07-09'}))),copy=await copyShift(ctx,{shiftId});
  expect((await shiftOtWindowRows(copy.id)).map(row=>[row.label,row.startTime,row.endTime,row.retiredFrom])).toEqual([['Before','07:00:00','09:00:00','2026-07-09'],['Evening','18:00:00','19:00:00','2026-07-09']]);
 });
});

describe('cd72cebb: the check of closed payroll without the windows',()=>{
 it('lists every difference of the last three closed months by employee, writes only its report, and the windows end from a future date',async()=>{
  const shiftId=await shiftWith(),elsewhere=await shiftWith([]);
  const period=(back:number)=>monthBefore(hrDay.today(),back),at=(back:number,date='10')=>`${period(back)}-${date}`;
  const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Second Sdn Bhd'}).returning({id:schema.company.id});
  const [otherTeam]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:other.id,name:'Fictional second team'}).returning({id:schema.department.id});
  const ids:Record<string,string>={};
  for(const name of ['even','late','early','changed','rest','unpaid','agreed','measured'])ids[name]=await hireOn(shiftId,`Fictional ${name}`);
  ids.other=await hireOn(shiftId,'Fictional other company',{companyId:other.id,departmentId:otherTeam.id});
  ids.elsewhere=await hireOn(elsewhere,'Fictional other shift');

  // 45 minutes past the end, all of them inside the evening window: the same with and without it.
  for(const back of [1,2,3])expect(await work(ids.even,at(back),'09:00','18:45')).toBe(45);
  // 60 of 120 minutes are inside the window. The oldest month is outside the last three.
  for(const back of [1,2,3,4])expect(await work(ids.late,at(back),'09:00','20:00')).toBe(60);
  // An hour before the shift counts through the window only.
  expect(await work(ids.early,at(1),'08:00','18:00')).toBe(60);
  expect(await work(ids.changed,at(1),'09:00','19:00')).toBe(60);
  // A rest day is all overtime with or without windows, so only the working day is compared.
  await owner.db.insert(schema.rosterAssignment).values({tenantId:b.tenantId,employmentId:ids.rest,shiftDate:at(1),isRestDay:true});
  expect(await work(ids.rest,at(1),'09:00','13:00')).toBe(240);
  expect(await work(ids.rest,at(1,'11'),'09:00','18:30')).toBe(30);
  // On no payslip of the closed run: nothing of theirs was paid by it.
  expect(await work(ids.unpaid,at(1),'09:00','20:00')).toBe(60);
  // Two approved requests: one keeps the figure the approver agreed, the other the figure Attendance measured.
  for(const [name,requested,approved,method] of [['agreed',45,45,'requested'],['measured',120,60,'system_calculated']] as const){
   expect(await work(ids[name],at(1),'09:00','20:00')).toBe(60);
   await restoreHistoricalAttendanceSubmission(b,{employmentId:ids[name],attendanceDate:at(1),requestedOtMinutes:requested,approvedOtMinutes:approved,otApprovalMethod:method,
    reason:'Fictional approved overtime',status:'approved',decidedAt:new Date(`${at(1)}T12:00:00Z`)});
  }
  // The second company closed only the month before last.
  for(const back of [1,2])expect(await work(ids.other,at(back),'09:00','20:00')).toBe(60);
  expect(await work(ids.elsewhere,at(1),'09:00','20:00')).toBe(120);
  await owner.db.transaction(async tx=>{
   await tx.execute(sql`set local session_replication_role='replica'`);
   // What was recorded under settings that no longer apply, and the approver's figure on the day.
   for(const [name,minutes] of [['changed',75],['agreed',45]] as const)await tx.update(schema.attendance).set({otMinutes:minutes}).where(eq(schema.attendance.employmentId,ids[name]));
  });
  const paid=['even','late','early','changed','rest','agreed','measured'].map(name=>ids[name]);
  for(const back of [1,2,3,4])await closeMonth(b,period(back),paid);
  await closeMonth(b,period(2),[ids.other],other.id);

  const before=await attendanceAndPayDigest(),{report,steps}=await checkShift(ctx,shiftId);
  expect(await attendanceAndPayDigest(),'the check writes nothing of attendance, pay or the shift').toEqual(before);
  expect(steps,'every employee with a worked working day on the shift').toBe(9);
  expect(report.months).toEqual([period(3),period(2),period(1)]);
  const row=(name:string)=>{const found=report.rows.find(line=>line.employmentId===ids[name]);return found&&[found.recordedMinutes,found.proposedMinutes,found.differs,found.days];};
  expect(row('even')).toEqual([135,135,false,[]]);
  expect(row('late')).toEqual([180,360,true,[3,2,1].map(back=>({date:at(back),recorded:60,without:120}))]);
  expect(row('early')).toEqual([60,0,true,[{date:at(1),recorded:60,without:0}]]);
  expect(row('changed'),'today\'s settings give 60, not the recorded 75').toEqual([75,60,true,[{date:at(1),recorded:75,without:60,reason:'dayChanged'}]]);
  expect(row('rest')).toEqual([30,30,false,[]]);
  expect(row('agreed'),'the approver\'s figure does not depend on the windows').toEqual([45,45,false,[]]);
  expect(row('measured')).toEqual([60,120,true,[{date:at(1),recorded:60,without:120}]]);
  expect(row('other'),'the month its own company closed').toEqual([60,120,true,[{date:at(2),recorded:60,without:120}]]);
  expect(row('unpaid')).toBeUndefined();expect(row('elsewhere')).toBeUndefined();
  expect(report).toMatchObject({current:true,employees:8,days:3+3+1+1+1+1+1+1,notCompared:0,listed:8,differing:5,open:5,openCompanies:1});
  // `unpaid` is on the shift and on no closed payslip: one of the people, not one of those compared.
  expect(report.companies).toMatchObject([{companyId:other.id,people:1,compared:1,months:[period(2)],asks:'fewMonths',accepted:null},{companyId:b.companyId,people:8,compared:7,months:[period(3),period(2),period(1)],asks:null}]);

  const differing=['late','early','changed','measured','other'].map(name=>ids[name]),from=day(5);
  await expect(endShiftWindows(ctx,{shiftId,comparisonId:report.id,retiredFrom:from})).rejects.toMatchObject({code:'differences'});
  expect(await acceptShiftWindowDifferences(ctx,{shiftId,comparisonId:report.id,employmentIds:differing,reason:' Fictional new rule agreed '})).toEqual({accepted:5});
  await expect(endShiftWindows(ctx,{shiftId,comparisonId:report.id,retiredFrom:from}),'the second company has one closed month').rejects.toMatchObject({code:'companies'});
  expect(await acceptShiftWindowCompanies(ctx,{shiftId,comparisonId:report.id,companyIds:[other.id],reason:'Fictional first payroll month'})).toEqual({accepted:1});
  expect(await endShiftWindows(ctx,{shiftId,comparisonId:report.id,retiredFrom:from})).toEqual({retiredFrom:from});

  // The rows stay, with the date; nothing of attendance or pay moved.
  const {shift_ot_window:_windows,...kept}=before,after=await attendanceAndPayDigest();void _windows;
  expect(after).toMatchObject(kept);
  expect((await shiftOtWindowRows(shiftId)).map(window=>[window.label,window.startTime,window.endTime,window.retiredFrom])).toEqual([['Before','07:00:00','09:00:00',from],['Evening','18:00:00','19:00:00',from]]);
  expect(await shiftWindowRetirementView(ctx,shiftId)).toMatchObject({retiredFrom:from,check:{report:{open:0,rows:expect.arrayContaining([expect.objectContaining({employmentId:ids.late,accepted:'Fictional new rule agreed'})])}}});
  const events=await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,shiftId),sql`${schema.domainEvent.eventType} like 'shift.ot-windows.%'`)).orderBy(asc(schema.domainEvent.occurredAt));
  expect(events.map(event=>event.eventType).sort()).toEqual(['shift.ot-windows.companies-accepted','shift.ot-windows.differences-accepted','shift.ot-windows.retired']);
  // The day before the date counts the windows, the date itself the time past the shift end.
  vi.setSystemTime(new Date(`${day(6)}T12:00:00+08:00`));
  expect(await work(ids.unpaid,day(4),'08:00','19:30'),'60 before the shift and 60 of the evening').toBe(120);
  expect(await work(ids.unpaid,from,'08:00','19:30'),'the 90 past the shift end').toBe(90);
  expect(await attendanceAndPayDigest()).toMatchObject({payroll_batch:before.payroll_batch,payslip:before.payslip,attendance_correction:before.attendance_correction});
 },600_000);

 it('lists a day neither way can work out as not compared, with why, and never as the same',async()=>{
  const shiftId=await shiftWith(),period=(back:number)=>monthBefore(hrDay.today(),back),at=(date:string)=>`${period(1)}-${date}`;
  const finished=await hireOn(shiftId,'Fictional finished'),unfinished=await hireOn(shiftId,'Fictional unfinished');
  expect(await work(finished,at('10'),'09:00','18:45')).toBe(45);
  for(const [employmentId,date] of [[finished,at('11')],[unfinished,at('10')],[unfinished,at('11')]] as const)await checkIn(adminCtx(b),{employmentId,date,time:'09:00'});
  for(const back of [1,2,3])await closeMonth(b,period(back),[finished,unfinished]);
  const {report}=await checkShift(ctx,shiftId),missing=(date:string)=>({date:at(date),recorded:0,without:null,reason:'unfinishedClocking'});
  expect(report).toMatchObject({employees:1,days:1,notCompared:3,listed:2,differing:0,open:0,openCompanies:0});
  expect(report.rows.find(row=>row.employmentId===finished)).toMatchObject({recordedMinutes:45,proposedMinutes:45,differs:false,compared:1,notCompared:1,days:[missing('11')]});
  expect(report.rows.find(row=>row.employmentId===unfinished)).toMatchObject({recordedMinutes:0,proposedMinutes:0,differs:false,compared:0,notCompared:2,days:[missing('10'),missing('11')]});
  expect(report.companies).toMatchObject([{companyId:b.companyId,people:2,compared:1,asks:null}]);
  // It says nothing about the windows, so it does not hold the end date either.
  expect(await endShiftWindows(ctx,{shiftId,comparisonId:report.id,retiredFrom:day(1)})).toEqual({retiredFrom:day(1)});
 },240_000);

 it('counts such a day in no figure of its month',()=>{
  const day=(date:string,recorded:number,without:number|null,reason?:ShiftWindowDay['reason'])=>({date,recorded,without,...(reason?{reason}:{})});
  const same=day('2026-05-04',60,60),differs=day('2026-05-05',60,90),unknown=day('2026-05-06',60,null,'notRecalculated'),out=SHIFT_WINDOW_NOT_COMPARED_REASONS.map((reason,index)=>day(`2026-05-1${index}`,0,null,reason));
  expect(shiftWindowMonth([same,differs,unknown,...out])).toEqual({recordedMinutes:180,proposedMinutes:150,daysCompared:3,daysDiffering:2,daysNotCompared:3,days:[differs,unknown,...out]});
  expect(shiftWindowMonth(out)).toEqual({recordedMinutes:0,proposedMinutes:0,daysCompared:0,daysDiffering:0,daysNotCompared:3,days:out});
 });

 it('names a company that has closed nothing yet, and one that came onto the shift after the check makes it out of date',async()=>{
  const shiftId=await shiftWith(),employmentId=await hireOn(shiftId,'Fictional newcomer');
  expect(await work(employmentId,`${monthBefore(hrDay.today(),1)}-10`,'09:00','20:00')).toBe(60);
  const {report,steps}=await checkShift(ctx,shiftId),end=(comparisonId:string)=>endShiftWindows(ctx,{shiftId,comparisonId,retiredFrom:day(1)});
  expect(steps).toBe(0);
  expect(report).toMatchObject({months:[],current:true,employees:0,days:0,listed:0,differing:0,open:0,rows:[],openCompanies:1});
  expect(report.companies).toMatchObject([{companyId:b.companyId,people:1,compared:0,months:[],asks:'fewMonths',accepted:null}]);
  await expect(end(report.id),'nothing was compared, which is not the same as no difference').rejects.toMatchObject({code:'companies'});
  await acceptShiftWindowCompanies(ctx,{shiftId,comparisonId:report.id,companyIds:[b.companyId],reason:'Fictional new company'});
  // The first employee of another company comes onto the shift.
  const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Later Sdn Bhd'}).returning({id:schema.company.id});
  const [team]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:other.id,name:'Fictional later team'}).returning({id:schema.department.id});
  const later=await hireOn(shiftId,'Fictional later company',{companyId:other.id,departmentId:team.id});
  await expect(end(report.id)).rejects.toMatchObject({code:'changed'});
  await assignDefaultShift(adminCtx(b),{employmentId:later,shiftId:await shiftWith([])});
  expect(await end(report.id)).toEqual({retiredFrom:day(1)});
 },240_000);

 it('counts neither imported payroll history nor a bonus run as a closed month, and asks a reason where no day was compared',async()=>{
  const shiftId=await shiftWith(),period=(back:number)=>monthBefore(hrDay.today(),back),at=(back:number)=>`${period(back)}-10`;
  const company=async(name:string)=>{
   const [{id}]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:`Fictional ${name} Sdn Bhd`}).returning({id:schema.company.id});
   const [team]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:id,name:`Fictional ${name} team`}).returning({id:schema.department.id});
   return {id,worker:await hireOn(shiftId,`Fictional ${name} worker`,{companyId:id,departmentId:team.id})};
  };
  const imported=await company('Imported'),bonus=await company('Bonus'),unpaid=await company('Unpaid'),idle=await company('Idle'),plain=await company('Plain');
  // Everyone but the idle company's worker would have 120 minutes instead of 60 on every day below.
  for(const [{worker},months] of [[imported,[1,2,3]],[bonus,[1]],[unpaid,[1]],[plain,[1,2,3]]] as const)for(const back of months)expect(await work(worker,at(back),'09:00','20:00')).toBe(60);
  for(const back of [1,2,3]){
   await closeMonth(b,period(back),[imported.worker],imported.id,'imported');
   await closeMonth(b,period(back),[],unpaid.id);
   await closeMonth(b,period(back),[idle.worker],idle.id);
   await closeMonth(b,period(back),[plain.worker],plain.id);
  }
  await closeMonth(b,period(1),[bonus.worker],bonus.id,'bonus');
  // The regular run of that month did not pay this worker; the bonus run did, and paid none of their overtime.
  await closeMonth(b,period(1),[unpaid.worker],unpaid.id,'bonus');

  const {report}=await checkShift(ctx,shiftId),three=[period(3),period(2),period(1)];
  expect(new Map(report.companies.map(row=>[row.companyId,[row.months,row.people,row.compared,row.asks]]))).toEqual(new Map([
   [imported.id,[[],1,0,'fewMonths']],[bonus.id,[[],1,0,'fewMonths']],[unpaid.id,[three,1,0,'nothingCompared']],[idle.id,[three,1,0,'nothingCompared']],[plain.id,[three,1,1,null]]]));
  expect(report).toMatchObject({months:three,employees:1,days:3,differing:1,openCompanies:4});
  expect(report.companies.slice(0,4).every(row=>row.asks!==null),'the open ones first').toBe(true);
  const end=()=>endShiftWindows(ctx,{shiftId,comparisonId:report.id,retiredFrom:day(3)}),accept=(...companies:{id:string}[])=>acceptShiftWindowCompanies(ctx,{shiftId,comparisonId:report.id,companyIds:companies.map(row=>row.id),reason:'Fictional reason'});
  await acceptShiftWindowDifferences(ctx,{shiftId,comparisonId:report.id,employmentIds:[plain.worker],reason:'Fictional reason'});
  await expect(accept(plain),'three months and compared days: nothing to accept').rejects.toMatchObject({code:'companyChoice'});
  expect(await accept(imported,bonus)).toEqual({accepted:2});
  await expect(end(),'two companies without a compared day').rejects.toMatchObject({code:'companies'});
  expect(await accept(idle)).toEqual({accepted:1});
  await expect(end()).rejects.toMatchObject({code:'companies'});
  expect(await accept(unpaid)).toEqual({accepted:1});
  expect(await end()).toEqual({retiredFrom:day(3)});
 },480_000);

 it('reads each company over its own closed months: one that last closed a payroll long ago does not widen the others',async()=>{
  const shiftId=await shiftWith(),period=(back:number)=>monthBefore(hrDay.today(),back),at=(back:number)=>`${period(back)}-10`;
  const [old]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Dormant Sdn Bhd'}).returning({id:schema.company.id});
  const [team]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:old.id,name:'Fictional dormant team'}).returning({id:schema.department.id});
  const now=await hireOn(shiftId,'Fictional now'),earlier=await hireOn(shiftId,'Fictional earlier'),dormant=await hireOn(shiftId,'Fictional dormant',{companyId:old.id,departmentId:team.id});
  // Two of them worked twenty months ago, a month the dormant company closed; only the first worked in a month the main company compares.
  expect(await work(now,at(1),'09:00','20:00')).toBe(60);
  for(const employmentId of [earlier,dormant])expect(await work(employmentId,at(20),'09:00','20:00')).toBe(60);
  for(const back of [1,2,3])await closeMonth(b,period(back),[now,earlier]);
  for(const back of [20,21,22])await closeMonth(b,period(back),[dormant],old.id);
  const {report,steps}=await checkShift(ctx,shiftId);
  expect(steps,'the one who worked only outside the months of their own company is not opened').toBe(2);
  expect(report.rows.map(row=>[row.employmentId,row.days.map(entry=>entry.date)]).sort()).toEqual([[now,[at(1)]],[dormant,[at(20)]]].sort());
  expect(new Map(report.companies.map(row=>[row.companyId,[row.months,row.people,row.compared,row.asks]]))).toEqual(new Map([[b.companyId,[[period(3),period(2),period(1)],2,1,null]],[old.id,[[period(22),period(21),period(20)],1,1,null]]]));
 },240_000);

 it('takes a day into the month Payroll paid its overtime in, where overtime and attendance close on different days',async()=>{
  const shiftId=await shiftWith(),employmentId=await hireOn(shiftId,'Fictional cut-off'),period=(back:number)=>monthBefore(hrDay.today(),back);
  // Attendance closes on the 15th and overtime on the 20th, so the 18th is next month's attendance and this month's overtime.
  const cutOff={attendanceCutOffDay:16,overtimeCutOffDay:21};
  await owner.db.insert(schema.companyPayrollConfig).values({tenantId:b.tenantId,companyId:b.companyId,...cutOff}).onConflictDoUpdate({target:schema.companyPayrollConfig.companyId,set:cutOff});
  for(const date of [`${period(4)}-18`,`${period(4)}-21`,`${period(2)}-18`])expect(await work(employmentId,date,'09:00','20:00')).toBe(60);
  for(const back of [1,2,3,4])await closeMonth(b,period(back),[employmentId]);
  const {report}=await checkShift(ctx,shiftId),line=schema.shiftOtWindowComparisonLine;
  expect(report.months).toEqual([period(3),period(2),period(1)]);
  // The 18th of the fourth month back was paid by that month, which is outside the last three.
  expect((await owner.db.select({month:line.month,recorded:line.recordedMinutes,without:line.proposedMinutes}).from(line).where(eq(line.employmentId,employmentId)).orderBy(asc(line.month))))
   .toEqual([{month:`${period(3)}-01`,recorded:60,without:120},{month:`${period(2)}-01`,recorded:60,without:120}]);
  expect(report.rows).toMatchObject([{employmentId,days:[{date:`${period(4)}-21`},{date:`${period(2)}-18`}]}]);
 },240_000);

 it('a shift without employees ends without anybody to accept',async()=>{
  const shiftId=await shiftWith(),{report}=await checkShift(ctx,shiftId);
  expect(report).toMatchObject({employees:0,companies:[],openCompanies:0});
  expect(await endShiftWindows(ctx,{shiftId,comparisonId:report.id,retiredFrom:day(1)})).toEqual({retiredFrom:day(1)});
 },120_000);
});

describe('cd72cebb: days worked out by a Schedule Group\'s own overtime setting',()=>{
 type Rules='own'|'pattern';
 async function clock(employmentId:string,date:string,direction:'in'|'out',time:string){
  const [capture]=await owner.db.insert(schema.attendanceClockCapture).values({tenantId:b.tenantId,employmentId,attendanceDate:date,direction,requestId:randomUUID(),
   commandDigest:'a'.repeat(64),serverRecordedAt:new Date(Date.parse(`${date}T${time}+08:00`))}).returning();
  return (direction==='in'?checkInTx:checkOutTx)(ctx,{employmentId,date,time,clockCaptureId:capture.id,preciseOrder:true});
 }
 /** A shift with the evening window, of a Schedule Group with an Overtime Setting from tomorrow: with its own calculation rules,
  *  or with those of an Overtime Pattern for everyone, as a save or a switch-over (94b2edd0) stores it. Both pay after the shift. */
 async function groupShift(autoMethod:ScheduleOvertimeSetting['autoMethod'],rules:Rules='pattern'){
  const f={b,ctx,day},ruleId=(await ensureStandardRule(ctx)).id,versionId=await rulesPattern(f,{earningId:await overtimeEarning(f),name:'Fictional pattern',rules:PLAIN_RULES});
  if(rules==='own')await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionOne(versionId,{autoMethod})});
  else{
   await saveOvertimePatternAssignment(ctx,{versionId,target:{type:'group',condition:{id:'everyone',type:'constant',value:true}},priority:100,from:day(1),to:null});
   await saveScheduleGroupOvertimeSetting(ctx,{ruleId,setting:{...defaultScheduleOvertimeSetting('auto'),autoMethod},expectedToken:(await scheduleGroupOvertimeSetting(ctx,{ruleId})).token,reason:'Fictional setting'});
  }
  return {versionId,shiftId:await shiftWith([{label:'Evening',startTime:'18:00',endTime:'19:00'}],{ruleId})};
 }
 it.each(['own','pattern'] as const)('are compared through that owner: the recorded calculation against the same day without the windows (%s rules)',async rules=>{
  const {shiftId}=await groupShift('actual',rules);
  const even=await hireOn(shiftId,'Fictional even'),late=await hireOn(shiftId,'Fictional late'),worked=day(2);
  for(const [employmentId,out] of [[even,'18:40:00'],[late,'19:30:00']] as const){await clock(employmentId,worked,'in','09:00:00');await clock(employmentId,worked,'out',out);}
  await closeMonth(b,worked.slice(0,7),[even,late]);
  vi.setSystemTime(new Date(`${day(70)}T12:00:00+08:00`));
  const before=await attendanceAndPayDigest(),{report}=await checkShift(ctx,shiftId);
  expect(await attendanceAndPayDigest()).toEqual(before);
  expect(before.attendance_overtime_calculation.startsWith('0:'),'the days have their own calculation').toBe(false);
  const row=(employmentId:string)=>report.rows.find(line=>line.employmentId===employmentId);
  expect(row(even)).toMatchObject({recordedMinutes:40,proposedMinutes:40,differs:false,days:[]});
  expect(row(late)).toMatchObject({recordedMinutes:60,proposedMinutes:90,differs:true,days:[{date:worked,recorded:60,without:90}]});

  await acceptShiftWindowDifferences(ctx,{shiftId,comparisonId:report.id,employmentIds:[late],reason:'Fictional reason'});
  await acceptShiftWindowCompanies(ctx,{shiftId,comparisonId:report.id,companyIds:[b.companyId],reason:'Fictional first closed month'});
  const from=day(75);await endShiftWindows(ctx,{shiftId,comparisonId:report.id,retiredFrom:from});
  const minutes=async(date:string)=>{await clock(late,date,'in','09:00:00');await clock(late,date,'out','19:30:00');
   const [stored]=await owner.db.select({n:schema.attendanceOvertimeCalculation.payableNumerator}).from(schema.attendanceOvertimeSource)
    .innerJoin(schema.attendanceOvertimeCalculation,eq(schema.attendanceOvertimeCalculation.id,schema.attendanceOvertimeSource.currentCalculationId))
    .where(and(eq(schema.attendanceOvertimeSource.employmentId,late),eq(schema.attendanceOvertimeSource.attendanceDate,date)));return Number(stored?.n);};
  expect(await minutes(day(74))).toBe(60);
  expect(await minutes(from)).toBe(90);
 },600_000);

 it('a day that still waits for its overtime request is not compared, and says so',async()=>{
  await configureAttendanceSubmissionFixtures(b);await participantApprover(b);
  const {shiftId}=await groupShift('intersect'),waiting=await hireOn(shiftId,'Fictional waiting'),none=await hireOn(shiftId,'Fictional without a request'),worked=day(2);
  const [person]=await owner.db.select({id:schema.employment.personId}).from(schema.employment).where(eq(schema.employment.id,waiting));
  const self:SessionContext={...adminCtx(b),userId:await createAppUser(b.tenantId,person.id,'employee'),personId:person.id,roles:['employee']};
  await requestAttendanceCorrection(self,{employmentId:waiting,date:worked,requestedOtMinutes:60,plannedStartTime:'18:00',plannedEndTime:'19:00',reason:'Fictional plan'});
  for(const employmentId of [waiting,none]){await clock(employmentId,worked,'in','09:00:00');await clock(employmentId,worked,'out','19:30:00');}
  await closeMonth(b,worked.slice(0,7),[waiting,none]);
  vi.setSystemTime(new Date(`${day(70)}T12:00:00+08:00`));
  const {report}=await checkShift(ctx,shiftId),row=(employmentId:string)=>report.rows.find(line=>line.employmentId===employmentId);
  expect(row(waiting)).toMatchObject({recordedMinutes:0,proposedMinutes:0,differs:false,compared:0,notCompared:1,days:[{date:worked,recorded:0,without:null,reason:'undecidedRequest'}]});
  expect(row(none),'no request is a known answer: no overtime either way').toMatchObject({recordedMinutes:0,proposedMinutes:0,differs:false,compared:1,notCompared:0,days:[]});
  expect(report).toMatchObject({employees:1,days:1,notCompared:1,listed:2,open:0});
 },600_000);

 it.each([['own',true],['pattern',false]] as const)('a later change of an Overtime Pattern makes the check out of date where the rules come from it (%s rules: still current %s)',async(rules,current)=>{
  const {shiftId,versionId}=await groupShift('actual',rules),employmentId=await hireOn(shiftId,'Fictional reassigned'),{report}=await checkShift(ctx,shiftId);
  await acceptShiftWindowCompanies(ctx,{shiftId,comparisonId:report.id,companyIds:[b.companyId],reason:'Fictional new company'});
  await assignPattern({b,ctx,day},versionId,[employmentId],{priority:200});
  expect(await shiftWindowRetirementView(ctx,shiftId)).toMatchObject({check:{report:{id:report.id,current}}});
  const ending=endShiftWindows(ctx,{shiftId,comparisonId:report.id,retiredFrom:day(3)});
  if(current)expect(await ending).toEqual({retiredFrom:day(3)});
  else await expect(ending).rejects.toMatchObject({code:'changed'});
 },240_000);
});

it('cd72cebb: a company-scoped administrator and an employee of the shift read the windows but never the report',async()=>{
 const shiftId=await shiftWith();await checkShift(ctx,shiftId);
 const scoped:SessionContext={...ctx,grants:[{role:'hr_admin',companyId:b.companyId}]};
 expect(await shiftWindowRetirementView(scoped,shiftId)).toMatchObject({retiredFrom:null,check:null});
 expect(await shiftWindowRetirementView({...ctx,roles:['employee'],grants:[{role:'employee',companyId:b.companyId}]},shiftId)).toBeNull();
 expect(await withTenant(ctx,tx=>tx.select({id:schema.shiftOtWindowComparison.id}).from(schema.shiftOtWindowComparison))).toHaveLength(1);
},120_000);
