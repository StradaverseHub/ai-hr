/** Board c6abbfa9 — an Overtime Settings range posts to a Pay Formula Builder (Formula ID) Pay Item in the range's own
 * Convert Unit, never converted, and the item's saved formula works out the money. Real canonical source -> calculation
 * -> transfer -> payslip. Every person, company, item and figure is invented.
 *
 * EXPECTED FIGURES ARE HAND-COMPUTED LITERALS, not read back from the code under test:
 *  - 09:00-10:30 is 90 minutes of overtime. A Minute range posts 90 (minutes); `{#Input} / 60 * 12.5` = 1.5 x 12.50 = 18.75.
 *    Had the minutes been converted to 1.5 hours first, the same formula would pay 0.31.
 *  - An Hours range posts 1.5 (hours); `{#Input} * 12.5` = 18.75 (90 minutes unconverted would pay 1,125.00).
 *  - A Days range with 8 hours in one day posts 120 / 480 = 0.25 (days) for 09:00-11:00; `{#Input} * 200` = 50.00
 *    (2 hours unconverted would pay 400.00).
 *  - Two days of 45 minutes are priced ONCE: 90 minutes / 60 x 12.50 = 18.75, split 9.38 + 9.37 by largest remainder.
 *    Priced day by day, each 45 / 60 x 12.50 = 9.375 rounds to 9.38, and the two days would pay 18.76.
 *  - Basic salary 3,000.00 is under the RM4,000 overtime wage ceiling: 1.5 workday hours have a legal minimum of
 *    1.5 x 1.5 x (3,000 / 26 / 8 = 14.42) = 32.45 (more on a rest day or holiday), above the formula's 18.75. Basic salary
 *    5,000.00 is above the ceiling, so no country minimum applies. */
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {and,eq} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {withTenant} from '../db/client';
import * as s from '../db/schema';
import type {PayRule} from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {requirePackFor} from '../localization/registry';
import {savePayFormula} from '../core/pay-formula';
import {setEmploymentPayComponent} from '../core/pay-components';
import {storedComponentLines,payItemLinesForBuckets,payItemQuantityUnitWord} from '../core/payslip-earning-lines';
import {createBatch,createPayComponent,prefillOvertimeFromAttendance,generatePayslips,overtimePatternTransferOptions,transferOvertimePatternToPayroll} from '../packs/payroll/service';
import {checkIn,checkOut,setAttendancePolicy,overtimePatternSetup,saveOvertimePatternDraft,validateOvertimePatternActivation,activateOvertimePattern,saveOvertimePatternAssignment,createOvertimeCalculationOwner,canonicalOvertimeInputTx,readOvertimeCalculationTx} from '../packs/attendance/service';
import {blankOvertimePattern} from '../lib/overtime-pattern-editor-scope';
import {withOvertimeDayTypes} from '../lib/overtime-pattern-guided';
import {overtimeSettingsToDefinition,type OvertimeSettings} from '../lib/overtime-pattern-settings';
import type {RoundingMethod} from '../lib/pay-item-rounding';
import {createPinnedHrDay} from './helpers/pinned-hr-day';

