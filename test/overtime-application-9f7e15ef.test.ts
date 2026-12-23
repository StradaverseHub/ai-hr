/** Board 9f7e15ef, stage 2 — several dates in one overtime application, on the database.
 *
 *  - THE TABLE. One read answers every date of the range before anything is sent, with the same number of statements for 1
 *    and for 14 dates and without a lock.
 *  - SUBMIT is all or nothing. Every ticked date is checked again under the employee's keys; when one no longer passes, or the
 *    database refuses one, nothing at all is saved. Two submissions at once give one application.
 *  - EACH DATE stays an overtime request of its own: an application with one date writes the same record the single request
 *    writes, and the phone's payload is accepted as it is.
 * Real services on a real database; only the clock of one overtime setting is restored through the owner connection, as
 * test/overtime-backdate-control-87bd9656.test.ts does. */
import {eq,sql} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant} from '../db/client';
import * as s from '../db/schema';
import {decideAttendanceCorrection,requestAttendanceCorrection} from '../core/attendance';
import {requestOwnOvertimePlanV2} from '../core/mobile-attendance';
import {assignDefaultShift,assignShift,setRestDay} from '../core/roster';
import {ensureStandardRule,overtimeApplicationPreview,saveScheduleGroupOvertimeSetting,scheduleGroupOvertimeSetting,submitOvertimeApplication} from '../packs/attendance/service';
import {defaultScheduleOvertimeSetting} from '../lib/schedule-overtime-setting';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {observeStatements} from './helpers/statement-observer';
import {REASON,actor,applications,applied,apply,corrections,day,reports,requestEvents,shifts,ticked,weekday,worker,workflowRequestOf,type Actor} from './helpers/overtime-application-fixture';

/** Statements of the table for 1 to 14 dates, one transaction. Measured on CI (run 51370891817): 24, whatever the number of dates. */
const PREVIEW_STATEMENTS=26;

let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedAttendanceSubmissionBase();await setModule(b.tenantId,'attendance','active');});

const single=(who:Actor,date:string,start='18:00',end='20:00')=>requestAttendanceCorrection(who.ctx,{employmentId:who.employmentId,date,plannedStartTime:start,plannedEndTime:end,
 requestedOtMinutes:120,reason:REASON,requestKind:'self_overtime'});
const preview=async(who:Actor,from:string,to:string)=>{const rows=await overtimeApplicationPreview(who.ctx,{employmentId:who.employmentId,onBehalf:false,from,to});if(!rows)throw new Error('No table');return rows;};
const states=(rows:Awaited<ReturnType<typeof preview>>)=>rows.map(r=>r.check.state==='available'?'available':r.check.reason);
/** Every table a submission writes to, counted for one employee. */
async function written(employmentId:string){
 const [row]=await owner.db.execute<Record<string,number>>(sql`select
  (select count(*)::int from overtime_application where employment_id=${employmentId}::uuid) applications,
  (select count(*)::int from attendance_correction where employment_id=${employmentId}::uuid) dates,
  (select count(*)::int from attendance_workflow_request w join attendance_correction c on c.id=w.correction_id where c.employment_id=${employmentId}::uuid) workflows,
  (select count(*)::int from attendance_correction_attachment where employment_id=${employmentId}::uuid) files,
  (select count(*)::int from domain_event where subject_employment_id=${employmentId}::uuid and event_type like 'attendance-correction.%') events`);
 return row;
}
const NOTHING={applications:0,dates:0,workflows:0,files:0,events:0};

