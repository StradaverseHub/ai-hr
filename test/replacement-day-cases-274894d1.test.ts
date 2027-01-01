/** Board 274894d1, revision 2 — the day type where the two dates of the request are not the plain case: no replacement date yet (D2), an off
 * day (D3), a half day, a night across both dates, HR's own correction of a date, a shift that changes afterwards, and days that were
 * recorded or paid before (D4). 08 Nov 2026 is a Sunday and a public holiday, 09 Nov the Monday after it.
 *
 * ⚠️ MONEY. Until the public holiday has its replacement date the day stays a public holiday, so that nobody loses it. A recorded day keeps
 * the type it was recorded with until HR recalculates it, and a processed payroll keeps its amounts. RM2,600 a month: 9 hours are 125.00 on
 * a rest day and 237.50 on a public holiday (worked out in replacement-day-money-274894d1.test.ts). */
import {and,asc,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {updateHoliday} from '../core/admin';
import {recomputeAttendance} from '../core/attendance-recompute';
import {traceDayUse} from '../core/attendance-trace';
import {setCompensation} from '../core/comp';
import {adjustReplacementHoliday} from '../core/holiday-replacements';
import {assignShift,createShift,setRestDay} from '../core/roster';
import {partitionAttendancePolicyWork} from '../packs/attendance/policy-partition';
import {attendanceDayEditor,attendancePolicyCalendarTx,checkIn,checkOut,dayTypesForPairs,otPlanCalendarRangeTx,saveAttendanceDayEdit} from '../packs/attendance/service';
import {createBatch,generatePayslips,prefillOvertimeFromAttendance} from '../packs/payroll/service';
import {sweepReplacementHolidayQueue} from '../scripts/replacement-holiday-sweep';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {correctClocks} from './helpers/replacement-credit-claims';
import {alwaysOn,publicHoliday,replacementBase,rosteredEmployee,storedCases,weekShift} from './helpers/replacement-holiday-fixture';
import {daysAfter,on} from './helpers/replacement-holiday-dates';

const SUN=on('2026-11-08'),MON=on('2026-11-09'),TUE=on('2026-11-10'),WED=on('2026-11-11'),MONTH=SUN.slice(0,7);
let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();await replacementBase(b);await alwaysOn(b.tenantId);
 await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');
 await setModule(b.tenantId,'typed_pay_components',null);await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);
 ctx=await entitledCtx(b);
});

async function employee(shiftId:string){
 const {employmentId}=await rosteredEmployee(b,{shiftId});await setCompensation(ctx,{employmentId,basicSalary:2600,monthlyAllowance:0,effectiveFrom:'2025-01-01'});return employmentId;
}
const check=async()=>expect(await sweepReplacementHolidayQueue(owner)).toMatchObject({failed:0});
const cases=async(employmentId:string)=>(await storedCases(employmentId)).map(row=>[row.sourceDate,row.status,row.replacementDate,row.reason]);
const recorded=async(employmentId:string,date:string)=>(await owner.db.select().from(schema.attendance).where(and(eq(schema.attendance.employmentId,employmentId),eq(schema.attendance.attendanceDate,date))))[0];
const work=async(employmentId:string,date:string,from='09:00',out='19:00')=>{await checkIn(ctx,{employmentId,date,time:from});await checkOut(ctx,{employmentId,date,time:out});return (await recorded(employmentId,date))!;};
/** The day type of each date: what an approver reads, and the same from Apply Overtime. */
async function days(employmentId:string,dates:readonly string[]=[SUN,MON]){
 const approval=await dayTypesForPairs(ctx,dates.map(date=>({employmentId,date}))),apply=new Map((await withTenant(ctx,tx=>otPlanCalendarRangeTx(tx,employmentId,dates[0],dates[dates.length-1]))).map(day=>[day.date,day]));
 return dates.map(date=>{const one=approval.get(`${employmentId}|${date}`)!;expect(apply.get(date)!.dayUse,date).toEqual(one.dayUse);return [one.dayType,one.dayUse?.used??null,one.dayUse?.also.kind??null];});
}
const HOLIDAY=['holiday','public_holiday','rest_day'],ORDINARY=['workday',null,null],MOVED=['rest_day','rest_day','public_holiday'],REPLACES=['holiday','replacement_holiday','workday'];
/** The recorded days HR is shown because another type counts on them now. */
const listed=async(employmentId:string)=>(await owner.db.select().from(schema.replacementHolidayQueue).where(eq(schema.replacementHolidayQueue.employmentId,employmentId)))[0].calendarConflicts;
const recalculate=(employmentId:string,dryRun:boolean,to=SUN)=>recomputeAttendance(ctx,{companyId:b.companyId,employmentIds:[employmentId],from:SUN,to,dryRun});
async function pay(employmentId:string){
 const {batchId}=await createBatch(ctx,{companyId:b.companyId,payPeriod:MONTH});await prefillOvertimeFromAttendance(ctx,{batchId});await generatePayslips(ctx,{batchId});
 return {batchId,slip:await payslip(employmentId)};
}
const payslip=async(employmentId:string)=>(await owner.db.select().from(schema.payslip).where(eq(schema.payslip.employmentId,employmentId)).orderBy(asc(schema.payslip.id)))[0];

