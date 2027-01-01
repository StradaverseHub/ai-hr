/** Board e51a0471 — Limitation of Overtime Work: what the chosen pay item may be, how it prices the hours above the maximum, and
 * what Payroll says when it cannot. Real clocks, transfers and payslips; every expected figure is worked out by hand.
 *
 * Normal Overtime pays RM 40.00 an hour. Where the basic salary is RM 3,000.00, under the RM 4,000.00 overtime wage ceiling, one
 * working-day hour has a legal minimum of 1.5 x (3,000 / 26 / 8 = 14.42) = 21.63, so a 6-hour day has one of 129.78.
 * A 6-hour day is 15 minutes before the shift and 5 h 45 m after it, so it is recorded as two lines. */
import {eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {savePayFormula} from '../core/pay-formula';
import {pendingBatchMoney} from '../core/payroll-view';
import {resetProcessedBatch} from '../core/payroll';
import {accrueToil,setToilPolicy} from '../core/toil';
import {formatDmy} from '../lib/date-display';
import {overtimeLimitHoursText,overtimeLimitRefusalOf,payslipOvertimeMonthlyLimit} from '../lib/overtime-monthly-limit';
import {assignPolicy,createPolicy,generatePayslips,reasonForPayrollError,readPayrollOvertimePatternCashTx} from '../packs/payroll/service';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';
import {pricedEarning,type FixtureScope} from './helpers/overtime-rules-fixture';
import {REASON,hourPattern,limitGroup,limitOf,limitWorker,openCutOffPeriod,openRun,overtimeDay,overtimeItems,payslipOf,sendDays,workAndSend,type LimitWindow} from './helpers/overtime-limit-fixture';

let b:Base,ctx:SessionContext,f:FixtureScope,period:LimitWindow,normal:string;
const hrDay=createPinnedHrDay(),day=hrDay.day;
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>hrDay.release());
beforeEach(async()=>{
 hrDay.pin();await resetDb();b=await seedBase();
 for(const module of ['attendance','payroll','toil'])await setModule(b.tenantId,module,'active');await setModule(b.tenantId,'typed_pay_components','active');
 await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);await setSetting(b.tenantId,'payroll.reset_enabled',true);
 ctx=await entitledCtx(b);f={b,ctx,day};period=await openCutOffPeriod(f);
 // A Formula ID is worked out in the company's one regular payroll cycle.
 await owner.db.insert(s.payrollCycle).values({tenantId:b.tenantId,companyId:b.companyId,name:'Fictional monthly',code:'MONTHLY',runType:'regular'});
 normal=await pricedEarning(f,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}});
},120_000);
const excessItem=(rule:s.PayRule)=>pricedEarning(f,{code:'OTX',name:'Fictional OT Excess Allowance',rule});
const ITEM='OTX · Fictional OT Excess Allowance';
/** A maximum of 4 hours, and a day of 4 hours, one of 6 that is wholly above it or one of 6 that crosses it. */
async function limited(p:{excess:string;hours?:number;dayHours?:string;salary?:number;before?:(employmentId:string)=>Promise<unknown>}){
 const ruleId=await limitGroup(f,{name:'Fictional item group',limit:limitOf(p.hours??4,p.excess)}),versionId=await hourPattern(f,{name:'Fictional hours',itemId:normal,dayHours:p.dayHours});
 const worker=await limitWorker(f,{ruleId,versionId,name:'Fictional item worker'});
 if(p.salary)await owner.db.update(s.compensation).set({basicSalary:p.salary.toFixed(2)}).where(eq(s.compensation.employmentId,worker));
 await p.before?.(worker);
 return {ruleId,versionId,worker,run:await openRun(ctx,b.companyId,period.period)};
}
async function refused(run:string){
 const error=await generatePayslips(ctx,{batchId:run}).then(()=>null,(e:unknown)=>e);if(!(error instanceof Error))throw Error('Expected a refusal');
 const [row]=await owner.db.select({status:s.payrollBatch.status}).from(s.payrollBatch).where(eq(s.payrollBatch.id,run));expect(row.status,'the run stays a draft').toBe('draft');
 return error;
}

