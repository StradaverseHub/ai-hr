/** Board 77cc26d7, step 2 — payroll over closed dates, which is what closing is for.
 *
 * Two equal employees, one with the attendance closed and one without: processed, processed again and closed together, they get the same
 * lines and the same pay, nothing is refused, and no row of the closed dates moves. What Payroll takes from attendance comes by three
 * settings, so there are three tests: Pay Items (late, early, absent, shift premium, allowance), older overtime without Pay Items, and the
 * overtime of an Overtime Pattern, which is sent, taken back and sent again. All names are invented. */
import {and,asc,eq,isNull} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant} from '../db/client';
import * as s from '../db/schema';
import {deleteDraftBatch,prefillShiftDifferentialFromRoster,resetProcessedBatch} from '../core/payroll';
import {seedPayComponentCatalog} from '../core/pay-components';
import {storedComponentLines} from '../core/payslip-earning-lines';
import {assignShift} from '../core/roster';
import {saveScheduleGroupControl} from '../core/schedule-group-controls';
import {createAllowancePolicy,emptyAllowanceRules,evaluateAllowancesForPeriod,releaseOvertimeSettlementTx,transferAllowancesToBatch} from '../packs/attendance/service';
import {closeBatch,generatePayslips,prefillOvertimeFromAttendance} from '../packs/payroll/service';
import {closeAll,entitledCtx,migrateTestDb,owner,setModule,setSetting} from './harness';
import {closeNow,lockDates,statesOf,storedRows} from './helpers/attendance-close-fixture';
import {PERIOD,again,clocked,daysItem,deductionBase,group,lines,may,minutesItem,openRun,present,savedSetting,slip,worker,type Deductions} from './helpers/attendance-deduction-fixture';
import {hourPattern,limitGroup,limitWorker,openCutOffPeriod,overtimeDay,sendDays} from './helpers/overtime-limit-fixture';
import {pricedEarning,type FixtureScope} from './helpers/overtime-rules-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';

const MAY={from:may(1),to:may(31)},SOURCES=['attendance','attendance_punch','attendance_correction','attendance_day_adjustment','attendance_overtime_source','roster_assignment','employment_shift_arrangement','toil_accrual'];
let f:Deductions;
beforeAll(migrateTestDb);beforeEach(async()=>{f=await deductionBase();},120_000);afterAll(closeAll);

/** Everything recorded for one employee on the protected tables, and everything that was stored by closing. */
async function recorded(employmentId:string):Promise<Record<string,unknown[]>>{
 const out:Record<string,unknown[]>={...await storedRows(f.b.tenantId)};
 for(const table of SOURCES)out[table]=(await owner.client.unsafe<{value:unknown}[]>(`select to_jsonb(t) as value from ${table} t where employment_id='${employmentId}'::uuid order by to_jsonb(t)::text`)).map(row=>row.value);
 return out;
}
const withoutIds=(value:unknown)=>JSON.parse(JSON.stringify(value).replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g,'id')) as unknown;
/** What an employee is paid: every figure of the payslip, its lines, the lines from attendance, and the amounts the payroll holds for them. The
 * lines are put in the order of their codes: Payroll reads them by their random ids, so two employees may have them in another order. */
async function pay(run:string,employmentId:string){
 const own=await slip(run,employmentId),held=await owner.db.select({code:s.payComponent.code,amount:s.payrollBatchComponent.amount}).from(s.payrollBatchComponent).innerJoin(s.payComponent,eq(s.payComponent.id,s.payrollBatchComponent.componentId))
  .where(and(eq(s.payrollBatchComponent.batchId,run),eq(s.payrollBatchComponent.employmentId,employmentId))).orderBy(asc(s.payComponent.code),asc(s.payrollBatchComponent.amount));
 return {figures:Object.fromEntries(Object.entries(own).filter(([,value])=>typeof value==='string'&&/^-?\d+(?:\.\d+)?$/.test(value))),items:withoutIds(storedComponentLines(own.statutory).toSorted((one,two)=>String(one.code).localeCompare(String(two.code)))),attendance:await lines(employmentId,run),held};
}
/** The closed employee is paid as the open one, and nothing that was recorded or stored for the closed dates has moved. */
async function samePay(run:string,closed:string,open:string,before:Record<string,unknown[]>,what:string){
 const paid=await pay(run,closed);expect(paid,what).toEqual(await pay(run,open));expect(await recorded(closed),`${what}: the closed dates`).toEqual(before);return paid;
}

