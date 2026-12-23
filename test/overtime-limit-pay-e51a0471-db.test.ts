/** Board e51a0471 — Limitation of Overtime Work, from the clock to the payslip through the real writers.
 *
 * EXPECTED FIGURES ARE HAND-COMPUTED LITERALS. Normal Overtime pays RM 40.00 an hour and the chosen item RM 25.00 an hour; the
 * basic salary, RM 5,000.00, is above the overtime wage ceiling, so no legal minimum applies here.
 *  - 120 hours with a maximum of 104: 104 x 40.00 = 4,160.00 and 16 x 25.00 = 400.00, together 4,560.00.
 *  - The day that crosses, 6 hours with 102 already worked: 2 x 40.00 = 80.00 and 4 x 25.00 = 100.00.
 *  - A whole rest day of 9 hours: 9 x 40.00 = 360.00, never counted. */
import {eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {pendingBatchMoney} from '../core/payroll-view';
import {resetProcessedBatch} from '../core/payroll';
import {overtimeLimitHoursText,payslipOvertimeMonthlyLimit,type OvertimeMonthlyLimitEvidence} from '../lib/overtime-monthly-limit';
import {closeBatch,generatePayslips,readPayrollOvertimePatternCashTx} from '../packs/payroll/service';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {attendanceAndPayDigest,clock,pricedEarning,rulesPattern,type FixtureScope} from './helpers/overtime-rules-fixture';
import {REASON,byHour,daysWithoutSetting,evening,hourPattern,limitGroup,limitOf,limitWorker,openCutOffPeriod,openRun,overtimeDay,overtimeItems,ownRestDay,payslipOf,recordedAs,sendDays,weeklyOffDay,workAndSend,type LimitWindow} from './helpers/overtime-limit-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope,period:LimitWindow,normal:string,excess:string,versionId:string;
const hrDay=createPinnedHrDay(),day=hrDay.day;
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components',null);
 await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);await setSetting(b.tenantId,'payroll.reset_enabled',true);
 ctx=await entitledCtx(b);f={b,ctx,day};
 normal=await pricedEarning(f,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}});
 excess=await pricedEarning(f,{code:'OTX',name:'Fictional OT Excess Allowance',rule:{kind:'per_hour',rate:25}});
 period=await openCutOffPeriod(f);versionId=await hourPattern(f,{name:'Fictional hours',itemId:normal});
},120_000);
const hours=(row:OvertimeMonthlyLimitEvidence)=>[row.worked,row.within,row.above].map(overtimeLimitHoursText);
/** 98 hours in eight days, then 4, 6, 6 and 6: the approved picture. */
const picture=():(readonly [string,number])[]=>[...Array.from({length:8},(_,index)=>[period.on(index),735] as const),[period.on(9),240],[period.on(12),360],[period.on(13),360],[period.on(14),360]];

