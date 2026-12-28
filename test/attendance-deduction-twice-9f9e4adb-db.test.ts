/** Board 9f9e4adb — nobody is charged twice: every row of the approved table, and the rows together on one day.
 *
 * Fictional people on 09:00 to 18:00 without a break, so a half day is 270 minutes and a morning off ends at 13:30. The minutes
 * item pays RM 0.50 a minute, the days item RM 100.00 a day. "Paid as a colleague" compares the net pay with somebody who has the
 * same attendance, leave and pay and no setting at all: the difference must be the lines and nothing else. */
import {eq,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {ensureStandardRule} from '../core/attendance-rule';
import * as s from '../db/schema';
import {assignPolicy,closeBatch,createPolicy,generatePayslips} from '../packs/payroll/service';
import {closeAll,migrateTestDb,owner} from './harness';
import {again,approvedLeave,clocked,dayRow,daysItem,deductionBase,exempted,group,lines,may,minutesItem,openRun,present,processed,savedSetting,sen,slip,worker,type Deductions,type Worker} from './helpers/attendance-deduction-fixture';
import {PLAIN_RULES,assignPattern,clock,insertRevision,moveTo,overtimeEarning,rulesPattern,storedDay,versionTwo,type FixtureOvertime,type FixtureScope} from './helpers/overtime-rules-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {configureAttendanceSubmissionFixtures} from './helpers/attendance-submission-fixture';
import {participantApprover} from './helpers/auto-preplanned-fixture';
import {approveBy,payEveryoneElse,requestOvertime} from './helpers/auto-preplanned-journey';

let f:Deductions,late:string,days:string,plain:string,ruleId:string;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{f=await deductionBase();late=await minutesItem(f);days=await daysItem(f);plain=await group(f,'Fictional group without a setting');
 ruleId=await group(f,'Fictional group with both');await savedSetting(f,{ruleId,from:may(1),minutes:late,absent:days});},120_000);

/** The employee with the setting, and a colleague without one, given the same month. */
async function pair(name:string,month:(employmentId:string)=>Promise<unknown>,over:Partial<Worker>={}){
 const own=(await worker(f,{ruleId,name,...over})).employmentId,colleague=(await worker(f,{ruleId:plain,name:name+' colleague',...over})).employmentId;
 for(const id of [own,colleague])await month(id);return {own,colleague};
}
const less=async(run:string,p:{own:string;colleague:string})=>sen((await slip(run,p.colleague)).netPay)-sen((await slip(run,p.own)).netPay);
const facts=async(id:string)=>(await lines(id)).map(line=>[line.kind,line.quantity,line.days]);
/** A payroll policy that already deducts absence days. */
async function byPolicy(employmentId:string){
 const {id}=await createPolicy(f.ctx,{companyId:f.b.companyId,name:'Fictional absence policy '+employmentId.slice(0,8),policyType:'monthly',config:{leave:{deductAbsentDays:true}}});await assignPolicy(f.ctx,{employmentId,policyId:id});
}