describe('e51a0471 · how the chosen item prices the hours above',()=>{
 it('by the day: 16 hours above are 2 days of 8 hours, 2 x 200.00',async()=>{
  const {run,worker}=await limited({excess:await excessItem({kind:'per_day',rate:200}),dayHours:'8'});
  await workAndSend(f,run,worker,[[period.on(0),600],[period.on(1),600]]);
  await generatePayslips(ctx,{batchId:run});
  const slip=await payslipOf(run,worker);
  // 20 hours: 4 within at 40.00 = 160.00; 6 + 10 above = 0.75 + 1.25 days at 200.00 = 400.00.
  expect(slip.overtimePay).toBe('560.00');
  expect(overtimeItems(slip.statutory)).toMatchObject({OTN:{amount:'160.00'},OTX:{amount:'400.00',lines:4}});
  expect(overtimeLimitHoursText(payslipOvertimeMonthlyLimit(slip.statutory)!.above)).toBe('16.00');
 },240_000);
 it('by a Formula ID: the formula receives the hours above once for the employee, not once a day',async()=>{
  // 100.00 for any number of hours, and 10.00 for each: twice a day it would pay the 100.00 twice.
  await savePayFormula(ctx,{formulaId:'FICTIONAL_EXCESS',description:'Fictional excess formula',method:'write',source:'Return 100 + {#Input} * 10'});
  const {run,worker}=await limited({excess:await excessItem({kind:'formula_builder',formulaId:'FICTIONAL_EXCESS',dependencies:[]})});
  await workAndSend(f,run,worker,[[period.on(0),240],[period.on(1),360],[period.on(2),90]]);
  await generatePayslips(ctx,{batchId:run});
  const slip=await payslipOf(run,worker);
  // 7.5 hours above: 100 + 75 = 175.00. Within: 4 x 40.00 = 160.00.
  expect(overtimeItems(slip.statutory)).toMatchObject({OTN:{qty:4,amount:'160.00'},OTX:{qty:7.5,unit:'hours',amount:'175.00',lines:3}});expect(slip.overtimePay).toBe('335.00');
 },240_000);
 it('where Normal Overtime is a Formula ID, its Input is only the hours within the maximum',async()=>{
  await savePayFormula(ctx,{formulaId:'FICTIONAL_NORMAL',description:'Fictional normal formula',method:'write',source:'Return {#Input} * 30'});
  normal=await pricedEarning(f,{code:'OTF',name:'Fictional Formula Overtime',rule:{kind:'formula_builder',formulaId:'FICTIONAL_NORMAL',dependencies:[]}});
  const {run,worker}=await limited({excess:await excessItem({kind:'per_hour',rate:25})});
  await workAndSend(f,run,worker,[[period.on(0),360]]);
  await generatePayslips(ctx,{batchId:run});
  // 4 x 30.00 = 120.00 and 2 x 25.00 = 50.00.
  expect(overtimeItems((await payslipOf(run,worker)).statutory)).toMatchObject({OTF:{qty:4,amount:'120.00'},OTX:{qty:2,amount:'50.00'}});
 },240_000);
});