describe('e51a0471 · 120 hours with a maximum of 104',()=>{
 it('pays 104 hours as they are and 16 under the chosen item, keeps the rest day apart, and leaves the attendance records alone',async()=>{
  const ruleId=await limitGroup(f,{name:'Fictional limited group',limit:limitOf(104,excess)}),worker=await limitWorker(f,{ruleId,versionId,name:'Fictional limited worker'});
  await ownRestDay(f,ruleId,worker,period.on(8));
  const run=await openRun(ctx,b.companyId,period.period);
  await workAndSend(f,run,worker,picture());
  await overtimeDay(f,worker,period.on(8),0);
  const rest=await owner.db.select().from(s.attendance).where(eq(s.attendance.employmentId,worker));
  expect(rest.find(row=>row.attendanceDate===period.on(8))?.dayType).toBe('rest_day');
  await sendDays(ctx,run,worker,[period.on(8)]);
  const before=await attendanceAndPayDigest();

  // The draft run shows the split before anything is processed.
  const draft=await pendingBatchMoney(ctx,{batchId:run});
  expect(draft.overtimeLimits?.map(row=>[row.employmentId,...hours(row.limit)])).toEqual([[worker,'120.00','104.00','16.00']]);

  await generatePayslips(ctx,{batchId:run});
  const slip=await payslipOf(run,worker),limit=payslipOvertimeMonthlyLimit(slip.statutory)!;
  // Normal Overtime is 104 hours within the limit and the 9 of the rest day: 4,160.00 + 360.00. A day over 5 h 45 m has a morning
  // and an evening line: 8 x 2 + 1 + 2 within, 1 rest day; above, the evening of the day that crosses and 2 x 2.
  expect(overtimeItems(slip.statutory)).toEqual({OTN:{qty:113,unit:'hours',amount:'4520.00',lines:20},OTX:{qty:16,unit:'hours',amount:'400.00',lines:5}});
  expect(slip.overtimePay).toBe('4920.00');
  expect(hours(limit)).toEqual(['120.00','104.00','16.00']);
  expect(limit).toMatchObject({maximumMinutes:6240,ruleId,window:{from:period.from,to:period.to},countedFrom:period.from,earlier:null,excessItem:{id:excess,code:'OTX',name:'Fictional OT Excess Allowance'},
   withinItems:[{id:normal,code:'OTN',name:'Fictional Normal Overtime'}]});
  expect(limit.days.slice(-4).map(row=>[row.date,...[row.worked,row.total,row.within,row.above].map(overtimeLimitHoursText)])).toEqual([
   [period.on(9),'4.00','102.00','4.00','0.00'],[period.on(12),'6.00','108.00','2.00','4.00'],[period.on(13),'6.00','114.00','0.00','6.00'],[period.on(14),'6.00','120.00','0.00','6.00']]);
  expect(limit.notCounted.map(row=>[row.dayClass,overtimeLimitHoursText(row.minutes),row.items.map(item=>item.code)])).toEqual([['rest','9.00',['OTN']]]);

  // The recorded attendance, its calculations and the setting are exactly what they were.
  const after=await attendanceAndPayDigest();
  for(const table of Object.keys(before).filter(name=>name!=='payslip'&&name!=='payroll_batch'))expect(after[table],table).toBe(before[table]);
  // The day that crosses: 15 minutes before the shift, paid as recorded, and 5 h 45 m after it. The second is posted as 1 h 45 m and
  // 4 hours, and both keep the recorded line whole as their evidence.
  const cash=await withTenant(ctx,tx=>readPayrollOvertimePatternCashTx(tx,ctx,{batchId:run}));
  const crossing=cash.lines.filter(line=>line.date===period.on(12));
  expect(crossing.map(line=>[line.earningItemCode,line.monthlyLimit?.part,line.payableMinutes.numerator+'/'+line.payableMinutes.denominator,line.amountMinorUnits])).toEqual([['OTN',undefined,'15/1','1000'],['OTN','within','105/1','7000'],['OTX','above','240/1','10000']]);
  expect(crossing[2].evidence).toEqual(crossing[1].evidence);expect(new Set(crossing.map(line=>line.calculationId)).size).toBe(1);

  // Reset and worked out a second time, an open run gives the same payslip; then it closes.
  await resetProcessedBatch(ctx,{batchId:run,reason:REASON});
  await generatePayslips(ctx,{batchId:run});
  const again=await payslipOf(run,worker);
  expect(again.statutory).toEqual(slip.statutory);expect([again.overtimePay,again.netPay]).toEqual([slip.overtimePay,slip.netPay]);
  await closeBatch(ctx,{batchId:run});
  expect((await payslipOf(run,worker)).statutory).toEqual(slip.statutory);
 },300_000);

 it('exactly 104 hours are paid as before; a colleague in a group without the limit is untouched by it',async()=>{
  const limited=await limitGroup(f,{name:'Fictional limited group',limit:limitOf(104,excess)}),open=await limitGroup(f,{name:'Fictional open group'});
  const full=await limitWorker(f,{ruleId:limited,versionId,name:'Fictional full worker'}),free=await limitWorker(f,{ruleId:open,versionId,name:'Fictional free worker'});
  const run=await openRun(ctx,b.companyId,period.period);
  await workAndSend(f,run,full,[...Array.from({length:8},(_,index)=>[period.on(index),735] as const),[period.on(9),360]]);
  await workAndSend(f,run,free,[...Array.from({length:9},(_,index)=>[period.on(index),735] as const)]);
  await generatePayslips(ctx,{batchId:run});
  const slip=await payslipOf(run,full),limit=payslipOvertimeMonthlyLimit(slip.statutory)!;
  expect(overtimeItems(slip.statutory)).toEqual({OTN:{qty:104,unit:'hours',amount:'4160.00',lines:18}});expect(hours(limit)).toEqual(['104.00','104.00','0.00']);
  // 9 x 12.25 = 110.25 hours, all at RM 40.00: no split, no record of one, and no hours beside the lines, as today.
  const other=await payslipOf(run,free);
  expect(other.overtimePay).toBe('4410.00');expect(payslipOvertimeMonthlyLimit(other.statutory)).toBeNull();expect(JSON.stringify(other.statutory)).not.toContain('monthlyLimit');
  expect(Object.keys(overtimeItems(other.statutory))).toEqual(['OTN']);
  // Nobody is above the limit, so the draft card has nothing to say.
  const cash=await withTenant(ctx,tx=>readPayrollOvertimePatternCashTx(tx,ctx,{batchId:run}));
  expect([...cash.monthlyLimits!.keys()]).toEqual([full]);
 },300_000);
});

