/**
 * Board af21d85f stage 1 (amendment to ADR 2026-12-16 movement import replace) — "Overwrite All Existing Movement
 * Records". The file holds an employee's complete history, starting with First Hired; it replaces every existing record of
 * that employee completely or not at all, and payslips and closed payroll stay as issued. The first test is the reported
 * example. Real database and RLS, fictional fixtures only.
 */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq,isNull,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {createMovementEvent,movementCurrentState,MOVEMENT_HISTORY_REPLACED_EVENT} from '../core/movement';
import {correctInformation,previewInformationCorrection} from '../core/information-correction';
import {HIRE_CORRECTED_EVENT} from '../core/hire-correction';
import {createBusinessUnit} from '../core/admin';
import {companyOrganisationRunReport,decideCompanyOrganisationRun,prepareCompanyOrganisationRun,processCompanyOrganisationRun} from '../core/company-organisation';
import {setLabelGlobal} from '../core/system-labels';
import {setPayrollPolicyFixture} from './helpers/movement-overwrite-policy';
import {saveEmploymentCostAllocations} from '../core/employment-cost-allocations';
import {companyOnDate} from '../core/employment-company';
import {verifyTenantChain} from '../core/audit-chain';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {CLOSED_2026,closedSalaryRowsOf,confirm,day,employeeOf,employmentOf,errorsOf,eventsOf,keysOf,line,overwriteFixture,payslipsOf,recordsOf,reportedRows,upload,type Overwrite} from './helpers/movement-overwrite-fixture';

const HOLD='Cendana Holdings Sdn Bhd',FOODS='Cendana Foods Sdn Bhd';
let b:Base,a:SessionContext,f:Overwrite;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedBase();a=adminCtx(b);f=await overwriteFixture(b,a);});
const datedCompany=(id:string,date:string)=>owner.db.transaction(tx=>companyOnDate(tx as never,id,date));
const batchOf=async(id:string)=>(await owner.db.select().from(s.payrollBatch).where(eq(s.payrollBatch.id,id)))[0];
/** Everything the ledger and the dated tables say about one employee, to prove that a refused overwrite wrote nothing. */
const everythingOf=async(id:string)=>({events:(await eventsOf(id)).length,employment:await employmentOf(id),
 assignments:await owner.db.select().from(s.assignment).where(eq(s.assignment.employmentId,id)),pay:await owner.db.select().from(s.compensation).where(eq(s.compensation.employmentId,id))});

