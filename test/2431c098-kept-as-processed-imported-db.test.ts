/**
 * Board 2431c098 — a kept month beside imported payroll history. A fictional employee's January and February 2026 come
 * from a payroll history import (Pay Item lines: basic RM5,000.00 and travel RM500.00, travel outside PCB when imported and
 * inside it now); March 2026 is processed natively and then loses its saved Pay Item lines (the reported shape).
 * The imported months, which have lines, are recalculated from their retained source as before; the March month without
 * lines keeps its saved figures and writes no correction. This pins the interaction between imported-history months and a
 * kept month, so a later change to which employees or months a recalculation sees in imported history shows up here.
 * PCB paid and the payslips never change.
 */
import {afterAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import type {SessionContext} from '../db/client';
import * as S from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {createBatch,generatePayslips} from '../core/payroll';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {previewPayrollHistoryUpload,confirmPayrollHistoryUpload} from '../core/payroll-history-revisions';
import {previewTaxBasisRecalculation,confirmTaxBasisRecalculation,getTaxBasisBatch} from '../core/payroll-tax-basis';
import {taxBasisKeptMonths} from '../lib/payroll-tax-basis';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {closeAll,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';

let b:Base,ctx:SessionContext,employmentId:string,travelId:string,marchBatch:string;
const selection=()=>({companyId:b.companyId,year:2026,upToMonth:3,employmentIds:[employmentId]});
const importedRows=['01','02'].flatMap(month=>[
 ['0007',`2026-${month}`,'ME','BASIC','TAXCO','5000'],['0007',`2026-${month}`,'ME','TRV','TAXCO','500'],
 ['0007',`2026-${month}`,'ME','EEEPF','TAXCO','0'],['0007',`2026-${month}`,'ME','EESOCSO','TAXCO','0'],
 ['0007',`2026-${month}`,'ME','EEEIS','TAXCO','0'],['0007',`2026-${month}`,'ME','PCB','TAXCO','0'],
]);
type Statutory=Record<string,unknown>&{pcb?:number;bases?:{pcb?:number};importedTaxBasis?:{state?:string};componentLines?:unknown};
const statutoryOf=(slip:{statutory:unknown})=>slip.statutory as Statutory;
const slips=async()=>(await owner.db.select().from(S.payslip).where(eq(S.payslip.employmentId,employmentId))).sort((x,y)=>x.id.localeCompare(y.id));
const revisions=async()=>owner.db.select().from(S.payrollTaxBasisRevision).where(eq(S.payrollTaxBasisRevision.employmentId,employmentId));

beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');ctx=await entitledCtx(b);
 await owner.db.update(S.company).set({companyLabel:'TAXCO'}).where(eq(S.company.id,b.companyId));await seedPayrollCycleCatalog(ctx,b.companyId);
 const [travel]=await owner.db.insert(S.payComponent).values({tenantId:b.tenantId,code:'TRV',name:'Fictional travel',kind:'allowance',displayCategory:'allowance',includedInPcb:false,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'}).returning({id:S.payComponent.id});travelId=travel.id;
 const subject=await hireEmployee(ctx,{person:{fullName:'Fictional imported kept-month employee',primaryEmail:'kept-month-imported@example.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:'0007',hiredOn:'2025-01-01'});employmentId=subject.employmentId;
 await setCompensation(ctx,{employmentId,basicSalary:5000,effectiveFrom:'2025-01-01'});await setStatutoryProfileMY(ctx,{personId:subject.personId,icNumber:'850505055555',taxCategory:1,numChildren:0});
 // January and February: imported history with Pay Item lines.
 const draft=await previewPayrollHistoryUpload(ctx,{name:'source.csv',operationKey:randomUUID(),content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...importedRows]))});
 expect(draft.plan.counts.invalid).toBe(0);
 await confirmPayrollHistoryUpload(ctx,{attemptId:draft.attemptId,previewHash:draft.plan.previewHash,confirmReplacement:true});
 // March: processed natively (basic only), then its saved Pay Item lines are lost.
 marchBatch=(await createBatch(ctx,{companyId:b.companyId,payPeriod:'2026-03'})).batchId;await generatePayslips(ctx,{batchId:marchBatch});
 const [march]=await owner.db.select().from(S.payslip).where(and(eq(S.payslip.batchId,marchBatch),eq(S.payslip.employmentId,employmentId)));
 await owner.db.update(S.payslip).set({basicSalary:'0.00',statutory:{...statutoryOf(march),componentLines:[]}}).where(eq(S.payslip.id,march.id));
 // The later classification change the recalculation exists for: travel now counts for PCB.
 await owner.db.update(S.payComponent).set({includedInPcb:true}).where(eq(S.payComponent.id,travelId));
});
afterAll(closeAll);

describe('2431c098 a kept month beside imported payroll history',()=>{
 it('recalculates the imported months that have lines and keeps the month without lines as processed',async()=>{
  const before=await slips();
  expect(before).toHaveLength(3);
  const [march]=await owner.db.select().from(S.payslip).where(and(eq(S.payslip.batchId,marchBatch),eq(S.payslip.employmentId,employmentId)));
  expect(statutoryOf(march).componentLines).toEqual([]);
  expect(Number(march.grossPay)).toBeGreaterThan(0);
  const marchBase=statutoryOf(march).bases?.pcb;
  expect(marchBase).toBe(5000);
  // The imported months carry their accepted import projection.
  for(const slip of before.filter(slip=>slip.id!==march.id))expect(statutoryOf(slip).importedTaxBasis?.state).toBe('ready');

  const preview=await previewTaxBasisRecalculation(ctx,selection());
  expect([preview.blockedCount,preview.eligibleCount]).toEqual([0,1]);
  const [who]=preview.employees;
  expect(who.status).toBe('ready');expect(who.reason).toBeNull();
  expect(who.months.map(month=>[month.period,month.provenance??'recalculated'])).toEqual([['2026-01','recalculated'],['2026-02','recalculated'],['2026-03','kept_as_processed']]);
  const [jan,feb,kept]=who.months;
  // Imported months: travel now counts, from the retained import source lines.
  expect([jan.taxable,feb.taxable]).toEqual([5500,5500]);
  expect(jan.items.find(item=>item.code==='TRV')).toMatchObject({amount:500,taxable:500});
  // The native month without lines keeps what payroll saved for it.
  expect(kept).toMatchObject({keptSource:'payslip',payrollInputsChanged:false,beforeTaxable:5000,taxable:5000,difference:0,items:[]});
  expect([jan.ytdTaxable,feb.ytdTaxable,kept.ytdTaxable]).toEqual([5500,11000,16000]);
  expect(taxBasisKeptMonths(who).map(month=>month.period)).toEqual(['2026-03']);

  const result=await confirmTaxBasisRecalculation(ctx,{previewId:preview.previewId,previewHash:preview.previewHash});
  const batch=await getTaxBasisBatch(ctx,result.id);
  expect(batch?.employees.map(employee=>employee.status)).toEqual(['completed']);
  // Corrections for the two imported months only; none for the kept month.
  const saved=await revisions();
  expect(saved.map(row=>row.period).sort()).toEqual(['2026-01','2026-02']);
  expect(saved.some(row=>row.payslipId===march.id)).toBe(false);
  // Payslips and PCB paid are unchanged.
  const after=await slips();
  expect(after).toEqual(before);
  expect(after.map(slip=>statutoryOf(slip).pcb)).toEqual(before.map(slip=>statutoryOf(slip).pcb));
 });
});
