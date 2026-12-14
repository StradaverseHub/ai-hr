/** Board 948d1662 — an Overtime Settings range posts a quantity (hours or days) to a Payroll Pay Item, and the Pay Item's
 * own quantity pricing decides the money at transfer. Real canonical source -> calculation -> transfer -> payslip.
 * Every person, company and figure is invented. */
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {eq} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';
import {withTenant} from '../db/client';
import * as s from '../db/schema';
import type {PayRule} from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {requirePackFor} from '../localization/registry';
import {createBatch,createPayComponent,prefillOvertimeFromAttendance,generatePayslips,overtimePatternTransferOptions,transferOvertimePatternToPayroll} from '../packs/payroll/service';
import {checkIn,checkOut,setAttendancePolicy,saveOvertimePatternDraft,validateOvertimePatternActivation,activateOvertimePattern,saveOvertimePatternAssignment,createOvertimeCalculationOwner,canonicalOvertimeInputTx,readOvertimeCalculationTx} from '../packs/attendance/service';
import {todayInKualaLumpur} from '../lib/hr-date';
import {blankOvertimePattern} from '../lib/overtime-pattern-editor-scope';
import {withOvertimeDayTypes} from '../lib/overtime-pattern-guided';
import {overtimeSettingsToDefinition,type OvertimeSettings} from '../lib/overtime-pattern-settings';

let b:Base;const day=()=>todayInKualaLumpur();
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components',null);await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);});
beforeEach(()=>vi.setSystemTime(new Date(`${day()}T12:00:00+08:00`)));
afterEach(()=>vi.useRealTimers());

async function payItem(ctx:Awaited<ReturnType<typeof entitledCtx>>,rule:PayRule){
 const pack=requirePackFor('MY'),seed=pack.payComponents.defaults.find(x=>x.code===pack.payComponents.backfillCodes.overtime)!;
 return createPayComponent(ctx,{...seed,code:'OTQ_'+randomUUID().slice(0,8),name:'Fictional overtime by quantity',label:'Fictional overtime by quantity',prorates:false,rule});
}
/** 09:00-19:00. A range table carries no eligible-minutes formula (refused for ranges), so the canonical source's
 * whole recorded duration (600 minutes) is the day's overtime, as for the earlier 4197534a table. */