describe('Overwrite All Existing Movement Records: the reported example',()=>{
 it('replaces First Hired, Confirmation and the correction by the file, across payroll closed from January to November 2026',async()=>{
  const id=await f.hire('100233');
  await createMovementEvent(a,{employmentId:id,kind:'confirmation',effectiveDate:'2020-07-01',remarks:'Fictional confirmation'});
  const change={employmentId:id,changes:{departmentId:b.deptB},reason:'Fictional dated correction',effectiveOn:'2023-03-01'};
  await correctInformation(a,{...change,fingerprint:(await previewInformationCorrection(a,change)).fingerprint,method:'manual'});
  const batches=new Map<string,string>();for(const period of CLOSED_2026)batches.set(period,await f.payrollFor([id],period,'closed'));
  const december=await f.payrollFor([id],'2026-12','processed');
  const slips=await payslipsOf(id),salaries=await closedSalaryRowsOf(id),closedRuns=await Promise.all([...batches.values()].map(batchOf));
  expect(slips).toHaveLength(12);expect(salaries).toHaveLength(1);

  const checked=await upload(a,reportedRows('100233'));
  expect(checked.preview.fileErrors).toEqual([]);
  const employee=employeeOf(checked.preview,'100233');
  expect(errorsOf(checked.preview,'100233')).toEqual([['hired','valid',[]],['confirmation','valid',[]],['entityTransfer','valid',[]]]);
  expect(employee.fingerprint).toBeTruthy();
  // Each row is judged on its own date: a confirmation before the probation end is a warning, never a refusal.
  expect(employee.rows.map(row=>row.companyOnDate)).toEqual([FOODS,FOODS,HOLD]);
  expect(employee.replace?.blocked).toBeUndefined();
  expect(employee.replace?.needsDecision).toBeUndefined();
  expect(employee.replace?.closedPayrollPeriods).toEqual(CLOSED_2026);
  // The records about to be replaced, First Hired and Information Corrected included, oldest first.
  expect(employee.replace?.previous?.map(record=>[record.kind,record.effectiveDate])).toEqual([['hired','2020-01-01'],['confirmation','2020-07-01'],['informationCorrected','2023-03-01']]);
  expect(employee.replace?.previous?.[0]).toMatchObject({company:HOLD,basicSalary:'5000.00'});
  // The details today, before and after.
  const {before,after}=employee.replace!.today!;
  expect(before).toMatchObject({company:HOLD,basicSalary:'5000.00',firstHired:'2020-01-01',confirmationDate:'2020-07-01'});
  expect(after).toMatchObject({company:HOLD,basicSalary:'5000.00',status:before.status,firstHired:'2018-01-01',confirmationDate:'2018-06-01'});
  expect(after.years!-before.years!).toBe(2);
  // The check saved nothing.
  expect(await recordsOf(a,id)).toEqual([['hired','2020-01-01',HOLD],['confirmation','2020-07-01',HOLD]]);

  await expect(confirm(a,checked,{acknowledgeClosedPayroll:false})).rejects.toThrow(/closed payroll stays as issued/);
  const result=await confirm(a,checked);
  expect(result.failed,JSON.stringify(result.employees.map(entry=>entry.rows.map(row=>[row.status,row.errors])))).toBe(0);
  expect(await recordsOf(a,id)).toEqual([['hired','2018-01-01',FOODS],['confirmation','2018-06-01',FOODS],['entityTransfer','2020-01-01',HOLD]]);
  expect(await datedCompany(id,'2019-06-01')).toBe(f.foods);expect(await datedCompany(id,'2020-01-01')).toBe(b.companyId);
  expect(await movementCurrentState(a,id)).toMatchObject({companyId:b.companyId,departmentId:b.deptA,basicSalary:'5000.00'});
  expect(await employmentOf(id)).toMatchObject({companyId:b.companyId,hiredOn:'2018-01-01',confirmationDate:'2018-06-01',extendedConfirmationDate:null});

  // Payslips and closed payroll are exactly as they were, and so is the salary the closed months used.
  expect(await payslipsOf(id)).toEqual(slips);
  expect(await Promise.all([...batches.values()].map(batchOf))).toEqual(closedRuns);
  const kept=(await closedSalaryRowsOf(id));
  expect(kept.map(({validTo:_validTo,...row})=>row)).toEqual(salaries.map(({validTo:_validTo,...row})=>row));
  // December was processed and is not closed: its run asks to be processed again; nothing marks a closed run.
  expect((await batchOf(december)).needsRecalcAt).not.toBeNull();
  for(const run of closedRuns)expect(run.needsRecalcAt).toBeNull();

  // Nothing is erased: the old events stay in the ledger, and the audit chain is intact.
  expect((await eventsOf(id,'employment.movement.reversed')).length).toBeGreaterThan(0);
  expect(await eventsOf(id,HIRE_CORRECTED_EVENT)).toHaveLength(1);
  expect((await eventsOf(id,MOVEMENT_HISTORY_REPLACED_EVENT))[0].payload).toMatchObject({attemptId:checked.attemptId,closedPayrollPeriods:CLOSED_2026,closedPayrollProtected:true});
  expect(await verifyTenantChain(a)).toMatchObject({valid:true,issues:[]});
 },240_000);

 it('warns on a confirmation before the probation end the file itself gives, and saves it',async()=>{
  const id=await f.hire('100234');
  const checked=await upload(a,reportedRows('100234',{hired:{'Probation Period — Value':'6','Probation Period — Unit':'month'}}));
  const [,confirmation]=employeeOf(checked.preview,'100234').rows;
  expect(errorsOf(checked.preview,'100234').flatMap(([,,errors])=>errors)).toEqual([]);
  expect(confirmation.warnings).toContain('movement_confirmation_early:2018-07-01');
  expect((await confirm(a,checked)).failed).toBe(0);
  expect((await employmentOf(id)).confirmationDate).toBe('2018-06-01');
 },120_000);
});