/** One employee whose fourteen days hold one of everything the table has to tell apart. */
async function mixedFortnight(){
 const kit=await shifts(b),root=adminCtx(b),date=(i:number)=>day(10+i);
 const offDays=weekday(date(4));
 const own=await kit.make('OWN','08:30','17:30',{weeklyPattern:[1,2,3,4,5,6,7].filter(d=>d!==offDays),offPattern:[offDays]});
 const late=await kit.make('LATE','10:30','19:30');
 const me=await worker(b,'Fictional mixed fortnight',own.id);
 await assignShift(root,{employmentId:me.employmentId,shiftDate:date(1),shiftId:late.id});
 await setRestDay(root,{employmentId:me.employmentId,shiftDate:date(2)});
 await owner.db.insert(s.holiday).values({tenantId:b.tenantId,country:'MY',holidayDate:date(3),name:'Fictional holiday'});
 const [leave]=await owner.db.insert(s.leaveRequest).values({tenantId:b.tenantId,employmentId:me.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:date(5),endDate:date(5),days:'1',status:'approved'}).returning();
 await owner.db.insert(s.leaveRequestDate).values({tenantId:b.tenantId,leaveRequestId:leave.id,subjectEmploymentId:me.employmentId,leaveDate:date(5),days:'1',status:'approved'});
 await single(me,date(6));
 const approved=await single(me,date(7));
 await decideAttendanceCorrection(root,{expectedStageIndex:0,correctionId:approved.correctionId,decision:'approved'});
 const [credit]=await owner.db.insert(s.replacementLeaveRequest).values({tenantId:b.tenantId,employmentId:me.employmentId,unit:'day',totalDays:'1',reason:REASON,submittedOn:day(0)}).returning();
 await owner.db.insert(s.replacementLeaveRequestDate).values({tenantId:b.tenantId,requestId:credit.id,subjectEmploymentId:me.employmentId,workedDate:date(8),days:'1.00',workedDayKind:'rest_day'});
 await owner.db.insert(s.toilAccrual).values({tenantId:b.tenantId,employmentId:me.employmentId,workedDate:date(9),dayType:'workday',otMinutes:60,daysCredited:'1.00',accrualBasis:'hours_worked',expiresOn:day(300),source:'hr_manual_grant'});
 return{me,date,late,own,approvedId:approved.correctionId};
}