async function fixture(rule:PayRule,settings:(itemId:string)=>OvertimeSettings){
 const ctx=await entitledCtx(b);
 const e=await hireEmployee(ctx,{person:{fullName:'Fictional range worker',primaryEmail:'fictional-range-worker@example.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
 await setCompensation(ctx,{employmentId:e.employmentId,basicSalary:3000,monthlyAllowance:0,effectiveFrom:'2024-01-01'});
 await setStatutoryProfileMY(ctx,{personId:e.personId,icNumber:'900101011234'});
 await setAttendancePolicy(ctx,{companyId:b.companyId,workStart:'09:00',workEnd:'17:00',breakMinutes:0,lateAfter:'09:00',halfDayBefore:'13:00',workingDays:[1,2,3,4,5,6,7]});
 await checkIn(ctx,{employmentId:e.employmentId,date:day(),time:'09:00'});await checkOut(ctx,{employmentId:e.employmentId,date:day(),time:'19:00'});
 const batch=await createBatch(ctx,{companyId:b.companyId,payPeriod:day().slice(0,7)});await prefillOvertimeFromAttendance(ctx,{batchId:batch.batchId});
 const item=await payItem(ctx,rule);
 const definition=overtimeSettingsToDefinition(withOvertimeDayTypes(blankOvertimePattern({code:'MYR',minorScale:2}),['workday','off_day','rest_day','holiday']),settings(item.id));
 const saved=await saveOvertimePatternDraft(ctx,{draft:{code:'OTR_'+randomUUID().slice(0,8),creationCompanyId:b.companyId,companyIds:[b.companyId],name:'Fictional ranges',description:'Fictional',definition}});
 return {ctx,e,batch,item,saved};
}
async function activateAndCalculate(f:Awaited<ReturnType<typeof fixture>>){
 const validation=await validateOvertimePatternActivation(f.ctx,{versionId:f.saved.versionId,expectedRevision:f.saved.revision});expect(validation.issues).toEqual([]);
 await activateOvertimePattern(f.ctx,{versionId:f.saved.versionId,expectedRevision:f.saved.revision,validationDigest:validation.validationDigest!,effectiveFrom:day()});
 await saveOvertimePatternAssignment(f.ctx,{versionId:f.saved.versionId,target:{type:'individual',employmentIds:[f.e.employmentId]},priority:1,from:day(),to:null});
 const api=createOvertimeCalculationOwner(canonicalOvertimeInputTx);
 const calculation=await withTenant(f.ctx,async tx=>{const prepared=await api.prepareTx(tx,f.ctx,{employmentId:f.e.employmentId,date:day()});const read=await readOvertimeCalculationTx(tx,f.ctx,{employmentId:f.e.employmentId,date:day()});return api.recordTx(tx,f.ctx,{prepared,expectedCurrentRevision:read!.source.revision});});
 if(calculation.status!=='recorded'||!calculation.evaluation||calculation.evaluation.status!=='ready')throw new Error('The range fixture must produce a ready calculation: '+JSON.stringify(calculation));
 return {calculation,transfer:{employmentId:f.e.employmentId,date:day(),expectedCalculationId:calculation.calculationId,expectedSourceRevision:calculation.revision,batchId:f.batch.batchId,reason:'Fictional verified transfer'}};
}
const hoursRanges=(itemId:string):OvertimeSettings=>({rows:[
 {from:'0',to:'59',rounding:'down',roundTo:'60',unit:'hours',earningItemId:itemId,remark:'Under an hour is not paid'},
 {from:'60',to:'',rounding:'down',roundTo:'30',unit:'hours',earningItemId:itemId,remark:''},
],dayHours:''});
async function slip(batchId:string){return (await owner.db.select().from(s.payslip).where(eq(s.payslip.batchId,batchId)))[0];}

describe('Overtime Settings ranges priced by the Pay Item (board 948d1662)',()=>{
 it('records 10 hours with no money, and Payroll prices them once at the Pay Item rate (10 x 40.00 = 400.00)',async()=>{
  const f=await fixture({kind:'per_hour',rate:40},hoursRanges);
  const {calculation,transfer}=await activateAndCalculate(f);
  expect(calculation.evaluation).toMatchObject({amountMinorUnits:'0',payableMinutes:{numerator:'600',denominator:'1'}});
  const lines=await owner.db.select().from(s.attendanceOvertimeLine).where(eq(s.attendanceOvertimeLine.calculationId,calculation.calculationId));
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({amountMinorUnits:'0',quantityUnit:'hours',quantityNumerator:'10',quantityDenominator:'1',componentId:f.item.id});
  const options=await overtimePatternTransferOptions(f.ctx,{employmentId:f.e.employmentId,date:day()});
  expect(options.runs.find(run=>run.id===f.batch.batchId)).toMatchObject({transferable:true,refusal:null});
  const first=await transferOvertimePatternToPayroll(f.ctx,transfer);expect(first.status).toBe('transferred');
  expect(await transferOvertimePatternToPayroll(f.ctx,transfer)).toMatchObject({status:'unchanged',settlementId:first.settlementId});
  await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  expect((await slip(f.batch.batchId)).overtimePay).toBe('400.00');
 });
 it('converts to days with the entered hours in one day and prices them by the day (600 / 480 = 1.25 x 200.00 = 250.00)',async()=>{
  const f=await fixture({kind:'per_day',rate:200},itemId=>({rows:[{from:'0',to:'',rounding:'none',roundTo:'',unit:'days',earningItemId:itemId,remark:''}],dayHours:'8'}));
  const {calculation,transfer}=await activateAndCalculate(f);
  const lines=await owner.db.select().from(s.attendanceOvertimeLine).where(eq(s.attendanceOvertimeLine.calculationId,calculation.calculationId));
  expect(lines[0]).toMatchObject({amountMinorUnits:'0',quantityUnit:'days',quantityNumerator:'5',quantityDenominator:'4'});
  await transferOvertimePatternToPayroll(f.ctx,transfer);await generatePayslips(f.ctx,{batchId:f.batch.batchId});
  expect((await slip(f.batch.batchId)).overtimePay).toBe('250.00');
 });
 it('refuses activation when the Pay Item does not price the range unit (a day-priced item for Hours)',async()=>{
  const f=await fixture({kind:'per_day',rate:200},hoursRanges);
  const validation=await validateOvertimePatternActivation(f.ctx,{versionId:f.saved.versionId,expectedRevision:f.saved.revision});
  expect(validation.issues).toEqual(expect.arrayContaining([expect.objectContaining({code:'invalid',path:'rates.0.tiers.0.mapping',severity:'error'})]));
  expect(validation.validationDigest).toBeFalsy();
 });
 it('refuses activation when a range converts to days without the hours in one day',async()=>{
  const f=await fixture({kind:'per_day',rate:200},itemId=>({rows:[{from:'0',to:'',rounding:'none',roundTo:'',unit:'days',earningItemId:itemId,remark:''}],dayHours:''}));
  const validation=await validateOvertimePatternActivation(f.ctx,{versionId:f.saved.versionId,expectedRevision:f.saved.revision});
  expect(validation.issues).toEqual(expect.arrayContaining([expect.objectContaining({code:'invalid',path:'dayMinutes'})]));
 });
 it('refuses the transfer with mapping, writing nothing, when the Pay Item stopped pricing by hours after activation',async()=>{
  const f=await fixture({kind:'per_hour',rate:40},hoursRanges);
  const {transfer}=await activateAndCalculate(f);
  await owner.db.update(s.payComponent).set({rule:{kind:'fixed'}}).where(eq(s.payComponent.id,f.item.id));
  const before=await owner.db.select().from(s.overtimeSourceSettlement);
  await expect(transferOvertimePatternToPayroll(f.ctx,transfer)).rejects.toMatchObject({code:'mapping'});
  expect(await owner.db.select().from(s.overtimeSourceSettlement)).toEqual(before);
 });
 it('denies validation and transfer without the Attendance module',async()=>{
  const f=await fixture({kind:'per_hour',rate:40},hoursRanges);
  const {transfer}=await activateAndCalculate(f);
  await setModule(b.tenantId,'attendance','disabled');const ctx=await entitledCtx(b);
  await expect(validateOvertimePatternActivation(ctx,{versionId:f.saved.versionId,expectedRevision:f.saved.revision})).rejects.toThrow();
  await expect(transferOvertimePatternToPayroll(ctx,transfer)).rejects.toThrow();
 });
});