describe('Overwrite All Existing Movement Records: what the file must hold',()=>{
 it('leaves out an employee without First Hired, with a row before it, or ending in another company; the good one beside them is replaced',async()=>{
  const ids=await Promise.all(['A001','A002','A003','A004'].map(code=>f.hire(code)));
  const before=await Promise.all(ids.map(everythingOf));
  const checked=await upload(a,[
   line('A001','2021-01-01','Transfer',{'Department':'Operations'}),
   ...reportedRows('A002'),line('A002','2017-06-01','Transfer',{'Department':'Kitchen'}),
   ...reportedRows('A003').slice(0,2),
   ...reportedRows('A004'),
  ]);
  expect(errorsOf(checked.preview,'A001')).toEqual([['transfer','invalid',['movement_replace_hire_required']]]);
  expect(employeeOf(checked.preview,'A001').replace?.blocked).toEqual({reason:'refused',detail:'movement_replace_hire_required'});
  expect(new Set(errorsOf(checked.preview,'A002').flatMap(([,,errors])=>errors))).toEqual(new Set(['movement_replace_before_hire:2018-01-01','employee_sequence_invalid']));
  expect(employeeOf(checked.preview,'A003').replace?.blocked).toEqual({reason:'finalCompany',company:FOODS,currentCompany:HOLD});
  expect(keysOf(checked.preview)).toEqual([employeeOf(checked.preview,'A004').key]);
  const result=await confirm(a,checked);
  expect(result.failed).toBe(0);
  expect(await Promise.all(ids.slice(0,3).map(everythingOf))).toEqual(before.slice(0,3));
  expect(await recordsOf(a,ids[3])).toEqual([['hired','2018-01-01',FOODS],['confirmation','2018-06-01',FOODS],['entityTransfer','2020-01-01',HOLD]]);
 },180_000);

 it('an Increment row gives the new Basic salary; without it the check asks for it, and an ordinary import keeps its own rule',async()=>{
  const [id]=await Promise.all(['A011','A012','A013'].map(code=>f.hire(code)));
  const raised=(code:string,cells?:Record<string,string>)=>{const [hired,confirmed,moved]=reportedRows(code);return[hired,confirmed,line(code,'2019-01-01','Increment',cells),moved];};
  const checked=await upload(a,[...raised('A011',{'Basic salary':'4200'}),...raised('A012')]);
  const incrementOf=(preview:typeof checked.preview,code:string)=>errorsOf(preview,code).find(([type])=>type==='increment');
  expect(errorsOf(checked.preview,'A011')).toEqual([['hired','valid',[]],['confirmation','valid',[]],['increment','valid',[]],['entityTransfer','valid',[]]]);
  expect(incrementOf(checked.preview,'A012')).toEqual(['increment','invalid',['required:basicSalary']]);
  expect(keysOf(checked.preview)).toEqual([employeeOf(checked.preview,'A011').key]);
  expect((await confirm(a,checked)).failed).toBe(0);
  expect((await recordsOf(a,id)).map(([kind,date])=>[kind,date])).toEqual([['hired','2018-01-01'],['confirmation','2018-06-01'],['increment','2019-01-01'],['entityTransfer','2020-01-01']]);
  const salaries=(await owner.db.select().from(s.compensation).where(and(eq(s.compensation.employmentId,id),isNull(s.compensation.supersededAt)))).map(row=>[row.validFrom,row.basicSalary]).sort();
  expect(salaries).toContainEqual(['2019-01-01','4200.00']);

  const ordinary=await upload(a,[line('A013',day(0),'Increment',{'Basic salary':'5200'})],false);
  expect(incrementOf(ordinary.preview,'A013')).toEqual(['increment','invalid',['required:incrementAmount']]);
 },180_000);

 it('an ordinary import keeps asking for Remarks, and for a position or grade, where an overwrite does not',async()=>{
  await Promise.all(['A014','A015','A016'].map(code=>f.hire(code)));
  const rows:[string,string][]=[['A014','Salary Adjustment'],['A015','Promotion'],['A016','Demotion']];
  const ordinary=await upload(a,rows.map(([code,type])=>line(code,day(0),type,{'Basic salary':'5200'})),false);
  expect(rows.map(([code])=>errorsOf(ordinary.preview,code)[0].slice(1))).toEqual([['invalid',['required:remarks']],['invalid',['position_or_grade_required']],['invalid',['position_or_grade_required']]]);
  const overwrite=await upload(a,rows.flatMap(([code,type])=>{const [hired,confirmed,moved]=reportedRows(code);return[hired,confirmed,line(code,'2019-01-01',type,{'Basic salary':'4200'}),moved];}));
  expect(rows.map(([code])=>errorsOf(overwrite.preview,code)[2].slice(1))).toEqual(rows.map(()=>['valid',[]]));
 },180_000);

 it('leaves out an employee whose recorded details the First Hired company cannot use, naming what the row must give',async()=>{
  const position=await f.hire('A007'),centre=await f.hire('A008');
  await owner.db.update(s.assignment).set({costCenterId:b.costCenterId}).where(eq(s.assignment.employmentId,centre));
  const before=await Promise.all([position,centre].map(everythingOf));
  const [hired,...rest]=reportedRows('A007',{hired:{'Position':''}});
  const checked=await upload(a,[hired,...rest,...reportedRows('A008')]);
  // Position is blank on First Hired: the one recorded today belongs to Cendana Holdings, and the database would refuse it only at the save.
  expect(employeeOf(checked.preview,'A007').rows[0].errors).toEqual(['movement_replace_hire_detail:positionId']);
  expect(employeeOf(checked.preview,'A008').rows[0].errors).toEqual(['movement_replace_hire_cost_center']);
  expect(keysOf(checked.preview)).toEqual([]);
  expect(await Promise.all([position,centre].map(everythingOf))).toEqual(before);
 },180_000);

 it('gives each rebuilt period the Business Group of its own company',async()=>{
  const checker:SessionContext={...a,userId:await createAppUser(b.tenantId,null,'hr_admin')};
  const holdings=(await createBusinessUnit(a,{companyId:b.companyId,code:'BGH',name:'Fictional Holdings Group'})).id,foods=(await createBusinessUnit(a,{companyId:f.foods,code:'BGF',name:'Fictional Foods Group'})).id;
  const run=await prepareCompanyOrganisationRun(a,{kind:'mapping',companyIds:[b.companyId,f.foods],effectiveOn:'2017-01-01',changes:[{companyId:b.companyId,businessUnitId:holdings,parentCompanyId:null},{companyId:f.foods,businessUnitId:foods,parentCompanyId:null}]});
  await decideCompanyOrganisationRun(checker,{id:run,digest:(await companyOrganisationRunReport(checker,run)).run.digest,approve:true,reason:'Checked the fictional dated mapping'});
  let state='staging';for(let i=0;state==='staging'&&i<20;i++)state=(await processCompanyOrganisationRun(a,run)).state;expect(state).toBe('published');
  const id=await f.hire('A009');
  // The department is one both companies use, so nothing on First Hired but the company itself changes the record.
  await setLabelGlobal(a,{kind:'department',labelId:b.deptA,isGlobal:true});await setLabelGlobal(a,{kind:'position',labelId:b.positionId,isGlobal:true});
  const [hired,confirmed,transfer]=reportedRows('A009',{hired:{'Department':'','Position':''}});
  const checked=await upload(a,[hired,confirmed,transfer]);
  expect(employeeOf(checked.preview,'A009').fingerprint,JSON.stringify(errorsOf(checked.preview,'A009'))).toBeTruthy();
  expect((await confirm(a,checked)).failed).toBe(0);
  const live=(await owner.db.select().from(s.assignment).where(and(eq(s.assignment.employmentId,id),isNull(s.assignment.supersededAt)))).filter(row=>row.validTo===null||row.validTo>row.validFrom).sort((x,y)=>x.validFrom.localeCompare(y.validFrom));
  expect(live.map(row=>[row.validFrom,row.companyId,row.businessUnitId])).toEqual([['2018-01-01',f.foods,foods],['2020-01-01',b.companyId,holdings]]);
 },180_000);

 it('keeps the confirmation date of the employee import when the file has no Confirmation row, and says so',async()=>{
  const id=await f.hire('A005');await owner.db.update(s.employment).set({confirmationDate:'2020-07-01'}).where(eq(s.employment.id,id));
  const [first,,transfer]=reportedRows('A005');
  const checked=await upload(a,[first,transfer]);
  const employee=employeeOf(checked.preview,'A005');
  expect(employee.fingerprint,JSON.stringify(errorsOf(checked.preview,'A005'))).toBeTruthy();
  expect(employee.replace?.confirmationKept).toBe('2020-07-01');
  expect((await confirm(a,checked)).failed).toBe(0);
  expect((await employmentOf(id)).confirmationDate).toBe('2020-07-01');
  // With a Confirmation row the date of the original employee import does not outlive the history it came from.
  const again=await upload(a,reportedRows('A005'));
  expect(employeeOf(again.preview,'A005').replace?.confirmationKept).toBeUndefined();
  expect((await confirm(a,again)).failed).toBe(0);
  expect((await employmentOf(id)).confirmationDate).toBe('2018-06-01');
 },180_000);

 it('a second overwrite replaces the first one completely',async()=>{
  const id=await f.hire('A006');
  expect((await confirm(a,await upload(a,reportedRows('A006')))).failed).toBe(0);
  const [first,,transfer]=reportedRows('A006');
  const second=await upload(a,[first,transfer,line('A006','2022-01-01','Transfer',{'Department':'Operations'})]);
  expect(employeeOf(second.preview,'A006').replace?.previous?.map(record=>[record.kind,record.effectiveDate,record.recordedBy.source])).toEqual([
   ['hired','2018-01-01','person'],['confirmation','2018-06-01','movementImport'],['entityTransfer','2020-01-01','movementImport']]);
  expect((await confirm(a,second)).failed).toBe(0);
  expect(await recordsOf(a,id)).toEqual([['hired','2018-01-01',FOODS],['entityTransfer','2020-01-01',HOLD],['transfer','2022-01-01',HOLD]]);
 },180_000);
});