describe('a public holiday on a rest day without its replacement date stays a public holiday (D2)',()=>{
 type Open={name:string;reason:string;open:(ids:string[])=>Promise<()=>Promise<unknown>>};
 const OPEN:Open[]=[
  {name:'the public holiday is not confirmed yet',reason:'source_unconfirmed',open:async()=>{
   const [row]=await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,country:'MY',companyId:b.companyId,holidayDate:SUN,name:'Fictional tentative holiday',tentative:true}).returning();
   return ()=>updateHoliday(ctx,{id:row.id,tentative:false});}},
  {name:'HR has to decide: two public holidays on the same date',reason:'source_collision_unclear',open:async()=>{
   // One of the country and one of the state: a holiday of the company's own calendar would hide both.
   const gazetted=async(name:string,state:string|null)=>(await owner.db.insert(schema.holiday).values({tenantId:b.tenantId,country:'MY',state,holidayDate:SUN,name}).returning())[0];
   await gazetted('Fictional first holiday',null);const second=await gazetted('Fictional second holiday','Selangor');
   // HR moves the second one to the Wednesday, a working day.
   return ()=>updateHoliday(ctx,{id:second.id,holidayDate:WED});}},
  {name:'HR recorded that none is required',reason:'manual_adjustment',open:async ids=>{
   await publicHoliday(b,SUN);await check();
   const all=await Promise.all(ids.map(async id=>(await storedCases(id))[0].id));
   for(const allocationId of all)await adjustReplacementHoliday(ctx,{allocationId,date:null,reason:'Paid in lieu, fictional.'});
   return async()=>{for(const allocationId of all)await adjustReplacementHoliday(ctx,{allocationId,date:null,reason:'The system decides again.',releaseToAutomatic:true});};}},
 ];
 it.each(OPEN)('$name; once it has its date, only a day nobody has recorded changes',async({reason,open})=>{
  const shiftId=await weekShift(b),worked=await employee(shiftId),free=await employee(shiftId),confirm=await open([worked,free]);await check();
  for(const id of [worked,free]){
   const own=await cases(id);expect(own.length).toBeGreaterThan(0);expect(own.every(row=>row[2]===null)).toBe(true);expect(own.map(row=>row[3])).toContain(reason);
   expect(await days(id)).toEqual([HOLIDAY,ORDINARY]);
  }
  const before=await work(worked,SUN);expect(before).toMatchObject({dayType:'holiday',otMinutes:540,ot30Minutes:540});
  await confirm();await check();
  for(const id of [worked,free])expect((await cases(id)).filter(row=>row[1]==='allocated')).toEqual([[SUN,'allocated',MON,'public_holiday_on_rest']]);
  expect(await days(free)).toEqual([MOVED,REPLACES]);expect(await listed(free)).toEqual([]);
  // Recorded: not touched, and HR is told which day it is and what counts now.
  expect(await recorded(worked,SUN)).toEqual(before);expect(await listed(worked)).toEqual([{date:SUN,recorded:'holiday',expected:'rest_day'}]);
  expect(await work(free,SUN)).toMatchObject({dayType:'rest_day'});
 },60_000);
});

