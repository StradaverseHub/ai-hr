/** Board e51a0471 — Limitation of Overtime Work: which rule governs a cut-off period, for whom, from which day, and what an
 * earlier payroll run has already used of it. Real clocks and transfers; the figures are worked out by hand beside each case.
 * Normal Overtime pays RM 40.00 an hour, the first chosen item RM 25.00 and the second RM 30.00. */
import {and,eq,isNull} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {setPayrollConfig} from '../core/payroll-config';
import {addCalendarDays} from '../lib/hr-date-calendar';
import {overtimeLimitHoursText,overtimeLimitRefusalOf,payslipOvertimeMonthlyLimit,type OvertimeMonthlyLimitEvidence} from '../lib/overtime-monthly-limit';
import {closeBatch,generatePayslips,readPayrollOvertimePatternCashTx} from '../packs/payroll/service';
import {reprocessSelectedEmployees} from '../core/payroll';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {insertRevision,pricedEarning,type FixtureScope} from './helpers/overtime-rules-fixture';
import {REASON,cutOffWindow,daysWithoutSetting,evening,hourPattern,limitGroup,limitOf,limitWorker,openCutOffPeriod,openRun,overtimeDay,overtimeItems,payslipOf,recordedAs,sendDays,settingPolicy,workAndSend} from './helpers/overtime-limit-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope,normal:string,first:string,second:string;
const hrDay=createPinnedHrDay(),day=hrDay.day;
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin();await resetDb();b=await seedBase();
 await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components',null);
 await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);
 ctx=await entitledCtx(b);f={b,ctx,day};
 normal=await pricedEarning(f,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}});
 first=await pricedEarning(f,{code:'OTX',name:'Fictional First Excess',rule:{kind:'per_hour',rate:25}});
 second=await pricedEarning(f,{code:'OTY',name:'Fictional Second Excess',rule:{kind:'per_hour',rate:30}});
},120_000);
const hours=(row:OvertimeMonthlyLimitEvidence|null|undefined)=>row?[row.worked,row.within,row.above].map(overtimeLimitHoursText):null;
/** The split Payroll would post for a run, by employee. */
async function splits(run:string){const cash=await withTenant(ctx,tx=>readPayrollOvertimePatternCashTx(tx,ctx,{batchId:run}));return cash.monthlyLimits??new Map<string,OvertimeMonthlyLimitEvidence>();}

