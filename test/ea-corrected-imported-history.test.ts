import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {eq} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {recordReport,reportPreview} from '../core/reporting';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {previewPayrollHistoryUpload,confirmPayrollHistoryUpload} from '../core/payroll-history-revisions';
import {previewTaxBasisRecalculation,confirmTaxBasisRecalculation} from '../core/payroll-tax-basis';
import {readEffectiveTaxBasesTx} from '../core/payroll-tax-basis-read';
import {eaStatement,eaIncomeForEmployments} from '../localization/my/reports';
import {PayrollTaxBasisError} from '../lib/payroll-tax-basis';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {closeAll,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';

/**
 * 2026-12-01 ADR (EA corrected income, totals-only originals; amends ADR-0167) — the production incident,
 * reproduced: payroll history IMPORTED (so its payslips carry totals and no Pay Item lines), then an Income
 * Tax Recalculation confirmed for one employee. Before the fix every EA, CP8D, Borang E and PCB 2(II) read for
 * the company threw "incomplete original EA routing evidence".
 */
vi.hoisted(()=>{
 vi.stubEnv('AIHR_DB_PROCESS_ROLE','worker');
 vi.stubEnv('AIHR_DB_POOL_MAX','2');
});
beforeAll(()=>vi.unstubAllEnvs());

let b:Base,ctx:SessionContext,corrected:string,untouched:string,noPayroll:string,travel:string;
const months=['01','02','03'];
const rows=(employeeNo:string)=>months.flatMap(month=>[
 [employeeNo,`2026-${month}`,'ME','BASIC','TAXCO','5000'],[employeeNo,`2026-${month}`,'ME','TRV','TAXCO','500'],
 [employeeNo,`2026-${month}`,'ME','EEEPF','TAXCO','0'],[employeeNo,`2026-${month}`,'ME','EESOCSO','TAXCO','0'],
 [employeeNo,`2026-${month}`,'ME','EEEIS','TAXCO','0'],[employeeNo,`2026-${month}`,'ME','PCB','TAXCO','0'],
]);
const hire=async(name:string,code:string)=>(await hireEmployee(ctx,{person:{fullName:name,primaryEmail:`ea-${code}@example.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:code,hiredOn:'2025-01-01'})).employmentId;
const cp8d=()=>reportPreview(ctx,{companyId:b.companyId,reportId:'my.cp8d',periodKey:'2026'});
/** Recalculate the CORRECTED employee only, and return the corrected taxable income the preview computed. */
async function recalculate(){
 const preview=await previewTaxBasisRecalculation(ctx,{companyId:b.companyId,year:2026,upToMonth:3,employmentIds:[corrected]});
 expect(preview.eligibleCount).toBe(1);
 await confirmTaxBasisRecalculation(ctx,{previewId:preview.previewId,previewHash:preview.previewHash});
 return preview.employees[0].months.reduce((sum,m)=>sum+m.taxable,0);
}

beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');ctx=await entitledCtx(b);
 await owner.db.update(schema.company).set({companyLabel:'TAXCO'}).where(eq(schema.company.id,b.companyId));await seedPayrollCycleCatalog(ctx,b.companyId);
 const [component]=await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'TRV',name:'Travel allowance',kind:'allowance',displayCategory:'allowance',includedInPcb:false,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'}).returning({id:schema.payComponent.id});travel=component.id;
 corrected=await hire('Fictional Aina','0007');
 untouched=await hire('Fictional Bala','0008');
 noPayroll=await hire('Fictional Chen','0009');
 const draft=await previewPayrollHistoryUpload(ctx,{name:'source.csv',operationKey:randomUUID(),content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...rows('0007'),...rows('0008')]))});
 expect(draft.plan.counts.invalid).toBe(0);
 await confirmPayrollHistoryUpload(ctx,{attemptId:draft.attemptId,previewHash:draft.plan.previewHash,confirmReplacement:true});
 // The imported payslips really are the production shape: totals only, no saved Pay Item lines.
 for(const slip of await owner.db.select({statutory:schema.payslip.statutory}).from(schema.payslip)){
  const lines=(slip.statutory as {componentLines?:unknown[]}|null)?.componentLines;
  expect(lines===undefined||lines.length===0).toBe(true);
 }
});
afterAll(closeAll);

describe('EA and CP8D read income-tax corrections over imported history',()=>{
 it('produces the corrected EA for an imported-history employee instead of refusing',async()=>{
  // A partly exempt allowance, so the corrected Part B total DIFFERS from the original one (non-vacuity).
  await owner.db.update(schema.payComponent).set({includedInPcb:true,pcbExemptionCode:'PCB_TRA_BUSINESS'}).where(eq(schema.payComponent.id,travel));
  const before=await eaStatement(ctx,{employmentId:corrected,year:'2026'});
  expect(before!.partB.gross).toBe(16500);
  const correctedTaxable=await recalculate();
  expect(correctedTaxable).toBeLessThan(16500);
  const after=await eaStatement(ctx,{employmentId:corrected,year:'2026'});
  expect(after).not.toBeNull();
  expect(after!.taxBasisCorrections).toHaveLength(3);
  // Original totals out, corrected items in: Part B is exactly the corrected taxable income — nothing counted twice.
  expect(after!.partB.gross).toBe(correctedTaxable);
  expect(round2(after!.partB.grossSalary+after!.partB.bonus+after!.partB.allowances)).toBe(correctedTaxable);
 });

 it('lists the whole company on CP8D with the corrected figure and nothing flagged',async()=>{
  await owner.db.update(schema.payComponent).set({includedInPcb:true,pcbExemptionCode:'PCB_TRA_BUSINESS'}).where(eq(schema.payComponent.id,travel));
  const correctedTaxable=await recalculate();
  const result=await cp8d();
  expect(result.meta.taxBasisUnavailable).toBeUndefined();
  expect(result.meta.taxBasisCorrections).toHaveLength(3);
  const byId=new Map(result.rows.map(r=>[r.employmentId,r]));
  expect(result.rows).toHaveLength(2);
  expect(byId.get(corrected)?.gross).toBe(correctedTaxable);
  expect(byId.get(untouched)?.gross).toBe(16500);
  expect(result.readiness.some(r=>r.missing.includes('Corrected income tax'))).toBe(false);
 });

 it('computes the same EA income in one set-based read as the single statement does',async()=>{
  await owner.db.update(schema.payComponent).set({includedInPcb:true,pcbExemptionCode:'PCB_TRA_BUSINESS'}).where(eq(schema.payComponent.id,travel));
  await recalculate();
  const ids=[corrected,untouched,noPayroll];
  const batch=await eaIncomeForEmployments(ctx,{companyId:b.companyId,year:'2026',employmentIds:ids});
  expect([...batch.keys()].sort()).toEqual([...ids].sort());
  for(const id of ids){
   const single=await eaStatement(ctx,{employmentId:id,year:'2026',companyId:b.companyId});
   const outcome=batch.get(id)!;
   expect(outcome.ok,id).toBe(true);
   if(!outcome.ok||!single)throw new Error('unreachable');
   const m=outcome.income.merged;
   expect({gross:m.gross,grossSalary:m.grossSalary,bonus:m.bonus,allowances:m.allowances,mtd:m.mtd,epf:m.epf,tp1Relief:m.tp1Relief,childRelief:m.childRelief})
    .toEqual({gross:single.partB.gross,grossSalary:single.partB.grossSalary,bonus:single.partB.bonus,allowances:single.partB.allowances,mtd:single.partD.mtd,epf:single.partE.epf,tp1Relief:single.partD.tp1Relief,childRelief:single.partD.childRelief});
   expect(outcome.income.taxBasisCorrections).toEqual(single.taxBasisCorrections??[]);
   expect(round2(outcome.income.exemptAllowances)).toBe(single.partB.exemptAllowances);
  }
  // Only the recalculated employee carries corrections; another person's are never reported as theirs.
  expect((batch.get(corrected) as {ok:true;income:{taxBasisCorrections:unknown[]}}).income.taxBasisCorrections).toHaveLength(3);
  expect((batch.get(untouched) as {ok:true;income:{taxBasisCorrections:unknown[]}}).income.taxBasisCorrections).toHaveLength(0);
 });

 it('flags the one employee whose correction cannot be applied and still lists everyone else',async()=>{
  await owner.db.update(schema.payComponent).set({includedInPcb:true}).where(eq(schema.payComponent.id,travel));
  await recalculate();
  // A taxable corrected item mapped to the exempt-allowance memo box has no Part B home: refused by design.
  await owner.db.update(schema.payComponent).set({eaFormLine:'allowance_exempt'}).where(eq(schema.payComponent.id,travel));
  const slips=await owner.db.select({id:schema.payslip.id}).from(schema.payslip).where(eq(schema.payslip.employmentId,corrected));
  expect((await withTenant(ctx,tx=>readEffectiveTaxBasesTx(tx,ctx,slips.map(s=>s.id)))).size).toBe(3);
  await expect(eaStatement(ctx,{employmentId:corrected,year:'2026'})).rejects.toBeInstanceOf(PayrollTaxBasisError);

  const result=await cp8d();
  const byId=new Map(result.rows.map(r=>[r.employmentId,r]));
  expect(result.rows).toHaveLength(2);
  expect(byId.get(corrected)?.gross).toBeNull();
  expect(byId.get(untouched)?.gross).toBe(16500);
  expect(result.meta.taxBasisUnavailable).toEqual([
   {employmentId:corrected,name:'Fictional Aina',reason:'A corrected taxable Pay Item needs a supported EA income mapping.'},
  ]);
  const flagged=result.readiness.find(r=>r.employmentId===corrected);
  expect(flagged?.missing).toContain('Corrected income tax');
  expect(result.readiness.find(r=>r.employmentId===untouched)?.missing??[]).not.toContain('Corrected income tax');
  // Recording the return would save totals that leave their income out: refused, naming them.
  const recordedBefore=await owner.db.select().from(schema.statutoryReport);
  await expect(recordReport(ctx,{companyId:b.companyId,reportId:'my.cp8d',periodKey:'2026'})).rejects.toThrow(/cannot be recorded yet.*Fictional Aina/);
  expect(await owner.db.select().from(schema.statutoryReport)).toEqual(recordedBefore);
 });
});

function round2(n:number){return Math.round(n*100)/100;}