describe('e51a0471 · when the chosen item cannot take the hours',()=>{
 it('archived after the save: Payroll names it, on the draft run and when processing; nobody above the maximum, nothing to refuse',async()=>{
  const excess=await excessItem({kind:'per_hour',rate:25}),{run,worker}=await limited({excess});
  await workAndSend(f,run,worker,[[period.on(0),240]]);
  await owner.db.update(s.payComponent).set({archivedAt:new Date()}).where(eq(s.payComponent.id,excess));
  await generatePayslips(ctx,{batchId:run});
  expect((await payslipOf(run,worker)).overtimePay,'4 hours, all within').toBe('160.00');
  await resetProcessedBatch(ctx,{batchId:run,reason:REASON});
  await workAndSend(f,run,worker,[[period.on(1),60]]);
  const error=await refused(run);
  expect(error).toMatchObject({name:'OvertimePayrollError',code:'mapping'});
  expect(overtimeLimitRefusalOf(error)).toEqual({reason:'item',item:ITEM});expect(error.message).toContain(ITEM);
  expect(reasonForPayrollError(error)).toBe('OVERTIME_LIMIT');
  expect((await pendingBatchMoney(ctx,{batchId:run})).formulaOvertimeReview).toMatchObject({status:'unavailable',code:'mapping',limit:{reason:'item',item:ITEM}});
  await owner.db.update(s.payComponent).set({archivedAt:null}).where(eq(s.payComponent.id,excess));
  await generatePayslips(ctx,{batchId:run});expect((await payslipOf(run,worker)).overtimePay).toBe('185.00');
 },240_000);
 it('its contribution settings no longer those of overtime, or it no longer prices hours',async()=>{
  const excess=await excessItem({kind:'per_hour',rate:25}),{run,worker}=await limited({excess});await workAndSend(f,run,worker,[[period.on(0),300]]);
  const change=(set:Partial<typeof s.payComponent.$inferInsert>)=>owner.db.update(s.payComponent).set(set).where(eq(s.payComponent.id,excess));
  const [{includedInEpf}]=await owner.db.select().from(s.payComponent).where(eq(s.payComponent.id,excess));
  await change({includedInEpf:!includedInEpf});expect(overtimeLimitRefusalOf(await refused(run))).toEqual({reason:'item',item:ITEM});
  await change({includedInEpf,rule:{kind:'fixed'}});expect(overtimeLimitRefusalOf(await refused(run))).toEqual({reason:'item',item:ITEM});
 },240_000);
 it('priced by the day, where the Overtime Pattern does not say how long a day is',async()=>{
  const {run,worker}=await limited({excess:await excessItem({kind:'per_day',rate:200})});await workAndSend(f,run,worker,[[period.on(0),300]]);
  expect(overtimeLimitRefusalOf(await refused(run))).toEqual({reason:'dayLength',item:ITEM});
 },240_000);
});

