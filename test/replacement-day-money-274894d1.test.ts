/** Board 274894d1, revision 2 — the day type of the reporter's two dates, asked from every place that decides or pays by it, and the money.
 * 08 Nov 2026 is a Sunday, a rest day and a public holiday; its replacement public holiday is Monday 09 Nov 2026.
 *
 * ⚠️ MONEY. The first date is paid as a rest day and the second as a public holiday: the public holiday rate never on both. The amounts are
 * written out, not taken from the calculator. RM2,600 a month is RM100 a day (26 days) and RM12.50 an hour (8 hours). 09:00 to 19:00 with an
 * hour's break is 9 hours: on a rest day one day's wages and one hour at 2 x 12.50 = 125.00; on a public holiday two days' wages and one
 * hour at 3 x 12.50 = 237.50. */
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {readAttendanceBreakdown} from '../core/attendance-breakdown-read';
import {createAttendanceRule,setRuleShifts} from '../core/attendance-rule';
import {setCompensation} from '../core/comp';
import {hireEmployee} from '../core/org';
import {assignDefaultShift,createShift,setEmploymentScheduleGroup,setRestDay} from '../core/roster';
import {accrueToil,setToilPolicy} from '../core/toil';
import {attendanceDayEditor,attendanceForEmploymentRange,attendancePolicyCalendarTx,checkIn,checkOut,dayTypesForPairs,otPlanCalendarRangeTx,rawScheduleDaysTx,setAttendancePolicy} from '../packs/attendance/service';
import {createBatch,generatePayslips,prefillOvertimeFromAttendance} from '../packs/payroll/service';
import {sweepReplacementHolidayQueue} from '../scripts/replacement-holiday-sweep';
import {adminCtx,closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {alwaysOn,publicHoliday,replacementBase,storedCases,weekShift} from './helpers/replacement-holiday-fixture';
import {daysAfter,on} from './helpers/replacement-holiday-dates';

const SUN=on('2026-11-08'),MON=on('2026-11-09'),MONTH=SUN.slice(0,7);
let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();await replacementBase(b);await alwaysOn(b.tenantId);
 await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');
 // One amount for the month's overtime, as the payslip golden in holiday-replacements.test.ts has it.
 await setModule(b.tenantId,'typed_pay_components',null);await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);
 ctx=await entitledCtx(b);
});

