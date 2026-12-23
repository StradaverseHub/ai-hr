/** Board 94b2edd0, part 3 (owner, 22 December 2026: "Approve paying overtime under Auto, rounded only once") — from the clock to the
 * payslip and to Replacement Credit, through the real writers, for an Overtime Pattern with ranges under a Schedule Group.
 *
 *  - A company that takes its rules from Overtime Patterns: recorded minutes, the quantity in Payroll, the payslip and the Replacement
 *    Credit minutes all come from the one range and the one rounding.
 *  - A company that is not switched over: the same pattern, day and range, with exactly the result it has today: minutes, no amount.
 *  - Recalculating the day changes nothing the second time, and running the payslips again pays the same.
 * The arithmetic of ranges, limits and rounding is in overtime-range-pay-94b2edd0.test.ts. All names and figures are invented; the
 * expected values are worked out by hand beside each case. The shift is 09:00 to 18:00. */
import {and,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {setRestDay} from '../core/roster';
import {resetProcessedBatch} from '../core/payroll';
import {saveScheduleGroupControl} from '../core/schedule-group-controls';
import {accrueToil,setToilPolicy} from '../core/toil';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import type {AttendanceGroupPolicy} from '../lib/attendance-group-policy';
import type {OvertimePatternCalculationRules} from '../lib/overtime-pattern-calculation-rules';
import type {OvertimeSettingsRow} from '../lib/overtime-pattern-settings';
import {createBatch,generatePayslips,readPayrollOvertimePatternCashTx,transferOvertimePatternToPayroll} from '../packs/payroll/service';
import {calculateOvertimePatternDay,readOvertimeCalculationTx,refreshOvertimePatternDaysTx,resolveOvertimeToilDurationTx} from '../packs/attendance/service';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {PLAIN_RULES,assignPattern,clock,clockDay,insertRevision,pricedEarning,rulesPattern,rulesWorker,scheduleGroup,versionOne,versionTwo,type FixtureScope} from './helpers/overtime-rules-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope;
const hrDay=createPinnedHrDay(),day=hrDay.day,REASON='Fictional range day';
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'toil','active');await setModule(b.tenantId,'typed_pay_components',null);
 await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);await setSetting(b.tenantId,'payroll.reset_enabled',true);
 ctx=await entitledCtx(b);f={b,ctx,day};
});
/** The first day after the setting starts whose next day is in the same pay month. */
const source=()=>[2,3,4].find(at=>day(at).slice(0,7)===day(at+1).slice(0,7))!;
const hours=(from:string,to:string,earningItemId:string,over:Partial<OvertimeSettingsRow>={}):OvertimeSettingsRow=>({from,to,rounding:'none',roundTo:'',unit:'hours',earningItemId,remark:'',...over});
type Days=AttendanceGroupPolicy['overtime']['days'];
/** One group on Auto from tomorrow. `version` 1 holds the rules itself; 2 takes them from the pattern. */
async function company(p:{version:1|2;rows:OvertimeSettingsRow[];dayHours?:string;rules?:Partial<OvertimePatternCalculationRules>;limits?:Partial<Days['normal']>}){
 const ruleId=await scheduleGroup(f,'Fictional range group '+p.version),rules={...PLAIN_RULES,...p.rules};
 const versionId=await rulesPattern(f,{earningId:'',name:'Fictional ranges '+p.version,rules,ranges:{rows:p.rows,dayHours:p.dayHours??''}});
 const policy=p.version===1?versionOne(versionId,rules):versionTwo();
 if(p.limits)Object.assign(policy.overtime.days.normal,p.limits);
 await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy});
 const employmentId=await rulesWorker(f,ruleId,'Fictional range worker '+p.version);await assignPattern(f,versionId,[employmentId]);
 const [row]=await owner.db.select({personId:s.employment.personId}).from(s.employment).where(eq(s.employment.id,employmentId));
 await setStatutoryProfileMY(ctx,{personId:row.personId,icNumber:'900101011234'});
 return {ruleId,versionId,employmentId};
}
async function work(employmentId:string,date:string,until:string){await clock(f,employmentId,date,'in','09:00:00');await clock(f,employmentId,date,'out',until);}
async function recorded(employmentId:string,date:string){
 const read=await withTenant(ctx,tx=>readOvertimeCalculationTx(tx,ctx,{employmentId,date}));if(!read?.calculation)throw Error('Expected a recorded calculation');
 const lines=await owner.db.select().from(s.attendanceOvertimeLine).where(eq(s.attendanceOvertimeLine.calculationId,read.calculation.id));
 const parts=await owner.db.select().from(s.attendanceOvertimePolicyPart).where(eq(s.attendanceOvertimePolicyPart.calculationId,read.calculation.id));
 return {id:read.calculation.id,revision:read.source.revision,
  result:{outcome:read.calculation.outcome,transferable:read.calculation.transferable,minutes:read.calculation.payableNumerator+'/'+read.calculation.payableDenominator,
   parts:parts.sort((x,y)=>x.sequence-y.sequence).map(part=>[part.calendarDate,part.dayClass,part.versionId,part.rawMinutes]),
   lines:lines.sort((x,y)=>x.sequence-y.sequence).map(line=>[line.componentId,line.quantityUnit,line.quantityNumerator+'/'+line.quantityDenominator,line.amountMinorUnits])}};
}
/** Sends the day to a new run and pays it, then takes the run back to draft and works it out again. A refused transfer is part of the
 * result, not a failure of the test. */