describe('9f9e4adb · approved leave on the day',()=>{
 it('a morning off: only the minutes after 13:30 are deducted',async()=>{
  const p=await pair('Fictional morning off',async id=>{await approvedLeave(f,id,{from:may(4),type:'half_day_am'});await clocked(f,id,may(4),'13:50','18:00');await present(f,id,{except:[may(4)]});});
  const run=await processed(f);
  expect(await facts(p.own)).toEqual([['late_early','20.00',[[may(4),20]]]]);expect(await less(run,p)).toBe(1000);
  expect(await dayRow(p.own,may(4))).toMatchObject({leaveMinutes:270,leaveSession:'AM',counted:20});
 },120_000);

 it('an afternoon off: leaving at 13:10 is 20 minutes early, and the morning still counts',async()=>{
  const p=await pair('Fictional afternoon off',async id=>{await approvedLeave(f,id,{from:may(4),type:'half_day_pm'});await clocked(f,id,may(4),'09:05','13:10');await present(f,id,{except:[may(4)]});});
  const run=await processed(f);
  expect(await facts(p.own)).toEqual([['late_early','25.00',[[may(4),25]]]]);expect(await less(run,p)).toBe(1250);
 },120_000);

 it('no minute of a half that is leave: leaving before a morning off has ended, or coming after an afternoon off has started, counts the other half only',async()=>{
  const p=await pair('Fictional clocked in the leave',async id=>{
   await approvedLeave(f,id,{from:may(4),type:'half_day_am'});await clocked(f,id,may(4),'09:00','12:00');await approvedLeave(f,id,{from:may(5),type:'half_day_pm'});await clocked(f,id,may(5),'14:00','18:00');
   // Late and early on the half that was worked: 13:50 to 17:40, and 09:20 to 13:10.
   await approvedLeave(f,id,{from:may(6),type:'half_day_am'});await clocked(f,id,may(6),'13:50','17:40');await approvedLeave(f,id,{from:may(7),type:'half_day_pm'});await clocked(f,id,may(7),'09:20','13:10');
   await present(f,id,{except:[may(4),may(5),may(6),may(7)]});});
  const run=await processed(f);
  expect(await facts(p.own)).toEqual([['late_early','620.00',[[may(4),270],[may(5),270],[may(6),40],[may(7),40]]]]);expect(await less(run,p)).toBe(31_000);
  expect(await dayRow(p.own,may(4))).toMatchObject({lateInMinutes:0,earlyOutMinutes:360,leaveMinutes:90,leaveSession:'AM',counted:270});
  expect(await dayRow(p.own,may(5))).toMatchObject({lateInMinutes:300,earlyOutMinutes:0,leaveMinutes:30,leaveSession:'PM',counted:270});
 },180_000);

 it('the same on a shift with a break, with a flexible break and at night, and with Late In Only and Early Out Only',async()=>{
  const both=await group(f,'Fictional minutes only'),lateOnly=await group(f,'Fictional late only'),earlyOnly=await group(f,'Fictional early only');
  await savedSetting(f,{ruleId:both,from:may(1),minutes:late});await savedSetting(f,{ruleId:lateOnly,from:may(1),minutes:late,method:'late_in'});await savedSetting(f,{ruleId:earlyOnly,from:may(1),minutes:late,method:'early_out'});
  /** A morning off on the 4th that they left early, and an afternoon off on the 5th that they came late for. */
  const halves=async(name:string,ruleId:string,shift:Worker['shift'],morning:[string,string],afternoon:[string,string])=>{const id=(await worker(f,{ruleId,name,shift})).employmentId;
   await approvedLeave(f,id,{from:may(4),type:'half_day_am'});await clocked(f,id,may(4),...morning);await approvedLeave(f,id,{from:may(5),type:'half_day_pm'});await clocked(f,id,may(5),...afternoon);return id;};
  const placed=await halves('Fictional placed break',both,{breakMinutes:60,breakPeriods:[{start:'13:00',end:'14:00'}]},['09:00','12:00'],['14:30','18:00']);
  const flexible=await halves('Fictional flexible break',both,{breakMinutes:60,flexibleBreakEnabled:true,flexibleBreakMinutes:60},['09:00','12:00'],['14:30','18:00']);
  const night=await halves('Fictional night halves',both,{startTime:'22:00',endTime:'06:00',breakMinutes:60,breakPeriods:[{start:'02:00',end:'03:00'}]},['22:00','23:30'],['03:20','06:00']);
  const [byLate,byEarly]=[await halves('Fictional late only',lateOnly,{},['09:00','12:00'],['14:00','18:00']),await halves('Fictional early only',earlyOnly,{},['09:00','12:00'],['14:00','18:00'])];
  await processed(f);
  // 240 working minutes in each half, and the break lies between them.
  for(const id of [placed,flexible])expect(await facts(id)).toEqual([['late_early','480.00',[[may(4),240],[may(5),240]]]]);
  // The first half ends at 01:30. From there to 06:00 is 270 minutes with the break in it, as attendance counts it; from 22:00 to 01:30 is 210.
  expect(await facts(night)).toEqual([['late_early','480.00',[[may(4),270],[may(5),210]]]]);
  expect(await facts(byLate)).toEqual([['late_early','270.00',[[may(5),270]]]]);expect(await facts(byEarly)).toEqual([['late_early','270.00',[[may(4),270]]]]);
 },180_000);

 it('hourly leave larger than the late minutes: nothing; smaller: the rest',async()=>{
  const covered=await pair('Fictional hourly covered',async id=>{await approvedLeave(f,id,{from:may(4),type:'hourly',fromTime:'09:00',toTime:'11:00',hours:'2'});await clocked(f,id,may(4),'09:45','18:00');await present(f,id,{except:[may(4)]});});
  const partly=await pair('Fictional hourly partly',async id=>{await approvedLeave(f,id,{from:may(4),type:'hourly',fromTime:'09:00',toTime:'09:30',hours:'0.5'});await clocked(f,id,may(4),'09:45','18:00');await present(f,id,{except:[may(4)]});});
  const run=await processed(f);
  expect(await facts(covered.own)).toEqual([]);expect(await less(run,covered)).toBe(0);
  expect(await facts(partly.own)).toEqual([['late_early','15.00',[[may(4),15]]]]);expect(await less(run,partly)).toBe(750);
 },120_000);

 it('a full day of leave on which the employee clocked: nothing',async()=>{
  const p=await pair('Fictional full day',async id=>{await approvedLeave(f,id,{from:may(4),type:'full_day'});await clocked(f,id,may(4),'10:00','15:00');await present(f,id,{except:[may(4)]});});
  const run=await processed(f);expect(await facts(p.own)).toEqual([]);expect(await less(run,p)).toBe(0);
 },120_000);

 it('a half working day: leave of a half or of the whole day covers all of it, however it was charged, and hourly leave its hours',async()=>{
  // Saturdays from 09:00 to 13:30. A whole day of leave there is charged 0.5, or 1 where the leave type says so (c3d7050f).
  const saturday={shift:{halfPattern:[6]}};
  const clockedIn=await pair('Fictional Saturday on leave',async id=>{
   await approvedLeave(f,id,{from:may(2),type:'half_day_am'});await clocked(f,id,may(2),'09:40','12:00');
   await approvedLeave(f,id,{from:may(9),type:'half_day_pm'});await clocked(f,id,may(9),'10:00','13:30');
   await approvedLeave(f,id,{from:may(16),type:'full_day',days:'0.5',halfShiftFull:false});await clocked(f,id,may(16),'10:00','12:00');
   await approvedLeave(f,id,{from:may(23),type:'full_day',days:'1',halfShiftFull:true});await clocked(f,id,may(23),'10:00','12:00');
   await clocked(f,id,may(30),'09:20','13:20');await present(f,id);},saturday);
  const away=await pair('Fictional Saturday away',async id=>{
   await approvedLeave(f,id,{from:may(9),type:'half_day_am'});await approvedLeave(f,id,{from:may(16),type:'full_day',days:'0.5',halfShiftFull:false});
   await approvedLeave(f,id,{from:may(23),type:'full_day',days:'1',halfShiftFull:true});
   await approvedLeave(f,id,{from:may(30),type:'hourly',fromTime:'09:00',toTime:'10:00',hours:'1'});await clocked(f,id,may(30),'10:00','12:30');await present(f,id);},saturday);
  const run=await processed(f);
  // Only the 30th has no leave: 20 late and 10 early.
  expect(await facts(clockedIn.own)).toEqual([['late_early','30.00',[[may(2),0],[may(9),0],[may(16),0],[may(23),0],[may(30),30]]]]);expect(await less(run,clockedIn)).toBe(1500);
  expect(await dayRow(clockedIn.own,may(2))).toMatchObject({lateInMinutes:40,earlyOutMinutes:90,leaveMinutes:130,leaveSession:'AM'});
  // The 2nd has neither clocking nor leave: one absent day, also on a half working day. On the 30th the hour covers coming at 10:00, not leaving at 12:30.
  expect(await facts(away.own)).toEqual([['absent','1.00',[[may(2),1]]],['late_early','60.00',[[may(30),60]]]]);expect(await less(run,away)).toBe(13_000);
 },180_000);

 it('unpaid leave is charged by payroll once: no Absent line, and no late minutes of the half that is leave',async()=>{
  const p=await pair('Fictional unpaid',async id=>{
   await approvedLeave(f,id,{from:may(4),type:'full_day',paid:false});await approvedLeave(f,id,{from:may(5),type:'half_day_am',paid:false});
   await clocked(f,id,may(5),'13:40','18:00');await present(f,id,{except:[may(4),may(5),may(6)]});});
  const worked=(await worker(f,{ruleId:plain,name:'Fictional all month'})).employmentId;await present(f,worked);
  const run=await processed(f);
  // The 6th has no clocking and no leave: that one day is Absent.
  expect(await facts(p.own)).toEqual([['absent','1.00',[[may(6),1]]],['late_early','10.00',[[may(5),10]]]]);
  expect(await less(run,p)).toBe(10_500);
  // Payroll's own unpaid leave is on both payslips: the colleague, who has no lines, is paid less than somebody who worked all month.
  expect(sen((await slip(run,worked)).netPay)).toBeGreaterThan(sen((await slip(run,p.colleague)).netPay));
 },180_000);
});