describe('77cc26d7 · payroll over closed dates',()=>{
 it('late, early and absent days, a shift premium and an allowance: processed, processed again and closed, the same as for open dates',async()=>{
  await seedPayComponentCatalog(f.ctx);const [component]=await owner.db.select().from(s.payComponent).where(eq(s.payComponent.code,'ATTENDANCE'));
  const ruleId=await group(f,'Fictional payroll');await savedSetting(f,{ruleId,from:may(1),minutes:await minutesItem(f),absent:await daysItem(f)});await saveScheduleGroupControl(f.ctx,{ruleId,kind:'duty',enabled:true});
  const ids:string[]=[];
  for(const name of ['Fictional closed','Fictional still open']){
   const {employmentId:id,shiftId}=await worker(f,{ruleId,name,shift:{differential:{kind:'flat_hourly',value:1.25}}});ids.push(id);
   for(const shiftDate of [may(4),may(5)])await assignShift(f.ctx,{employmentId:id,shiftDate,shiftId});
   await clocked(f,id,may(4),'09:10','17:45');await clocked(f,id,may(5),'09:20','18:00');await present(f,id,{except:[may(4),may(5),may(6)]});
  }
  const [closed,open]=ids,rules=emptyAllowanceRules();rules.attendance.criteria=[{field:'attendanceDays',operator:'gte',value:'1',unit:'days'}];
  const {id:policyId}=await createAllowancePolicy(f.ctx,{companyId:f.b.companyId,code:'FICTDAILY',name:'Fictional daily allowance',amount:'0.10',payComponentId:component.id,effectiveFrom:'2026-01-01',method:'daily',rules});
  expect(await closeNow(f.ctx,{companyIds:[f.b.companyId],employmentIds:[closed],...MAY})).toMatchObject({employees:1,days:31,open:0,changed:[]});const before=await recorded(closed);

  const run=await openRun(f);await prefillShiftDifferentialFromRoster(f.ctx,{batchId:run});
  const preview=await evaluateAllowancesForPeriod(f.ctx,{policyId,month:PERIOD,batchId:run});await transferAllowancesToBatch(f.ctx,{policyId,batchId:run,expectedDigest:preview.inputDigest});
  await generatePayslips(f.ctx,{batchId:run});const first=await samePay(run,closed,open,before,'processed');
  // By hand: 10 + 15 and 20 minutes at RM 0.50, one day at RM 100.00, 17 h 15 of two rostered shifts at RM 1.25, and RM 0.10 for each of the two
  // days with both clock times.
  expect(first.attendance.map(line=>[line.kind,line.quantity,line.amount,line.days])).toEqual([['absent','1.00','100.00',[[may(6),1]]],['late_early','45.00','22.50',[[may(4),25],[may(5),20]]]]);
  expect(first.held).toContainEqual({code:'SHIFT_DIFFERENTIAL',amount:'21.56'});expect(first.held).toContainEqual({code:'ATTENDANCE',amount:'0.20'});
  await again(f,run,[closed,open]);expect(await samePay(run,closed,open,before,'processed again')).toEqual(first);
  await closeBatch(f.ctx,{batchId:run});expect(await samePay(run,closed,open,before,'closed')).toEqual(first);
 },300_000);

 it('older overtime that Payroll prices: 3 hours are RM 67.50 for both',async()=>{
  await setModule(f.b.tenantId,'typed_pay_components',null);await setSetting(f.b.tenantId,'payroll.individual_txn_pay_enabled',false);f.ctx=await entitledCtx(f.b);
  const ids:string[]=[];
  for(const name of ['Fictional closed','Fictional still open']){
   const id=(await worker(f,{ruleId:null,name})).employmentId;ids.push(id);await owner.db.update(s.compensation).set({basicSalary:'3120.00'}).where(eq(s.compensation.employmentId,id));
   await owner.db.insert(s.attendance).values(([[may(4),120],[may(5),60]] as const).map(([attendanceDate,otMinutes])=>({tenantId:f.b.tenantId,employmentId:id,attendanceDate,status:'present' as const,dayType:'workday' as const,workedMinutes:540+otMinutes,otMinutes,lateMinutes:0,earlyOutMinutes:0})));
  }
  const [closed,open]=ids;expect(await closeNow(f.ctx,{companyIds:[f.b.companyId],employmentIds:[closed],...MAY})).toMatchObject({employees:1,days:31,open:0});const before=await recorded(closed);
  const run=await openRun(f);await prefillOvertimeFromAttendance(f.ctx,{batchId:run});await generatePayslips(f.ctx,{batchId:run});
  const first=await samePay(run,closed,open,before,'processed');expect(first.figures.overtimePay).toBe('67.50');
  await again(f,run,[closed,open]);expect(await samePay(run,closed,open,before,'processed again')).toEqual(first);
  await closeBatch(f.ctx,{batchId:run});expect(await samePay(run,closed,open,before,'closed')).toEqual(first);
 },240_000);

 it('overtime of an Overtime Pattern: sent to Payroll, taken back and sent again after the dates were closed',async()=>{
  const hrDay=createPinnedHrDay();
  try{
   hrDay.pin();await setModule(f.b.tenantId,'typed_pay_components',null);await setSetting(f.b.tenantId,'payroll.individual_txn_pay_enabled',false);await setSetting(f.b.tenantId,'payroll.reset_enabled',true);f.ctx=await entitledCtx(f.b);
   const scope:FixtureScope={b:f.b,ctx:f.ctx,day:hrDay.day},itemId=await pricedEarning(scope,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}}),period=await openCutOffPeriod(scope);
   const versionId=await hourPattern(scope,{name:'Fictional hours',itemId}),ruleId=await limitGroup(scope,{name:'Fictional group'}),days=[period.on(0),period.on(1)],ids:string[]=[];
   for(const name of ['Fictional closed','Fictional still open']){const id=await limitWorker(scope,{ruleId,versionId,name});ids.push(id);await overtimeDay(scope,id,days[0],120);await overtimeDay(scope,id,days[1],90);}
   // A pattern works from tomorrow on and the real close refuses a date that is not over, so these dates are locked as a close leaves them.
   const [closed,open]=ids;await lockDates(f,closed,days);const before=await recorded(closed);expect(await statesOf(f.b.tenantId)).toEqual({closed:2});
   const standing=()=>owner.db.select({id:s.overtimeSourceSettlement.id,revision:s.overtimeSourceSettlement.revision}).from(s.overtimeSourceSettlement).innerJoin(s.attendanceOvertimeSource,eq(s.attendanceOvertimeSource.id,s.overtimeSourceSettlement.sourceId))
    .where(and(eq(s.attendanceOvertimeSource.employmentId,closed),isNull(s.overtimeSourceSettlement.releasedAt))).orderBy(asc(s.attendanceOvertimeSource.attendanceDate));
   const send=async()=>{const run=await openRun(f,{period:period.period});for(const id of ids)await sendDays(f.ctx,run,id,days);return run;};

   let run=await send();await generatePayslips(f.ctx,{batchId:run});
   const paid=await samePay(run,closed,open,before,'processed');expect(paid.figures.overtimePay).toBe('140.00');
   await again(f,run,ids);expect(await samePay(run,closed,open,before,'processed again')).toEqual(paid);
   // The payroll is taken back to a draft and deleted, and its overtime is free again.
   await resetProcessedBatch(f.ctx,{batchId:run,reason:'Fictional reason'});await deleteDraftBatch(f.ctx,{batchId:run});expect(await standing()).toEqual([]);expect(await recorded(closed)).toEqual(before);
   // Sent to another payroll; then one day is taken out of it by itself, and sent once more.
   run=await send();const [settlement]=await standing();
   await withTenant(f.ctx,tx=>releaseOvertimeSettlementTx(tx,f.ctx,{settlementId:settlement.id,expectedRevision:settlement.revision,reason:'Fictional reason'}));
   expect(await standing()).toHaveLength(1);expect(await recorded(closed)).toEqual(before);await sendDays(f.ctx,run,closed,[days[0]]);expect(await standing()).toHaveLength(2);
   await generatePayslips(f.ctx,{batchId:run});expect(await samePay(run,closed,open,before,'sent again')).toEqual(paid);
   await closeBatch(f.ctx,{batchId:run});expect(await samePay(run,closed,open,before,'closed')).toEqual(paid);
  }finally{hrDay.release();}
 },300_000);
});