describe('other schedules and dates',()=>{
 it('a public holiday on an off day is not moved and stays a public holiday (D3)',async()=>{
  const id=await employee((await createShift(ctx,{name:'Fictional off day',code:'FX-OFF',startTime:'09:00',endTime:'18:00',breakMinutes:60,weeklyPattern:[1,2,3,4,5,6],offPattern:[7]})).id);
  await publicHoliday(b,SUN);await check();
  expect((await cases(id)).filter(row=>row[2]!==null)).toEqual([]);
  expect(await days(id)).toEqual([['holiday','public_holiday','off_day'],ORDINARY]);
  expect(await work(id,SUN)).toMatchObject({dayType:'holiday',ot30Minutes:540});expect(await work(id,MON)).toMatchObject({dayType:'workday'});
 },60_000);
 it('a half day can be the replacement, and is then a replacement public holiday for its hours',async()=>{
  const id=await employee((await createShift(ctx,{name:'Fictional half Monday',code:'FX-HALF',startTime:'09:00',endTime:'18:00',breakMinutes:60,weeklyPattern:[2,3,4,5,6],halfPattern:[1]})).id);
  await publicHoliday(b,SUN);await check();
  expect(await cases(id)).toEqual([[SUN,'allocated',MON,'public_holiday_on_rest']]);expect(await days(id)).toEqual([MOVED,REPLACES]);
  expect(await work(id,MON)).toMatchObject({dayType:'holiday'});
 },60_000);
 it('a night from the rest day into its replacement: each date with its own day type where hours are divided at midnight, the day it started on where they are not',async()=>{
  const id=await employee(await weekShift(b));await publicHoliday(b,SUN);await check();
  const calendar=await withTenant(ctx,tx=>attendancePolicyCalendarTx(tx,{employmentId:id,dates:[SUN,MON]}));
  // 22:00 to 06:00: two hours on the Sunday, six on the Monday.
  expect(partitionAttendancePolicyWork({sourceDate:SUN,companyId:b.companyId,periodMinutes:2880,splitAtMidnight:true,intervals:[{from:1320,to:1800}],calendar}))
   .toMatchObject({status:'ready',minutes:480,parts:[{date:SUN,dayClass:'rest',minutes:120},{date:MON,dayClass:'replacementHoliday',minutes:360}]});
  await work(id,SUN,'22:00','23:00');await correctClocks(id,SUN,{out:'06:00:00'});await recalculate(id,false);
  const row=await recorded(id,SUN);expect(row.dayType).toBe('rest_day');expect(row.workedMinutes).toBeGreaterThan(360);expect(row.ot30Minutes??0).toBe(0);
 },60_000);
 it('HR’s own correction of a date wins over both, and is never listed as a day that differs',async()=>{
  const id=await employee(await weekShift(b));await publicHoliday(b,SUN);await check();
  for(const [date,dayKind] of [[SUN,'holiday'],[MON,'workday']] as const)
   await saveAttendanceDayEdit(ctx,{employmentId:id,date,baseline:(await attendanceDayEditor(ctx,id,date))!.baseline,reason:'Agreed with the employee, fictional.',confirmPayrollRecalculation:false,kind:'schedule',shiftId:null,dayKind});
  expect((await days(id)).map(day=>day[0])).toEqual(['holiday','workday']);
  expect(await work(id,SUN)).toMatchObject({dayType:'holiday',ot30Minutes:540});expect(await work(id,MON)).toMatchObject({dayType:'workday'});
  await owner.db.update(schema.replacementHolidayQueue).set({requestedAt:new Date()});await check();
  // The date stays given; HR is asked whether it should, because nobody can say any more what the schedule of the Sunday is.
  expect(await cases(id)).toEqual([[SUN,'review',MON,'unknown_schedule']]);expect(await listed(id)).toEqual([]);expect((await days(id)).map(day=>day[0])).toEqual(['holiday','workday']);
 },60_000);
 it('a shift that changes afterwards: the rest day becomes a working day, and the replacement becomes a rest day',async()=>{
  const shiftId=await weekShift(b),first=await employee(shiftId),second=await employee(shiftId);await publicHoliday(b,SUN);await check();
  expect([await days(first),await days(second)]).toEqual([[MOVED,REPLACES],[MOVED,REPLACES]]);
  await assignShift(ctx,{employmentId:first,shiftDate:SUN,shiftId});await setRestDay(ctx,{employmentId:second,shiftDate:MON});await check();
  // A public holiday on a working day needs no replacement: it is paid on its own date.
  expect(await cases(first)).toEqual([[SUN,'not_required',null,'original_working_day']]);expect(await days(first)).toEqual([['holiday','public_holiday','workday'],ORDINARY]);
  expect(await cases(second)).toEqual([[SUN,'allocated',TUE,'public_holiday_on_rest']]);expect(await days(second,[SUN,MON,TUE])).toEqual([MOVED,['rest_day',null,null],REPLACES]);
 },60_000);
});