let b:Base;
const hrDay=createPinnedHrDay();
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{hrDay.pin();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components','active');await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);});
afterEach(()=>hrDay.release());
const at=(date:string)=>vi.setSystemTime(new Date(`${date}T12:00:00+08:00`));

type Ctx=Awaited<ReturnType<typeof entitledCtx>>;
/** A payable Overtime earning item with the pack's own statutory treatment (the transfer refuses any other). */
async function payItem(ctx:Ctx,rule:PayRule|null,displayCategory='overtime',name='Fictional overtime by formula',roundingMethod:RoundingMethod='none'){
 const pack=requirePackFor('MY'),seed=pack.payComponents.defaults.find(x=>x.code===pack.payComponents.backfillCodes.overtime)!;
 const code='OTF_'+randomUUID().slice(0,8).toUpperCase();
 const {id}=await createPayComponent(ctx,{...seed,code,name,label:name,prorates:false,roundingMethod,rule,displayCategory});
 return {id,code};
}
async function formulaItem(ctx:Ctx,source:string,displayCategory='overtime',roundingMethod:RoundingMethod='none'){
 const formulaId='FICTIONAL_OT_'+randomUUID().slice(0,8).toUpperCase();
 await savePayFormula(ctx,{formulaId,description:'Fictional overtime formula',method:'write',source});
 return {formulaId,item:await payItem(ctx,{kind:'formula_builder',formulaId,dependencies:[]},displayCategory,undefined,roundingMethod)};
}
/** The saved formula stops being available to Payroll (a deleted formula), as the formula owner records it. Fixture only:
 * the owner writes the lifecycle event directly, because the product refuses to delete a formula a Pay Item uses. */
async function retireFormula(formulaId:string){
 const [formula]=await owner.db.select({id:s.payFormula.id}).from(s.payFormula).where(and(eq(s.payFormula.tenantId,b.tenantId),eq(s.payFormula.formulaId,formulaId)));
 await owner.client.begin(async sql=>{await sql`set local session_replication_role = replica`;await sql`insert into pay_formula_event(tenant_id,formula_id,kind,detail,actor_id) values (${b.tenantId}::uuid,${formula.id}::uuid,'deleted','{"reason":"Fictional retirement"}'::jsonb,${b.adminUserId}::uuid)`;});
}
/** One employee clocked 09:00 to `out` on `date`; a range table carries no eligible-minutes formula, so the whole recorded
 * duration is the day's overtime. The run is the date's pay month, in the company's one regular payroll cycle. The process
 * clock stands at `clock` (default `date`): a later `date` with today's clock records attendance that captures no Personnel
 * context, whose database guard reads the real date. */
async function fixture(p:{date:string;clock?:string;out:string;basicSalary:number;item:(ctx:Ctx)=>Promise<{item:{id:string;code:string};formulaId?:string}>;settings:(itemId:string)=>OvertimeSettings}){
 at(p.clock??p.date);
 const ctx=await entitledCtx(b);
 await owner.db.insert(s.payrollCycle).values({tenantId:b.tenantId,companyId:b.companyId,name:'Fictional monthly',code:'MONTHLY',runType:'regular'});
 const e=await hireEmployee(ctx,{person:{fullName:'Fictional formula overtime worker',primaryEmail:`formula-ot-${randomUUID()}@example.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
 await setCompensation(ctx,{employmentId:e.employmentId,basicSalary:p.basicSalary,monthlyAllowance:0,effectiveFrom:'2024-01-01'});
 await setStatutoryProfileMY(ctx,{personId:e.personId,icNumber:'900101011234'});
 await setAttendancePolicy(ctx,{companyId:b.companyId,workStart:'09:00',workEnd:'17:00',breakMinutes:0,lateAfter:'09:00',halfDayBefore:'13:00',workingDays:[1,2,3,4,5,6,7]});
 await checkIn(ctx,{employmentId:e.employmentId,date:p.date,time:'09:00'});await checkOut(ctx,{employmentId:e.employmentId,date:p.date,time:p.out});
 const batch=await createBatch(ctx,{companyId:b.companyId,payPeriod:p.date.slice(0,7)});await prefillOvertimeFromAttendance(ctx,{batchId:batch.batchId});
 const {item,formulaId}=await p.item(ctx);
 const definition=overtimeSettingsToDefinition(withOvertimeDayTypes(blankOvertimePattern({code:'MYR',minorScale:2}),['workday','off_day','rest_day','holiday']),p.settings(item.id));
 const saved=await saveOvertimePatternDraft(ctx,{draft:{code:'OTR_'+randomUUID().slice(0,8),creationCompanyId:b.companyId,companyIds:[b.companyId],name:'Fictional formula ranges',description:'Fictional',definition}});
 return {ctx,e,batch,item,formulaId,saved,date:p.date};
}
type Fixture=Awaited<ReturnType<typeof fixture>>;
async function activate(f:Fixture){
 const validation=await validateOvertimePatternActivation(f.ctx,{versionId:f.saved.versionId,expectedRevision:f.saved.revision});expect(validation.issues).toEqual([]);
 await activateOvertimePattern(f.ctx,{versionId:f.saved.versionId,expectedRevision:f.saved.revision,validationDigest:validation.validationDigest!,effectiveFrom:f.date});
 await saveOvertimePatternAssignment(f.ctx,{versionId:f.saved.versionId,target:{type:'individual',employmentIds:[f.e.employmentId]},priority:1,from:f.date,to:null});
}
async function calculate(f:Fixture,date:string){
 const api=createOvertimeCalculationOwner(canonicalOvertimeInputTx);
 const calculation=await withTenant(f.ctx,async tx=>{const prepared=await api.prepareTx(tx,f.ctx,{employmentId:f.e.employmentId,date});const read=await readOvertimeCalculationTx(tx,f.ctx,{employmentId:f.e.employmentId,date});return api.recordTx(tx,f.ctx,{prepared,expectedCurrentRevision:read!.source.revision});});
 if(calculation.status!=='recorded'||!calculation.evaluation||calculation.evaluation.status!=='ready')throw new Error('The range fixture must produce a ready calculation: '+JSON.stringify(calculation));
 return {calculation,transfer:{employmentId:f.e.employmentId,date,expectedCalculationId:calculation.calculationId,expectedSourceRevision:calculation.revision,batchId:f.batch.batchId,reason:'Fictional verified transfer'}};
}
const oneRange=(unit:'minutes'|'hours'|'days',dayHours='')=>(itemId:string):OvertimeSettings=>({rows:[{from:'0',to:'',rounding:'none',roundTo:'',unit,earningItemId:itemId,remark:''}],dayHours});
async function slip(batchId:string){return (await owner.db.select().from(s.payslip).where(eq(s.payslip.batchId,batchId)))[0];}
type CashLine={amountMinorUnits:string;earningItemId:string;posted?:unknown}&Record<string,unknown>;
const cashLines=(statutory:unknown)=>(statutory as {overtimePatternCash:{sourceLines:CashLine[]}}).overtimePatternCash.sourceLines;
async function recordedLine(calculationId:string){return (await owner.db.select().from(s.attendanceOvertimeLine).where(eq(s.attendanceOvertimeLine.calculationId,calculationId)))[0];}

describe('Overtime Settings ranges posted to a Formula ID Pay Item in the Convert Unit (board c6abbfa9)',()=>{
 it('offers the item as "calculated by formula", posts 90 minutes as 90 minutes and pays the formula (90 / 60 x 12.50 = 18.75)',async()=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:5000,item:ctx=>formulaItem(ctx,'Return {#Input} / 60 * 12.5'),settings:oneRange('minutes')});
  const offered=(await overtimePatternSetup(f.ctx,{companyIds:[b.companyId]})).payItems.find(row=>row.id===f.item.id);
  expect(offered).toMatchObject({pricedBy:'formula',overtimeCategory:true});
  await activate(f);
  const {calculation,transfer}=await calculate(f,f.date);
  expect(await recordedLine(calculation.calculationId)).toMatchObject({amountMinorUnits:'0',quantityUnit:'minutes',quantityNumerator:'90',quantityDenominator:'1',componentId:f.item.id});
  const options=await overtimePatternTransferOptions(f.ctx,{employmentId:f.e.employmentId,date:f.date});
  expect(options.runs.find(run=>run.id===f.batch.batchId)).toMatchObject({transferable:true,refusal:null});
  expect((await transferOvertimePatternToPayroll(f.ctx,transfer)).status).toBe('transferred');
  await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  const paid=await slip(f.batch.batchId);
  expect(paid.overtimePay).toBe('18.75');
  // The cash line records what it posted (minutes, exactly 90) and the formula revision that priced it.
  const [line]=cashLines(paid.statutory);
  expect(line).toMatchObject({amountMinorUnits:'1875',earningItemId:f.item.id,posted:{pricing:'formula_builder',unit:'minutes',numerator:'90',denominator:'1',formulaId:expect.any(String),formulaRevisionId:expect.any(String)}});
  // The payslip shows the line with its Pay Item, quantity and Convert Unit.
  const shown=payItemLinesForBuckets(storedComponentLines(paid.statutory),['ot']).filter(row=>row.code===f.item.code);
  expect(shown.map(row=>[row.amount,row.inputQuantity])).toEqual([[18.75,{qty:90,unit:'minutes'}]]);
  expect(payItemQuantityUnitWord(shown[0].inputQuantity!)).toBe('minutesUnit');
 });
 it('posts an Hours range as hours with no conversion (1.5 x 12.50 = 18.75)',async()=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:5000,item:ctx=>formulaItem(ctx,'Return {#Input} * 12.5'),settings:oneRange('hours')});
  await activate(f);
  const {calculation,transfer}=await calculate(f,f.date);
  expect(await recordedLine(calculation.calculationId)).toMatchObject({quantityUnit:'hours',quantityNumerator:'3',quantityDenominator:'2'});
  await transferOvertimePatternToPayroll(f.ctx,transfer);await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  const paid=await slip(f.batch.batchId);
  expect(paid.overtimePay).toBe('18.75');
  expect(cashLines(paid.statutory)[0].posted).toMatchObject({unit:'hours',numerator:'3',denominator:'2'});
  expect(payItemLinesForBuckets(storedComponentLines(paid.statutory),['ot']).filter(row=>row.code===f.item.code).map(row=>row.inputQuantity)).toEqual([{qty:1.5,unit:'hours'}]);
 });
 it('posts a Days range as days with no conversion (120 / 480 = 0.25 day x 200.00 = 50.00)',async()=>{
  const f=await fixture({date:hrDay.today(),out:'11:00',basicSalary:5000,item:ctx=>formulaItem(ctx,'Return {#Input} * 200'),settings:oneRange('days','8')});
  await activate(f);
  const {calculation,transfer}=await calculate(f,f.date);
  expect(await recordedLine(calculation.calculationId)).toMatchObject({quantityUnit:'days',quantityNumerator:'1',quantityDenominator:'4'});
  await transferOvertimePatternToPayroll(f.ctx,transfer);await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  const paid=await slip(f.batch.batchId);
  expect(paid.overtimePay).toBe('50.00');
  expect(payItemLinesForBuckets(storedComponentLines(paid.statutory),['ot']).filter(row=>row.code===f.item.code).map(row=>row.inputQuantity)).toEqual([{qty:0.25,unit:'days'}]);
 });
 it('prices two days of minutes for one employee and item once, and allocates the exact cents (9.38 + 9.37 = 18.75, not 18.76)',async()=>{
  // Two calendar days in one pay month, both after today with the clock left at today: activation cannot backdate (in
  // the service and in the database), and only a current-day first clocking captures Personnel context, which the
  // database checks against the real date (run 50030536633 moved only the process clock to the second day and was refused).
  const [d1,d2]=hrDay.day(1).slice(0,7)===hrDay.day(2).slice(0,7)?[hrDay.day(1),hrDay.day(2)]:[hrDay.day(2),hrDay.day(3)];
  const f=await fixture({date:d1,clock:hrDay.today(),out:'09:45',basicSalary:5000,item:ctx=>formulaItem(ctx,'Return {#Input} / 60 * 12.5'),settings:oneRange('minutes')});
  await activate(f);
  const day1=await calculate(f,d1);
  expect((await transferOvertimePatternToPayroll(f.ctx,day1.transfer)).status).toBe('transferred');
  await checkIn(f.ctx,{employmentId:f.e.employmentId,date:d2,time:'09:00'});await checkOut(f.ctx,{employmentId:f.e.employmentId,date:d2,time:'09:45'});
  const day2=await calculate(f,d2);
  expect((await transferOvertimePatternToPayroll(f.ctx,day2.transfer)).status).toBe('transferred');
  await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  const paid=await slip(f.batch.batchId);
  expect(paid.overtimePay).toBe('18.75');
  const lines=cashLines(paid.statutory);
  expect(lines).toHaveLength(2);
  expect(lines.map(line=>line.amountMinorUnits).sort()).toEqual(['937','938']);
  expect(lines.map(line=>line.posted)).toEqual([expect.objectContaining({unit:'minutes',numerator:'45',denominator:'1'}),expect.objectContaining({unit:'minutes',numerator:'45',denominator:'1'})]);
 });
 it('stops the run with statutoryFloor when the formula pays below the legal minimum (18.75 < 32.45)',async()=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:3000,item:ctx=>formulaItem(ctx,'Return {#Input} / 60 * 12.5'),settings:oneRange('minutes')});
  await activate(f);
  const {transfer}=await calculate(f,f.date);
  const options=await overtimePatternTransferOptions(f.ctx,{employmentId:f.e.employmentId,date:f.date});
  expect(options.runs.find(run=>run.id===f.batch.batchId)).toMatchObject({transferable:false,refusal:'statutoryFloor'});
  const before=await owner.db.select().from(s.overtimeSourceSettlement);
  await expect(transferOvertimePatternToPayroll(f.ctx,transfer)).rejects.toMatchObject({code:'statutoryFloor'});
  expect(await owner.db.select().from(s.overtimeSourceSettlement)).toEqual(before);
 });
 it('refuses the transfer with mapping, writing nothing, when the formula cannot calculate (a zero divisor)',async()=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:5000,item:ctx=>formulaItem(ctx,'Return {#Input} / ({#Input} - {#Input})'),settings:oneRange('minutes')});
  await activate(f);
  const {transfer}=await calculate(f,f.date);
  const before=await owner.db.select().from(s.overtimeSourceSettlement);
  await expect(transferOvertimePatternToPayroll(f.ctx,transfer)).rejects.toMatchObject({code:'mapping'});
  expect(await owner.db.select().from(s.overtimeSourceSettlement)).toEqual(before);
 });
 it('refuses activation, and lists "no rate set", for a Formula ID item whose formula is no longer available',async()=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:5000,item:ctx=>formulaItem(ctx,'Return {#Input} / 60 * 12.5'),settings:oneRange('minutes')});
  await retireFormula(f.formulaId!);
  const refused=await validateOvertimePatternActivation(f.ctx,{versionId:f.saved.versionId,expectedRevision:f.saved.revision});
  expect(refused.issues).toEqual([expect.objectContaining({code:'invalid',path:'rates.0.tiers.0.mapping',severity:'error',detail:expect.stringContaining('Formula ID')})]);
  expect(refused.validationDigest).toBeFalsy();
  expect((await overtimePatternSetup(f.ctx,{companyIds:[b.companyId]})).payItems.find(row=>row.id===f.item.id)).toMatchObject({pricedBy:null});
 });
 it('refuses the transfer with mapping, writing nothing, when the formula stopped being available after activation',async()=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:5000,item:ctx=>formulaItem(ctx,'Return {#Input} / 60 * 12.5'),settings:oneRange('minutes')});
  await activate(f);
  const {transfer}=await calculate(f,f.date);
  await retireFormula(f.formulaId!);
  const before=await owner.db.select().from(s.overtimeSourceSettlement);
  await expect(transferOvertimePatternToPayroll(f.ctx,transfer)).rejects.toMatchObject({code:'mapping'});
  expect(await owner.db.select().from(s.overtimeSourceSettlement)).toEqual(before);
 });
 it('refuses activation of a Formula ID item outside the Overtime Payroll Category',async()=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:5000,item:ctx=>formulaItem(ctx,'Return {#Input} / 60 * 12.5','allowance'),settings:oneRange('minutes')});
  const refused=await validateOvertimePatternActivation(f.ctx,{versionId:f.saved.versionId,expectedRevision:f.saved.revision});
  expect(refused.issues).toEqual([expect.objectContaining({code:'invalid',path:'rates.0.tiers.0.mapping',severity:'error'})]);
  expect((await overtimePatternSetup(f.ctx,{companyIds:[b.companyId]})).payItems.find(row=>row.id===f.item.id)).toMatchObject({pricedBy:null,overtimeCategory:false});
 });
 it('still refuses an item with neither a rate nor a Formula ID, naming both ways to fix it',async()=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:5000,item:async ctx=>({item:await payItem(ctx,null,'overtime','Fictional OT no rate')}),settings:oneRange('minutes')});
  const refused=await validateOvertimePatternActivation(f.ctx,{versionId:f.saved.versionId,expectedRevision:f.saved.revision});
  expect(refused.issues).toEqual([expect.objectContaining({code:'invalid',path:'rates.0.tiers.0.mapping',severity:'error',detail:expect.stringMatching(/rate or Formula ID/)})]);
  expect(refused.validationDigest).toBeFalsy();
 });
 it('keeps a rate item\'s posting byte-identical: converted minutes, no posted record, no payslip quantity (90 min = 1.5 h x 40.00 = 60.00)',async()=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:5000,item:async ctx=>({item:await payItem(ctx,{kind:'per_hour',rate:40},'overtime','Fictional OT hourly')}),settings:oneRange('minutes')});
  expect((await overtimePatternSetup(f.ctx,{companyIds:[b.companyId]})).payItems.find(row=>row.id===f.item.id)).toMatchObject({pricedBy:'hours'});
  await activate(f);
  const {transfer}=await calculate(f,f.date);
  await transferOvertimePatternToPayroll(f.ctx,transfer);await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  const paid=await slip(f.batch.batchId);
  expect(paid.overtimePay).toBe('60.00');
  // The exact key set a rate line carried before c6abbfa9.
  const [line]=cashLines(paid.statutory);
  expect(Object.keys(line).sort()).toEqual(['amountMinorUnits','calculationId','date','dayType','earningItemCode','earningItemId','earningItemName','employmentId','evidence','floorEvidence','lineId','payableMinutes','settlementId','sourceId','sourceRevision','treatment']);
  const stamped=storedComponentLines(paid.statutory).filter(row=>row.code===f.item.code);
  expect(stamped).toHaveLength(1);expect(stamped[0]).not.toHaveProperty('inputQuantity');
 });
});

/** The rate of an overtime item never reads an ongoing item worked out by a saved formula, so having one changes nothing. */
describe('overtime of an employee who also has an ongoing item worked out by a saved formula',()=>{
 it('is priced at the rate of its Pay Item (1.5 h x 40.00 = 60.00) beside the ongoing item (5,000 x 0.1 = 500.00)',async()=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:5000,item:async ctx=>({item:await payItem(ctx,{kind:'per_hour',rate:40},'overtime','Fictional OT hourly')}),settings:oneRange('hours')});
  // An ordinary allowance: an item with the treatment of overtime would be added to the overtime pay of the payslip.
  const pack=requirePackFor('MY'),allowance=pack.payComponents.defaults.find(x=>x.code===pack.payComponents.backfillCodes.allowance)!;
  await savePayFormula(f.ctx,{formulaId:'FICTIONAL_SKILL',description:'Fictional skill allowance',method:'write',source:'Return {#Basic} * 0.1'});
  const ongoing=await createPayComponent(f.ctx,{...allowance,code:'SKILL',name:'Fictional skill allowance',label:'Fictional skill allowance',prorates:false,roundingMethod:'none',orpOvertime:false,
   rule:{kind:'formula_builder',formulaId:'FICTIONAL_SKILL',dependencies:[]},displayCategory:'allowance'});
  await setEmploymentPayComponent(f.ctx,{employmentId:f.e.employmentId,componentId:ongoing.id,amount:0,effectiveFrom:'2024-01-01',allowZeroAmount:true});
  await activate(f);
  const {transfer}=await calculate(f,f.date);
  const options=await overtimePatternTransferOptions(f.ctx,{employmentId:f.e.employmentId,date:f.date});
  expect(options.runs.find(run=>run.id===f.batch.batchId)).toMatchObject({transferable:true,refusal:null});
  expect((await transferOvertimePatternToPayroll(f.ctx,transfer)).status).toBe('transferred');
  await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  const paid=await slip(f.batch.batchId);
  expect(paid.overtimePay).toBe('60.00');
  expect(storedComponentLines(paid.statutory).filter(row=>row.code==='SKILL').map(row=>row.amount)).toEqual([500]);
 },120_000);
});

/** Board 80728604 — overtime posted by a pattern follows the Rounding of its Pay Item, once. Worked out by hand: 1.5 hours x 8.225 is
 * 12.3375, the amount of the other payroll paths in test/pay-item-rounding-one-result-80728604-db.test.ts. */
describe('80728604 · the Rounding of the Pay Item on overtime from attendance',()=>{
 it.each([['none','12.33'],['nearest_cent','12.34'],['nearest_5_cents','12.35'],['nearest','12.00'],['up','13.00'],['down','12.00']] as const)('%s pays %s for a Formula ID item',async(roundingMethod,expected)=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:5000,item:ctx=>formulaItem(ctx,'Return {#Input} * 8.225','overtime',roundingMethod),settings:oneRange('hours')});
  await activate(f);
  const {transfer}=await calculate(f,f.date);
  await transferOvertimePatternToPayroll(f.ctx,transfer);await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  const paid=await slip(f.batch.batchId);
  expect(paid.overtimePay).toBe(expected);
  expect(cashLines(paid.statutory).map(line=>line.amountMinorUnits)).toEqual([String(Math.round(Number(expected)*100))]);
  expect(storedComponentLines(paid.statutory).filter(row=>row.code===f.item.code).map(row=>Number(row.amount).toFixed(2))).toEqual([expected]);
 },120_000);
 it.each([['none','12.33'],['nearest_5_cents','12.35'],['up','13.00']] as const)('%s pays %s for an item with an hourly rate',async(roundingMethod,expected)=>{
  const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary:5000,item:async ctx=>({item:await payItem(ctx,{kind:'per_hour',rate:8.225},'overtime','Fictional OT hourly',roundingMethod)}),settings:oneRange('hours')});
  await activate(f);
  const {transfer}=await calculate(f,f.date);
  await transferOvertimePatternToPayroll(f.ctx,transfer);await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  expect((await slip(f.batch.batchId)).overtimePay).toBe(expected);
 },120_000);
});

/** Board 80728604, owner decision of 1 January 2027: where the cut of an Exact item takes overtime below its legal minimum, the item pays
 * the same calculation to the nearest sen. Basic 3,000: the hourly rate is 3,000 / 26 / 8 = 14.42, so an hour of overtime is at least
 * 21.63, 1.5 hours 32.445, kept as 32.45, and 2 hours 43.26. Above the wage ceiling (Basic 5,000) there is no minimum. */
describe('80728604 · an Exact item keeps overtime at its legal minimum',()=>{
 const LEGAL='Return {#Input} * 14.42 * 1.5',byFormula=(source:string,rounding?:RoundingMethod)=>(ctx:Ctx)=>formulaItem(ctx,source,'overtime',rounding);
 const byRate=(rate:number,rounding?:RoundingMethod)=>async(ctx:Ctx)=>({item:await payItem(ctx,{kind:'per_hour',rate},'overtime','Fictional OT hourly',rounding)});
 const worked=async(basicSalary:number,item:(ctx:Ctx)=>Promise<{item:{id:string;code:string}}>)=>{const f=await fixture({date:hrDay.today(),out:'10:30',basicSalary,item,settings:oneRange('hours')});await activate(f);return {f,...await calculate(f,f.date)};};
 it.each([
  ['a formula at exactly the legal rate (32.445)',3000,byFormula(LEGAL),'32.45','3245'],
  ['an hourly rate at exactly the legal rate (32.445)',3000,byRate(21.63),'32.45','3245'],
  ['the same formula for somebody above the wage ceiling',5000,byFormula(LEGAL),'32.44','0'],
  ['the same hourly rate for somebody above the wage ceiling',5000,byRate(21.63),'32.44','0'],
  // 1.5 x 21.638 = 32.457: cut to 32.45 it is still the minimum, so it is not paid as 32.46.
  ['a rate whose cut is still at the minimum (32.457)',3000,byRate(21.638),'32.45','3245'],
 ] as const)('%s',async(_,basicSalary,item,expected,minimum)=>{
  const {f,transfer}=await worked(basicSalary,item);
  await transferOvertimePatternToPayroll(f.ctx,transfer);await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  const paid=await slip(f.batch.batchId),cents=String(Math.round(Number(expected)*100));
  expect(paid.overtimePay).toBe(expected);
  expect(cashLines(paid.statutory).map(line=>line.amountMinorUnits)).toEqual([cents]);
  expect(storedComponentLines(paid.statutory).filter(row=>row.code===f.item.code).map(row=>Number(row.amount).toFixed(2))).toEqual([expected]);
  expect(cashLines(paid.statutory)[0].floorEvidence).toMatchObject({countryMinimumApplicable:minimum!=='0',minimumMinorUnits:minimum});
 },120_000);
 it('two dates of one item where the cut leaves only the first short: both are paid from 75.71, not 75.70',async()=>{
  // 1.5 + 2 hours at 21.63 are 75.705. Cut, 75.70 is 32.44 + 43.26, and 32.44 is short of 32.45. To the nearest sen 75.71 is 32.45 + 43.26.
  const [d1,d2]=hrDay.day(1).slice(0,7)===hrDay.day(2).slice(0,7)?[hrDay.day(1),hrDay.day(2)]:[hrDay.day(2),hrDay.day(3)];
  const f=await fixture({date:d1,clock:hrDay.today(),out:'10:30',basicSalary:3000,item:byFormula(LEGAL),settings:oneRange('hours')});
  await activate(f);
  await transferOvertimePatternToPayroll(f.ctx,(await calculate(f,d1)).transfer);
  await checkIn(f.ctx,{employmentId:f.e.employmentId,date:d2,time:'09:00'});await checkOut(f.ctx,{employmentId:f.e.employmentId,date:d2,time:'11:00'});
  await transferOvertimePatternToPayroll(f.ctx,(await calculate(f,d2)).transfer);
  await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  const paid=await slip(f.batch.batchId);
  expect(paid.overtimePay).toBe('75.71');
  expect(Object.fromEntries(cashLines(paid.statutory).map(line=>[line.date,line.amountMinorUnits]))).toEqual({[d1]:'3245',[d2]:'4326'});
 },120_000);
 it.each([
  // 1.5 x 1.5 x 14.41 = 32.4225, 32.42 to the nearest sen.
  ['a formula below the legal rate on Exact',byFormula('Return {#Input} * 14.41 * 1.5')],
  ['an hourly rate below the legal rate on Exact',byRate(21.615)],
  ['the same on Nearest cent',byFormula('Return {#Input} * 14.41 * 1.5','nearest_cent')],
  // 32.445 pays 32.00 on both, and 1.5 x 21.61 = 32.415 pays 32.40.
  ['the legal rate on Round down',byFormula(LEGAL,'down')],['the legal rate on Nearest RM',byRate(21.63,'nearest')],['a lower rate on Nearest 5 Cents',byRate(21.61,'nearest_5_cents')],
 ] as const)('%s is still refused',async(_,item)=>{
  const {f,transfer}=await worked(3000,item);
  await expect(transferOvertimePatternToPayroll(f.ctx,transfer)).rejects.toMatchObject({code:'statutoryFloor'});
 },120_000);
});