async function pay(employmentId:string,date:string){
 const at=await recorded(employmentId,date),batch=await createBatch(ctx,{companyId:b.companyId,payPeriod:date.slice(0,7)});
 const transfer=await transferOvertimePatternToPayroll(ctx,{employmentId,date,expectedCalculationId:at.id,expectedSourceRevision:at.revision,batchId:batch.batchId,reason:REASON})
  .then(row=>row.status as string,(error:{code?:string})=>'refused: '+error.code);
 const cash=await withTenant(ctx,tx=>readPayrollOvertimePatternCashTx(tx,ctx,{batchId:batch.batchId}));
 const slip=async()=>{await generatePayslips(ctx,{batchId:batch.batchId});const [row]=await owner.db.select().from(s.payslip).where(and(eq(s.payslip.batchId,batch.batchId),eq(s.payslip.employmentId,employmentId)));return row.overtimePay;};
 const paid=await slip();
 await resetProcessedBatch(ctx,{batchId:batch.batchId,reason:REASON});
 expect(await slip(),'the open run, worked out again').toBe(paid);
 return {transfer,cash:cash.lines.map(line=>[line.date,line.earningItemId,line.amountMinorUnits]),paid};
}
const perHour=(code:string,rate:number)=>pricedEarning(f,{code,name:'Fictional overtime '+code,rule:{kind:'per_hour',rate}});