describe('days that were recorded or paid before the public holiday moved (D4)',()=>{
 it('Recalculate changes an unpaid one, says what changed and why, and it is then paid as a rest day',async()=>{
  const id=await employee(await weekShift(b));await publicHoliday(b,SUN);
  const before=await work(id,SUN);expect(before).toMatchObject({dayType:'holiday',ot30Minutes:540});
  await check();expect(await cases(id)).toEqual([[SUN,'allocated',MON,'public_holiday_on_rest']]);
  expect(await recorded(id,SUN)).toEqual(before);expect(await listed(id)).toEqual([{date:SUN,recorded:'holiday',expected:'rest_day'}]);
  const preview=await recalculate(id,true);
  expect(preview).toMatchObject({checked:1,rows:[{date:SUN,before:{dayType:'holiday',ot30Minutes:540},after:{dayType:'rest_day'}}]});expect(await recorded(id,SUN)).toEqual(before);
  expect(await recalculate(id,false)).toMatchObject({updated:1});
  const after=await recorded(id,SUN);expect(after).toMatchObject({dayType:'rest_day',workedMinutes:540,otMinutes:540,checkInAt:before.checkInAt,checkOutAt:before.checkOutAt});
  // The working of the day names both day types.
  expect(traceDayUse(after.calcTrace)).toEqual({used:'rest_day',also:{kind:'public_holiday',movedTo:MON}});
  await check();expect(await listed(id)).toEqual([]);
  expect((await pay(id)).slip).toMatchObject({overtimePay:'125.00',grossPay:'2725.00'});
 },60_000);
 it('a day in a processed payroll keeps its type and its pay: the public holiday gets no date by itself, and Recalculate leaves the day as it is',async()=>{
  const id=await employee(await weekShift(b));await publicHoliday(b,SUN);const before=await work(id,SUN),{slip}=await pay(id);
  expect(slip).toMatchObject({overtimePay:'237.50',grossPay:'2837.50'});
  await check();expect(await cases(id)).toEqual([[SUN,'review',null,'payroll_protected']]);
  expect(await days(id)).toEqual([HOLIDAY,ORDINARY]);
  expect(await recalculate(id,false)).toMatchObject({checked:1,updated:0});
  expect(await recorded(id,SUN)).toEqual(before);expect(await payslip(id)).toEqual(slip);expect(await listed(id)).toEqual([]);
 },60_000);
});
it('the dates of this file are a Sunday and the three days after it',()=>{
 expect(new Date(SUN+'T00:00:00Z').getUTCDay()).toBe(0);expect([1,2,3].map(n=>daysAfter(SUN,n))).toEqual([MON,TUE,WED]);
});