describe('the table before anything is sent',()=>{
 it('shows every date with its shift, its day type and its answer, and the reason a date cannot be ticked',async()=>{
  const {me,date}=await mixedFortnight();
  const rows=await preview(me,date(0),date(13));
  expect(rows.map(r=>r.date)).toEqual(Array.from({length:14},(_,i)=>date(i)));
  expect(states(rows)).toEqual(['available','available','restDay','holiday','offDay','leave','overtimeWaiting','overtimeApproved','creditRequested','creditGiven','available','offDay','available','available']);
  expect(rows[0]).toMatchObject({kind:'workday',shiftStart:'08:30',shiftEnd:'17:30',onLeave:false,existing:null,backdate:null,payrollClosed:false});
  expect(rows[1]).toMatchObject({kind:'workday',shiftStart:'10:30',shiftEnd:'19:30'});
  expect(rows[1].shiftCode).not.toBe(rows[0].shiftCode);
  expect(rows[2]).toMatchObject({kind:'rest_day'});expect(rows[3]).toMatchObject({kind:'holiday'});expect(rows[4]).toMatchObject({kind:'off_day'});
  expect(rows[5]).toMatchObject({kind:'workday',onLeave:true});
  expect(rows[6].existing).toEqual({start:'18:00',end:'20:00'});
  // The next date: its shift, or the application already filed for it. A rest day, a holiday and leave start nothing.
  expect(rows[0].nextShiftStart).toBe(1440+10*60+30);
  expect([rows[1],rows[2],rows[3],rows[4]].map(r=>r.nextShiftStart)).toEqual([null,null,null,null]);
  expect(rows[5]).toMatchObject({nextShiftStart:1440+510,nextPlanStart:1440+18*60});
  // Nothing was written by looking.
  expect(await applications(me.employmentId)).toEqual([]);
 },60_000);

 it('reads 1, 2 and 14 dates with the same number of statements, and takes no lock',async()=>{
  const {me,date}=await mixedFortnight();
  const look=(to:string)=>observeStatements(()=>preview(me,date(0),to));
  await look(date(13));
  const one=await look(date(0)),two=await look(date(1)),fourteen=await look(date(13));
  console.info('OVERTIME_APPLICATION_PREVIEW '+JSON.stringify({one:one.statements.length,two:two.statements.length,fourteen:fourteen.statements.length,ms:Math.round(fourteen.ms)}));
  expect([one.transactions,two.transactions,fourteen.transactions]).toEqual([1,1,1]);
  expect(two.statements.length).toBe(fourteen.statements.length);
  expect(one.statements.length).toBe(fourteen.statements.length);
  expect(fourteen.statements.length).toBeLessThanOrEqual(PREVIEW_STATEMENTS);
  expect(fourteen.statements.filter(q=>/advisory|for update|for share|lock table/i.test(q.sql)).map(q=>q.sql.slice(0,120))).toEqual([]);
 },60_000);

 it('a date past the backdate limit cannot be ticked and says the earliest date; another request waiting for the date closes it too',async()=>{
  const {me}=await limited(3);
  await requestAttendanceCorrection(me.ctx,{employmentId:me.employmentId,date:day(-1),checkIn:'09:00',checkOut:'18:00',reason:REASON});
  const rows=await preview(me,day(-6),day(1));
  expect(states(rows)).toEqual(['tooLate','tooLate','tooLate','available','available','requestWaiting','available','available']);
  expect(rows[2].backdate).toEqual({limitDays:3,earliestDate:day(-3)});
  expect(rows[3].backdate).toBeNull();
  // Sent anyway: refused by the same answer, with nothing saved for the date that does pass.
  expect(await apply(me,day(-4),day(-3),[day(-4),day(-3)])).toMatchObject({state:'refused',changed:[day(-4)]});
  expect(await applications(me.employmentId)).toEqual([]);
 },60_000);

 it('marks the dates a closed payroll already covers, for the employee and without naming the run',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional closed month',kit.day.id),payPeriod=day(-20).slice(0,7);
  const [period]=await owner.db.insert(s.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period:payPeriod,status:'closed'}).returning();
  const [batch]=await owner.db.insert(s.payrollBatch).values({tenantId:b.tenantId,companyId:b.companyId,payPeriodId:period.id,payPeriod,batchDate:`${payPeriod}-25`,status:'closed'}).returning();
  await owner.db.insert(s.payslip).values({tenantId:b.tenantId,batchId:batch.id,employmentId:me.employmentId,basicSalary:'6000',grossPay:'6400',totalDeductions:'900',netPay:'5500',employerCost:'7100',statutory:{pcb:210,bases:{pcb:6400}}});
  const rows=await preview(me,day(-26),day(-13));
  expect(rows.some(r=>r.payrollClosed)).toBe(true);
  for(const row of rows)expect(row.payrollClosed,row.date).toBe(row.date.slice(0,7)===payPeriod);
  expect(JSON.stringify(rows)).not.toContain(batch.id);
  // A warning only: the date stays available.
  expect(rows.filter(r=>r.payrollClosed).every(r=>r.check.state==='available')).toBe(true);
 },60_000);

 it('nobody reads another employee\'s table: a colleague, a superior without Request On Behalf, or a posted id',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional subject',kit.day.id),other=await worker(b,'Fictional colleague',kit.day.id);
  for(const p of [{employmentId:me.employmentId,onBehalf:false},{employmentId:me.employmentId,onBehalf:true},{employmentId:'not-an-id',onBehalf:false},{employmentId:randomUUID(),onBehalf:true}])
   expect(await overtimeApplicationPreview(other.ctx,{...p,from:day(10),to:day(12)})).toBeNull();
  expect(await overtimeApplicationPreview(me.ctx,{employmentId:me.employmentId,onBehalf:false,from:day(10),to:day(24)}),'15 dates').toBeNull();
 },60_000);
});

/** An employee on the standard Schedule Group whose overtime may be applied for at most `days` days back, in force today. */
async function limited(days:number){
 const root=adminCtx(b),ruleId=(await ensureStandardRule(root)).id,kit=await shifts(b);
 const shift=await kit.make('GROUP','08:30','17:30',{ruleId});
 const me=await worker(b,'Fictional limited worker',shift.id);
 const view=await scheduleGroupOvertimeSetting(root,{ruleId});
 const saved=await saveScheduleGroupOvertimeSetting(root,{ruleId,setting:{...defaultScheduleOvertimeSetting('manual'),backdateControl:true,backdateDays:days},expectedToken:view.token,reason:REASON});
 const revision=saved.revisions.find(row=>row.companyId===b.companyId);if(!revision)throw new Error('Expected a revision for the fixture company');
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`ALTER TABLE attendance_group_policy_revision DISABLE TRIGGER attendance_group_policy_revision_guard`);
  await tx.update(s.attendanceGroupPolicyRevision).set({effectiveFrom:day(-30)}).where(eq(s.attendanceGroupPolicyRevision.id,revision.id));
  await tx.execute(sql`ALTER TABLE attendance_group_policy_revision ENABLE TRIGGER attendance_group_policy_revision_guard`);
 });
 return{me,ruleId};
}