describe('e51a0471 · the tax code of an overtime item',()=>{
 const TAXED={pcbRemunerationType:'additional',pcbExemptionCode:'PCB_TAXABLE'} as const;
 const classify=(id:string,set:Partial<typeof s.payComponent.$inferInsert>)=>owner.db.update(s.payComponent).set(set).where(eq(s.payComponent.id,id));
 const paid=async(run:string,worker:string)=>{const slip=await payslipOf(run,worker),stored=slip.statutory as Record<string,unknown>;
  // Every amount the payslip holds: tax, EPF, SOCSO, EIS and the levy, of the employee and of the employer.
  return {overtime:slip.overtimePay,gross:slip.grossPay,deductions:slip.totalDeductions,net:slip.netPay,cost:slip.employerCost,
   amounts:Object.fromEntries(Object.entries(stored).filter(([,value])=>typeof value==='number'))};};
 it('a code that exempts nothing pays, taxes and contributes exactly as no code at all',async()=>{
  // Two employees with the same salary and the same hours in one run: the items of the one have no code, those of the other have it.
  // A day is bound to the everyday item as it was when the day was recorded, so the code is there before the pattern is.
  const worker=async(name:string,itemId:string,excess:string)=>{
   const id=await limitWorker(f,{ruleId:await limitGroup(f,{name:name+' group',limit:limitOf(4,excess)}),versionId:await hourPattern(f,{name:name+' hours',itemId}),name});
   await owner.db.update(s.compensation).set({basicSalary:'9000.00'}).where(eq(s.compensation.employmentId,id));return id;};
  const codedNormal=await pricedEarning(f,{code:'OTNT',name:'Fictional Taxed Overtime',rule:{kind:'per_hour',rate:40}}),codedExcess=await pricedEarning(f,{code:'OTXT',name:'Fictional Taxed Excess',rule:{kind:'per_hour',rate:25}});
  for(const id of [codedNormal,codedExcess])await classify(id,TAXED);
  const plain=await worker('Fictional plain',normal,await excessItem({kind:'per_hour',rate:25})),coded=await worker('Fictional coded',codedNormal,codedExcess);
  const run=await openRun(ctx,b.companyId,period.period);
  for(const id of [plain,coded])await workAndSend(f,run,id,[[period.on(0),360]]);
  await generatePayslips(ctx,{batchId:run});
  // 4 x 40.00 within and 2 x 25.00 above, each on its own items.
  expect(overtimeItems((await payslipOf(run,plain)).statutory)).toMatchObject({OTN:{amount:'160.00'},OTX:{amount:'50.00'}});
  expect(overtimeItems((await payslipOf(run,coded)).statutory)).toMatchObject({OTNT:{amount:'160.00'},OTXT:{amount:'50.00'}});
  const without=await paid(run,plain);
  expect(without.overtime).toBe('210.00');expect(without.amounts).toMatchObject({pcb:expect.any(Number),epfEmployee:expect.any(Number),socsoEmployee:expect.any(Number)});expect(without.amounts.pcb).toBeGreaterThan(0);
  expect(await paid(run,coded)).toEqual(without);
 },240_000);
 it('days are sent and paid without a limit too, where the item has that code',async()=>{
  await classify(normal,TAXED);
  const worker=await limitWorker(f,{ruleId:await limitGroup(f,{name:'Fictional open group'}),versionId:await hourPattern(f,{name:'Fictional open hours',itemId:normal}),name:'Fictional open worker'});
  const run=await openRun(ctx,b.companyId,period.period);await workAndSend(f,run,worker,[[period.on(0),360]]);
  await generatePayslips(ctx,{batchId:run});expect((await payslipOf(run,worker)).overtimePay).toBe('240.00');
 },240_000);
 const EXEMPTING=['PCB_PERQUISITE','PCB_NON-TAXABLE','FICTIONAL_CODE'];
 it('a code that exempts part of the money, or one the country does not know, is still refused for the hours above',async()=>{
  const excess=await excessItem({kind:'per_hour',rate:25}),{run,worker}=await limited({excess});await workAndSend(f,run,worker,[[period.on(0),360]]);
  for(const pcbExemptionCode of EXEMPTING){await classify(excess,{...TAXED,pcbExemptionCode});expect(overtimeLimitRefusalOf(await refused(run)),pcbExemptionCode).toEqual({reason:'item',item:ITEM});}
  await classify(excess,TAXED);
  await generatePayslips(ctx,{batchId:run});expect((await payslipOf(run,worker)).overtimePay).toBe('210.00');
 },240_000);
 it('such a code is refused for the everyday item too, when its day is sent to Payroll',async()=>{
  const {run,worker}=await limited({excess:await excessItem({kind:'per_hour',rate:25})});
  // One day for each code, recorded while the item has that code; the last day has the plain taxable code and is accepted.
  for(const [index,pcbExemptionCode] of EXEMPTING.entries()){
   await classify(normal,{...TAXED,pcbExemptionCode});await overtimeDay(f,worker,period.on(index),360);
   const error=await sendDays(ctx,run,worker,[period.on(index)]).then(()=>null,(e:unknown)=>e);
   expect(error,pcbExemptionCode).toMatchObject({name:'OvertimePayrollError',code:'mapping'});expect(overtimeLimitRefusalOf(error),'the everyday item, not the limit').toBeNull();
  }
  await classify(normal,TAXED);await overtimeDay(f,worker,period.on(3),360);await sendDays(ctx,run,worker,[period.on(3)]);
 },240_000);
});