describe('Overwrite All Existing Movement Records: today’s pay, status and settings',()=>{
 it('marks an employee whose present salary or status would change, and saves that employee only when chosen',async()=>{
  const lower=await f.hire('P001'),leaver=await f.hire('P002'),same=await f.hire('P003');
  await createMovementEvent(a,{employmentId:leaver,kind:'resignation',effectiveDate:day(-60),tenderResignationDate:day(-90),resignationEffectiveDate:day(-60),endDate:day(-60),remarks:'Fictional resignation'} as Parameters<typeof createMovementEvent>[1]);
  const left=await employmentOf(leaver);
  const checked=await upload(a,[...reportedRows('P001',{transfer:'3000'}),...reportedRows('P002'),...reportedRows('P003')]);
  const [one,two,three]=['P001','P002','P003'].map(code=>employeeOf(checked.preview,code));
  for(const code of ['P001','P002','P003'])expect(employeeOf(checked.preview,code).fingerprint,JSON.stringify(errorsOf(checked.preview,code))).toBeTruthy();
  expect(one.replace?.needsDecision).toEqual(['basicSalary']);
  expect(one.replace?.today).toMatchObject({before:{basicSalary:'5000.00'},after:{basicSalary:'3000.00'}});
  // A forgotten Resignation row: the leaver would be active again.
  expect(two.replace?.needsDecision).toContain('status');
  expect(three.replace?.needsDecision).toBeUndefined();
  // Only the chosen employees are saved.
  expect((await confirm(a,checked,{employees:[three.key!,one.key!]})).failed).toBe(0);
  expect(await movementCurrentState(a,lower)).toMatchObject({basicSalary:'3000.00'});
  expect(await employmentOf(leaver)).toEqual(left);
  expect(await eventsOf(leaver,MOVEMENT_HISTORY_REPLACED_EVENT)).toEqual([]);
  expect(await eventsOf(same,MOVEMENT_HISTORY_REPLACED_EVENT)).toHaveLength(1);
 },180_000);

 it('keeps the payroll policy and the cost sharing of the employee’s company',async()=>{
  const id=await f.hire('P004'),policy=await setPayrollPolicyFixture(a,b.companyId,id);
  await saveEmploymentCostAllocations(a,{employmentId:id,effectiveDate:'2024-01-01',expectedRevision:0,operation:'replace',rows:[{costCenterId:b.costCenterId,percentage:'100'}]});
  const live=()=>owner.db.select({validFrom:s.employmentCostAllocationSet.validFrom,validTo:s.employmentCostAllocationSet.validTo,companyId:s.employmentCostAllocationSet.companyId,costCenterId:s.employmentCostAllocationRow.costCenterId,hundredths:s.employmentCostAllocationRow.hundredths})
   .from(s.employmentCostAllocationSet).innerJoin(s.employmentCostAllocationRow,eq(s.employmentCostAllocationRow.setId,s.employmentCostAllocationSet.id)).where(and(eq(s.employmentCostAllocationSet.employmentId,id),isNull(s.employmentCostAllocationSet.supersededAt)));
  const before=await live();expect(before).toHaveLength(1);
  const checked=await upload(a,reportedRows('P004'));
  expect(employeeOf(checked.preview,'P004').fingerprint,JSON.stringify(errorsOf(checked.preview,'P004'))).toBeTruthy();
  expect((await confirm(a,checked)).failed).toBe(0);
  expect((await employmentOf(id)).payrollPolicyId).toBe(policy);
  expect(await live()).toEqual(before);
 },180_000);

 it('refuses the save as stale when a month closed after the check would give another result',async()=>{
  const id=await f.hire('P005');for(const period of CLOSED_2026)await f.payrollFor([id],period,'closed');
  const checked=await upload(a,reportedRows('P005',{transfer:'5200'}));
  expect(employeeOf(checked.preview,'P005').replace?.today?.after).toMatchObject({basicSalary:'5200.00',basicSalaryFrom:'2026-12-01'});
  const before=await everythingOf(id);await f.payrollFor([id],'2026-12','closed');
  const result=await confirm(a,checked);
  expect(result.failed).toBe(3);
  expect(new Set(result.employees[0].rows.flatMap(row=>row.errors))).toEqual(new Set(['preview_stale_revalidate']));
  expect(await everythingOf(id)).toEqual(before);
 },180_000);
});

