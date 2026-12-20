import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq,sql} from 'drizzle-orm';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {withTenant} from '../db/client';
import {pgSqlState} from '../lib/db-error';
import * as schema from '../db/schema';
import {hireEmployee,setEmployeeCode} from '../core/org';
import {setCompensation} from '../core/comp';
import {seedPayComponentCatalog} from '../core/pay-components';
import {getIndividualTxn,updateIndividualTxn} from '../core/payroll-individual-txn';
import {createBatch} from '../core/payroll';
import {upsertPayrollCycle} from '../packs/payroll/service';
import {validateIndividualImport,confirmIndividualImport,revertIndividualImport,readIndividualImport,listIndividualImports} from '../core/individual-txn-import';
import {INDIVIDUAL_IMPORT_HEADERS,PREVIOUS_DAILY_IMPORT_HEADERS,type IndividualImportMethod} from '../lib/payroll-txn-import-schema';
import {toCsv} from '../lib/csv';
import {buildXlsx} from '../lib/spreadsheet';
import {submitIndividualImportJob, readIndividualImportJob, readIndividualImportWorkbook, queueIndividualImportConfirmation} from '../core/individual-import-job';
import {runIndividualImportTick} from '../core/individual-import-worker';

describe('durable Individual Transaction import',()=>{
 let base:Base,employeeId:string,employeeCode:string,componentId:string,cycleId:string;
 beforeAll(migrateTestDb);
 beforeEach(async()=>{
  await resetDb();base=await seedBase();const a=adminCtx(base);
  const e=await hireEmployee(a,{person:{fullName:'Import Example',primaryEmail:`import-${randomUUID()}@example.invalid`},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:'2026-01-01'});employeeId=e.employmentId;
  await setCompensation(a,{employmentId:employeeId,basicSalary:5000,monthlyAllowance:0,effectiveFrom:'2026-01-01'});await seedPayComponentCatalog(a);
  const [person]=await owner.db.select({code:schema.employment.employeeCode}).from(schema.employment).where(eq(schema.employment.id,employeeId));employeeCode=person.code!;
  const [component]=await owner.db.select({id:schema.payComponent.id}).from(schema.payComponent).where(and(eq(schema.payComponent.tenantId,base.tenantId),eq(schema.payComponent.code,'BONUS')));componentId=component.id;
  const [cycle]=await owner.db.insert(schema.payrollCycle).values({tenantId:base.tenantId,companyId:base.companyId,name:'Import Monthly',code:'IMP',runType:'regular'}).returning();cycleId=cycle.id;
 });
 afterAll(closeAll);
 const csv=(method:IndividualImportMethod,rows:string[][])=>toCsv([[...INDIVIDUAL_IMPORT_HEADERS[method]],...rows]);
 const monthly=(amount='250',date='2026-07-31')=>[employeeCode,'Import Example','2026-08','IMP','BONUS',date,'amount','',amount,'monthly'];
 const validate=(method:IndividualImportMethod,rows:string[][],operationId=randomUUID())=>validateIndividualImport(adminCtx(base),{operationId,sourceName:`${method}.xlsx`,csv:csv(method,rows),method,scopeIds:[base.companyId]});
 const confirm=(id:string)=>confirmIndividualImport(adminCtx(base),{id,scopeIds:[base.companyId]});
 const revert=(id:string)=>revertIndividualImport(adminCtx(base),{id,scopeIds:[base.companyId],confirmProcessed:false});
 const historicalReceipt=async()=>{
  const input=await validate('monthly',[monthly()]);const saved=await confirm(input.id);
  const [original]=await owner.db.select().from(schema.payrollTxnImportAttempt).where(eq(schema.payrollTxnImportAttempt.id,input.id));
  // 0ec0ee00 — a step-written attempt keeps its outcomes in payroll_txn_import_outcome; a pre-3900 receipt held them inline.
  expect(original.outcomes).toEqual([]);expect(saved.outcomes).toHaveLength(1);
  const outcomes=structuredClone(saved.outcomes);
  for(const outcome of outcomes)if(outcome.snapshot){expect(outcome.snapshot.calculationMethod).toBeNull();delete outcome.snapshot.calculationMethod;}
  // A physical pre-3900 receipt preserves every original field and event ID. No trigger is
  // disabled and no stored completed receipt is rewritten to manufacture this witness.
  const [legacy]=await owner.withTenant(adminCtx(base),tx=>tx.insert(schema.payrollTxnImportAttempt).values({...original,id:randomUUID(),operationId:randomUUID(),outcomes,processed:0}).returning());
  return {legacy,transactionId:saved.outcomes[0].transactionId!};
 };
 it('reverses an unchanged pre-method import while preserving its original receipt',async()=>{
  const {legacy,transactionId}=await historicalReceipt();
  const reversed=await revert(legacy.id);expect(reversed).toMatchObject({state:'reverted',written:1});expect(reversed.outcomes).toEqual(legacy.outcomes);
  expect(await owner.db.select().from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.id,transactionId))).toHaveLength(0);
 });
 it.each(['amount','formula'] as const)('refuses a historical reversal after its interpretation changes to %s even when money is unchanged',async calculationMethod=>{
  const {legacy,transactionId}=await historicalReceipt();
  await owner.db.update(schema.payrollIndividualTxn).set({calculationMethod}).where(eq(schema.payrollIndividualTxn.id,transactionId));
  await expect(revert(legacy.id)).rejects.toThrow('importRowsChanged');
  expect((await readIndividualImport(adminCtx(base),legacy.id,[base.companyId])).state).toBe('completed');
  expect(await owner.db.select().from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.id,transactionId))).toHaveLength(1);
 });
 it('persists outcomes, independent month/date, exact ownership and retry-safe confirmation',async()=>{
  const op=randomUUID(),input=await validate('monthly',[monthly(),['UNKNOWN','','2026-08','IMP','BONUS','2026-08-03','amount','','20','bad']],op);
  expect(input.preview).toMatchObject({valid:1,invalid:1});const retry=await validate('monthly',[monthly(),['UNKNOWN','','2026-08','IMP','BONUS','2026-08-03','amount','','20','bad']],op);expect(retry.id).toBe(input.id);
  const saved=await confirm(input.id);expect(saved).toMatchObject({state:'completed',written:1});expect(saved.outcomes.map(o=>o.state)).toEqual(['imported','invalid']);
  const [row]=await owner.db.select().from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.id,saved.outcomes[0].transactionId!));expect(row).toMatchObject({companyId:base.companyId,payPeriod:'2026-08',txnDate:'2026-07-31',amount:'250.00',intendedCycleId:cycleId});
  expect((await confirm(input.id)).written).toBe(1);expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(1);
  expect((await listIndividualImports(adminCtx(base),[base.companyId])).map(r=>r.id)).toContain(input.id);
 });
 it('retains the workbook, waits for confirmation and recovers an already committed batch without writing twice',async()=>{
  const ctx=adminCtx(base), scopeIds=[base.companyId], id=randomUUID();
  const unknown=['UNKNOWN','','2026-08','IMP','BONUS','2026-08-03','amount','','20','bad'];
  const content=Buffer.from(await buildXlsx([...INDIVIDUAL_IMPORT_HEADERS.monthly],[monthly(),unknown]));
  const submission={id,name:'monthly.xlsx',content,scopeIds};
  const tick=()=>runIndividualImportTick(owner.client,async session=>({...session,entitlements:ctx.entitlements}));
  expect(await submitIndividualImportJob(ctx,submission)).toBe(id);
  expect(await submitIndividualImportJob(ctx,submission)).toBe(id);
  expect((await readIndividualImportJob(ctx,id,scopeIds))?.state).toBe('pending');
  expect((await readIndividualImportWorkbook(ctx,id,scopeIds))?.source).toEqual(content);
  expect(await readIndividualImportWorkbook(ctx,id,[])).toBeUndefined();
  expect(await queueIndividualImportConfirmation(ctx,id,scopeIds)).toBe(false);
  expect(await tick()).toBe(true);
  const ready=await readIndividualImportJob(ctx,id,scopeIds);
  expect(ready).toMatchObject({state:'ready',total:2,written:0,failed_rows:1});
  expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(0);
  expect(await queueIndividualImportConfirmation(ctx,id,scopeIds)).toBe(true);
  expect(await queueIndividualImportConfirmation(ctx,id,scopeIds)).toBe(false);
  await tick();
  expect(await readIndividualImportJob(ctx,id,scopeIds)).toMatchObject({state:'completed',processed:2,written:1,failed_rows:1});
  // Simulate a worker dying after payroll committed but before the queue recorded completion.
  await owner.client`update payroll_individual_import_job set state='importing', finished_at=null where id=${id}`;
  await tick();
  expect(await readIndividualImportJob(ctx,id,scopeIds)).toMatchObject({state:'completed',processed:2,written:1});
  expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(1);
 });
 it('processes a new Daily Excel workbook through the queue and reopens its typed amount for editing',async()=>{
  const ctx=adminCtx(base),scopeIds=[base.companyId],id=randomUUID();
  await owner.db.update(schema.payComponent).set({rule:null}).where(eq(schema.payComponent.id,componentId));
  const content=Buffer.from(await buildXlsx([...INDIVIDUAL_IMPORT_HEADERS.daily],
   [[employeeCode,'Import Example','2026-08','IMP','BONUS','2026-08-01','amount','45.50','daily typed']]));
  await submitIndividualImportJob(ctx,{id,name:'daily.xlsx',content,scopeIds});
  const tick=()=>runIndividualImportTick(owner.client,async session=>({...session,entitlements:ctx.entitlements}));
  await tick();
  const ready=await readIndividualImportJob(ctx,id,scopeIds);
  expect(ready).toMatchObject({state:'ready',total:1});
  const pending=await readIndividualImport(ctx,ready!.attempt_id!,scopeIds);
  expect(pending.preview.rows[0]).toMatchObject({inputType:'amount',inputValue:45.50,amount:'45.50'});
  await queueIndividualImportConfirmation(ctx,id,scopeIds);
  await tick();
  const saved=await readIndividualImport(ctx,ready!.attempt_id!,scopeIds);
  const transactionId=saved.outcomes[0].transactionId!;
  expect(await getIndividualTxn(ctx,{id:transactionId})).toMatchObject({amount:'45.50',quantity:null,unit:'amount'});
  await updateIndividualTxn(ctx,{id:transactionId,amount:50});
  expect(await getIndividualTxn(ctx,{id:transactionId})).toMatchObject({amount:'50.00',quantity:null,unit:'amount'});
 });

 it('finishes a queued former daily template under its admitted contract and refuses a new upload of it',async()=>{
  const ctx=adminCtx(base), scopeIds=[base.companyId], legacyId=randomUUID(), newId=randomUUID();
  await owner.db.update(schema.payComponent).set({rule:{kind:'per_hour',rate:10}}).where(eq(schema.payComponent.id,componentId));
  const content=Buffer.from(await buildXlsx([...PREVIOUS_DAILY_IMPORT_HEADERS],
   [[employeeCode,'Import Example','2026-08','IMP','BONUS','2026-08-01','2','legacy upload']]));
  const input={name:'previous-daily.xlsx',content,scopeIds};
  const tick=()=>runIndividualImportTick(owner.client,async session=>({...session,entitlements:ctx.entitlements}));
  await submitIndividualImportJob(ctx,{...input,id:legacyId});
  await owner.client`update payroll_individual_import_job set template_version=1 where id=${legacyId}::uuid`;
  await tick();
  expect(await readIndividualImportJob(ctx,legacyId,scopeIds)).toMatchObject({state:'ready',total:1});
  expect(await queueIndividualImportConfirmation(ctx,legacyId,scopeIds)).toBe(true);
  await tick();
  expect(await readIndividualImportJob(ctx,legacyId,scopeIds)).toMatchObject({state:'completed',written:1});
  await submitIndividualImportJob(ctx,{...input,id:newId});
  await tick();
  expect(await readIndividualImportJob(ctx,newId,scopeIds)).toMatchObject({state:'failed',error:'downloadNewDailyTemplate',written:0});
 });

 it('retains equal-amount daily entries on distinct dates and refuses duplicates and mismatched types',async()=>{
  await owner.db.update(schema.payComponent).set({rule:{kind:'per_hour',rate:10}}).where(eq(schema.payComponent.id,componentId));
  const row=(date:string)=>[employeeCode,'Import Example','2026-08','IMP','BONUS',date,'hours','2','daily'];
  const input=await validate('daily',[row('2026-07-30'),row('2026-07-31'),row('2026-07-31')]);expect(input.preview).toMatchObject({valid:2,invalid:1});
  const saved=await confirm(input.id);expect(saved.written).toBe(2);const rows=await owner.db.select().from(schema.payrollIndividualTxn);expect(rows.map(r=>r.amount)).toEqual(['20.00','20.00']);expect(new Set(rows.map(r=>r.txnDate)).size).toBe(2);
  const replay=await validate('daily',[row('2026-07-30'),row('2026-07-31')]);expect(replay.preview.valid).toBe(0);
  await owner.db.update(schema.payComponent).set({rule:null}).where(eq(schema.payComponent.id,componentId));const unsupported=await validate('daily',[row('2026-08-10')]);expect(unsupported.preview.rows[0].reason).toBe('dailyInputTypeMismatch');
 });
 it('validates explicit types by row and writes a direct daily amount without quantity',async()=>{
  const daily=(date:string,unit:string,value:string)=>[employeeCode,'Import Example','2026-08','IMP','BONUS',date,unit,value,'daily'];
  await owner.db.update(schema.payComponent).set({rule:null}).where(eq(schema.payComponent.id,componentId));
  const a=await validate('daily',[
   // 0f4f9b77 — 'minutes' is now an Input Type; 'mins' is still not one.
   daily('2026-08-01','','9'),daily('2026-08-02','mins','10'),
   daily('2026-08-03','days','1'),daily('2026-08-04',' AMOUNT ','151.50'),
  ]);
  expect(a.preview.rows.map(r=>[r.rowNum,r.reason])).toEqual([[2,'inputTypeRequired'],[3,'inputTypeInvalid'],[4,'dailyInputTypeMismatch'],[5,'']]);
  expect(a.preview.rows[3]).toMatchObject({inputType:'amount',inputValue:151.50,amount:'151.50'});
  const saved=await confirm(a.id);expect(saved.written).toBe(1);
  expect(saved.outcomes[3].snapshot).toMatchObject({quantity:null,unit:'amount',amount:'151.50'});
  await owner.db.update(schema.payComponent).set({rule:{kind:'per_hour',rate:10}}).where(eq(schema.payComponent.id,componentId));
  // 7b5b1665 (owner, 24 Nov 2026: aac17dd0 kept) — still refused, now pointing an amount to One Total for the Month.
  const blocked=await validate('daily',[daily('2026-08-06','amount','999')]);
  expect(blocked.preview.rows[0]).toMatchObject({reason:'dailyAmountUseMonthly',detail:{value:'hours'}});
 });
 it('34062f81: a Day by Day import prices calendar_days from each row\'s own date, in preview and on confirmation',async()=>{
  // basic / calendar_days x days, paid in October (31 days). Expected figures are independent literals for RM5,000 and 1 day.
  await owner.db.update(schema.payComponent).set({rule:{kind:'formula',start:{ref:'basic'},terms:[{op:'/',operand:{ref:'calendar_days'}},{op:'*',operand:{ref:'days'}}]}}).where(eq(schema.payComponent.id,componentId));
  const expected:[string,string][]=[['2026-09-28','166.67'],['2026-10-10','161.29'],['2026-02-15','178.57'],['2024-02-15','172.41']];
  const input=await validate('daily',expected.map(([date])=>[employeeCode,'Import Example','2026-10','IMP','BONUS',date,'days','1','daily']));
  expect(input.preview).toMatchObject({valid:4,invalid:0});expect(input.preview.rows.map(r=>r.amount)).toEqual(expected.map(([,amount])=>amount));
  const saved=await confirm(input.id);expect(saved.written).toBe(4);expect(saved.outcomes.map(o=>o.state)).toEqual(['imported','imported','imported','imported']);
  const rows=await owner.db.select().from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.employmentId,employeeId));
  expect(rows.map(r=>[r.txnDate,r.amount]).sort()).toEqual([...expected].sort());expect(new Set(rows.map(r=>r.payPeriod))).toEqual(new Set(['2026-10']));
 });
 it('atomically refuses edited records, then safely reverses an eligible batch without deleting its log or manual entries',async()=>{
  const input=await validate('monthly',[monthly()]);const saved=await confirm(input.id),id=saved.outcomes[0].transactionId!;
  await owner.db.update(schema.payrollIndividualTxn).set({amount:'251.00'}).where(eq(schema.payrollIndividualTxn.id,id));await expect(revert(input.id)).rejects.toThrow('importRowsChanged');expect((await readIndividualImport(adminCtx(base),input.id,[base.companyId])).state).toBe('completed');
  const another=await validate('monthly',[monthly('500','2026-08-02')]),batch=await confirm(another.id);
  const [manual]=await owner.db.insert(schema.payrollIndividualTxn).values({tenantId:base.tenantId,companyId:base.companyId,payPeriod:'2026-08',employmentId:employeeId,kind:'earning',componentId,txnDate:'2026-08-03',amount:'100.00',source:'manual'}).returning();
  const reversed=await revert(another.id);expect(reversed).toMatchObject({state:'reverted',written:1});expect(reversed.outcomes).toEqual(batch.outcomes);expect(reversed.revertedBy).toBe(base.adminUserId);
  expect((await revert(another.id)).state).toBe('reverted');const remaining=await owner.db.select().from(schema.payrollIndividualTxn);expect(remaining.map(r=>r.id).sort()).toEqual([id,manual.id].sort());
 });
 it('warns on optional name mismatch and rejects ambiguous configured cycles without guessing',async()=>{
  const row=monthly();row[1]='Different name';const input=await validate('monthly',[row]);expect(input.preview.rows[0].warnings?.map(w=>w.reason)).toContain('employeeNameMismatch');
  await owner.db.insert(schema.payrollCycle).values({tenantId:base.tenantId,companyId:base.companyId,name:'Other cycle',code:'OTHER',runType:'off_cycle'});
  row[3]='';const ambiguous=await validate('monthly',[row]);expect(ambiguous.preview.rows[0].reason).toBe('cycleAmbiguous');
 });
 it('denies unauthorized contexts and scope tampering before disclosing a batch',async()=>{
  const input=await validate('monthly',[monthly()]);
  await expect(readIndividualImport({...adminCtx(base),roles:['employee']},input.id,[base.companyId])).rejects.toThrow('importAccessDenied');
  await expect(readIndividualImport(adminCtx(base),input.id,[])).rejects.toThrow('importAccessDenied');
  await expect(readIndividualImport(adminCtx(base),input.id,[randomUUID()])).rejects.toThrow('importAccessDenied');
 });
 it('pins the validated payee when a real employee-code command reassigns the same lookup code',async()=>{
  const a=adminCtx(base),input=await validate('monthly',[monthly()]);expect(input.preview.rows[0]).toMatchObject({ok:true,amount:'250.00'});
  const bob=await hireEmployee(a,{person:{fullName:'Other Import Employee',primaryEmail:`other-${randomUUID()}@example.invalid`},companyId:base.companyId,departmentId:base.deptA,employmentType:'full_time',hiredOn:'2026-01-01'});
  await setCompensation(a,{employmentId:bob.employmentId,basicSalary:5000,monthlyAllowance:0,effectiveFrom:'2026-01-01'});
  await setEmployeeCode(a,{employmentId:employeeId,employeeCode:'IMPORT-OLD',expectedCode:employeeCode});
  await setEmployeeCode(a,{employmentId:bob.employmentId,employeeCode,expectedCode:undefined});
  const saved=await confirm(input.id);expect(saved.written).toBe(0);expect(saved.outcomes[0]).toMatchObject({state:'failed',row:{reason:'previewChanged',amount:'250.00'}});
  expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(0);
  const [stored]=await owner.db.select().from(schema.payrollTxnImportAttempt).where(eq(schema.payrollTxnImportAttempt.id,input.id));expect(stored.bindings['2']).toMatchObject({employmentId:employeeId,companyId:base.companyId,componentId,intendedCycleId:cycleId,payPeriod:'2026-08',txnDate:'2026-07-31',sourceRef:expect.any(String)});
 });
 it('pins the cycle identity when its code is rerouted to another same-value configured cycle',async()=>{
  const a=adminCtx(base),input=await validate('monthly',[monthly()]);expect(input.preview.rows[0]).toMatchObject({ok:true,amount:'250.00'});
  await upsertPayrollCycle(a,{id:cycleId,companyId:base.companyId,name:'Import Monthly',code:'IMP-OLD',runType:'off_cycle'});
  const replacement=await upsertPayrollCycle(a,{companyId:base.companyId,name:'New Import Monthly',code:'IMP',runType:'regular'});expect(replacement.id).not.toBe(cycleId);
  const saved=await confirm(input.id);expect(saved.written).toBe(0);expect(saved.outcomes[0]).toMatchObject({state:'failed',row:{reason:'previewChanged',amount:'250.00'}});expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(0);
 });
 it('pins the pay item identity even when its replacement keeps the same amount and kind',async()=>{
  const input=await validate('monthly',[monthly()]);
  await owner.db.update(schema.payComponent).set({code:'BONUS-OLD'}).where(eq(schema.payComponent.id,componentId));
  await owner.db.insert(schema.payComponent).values({tenantId:base.tenantId,code:'BONUS',name:'Replacement bonus',kind:'allowance'});
  const saved=await confirm(input.id);expect(saved.written).toBe(0);expect(saved.outcomes[0]).toMatchObject({state:'failed',row:{reason:'previewChanged',amount:'250.00'}});expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(0);
 });
 it('refuses an unbound historical validated attempt rather than inventing a canonical approval',async()=>{
  const input=await validate('monthly',[monthly()]);
  const [original]=await owner.db.select().from(schema.payrollTxnImportAttempt).where(eq(schema.payrollTxnImportAttempt.id,input.id));
  // A physical old-attempt witness uses the additive {} default; no trigger or guard is disabled.
  const [unbound]=await owner.withTenant(adminCtx(base),tx=>tx.insert(schema.payrollTxnImportAttempt).values({tenantId:base.tenantId,operationId:randomUUID(),createdBy:base.adminUserId,companyIds:[base.companyId],sourceName:original.sourceName,sourceHash:original.sourceHash,method:original.method,records:original.records,preview:original.preview}).returning());
  expect(unbound.bindings).toEqual({});const saved=await confirm(unbound.id);expect(saved.written).toBe(0);expect(saved.outcomes[0]).toMatchObject({state:'failed',row:{reason:'previewChanged'}});
  await expect(owner.db.update(schema.payrollTxnImportAttempt).set({bindings:{}}).where(eq(schema.payrollTxnImportAttempt.id,input.id))).rejects.toThrow();
 });
 it('bounds the definer lock helper to actual companies and tenants despite forged runtime-inserted bindings',async()=>{
  const a=adminCtx(base),input=await validate('monthly',[monthly()]);
  const [original]=await owner.db.select().from(schema.payrollTxnImportAttempt).where(eq(schema.payrollTxnImportAttempt.id,input.id));
  const binding=original.bindings['2'];
  const [otherCompany]=await owner.db.insert(schema.company).values({tenantId:base.tenantId,legalName:'Other import employer'}).returning();
  const [otherDepartment]=await owner.db.insert(schema.department).values({tenantId:base.tenantId,companyId:otherCompany.id,name:'Other department'}).returning();
  const otherEmployee=await hireEmployee(a,{person:{fullName:'Other company employee',primaryEmail:`otherco-${randomUUID()}@example.invalid`},companyId:otherCompany.id,departmentId:otherDepartment.id,employmentType:'full_time',hiredOn:'2026-01-01'});
  const otherCycle=await upsertPayrollCycle(a,{companyId:otherCompany.id,name:'Other company cycle',code:'OTHER',runType:'regular'});
  const otherBatch=await createBatch(a,{companyId:otherCompany.id,payPeriod:'2026-08',payrollCycleId:otherCycle.id});
  const foreign=await seedBase();const [foreignComponent]=await owner.db.insert(schema.payComponent).values({tenantId:foreign.tenantId,code:'FOREIGN',name:'Foreign component',kind:'allowance'}).returning();
  const [scopedUser]=await owner.db.insert(schema.appUser).values({tenantId:base.tenantId,workosUserId:randomUUID()}).returning();
  await owner.db.insert(schema.roleAssignment).values({tenantId:base.tenantId,appUserId:scopedUser.id,role:'hr_admin',companyId:base.companyId});
  const scoped={...a,userId:scopedUser.id,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:base.companyId}]};
  const probe=(bindings:Record<string,schema.PayrollTxnImportBinding>,companyIds=[base.companyId])=>withTenant(scoped,async tx=>{
   const [forged]=await tx.insert(schema.payrollTxnImportAttempt).values({tenantId:base.tenantId,operationId:randomUUID(),createdBy:scopedUser.id,companyIds,sourceName:original.sourceName,sourceHash:original.sourceHash,method:original.method,records:original.records,preview:original.preview,bindings}).returning();
   await tx.execute(sql`set local lock_timeout='1000ms'`);
   await tx.execute(sql`select app.payroll_txn_import_lock_bindings(${forged.id}::uuid)`);
  });
  // Holding the unauthorized row proves rejection happens without trying a role-bypassing row lock.
  await owner.db.transaction(async tx=>{
   await tx.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.id,otherEmployee.employmentId)).for('update');
   expect(await probe({'2':{...binding,employmentId:otherEmployee.employmentId}}).then(()=>null,pgSqlState)).toBe('42501');
  });
  for(const patch of [{intendedCycleId:otherCycle.id},{targetBatchId:otherBatch.batchId},{componentId:foreignComponent.id},{companyId:otherCompany.id},{employmentId:'not-a-uuid'}]){
   expect(await probe({'2':{...binding,...patch}}).then(()=>null,pgSqlState)).toBe('42501');
  }
  expect(await probe({},[]).then(()=>null,pgSqlState)).toBe('42501');
  // A named agent has no login authority, including when it knows a valid attempt UUID.
  await owner.db.insert(schema.aiAgentPrincipal).values({tenantId:base.tenantId}).onConflictDoNothing();
  const [principal]=await owner.db.select().from(schema.aiAgentPrincipal).where(eq(schema.aiAgentPrincipal.tenantId,base.tenantId));
  const agent={tenantId:base.tenantId,roles:[],agent:{principalId:principal.id,enablements:[]}};
  expect(await withTenant(agent,tx=>tx.execute(sql`select app.payroll_txn_import_lock_bindings(${input.id}::uuid)`)).then(()=>null,pgSqlState)).toBe('42501');
  expect(await withTenant(a,async tx=>{
   await tx.execute(sql`select set_config('app.agent_principal_id',${principal.id},true)`);
   return tx.execute(sql`select app.payroll_txn_import_lock_bindings(${input.id}::uuid)`);
  }).then(()=>null,pgSqlState)).toBe('42501');
  await expect(validateIndividualImport(agent,{operationId:randomUUID(),sourceName:'agent.xlsx',csv:csv('monthly',[monthly()]),method:'monthly',scopeIds:[base.companyId]})).rejects.toThrow('importAccessDenied');
 });
 it('requires a fresh preview after a pay-rule change instead of silently writing a new amount',async()=>{
  await owner.db.update(schema.payComponent).set({rule:{kind:'per_hour',rate:10}}).where(eq(schema.payComponent.id,componentId));
  const input=await validate('daily',[[employeeCode,'Import Example','2026-08','IMP','BONUS','2026-08-01','hours','2','daily']]);expect(input.preview.rows[0].amount).toBe('20.00');
  await owner.db.update(schema.payComponent).set({rule:{kind:'per_hour',rate:12}}).where(eq(schema.payComponent.id,componentId));
  const result=await confirm(input.id);expect(result.written).toBe(0);expect(result.outcomes[0]).toMatchObject({state:'failed',row:{reason:'previewChanged'}});expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(0);
 });
 it('serializes simultaneous confirmations and reversals without duplicate effects',async()=>{
  const input=await validate('monthly',[monthly()]);const results=await Promise.all([confirm(input.id),confirm(input.id)]);expect(results.map(r=>r.written)).toEqual([1,1]);expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(1);
  const reversed=await Promise.all([revert(input.id),revert(input.id)]);expect(reversed.map(r=>r.state)).toEqual(['reverted','reverted']);expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(0);
 });
 it('requires the processed-payroll acknowledgement, marks recalculation and refuses closed targets atomically',async()=>{
  const a=adminCtx(base),{batchId}=await createBatch(a,{companyId:base.companyId,payPeriod:'2026-08',payrollCycleId:cycleId});
  await owner.db.update(schema.payrollBatch).set({status:'processed'}).where(eq(schema.payrollBatch.id,batchId));
  const input=await validate('monthly',[monthly()]),saved=await confirm(input.id);expect(saved.written).toBe(1);
  await expect(revert(input.id)).rejects.toThrow('confirmProcessedRevert');expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(1);
  const reversed=await revertIndividualImport(a,{id:input.id,scopeIds:[base.companyId],confirmProcessed:true});expect(reversed.state).toBe('reverted');
  const [batch]=await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id,batchId));expect(batch.needsRecalcAt).not.toBeNull();
  const next=await validate('monthly',[monthly('500','2026-08-02')]),created=await confirm(next.id);expect(created.written).toBe(1);
  await owner.db.update(schema.payrollBatch).set({status:'closed'}).where(eq(schema.payrollBatch.id,batchId));
  await expect(revertIndividualImport(a,{id:next.id,scopeIds:[base.companyId],confirmProcessed:true})).rejects.toThrow();expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(1);expect((await readIndividualImport(a,next.id,[base.companyId])).state).toBe('completed');
  const locked=await validate('monthly',[monthly('700','2026-08-04')]);expect(locked.preview.valid).toBe(0);expect(locked.preview.rows[0].reason).toBe('runNotWritable');
 });
 it('retains failed validation attempts and refuses method-mismatched headings before any writes',async()=>{
  const input=await validateIndividualImport(adminCtx(base),{operationId:randomUUID(),sourceName:'wrong.xlsx',csv:csv('monthly',[monthly()]),method:'daily',scopeIds:[base.companyId]});
  expect(input.preview.fileError).toBe('templateMismatch');await expect(confirm(input.id)).rejects.toThrow('templateMismatch');expect(await owner.db.select().from(schema.payrollIndividualTxn)).toHaveLength(0);
 });
});
