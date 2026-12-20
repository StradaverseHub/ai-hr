/** Board item c05796a3 (Demo Group, staging, 1 December 2026): a company that still has its legacy BASIC Pay Item had every
 * native payslip with basic held by the income tax correction ("the original basic Pay Item identity is unavailable").
 * Payroll pays basic only from the Personnel Basic Salary record (feedback 64fb5e48), so the correction replays the saved
 * paid basic under the built-in basic identity. Real processed payroll, fictional people only. */
import {setPayrollBatchComponent} from '../core/pay-components';
import {afterAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import * as S from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {createBatch,generatePayslips} from '../core/payroll';
import {previewTaxBasisRecalculation,confirmTaxBasisRecalculation,getTaxBasisBatch} from '../core/payroll-tax-basis';
import {closeAll,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';

let b:Base,ctx:SessionContext,employmentId:string,travelId:string,legacyBasicId:string,batchId:string;
const selection=()=>({companyId:b.companyId,year:2026,upToMonth:1,employmentIds:[employmentId]});
const slip=async()=>(await owner.db.select().from(S.payslip).where(and(eq(S.payslip.batchId,batchId),eq(S.payslip.employmentId,employmentId))))[0];

beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components','active');ctx=await entitledCtx(b);
 const subject=await hireEmployee(ctx,{person:{fullName:'Fictional basic-pay employee',primaryEmail:'basic-pay@example.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2025-01-01'});employmentId=subject.employmentId;
 await setCompensation(ctx,{employmentId,basicSalary:5000,effectiveFrom:'2025-01-01'});await setStatutoryProfileMY(ctx,{personId:subject.personId,icNumber:'850303035555',taxCategory:1,numChildren:0});
 // The legacy company item, set up unlike payroll's own treatment: no tax classification and excluded from income tax.
 const [legacy]=await owner.db.insert(S.payComponent).values({tenantId:b.tenantId,code:'BASIC',name:'Basic salary (legacy)',kind:'allowance',displayCategory:'basic',includedInPcb:false,includedInEpf:true,includedInSocsoEis:true,pcbRemunerationType:null}).returning();legacyBasicId=legacy.id;
 const [item]=await owner.db.insert(S.payComponent).values({tenantId:b.tenantId,code:'TRV',name:'Fictional travel',kind:'allowance',displayCategory:'allowance',includedInPcb:true,includedInEpf:false,includedInSocsoEis:false,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_NON-TAXABLE'}).returning();travelId=item.id;
 batchId=(await createBatch(ctx,{companyId:b.companyId,payPeriod:'2026-01'})).batchId;
 await setPayrollBatchComponent(ctx,{batchId,employmentId,componentId:travelId,amount:500});await generatePayslips(ctx,{batchId});
 // The later classification change the correction exists for: travel becomes taxable.
 await owner.db.update(S.payComponent).set({pcbExemptionCode:'PCB_TAXABLE'}).where(eq(S.payComponent.id,travelId));
});
afterAll(closeAll);

describe('c05796a3 income tax correction with a legacy BASIC Pay Item',()=>{
 it('corrects a native payslip with basic pay and taxes basic as payroll did',async()=>{
  const source=await slip();
  // The reported shape: basic paid from Personnel, never itemised through the company BASIC item.
  expect(Number(source.basicSalary)).toBe(5000);
  const lines=(source.statutory as {componentLines:{code:string}[]}).componentLines;
  expect(lines.map(line=>line.code)).toEqual(['TRV']);
  expect((source.statutory as {bases:{pcb:number}}).bases.pcb).toBe(5000);

  const preview=await previewTaxBasisRecalculation(ctx,selection());
  expect(preview.blockedCount).toBe(0);expect(preview.eligibleCount).toBe(1);
  const [who]=preview.employees;expect(who.reason??null).toBeNull();
  expect(who.months).toHaveLength(1);
  const [month]=who.months;
  expect([month.beforeTaxable,month.taxable,month.difference]).toEqual([5000,5500,500]);
  expect(month.items.find(item=>item.code==='BASIC')).toMatchObject({name:'Basic salary',amount:5000,taxable:5000,exempt:0,latestTreatment:'Taxable · normal'});
  expect(month.items.find(item=>item.code==='TRV')).toMatchObject({amount:500,taxable:500,exempt:0});
  // Evidence names the built-in basic identity, never the legacy company item.
  const applied=(month.basis.appliedSettings as {id:string}[]).map(setting=>setting.id).sort();
  expect(applied).toEqual(['system-basic-salary',travelId].sort());
  expect(applied).not.toContain(legacyBasicId);

  const result=await confirmTaxBasisRecalculation(ctx,{previewId:preview.previewId,previewHash:preview.previewHash});
  const batch=await getTaxBasisBatch(ctx,result.id);
  expect(batch?.employees.map(e=>({status:e.status,reason:e.reason}))).toEqual([{status:'completed',reason:null}]);
  const revisions=await owner.db.select().from(S.payrollTaxBasisRevision);
  expect(revisions).toHaveLength(1);expect(revisions[0].payslipId).toBe(source.id);
  // Nothing else changed: the payslip and the legacy item are as they were.
  expect(await slip()).toEqual(source);
  const [legacy]=await owner.db.select().from(S.payComponent).where(eq(S.payComponent.id,legacyBasicId));
  expect(legacy).toMatchObject({code:'BASIC',includedInPcb:false,pcbRemunerationType:null,archivedAt:null});
  // Safe to preview again: the corrected month is now unchanged.
  const again=await previewTaxBasisRecalculation(ctx,selection());
  expect([again.blockedCount,again.eligibleCount,again.unchangedCount]).toEqual([0,0,1]);
 });

 it('gives the same correction as a company with no BASIC Pay Item',async()=>{
  const pinned=await previewTaxBasisRecalculation(ctx,selection());
  await owner.db.delete(S.payComponent).where(eq(S.payComponent.id,legacyBasicId));
  const plain=await previewTaxBasisRecalculation(ctx,selection());
  const shape=(p:typeof pinned)=>p.employees.map(e=>({status:e.status,months:e.months.map(m=>({beforeTaxable:m.beforeTaxable,taxable:m.taxable,exempt:m.exempt,items:m.items,pcb:m.basis.pcb,normal:m.basis.normal,applied:m.basis.appliedSettings}))}));
  expect(shape(pinned)).toEqual(shape(plain));
  expect(shape(plain)[0].months[0].taxable).toBe(5500);
 });

 it('holds with a plain message naming the month and the Pay Item when an item on the payslip is gone',async()=>{
  await owner.db.update(S.payComponent).set({code:'TRV_RENAMED'}).where(eq(S.payComponent.id,travelId));
  const preview=await previewTaxBasisRecalculation(ctx,selection());
  expect(preview.blockedCount).toBe(1);expect(preview.eligibleCount).toBe(0);
  const [who]=preview.employees;
  expect(who.reason).toBe('January 2026: the Pay Item TRV (Fictional travel) used on this payslip no longer exists. Restore it under Pay Items, then preview again.');
  expect(who.reason).not.toMatch(/basic Pay Item identity/);
 });
});