describe('94b2edd0 · ranges from the clock to the payslip',()=>{
 /** 0 to 59 rounds down to 60, 60 and more down to 30. The general rounding, up to 15, is skipped by both. */
 const rounded=(item:string)=>[hours('0','59',item,{rounding:'down',roundTo:'60'}),hours('60','',item,{rounding:'down',roundTo:'30'})];
 it('a switched company: 105 minutes round down once to 90, and 1.5 hours at RM 40 pay RM 60.00',async()=>{
  const item=await perHour('RANGE_H',40),date=day(source()),{versionId,employmentId}=await company({version:2,rows:rounded(item),rules:{rounding:{mode:'up',step:15}}});
  await work(employmentId,date,'19:45:00');
  const first=await recorded(employmentId,date);
  expect(first.result).toEqual({outcome:'ready',transferable:true,minutes:'90/1',parts:[[date,'normal',versionId,105]],lines:[[item,'hours','3/2','0']]});
  // Replacement Credit reads the same single result.
  expect(await withTenant(ctx,tx=>resolveOvertimeToilDurationTx(tx,ctx,{employmentId,date}))).toMatchObject({kind:'formula',minutes:90});
  // Recalculated by an administrator, and again as an import does: the same figures each time.
  await calculateOvertimePatternDay(ctx,{employmentId,date,expectedCurrentRevision:first.revision,reason:REASON});
  expect((await recorded(employmentId,date)).result).toEqual(first.result);
  await withTenant(ctx,tx=>refreshOvertimePatternDaysTx(tx,ctx,[{employmentId,date,reason:REASON}]));
  expect((await recorded(employmentId,date)).result).toEqual(first.result);
  expect(await pay(employmentId,date)).toEqual({transfer:'transferred',cash:[[date,item,'6000']],paid:'60.00'});
 },240_000);
 it('a company that is not switched over: the same pattern and day have minutes and no amount, exactly as before',async()=>{
  const item=await perHour('RANGE_H',40),date=day(source()),{versionId,employmentId}=await company({version:1,rows:rounded(item),rules:{rounding:{mode:'up',step:15}}});
  await work(employmentId,date,'19:45:00');
  // The group's own rounding, up to 15, leaves 105. The money owner refuses the pattern, so nothing reaches Payroll.
  expect((await recorded(employmentId,date)).result).toEqual({outcome:'refused',transferable:false,minutes:'105/1',parts:[[date,'normal',versionId,105]],lines:[]});
  expect(await pay(employmentId,date)).toEqual({transfer:'refused: unavailable',cash:[],paid:'0.00'});
 },240_000);
 it('a range with No Rounding uses the general rounding: 105 minutes up to 30 are 2 hours, RM 80.00',async()=>{
  const item=await perHour('RANGE_H',40),date=day(source()),{employmentId}=await company({version:2,rows:[hours('0','',item)],rules:{rounding:{mode:'up',step:30}}});
  await work(employmentId,date,'19:45:00');
  expect((await recorded(employmentId,date)).result).toMatchObject({outcome:'ready',minutes:'120/1',lines:[[item,'hours','2/1','0']]});
  expect(await withTenant(ctx,tx=>resolveOvertimeToilDurationTx(tx,ctx,{employmentId,date}))).toMatchObject({kind:'formula',minutes:120});
  expect(await pay(employmentId,date)).toEqual({transfer:'transferred',cash:[[date,item,'8000']],paid:'80.00'});
 },240_000);
 it('200 minutes with a maximum of 120 are 2 hours of the first range, RM 80.00 and not the second range\'s RM 100 an hour',async()=>{
  const first=await perHour('RANGE_A',40),second=await perHour('RANGE_B',100),date=day(source());
  const {employmentId}=await company({version:2,rows:[hours('0','120',first),hours('121','',second)],limits:{maximumMinutes:120}});
  await work(employmentId,date,'21:20:00');
  expect((await recorded(employmentId,date)).result).toMatchObject({outcome:'ready',minutes:'120/1',lines:[[first,'hours','2/1','0']]});
  expect(await pay(employmentId,date)).toEqual({transfer:'transferred',cash:[[date,first,'8000']],paid:'80.00'});
 },240_000);
 it('minutes that no range covers keep the clocks, and Payroll stops for them instead of paying nothing',async()=>{
  const item=await perHour('RANGE_H',40),date=day(source()),{employmentId}=await company({version:2,rows:[hours('0','60',item)]});
  await work(employmentId,date,'19:45:00');
  expect((await recorded(employmentId,date)).result).toMatchObject({outcome:'refused',transferable:false,lines:[]});
  // As for a day that no pattern matches: the run waits until the day is put right.
  const batch=await createBatch(ctx,{companyId:b.companyId,payPeriod:date.slice(0,7)});
  await expect(generatePayslips(ctx,{batchId:batch.batchId})).rejects.toMatchObject({name:'OvertimePayrollError',code:'unavailable'});
  const [row]=await owner.db.select().from(s.attendance).where(and(eq(s.attendance.employmentId,employmentId),eq(s.attendance.attendanceDate,date)));
  expect([row.checkInAt,row.checkOutAt]).toEqual(['09:00:00','19:45:00']);
 },240_000);
});