describe('Submit',()=>{
 it('saves each ticked date as its own overtime request under one application, and nothing for the others',async()=>{
  const {me,date}=await mixedFortnight(),before=await corrections(me.employmentId);
  const times=(d:string)=>d===date(1)?{start:'19:30',end:'21:00'}:d===date(12)?{start:'22:00',end:'01:00'}:{start:'17:30',end:'19:30'};
  // A working day, one with another shift, a rest day, a holiday, a day of leave the employee will work, and one into the next day.
  const sent=[0,1,2,3,5,12].map(date);
  const result=await applied(me,date(0),date(13),sent,{remark:'Fictional remark'},times);
  const mine=(await corrections(me.employmentId)).filter(row=>!before.some(old=>old.id===row.id));
  expect(mine.map(row=>row.attendanceDate)).toEqual(sent);
  expect(mine.map(row=>row.id)).toEqual(result.correctionIds);
  expect(new Set(mine.map(row=>row.overtimeApplicationId))).toEqual(new Set([result.applicationId]));
  for(const row of mine)expect(row).toMatchObject({status:'pending',requestKind:'self_overtime',reason:REASON,remark:'Fictional remark',submittedByUserId:null});
  expect(mine.map(row=>[row.plannedStartTime?.slice(0,5),row.plannedEndTime?.slice(0,5),row.requestedOtMinutes])).toEqual([['17:30','19:30',120],['19:30','21:00',90],['17:30','19:30',120],['17:30','19:30',120],['17:30','19:30',120],['22:00','01:00',180]]);
  const [header,...more]=await applications(me.employmentId);
  expect(more).toEqual([]);
  expect(header).toMatchObject({id:result.applicationId,employmentId:me.employmentId,fromDate:date(0),toDate:date(13),reason:REASON,remark:'Fictional remark',submittedByUserId:me.userId,onBehalf:false});
  // Every date has its own route, and its own event that says which application it belongs to.
  for(const row of mine)expect(await workflowRequestOf(row.id)).toMatchObject({currentStage:0});
  const events=(await requestEvents(me.employmentId)).filter(event=>result.correctionIds.includes(event.aggregateId));
  expect(events.map(event=>(event.payload as {overtimeApplication:unknown}).overtimeApplication)).toEqual(sent.map((_,index)=>({id:result.applicationId,index,dates:6,from:date(0),to:date(12),totalMinutes:750})));
  // The dates left out are still as they were.
  expect((await corrections(me.employmentId)).filter(row=>before.some(old=>old.id===row.id))).toEqual(before);
 },60_000);

 it('one date is an application with one date, and its request is the one the single form writes',async()=>{
  const kit=await shifts(b),one=await worker(b,'Fictional one date',kit.day.id),two=await worker(b,'Fictional single request',kit.day.id);
  const result=await applied(one,day(12),day(12),[day(12)],{},{start:'18:00',end:'20:00'});
  await single(two,day(12));
  const [mine]=await corrections(one.employmentId),[theirs]=await corrections(two.employmentId);
  const same=(row:typeof mine)=>{const {id:_id,employmentId:_e,createdAt:_c,overtimeApplicationId:_a,...rest}=row as typeof mine&Record<string,unknown>;return Object.fromEntries(Object.entries(rest).filter(([,value])=>!(value instanceof Date)));};
  expect(same(mine)).toEqual(same(theirs));
  expect(mine.overtimeApplicationId).toBe(result.applicationId);expect(theirs.overtimeApplicationId).toBeNull();
  const [a]=await requestEvents(one.employmentId),[c]=await requestEvents(two.employmentId);
  const {overtimeApplication,...own}=a.payload as Record<string,unknown>;
  expect(overtimeApplication).toMatchObject({dates:1,index:0});
  expect(Object.keys(own).sort()).toEqual(Object.keys(c.payload as object).sort());
  const routeOf=async(id:string)=>{const {stages,templateId,routingVersion}=await workflowRequestOf(id);return{stages,templateId,routingVersion};};
  expect(await routeOf(mine.id)).toEqual(await routeOf(theirs.id));
 },60_000);

 it('one rest day is accepted like the single form accepts it',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional rest day worker',kit.day.id);
  await setRestDay(adminCtx(b),{employmentId:me.employmentId,shiftDate:day(12)});
  await applied(me,day(12),day(12),[day(12)]);
  expect(await corrections(me.employmentId)).toHaveLength(1);
 },60_000);

 it('takes 14 dates and refuses 15 without writing',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional fourteen',kit.day.id),dates=Array.from({length:15},(_,i)=>day(10+i));
  const fifteen=dates.map(date=>({date,start:'17:30',end:'19:30',seen:''}));
  await expect(submitOvertimeApplication(me.ctx,{employmentId:me.employmentId,onBehalf:false,from:dates[0],to:dates[14],dates:fifteen,reason:REASON})).rejects.toThrow('Choose the dates again.');
  expect(await written(me.employmentId)).toEqual(NOTHING);
  const result=await applied(me,dates[0],dates[13],dates.slice(0,14));
  expect(result.correctionIds).toHaveLength(14);
  expect(await written(me.employmentId)).toEqual({applications:1,dates:14,workflows:14,files:0,events:14});
 },60_000);

 it('a shift changed between the check and Submit: nothing is saved and the answer names the date',async()=>{
  const {me,date,late}=await mixedFortnight(),before=await written(me.employmentId);
  const dates=await ticked(me.ctx,me.employmentId,date(0),date(13),[date(0),date(1),date(10)]);
  await assignShift(adminCtx(b),{employmentId:me.employmentId,shiftDate:date(10),shiftId:late.id});
  const result=await submitOvertimeApplication(me.ctx,{employmentId:me.employmentId,onBehalf:false,from:date(0),to:date(13),dates,reason:REASON});
  expect(result).toMatchObject({state:'refused',changed:[date(10)]});
  if(result.state!=='refused')throw new Error('unreachable');
  expect(result.rows).toHaveLength(14);
  expect(result.rows[10]).toMatchObject({date:date(10),shiftStart:'10:30',shiftEnd:'19:30',check:{state:'available'}});
  expect(await written(me.employmentId)).toEqual(before);
  // With what is shown now, the same dates go through.
  expect(await apply(me,date(0),date(13),[date(0),date(1),date(10)])).toMatchObject({state:'submitted'});
 },60_000);

 it('a date that was applied for, credited or given leave in the meantime refuses the whole application',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional overtaken',kit.day.id),all=[day(10),day(11),day(12),day(13)];
  const dates=await ticked(me.ctx,me.employmentId,all[0],all[3],all);
  await single(me,all[1]);
  await owner.db.insert(s.toilAccrual).values({tenantId:b.tenantId,employmentId:me.employmentId,workedDate:all[2],dayType:'workday',otMinutes:60,daysCredited:'1.00',accrualBasis:'hours_worked',expiresOn:day(300),source:'hr_manual_grant'});
  const [leave]=await owner.db.insert(s.leaveRequest).values({tenantId:b.tenantId,employmentId:me.employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:all[3],endDate:all[3],days:'1',status:'approved'}).returning();
  await owner.db.insert(s.leaveRequestDate).values({tenantId:b.tenantId,leaveRequestId:leave.id,subjectEmploymentId:me.employmentId,leaveDate:all[3],days:'1',status:'approved'});
  const before=await written(me.employmentId);
  const result=await submitOvertimeApplication(me.ctx,{employmentId:me.employmentId,onBehalf:false,from:all[0],to:all[3],dates,reason:REASON});
  expect(result).toMatchObject({state:'refused',changed:all.slice(1)});
  if(result.state==='refused')expect(states(result.rows)).toEqual(['available','overtimeWaiting','creditGiven','leave']);
  expect(await written(me.employmentId)).toEqual(before);
 },60_000);

 it('a failure while a later date is written leaves nothing: no application, no date, no route, no file, no event',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional broken date',kit.day.id),all=[day(10),day(11),day(12)];
  await owner.client.unsafe(`create function public.test_9f7e15ef_break() returns trigger language plpgsql as $$ begin if new.attendance_date='${all[2]}' then raise exception 'fictional storage failure'; end if; return new; end $$;
   create trigger test_9f7e15ef_break before insert on public.attendance_correction for each row execute function public.test_9f7e15ef_break();`);
  try{
   await expect(apply(me,all[0],all[2],all,{attachment:{fileName:'fictional.pdf',mimeType:'application/pdf',content:Buffer.from('%PDF-1.4 fictional')}})).rejects.toThrow();
   expect(await written(me.employmentId)).toEqual(NOTHING);
  }finally{await owner.client.unsafe('drop trigger test_9f7e15ef_break on public.attendance_correction; drop function public.test_9f7e15ef_break();');}
  await applied(me,all[0],all[2],all,{attachment:{fileName:'fictional.pdf',mimeType:'application/pdf',content:Buffer.from('%PDF-1.4 fictional')}});
  expect(await written(me.employmentId)).toMatchObject({applications:1,dates:3,files:1});
 },60_000);

 it('two submissions at once give one application; the other is told which dates are taken',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional two tabs',kit.day.id),all=Array.from({length:6},(_,i)=>day(10+i));
  const dates=await ticked(me.ctx,me.employmentId,all[0],all[5],all);
  const send=(part:typeof dates)=>submitOvertimeApplication(me.ctx,{employmentId:me.employmentId,onBehalf:false,from:all[0],to:all[5],dates:part,reason:REASON});
  // The second tab ticked only some of the same dates, so the two do not even start with the same date.
  const results=await Promise.all([send(dates),send(dates.slice(2))]);
  expect(results.map(r=>r.state).sort()).toEqual(['refused','submitted']);
  const saved=results.find(r=>r.state==='submitted')!,refused=results.find(r=>r.state==='refused')!;
  if(saved.state!=='submitted'||refused.state!=='refused')throw new Error('unreachable');
  expect(refused.changed.length).toBe(4);
  expect(await written(me.employmentId)).toMatchObject({applications:1,dates:saved.correctionIds.length});
 },60_000);

 it('an application and a single request for one of its dates at the same time never leave two for that date',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional phone and web',kit.day.id),all=[day(10),day(11),day(12)];
  const dates=await ticked(me.ctx,me.employmentId,all[0],all[2],all);
  const [range,phone]=await Promise.allSettled([submitOvertimeApplication(me.ctx,{employmentId:me.employmentId,onBehalf:false,from:all[0],to:all[2],dates,reason:REASON}),single(me,all[1])]);
  if(range.status!=='fulfilled')throw range.reason;
  expect([range.value.state==='submitted',phone.status==='fulfilled'].filter(Boolean)).toHaveLength(1);
  expect((await corrections(me.employmentId)).filter(row=>row.attendanceDate===all[1])).toHaveLength(1);
  expect(await written(me.employmentId)).toMatchObject(range.value.state==='submitted'?{applications:1,dates:3}:{applications:0,dates:1});
 },60_000);

 it('refuses a changed approval route, a forged employee, a date outside the range and times that are not a window, and writes nothing',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional forged subject',kit.day.id),other=await worker(b,'Fictional forger',kit.day.id),all=[day(10),day(11)];
  const dates=await ticked(me.ctx,me.employmentId,all[0],all[1],all),base={employmentId:me.employmentId,onBehalf:false,from:all[0],to:all[1],dates,reason:REASON};
  await expect(submitOvertimeApplication(me.ctx,{...base,workflowFingerprint:'f'.repeat(64)})).rejects.toThrow();
  await expect(submitOvertimeApplication(other.ctx,base)).rejects.toMatchObject({code:'notAllowed'});
  await expect(submitOvertimeApplication(other.ctx,{...base,onBehalf:true})).rejects.toMatchObject({code:'notAllowed'});
  await expect(submitOvertimeApplication({...me.ctx,userId:undefined},base)).rejects.toThrow();
  for(const bad of [[{...dates[0],date:day(40)}],[dates[1],dates[0]],[dates[0],dates[0]],[],[{...dates[0],end:dates[0].start}],[{...dates[0],end:'25:00'}]])
   await expect(submitOvertimeApplication(me.ctx,{...base,dates:bad})).rejects.toThrow();
  await expect(submitOvertimeApplication(me.ctx,{...base,reason:'   '})).rejects.toThrow();
  await expect(submitOvertimeApplication(me.ctx,{...base,attachment:{fileName:'x.exe',mimeType:'application/x-msdownload',content:Buffer.from('MZ')}})).rejects.toThrow();
  expect(await written(me.employmentId)).toEqual(NOTHING);
 },60_000);

 it('Request On Behalf: every date carries who sent it, and only a person who may file for the employee can',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional filed-for employee',kit.day.id),hr=await actor(b,'Fictional filing HR',{role:'hr_admin',roleCompanyId:b.companyId}),all=[day(10),day(11),day(12)];
  const dates=await ticked(hr.ctx,me.employmentId,all[0],all[2],all,undefined,true);
  const result=await submitOvertimeApplication(hr.ctx,{employmentId:me.employmentId,onBehalf:true,from:all[0],to:all[2],dates,reason:REASON});
  expect(result.state).toBe('submitted');
  const rows=await corrections(me.employmentId);
  expect(rows).toHaveLength(3);
  for(const row of rows)expect(row).toMatchObject({submittedByUserId:hr.userId,submittedByPersonId:hr.personId,submittedByName:'Fictional filing HR'});
  expect((await applications(me.employmentId))[0]).toMatchObject({submittedByUserId:hr.userId,onBehalf:true});
  // HR's own application after it is not stamped: the mark ends with the transaction that set it.
  await assignDefaultShift(adminCtx(b),{employmentId:hr.employmentId,shiftId:kit.day.id});
  await applied(hr,all[0],all[1],all.slice(0,2));
  for(const row of await corrections(hr.employmentId))expect(row.submittedByUserId).toBeNull();
 },60_000);
});

