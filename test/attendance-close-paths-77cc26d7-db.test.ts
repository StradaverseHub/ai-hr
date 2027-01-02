/** Board 77cc26d7, step 2 — every way attendance is written, on a date HR closed.
 *
 * The write paths are the 27 of the survey for this step (numbers in the titles). Refused paths are run twice with the same call: on the
 * closed date, where nothing of the eight source tables may change, and after the date is open again, where it has to work, so that a
 * refusal for another reason cannot pass. Allowed paths (shift, group, rule, holiday, allowance and payroll settings, leave) leave every
 * stored row as it was while the live reader moves. Last, every trigger refuses a direct write, whoever writes.
 *
 * Covered where their own set-up is: offline clockings (2) in mobile-offline-adjudicator, the nightly overtime job (9) in
 * auto-preplanned-stale-approved-cd72cebb, the missed clock-out card (27) in loop-clock-out-confirm. Enable Exception (19) and rotation (20)
 * can only be saved from tomorrow on, and a date that can be closed is over, so both are allowed changes.
 * May 2026, as in the other tests of this item. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {createHoliday} from '../core/admin';
import {cancelAttendanceApplication,cancelOwnAttendanceCorrection,cancelPlannedOvertime,checkIn,checkOut,decideAttendanceCorrection,requestAttendanceCorrection,requestOwnClockRemoval} from '../core/attendance';
import {clockFingerprint} from '../core/attendance-punch-change';
import {recomputeAttendance} from '../core/attendance-recompute';
import {startRecomputeJob} from '../core/attendance-recompute-job';
import {getScheduleRotation,saveScheduleRotation} from '../core/attendance-rotation';
import {updateAttendanceRuleSection} from '../core/attendance-rule';
import {saveEmploymentHolidayCalendarAssignment} from '../core/holiday-calendar-assignment';
import {reconcileReplacementHolidaysTx} from '../core/holiday-replacements';
import {adminCancelLeave,decideLeave,requestLeave} from '../core/leave';
import {setLeaveApprovalPolicy} from '../core/leave-approval-policy';
import {commitLeaveHistoryImport} from '../core/leave-history-import';
import {createMovementEvent} from '../core/movement';
import {setReportingLine} from '../core/org';
import {addPayrollExclusion} from '../core/payroll-exclusion';
import {markPayrollAfterLeaveApprovalTx} from '../core/payroll-leave';
import {seedPayComponentCatalog} from '../core/pay-components';
import {assignShift,assignShiftBulk,clearRoster,createShift,setEmploymentScheduleGroup,setRestDay,updateShift} from '../core/roster';
import {enqueueRosterAssignJob} from '../core/roster-bulk-job';
import {assignEmployeeShiftDated,removeShiftArrangement} from '../core/shift-arrangement';
import {accrueToil,grantLeaveCredit,reverseLeaveCredit,setToilPolicy} from '../core/toil';
import {clockCommandContext} from '../lib/clock-command-context';
import {pgErrorDetail,pgSqlState} from '../lib/db-error';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addCalendarDays} from '../lib/hr-date-calendar';
import {amendExistingAttendanceApplication,attendanceDayEditor,saveAttendanceDayEdit} from '../packs/attendance/day-adjustment';
import {attendanceCloseHistory,attendancePayResultsTx,createAllowancePolicy,emptyAllowanceRules,overtimeApplicationPreview,submitOvertimeApplication,withdrawOvertimeApplication} from '../packs/attendance/service';
import {ATTENDANCE_TOOLS} from '../packs/attendance/tools';
import {closeAll,entitledCtx,migrateTestDb,owner,setModule} from './harness';
import {closeNow,jobToEnd,lockDates,openDates,personWith,storedRows} from './helpers/attendance-close-fixture';
import {clocked,daysItem,deductionBase,exempted,group,may,minutesItem,present,savedSetting,secondCompany,worker,type Deductions,type Hired} from './helpers/attendance-deduction-fixture';
import {configureAttendanceSubmissionFixtures} from './helpers/attendance-submission-fixture';
import {ticked} from './helpers/overtime-application-fixture';
import {importPunchCsv} from './helpers/punch-import';

/** A Wednesday, its neighbour, and a Saturday the 09:00 to 18:00 shift does not work. */
const DATE=may(6),NEXT=may(7),SATURDAY=may(9),SOURCES=['attendance','attendance_punch','attendance_correction','attendance_day_adjustment','attendance_overtime_source','roster_assignment','employment_shift_arrangement','toil_accrual'] as const;
let f:Deductions,who:Hired,id:string,me:SessionContext;
beforeAll(migrateTestDb);
beforeEach(async()=>{
 f=await deductionBase();await setModule(f.b.tenantId,'toil','active');f.ctx=await entitledCtx(f.b);await configureAttendanceSubmissionFixtures(f.b);
 who=await worker(f,{ruleId:null,name:'Fictional subject'});id=who.employmentId;me=await personWith(f,'employee',[null],who.personId);
},120_000);
afterAll(closeAll);

