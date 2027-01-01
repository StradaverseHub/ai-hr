/** The income-tax recalculation preview stays fast while autovacuum has analyzed only the payroll runs.
 * Just after an import the payslips and history records have no statistics yet. Before migration 11190 the payslip row
 * rule (app.payroll_history_effective, through app.payroll_history_effective_ids) then read every imported payslip again
 * for every payslip it was asked about, in each payslip statement and in the employee list, and a preview of 60
 * employees took 16 s (release check of 1 January 2027).
 * Counted in payslip rows read, so a slow runner cannot change the answer. */
import {afterAll,beforeAll,expect,it,vi} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {previewPayrollHistoryUpload,confirmPayrollHistoryUpload} from '../core/payroll-history-revisions';
import {calculateTaxBasisPreview,planTaxBasisPreviewTx} from '../core/payroll-tax-basis';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {closeAll,entitledCtx,owner,resetDb,seedBase,setModule} from './harness';

vi.hoisted(()=>{vi.stubEnv('AIHR_DB_PROCESS_ROLE','worker');vi.stubEnv('AIHR_DB_POOL_MAX','2');});
const EMPLOYEES=60,MONTHS=9,POOL=2;
const TABLES=['payslip','payroll_batch','payroll_history_import_record','payroll_history_import_snapshot','payroll_history_import_revision'];
beforeAll(async()=>{
 vi.unstubAllEnvs();
 // Autovacuum must not replace the statistics a case has just set.
 for(const table of TABLES)await owner.client.unsafe(`alter table public.${table} set (autovacuum_enabled=false)`);
});
afterAll(async()=>{
 for(const table of TABLES){await owner.client.unsafe(`alter table public.${table} reset (autovacuum_enabled)`);await owner.client.unsafe(`analyze public.${table}`);}
 await closeAll();
});

/** Every table as a fresh import leaves it (never analyzed), then only the named ones analyzed. */
async function analyzeOnly(tables:readonly string[]){
 for(const table of TABLES){
  await owner.client`delete from pg_statistic where starelid=('public.'||${table})::regclass`;
  await owner.client`update pg_class set reltuples=-1,relpages=0 where oid=('public.'||${table})::regclass`;
 }
 for(const table of tables)await owner.client.unsafe(`analyze public.${table}`);
}

it('reads each payslip a few times, not once per other payslip, whichever payroll tables have been analyzed',async()=>{
 await resetDb();const b=await seedBase();await setModule(b.tenantId,'payroll','active');const ctx:SessionContext=await entitledCtx(b);
 await owner.db.update(schema.company).set({companyLabel:'TAXCO'}).where(eq(schema.company.id,b.companyId));await seedPayrollCycleCatalog(ctx,b.companyId);
 const [travel]=await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'TRV',name:'Travel allowance',kind:'allowance',displayCategory:'allowance',includedInPcb:false,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'}).returning({id:schema.payComponent.id});
 const rows:string[][]=[];
 for(let i=0;i<EMPLOYEES;i++){
  const code=String(1000+i);
  await hireEmployee(ctx,{person:{fullName:`Fictional Steady ${i}`,primaryEmail:`steady${i}@example.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:code,hiredOn:'2025-01-01'});
  for(let m=1;m<=MONTHS;m++)for(const [item,amount] of [['BASIC','5000'],['TRV','500'],['EEEPF','0'],['EESOCSO','0'],['EEEIS','0'],['PCB','0']])rows.push([code,`2026-0${m}`,'ME',item,'TAXCO',amount]);
 }
 const draft=await previewPayrollHistoryUpload(ctx,{name:'steady.csv',operationKey:randomUUID(),content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...rows]))});
 expect(draft.plan.counts.invalid).toBe(0);
 await confirmPayrollHistoryUpload(ctx,{attemptId:draft.attemptId,previewHash:draft.plan.previewHash,confirmReplacement:true});
 await owner.db.update(schema.payComponent).set({includedInPcb:true}).where(eq(schema.payComponent.id,travel.id));
 const selection={companyId:b.companyId,year:2026,upToMonth:MONTHS,employmentIds:null};

 /** Payslip rows the database fetched for `work`, from the server's own table counters. */
 const fetched=async()=>{
  // Each pooled connection publishes its counters at the end of its transaction; the sleep holds all of them at once.
  await Promise.all(Array.from({length:POOL},()=>withTenant(ctx,tx=>tx.execute(sql`select pg_stat_force_next_flush(),pg_sleep(0.3)`))));
  const [row]=await owner.client<{n:string}[]>`select (coalesce(idx_tup_fetch,0)+seq_tup_read)::text as n from pg_stat_user_tables where relid='public.payslip'::regclass`;
  return Number(row.n);
 };
 const measure=async<T>(work:()=>Promise<T>)=>{const before=await fetched(),value=await work();return {value,rows:await fetched()-before};};
 const state=async(tables:readonly string[])=>{
  await analyzeOnly(tables);
  // The employee list is a database function of its own (app.payroll_tax_basis_subjects), counted apart from the
  // preview's payslip statements.
  const list=await measure(()=>withTenant(ctx,tx=>planTaxBasisPreviewTx(tx,selection,1000),{readOnlySnapshot:true}));
  const preview=await measure(()=>calculateTaxBasisPreview(ctx,selection));
  expect(preview.value.eligibleCount).toBe(EMPLOYEES);
  return {list:list.rows,reads:preview.rows-list.rows,hash:preview.value.previewHash};
 };
 const analyzed=await state(TABLES),runsOnly=await state(['payroll_batch']),none=await state([]);
 console.error(`tax preview payslip rows ${JSON.stringify({analyzed,runsOnly,none})}`);
 // The counters moved, so a zero cannot pass as steady.
 expect(analyzed.reads).toBeGreaterThanOrEqual(EMPLOYEES*MONTHS);expect(analyzed.list).toBeGreaterThanOrEqual(EMPLOYEES*MONTHS);
 // One statement in the slow plan alone reads (EMPLOYEES*MONTHS)^2 = 291,600 rows.
 for(const state of [runsOnly,none]){expect(state.reads).toBeLessThan(2*analyzed.reads);expect(state.list).toBeLessThan(2*analyzed.list);}
 // The same figures, in the same order, in every state.
 expect(runsOnly.hash).toBe(analyzed.hash);expect(none.hash).toBe(analyzed.hash);
},300_000);