describe('e51a0471 · the rule of a period is the one in force on its first day',()=>{
 it('a change, a new limit or another group inside the period waits for the next one; a joiner takes the rule of their first day',async()=>{
  const period=await openCutOffPeriod(f),versionId=await hourPattern(f,{name:'Fictional hours',itemId:normal});
  const changed=await limitGroup(f,{name:'Fictional changed group',limit:limitOf(6,first)}),late=await limitGroup(f,{name:'Fictional late group'}),steady=await limitGroup(f,{name:'Fictional steady group',limit:limitOf(6,first)});
  const [before]=await owner.db.select({id:s.attendanceGroupPolicyRevision.id}).from(s.attendanceGroupPolicyRevision).where(eq(s.attendanceGroupPolicyRevision.ruleId,changed));
  // From the sixth day of the period: 2 hours and another item for the first group, a first limit for the second.
  const next=await insertRevision(f,{ruleId:changed,ordinal:2,effectiveFrom:period.on(5),policy:settingPolicy(limitOf(2,second))});
  await insertRevision(f,{ruleId:late,ordinal:2,effectiveFrom:period.on(5),policy:settingPolicy(limitOf(2,second))});
  const worker=(ruleId:string,name:string)=>limitWorker(f,{ruleId,versionId,name});
  const kept=await worker(changed,'Fictional kept worker'),open=await worker(late,'Fictional open worker'),moved=await worker(steady,'Fictional moved worker'),entered=await worker(late,'Fictional entered worker'),joiner=await worker(changed,'Fictional joining worker');
  // The joiner's first day is the seventh of the period.
  await owner.db.update(s.employment).set({hiredOn:period.on(6)}).where(eq(s.employment.id,joiner));await owner.db.update(s.assignment).set({validFrom:period.on(6)}).where(eq(s.assignment.employmentId,joiner));
  const run=await openRun(ctx,b.companyId,period.period);
  for(const id of [kept,open])await workAndSend(f,run,id,[[period.on(0),240],[period.on(8),240]]);
  await workAndSend(f,run,joiner,[[period.on(8),240]]);
  // After the first day one leaves the limited group and the other enters it: each is rostered on the other's shift, and the group
  // comes with the shift.
  const shiftOf=async(id:string)=>(await owner.db.select({shiftId:s.employment.defaultShiftId}).from(s.employment).where(eq(s.employment.id,id)))[0].shiftId,[from,to]=[await shiftOf(moved),await shiftOf(entered)];
  await owner.db.insert(s.rosterAssignment).values([[moved,to],[entered,from]].map(([employmentId,shiftId])=>({tenantId:b.tenantId,employmentId:employmentId!,shiftId,shiftDate:period.on(8)})));
  for(const id of [moved,entered])await workAndSend(f,run,id,[[period.on(0),240],[period.on(8),240]]);

  const found=await splits(run);
  // 8 hours each. Kept and moved: the 6 hours of the first day. Open and entered: no limit until the next period.
  expect([kept,moved,open,entered].map(id=>hours(found.get(id)))).toEqual([['8.00','6.00','2.00'],['8.00','6.00','2.00'],null,null]);
  expect(found.get(kept)).toMatchObject({revisionId:before.id,ruleId:changed,excessItem:{id:first}});expect(found.get(moved)).toMatchObject({ruleId:steady,excessItem:{id:first}});
  // The joiner starts after the change: 2 hours, the second item, counted from their first day.
  expect(hours(found.get(joiner))).toEqual(['4.00','2.00','2.00']);
  expect(found.get(joiner)).toMatchObject({revisionId:next,excessItem:{id:second},window:{from:period.from,to:period.to},countedFrom:period.on(6)});

  // The next period has the changed rule from its first day, and starts from nothing.
  const following=cutOffWindow(addCalendarDays(period.to,1)),later=await openRun(ctx,b.companyId,following.period);
  await workAndSend(f,later,kept,[[following.on(0),180]]);await workAndSend(f,later,open,[[following.on(0),180]]);
  const after=await splits(later);
  expect([kept,open].map(id=>hours(after.get(id)))).toEqual([['3.00','2.00','1.00'],['3.00','2.00','1.00']]);expect(after.get(kept)).toMatchObject({earlier:null,excessItem:{id:second}});
 },300_000);
 it('a rest day at the start of the period does not hide the group an employee has through their shift',async()=>{
  const period=await openCutOffPeriod(f),versionId=await hourPattern(f,{name:'Fictional hours',itemId:normal}),ruleId=await limitGroup(f,{name:'Fictional shift group',limit:limitOf(2,first)});
  const worker=await limitWorker(f,{ruleId,versionId,name:'Fictional shift worker'});
  await owner.db.insert(s.rosterAssignment).values({tenantId:b.tenantId,employmentId:worker,shiftDate:period.on(0),isRestDay:true});
  await overtimeDay(f,worker,period.on(0),0);
  const run=await openRun(ctx,b.companyId,period.period);await workAndSend(f,run,worker,[[period.on(1),240]]);
  expect(hours((await splits(run)).get(worker))).toEqual(['4.00','2.00','2.00']);
 },240_000);
 it('after a transfer each company counts its own part of the period, from the first day there and under its own rule',async()=>{
  const period=await openCutOffPeriod(f),[{id:other}]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional Second Sdn Bhd'}).returning({id:s.company.id});
  const [{id:departmentId}]=await owner.db.insert(s.department).values({tenantId:b.tenantId,companyId:other,name:'Fictional second department'}).returning({id:s.department.id});
  await setPayrollConfig(ctx,{companyId:other,overtimeCutOffDay:Number(period.from.slice(8))});
  const versionId=await hourPattern(f,{name:'Fictional hours',itemId:normal,companyIds:[b.companyId,other]}),ruleId=await limitGroup(f,{name:'Fictional shared group',limit:limitOf(6,first)});
  await insertRevision(f,{ruleId,ordinal:1,effectiveFrom:day(1),policy:settingPolicy(limitOf(3,second)),companyId:other});
  const worker=await limitWorker(f,{ruleId,versionId,name:'Fictional transferred worker'});
  const [current]=await owner.db.select().from(s.assignment).where(and(eq(s.assignment.employmentId,worker),isNull(s.assignment.supersededAt)));
  await owner.db.update(s.assignment).set({validTo:period.on(10)}).where(eq(s.assignment.id,current.id));
  await owner.db.insert(s.assignment).values({tenantId:b.tenantId,employmentId:worker,companyId:other,departmentId,employmentType:'full_time',validFrom:period.on(10)});
  const here=await openRun(ctx,b.companyId,period.period),there=await openRun(ctx,other,period.period);
  await workAndSend(f,here,worker,[[period.on(2),300],[period.on(4),120]]);const a=(await splits(here)).get(worker);
  // On the tenth day the employment belongs to the second company, which pays what is worked from then on.
  await owner.db.update(s.employment).set({companyId:other}).where(eq(s.employment.id,worker));
  await workAndSend(f,there,worker,[[period.on(12),240]]);const c=(await splits(there)).get(worker);
  expect([hours(a),hours(c)]).toEqual([['7.00','6.00','1.00'],['4.00','3.00','1.00']]);
  expect(a).toMatchObject({countedFrom:period.from,excessItem:{id:first},earlier:null});expect(c).toMatchObject({countedFrom:period.on(10),excessItem:{id:second},earlier:null});
 },300_000);
});