describe('9f9e4adb · who gets no line',()=>{
 it('an employee the group exempts: neither late, early nor absent, from the day the exception starts',async()=>{
  const month=async(id:string)=>{await clocked(f,id,may(4),'09:15','18:00');await clocked(f,id,may(19),'09:30','17:00');await present(f,id,{except:[may(4),may(5),may(19),may(20)]});};
  const p=await pair('Fictional exempted',month);await exempted(f,ruleId,may(18));
  const run=await processed(f);
  expect(await facts(p.own)).toEqual([['absent','1.00',[[may(5),1]]],['late_early','15.00',[[may(4),15],[may(19),0]]]]);expect(await less(run,p)).toBe(10_750);
  expect(await dayRow(p.own,may(19))).toMatchObject({exempted:true,counted:0,lateInMinutes:30,earlyOutMinutes:60});
 },120_000);

 it('a Payroll Policy that already deducts absence days continues, and no Absent line is added; late minutes still count',async()=>{
  const p=await pair('Fictional policy',async id=>{await byPolicy(id);await clocked(f,id,may(4),'09:15','18:00');await present(f,id,{except:[may(4),may(5)]});});
  const free=await pair('Fictional policy, nobody absent',async id=>{await present(f,id);});
  const run=await processed(f);
  expect(await facts(p.own)).toEqual([['late_early','15.00',[[may(4),15]]]]);expect(await less(run,p)).toBe(750);
  // The policy did charge the day: the colleague under it is paid less than somebody who was there.
  expect(sen((await slip(run,free.colleague)).netPay)).toBeGreaterThan(sen((await slip(run,p.colleague)).netPay));
 },180_000);

 it('paid by the hour: no line at all. Paid by the day: no Absent line, and late minutes count',async()=>{
  const month=async(id:string)=>{await clocked(f,id,may(4),'09:15','18:00');await present(f,id,{except:[may(4),may(5)]});};
  const hourly=await pair('Fictional hourly paid',month,{payMode:'hourly'}),daily=await pair('Fictional daily paid',month,{payMode:'daily'});
  const run=await processed(f);
  expect(await facts(hourly.own)).toEqual([]);expect(await less(run,hourly)).toBe(0);
  expect(await facts(daily.own)).toEqual([['late_early','15.00',[[may(4),15]]]]);expect(await less(run,daily)).toBe(750);
 },180_000);

 it('nobody outside the group, and everybody without a group through the Standard group',async()=>{
  const {id:standardId}=await ensureStandardRule(f.ctx);
  const none=(await worker(f,{ruleId:null,name:'Fictional without a group'})).employmentId,other=(await worker(f,{ruleId:plain,name:'Fictional other group'})).employmentId;
  await savedSetting(f,{ruleId:standardId,from:may(1),minutes:late});
  for(const id of [none,other])await clocked(f,id,may(4),'09:15','18:00');
  await processed(f);expect(await facts(none)).toEqual([['late_early','15.00',[[may(4),15]]]]);expect(await facts(other)).toEqual([]);
 },120_000);
});