describe('94b2edd0 · across midnight, two patterns and a Pay Item priced by the day',()=>{
 it('each date uses its own ranges and its own hours in one day; No Rounding on the second date takes the first day\'s general rounding',async()=>{
  const item=await pricedEarning(f,{code:'RANGE_D',name:'Fictional overtime by the day',rule:{kind:'per_day',rate:480}}),at=source(),date=day(at),next=day(at+1);
  const {ruleId,versionId,employmentId}=await company({version:2,rows:[hours('0','',item,{rounding:'down',roundTo:'60'})],dayHours:'8',rules:{splitAtMidnight:true,rounding:{mode:'up',step:30}}});
  // A second pattern for the rest day, ahead of the first one in priority there.
  const rest=await rulesPattern(f,{earningId:'',name:'Fictional rest day ranges',dayTypes:['rest_day'],rules:{...PLAIN_RULES,rounding:{mode:'down',step:45}},ranges:{rows:[hours('0','',item)],dayHours:'7.5'}});
  await assignPattern(f,rest,[employmentId],{priority:200});
  await saveScheduleGroupControl(ctx,{ruleId,kind:'duty',enabled:true});await setRestDay(ctx,{employmentId,shiftDate:next});
  await clockDay(f,employmentId,'early',date,next);
  // 18:00 to midnight is 360 minutes, down to 60: 6 hours of an 8-hour day, 3/4. Midnight to 02:17 is 137 minutes: the rest day's range
  // does not round, so the workday pattern's general rounding does, up to 30: 150 minutes, 2.5 hours of a 7.5-hour day, 1/3.
  expect((await recorded(employmentId,date)).result).toEqual({outcome:'ready',transferable:true,minutes:'510/1',parts:[[date,'normal',versionId,360],[next,'rest',rest,137]],
   lines:[[item,'hours','6/1','0'],[item,'hours','5/2','0']]});
  // 3/4 + 1/3 = 13/12 of a day at RM 480 is RM 520.00: RM 360.00 and RM 160.00.
  expect(await pay(employmentId,date)).toEqual({transfer:'transferred',cash:[[date,item,'36000'],[next,item,'16000']],paid:'520.00'});
 },240_000);
});

describe('94b2edd0 · Replacement Credit',()=>{
 it('banks the minutes that would have been paid: 105 minutes, down to 30, are 90',async()=>{
  const item=await perHour('RANGE_H',40),date=day(source()),{employmentId}=await company({version:2,rows:[hours('0','',item,{rounding:'down',roundTo:'30'})]});
  await setToilPolicy(ctx,{companyId:b.companyId,enabled:true,accrualBasis:'hours_worked',expiryDays:90,onExpiry:'convert_to_pay',allowFirstScheduleEligible:false,autoAccrueOnApproval:false,
   carryForwardAtYearEnd:false,employeeRequestEnabled:true,extendedHoursEnabled:true,extendedHalfDayMinutes:60,extendedFullDayMinutes:120});
  await work(employmentId,date,'19:45:00');
  expect((await recorded(employmentId,date)).result).toMatchObject({outcome:'ready',minutes:'90/1'});
  await accrueToil(ctx,{employmentId,workedDate:date});
  const [credit]=await owner.db.select().from(s.toilAccrual).where(eq(s.toilAccrual.employmentId,employmentId));
  expect(credit).toMatchObject({otMinutes:90,status:'active'});
 },240_000);
});