describe('Overwrite All Existing Movement Records: who and when',()=>{
 it('leaves out an employee with a decision waiting for approval, naming it',async()=>{
  const id=await f.hire('W001');
  await owner.db.execute(sql`insert into personnel_posting(tenant_id,company_id,employment_id,number,source,source_ref,event_type,proposed,approver_group_id,idempotency_key) values(${b.tenantId}::uuid,${b.companyId}::uuid,${id}::uuid,1,'probation',${randomUUID()}::uuid,'confirmation','{"effectiveDate":"2026-12-16"}'::jsonb,'fictional-group','fictional-waiting')`);
  const checked=await upload(a,reportedRows('W001'));
  expect(employeeOf(checked.preview,'W001').replace?.blocked).toEqual({reason:'waitingDecision',source:'probation',kind:'confirmation'});
  expect(keysOf(checked.preview)).toEqual([]);
 },120_000);

 it('leaves out an employee of a second company the HR user may not maintain, in the service and in the database',async()=>{
  const id=await f.hire('W002');
  const userId=await createAppUser(b.tenantId,null,'hr_admin');
  await owner.db.update(s.roleAssignment).set({companyId:b.companyId}).where(eq(s.roleAssignment.appUserId,userId));
  const limited:SessionContext={...a,userId,grants:[{role:'hr_admin',companyId:b.companyId}]} as SessionContext;
  const before=await everythingOf(id);
  const checked=await upload(limited,reportedRows('W002'));
  expect(employeeOf(checked.preview,'W002').fingerprint).toBeNull();
  // Once the history reaches Cendana Foods, HR of Cendana Holdings alone may not replace it either.
  expect((await confirm(a,await upload(a,reportedRows('W002')))).failed).toBe(0);
  const again=await upload(limited,[line('W002','2018-01-01','First Hired',{'Department':'Kitchen'}),line('W002','2020-01-01','Transfer',{'Department':'Finance'})]);
  expect(employeeOf(again.preview,'W002').replace?.blocked).toEqual({reason:'companies'});
  expect(before.events).toBeGreaterThan(0);
  // The waiting-decision reader refuses anyone who does not maintain the employee.
  const other=await createAppUser(b.tenantId,null,'hr_admin');
  await owner.db.update(s.roleAssignment).set({companyId:f.foods}).where(eq(s.roleAssignment.appUserId,other));
  const outsider={...a,userId:other,grants:[{role:'hr_admin',companyId:f.foods}]} as SessionContext;
  await expect(withTenant(outsider,tx=>tx.execute(sql`select * from app.movement_replace_postings(${id}::uuid)`))).rejects.toMatchObject({cause:{code:'42501'}});
 },180_000);
});