describe('9f9e4adb · the same charge from two places',()=>{
 it('a line HR entered for the same day is not read and not changed',async()=>{
  const p=await pair('Fictional manual',async id=>{await clocked(f,id,may(4),'09:15','18:00');await present(f,id,{except:[may(4)]});}),run=await openRun(f);
  await generatePayslips(f.ctx,{batchId:run});for(let time=0;time<2;time++)await again(f,run,[p.own,p.colleague]);
  expect(await facts(p.own)).toEqual([['late_early','15.00',[[may(4),15]]]]);expect(await less(run,p)).toBe(750);
 },120_000);

 it('leave approved for a day that closed payroll charged as Absent leaves that payroll as it was, and the next month does not charge it again',async()=>{
  const p=await pair('Fictional later leave',async id=>{await present(f,id,{except:[may(5)]});await present(f,id,{from:'2026-06-01',to:'2026-06-30'});});
  const run=await processed(f);await closeBatch(f.ctx,{batchId:run});const before=await facts(p.own);
  await approvedLeave(f,p.own,{from:may(5),type:'full_day'});
  const next=await processed(f,{period:'2026-06'});
  expect(before).toEqual([['absent','1.00',[[may(5),1]]]]);expect(await facts(p.own)).toEqual(before);expect(await less(next,p)).toBe(0);
 },180_000);
});