describe('the application row',()=>{
 it('is written once and read by whoever sees the employee; nobody changes, removes or forges it',async()=>{
  const kit=await shifts(b),boss=await actor(b,'Fictional superior',{role:'manager'}),stranger=await actor(b,'Fictional other manager',{role:'manager'}),me=await worker(b,'Fictional applicant',kit.day.id);
  await reports(b,me,boss);
  const {applicationId}=await applied(me,day(10),day(11),[day(10),day(11)]);
  const seen=(who:Actor)=>withTenant(who.ctx,tx=>tx.select({id:s.overtimeApplication.id}).from(s.overtimeApplication));
  expect(await seen(me)).toEqual([{id:applicationId}]);
  expect(await seen(boss)).toEqual([{id:applicationId}]);
  expect(await seen(stranger)).toEqual([]);
  await expect(withTenant(me.ctx,tx=>tx.update(s.overtimeApplication).set({reason:'changed'}).where(eq(s.overtimeApplication.id,applicationId)))).rejects.toThrow();
  await expect(withTenant(me.ctx,tx=>tx.delete(s.overtimeApplication).where(eq(s.overtimeApplication.id,applicationId)))).rejects.toThrow();
  const row={tenantId:b.tenantId,employmentId:me.employmentId,fromDate:day(20),toDate:day(21),reason:REASON,submittedByUserId:me.userId};
  await expect(withTenant(stranger.ctx,tx=>tx.insert(s.overtimeApplication).values({...row,submittedByUserId:stranger.userId}))).rejects.toThrow();
  await expect(withTenant(me.ctx,tx=>tx.insert(s.overtimeApplication).values({...row,submittedByUserId:boss.userId}))).rejects.toThrow();
  await expect(owner.db.insert(s.overtimeApplication).values({...row,toDate:day(34)})).rejects.toThrow();
 },60_000);
 it('a date cannot be filed under another employee\'s application',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional owner of the application',kit.day.id),other=await worker(b,'Fictional other employee',kit.day.id);
  const {applicationId}=await applied(me,day(10),day(11),[day(10),day(11)]);
  const {correctionId}=await single(other,day(10));
  await expect(owner.db.update(s.attendanceCorrection).set({overtimeApplicationId:applicationId}).where(eq(s.attendanceCorrection.id,correctionId))).rejects.toThrow();
 },60_000);
});

describe('the phone sends what it sent before',()=>{
 it('its one-date payload is accepted, writes no application, and the two entry points respect each other',async()=>{
  const kit=await shifts(b),me=await worker(b,'Fictional phone user',kit.day.id);
  const ctx={...me.ctx,grants:[{role:'employee' as const,companyId:b.companyId}]};
  const phone=(date:string)=>requestOwnOvertimePlanV2(ctx,me.employmentId,{requestId:randomUUID(),date,plannedStart:'18:00',plannedEnd:'20:00',reason:REASON});
  expect(await phone(day(10))).toMatchObject({outcome:'submitted',date:day(10),minutes:120});
  expect(await applications(me.employmentId)).toEqual([]);
  expect(states(await preview(me,day(10),day(12)))).toEqual(['overtimeWaiting','available','available']);
  await applied(me,day(10),day(12),[day(11),day(12)]);
  expect(await phone(day(11))).toMatchObject({outcome:'refused'});
  expect(await corrections(me.employmentId)).toHaveLength(3);
 },60_000);
});