/** The eight tables a closed date protects, as the database holds them. */
async function sources():Promise<Record<string,unknown[]>>{
 const out:Record<string,unknown[]>={};
 for(const table of SOURCES)out[table]=(await owner.client.unsafe<{value:unknown}[]>(`select to_jsonb(t) as value from ${table} t where tenant_id='${f.b.tenantId}'::uuid order by to_jsonb(t)::text`)).map(row=>row.value);
 return out;
}
const closedRefusal=(date=DATE)=>({name:'AttendanceClosedError',dates:[date],message:expect.stringMatching(/^Attendance is closed for .+ An administrator must unlock it before it can be changed\.$/)});
/** Refused on the closed date without a trace, and done once the date is open. */
async function refusedThenDone(work:()=>Promise<unknown>,refusal:unknown=closedRefusal(),dates:readonly string[]=[DATE]){
 await lockDates(f,id,dates);const before=await sources();
 await expect(work()).rejects.toMatchObject(refusal as Record<string,unknown>);
 expect(await sources()).toEqual(before);
 await openDates(id);await work();
 expect(await sources(),'the same call changes the open date').not.toEqual(before);
}
const correction=async(by:SessionContext,more:Partial<Parameters<typeof requestAttendanceCorrection>[1]>={})=>(await requestAttendanceCorrection(by,{employmentId:id,date:DATE,checkIn:'09:00',checkOut:'18:00',reason:'Fictional missed clocking',...more})).correctionId;
const overtime=(by:SessionContext,more:Partial<Parameters<typeof requestAttendanceCorrection>[1]>={})=>correction(by,{checkIn:undefined,checkOut:undefined,requestedOtMinutes:60,plannedStartTime:'18:00',plannedEndTime:'19:00',requestKind:'self_overtime',...more});
const decide=(correctionId:string,decision:'approved'|'rejected')=>decideAttendanceCorrection(f.ctx,{correctionId,decision,expectedStageIndex:0,...(decision==='rejected'?{rejectReason:'Fictional reason'}:{})});
const statusOf=async(correctionId:string)=>(await owner.db.select({status:s.attendanceCorrection.status}).from(s.attendanceCorrection).where(eq(s.attendanceCorrection.id,correctionId)))[0].status;

describe('77cc26d7 · clockings on a closed date',()=>{
 it('1 · a clock-in',()=>refusedThenDone(()=>checkIn(f.ctx,{employmentId:id,date:DATE,time:'09:00'})),120_000);
 it('1 and 7 · a clock-out, which would also apply the approved overtime of the day',async()=>{
  await clocked(f,id,DATE,'09:00');await decide(await overtime(me),'approved');
  await refusedThenDone(()=>checkOut(f.ctx,{employmentId:id,date:DATE,time:'19:30'}));
 },120_000);
 it('1 · the other dates of the same employee, and the same date of a colleague, are clocked as before',async()=>{
  const colleague=(await worker(f,{ruleId:null,name:'Fictional colleague'})).employmentId;await lockDates(f,id,[DATE]);
  await clocked(f,id,NEXT,'09:00','18:00');await clocked(f,colleague,DATE,'09:00','18:00');
  expect((await owner.db.select({id:s.attendance.id}).from(s.attendance).where(eq(s.attendance.tenantId,f.b.tenantId))).length).toBe(2);
 },120_000);
 it('3 · a clocking file: the lines of the closed date are refused by name and the other lines are imported',async()=>{
  const [{code}]=await owner.db.select({code:s.employment.employeeCode}).from(s.employment).where(eq(s.employment.id,id));await lockDates(f,id,[DATE]);
  const csv=`staff,time\n${code},${DATE} 09:00:00\n${code},${DATE} 18:00:00\n${code},${NEXT} 09:00:00\n${code},${NEXT} 18:00:00`,days=async()=>(await owner.db.select({date:s.attendance.attendanceDate}).from(s.attendance).where(eq(s.attendance.employmentId,id))).map(row=>row.date).sort();
  expect(await importPunchCsv(f.ctx,csv)).toMatchObject({imported:1,punches:2});expect(await days()).toEqual([NEXT]);
  await openDates(id);expect(await importPunchCsv(f.ctx,csv)).toMatchObject({imported:1,punches:2});expect(await days()).toEqual([DATE,NEXT]);
 },120_000);
 it('10 · the employee asks to remove a clocking of their own',async()=>{
  const date=addCalendarDays(todayInKualaLumpur(),-1);await clocked(f,id,date,'08:00','17:00');
  const punches=()=>owner.db.select().from(s.attendancePunch).where(eq(s.attendancePunch.employmentId,id)).orderBy(s.attendancePunch.punchAt,s.attendancePunch.id);
  for(const row of await punches()){const [capture]=await owner.db.insert(s.attendanceClockCapture).values({tenantId:f.b.tenantId,employmentId:id,attendanceDate:date,direction:row.direction,requestId:randomUUID(),serverRecordedAt:new Date(`${date}T${row.punchAt}+08:00`),commandDigest:'a'.repeat(64)}).returning();
   await owner.db.update(s.attendancePunch).set({method:'web',clockCaptureId:capture.id}).where(eq(s.attendancePunch.id,row.id));}
  const rows=await punches(),input={punchId:rows.find(row=>row.direction==='out')!.id,requestId:randomUUID(),baseline:clockFingerprint(rows),reason:'Fictional accident',clockContext:clockCommandContext(f.b.tenantId,me.userId!,id)};
  await refusedThenDone(()=>requestOwnClockRemoval(me,input),closedRefusal(date),[date]);
 },120_000);
});