describe('9f9e4adb · late minutes already taken from overtime',()=>{
 // Overtime Patterns cannot start in the past, so these days lie just ahead of a clock that this file moves.
 const hrDay=createPinnedHrDay(),day=hrDay.day;let scope:FixtureScope;
 afterEach(()=>hrDay.release());
 async function offsetGroup(offsetLateness:boolean,overtime:FixtureOvertime={}){
  hrDay.pin();f=await deductionBase();scope={b:f.b,ctx:f.ctx,day};late=await minutesItem(f);ruleId=await group(f,'Fictional offset group');
  await insertRevision(scope,{ruleId,ordinal:1,effectiveFrom:day(1),policy:versionTwo(overtime)});await savedSetting(f,{ruleId,from:day(1),minutes:late});
  const versionId=await rulesPattern(scope,{earningId:await overtimeEarning(scope),name:'Fictional offset pattern',rules:{...PLAIN_RULES,offsetLateness}});
  const at=[1,2,3].map(day).find(date=>[1,2,3,4,5].includes(new Date(date+'T00:00:00Z').getUTCDay()))!;
  return {versionId,at,after:async()=>moveTo(scope,4)};
 }
 async function clockedDay(versionId:string,name:string,at:string,inAt:string,out:string,leave?:'half_day_am'){
  const id=(await worker(f,{ruleId,name,shift:{weeklyPattern:[1,2,3,4,5,6,7]}})).employmentId;await assignPattern(scope,versionId,[id]);
  if(leave)await approvedLeave(f,id,{from:at,type:leave});
  await clock(scope,id,at,'in',inAt);await clock(scope,id,at,'out',out);return id;
 }

 it('are not deducted again: all of them, part of them, and the ones a morning off leaves',async()=>{
  const {versionId,at,after}=await offsetGroup(true);
  // 23 minutes late and 40 of overtime: overtime took all 23. 23 late and 10 of overtime: it took 10, and 13 are left.
  const all=await clockedDay(versionId,'Fictional offset whole',at,'09:23:00','18:40:00'),part=await clockedDay(versionId,'Fictional offset part',at,'09:23:00','18:10:00');
  expect((await storedDay(scope,all,at,day(9))).result.minutes).toBe('17');
  // A morning off to 13:30, in at 13:50, and 5 minutes of overtime. Leave covers 270, overtime took 5 of the 20 that are left.
  const both=await clockedDay(versionId,'Fictional offset and leave',at,'13:50:00','18:05:00','half_day_am');
  await after();await processed(f,{period:at.slice(0,7)});
  expect(await facts(all)).toEqual([]);expect(await facts(part)).toEqual([['late_early','13.00',[[at,13]]]]);
  expect(await dayRow(part,at)).toMatchObject({lateInMinutes:23,overtimeOffsetMinutes:10,counted:13});
  expect(await facts(both)).toEqual([['late_early','15.00',[[at,15]]]]);
  expect(await dayRow(both,at)).toMatchObject({lateInMinutes:290,leaveMinutes:270,leaveSession:'AM',overtimeOffsetMinutes:5,counted:15});
 },240_000);

 /** Requests as they stand in the table after the day was counted; the triggers that ask who sends them are off. */
 const stored=(work:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<unknown>)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role = replica`);await work(tx);});
 const ask=(employmentId:string,at:string,status:'pending'|'rejected')=>stored(tx=>tx.insert(s.attendanceCorrection).values({tenantId:f.b.tenantId,employmentId,attendanceDate:at,requestedOtMinutes:40,reason:'Fictional overtime',status}));

 it.each(['intersect','preApproved'] as const)('%s: stop the payroll while a request for that overtime waits: it may still take them. A day without a request, or with a rejected one, is deducted in full',async autoMethod=>{
  const {versionId,at,after}=await offsetGroup(true,{autoMethod});
  const waits=await clockedDay(versionId,'Fictional waiting request',at,'09:23:00','18:40:00'),rejected=await clockedDay(versionId,'Fictional rejected request',at,'09:23:00','18:40:00'),never=await clockedDay(versionId,'Fictional no request',at,'09:23:00','18:40:00');
  await ask(waits,at,'pending');await ask(rejected,at,'rejected');await after();const run=await openRun(f,{period:at.slice(0,7)});
  await expect(generatePayslips(f.ctx,{batchId:run})).rejects.toMatchObject({refusal:{reason:'overtimeUnsettled',date:at,employee:expect.stringContaining('Fictional waiting request') as string}});
  for(const id of [waits,rejected,never])expect(await facts(id)).toEqual([]);
  // The employee withdraws the request, so there is no overtime to take late minutes from.
  await stored(tx=>tx.delete(s.attendanceCorrection).where(eq(s.attendanceCorrection.employmentId,waits)));await generatePayslips(f.ctx,{batchId:run});
  for(const id of [waits,rejected,never])expect(await facts(id)).toEqual([['late_early','23.00',[[at,23]]]]);
 },240_000);

 it('a request that waits stops nothing where no request decides them: overtime by Actual Hours took them, and Manual takes none',async()=>{
  const byClock=await offsetGroup(true),actual=await clockedDay(byClock.versionId,'Fictional actual hours',byClock.at,'09:23:00','18:40:00');
  await ask(actual,byClock.at,'pending');await byClock.after();await processed(f,{period:byClock.at.slice(0,7)});expect(await facts(actual)).toEqual([]);
  // Manual is stored as overtime that is not counted at all (scheduleOvertimeSettingPolicy).
  hrDay.release();const manual=await offsetGroup(true,{enabled:false,approval:'manual'}),byHand=await clockedDay(manual.versionId,'Fictional manual',manual.at,'09:23:00','18:40:00');
  await ask(byHand,manual.at,'pending');await manual.after();await processed(f,{period:manual.at.slice(0,7)});expect(await facts(byHand)).toEqual([['late_early','23.00',[[manual.at,23]]]]);
 },240_000);

 it('filed, approved and counted by the services: nothing is deducted for the late minutes the approved overtime took',async()=>{
  const {versionId,at,after}=await offsetGroup(true,{autoMethod:'intersect'});await configureAttendanceSubmissionFixtures(f.b);const approver=await participantApprover(f.b);
  const who=await worker(f,{ruleId,name:'Fictional approved overtime',shift:{weeklyPattern:[1,2,3,4,5,6,7]}});await assignPattern(scope,versionId,[who.employmentId]);
  const correctionId=await requestOvertime(f.b,who,at);
  await clock(scope,who.employmentId,at,'in','09:23:00');await clock(scope,who.employmentId,at,'out','18:40:00');await payEveryoneElse(f.b,f.ctx);await after();
  // The day was counted while the request waited, so its overtime calculation is refused, and so is the payroll.
  const run=await openRun(f,{period:at.slice(0,7)});
  await expect(generatePayslips(f.ctx,{batchId:run})).rejects.toMatchObject({refusal:{reason:'overtimeUnsettled',date:at,employee:expect.stringContaining('Fictional approved overtime') as string}});
  expect(await facts(who.employmentId)).toEqual([]);
  await approveBy(approver,correctionId);expect((await storedDay(scope,who.employmentId,at,day(9))).result.minutes).toBe('17');
  await generatePayslips(f.ctx,{batchId:run});expect(await facts(who.employmentId)).toEqual([]);
 },240_000);

 it('a pattern that offsets nothing took nothing, so all late minutes are deducted',async()=>{
  const {versionId,at,after}=await offsetGroup(false),id=await clockedDay(versionId,'Fictional no offset',at,'09:23:00','18:40:00');
  await after();await processed(f,{period:at.slice(0,7)});
  expect(await facts(id)).toEqual([['late_early','23.00',[[at,23]]]]);expect(await dayRow(id,at)).toMatchObject({overtimeOffsetMinutes:0});
 },240_000);
});