describe('e51a0471 · the legal minimum covers both parts of a day',()=>{
 it('the day that crosses passes on its two parts together; a day wholly above that pays too little is refused by name',async()=>{
  const {run,worker}=await limited({excess:await excessItem({kind:'per_hour',rate:20}),hours:2,salary:3000});
  // 2 x 40.00 + 4 x 20.00 = 160.00, above 129.78, although 4 hours at 20.00 alone are below their own 86.52.
  await workAndSend(f,run,worker,[[period.on(0),360]]);
  await generatePayslips(ctx,{batchId:run});expect((await payslipOf(run,worker)).overtimePay).toBe('160.00');
  const cash=await withTenant(ctx,tx=>readPayrollOvertimePatternCashTx(tx,ctx,{batchId:run}));
  expect(cash.lines.map(line=>[line.earningItemCode,line.floorEvidence.minimumMinorUnits]),'both parts carry the one minimum of the day').toEqual([['OTN','12978'],['OTN','12978'],['OTX','12978']]);
  await resetProcessedBatch(ctx,{batchId:run,reason:REASON});
  // The next day is wholly above: 6 x 20.00 = 120.00, below 129.78.
  await workAndSend(f,run,worker,[[period.on(1),360]]);
  const error=await refused(run),limit=overtimeLimitRefusalOf(error);
  expect(error).toMatchObject({code:'statutoryFloor'});expect(limit).toMatchObject({reason:'floor',item:ITEM,date:period.on(1)});
  expect(error.message).toContain('Fictional item worker');expect(error.message).toContain(formatDmy(period.on(1)));
 },240_000);
 // 80728604, owner decision of 1 January 2027: an Exact item whose cut takes a date below its minimum pays to the nearest sen. The
 // everyday item is a Formula ID and the chosen item an hourly rate, both at exactly the legal 21.63 an hour.
 const atTheLegalRate=async()=>{
  await savePayFormula(ctx,{formulaId:'FICTIONAL_LEGAL',description:'Fictional legal rate',method:'write',source:'Return {#Input} * 21.63'});
  normal=await pricedEarning(f,{code:'OTF',name:'Fictional Formula Overtime',rule:{kind:'formula_builder',formulaId:'FICTIONAL_LEGAL',dependencies:[]}});
  return limited({excess:await excessItem({kind:'per_hour',rate:21.63}),salary:3000});
 };
 it('two Exact items on one date: the part above is paid 32.45 where the minimum applies and 32.44 above the wage ceiling',async()=>{
  const {run,worker,ruleId,versionId}=await atTheLegalRate();
  // Basic salary 5,000.00, above the RM 4,000.00 ceiling.
  const colleague=await limitWorker(f,{ruleId,versionId,name:'Fictional higher paid worker'});
  for(const id of [worker,colleague])await workAndSend(f,run,id,[[period.on(0),330]]);
  await generatePayslips(ctx,{batchId:run});
  // 4 x 21.63 = 86.52 within and 1.5 x 21.63 = 32.445 above. The day's minimum is 5.5 x 21.63 = 118.965, kept as 118.97.
  const kept=await payslipOf(run,worker),cut=await payslipOf(run,colleague);
  expect(overtimeItems(kept.statutory)).toMatchObject({OTF:{qty:4,amount:'86.52'},OTX:{qty:1.5,amount:'32.45'}});expect(kept.overtimePay).toBe('118.97');
  expect(overtimeItems(cut.statutory)).toMatchObject({OTF:{qty:4,amount:'86.52'},OTX:{qty:1.5,amount:'32.44'}});expect(cut.overtimePay).toBe('118.96');
 },240_000);
 it('the part above over two dates adds up to what the item pays, and processing again pays the same',async()=>{
  const {run,worker}=await atTheLegalRate();
  await workAndSend(f,run,worker,[[period.on(0),300],[period.on(1),90]]);
  // Above: 1 hour of the first day and the 1.5 of the second, 2.5 x 21.63 = 54.075. Cut, 54.07 is 21.63 + 32.44 and the second day is
  // short of 32.45; to the nearest sen 54.08 is 21.63 + 32.45. Within: 86.52, so the first day has its 5 x 21.63 = 108.15.
  const paid=async()=>{const slip=await payslipOf(run,worker),cash=await withTenant(ctx,tx=>readPayrollOvertimePatternCashTx(tx,ctx,{batchId:run}));
   return {overtime:slip.overtimePay,items:overtimeItems(slip.statutory),lines:cash.lines.map(line=>[line.date,line.earningItemCode,line.amountMinorUnits].join(' ')).sort()};};
  await generatePayslips(ctx,{batchId:run});const first=await paid();
  expect(first).toMatchObject({overtime:'140.60',items:{OTF:{qty:4,amount:'86.52'},OTX:{qty:2.5,amount:'54.08'}}});
  expect(first.lines).toEqual([`${period.on(0)} OTF 8652`,`${period.on(0)} OTX 2163`,`${period.on(1)} OTX 3245`]);
  await resetProcessedBatch(ctx,{batchId:run,reason:REASON});await generatePayslips(ctx,{batchId:run});
  expect(await paid()).toEqual(first);
 },240_000);
});