describe('77cc26d7 · requests for a closed date',()=>{
 it('4 · a correction sent by the employee, and one entered by HR',async()=>{
  await refusedThenDone(()=>correction(me));await refusedThenDone(()=>correction(f.ctx,{date:NEXT}),closedRefusal(NEXT),[NEXT]);
 },120_000);
 it('4 · an overtime request',()=>refusedThenDone(()=>overtime(me)),120_000);
 it.each(['approved','rejected'] as const)('5 · a request that still waits cannot be %s',async decision=>{
  const waiting=await correction(me);await refusedThenDone(()=>decide(waiting,decision));expect(await statusOf(waiting)).toBe(decision);
 },120_000);
 it('5 and 11 · HR changes the times of a waiting request while approving it',async()=>{
  const waiting=await correction(me);
  await refusedThenDone(async()=>{const editor=(await attendanceDayEditor(f.ctx,id,DATE))!;return amendExistingAttendanceApplication(f.ctx,{employmentId:id,date:DATE,correctionId:waiting,baseline:editor.baseline,reason:'Fictional gate log',checkIn:'09:00',checkOut:'18:30',expectedStageIndex:0});});
 },120_000);
 it('8 · the employee withdraws a correction or an overtime plan, and HR cancels a request',async()=>{
  const own=await correction(me);await refusedThenDone(()=>cancelOwnAttendanceCorrection(me,{correctionId:own}));
  const plan=await overtime(me);await refusedThenDone(()=>cancelPlannedOvertime(me,{correctionId:plan}));
  const byHr=await correction(me);await refusedThenDone(()=>cancelAttendanceApplication(f.ctx,{correctionId:byHr,kind:'cancelled',reason:'Fictional reason'}));
 },120_000);
 it('6 · an overtime application for several dates: only the closed date is refused, by name, and nothing of it is saved; withdrawn, the closed one stays',async()=>{
  // Dates ahead, where an application is normally sent. A close itself refuses them; the lock does not ask.
  const first=addCalendarDays(todayInKualaLumpur(),7),monday=addCalendarDays(first,(8-(new Date(first+'T00:00:00Z').getUTCDay()||7))%7),dates=[monday,addCalendarDays(monday,1),addCalendarDays(monday,2)],range={employmentId:id,onBehalf:false,from:dates[0],to:dates[2]},times={start:'18:00',end:'20:00'};
  const sent=await ticked(me,id,dates[0],dates[2],dates,times);await lockDates(f,id,[dates[1]]);const before=await sources();
  const refused=await submitOvertimeApplication(me,{...range,dates:sent,reason:'Fictional reason'});
  expect(refused).toMatchObject({state:'refused',changed:[dates[1]]});expect(await sources()).toEqual(before);
  expect((await overtimeApplicationPreview(me,range))!.map(row=>row.check)).toEqual([{state:'available'},{state:'blocked',reason:'attendanceClosed'},{state:'available'}]);
  const saved=await submitOvertimeApplication(me,{...range,dates:sent.filter(row=>row.date!==dates[1]),reason:'Fictional reason'});if(saved.state!=='submitted')throw Error('The two open dates are saved');
  expect(saved.correctionIds).toHaveLength(2);
  await lockDates(f,id,[dates[0]]);expect(await withdrawOvertimeApplication(me,{applicationId:saved.applicationId})).toEqual({withdrawn:1,kept:1});
  await expect(withdrawOvertimeApplication(me,{applicationId:saved.applicationId})).rejects.toMatchObject(closedRefusal(dates[0]));
  await openDates(id);expect(await withdrawOvertimeApplication(me,{applicationId:saved.applicationId})).toEqual({withdrawn:1,kept:0});
 },180_000);
 it('26 · the AI tools that change attendance are the three services above and nothing else',()=>{
  expect(ATTENDANCE_TOOLS.filter(tool=>tool.effect==='change').map(tool=>tool.owner).sort()).toEqual(['cancelOwnAttendanceCorrection','decideAttendanceCorrection','requestAttendanceCorrection'].map(name=>`packs/attendance/service.ts#${name}`));
 });
});

