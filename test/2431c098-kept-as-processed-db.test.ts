/**
 * Board 2431c098 — Recalculate Income Tax with a month that has no Pay Item lines. Real processed native payroll for a
 * fictional employee (January–March 2026: basic RM5,000.00 and a travel item RM500.00 that was non-taxable when processed
 * and is taxable now). The reported shape, a month that paid money but kept no Pay Item lines, is made by removing
 * February's saved line detail; its processing stamps (bases.pcb, exemptionUsed, PCB paid) stay as processed.
 * A paid month keeps those saved figures unchanged and writes no correction; a zero-pay month is a verified zero; a month
 * without a usable saved basis stays on hold exactly as before. PCB paid and the payslips never change.
 */
import {setPayrollBatchComponent} from '../core/pay-components';
import {afterAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import * as S from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {createBatch,generatePayslips} from '../core/payroll';
import {previewTaxBasisRecalculation,confirmTaxBasisRecalculation,getTaxBasisBatch,listTaxBasisHistory} from '../core/payroll-tax-basis';
import {taxBasisKeptMonths} from '../lib/payroll-tax-basis';
import {closeAll,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';

const PERIODS=['2026-01','2026-02','2026-03'] as const;
type Period=typeof PERIODS[number];
let b:Base,ctx:SessionContext,employmentId:string,travelId:string;
let batches:Record<Period,string>;
const selection=()=>({companyId:b.companyId,year:2026,upToMonth:3,employmentIds:[employmentId]});
const slipOf=async(period:Period)=>(await owner.db.select().from(S.payslip).where(and(eq(S.payslip.batchId,batches[period]),eq(S.payslip.employmentId,employmentId))))[0];
const allSlips=async()=>Promise.all(PERIODS.map(slipOf));
type Statutory=Record<string,unknown>&{pcb?:number;bases?:{pcb?:number};exemptionUsed?:Record<string,number>};
const statutoryOf=(slip:{statutory:unknown})=>slip.statutory as Statutory;
/** The reported shape: money paid, but the month's Pay Item line detail was not kept. */
async function withoutLines(period:Period,change:(st:Statutory)=>Statutory=st=>st,columns:Partial<{grossPay:string;otherDeductions:string}>={}){
 const slip=await slipOf(period);
 await owner.db.update(S.payslip).set({basicSalary:'0.00',statutory:change({...statutoryOf(slip),componentLines:[]}),...columns}).where(eq(S.payslip.id,slip.id));
 return slipOf(period);
}
const savedExempt=(st:Statutory)=>Math.round(Object.entries(st.exemptionUsed??{}).filter(([code])=>code.startsWith('PCB_')).reduce((n,[,v])=>n+Number(v),0)*100)/100;
const revisions=async()=>owner.db.select().from(S.payrollTaxBasisRevision).where(eq(S.payrollTaxBasisRevision.employmentId,employmentId));

beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components','active');ctx=await entitledCtx(b);
 const subject=await hireEmployee(ctx,{person:{fullName:'Fictional kept-month employee',primaryEmail:'kept-month@example.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2025-01-01'});employmentId=subject.employmentId;
 await setCompensation(ctx,{employmentId,basicSalary:5000,effectiveFrom:'2025-01-01'});await setStatutoryProfileMY(ctx,{personId:subject.personId,icNumber:'850404045555',taxCategory:1,numChildren:0});
 const [item]=await owner.db.insert(S.payComponent).values({tenantId:b.tenantId,code:'TRV',name:'Fictional travel',kind:'allowance',displayCategory:'allowance',includedInPcb:true,includedInEpf:false,includedInSocsoEis:false,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_NON-TAXABLE'}).returning();travelId=item.id;
 batches={} as Record<Period,string>;
 for(const period of PERIODS){
  batches[period]=(await createBatch(ctx,{companyId:b.companyId,payPeriod:period})).batchId;
  await setPayrollBatchComponent(ctx,{batchId:batches[period],employmentId,componentId:travelId,amount:500});await generatePayslips(ctx,{batchId:batches[period]});
 }
 // The later classification change the recalculation exists for: travel becomes taxable.
 await owner.db.update(S.payComponent).set({pcbExemptionCode:'PCB_TAXABLE'}).where(eq(S.payComponent.id,travelId));
});
afterAll(closeAll);

describe('2431c098 Recalculate Income Tax with a month that has no Pay Item lines',()=>{
 it('keeps a paid month as processed, recalculates the others, and confirms without touching payslips or PCB paid',async()=>{
  const feb=await withoutLines('2026-02');
  expect(Number(feb.grossPay)).toBe(5500);
  const st=statutoryOf(feb);
  expect(st.bases?.pcb).toBe(5000);
  const before=await allSlips();

  const preview=await previewTaxBasisRecalculation(ctx,selection());
  expect([preview.blockedCount,preview.eligibleCount]).toEqual([0,1]);
  const [who]=preview.employees;
  expect(who.status).toBe('ready');expect(who.reason).toBeNull();expect(who.missingEvidence).toBeUndefined();
  expect(who.months.map(month=>[month.period,month.provenance??'recalculated'])).toEqual([['2026-01','recalculated'],['2026-02','kept_as_processed'],['2026-03','recalculated']]);
  const [jan,kept,mar]=who.months;
  // The kept month carries exactly what payroll saved for it: taxable 5,000.00 (basic; travel was non-taxable then).
  expect(kept).toMatchObject({keptSource:'payslip',payrollInputsChanged:false,beforeTaxable:5000,taxable:5000,difference:0,exempt:savedExempt(st),items:[]});
  // Processing stamps exemptionUsed only when a code was used; the earlier figure reads an absent stamp as unavailable.
  expect(kept.beforeExempt).toBe(st.exemptionUsed===undefined?null:savedExempt(st));
  expect(kept.basis).toMatchObject({version:1,period:'2026-02',pcb:5000,exemptionUsed:st.exemptionUsed??{},items:[]});
  // The other months are recalculated under today's settings: travel is now taxable.
  expect([jan.taxable,mar.taxable]).toEqual([5500,5500]);
  expect([jan.ytdTaxable,kept.ytdTaxable,mar.ytdTaxable]).toEqual([5500,10500,16000]);
  // Totals count the employee, kept month included: 5,500 + 5,000 + 5,500.
  expect(preview.totals.taxable).toBe(16000);expect(who.taxable).toBe(16000);
  expect(taxBasisKeptMonths(who).map(month=>month.period)).toEqual(['2026-02']);

  const result=await confirmTaxBasisRecalculation(ctx,{previewId:preview.previewId,previewHash:preview.previewHash});
  const batch=await getTaxBasisBatch(ctx,result.id);
  expect(batch?.employees.map(e=>e.status)).toEqual(['completed']);
  expect(batch?.employees[0].months.map(month=>month.provenance??'recalculated')).toEqual(['recalculated','kept_as_processed','recalculated']);
  // Recalculation history shows the kept month: employee, month, figures used and where they came from, and when the
  // confirmation recorded it (who confirmed is the batch's actor); the run's row counts it.
  expect(batch?.keptMonths).toEqual([{employmentId,employeeNo:batch?.employees[0].employeeNo,name:'Fictional kept-month employee',period:'2026-02',
   taxable:5000,exempt:savedExempt(st),source:'payslip',confirmedAt:expect.any(String)}]);
  expect(batch?.actorName).toBeTruthy();
  const history=await listTaxBasisHistory(ctx);
  expect(history.rows.map(row=>[row.batches.map(b=>b.id),row.status,row.keptMonthCount])).toEqual([[[result.id],'completed',1]]);
  // No correction is written for the kept month; the recalculated months get theirs.
  const saved=await revisions();
  expect(saved.map(row=>row.period).sort()).toEqual(['2026-01','2026-03']);
  expect(saved.some(row=>row.payslipId===feb.id)).toBe(false);
  // The confirmation records the kept month, its figures and source, with who confirmed it.
  const [event]=await owner.db.select().from(S.domainEvent).where(and(eq(S.domainEvent.aggregateId,result.id),eq(S.domainEvent.eventType,'payroll.tax-basis.corrected')));
  expect(event.actorId).toBe(ctx.userId);
  expect((event.payload as {keptAsProcessed?:unknown}).keptAsProcessed).toEqual([{payslipId:feb.id,period:'2026-02',taxable:5000,exempt:savedExempt(st),source:'payslip'}]);
  // Payslips, PCB paid and saved processing stamps are unchanged.
  const after=await allSlips();
  expect(after).toEqual(before);
  expect(after.map(slip=>statutoryOf(slip).pcb)).toEqual(before.map(slip=>statutoryOf(slip).pcb));

  // Previewing again finds nothing more to change.
  const again=await previewTaxBasisRecalculation(ctx,selection());
  expect([again.blockedCount,again.eligibleCount,again.unchangedCount]).toEqual([0,0,1]);
  expect(taxBasisKeptMonths(again.employees[0]).map(month=>month.period)).toEqual(['2026-02']);
 });

 it('keeps two months as processed independently',async()=>{
  await withoutLines('2026-02');await withoutLines('2026-03');
  const preview=await previewTaxBasisRecalculation(ctx,selection());
  const [who]=preview.employees;
  expect(who.status).toBe('ready');
  expect(who.months.map(month=>[month.provenance??'recalculated',month.taxable])).toEqual([['recalculated',5500],['kept_as_processed',5000],['kept_as_processed',5000]]);
  await confirmTaxBasisRecalculation(ctx,{previewId:preview.previewId,previewHash:preview.previewHash});
  expect((await revisions()).map(row=>row.period)).toEqual(['2026-01']);
 });

 it('treats a month with nothing paid as a verified zero month, with no warning',async()=>{
  await withoutLines('2026-02',st=>{const {exemptionUsed:_unused,...rest}=st;return {...rest,bases:{...(rest.bases??{}),pcb:0}};},{grossPay:'0.00',otherDeductions:'0.00'});
  const preview=await previewTaxBasisRecalculation(ctx,selection());
  const [who]=preview.employees;
  expect(who.status).toBe('ready');
  expect(who.months.map(month=>[month.provenance??'recalculated',month.taxable,month.exempt])).toEqual([['recalculated',5500,0],['zero_month',0,0],['recalculated',5500,0]]);
  expect(taxBasisKeptMonths(who)).toEqual([]);
  const before=await allSlips();
  await confirmTaxBasisRecalculation(ctx,{previewId:preview.previewId,previewHash:preview.previewHash});
  const saved=await revisions();
  expect(saved.map(row=>row.period).sort()).toEqual(['2026-01','2026-02','2026-03']);
  expect(saved.find(row=>row.period==='2026-02')?.basis).toMatchObject({pcb:0,exempt:0,provenance:'zero_month'});
  expect(await allSlips()).toEqual(before);
 });

 it('holds the employee as before when the paid month has no saved basis, and never reads it as zero',async()=>{
  await withoutLines('2026-02',st=>{const {bases:_unused,...rest}=st;return rest;});
  const preview=await previewTaxBasisRecalculation(ctx,selection());
  expect([preview.blockedCount,preview.eligibleCount]).toEqual([1,0]);
  const [who]=preview.employees;
  expect(who.status).toBe('blocked');
  expect(who.reason).toBe('2026-02: original Pay Item lines are unavailable.');
  expect(who.missingEvidence).toEqual([{field:'historicalTaxInputs',affects:['taxableWages','exemptWages','pcbComparison'],reason:'2026-02: original Pay Item lines are unavailable.'}]);
  // A held employee adds nothing to the totals.
  expect(preview.totals.taxable).toBe(0);
 });

 it('never bypasses an earlier correction that no longer applies: the month stays on hold',async()=>{
  const first=await previewTaxBasisRecalculation(ctx,selection());
  await confirmTaxBasisRecalculation(ctx,{previewId:first.previewId,previewHash:first.previewHash});
  expect(await revisions()).toHaveLength(3);
  await withoutLines('2026-02');
  const preview=await previewTaxBasisRecalculation(ctx,selection());
  expect(preview.employees[0]).toMatchObject({status:'blocked',reason:'2026-02: original Pay Item lines are unavailable.'});
 });

 it('recalculates the month fully once its Pay Item lines are restored',async()=>{
  const original=await slipOf('2026-02');
  await withoutLines('2026-02');
  const kept=await previewTaxBasisRecalculation(ctx,selection());
  await confirmTaxBasisRecalculation(ctx,{previewId:kept.previewId,previewHash:kept.previewHash});
  await owner.db.update(S.payslip).set({basicSalary:original.basicSalary,statutory:original.statutory}).where(eq(S.payslip.id,original.id));
  const restored=await previewTaxBasisRecalculation(ctx,selection());
  const [who]=restored.employees;
  expect(who.status).toBe('ready');
  expect(who.months.map(month=>[month.period,month.provenance??'recalculated',month.taxable])).toEqual([['2026-01','recalculated',5500],['2026-02','recalculated',5500],['2026-03','recalculated',5500]]);
  expect(taxBasisKeptMonths(who)).toEqual([]);
 });

 it('leaves a month whose lines do not reconcile failing with its own message',async()=>{
  const mar=await slipOf('2026-03');
  await withoutLines('2026-02');
  await owner.db.update(S.payslip).set({grossPay:'5600.00'}).where(eq(S.payslip.id,mar.id));
  const preview=await previewTaxBasisRecalculation(ctx,selection());
  expect(preview.employees[0]).toMatchObject({status:'blocked',reason:'2026-03: source Pay Item amounts do not reconcile to original payroll totals.'});
 });
});
