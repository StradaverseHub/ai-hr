/**
 * Board 3d0e6c77 — the "Movement events (one row per event)" template (version 6) against the real database: rows in any
 * order are applied in Effective Date order; a back-dated row needs Remarks; a cell that repeats the value in force is no
 * change and a different value in a column the event cannot change is refused by column; Rate (per day / per hour) is a
 * movement field under the salary owner's rule; a Hired row corrects the first hire WITHOUT "Remove all" and never adds
 * a second Hired event; closed payroll the hire correction reaches needs the confirmation; each employee is saved whole
 * or not at all. Real database and RLS, fictional fixtures only.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,asc,eq,isNull} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {createPosition} from '../core/admin';
import {createMovementEvent,movementCurrentState,movementHistory,MOVEMENT_HISTORY_REPLACED_EVENT} from '../core/movement';
import {previewMovementUpload,confirmMovementUpload} from '../core/movement-import-history';
import {hireCorrectionView,HIRE_CORRECTED_EVENT} from '../core/hire-correction';
import type {MovementImportPreview} from '../lib/movement-import-contract';
import {toCsv} from '../lib/csv';
import {todayInKualaLumpur} from '../lib/hr-date';
import {personnelImportLabelResolvers} from '../lib/personnel-import-labels.server';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const day=(offset:number)=>new Date(Date.parse(todayInKualaLumpur()+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
/** The first day of the month `months` from this month: a Pay Mode change takes effect on a pay-period boundary (ADR-0078 D4). */
const first=(months:number)=>{const t=todayInKualaLumpur();return new Date(Date.UTC(Number(t.slice(0,4)),Number(t.slice(5,7))-1+months,1)).toISOString().slice(0,10);};
const resolve=personnelImportLabelResolvers[0];
/** The version 6 captions in the sample's order, written out (not read from the module under test). Board 3c752416:
 * the template now prints Business Group; this file keeps the earlier Business Unit caption, which uploads still read. */
const HEADER=['Employee ID','Employee Name (Optional)','Effective Date','Event Type','Company','Business Unit','Department','Position','Job Grade','Employment Type',
 'Division','Branch','Region','Line','Section','Team','Base','Category','Group Join Date (First Hired)','Join Date','Probation Period — Value','Probation Period — Unit',
 'Extended Probation Period — Value','Extended Probation Period — Unit','Confirmation Date','Notice Before Confirmation — Value','Notice Before Confirmation — Unit',
 'Notice After Confirmation — Value','Notice After Confirmation — Unit','Tender Resignation Date','Resignation Date','Last Working Date','Direct Superior','Basic salary','Pay Mode',
 'Payment Method','Currency','Payment Term','Rate (per day) / (per hours)','Work Location','Termination Reason','Contract End Date','Remarks'];
/** One event: Employee ID, Effective Date, Event Type and the named columns; every other cell blank. */
const event=(code:string,date:string,type:string,cells:Record<string,string>={})=>HEADER.map(caption=>({'Employee ID':code,'Effective Date':date,'Event Type':type,...cells} as Record<string,string>)[caption]??'');
const keysOf=(preview:MovementImportPreview)=>preview.employees.filter(e=>e.fingerprint).map(e=>e.key!);
const employeeOf=(preview:MovementImportPreview,code:string)=>preview.employees.find(e=>e.employeeCode===code)!;
const errorsOf=(preview:MovementImportPreview,code:string)=>employeeOf(preview,code).rows.flatMap(row=>row.errors);
const eventsOf=(id:string,type:string)=>owner.db.select().from(s.domainEvent).where(and(eq(s.domainEvent.subjectEmploymentId,id),eq(s.domainEvent.eventType,type))).orderBy(asc(s.domainEvent.sequence));

beforeAll(migrateTestDb);afterAll(closeAll);