describe('77cc26d7 · HR changes a closed date',()=>{
 it('11 · the day edit: another shift, and overtime by hand',async()=>{
  await clocked(f,id,DATE,'09:00','19:30');
  const save=async(more:{kind:'schedule';shiftId:string|null;dayKind:'off_day'|'workday'}|{kind:'overtime';rows:{key:string;minutes:number}[]})=>saveAttendanceDayEdit(f.ctx,{employmentId:id,date:DATE,baseline:(await attendanceDayEditor(f.ctx,id,DATE))!.baseline,reason:'Fictional reason',confirmPayrollRecalculation:true,...more} as Parameters<typeof saveAttendanceDayEdit>[1]);
  await refusedThenDone(()=>save({kind:'schedule',shiftId:who.shiftId,dayKind:'off_day'}));
  const rows=(await attendanceDayEditor(f.ctx,id,DATE))!.rows.filter(row=>!row.orphan);
  if(rows.length)await refusedThenDone(()=>save({kind:'overtime',rows:[{key:rows[0].key,minutes:15}]}));
 },120_000);
 it('12 · Recompute Attendance, at once and as a background job: refused with the date as soon as it would change a closed one',async()=>{
  await clocked(f,id,DATE,'09:30','18:00');await updateShift(f.ctx,{shiftId:who.shiftId,name:'Fictional later shift',code:'LATER',startTime:'10:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5]});
  const scope={companyId:f.b.companyId,employmentIds:[id],from:may(1),to:may(31)},message=`Attendance on ${DATE} is closed and cannot be recalculated. An administrator must unlock it first.`;
  await lockDates(f,id,[DATE]);const before=await sources(),{job}=await startRecomputeJob(f.ctx,{...scope,dryRun:false}),end=await jobToEnd(job.id);
  expect(end.state).toBe('failed');expect(end.error).toContain(message);expect(await sources()).toEqual(before);
  await refusedThenDone(()=>recomputeAttendance(f.ctx,{...scope,dryRun:false}),{name:'RecomputeScopeError',message});
  // Changes nothing any more, so a closed date in the range is no obstacle.
  await lockDates(f,id,[DATE]);expect(await recomputeAttendance(f.ctx,{...scope,dryRun:false})).toMatchObject({updated:0});
 },180_000);
 it('15 · the roster: a shift, a rest day, a removed assignment, many at once and the background job',async()=>{
  const other=(await createShift(f.ctx,{code:'OTHER',name:'Fictional other shift',startTime:'10:00',endTime:'19:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5]})).id,at={employmentId:id,shiftDate:DATE};
  const refusal={name:'DutyRosterWriteRefusal',category:'validation',message:expect.stringContaining('Attendance is closed for')};
  await refusedThenDone(()=>assignShift(f.ctx,{...at,shiftId:other}),refusal);
  await refusedThenDone(()=>setRestDay(f.ctx,at),refusal);
  await refusedThenDone(()=>clearRoster(f.ctx,at),refusal);
  await refusedThenDone(()=>assignShiftBulk(f.ctx,{employmentIds:[id],shiftDates:[DATE,NEXT],shiftId:other}),refusal);
  await lockDates(f,id,[DATE]);const before=await sources(),view=await enqueueRosterAssignJob(f.ctx,{companyId:f.b.companyId,employmentIds:[id],shiftDates:[DATE],brush:'rest'}),end=await jobToEnd(view.id);
  const [told]=await owner.client<{text:string}[]>`select concat_ws(' ',j.error,j.errors::text,(select string_agg(x.error,' ') from bulk_job_step x where x.job_id=j.id)) as text from bulk_job j where j.id=${view.id}::uuid`;
  expect(await sources()).toEqual(before);expect(told.text,JSON.stringify(end)).toContain('Attendance is closed for');
 },240_000);
 it('16 · a dated shift that decides a closed date cannot be given or taken away; one from a later date can',async()=>{
  const other=(await createShift(f.ctx,{code:'DATED',name:'Fictional dated shift',startTime:'10:00',endTime:'19:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5]})).id,from=(effectiveFrom:string)=>assignEmployeeShiftDated(f.ctx,{employmentId:id,shiftType:'fixed',shiftId:other,effectiveFrom});
  // An earlier entry, because the only one of an employee can never be removed.
  await assignEmployeeShiftDated(f.ctx,{employmentId:id,shiftType:'fixed',shiftId:who.shiftId,effectiveFrom:'2026-04-01'});
  await refusedThenDone(()=>from(may(4)));
  const [row]=await owner.db.select({id:s.employmentShiftArrangement.id}).from(s.employmentShiftArrangement).where(and(eq(s.employmentShiftArrangement.employmentId,id),eq(s.employmentShiftArrangement.validFrom,may(4))));
  await refusedThenDone(()=>removeShiftArrangement(f.ctx,{employmentId:id,arrangementId:row.id}));
  await lockDates(f,id,[DATE]);await from(NEXT);
 },120_000);
 it('16 · a dated shift saved again as it is writes nothing, and one without an effective date is told to give one after the closed dates',async()=>{
  const other=(await createShift(f.ctx,{code:'DATED2',name:'Fictional second shift',startTime:'10:00',endTime:'19:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5]})).id,save=(shiftId:string,effectiveFrom:string|null,shiftType:'fixed'|'roster'='fixed')=>assignEmployeeShiftDated(f.ctx,{employmentId:id,shiftType,shiftId,effectiveFrom});
  await save(other,may(4));await lockDates(f,id,[DATE,NEXT]);
  const events=async()=>(await owner.db.select({id:s.domainEvent.id}).from(s.domainEvent).where(eq(s.domainEvent.eventType,'employment.shift-arrangement.assigned'))).length,before=await sources(),told=await events();
  // The newest entry as it stands, with its date and without one.
  for(const date of [may(4),null])expect(await save(other,date)).toEqual({id,effectiveFrom:may(4)});
  expect(await sources()).toEqual(before);expect(await events()).toBe(told);
  // Another shift or another kind: without a date it would replace the entry from its own start.
  const needsDate={name:'ShiftNeedsEffectiveDateError',closedUpTo:NEXT,message:'Attendance is closed up to 07-May-2026. Enter an effective date after it for the new shift.'};
  await expect(save(who.shiftId,null)).rejects.toMatchObject(needsDate);await expect(save(other,null,'roster')).rejects.toMatchObject(needsDate);
  await expect(save(who.shiftId,may(4))).rejects.toMatchObject({name:'AttendanceClosedError',dates:[DATE,NEXT]});expect(await sources()).toEqual(before);
  expect(await save(who.shiftId,may(8))).toEqual({id,effectiveFrom:may(8)});
  // Nothing is closed from the newest entry on, so a save without a date replaces it as before.
  expect(await save(other,null)).toEqual({id,effectiveFrom:may(8)});
 },120_000);
 it('24 · a Replacement Credit for the closed date: added by HR, earned from the day, and reversed',async()=>{
  await setToilPolicy(f.ctx,{companyId:f.b.companyId,enabled:true,accrualBasis:'hours_worked',expiryDays:90,onExpiry:'lapse',allowFirstScheduleEligible:false,autoAccrueOnApproval:false,carryForwardAtYearEnd:false,employeeRequestEnabled:true});
  await refusedThenDone(()=>grantLeaveCredit(f.ctx,{employmentId:id,workedDate:SATURDAY,days:1,reason:'Fictional reason'}),closedRefusal(SATURDAY),[SATURDAY]);
  const [credit]=await owner.db.select({id:s.toilAccrual.id}).from(s.toilAccrual).where(eq(s.toilAccrual.employmentId,id));
  await refusedThenDone(()=>reverseLeaveCredit(f.ctx,{accrualId:credit.id,reason:'Fictional reason'}),closedRefusal(SATURDAY),[SATURDAY]);
  const second=may(16);await setRestDay(f.ctx,{employmentId:id,shiftDate:second});await clocked(f,id,second,'09:00','18:00');
  await refusedThenDone(()=>accrueToil(f.ctx,{employmentId:id,workedDate:second}),closedRefusal(second),[second]);
 },180_000);
});

describe('77cc26d7 · changes that stay allowed do not move what was stored',()=>{
 const live=()=>withTenant(f.ctx,async tx=>(await attendancePayResultsTx(tx,f.ctx,{employmentIds:[id],companyIds:[f.b.companyId],payMonths:['2026-05']})).flatMap(result=>result.lines.map(line=>[line.date,line.category,line.quantity])).sort(([a],[b])=>String(a)<String(b)?-1:1));
 it('17, 18, 19, 21, 22, 23 and 25 · shift, group, exception, deduction, holiday, calendar, replacement holiday, allowance, exclusion, transfer and leaving',async()=>{
  const late=await minutesItem(f),days=await daysItem(f),ruleId=await group(f,'Fictional group'),other=await group(f,'Fictional other group');await savedSetting(f,{ruleId,from:may(1),minutes:late,absent:days});
  who=await worker(f,{ruleId,name:'Fictional settled'});id=who.employmentId;await setEmploymentScheduleGroup(f.ctx,{employmentId:id,attendanceRuleId:ruleId});
  await clocked(f,id,may(4),'09:20','18:00');await present(f,id,{except:[may(4),may(8),may(12),may(13)]});
  expect(await closeNow(f.ctx,{companyIds:[f.b.companyId],employmentIds:[id],from:may(1),to:may(31)})).toMatchObject({employees:1,days:31});
  const before=await storedRows(f.b.tenantId),recorded=await sources(),start=await live();
  expect(start).toEqual([[may(4),'late_early','20'],[may(8),'absent','1'],[may(12),'absent','1'],[may(13),'absent','1']]);
  /** Saved without a refusal, and no stored row moved. */
  const unmoved=async(what:string,work:()=>Promise<unknown>)=>{await work();expect(await storedRows(f.b.tenantId),what).toEqual(before);};
  const moves=async(what:string,work:()=>Promise<unknown>,gone:string)=>{const was=await live();await unmoved(what,work);const now=await live();expect(now,`${what}: the live figures do move`).not.toEqual(was);expect(now.some(([date,,quantity])=>date===gone&&Number(quantity)>0),what).toBe(false);};
  await moves('17 · the shift no longer works on Fridays',()=>updateShift(f.ctx,{shiftId:who.shiftId,name:'Fictional four days',code:'FOURDAYS',startTime:'09:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4]}),may(8));
  await moves('21 · a public holiday added for a past date',()=>createHoliday(f.ctx,{country:'MY',holidayDate:may(12),name:'Fictional holiday'}),may(12));
  await unmoved('23 · a public holiday on a Saturday, with its replacement date',async()=>{await createHoliday(f.ctx,{country:'MY',holidayDate:may(16),name:'Fictional Saturday holiday'});await withTenant(f.ctx,tx=>reconcileReplacementHolidaysTx(tx,f.ctx,id));});
  await unmoved('18 · the grace of the group',()=>updateAttendanceRuleSection(f.ctx,{ruleId,section:'attendance',fields:{lateGracePeriodMinutes:3}}));
  await moves('19 · Enable Exception',()=>exempted(f,ruleId,may(1)),may(4));
  await owner.db.insert(s.attendanceRuleShift).values({tenantId:f.b.tenantId,ruleId:other,shiftId:who.shiftId});
  await unmoved('18 · a move to another group',()=>setEmploymentScheduleGroup(f.ctx,{employmentId:id,attendanceRuleId:other}));
  await unmoved('25 · the deduction setting',()=>savedSetting(f,{ruleId,from:may(1),minutes:null,absent:null}));
  await seedPayComponentCatalog(f.ctx);const [component]=await owner.db.select().from(s.payComponent).where(eq(s.payComponent.code,'ATTENDANCE'));
  await unmoved('25 · a new allowance',()=>createAllowancePolicy(f.ctx,{companyId:f.b.companyId,code:'FICTNEW',name:'Fictional new allowance',amount:'10.00',payComponentId:component.id,effectiveFrom:'2026-01-01',method:'monthly',rules:emptyAllowanceRules()}));
  // A public holiday of one state: the employee's own calendar says whether the closed date is one. The day keeps its record and is listed for review.
  await owner.db.insert(s.holiday).values({tenantId:f.b.tenantId,country:'MY',state:'Johor',holidayDate:may(4),name:'Fictional Johor holiday'});
  let review:readonly string[]=[];
  await unmoved('22 · the employee\'s holiday calendar',async()=>{review=(await saveEmploymentHolidayCalendarAssignment(f.ctx,{employmentId:id,startDate:may(1),endDate:may(31),selection:{kind:'state',state:'Johor'}})).reviewDates;});
  expect(review).toContain(may(4));
  // To the end of the month: Payroll refuses one with paid days on both sides.
  await unmoved('25 · a Payroll Exclusion',()=>addPayrollExclusion(f.ctx,{companyId:f.b.companyId,employmentId:id,from:may(20),to:may(31),reason:'Fictional reason'}));
  const next=await secondCompany(f);
  await unmoved('25 · a transfer',()=>createMovementEvent(f.ctx,{employmentId:id,kind:'entityTransfer',effectiveDate:addCalendarDays(todayInKualaLumpur(),1),companyId:next.companyId,departmentId:next.departmentId}));
  await unmoved('25 · leaving',()=>owner.db.update(s.employment).set({terminatedOn:may(28)}).where(eq(s.employment.id,id)));
  expect({...await sources(),roster_assignment:[]},'no recorded day changed either').toEqual({...recorded,roster_assignment:[]});
 },480_000);

 it('20 · a rotation of the Schedule Group, which starts tomorrow at the earliest',async()=>{
  const ruleId=await group(f,'Fictional rotating group');await savedSetting(f,{ruleId,from:may(1),minutes:await minutesItem(f),absent:await daysItem(f)});
  who=await worker(f,{ruleId,name:'Fictional rotating'});id=who.employmentId;await setEmploymentScheduleGroup(f.ctx,{employmentId:id,attendanceRuleId:ruleId});await clocked(f,id,may(4),'09:20','18:00');
  expect(await closeNow(f.ctx,{companyIds:[f.b.companyId],employmentIds:[id],from:may(1),to:may(31)})).toMatchObject({employees:1,days:31});
  const before=await storedRows(f.b.tenantId),recorded=await sources(),today=todayInKualaLumpur(),tomorrow=addCalendarDays(today,1);
  const save=async(from:string)=>saveScheduleRotation(f.ctx,{ruleId,expectedRevision:(await getScheduleRotation(f.ctx,ruleId)).revision,allowedShiftIds:[who.shiftId],cycle:{unit:'day',length:2,effectiveFrom:from,anchorDate:from,days:[{kind:'full',shiftId:who.shiftId},{kind:'off',shiftId:null}]}});
  await expect(save(today)).rejects.toThrow(/tomorrow or later/);expect(await save(tomorrow)).toMatchObject({effectiveFrom:tomorrow});
  expect(await storedRows(f.b.tenantId)).toEqual(before);expect(await sources()).toEqual(recorded);
 },180_000);

 it('13 and 14 · leave approved, imported as taken, or cancelled on a closed date is allowed and noted on each date (D3)',async()=>{
  const boss=await worker(f,{ruleId:null,name:'Fictional manager'}),manager=await personWith(f,'manager',[null],boss.personId);
  await setReportingLine(f.ctx,{subordinateEmploymentId:id,managerEmploymentId:boss.employmentId,lineType:'administrative',validFrom:'2026-01-01'});await setLeaveApprovalPolicy(f.ctx,{companyId:f.b.companyId,levels:['direct_manager']});
  const [type]=await owner.db.insert(s.leaveType).values({tenantId:f.b.tenantId,code:'PAIDX',name:'Fictional paid',paid:true,counting:'working_days',allowNegativeBalance:true,maxNegativeBalance:'30',durations:['full_day']}).returning({id:s.leaveType.id});
  await present(f,id,{except:[DATE,NEXT]});const ask=async(startDate:string,endDate:string)=>(await requestLeave(me,{employmentId:id,leaveTypeId:type.id,startDate,endDate,durationType:'full_day',today:'2026-04-10'})).leaveRequestId;
  const waiting=await ask(DATE,NEXT);
  // Waiting leave does not keep the date open.
  expect(await closeNow(f.ctx,{companyIds:[f.b.companyId],employmentIds:[id],from:DATE,to:DATE})).toMatchObject({employees:1,days:1});
  const before=await storedRows(f.b.tenantId),stored=({attendance_close_event:_events,...rest}:Record<string,unknown[]>)=>rest,entries=async(date:string)=>(await attendanceCloseHistory(f.ctx,{employmentId:id,date})).map(entry=>entry.kind==='leave_changed'?entry.action:entry.kind);
  await decideLeave(manager,{leaveRequestId:waiting,decision:'approved'});
  expect(await entries(DATE)).toEqual(['closed','approval']);expect(await entries(NEXT),'an open date needs no note').toEqual([]);
  // The leave history import tells Payroll, and with it the closed date, through this one function.
  await withTenant(f.ctx,tx=>markPayrollAfterLeaveApprovalTx(tx,waiting,'charged_import'));expect(await entries(DATE)).toEqual(['closed','approval','import']);
  await adminCancelLeave(f.ctx,{leaveRequestId:waiting,reason:'Fictional cancellation'});
  expect(await entries(DATE)).toEqual(['closed','approval','import','cancellation']);expect(stored(await storedRows(f.b.tenantId))).toEqual(stored(before));
  // The manager who decided reads nothing of the close.
  expect(Array.from(await withTenant(manager,tx=>tx.select().from(s.attendanceCloseEvent)))).toEqual([]);
 },240_000);

 it('14 · leave taken before this system is noted on a closed date, also when the opening balances already have it: the day is a day of leave either way',async()=>{
  const ruleId=await group(f,'Fictional history group');await savedSetting(f,{ruleId,from:may(1),absent:await daysItem(f)});who=await worker(f,{ruleId,name:'Fictional history'});id=who.employmentId;
  const [{code}]=await owner.db.select({code:s.employment.employeeCode}).from(s.employment).where(eq(s.employment.id,id));
  await owner.db.insert(s.leaveType).values({tenantId:f.b.tenantId,code:'PAIDH',name:'Fictional taken before',paid:true,counting:'working_days',allowNegativeBalance:true,maxNegativeBalance:'30',durations:['full_day']});
  await present(f,id,{except:[DATE,NEXT]});expect(await closeNow(f.ctx,{companyIds:[f.b.companyId],employmentIds:[id],from:may(1),to:may(31)})).toMatchObject({employees:1,days:31});
  const absent=async()=>(await live()).filter(([,category])=>category==='absent').map(([date])=>date);expect(await absent()).toEqual([DATE,NEXT]);
  const before=await storedRows(f.b.tenantId),entries=async(date:string)=>(await attendanceCloseHistory(f.ctx,{employmentId:id,date})).map(entry=>entry.kind==='leave_changed'?entry.action:entry.kind);
  const taken=(date:string,openingBalancesAreNet:boolean)=>commitLeaveHistoryImport(f.ctx,{openingBalancesAreNet,records:[{employee_no:code!,leave_reference:`FICT/${date}`,leave_code:'PAIDH',entitlement_year:'2026',leave_start_date:date,leave_end_date:date,number_of_day:'1',session:'',entry_date:may(1),submit_date:may(1),approved_date:may(1),remark:''}]});
  const net=await taken(DATE,true);expect(net,JSON.stringify(net.errors)).toMatchObject({imported:1,failed:0});
  expect(await owner.db.select().from(s.leaveLedger).where(and(eq(s.leaveLedger.employmentId,id),eq(s.leaveLedger.entryType,'debit')))).toEqual([]);
  expect(await entries(DATE)).toEqual(['closed','import']);expect(await entries(NEXT)).toEqual(['closed']);
  // The live reader no longer calls the day absent, which is what the note on the stored result is for.
  expect(await absent()).toEqual([NEXT]);
  const charged=await taken(NEXT,false);expect(charged,JSON.stringify(charged.errors)).toMatchObject({imported:1,failed:0});expect(await entries(NEXT)).toEqual(['closed','import']);
  const {attendance_close_event:_was,...first}=before,{attendance_close_event:_is,...last}=await storedRows(f.b.tenantId);expect(last).toEqual(first);
 },240_000);
});

describe('77cc26d7 · the database refuses a direct write, whoever writes and whatever the path',()=>{
 const refused=async(work:Promise<unknown>,state='23514')=>{const error=await work.then(()=>null,(caught:unknown)=>caught);expect(error,'the write was accepted').not.toBeNull();expect([pgSqlState(error),pgErrorDetail(error).constraint]).toEqual([state,'attendance_closed']);};
 type OwnerTx=Parameters<Parameters<typeof owner.db.transaction>[0]>[0];
 /** One new row of each table on a date. A punch belongs to a day row, whatever its date. */
 const newRow=(date:string,attendanceId:string):Record<string,(tx:OwnerTx|typeof owner.db)=>Promise<unknown>>=>{
  const on={tenantId:f.b.tenantId,employmentId:id,attendanceDate:date};
  return {
   attendance:tx=>tx.insert(s.attendance).values({...on,status:'present',dayType:'workday',workedMinutes:540}),
   attendance_punch:tx=>tx.insert(s.attendancePunch).values({...on,attendanceId,punchAt:'09:00',direction:'in'}),
   attendance_correction:tx=>tx.insert(s.attendanceCorrection).values({...on,requestedOtMinutes:30,reason:'Fictional reason',status:'pending'}),
   attendance_day_adjustment:tx=>tx.insert(s.attendanceDayAdjustment).values({...on,shiftId:who.shiftId,dayKind:'workday',reason:'Fictional reason',updatedBy:'fixture'}),
   roster_assignment:tx=>tx.insert(s.rosterAssignment).values({tenantId:on.tenantId,employmentId:id,shiftDate:date,shiftId:who.shiftId,isRestDay:false}),
   toil_accrual:tx=>tx.insert(s.toilAccrual).values({tenantId:on.tenantId,employmentId:id,workedDate:date,dayType:'workday',otMinutes:60,daysCredited:'1.00',accrualBasis:'hours_worked',expiresOn:'2027-12-31',source:'hr_manual_grant'}),
   employment_shift_arrangement:tx=>tx.insert(s.employmentShiftArrangement).values({tenantId:on.tenantId,employmentId:id,shiftType:'fixed',shiftId:who.shiftId,validFrom:date}),
  };
 };
 const dayRow=async(date:string)=>(await owner.db.insert(s.attendance).values({tenantId:f.b.tenantId,employmentId:id,attendanceDate:date,status:'present',dayType:'workday'}).returning({id:s.attendance.id}))[0].id;
 /** A figure of the row, and the column with its date: null where the table itself keeps the date fixed. A dated shift decides every later date too. */
 const TABLES:[table:string,change:string,dateColumn:string|null][]=[['attendance','late_minutes=coalesce(late_minutes,0)+1','attendance_date'],['attendance_punch',"punch_at='09:01'",'attendance_date'],['attendance_correction','requested_ot_minutes=31','attendance_date'],
  ['attendance_day_adjustment',"day_kind='off_day'",null],['roster_assignment','shift_id=null,is_rest_day=true','shift_date'],['toil_accrual',"status='reversed'",'worked_date'],['employment_shift_arrangement','superseded_at=now()',null]];
 it.each(TABLES)('%s: a new row, a change, a delete, and a row moved onto or away from the date',async(table,change,dateColumn)=>{
  const other=await dayRow(may(18)),insert=newRow(DATE,other)[table],of=`where employment_id='${id}'::uuid and ${table==='attendance'?`id<>'${other}'::uuid`:'true'}`,run=(text:string)=>owner.client.unsafe(text);
  await lockDates(f,id,[DATE]);await refused(insert(owner.db));await openDates(id);
  await insert(owner.db);await lockDates(f,id,[DATE]);
  await refused(run(`update ${table} set ${change} ${of}`));await refused(run(`delete from ${table} ${of}`));
  // A statement that leaves the row as it is writes nothing worth refusing.
  await run(`update ${table} set employment_id=employment_id ${of}`);
  if(dateColumn){
   await refused(run(`update ${table} set ${dateColumn}='${may(20)}' ${of}`));await openDates(id);await run(`update ${table} set ${dateColumn}='${may(20)}' ${of}`);
   await lockDates(f,id,[DATE]);await refused(run(`update ${table} set ${dateColumn}='${DATE}' ${of}`));
  }
  await openDates(id);await run(`update ${table} set ${change} ${of}`);await run(`delete from ${table} ${of}`);
 },120_000);
 it('the application\'s own connection with an HR administrator signed in meets the same guard, and every table has its three triggers',async()=>{
  const other=await dayRow(may(18));await lockDates(f,id,[DATE]);
  await refused(withTenant(f.ctx,tx=>newRow(DATE,other).attendance(tx as unknown as OwnerTx)));
  const triggers=await owner.client<{table:string;n:number}[]>`select c.relname as table,count(*)::int as n from pg_trigger g join pg_class c on c.oid=g.tgrelid where g.tgname like 'zz\\_attendance\\_closed\\_%' and g.tgenabled='O' group by 1 order by 1`;
  expect(triggers.map(row=>[row.table,row.n])).toEqual([...SOURCES].sort().map(table=>[table,3]));
 },120_000);
 it('where a clocking was made from is not what a close stores, so it may still be filled in or removed',async()=>{
  const day=await dayRow(DATE);await newRow(DATE,day).attendance_punch(owner.db);await lockDates(f,id,[DATE]);
  await owner.client`update attendance set check_in_lat=3.1,check_in_lng=101.6 where employment_id=${id}::uuid`;await owner.client`update attendance_punch set lat=3.1,lng=101.6 where employment_id=${id}::uuid`;
 },120_000);
 it('at another isolation level the guard cannot know what was closed meanwhile, so the write is refused',async()=>{
  await refused(owner.db.transaction(tx=>newRow(NEXT,'')['attendance'](tx),{isolationLevel:'repeatable read'}),'25001');
 },120_000);
});