describe('e51a0471 · which overtime counts',()=>{
 it('overtime across midnight counts only its working-day part, on its own date',async()=>{
  // Four hours of maximum. 18:00 to midnight on a working day is 6 hours; midnight to 02:00 belongs to the rest day after it.
  const rules={beforeShift:true,afterShift:true,splitAtMidnight:true,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'none' as const,step:null}};
  const crossing=await rulesPattern(f,{earningId:'',name:'Fictional split at midnight',rules,ranges:{rows:[byHour(normal)],dayHours:''}});
  const ruleId=await limitGroup(f,{name:'Fictional night group',limit:limitOf(4,excess)}),worker=await limitWorker(f,{ruleId,versionId:crossing,name:'Fictional night worker'});
  await ownRestDay(f,ruleId,worker,period.on(2));
  await clock(f,worker,period.on(1),'in','09:00:00');await clock(f,worker,period.on(1),'out','02:00:00',period.on(2));
  const run=await openRun(ctx,b.companyId,period.period);await sendDays(ctx,run,worker,[period.on(1)]);
  await generatePayslips(ctx,{batchId:run});
  const slip=await payslipOf(run,worker),limit=payslipOvertimeMonthlyLimit(slip.statutory)!;
  // 4 + 2 rest-day hours at 40.00 = 240.00; 2 hours above at 25.00 = 50.00.
  expect(overtimeItems(slip.statutory)).toEqual({OTN:{qty:6,unit:'hours',amount:'240.00',lines:2},OTX:{qty:2,unit:'hours',amount:'50.00',lines:1}});
  expect(hours(limit)).toEqual(['6.00','4.00','2.00']);
  expect(limit.days.map(row=>row.date)).toEqual([period.on(1)]);expect(limit.notCounted.map(row=>[row.dayClass,overtimeLimitHoursText(row.minutes)])).toEqual([['rest','2.00']]);
 },240_000);

 it('an off day, a public holiday and a replacement holiday are paid as they are and use none of the maximum',async()=>{
  const ruleId=await limitGroup(f,{name:'Fictional holiday group',limit:limitOf(5,excess)}),worker=await limitWorker(f,{ruleId,versionId,name:'Fictional holiday worker'});
  const colleague=await limitWorker(f,{ruleId,versionId,name:'Fictional shift worker'});
  await weeklyOffDay(f,ruleId,worker,period.on(3),'ownRight');await weeklyOffDay(f,ruleId,colleague,period.on(3),'throughShift');
  const [holiday]=await owner.db.insert(s.holiday).values({tenantId:b.tenantId,country:'MY',companyId:b.companyId,holidayDate:period.on(1),name:'Fictional public holiday'}).returning();
  const [policy]=await owner.db.insert(s.replacementHolidayPolicy).values({tenantId:b.tenantId,companyId:b.companyId,effectiveFrom:day(1),regime:'MY_EA_60D',confirmed:true,restMode:'scheduled_rest',searchDays:30,
   reason:'Fictional replacement policy',createdBy:'fixture'}).returning();
  await owner.db.insert(s.replacementHoliday).values({tenantId:b.tenantId,employmentId:worker,companyId:b.companyId,sourceHolidayId:holiday.id,policyId:policy.id,sourceDate:period.on(1),sourceName:holiday.name,
   inputDigest:'fictional',status:'allocated',replacementDate:period.on(2),reason:'Fictional replacement'});
  const run=await openRun(ctx,b.companyId,period.period);
  await overtimeDay(f,worker,period.on(0),240);await evening(f,worker,period.on(1),3);await evening(f,worker,period.on(2),4);await evening(f,worker,period.on(3),2);await overtimeDay(f,worker,period.on(4),120);
  expect(await recordedAs(worker,period.on(3))).toEqual({kind:'attendanceGroupPolicy',day:'workday',source:'default-shift-rest'});
  await overtimeDay(f,colleague,period.on(0),240);await evening(f,colleague,period.on(3),2);await overtimeDay(f,colleague,period.on(6),120);
  expect(await recordedAs(colleague,period.on(3))).toEqual({kind:'assignedPattern',day:'workday',source:'default-shift-rest'});
  await sendDays(ctx,run,worker,[0,1,2,3,4].map(period.on));await sendDays(ctx,run,colleague,[0,3,6].map(period.on));
  await generatePayslips(ctx,{batchId:run});
  const slip=await payslipOf(run,worker),limit=payslipOvertimeMonthlyLimit(slip.statutory)!;
  // 4 working-day hours, then 2: one of them is above 5. Between them 3, 4 and 2 hours that are only listed.
  expect(hours(limit)).toEqual(['6.00','5.00','1.00']);expect(limit.days.map(row=>row.date)).toEqual([period.on(0),period.on(4)]);
  expect(limit.notCounted.map(row=>[row.dayClass,overtimeLimitHoursText(row.minutes)])).toEqual([['off','2.00'],['publicHoliday','3.00'],['replacementHoliday','4.00']]);
  // (5 + 2 + 3 + 4) x 40.00 = 560.00 and 1 x 25.00 = 25.00.
  expect(overtimeItems(slip.statutory)).toEqual({OTN:{qty:14,unit:'hours',amount:'560.00',lines:5},OTX:{qty:1,unit:'hours',amount:'25.00',lines:1}});
  // The colleague: 4 and 2 hours count the same, and the 2 of the Off Day do not. (5 + 2) x 40.00 = 280.00 and 25.00.
  const other=await payslipOf(run,colleague),theirs=payslipOvertimeMonthlyLimit(other.statutory)!;
  expect(hours(theirs)).toEqual(['6.00','5.00','1.00']);expect(theirs.notCounted.map(row=>[row.dayClass,overtimeLimitHoursText(row.minutes)])).toEqual([['off','2.00']]);
  expect(overtimeItems(other.statutory)).toEqual({OTN:{qty:7,unit:'hours',amount:'280.00',lines:3},OTX:{qty:1,unit:'hours',amount:'25.00',lines:1}});
 },240_000);

 it('days on the shift of a group without a setting: their working day counts, their Off Day does not',async()=>{
  const ruleId=await limitGroup(f,{name:'Fictional limited group',limit:limitOf(5,excess)}),worker=await limitWorker(f,{ruleId,versionId,name:'Fictional rostered worker'});
  await daysWithoutSetting(f,worker,[period.on(1),period.on(2)],period.on(2));
  const run=await openRun(ctx,b.companyId,period.period);
  await overtimeDay(f,worker,period.on(0),240);await evening(f,worker,period.on(1),2);await evening(f,worker,period.on(2),3);await overtimeDay(f,worker,period.on(6),60);
  expect(await recordedAs(worker,period.on(1))).toEqual({kind:'assignedPattern',day:'workday',source:'roster-shift'});
  expect(await recordedAs(worker,period.on(2))).toEqual({kind:'assignedPattern',day:'workday',source:'default-shift-rest'});
  await sendDays(ctx,run,worker,[0,1,2,6].map(period.on));
  await generatePayslips(ctx,{batchId:run});
  const slip=await payslipOf(run,worker),limit=payslipOvertimeMonthlyLimit(slip.statutory)!;
  // 4, 2 and 1 hours count: 5 within and 2 above. The 3 of the Off Day are only listed.
  expect(hours(limit)).toEqual(['7.00','5.00','2.00']);
  expect(limit.days.map(row=>[row.date,...[row.worked,row.total,row.within,row.above].map(overtimeLimitHoursText)])).toEqual([
   [period.on(0),'4.00','4.00','4.00','0.00'],[period.on(1),'2.00','6.00','1.00','1.00'],[period.on(6),'1.00','7.00','0.00','1.00']]);
  expect(limit.notCounted.map(row=>[row.dayClass,overtimeLimitHoursText(row.minutes)])).toEqual([['off','3.00']]);
  // (5 + 3) x 40.00 = 320.00 and 2 x 25.00 = 50.00.
  expect(overtimeItems(slip.statutory)).toEqual({OTN:{qty:8,unit:'hours',amount:'320.00',lines:3},OTX:{qty:2,unit:'hours',amount:'50.00',lines:2}});
 },240_000);
});

describe('e51a0471 · whose limit, and from when',()=>{
 it('an employee without a pattern line in the run is not mentioned, and each employee is split on their own hours',async()=>{
  const ruleId=await limitGroup(f,{name:'Fictional pair group',limit:limitOf(6,excess)});
  const one=await limitWorker(f,{ruleId,versionId,name:'Fictional first worker'}),two=await limitWorker(f,{ruleId,versionId,name:'Fictional second worker'}),none=await limitWorker(f,{ruleId,versionId,name:'Fictional third worker'});
  const run=await openRun(ctx,b.companyId,period.period);
  await workAndSend(f,run,one,[[period.on(0),240],[period.on(1),240]]);await workAndSend(f,run,two,[[period.on(0),240]]);
  await generatePayslips(ctx,{batchId:run});
  const figures=async(id:string)=>{const limit=payslipOvertimeMonthlyLimit((await payslipOf(run,id)).statutory);return limit&&hours(limit);};
  expect([await figures(one),await figures(two),await figures(none)]).toEqual([['8.00','6.00','2.00'],['4.00','4.00','0.00'],null]);
 },240_000);
});
