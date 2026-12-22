/**
 * Board cd72cebb with 94b2edd0 — a day whose overtime is longer than the last range of its Overtime Pattern. Payroll refuses it
 * (rangeNotCovered), and the refusal says so for that day, with what HR can do and what a changed pattern does not do:
 *
 *  - where approved overtime is paid, withdrawing it and approving another one inside the ranges frees the day;
 *  - a changed pattern cannot start before today, and counting the earlier day again leaves it as it was; later days are counted;
 *  - a request that waits, is approved or is withdrawn still counts the day again, with ranges as without;
 *  - a company that keeps its own calculation rules (not switched over) never holds a run for this.
 *
 * Everyone works 09:00 to 18:00 and clocks out at 19:30: 90 minutes of overtime against one range of 0 to 60, at RM 40 an hour.
 * Real PostgreSQL, settings, patterns, clockings, requests and payslips; dates are counted from the real today, because a setting
 * and a pattern only accept a future start by the database clock. All names are invented.
 */
import {and,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import type {SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {attendanceClockData} from '../core/attendance-clock-data';
import {requestAttendanceCorrection} from '../core/attendance';
import {overtimeHeldOf} from '../lib/overtime-held';
import {generatePayslips} from '../packs/payroll/service';
import {closeAll,migrateTestDb,owner,type Base} from './harness';
import {employeeCtx,type Approver} from './helpers/auto-preplanned-fixture';
import {approveBy,journeyBase,journeySteps,markOf,payableWorker,rejectBy,requestOvertime} from './helpers/auto-preplanned-journey';
import {countedOvertime,dayFromToday as day,onDay,ownRulesSetting,transferableMinutes} from './helpers/auto-preplanned-setting-fixture';
import {PLAIN_RULES,assignPattern,pricedEarning,rulesPattern,type FixtureScope} from './helpers/overtime-rules-fixture';

let at:Awaited<ReturnType<typeof journeyBase>>,b:Base,ctx:SessionContext,approver:Approver,ruleId:string,shiftId:string,steps:ReturnType<typeof journeySteps>,f:FixtureScope,item:string;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{at=await journeyBase();({b,ctx,approver,ruleId,shiftId}=at);steps=journeySteps(at);f={b,ctx,day};item=await pricedEarning(f,{code:'RANGE_H',name:'Fictional overtime by the hour',rule:{kind:'per_hour',rate:40}});});
afterEach(()=>{vi.useRealTimers();});

/** An active pattern with one range from 0 to `to` minutes; '' is a last range without a limit. */
const ranged=(to:string,from=day(1))=>rulesPattern(f,{earningId:item,name:'Fictional range to '+(to||'any'),rules:PLAIN_RULES,from,
 ranges:{rows:[{from:'0',to,rounding:'none',roundTo:'',unit:'hours',earningItemId:item,remark:''}],dayHours:''}});
/** Someone whose own pattern ends at 60 minutes. A pattern for a named employee comes before the one for everyone. */
async function onShortRange(name:string){
 const who=await payableWorker(b,ctx,shiftId,name);
 await assignPattern(f,await ranged('60'),[who.employmentId]);
 return who;
}
async function askFor(who:{employmentId:string;personId:string},date:string,until:string,minutes:number){
 return (await requestAttendanceCorrection(await employeeCtx(b,who.personId),{employmentId:who.employmentId,date,requestedOtMinutes:minutes,plannedStartTime:'18:00',plannedEndTime:until,reason:'My own request'})).correctionId;
}

describe('overtime longer than the last range of its pattern',()=>{
 it('the refusal names the day and this cause; a changed pattern leaves it as it is and counts later days; a corrected clock-out does not free it',async()=>{
  await steps.intersect({autoMethod:'actual'});
  const who=await onShortRange('Fictional Long Day'),date=day(2);
  await steps.clocked(who.employmentId,date);
  const batch=await steps.runOf(date);
  expect(await steps.heldBy(batch)).toEqual([['Fictional Long Day',date,['range']]]);
  const error=await generatePayslips(ctx,{batchId:batch}).then(()=>null,(caught:unknown)=>caught as Error);
  expect(overtimeHeldOf(error)?.days).toHaveLength(1);
  expect(error!.message).toMatch(/^Payroll cannot use the overtime of 1 day yet\. The overtime is longer than the last range of the Overtime Pattern: Fictional Long Day \([^)]+\) \d{2}-[A-Z][a-z]{2}-\d{4}\. If the approved overtime is wrong/);
  expect(error!.message).not.toContain('save it with a reason');

  // HR leaves the last range open. Neither the pattern nor its Eligibility can start on the earlier day.
  onDay(4);
  await expect(ranged('',date)).rejects.toMatchObject({code:'invalid'});
  const open=await ranged('',day(4));
  await expect(assignPattern(f,open,[who.employmentId],{priority:200,from:date})).rejects.toMatchObject({code:'invalid'});
  await assignPattern(f,open,[who.employmentId],{priority:200,from:day(4)});
  await steps.saveDay(who.employmentId,date);
  expect(await steps.heldBy(batch),'counted again with the pattern of that day').toEqual([['Fictional Long Day',date,['range']]]);
  await steps.clocked(who.employmentId,day(5));
  expect(await markOf(who.employmentId,day(5))).toBe('recorded');
  expect(transferableMinutes(await countedOvertime(ctx,who.employmentId,day(5)))).toBe(90);

  // The clock-out was wrong: 18:45, so 45 minutes, inside the range. But a time HR corrects is not counted under an Overtime Setting,
  // so the text does not advise it; the day is then held for its clock times.
  const clocks=await attendanceClockData(ctx,who.employmentId,date);
  const {correctionId}=await requestAttendanceCorrection(ctx,{employmentId:who.employmentId,date,reason:'Fictional gate log',
   clockChanges:{version:1,baseline:clocks.baseline,entries:[{punchAt:'09:00',direction:'in'},{punchAt:'18:45',direction:'out'}]}});
  await approveBy({ctx},correctionId);
  expect(await steps.heldBy(batch)).toEqual([['Fictional Long Day',date,['clock']]]);
 },300_000);

 it('where approved overtime is paid: waiting, approved beyond the range, withdrawn, rejected and approved within it, each counts the day again',async()=>{
  await steps.intersect();
  const who=await onShortRange('Fictional Long Plan'),date=day(2);
  onDay(1);const plan=await requestOvertime(b,who,date);
  await steps.clocked(who.employmentId,date);onDay(4);
  const batch=await steps.runOf(date);
  expect(await steps.heldBy(batch)).toEqual([['Fictional Long Plan',date,['decide']]]);
  await approveBy(approver,plan);
  expect(await steps.heldBy(batch)).toEqual([['Fictional Long Plan',date,['range']]]);
  await steps.withdraw(plan);
  expect(await markOf(who.employmentId,date),'the withdrawal alone frees the day').toBe('recorded');
  expect(await steps.heldBy(batch)).toBeNull();
  expect(await steps.paid(who,date,batch)).toBe('0.00');
  // Filing a request leaves a counted day as it is; saving the day while the request waits holds it again.
  const refused=await askFor(who,date,'19:00',60);
  await steps.saveDay(who.employmentId,date);
  expect(await markOf(who.employmentId,date)).toBe('refused');
  await rejectBy(approver,refused);
  expect(await markOf(who.employmentId,date),'the rejection alone frees the day').toBe('recorded');
  // 18:00 to 19:00 is 60 minutes, the last minute of the range.
  await approveBy(approver,await askFor(who,date,'19:00',60));
  expect(await steps.paid(who,date,batch)).toBe('40.00');
 },300_000);

 it('a company that is not switched over is as before: the same pattern and day hold nothing, and pay nothing',async()=>{
  const versionId=await ranged('60');
  await ownRulesSetting(b,ctx,{ruleId,versionId,effectiveFrom:day(1),over:{}});
  const who=await payableWorker(b,ctx,shiftId,'Fictional Own Rules'),date=day(2);
  await steps.clocked(who.employmentId,date);
  expect(await markOf(who.employmentId,date)).toBe('recorded');
  expect(await countedOvertime(ctx,who.employmentId,date)).toEqual({outcome:'refused',durationOutcome:'ready',payable:'90',transferable:false});
  const batch=await steps.runOf(date);
  expect(await steps.heldBy(batch)).toBeNull();
  const [slip]=await owner.db.select({overtime:schema.payslip.overtimePay}).from(schema.payslip).where(and(eq(schema.payslip.batchId,batch),eq(schema.payslip.employmentId,who.employmentId)));
  expect(slip.overtime).toBe('0.00');
 },300_000);
});