describe('Movement events template, one row per event (3d0e6c77)',()=>{
 let b:Base,a:SessionContext,ac1:string,ac2:string,ac3:string,seniorExec:string;
 const hire=async(code:string)=>{
  const id=(await hireEmployee(a,{person:{fullName:'Fictional '+code,primaryEmail:`${code.toLowerCase()}@example.test`},companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',hiredOn:day(-400),employeeCode:code})).employmentId as string;
  await setCompensation(a,{employmentId:id,basicSalary:3000,effectiveFrom:day(-400)});return id;
 };
 const upload=(rows:string[][])=>previewMovementUpload(a,{name:'events.csv',content:Buffer.from(toCsv([HEADER,...rows])),resolve});
 const confirm=(checked:{attemptId:string;previewHash:string;preview:MovementImportPreview},extra:{acknowledgeClosedPayroll?:boolean}={})=>
  confirmMovementUpload(a,{attemptId:checked.attemptId,previewHash:checked.previewHash,employees:keysOf(checked.preview),acknowledgeExcluded:true,resolve,...extra});
 const state=(id:string)=>movementCurrentState(a,id);
 /** The live movements (not Hired, not rolled back), oldest first. */
 const live=async(id:string)=>(await movementHistory(a,id)).filter(row=>!row.reversed&&row.kind!=='hired').sort((x,y)=>x.effectiveDate.localeCompare(y.effectiveDate));
 const liveDates=async(id:string)=>(await live(id)).map(row=>[row.kind,row.effectiveDate]);
 const currentPay=(id:string)=>owner.db.select({basicSalary:s.compensation.basicSalary,payMode:s.compensation.payMode,rateAmount:s.compensation.rateAmount,validFrom:s.compensation.validFrom})
  .from(s.compensation).where(and(eq(s.compensation.employmentId,id),isNull(s.compensation.validTo),isNull(s.compensation.supersededAt)));
 async function closedPayrollFor(employmentId:string,period:string){
  const[pp]=await owner.db.insert(s.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period,status:'closed'}).returning({id:s.payPeriod.id});
  const[batch]=await owner.db.insert(s.payrollBatch).values({tenantId:b.tenantId,companyId:b.companyId,payPeriodId:pp.id,payPeriod:period,batchDate:period+'-25',status:'closed'}).returning({id:s.payrollBatch.id});
  await owner.db.insert(s.payslip).values({tenantId:b.tenantId,batchId:batch.id,employmentId,basicSalary:'3000.00',grossPay:'3000.00',statutory:{},totalDeductions:'0.00',netPay:'3000.00',employerCost:'3000.00'});
 }
 beforeEach(async()=>{
  await resetDb();b=await seedBase();a=adminCtx(b);
  await owner.db.update(s.company).set({companyLabel:'ACME',country:'MY'}).where(eq(s.company.id,b.companyId));
  seniorExec=(await createPosition(a,{companyId:b.companyId,title:'Senior Executive'})).id;
  ac1=await hire('AC001');ac2=await hire('AC002');ac3=await hire('AC003');
 });

 it('applies rows in Effective Date order whatever the file order; a back-dated row is refused without Remarks and inserted with them',async()=>{
  // A Salary Adjustment needs Remarks in any case, so the back-dated rows are Transfers dated before a recorded raise.
  for(const id of [ac2,ac3])await createMovementEvent(a,{employmentId:id,kind:'salaryAdjustment',effectiveDate:day(-100),basicSalary:3100,remarks:'Fictional raise'});
  const checked=await upload([
   // AC001: the later row comes first in the file.
   event('AC001',day(-30),'Transfer',{'Department':'Finance'}),
   event('AC001',day(-200),'Transfer',{'Department':'Operations'}),
   // Both are dated before the raise already recorded on day -100.
   event('AC002',day(-200),'Transfer',{'Department':'Operations'}),
   event('AC003',day(-200),'Transfer',{'Department':'Operations','Remarks':'Fictional back-dated transfer'}),
  ]);
  expect(checked.preview.fileErrors).toEqual([]);
  expect(employeeOf(checked.preview,'AC001').fingerprint,JSON.stringify(errorsOf(checked.preview,'AC001'))).toBeTruthy();
  expect(employeeOf(checked.preview,'AC001').rows.map(row=>[row.effectiveDate,row.status])).toEqual(expect.arrayContaining([[day(-200),'valid'],[day(-30),'valid']]));
  expect(employeeOf(checked.preview,'AC002').fingerprint).toBeNull();
  expect(errorsOf(checked.preview,'AC002')).toContain('movement_backdated_reason_required');
  expect(employeeOf(checked.preview,'AC003').fingerprint,JSON.stringify(errorsOf(checked.preview,'AC003'))).toBeTruthy();
  // The check wrote nothing.
  expect(await liveDates(ac1)).toEqual([]);
  expect((await confirm(checked)).failed).toBe(0);
  expect(await liveDates(ac1)).toEqual([['transfer',day(-200)],['transfer',day(-30)]]);
  expect((await state(ac1)).departmentId).toBe(b.deptA);
  const raise=(await live(ac2)).map(row=>row.kind);expect(raise).toHaveLength(1);
  expect(await liveDates(ac2)).toEqual([[raise[0],day(-100)]]);
  const inserted=(await live(ac3)).find(row=>row.effectiveDate===day(-200))!;
  expect(inserted.remarks).toBe('Fictional back-dated transfer');
  expect(await liveDates(ac3)).toEqual([['transfer',day(-200)],[raise[0],day(-100)]]);
  expect((await state(ac3)).departmentId).toBe(b.deptB);
 },120_000);

 it('drops a cell that repeats the value in force and refuses a different value by column',async()=>{
  const checked=await upload([
   // A pasted full row: the employee's own Company and Group Join Date repeat what is in force.
   event('AC001',day(-30),'Transfer',{'Company':'ACME','Department':'Operations','Group Join Date (First Hired)':day(-400)}),
   // A Group Join Date that differs, and a Termination Reason a Transfer cannot have.
   event('AC002',day(-30),'Transfer',{'Department':'Operations','Group Join Date (First Hired)':day(-399),'Termination Reason':'resignation'}),
  ]);
  expect(employeeOf(checked.preview,'AC001').fingerprint,JSON.stringify(errorsOf(checked.preview,'AC001'))).toBeTruthy();
  expect(employeeOf(checked.preview,'AC002').fingerprint).toBeNull();
  const refused=errorsOf(checked.preview,'AC002').join(' ');
  expect(refused).toContain('not_applicable:hiredOn');
  expect(refused).toContain('not_applicable:terminationReasonCode');
  expect((await confirm(checked)).failed).toBe(0);
  expect(await state(ac1)).toMatchObject({companyId:b.companyId,departmentId:b.deptB});
  expect((await hireCorrectionView(a,ac1)).groupJoinDate).toBe(day(-400));
  expect(await liveDates(ac2)).toEqual([]);
 },120_000);

 it('sets Rate (per day / per hour) with the movement; a daily or hourly pay mode without a rate is refused',async()=>{
  await setCompensation(a,{employmentId:ac3,basicSalary:3000,payMode:'daily',rateAmount:110,effectiveFrom:first(-2)});
  const checked=await upload([
   event('AC001',first(-1),'salaryAdjustment',{'Basic salary':'3100','Pay Mode':'Daily','Remarks':'Fictional move to daily pay'}),
   event('AC002',first(-1),'salaryAdjustment',{'Basic salary':'3100','Pay Mode':'Hourly','Rate (per day) / (per hours)':'25','Remarks':'Fictional move to hourly pay'}),
   event('AC003',first(-1),'salaryAdjustment',{'Basic salary':'3100','Rate (per day) / (per hours)':'130.5','Remarks':'Fictional daily rate review'}),
  ]);
  expect(errorsOf(checked.preview,'AC001')).toContain('movement_rate_required');
  const hourly=employeeOf(checked.preview,'AC002'),daily=employeeOf(checked.preview,'AC003');
  expect(hourly.fingerprint,JSON.stringify(hourly.rows.flatMap(row=>row.errors))).toBeTruthy();
  expect(daily.fingerprint,JSON.stringify(daily.rows.flatMap(row=>row.errors))).toBeTruthy();
  expect(hourly.rows[0].payrollEffect).toMatchObject({from:first(-1),basicSalary:'3100',payMode:'hourly',rateAmount:'25.00'});
  expect(daily.rows[0].payrollEffect).toMatchObject({from:first(-1),basicSalary:'3100',payMode:'daily',rateAmount:'130.50'});
  expect((await confirm(checked)).failed).toBe(0);
  expect(await currentPay(ac2)).toEqual([{basicSalary:'3100.00',payMode:'hourly',rateAmount:'25.00',validFrom:first(-1)}]);
  expect(await currentPay(ac3)).toEqual([{basicSalary:'3100.00',payMode:'daily',rateAmount:'130.50',validFrom:first(-1)}]);
  expect(await currentPay(ac1)).toEqual([{basicSalary:'3000.00',payMode:'monthly',rateAmount:null,validFrom:day(-400)}]);
 },120_000);

 it('a Hired row corrects the first hire without Remove all: later events keep their own values, inherited ones follow, no second Hired event',async()=>{
  await createMovementEvent(a,{employmentId:ac1,kind:'transfer',effectiveDate:day(-300),departmentId:b.deptB});
  const checked=await upload([
   event('AC001',day(-30),'Transfer',{'Department':'Finance'}),
   event('AC001',day(-400),'First Hired',{'Position':'Senior Executive','Remarks':'Fictional position at hire re-keyed'}),
   event('AC002',day(-400),'Hired',{'Position':'Senior Executive'}),
   event('AC002',day(-400),'New Hired',{'Department':'Operations'}),
   // The Effective Date of a Hired row is the Join Date or the Group Join Date.
   event('AC003',day(-399),'Hired',{'Position':'Senior Executive'}),
  ]);
  expect(checked.preview.replaceHistory).toBeUndefined();
  const one=employeeOf(checked.preview,'AC001');
  expect(one.fingerprint,JSON.stringify(one.rows.flatMap(row=>row.errors))).toBeTruthy();
  expect(one.replace).toBeUndefined();
  expect(one.rows.find(row=>row.eventType==='hired')).toMatchObject({status:'valid',errors:[],effectiveDate:day(-400)});
  expect(errorsOf(checked.preview,'AC001')).not.toContain('movement_hire_not_supported');
  expect(employeeOf(checked.preview,'AC002').fingerprint).toBeNull();
  expect(errorsOf(checked.preview,'AC002')).toContain('movement_hire_duplicate');
  expect(employeeOf(checked.preview,'AC003').fingerprint).toBeNull();
  expect(errorsOf(checked.preview,'AC003')).toContain('movement_hire_date_mismatch');
  // The check wrote nothing.
  expect(await eventsOf(ac1,HIRE_CORRECTED_EVENT)).toEqual([]);
  expect((await confirm(checked)).failed).toBe(0);
  expect(await eventsOf(ac1,HIRE_CORRECTED_EVENT)).toHaveLength(1);
  expect(await eventsOf(ac1,MOVEMENT_HISTORY_REPLACED_EVENT)).toEqual([]);
  // Nothing was removed: the recorded transfer stays and the file's transfer follows it.
  expect(await liveDates(ac1)).toEqual([['transfer',day(-300)],['transfer',day(-30)]]);
  expect((await movementHistory(a,ac1)).filter(row=>row.kind==='hired')).toHaveLength(1);
  // The position the later transfer inherited follows the corrected hire; the departments the transfers set stay.
  expect(await state(ac1)).toMatchObject({positionId:seniorExec,departmentId:b.deptA});
  expect((await hireCorrectionView(a,ac1)).fields.find(field=>field.field==='positionId')?.currentId).toBe(seniorExec);
  expect((await state(ac2)).positionId).toBe(b.positionId);
  expect((await state(ac3)).positionId).toBe(b.positionId);
 },120_000);

 it('saves each employee whole or not at all; a hire correction reaching closed payroll needs the confirmation',async()=>{
  const rows=[event('AC001',day(-400),'Hired',{'Basic salary':'3300'}),event('AC001',day(-30),'Transfer',{'Department':'Operations'}),event('AC002',day(-30),'Transfer',{'Department':'Operations'})];
  const checked=await upload(rows);
  expect(keysOf(checked.preview)).toHaveLength(2);
  // After the check, payroll closes a month the corrected hire salary reaches: AC001 fails whole at save, AC002 is saved.
  const period=day(-200).slice(0,7);await closedPayrollFor(ac1,period);
  const slips=()=>owner.db.select().from(s.payslip).where(eq(s.payslip.employmentId,ac1));
  const issued=await slips();expect(issued).toHaveLength(1);
  const result=await confirm(checked);
  // Both of AC001's rows fail together (counted per row); none of them is saved.
  expect(result.failed).toBe(2);
  expect(result.employees.find(e=>e.employeeCode==='AC001')!.rows.flatMap(row=>row.errors)).toContain('closed_payroll_acknowledgement_required:'+period);
  expect(await liveDates(ac1)).toEqual([]);
  expect(await eventsOf(ac1,HIRE_CORRECTED_EVENT)).toEqual([]);
  expect((await state(ac1)).basicSalary).toBe('3000.00');
  expect(await liveDates(ac2)).toEqual([['transfer',day(-30)]]);

  // Checked again with the month closed: the confirmation is asked for and required.
  const again=await upload(rows.slice(0,2));
  expect(employeeOf(again.preview,'AC001').rows.find(row=>row.eventType==='hired')?.closedPayrollPeriods).toEqual([period]);
  await expect(confirm(again)).rejects.toThrow(/Confirm that closed payroll stays as issued before correcting the hire/);
  expect(await eventsOf(ac1,HIRE_CORRECTED_EVENT)).toEqual([]);
  expect((await confirm(again,{acknowledgeClosedPayroll:true})).failed).toBe(0);
  expect(await eventsOf(ac1,HIRE_CORRECTED_EVENT)).toHaveLength(1);
  expect(await liveDates(ac1)).toEqual([['transfer',day(-30)]]);
  expect(await slips()).toEqual(issued);
 },180_000);
});