describe('e51a0471 · what an earlier run has used counts first',()=>{
 /** A period that ends on the 14th to 27th, so that a cut-off day ten days earlier gives the next month a period sharing its last days. */
 async function sharedDays(){
  const from=Array.from({length:20},(_,index)=>day(index+2)).find(date=>Number(date.slice(8))>=15&&Number(date.slice(8))<=28)!,start=Number(from.slice(8));
  await setPayrollConfig(ctx,{companyId:b.companyId,overtimeCutOffDay:start});
  const early=cutOffWindow(from),next=cutOffWindow(addCalendarDays(early.to,1).slice(0,8)+String(start-10).padStart(2,'0'));
  return {early,next,moveCutOff:()=>setPayrollConfig(ctx,{companyId:b.companyId,overtimeCutOffDay:start-10})};
 }
 it('two runs share days of a period: the later one starts from the hours of the first, whose closed payslip never changes',async()=>{
  const {early,next,moveCutOff}=await sharedDays(),versionId=await hourPattern(f,{name:'Fictional hours',itemId:normal}),ruleId=await limitGroup(f,{name:'Fictional shared days group',limit:limitOf(8,first)});
  const worker=await limitWorker(f,{ruleId,versionId,name:'Fictional late worker'}),one=await openRun(ctx,b.companyId,early.period);
  // The first run pays 6 hours on a day both periods hold, and 5 on a day only the first one holds.
  await workAndSend(f,one,worker,[[early.on(1),300],[next.on(2),360]]);
  await generatePayslips(ctx,{batchId:one});await closeBatch(ctx,{batchId:one});
  const closed=await payslipOf(one,worker);expect(hours(payslipOvertimeMonthlyLimit(closed.statutory))).toEqual(['11.00','8.00','3.00']);
  // 6 more hours, worked two days later and approved after the first run closed, are paid by the next one.
  await moveCutOff();const two=await openRun(ctx,b.companyId,next.period);
  await workAndSend(f,two,worker,[[next.on(4),360]]);
  await generatePayslips(ctx,{batchId:two});
  const slip=await payslipOf(two,worker),limit=payslipOvertimeMonthlyLimit(slip.statutory)!;
  // 8 less the 6 already posted leaves 2: 2 x 40.00 = 80.00 and 4 x 25.00 = 100.00.
  expect(hours(limit)).toEqual(['6.00','2.00','4.00']);expect(limit.earlier).toEqual({minutes:{numerator:'360',denominator:'1'},payPeriods:[early.period]});
  expect(limit.days.map(row=>[row.date,...[row.worked,row.total,row.within,row.above].map(overtimeLimitHoursText)])).toEqual([[next.on(4),'6.00','12.00','2.00','4.00']]);
  expect(overtimeItems(slip.statutory)).toEqual({OTN:{qty:2,unit:'hours',amount:'80.00',lines:2},OTX:{qty:4,unit:'hours',amount:'100.00',lines:1}});
  expect(await payslipOf(one,worker),'the closed payslip').toEqual(closed);
 },300_000);
 it('of an earlier run only working-day hours count, also on days of a group without a setting',async()=>{
  const {early,next,moveCutOff}=await sharedDays(),versionId=await hourPattern(f,{name:'Fictional hours',itemId:normal}),ruleId=await limitGroup(f,{name:'Fictional shared days group',limit:limitOf(8,first)});
  const worker=await limitWorker(f,{ruleId,versionId,name:'Fictional rostered worker'}),one=await openRun(ctx,b.companyId,early.period);
  // 1 hour under the setting; then, on the shift of another group, 3 hours of a working day and 2 of an Off Day.
  await daysWithoutSetting(f,worker,[next.on(2),next.on(3)],next.on(3));
  await overtimeDay(f,worker,next.on(0),60);await evening(f,worker,next.on(2),3);await evening(f,worker,next.on(3),2);
  expect([(await recordedAs(worker,next.on(2)))?.kind,(await recordedAs(worker,next.on(3)))?.kind]).toEqual(['assignedPattern','assignedPattern']);
  await sendDays(ctx,one,worker,[0,2,3].map(next.on));
  await generatePayslips(ctx,{batchId:one});await closeBatch(ctx,{batchId:one});
  const closed=payslipOvertimeMonthlyLimit((await payslipOf(one,worker)).statutory)!;
  expect(hours(closed)).toEqual(['4.00','4.00','0.00']);expect(closed.notCounted.map(row=>[row.dayClass,overtimeLimitHoursText(row.minutes)])).toEqual([['off','2.00']]);
  await moveCutOff();const two=await openRun(ctx,b.companyId,next.period);
  await workAndSend(f,two,worker,[[next.on(7),360]]);await generatePayslips(ctx,{batchId:two});
  const slip=await payslipOf(two,worker),limit=payslipOvertimeMonthlyLimit(slip.statutory)!;
  // 8 less the 4 posted leaves 4: 4 x 40.00 = 160.00 and 2 x 25.00 = 50.00.
  expect(limit.earlier).toEqual({minutes:{numerator:'240',denominator:'1'},payPeriods:[early.period]});expect(hours(limit)).toEqual(['6.00','4.00','2.00']);
  expect(overtimeItems(slip.statutory)).toEqual({OTN:{qty:4,unit:'hours',amount:'160.00',lines:2},OTX:{qty:2,unit:'hours',amount:'50.00',lines:1}});
 },300_000);
 it('a run whose split no longer matches what its payslips recorded does not close until it is worked out again',async()=>{
  const {early,next,moveCutOff}=await sharedDays(),versionId=await hourPattern(f,{name:'Fictional hours',itemId:normal}),ruleId=await limitGroup(f,{name:'Fictional shared days group',limit:limitOf(8,first)});
  const worker=await limitWorker(f,{ruleId,versionId,name:'Fictional changed worker'}),one=await openRun(ctx,b.companyId,early.period);
  await overtimeDay(f,worker,next.on(2),360);await overtimeDay(f,worker,next.on(4),360);await moveCutOff();
  const two=await openRun(ctx,b.companyId,next.period);await sendDays(ctx,two,worker,[next.on(4)]);await generatePayslips(ctx,{batchId:two});
  expect(hours(payslipOvertimeMonthlyLimit((await payslipOf(two,worker)).statutory))).toEqual(['6.00','6.00','0.00']);
  // The earlier run, still open under the earlier cut-off day, takes a day the two periods share.
  await setPayrollConfig(ctx,{companyId:b.companyId,overtimeCutOffDay:Number(early.from.slice(8))});await sendDays(ctx,one,worker,[next.on(2)]);await moveCutOff();
  const error=await closeBatch(ctx,{batchId:two}).then(()=>null,(e:unknown)=>e);
  expect(overtimeLimitRefusalOf(error)).toMatchObject({reason:'changed',n:1});expect((error as Error).message).toContain('Fictional changed worker');
  const [row]=await owner.db.select({status:s.payrollBatch.status}).from(s.payrollBatch).where(eq(s.payrollBatch.id,two));expect(row.status).toBe('processed');
  // What the message asks for: reprocess the employee it names. Then the run closes.
  await setModule(b.tenantId,'multi_cycle_payroll','active');ctx=await entitledCtx(b);
  await reprocessSelectedEmployees(ctx,{batchId:two,employmentIds:[worker],reason:REASON});
  expect(hours(payslipOvertimeMonthlyLimit((await payslipOf(two,worker)).statutory))).toEqual(['6.00','2.00','4.00']);
  await closeBatch(ctx,{batchId:two});
 },300_000);
});