async function hire(pay:Omit<Parameters<typeof setCompensation>[1],'employmentId'|'effectiveFrom'>={basicSalary:2600,monthlyAllowance:0}){
 const {employmentId}=await hireEmployee(ctx,{person:{fullName:'Fictional Employee',primaryEmail:`${randomUUID()}@fixture.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2025-01-01'});
 await setCompensation(ctx,{employmentId,...pay,effectiveFrom:'2025-01-01'});
 return employmentId;
}
const onShift=async(employmentId:string,shiftId:string)=>{await assignDefaultShift(ctx,{employmentId,shiftId});return employmentId;};
/** The five ways a Sunday becomes a rest day and a Monday a working day. `out`: when 9 hours are worked after starting at 09:00. */
const SCHEDULES:Record<string,{out:string;make:()=>Promise<string>}>={
 'a rest day set in the roster':{out:'19:00',make:async()=>{
  const id=await onShift(await hire(),await weekShift(b,[1,2,3,4,5,6,7]));await setRestDay(ctx,{employmentId:id,shiftDate:SUN});return id;}},
 'the weekly pattern of the shift':{out:'19:00',make:async()=>onShift(await hire(),await weekShift(b))},
 'the rotation of the schedule group':{out:'19:00',make:async()=>{
  const shiftId=await weekShift(b,[1,2,3,4,5,6,7]),id=await onShift(await hire(),shiftId);
  const group=await createAttendanceRule(ctx,{name:randomUUID(),label:'Fictional rotation',weeklyPattern:[1,2,3,4,5,6,7],halfPattern:[],offPattern:[],lateGracePeriodMinutes:0,lateAfterMinutes:5,lateDeductMinutes:5,includeGraceInLateness:false,
   earlyGracePeriodMinutes:0,earlyAfterMinutes:5,earlyDeductMinutes:5,includeGraceInEarlyOut:false,applyDeductions:false,applyToEarlyOt:false,otRows:[]});
  await setRuleShifts(ctx,{ruleId:group.id,shiftIds:[shiftId]});await setEmploymentScheduleGroup(ctx,{employmentId:id,attendanceRuleId:group.id});
  // The table takes a cycle from a coming date only; this one is stored as of then, and started on the Sunday: one rest day, six working days.
  await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);await tx.insert(schema.attendanceRotation).values({tenantId:b.tenantId,ruleId:group.id,effectiveFrom:SUN,anchorDate:SUN,unit:'day',length:7,allowedShiftIds:[shiftId],
   days:[{kind:'rest',shiftId:null},...Array.from({length:6},()=>({kind:'full' as const,shiftId}))],createdBy:'fixture'});});
  return id;}},
 'the working days of the company':{out:'19:00',make:async()=>{
  await setAttendancePolicy(ctx,{companyId:b.companyId,workStart:'09:00',workEnd:'18:00',breakMinutes:60,lateAfter:'09:00',halfDayBefore:'13:00',workingDays:[1,2,3,4,5,6]});return hire();}},
 // No break is taken off: 9 hours are 09:00 to 18:00.
 'a Full Flexi shift':{out:'18:00',make:async()=>onShift(await hire(),(await createShift(ctx,{name:'Fictional flexible',code:randomUUID().slice(0,8),type:'full_flexi',startTime:'08:00',endTime:'20:00',breakMinutes:0,normalMinutesOverride:480,weeklyPattern:[1,2,3,4,5,6]})).id)},
};
/** What each place says about the two dates. */
async function answers(employmentId:string){
 const dates=[SUN,MON],read=await withTenant(ctx,async tx=>({schedule:await rawScheduleDaysTx(tx,employmentId,SUN,MON),calendar:await attendancePolicyCalendarTx(tx,{employmentId,dates}),apply:await otPlanCalendarRangeTx(tx,employmentId,SUN,MON)}));
 const approval=await dayTypesForPairs(ctx,dates.map(date=>({employmentId,date}))),rows=await attendanceForEmploymentRange(ctx,employmentId,SUN,MON),breakdown=await readAttendanceBreakdown(ctx,employmentId,rows,SUN,MON);
 const detail=[];for(const date of dates)detail.push((await attendanceDayEditor(ctx,employmentId,date))!.schedule.dayKind);
 return {schedule:dates.map(date=>read.schedule.get(date)),
  overtimePattern:read.calendar.map(day=>day.state==='known'?[day.dayClass,day.moneyDay]:day.reason),
  applyOvertime:read.apply.map(day=>[day.kind,day.dayUse]),
  approval:dates.map(date=>approval.get(`${employmentId}|${date}`)),
  detail,
  records:dates.map(date=>rows.find(row=>row.date===date)?.dayUse),
  breakdown:dates.map(date=>{const day=breakdown.days.find(row=>row.date===date)!;return [day.dayType,day.dayAlso];})};
}
const REST_USE={used:'rest_day',also:{kind:'public_holiday',movedTo:MON}},REPLACEMENT_USE={used:'replacement_holiday',also:{kind:'workday'}};
const SAME={schedule:['rest','full'],overtimePattern:[['rest','rest_day'],['replacementHoliday','holiday']],applyOvertime:[['rest_day',REST_USE],['holiday',REPLACEMENT_USE]],
 approval:[{dayType:'rest_day',dayUse:REST_USE},{dayType:'holiday',dayUse:REPLACEMENT_USE}],detail:['rest_day','holiday'],records:[REST_USE,REPLACEMENT_USE],
 breakdown:[['rest',{dayType:'holiday',movedTo:MON}],['replacement',{dayType:'normal',movedTo:null}]]};
const work=async(employmentId:string,date:string,out:string,from='09:00')=>{await checkIn(ctx,{employmentId,date,time:from});await checkOut(ctx,{employmentId,date,time:out});};
const recorded=async(employmentId:string,date:string)=>(await owner.db.select().from(schema.attendance).where(and(eq(schema.attendance.employmentId,employmentId),eq(schema.attendance.attendanceDate,date))))[0];
async function pay(employmentId:string){
 const {batchId}=await createBatch(ctx,{companyId:b.companyId,payPeriod:MONTH});await prefillOvertimeFromAttendance(ctx,{batchId});
 const [line]=await owner.db.select().from(schema.payrollInput).where(and(eq(schema.payrollInput.batchId,batchId),eq(schema.payrollInput.employmentId,employmentId)));
 await generatePayslips(ctx,{batchId});
 const [slip]=await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId,batchId),eq(schema.payslip.employmentId,employmentId)));
 return {line,slip};
}
const REST_LINES=[{kind:'rest_day',qty:1,unit:'days',rate:100,amount:100},{kind:'rest_day_excess',qty:1,unit:'hours',rate:25,amount:25}];
const HOLIDAY_LINES=[{kind:'holiday',qty:2,unit:'days',rate:100,amount:200},{kind:'holiday_excess',qty:1,unit:'hours',rate:37.5,amount:37.5}];

describe('08 and 09 November 2026: one day type, everywhere the same',()=>{
 it.each(Object.keys(SCHEDULES))('%s: every place says the same, and overtime on both dates is paid at the rest day rate once and the public holiday rate once',async name=>{
  const {make,out}=SCHEDULES[name],employmentId=await make();await publicHoliday(b,SUN);
  expect(await sweepReplacementHolidayQueue(owner)).toMatchObject({processed:1,changed:1,failed:0});
  expect((await storedCases(employmentId)).map(row=>[row.sourceDate,row.status,row.replacementDate])).toEqual([[SUN,'allocated',MON]]);
  // Before anybody has worked, and again from what was recorded.
  expect(await answers(employmentId)).toEqual(SAME);
  await work(employmentId,SUN,out);await work(employmentId,MON,out);
  expect(await answers(employmentId)).toEqual(SAME);
  expect(await recorded(employmentId,SUN)).toMatchObject({dayType:'rest_day',workedMinutes:540,otMinutes:540});
  expect((await recorded(employmentId,SUN)).ot30Minutes??0,'nothing of the rest day at the public holiday rate').toBe(0);
  expect(await recorded(employmentId,MON)).toMatchObject({dayType:'holiday',workedMinutes:540,otMinutes:540,ot30Minutes:540});
  const {line,slip}=await pay(employmentId);
  expect(line).toMatchObject({otSource:'attendance',overtimeAmount:'362.50',otDerivation:{total:362.5,lines:[...REST_LINES,...HOLIDAY_LINES]}});
  expect(slip).toMatchObject({basicSalary:'2600.00',overtimePay:'362.50',grossPay:'2962.50',statutory:{otDetail:line.otDerivation}});
 },60_000);
 it.each([['the rest day only',SUN,'125.00',125,REST_LINES,'2725.00'],['its replacement only',MON,'237.50',237.5,HOLIDAY_LINES,'2837.50']] as const)('work on %s',async(_name,date,amount,total,lines,gross)=>{
  const employmentId=await SCHEDULES['the weekly pattern of the shift'].make();await publicHoliday(b,SUN);await sweepReplacementHolidayQueue(owner);
  await work(employmentId,date,'19:00');
  const {line,slip}=await pay(employmentId);
  expect(line).toMatchObject({overtimeAmount:amount,otDerivation:{total,lines}});expect(slip).toMatchObject({overtimePay:amount,grossPay:gross});
 },60_000);
});

describe('an employee who is paid by the day',()=>{
 // Monday to Friday of November 2026: 21 days of RM100. A public holiday on a weekday is not paid by the day, as before; one that moved
 // from a Sunday is, on the Monday it moved to.
 it.each([['without a public holiday',[],'2100.00'],['with one on Sunday 08 Nov that moved to Monday 09 Nov',[SUN],'2100.00'],['with one on Wednesday 11 Nov',[daysAfter(SUN,3)],'2000.00']] as const)('%s',async(_name,holidays,basic)=>{
  const employmentId=await onShift(await hire({basicSalary:2600,monthlyAllowance:0,payMode:'daily',rateAmount:100}),await weekShift(b));
  for(const date of holidays)await publicHoliday(b,date);
  await sweepReplacementHolidayQueue(owner);
  expect((await storedCases(employmentId)).map(row=>row.replacementDate)).toEqual(holidays.includes(SUN as never)?[MON]:[]);
  expect((await pay(employmentId)).slip).toMatchObject({basicSalary:basic,grossPay:basic});
 },60_000);
});

describe('Replacement Credit for the work of the two dates',()=>{
 // 8 hours on each date. By hours worked both are one day; by what the hours are worth a rest day counts twice, a public holiday three times.
 it.each([['hours_worked',1,1],['premium_equivalent',2,3]] as const)('counted by %s: %i for the rest day and %i for its replacement public holiday',async(accrualBasis,rest,holiday)=>{
  const employmentId=await onShift(await hire({basicSalary:5000,monthlyAllowance:0}),await weekShift(b));await publicHoliday(b,SUN);await sweepReplacementHolidayQueue(owner);
  await work(employmentId,SUN,'18:00');await work(employmentId,MON,'18:00');
  await setModule(b.tenantId,'toil','active');const hr=await entitledCtx(b);
  await setToilPolicy(adminCtx(b),{companyId:b.companyId,enabled:true,accrualBasis,expiryDays:90,onExpiry:'convert_to_pay',allowFirstScheduleEligible:false,autoAccrueOnApproval:false,carryForwardAtYearEnd:false});
  expect((await accrueToil(hr,{employmentId,workedDate:SUN})).daysCredited).toBe(rest);
  expect((await accrueToil(hr,{employmentId,workedDate:MON})).daysCredited).toBe(holiday);
  expect((await owner.db.select({date:schema.toilAccrual.workedDate,kind:schema.toilAccrual.workedDayKind}).from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId,employmentId)).orderBy(schema.toilAccrual.workedDate))).toEqual([{date:SUN,kind:'rest_day'},{date:MON,kind:'holiday'}]);
 },60_000);
});
