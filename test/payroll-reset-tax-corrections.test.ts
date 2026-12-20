/**
 * Reset Payroll Process removes the run's income-tax corrections (owner decision, 1 December 2026; migration 7765).
 *
 * Production, 1 December 2026: a processed run whose payslips carried income-tax corrections (ADR-0167) could not be
 * reset. The payslip delete was refused by payroll_tax_basis_revision_payslip_id_fkey and the user saw "This record is
 * still used by other records". The fixture is the one in payroll-corrected-source-reprocess.test.ts: a native run
 * whose Pay Item changed treatment after processing, corrected by Recalculate Income Tax Value, then reprocessed (which
 * keeps the payslip id and records a replacement), as on production.
 */
import {setPayrollBatchComponent} from '../core/pay-components';
import {afterAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq,sql} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {withTenant,type SessionContext} from '../db/client';
import * as S from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {createBatch,generatePayslips,removeEmployeePayroll,reprocessSelectedEmployees,resetProcessedBatch} from '../core/payroll';
import {previewTaxBasisRecalculation,confirmTaxBasisRecalculation} from '../core/payroll-tax-basis';
import {closeAll,entitledCtx,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';

let b:Base,ctx:SessionContext,employmentId:string,colleagueId:string,travelId:string,january:string,february:string;
const slip=async(runId:string)=>(await owner.db.select().from(S.payslip).where(and(eq(S.payslip.batchId,runId),eq(S.payslip.employmentId,employmentId))))[0];
const archive=()=>owner.client<{kind:string;row_id:string;payslip_id:string;batch_id:string;reset_event_id:string;original:Record<string,unknown>}[]>`select kind,row_id,payslip_id,batch_id,reset_event_id,original from payroll_tax_basis_reset_removal order by kind,row_id`;

beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components','active');await setModule(b.tenantId,'multi_cycle_payroll','active');
 await setSetting(b.tenantId,'payroll.reset_enabled',true);ctx=await entitledCtx(b);
 const subject=await hireEmployee(ctx,{person:{fullName:'Fictional reset employee',primaryEmail:'reset-tax-corrections@example.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2025-01-01'});employmentId=subject.employmentId;
 await setCompensation(ctx,{employmentId,basicSalary:5000,effectiveFrom:'2025-01-01'});await setStatutoryProfileMY(ctx,{personId:subject.personId,icNumber:'850202025555',taxCategory:1,numChildren:0});
 // A colleague with no correction, so removing the corrected employee does not empty the run.
 const colleague=await hireEmployee(ctx,{person:{fullName:'Fictional reset colleague',primaryEmail:'reset-tax-colleague@example.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2025-01-01'});colleagueId=colleague.employmentId;
 await setCompensation(ctx,{employmentId:colleagueId,basicSalary:4000,effectiveFrom:'2025-01-01'});await setStatutoryProfileMY(ctx,{personId:colleague.personId,icNumber:'860303035555',taxCategory:1,numChildren:0});
 const [item]=await owner.db.insert(S.payComponent).values({tenantId:b.tenantId,code:'TRV',name:'Fictional travel',kind:'allowance',displayCategory:'allowance',includedInPcb:true,includedInEpf:false,includedInSocsoEis:false,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_NON-TAXABLE'}).returning();travelId=item.id;
 january=(await createBatch(ctx,{companyId:b.companyId,payPeriod:'2026-01'})).batchId;
 await setPayrollBatchComponent(ctx,{batchId:january,employmentId,componentId:travelId,amount:500});await generatePayslips(ctx,{batchId:january});
 february=(await createBatch(ctx,{companyId:b.companyId,payPeriod:'2026-02'})).batchId;
 await setPayrollBatchComponent(ctx,{batchId:february,employmentId,componentId:travelId,amount:500});await generatePayslips(ctx,{batchId:february});
 // The Pay Item changes treatment after both months were processed, so both months need a correction.
 await owner.db.update(S.payComponent).set({pcbExemptionCode:'PCB_TAXABLE'}).where(eq(S.payComponent.id,travelId));
 const p=await previewTaxBasisRecalculation(ctx,{companyId:b.companyId,year:2026,upToMonth:2,employmentIds:[employmentId]});expect(p.blockedCount).toBe(0);expect(p.eligibleCount).toBe(1);
 await confirmTaxBasisRecalculation(ctx,{previewId:p.previewId,previewHash:p.previewHash});
});
afterAll(closeAll);

describe('Reset Payroll Process with income-tax corrections',()=>{
 it('removes only the reset run\'s corrections and replacements, archives exact copies and returns the run to draft',async()=>{
  const janSlip=await slip(january),febSlip=await slip(february);
  const revisions=await owner.db.select().from(S.payrollTaxBasisRevision);
  expect(revisions.map(r=>r.payslipId).sort()).toEqual([janSlip.id,febSlip.id].sort());
  // Reprocess February, as production did: the payslip id is kept and a replacement now also points at it.
  expect((await reprocessSelectedEmployees(ctx,{batchId:february,employmentIds:[employmentId],idempotencyKey:randomUUID()})).status).toBe('completed');
  expect((await slip(february)).id).toBe(febSlip.id);
  const [replacement]=await owner.client<{id:string;before_hash:string;after_hash:string;correction_id:string}[]>`select id,before_hash,after_hash,correction_id from payroll_tax_basis_replacement`;
  expect(replacement).toBeDefined();
  const febRevision=revisions.find(r=>r.payslipId===febSlip.id)!,janRevision=revisions.find(r=>r.payslipId===janSlip.id)!;

  const result=await resetProcessedBatch(ctx,{batchId:february,reason:'Delete to Import'});
  expect(result.payslipsCleared).toBe(2);
  const [run]=await owner.db.select().from(S.payrollBatch).where(eq(S.payrollBatch.id,february));expect(run.status).toBe('draft');
  expect(await owner.db.select().from(S.payslip).where(eq(S.payslip.batchId,february))).toEqual([]);

  // January's correction and payslip are untouched; February's correction and replacement are gone.
  expect(await owner.db.select().from(S.payrollTaxBasisRevision)).toEqual([janRevision]);
  expect(await owner.client`select id from payroll_tax_basis_replacement`).toHaveLength(0);
  expect((await slip(january)).id).toBe(janSlip.id);

  // The custody copy names the reset event and keeps the complete revision and the replacement's hashes.
  const [event]=await owner.client<{id:string}[]>`select id from domain_event where aggregate_id=${february}::uuid and event_type='payroll-batch.reset'`;
  const copies=await archive();
  expect(copies.map(c=>[c.kind,c.row_id,c.payslip_id,c.batch_id,c.reset_event_id])).toEqual([
   ['replacement',replacement.id,febSlip.id,february,event.id],
   ['revision',febRevision.id,febSlip.id,february,event.id],
  ].sort((x,y)=>`${x[0]}${x[1]}`.localeCompare(`${y[0]}${y[1]}`)));
  const revisionCopy=copies.find(c=>c.kind==='revision')!.original,replacementCopy=copies.find(c=>c.kind==='replacement')!.original;
  expect(revisionCopy).toMatchObject({id:febRevision.id,payslip_id:febSlip.id,source_hash:febRevision.sourceHash,ordinal:febRevision.ordinal,period:'2026-02',batch_id:febRevision.batchId});
  expect(revisionCopy.basis).toEqual(febRevision.basis);
  expect(replacementCopy).toMatchObject({id:replacement.id,correction_id:replacement.correction_id,before_hash:replacement.before_hash,after_hash:replacement.after_hash});
  expect(replacementCopy).not.toHaveProperty('before_source');expect(replacementCopy).not.toHaveProperty('after_source');

  // The month calculates again from the draft.
  await generatePayslips(ctx,{batchId:february});
  const [again]=await owner.db.select().from(S.payrollBatch).where(eq(S.payrollBatch.id,february));expect(again.status).toBe('processed');
  expect(await slip(february)).toBeDefined();
 });

 it('removing a corrected employee from a processed run archives and removes only that employee\'s corrections (7775)',async()=>{
  const janSlip=await slip(january),febSlip=await slip(february);
  const revisions=await owner.db.select().from(S.payrollTaxBasisRevision);
  const febRevision=revisions.find(r=>r.payslipId===febSlip.id)!,janRevision=revisions.find(r=>r.payslipId===janSlip.id)!;
  // Reprocess first, so a replacement also points at February's payslip, as on production.
  expect((await reprocessSelectedEmployees(ctx,{batchId:february,employmentIds:[employmentId],idempotencyKey:randomUUID()})).status).toBe('completed');
  const [replacement]=await owner.client<{id:string}[]>`select id from payroll_tax_basis_replacement`;
  const colleagueSlip=(await owner.db.select().from(S.payslip).where(and(eq(S.payslip.batchId,february),eq(S.payslip.employmentId,colleagueId))))[0];
  expect(colleagueSlip).toBeDefined();

  await removeEmployeePayroll(ctx,{batchId:february,employmentIds:[employmentId],reason:'Leaver removed from the run'});

  const [run]=await owner.db.select().from(S.payrollBatch).where(eq(S.payrollBatch.id,february));expect(run.status).toBe('processed');
  expect(await slip(february)).toBeUndefined();
  expect((await owner.db.select().from(S.payslip).where(eq(S.payslip.batchId,february))).map(r=>r.id)).toEqual([colleagueSlip.id]);
  expect(await owner.db.select().from(S.payrollTaxBasisRevision)).toEqual([janRevision]);
  expect(await owner.client`select id from payroll_tax_basis_replacement`).toHaveLength(0);
  const [event]=await owner.client<{id:string;payload:Record<string,unknown>}[]>`select id,payload from domain_event where aggregate_id=${february}::uuid and event_type='payroll-batch.employee-payroll-removed'`;
  expect(event.payload).toMatchObject({employmentIds:[employmentId],payslipsRemoved:1,taxCorrectionsRemoved:1});
  const copies=await archive();
  expect(copies.map(c=>[c.kind,c.row_id,c.payslip_id,c.batch_id,c.reset_event_id]).sort()).toEqual([
   ['replacement',replacement.id,febSlip.id,february,event.id],['revision',febRevision.id,febSlip.id,february,event.id],
  ].sort());
  expect(copies.find(c=>c.kind==='revision')!.original).toMatchObject({id:febRevision.id,source_hash:febRevision.sourceHash});
 });

 it('removing an employee without corrections keeps the removal event shape',async()=>{
  await removeEmployeePayroll(ctx,{batchId:february,employmentIds:[colleagueId],reason:'Leaver removed from the run'});
  const [event]=await owner.client<{payload:Record<string,unknown>}[]>`select payload from domain_event where aggregate_id=${february}::uuid and event_type='payroll-batch.employee-payroll-removed'`;
  expect(event.payload).not.toHaveProperty('taxCorrectionsRemoved');
  expect(await owner.db.select().from(S.payrollTaxBasisRevision)).toHaveLength(2);
  expect(await archive()).toEqual([]);
 });

 it('keeps corrections immutable outside a reset and refuses the removal function without a reset in progress',async()=>{
  const janSlip=await slip(january);
  // The application role has no delete privilege, and its update is refused as before.
  await expect(withTenant(ctx,tx=>tx.execute(sql`delete from payroll_tax_basis_revision where payslip_id=${janSlip.id}::uuid`))).rejects.toThrow();
  await expect(withTenant(ctx,tx=>tx.execute(sql`update payroll_tax_basis_revision set ordinal=ordinal+1 where payslip_id=${janSlip.id}::uuid`))).rejects.toThrow();
  // Even the owner is refused unless the transaction names this payslip's run as the one being reset.
  await expect(owner.client.begin(async tx=>{await tx`select set_config('app.payroll_tax_basis_reset_batch',${february},true)`;await tx`delete from payroll_tax_basis_revision where payslip_id=${janSlip.id}::uuid`;})).rejects.toThrow(/immutable/);
  await expect(owner.client`delete from payroll_tax_basis_revision where payslip_id=${janSlip.id}::uuid`).rejects.toThrow(/immutable/);
  // The removal definer refuses outside a reset, for another tenant, and for a run that is not processed.
  await expect(withTenant(ctx,tx=>tx.execute(sql`select app.payroll_reset_remove_tax_corrections(${january}::uuid)`))).rejects.toMatchObject({cause:expect.objectContaining({message:expect.stringMatching(/authority unavailable/)})});
  await expect(withTenant({...ctx,tenantId:randomUUID()},tx=>tx.execute(sql`select set_config('app.payroll_reset_event',${randomUUID()},true), app.payroll_reset_remove_tax_corrections(${january}::uuid)`))).rejects.toThrow();
  await expect(withTenant(ctx,tx=>tx.execute(sql`select app.payroll_removal_remove_tax_corrections(${january}::uuid,array[${employmentId}::uuid])`))).rejects.toMatchObject({cause:expect.objectContaining({message:expect.stringMatching(/removal authority unavailable/)})});
  await expect(withTenant(ctx,async tx=>{await tx.execute(sql`select set_config('app.payroll_removal_event',${randomUUID()},true)`);await tx.execute(sql`select app.payroll_removal_remove_tax_corrections(${january}::uuid,array[]::uuid[])`);})).rejects.toMatchObject({cause:expect.objectContaining({message:expect.stringMatching(/removal authority unavailable/)})});
  const draft=(await createBatch(ctx,{companyId:b.companyId,payPeriod:'2026-03'})).batchId;
  await expect(withTenant(ctx,async tx=>{await tx.execute(sql`select set_config('app.payroll_reset_event',${randomUUID()},true)`);await tx.execute(sql`select app.payroll_reset_remove_tax_corrections(${draft}::uuid)`);})).rejects.toMatchObject({cause:expect.objectContaining({message:expect.stringMatching(/authority unavailable/)})});
  expect(await owner.db.select().from(S.payrollTaxBasisRevision)).toHaveLength(2);
  expect(await archive()).toEqual([]);
  // The custody table is closed to the application and immutable.
  await expect(withTenant(ctx,tx=>tx.execute(sql`select * from payroll_tax_basis_reset_removal`))).rejects.toThrow();
 });
});