describe('e51a0471 · what else decides the pay',()=>{
 it('the Payroll Policy hour cap is not applied as well where the limit is on; its money cap is, and a colleague without a limit keeps the hour cap',async()=>{
  const {run,ruleId,worker,versionId}=await limited({excess:await excessItem({kind:'per_hour',rate:25})});
  const colleague=await limitWorker(f,{ruleId:await limitGroup(f,{name:'Fictional open group'}),versionId,name:'Fictional capped worker'}),third=await limitWorker(f,{ruleId,versionId,name:'Fictional money worker'});
  const hourCap=await createPolicy(ctx,{companyId:b.companyId,name:'Fictional hour cap',policyType:'monthly',config:{overtime:{maxHoursPerMonth:3}}});
  const both=await createPolicy(ctx,{companyId:b.companyId,name:'Fictional both caps',policyType:'monthly',config:{overtime:{maxHoursPerMonth:3,maxAmount:200}}});
  await assignPolicy(ctx,{employmentId:worker,policyId:hourCap.id});await assignPolicy(ctx,{employmentId:colleague,policyId:hourCap.id});await assignPolicy(ctx,{employmentId:third,policyId:both.id});
  for(const id of [worker,colleague,third])await workAndSend(f,run,id,[[period.on(0),360]]);
  await generatePayslips(ctx,{batchId:run});
  // Limited: 4 x 40.00 + 2 x 25.00 = 210.00, not cut to 3 hours. Not limited: 6 x 40.00 = 240.00 cut to 3 of 6 hours, 120.00.
  expect((await payslipOf(run,worker)).overtimePay).toBe('210.00');expect((await payslipOf(run,colleague)).overtimePay).toBe('120.00');
  // The money cap of 200.00 still holds, and hours are not printed beside amounts it cut.
  const capped=await payslipOf(run,third);expect(capped.overtimePay).toBe('200.00');expect(Object.values(overtimeItems(capped.statutory)).some(row=>row.qty===null)).toBe(true);
 },300_000);
 it('overtime taken as Replacement Credit is not paid, so it uses none of the maximum',async()=>{
  await setToilPolicy(ctx,{companyId:b.companyId,enabled:true,accrualBasis:'hours_worked',expiryDays:90,onExpiry:'convert_to_pay',allowFirstScheduleEligible:false,autoAccrueOnApproval:false,
   carryForwardAtYearEnd:false,employeeRequestEnabled:true,extendedHoursEnabled:true,extendedHalfDayMinutes:60,extendedFullDayMinutes:120});
  // Taken as credit before the run opens, as the credit itself requires.
  const {run,worker}=await limited({excess:await excessItem({kind:'per_hour',rate:25}),hours:8,
   before:async employmentId=>{await overtimeDay(f,employmentId,period.on(0),240);await accrueToil(ctx,{employmentId,workedDate:period.on(0)});}});
  await overtimeDay(f,worker,period.on(1),240);await overtimeDay(f,worker,period.on(2),240);await sendDays(ctx,run,worker,[period.on(1),period.on(2)]);
  await generatePayslips(ctx,{batchId:run});
  const slip=await payslipOf(run,worker),limit=payslipOvertimeMonthlyLimit(slip.statutory)!;
  expect([limit.worked,limit.within,limit.above].map(overtimeLimitHoursText)).toEqual(['8.00','8.00','0.00']);expect(limit.days.map(row=>row.date)).toEqual([period.on(1),period.on(2)]);expect(slip.overtimePay).toBe('320.00');
 },240_000);
});
