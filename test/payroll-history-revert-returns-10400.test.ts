/**
 * Reverting an import returns the employee to the AIHR payroll run (owner "Build the fix", 22 December 2026; migration
 * 10400; ADR-0167 and ADR-0186 amendments of that date). Against the migrated test database, through the real services:
 *
 *   1. The reported case, with the tax correction the reported employee has: an import over an open run, then its full
 *      revert. The run's own payslip counts again, the kept copy does not, "By Import" returns to 0, the Reprocess page
 *      lists the employee, reprocessing clears the mark, the new figures count, and the run closes.
 *   2. While an import is active nobody on it is left marked for reprocessing; a mark set by something else is taken off
 *      when the list refreshes and when the run closes, only for the employees the import holds, with an audit event.
 *   3. After the revert the month follows the run: resetting or deleting the draft never brings the copy back.
 *   4. A closed run: with a payslip for the employee that payslip counts again; without one the kept copy counts.
 *   5. Importing again after the revert compares with the run's current figures, refuses "Update listed totals" when they
 *      changed, asks for the closed-month confirmation when the run closed, refuses a stale review, and refuses the same
 *      month under another Pay Cycle in words.
 *   6. The background job gives the same answers.
 *   7. Reverts made before 10400 are recorded by the migration.
 * After every step the stored history filter (7490) equals the live rule. All names, codes and figures are invented.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {previewPayrollHistoryUpload,confirmPayrollHistoryUpload,previewPayrollHistoryRevert,revertPayrollHistoryUpload,createBatch,generatePayslips,closeBatch,
 deleteDraftBatch,resetProcessedBatch,removeEmployeePayroll,reprocessSelectedEmployees,reprocessRequiredPage,listBatches,payrollMonthView,markBatchNeedsRecalc,
 listRecalcChangeCategories,refreshRunOutstandingTx,BatchNeedsRecalculationError} from '../packs/payroll/service';
import {previewTaxBasisRecalculation,confirmTaxBasisRecalculation} from '../core/payroll-tax-basis';
import {requestPayrollHistoryConfirm,requestPayrollHistoryRevert,payrollHistoryJobHandler} from '../core/payroll-history-job';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {payrollChangedCompanies} from '../core/loops/payroll-freshness';
import {groupPayrollMonthRows} from '../app/payroll/dashboard-logic';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {parseKeysetPageQuery,parsePageQuery} from '../lib/pagination';
import {MY_STATUTORY_VERSION} from '../localization/my/statutory-tables';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';

// The bundled income tax assessment year, so a run may be calculated next to imported history.
const year=Number(MY_STATUTORY_VERSION.slice(0,4)),january=`${year}-01`;
const PEOPLE=[['0101','Fictional Aina Return',4000],['0102','Fictional Ben Return',4100],['0103','Fictional Chen Return',4200]] as const;
let b:Base,ctx:SessionContext,ids:Record<string,string>,batchId:string;

const rows=(code:string,amount:string,cycle='ME',month=january)=>[
 [code,month,cycle,'BASIC','000AC',amount],[code,month,cycle,'EEEPF','000AC','0.00'],[code,month,cycle,'EESOCSO','000AC','0.00'],
 [code,month,cycle,'EEEIS','000AC','0.00'],[code,month,cycle,'PCB','000AC','0.00']];
const preview=(lines:string[][],mode:'replace'|'update_listed'='replace')=>previewPayrollHistoryUpload(ctx,{name:'fictional-return.csv',operationKey:randomUUID(),
 content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...lines])),maintenance:{version:1,mode,reason:'Fictional correction of an open month'}});
async function importOver(...lines:string[][][]){
 const reviewed=await preview(lines.flat());
 expect(reviewed.plan.counts.invalid,JSON.stringify(reviewed.plan.rows.map(row=>row.reasons))).toBe(0);
 await confirmPayrollHistoryUpload(ctx,{attemptId:reviewed.attemptId,previewHash:reviewed.plan.previewHash,confirmReplacement:true,acknowledgeWarnings:true});
 return reviewed.attemptId;
}
async function revertAll(attemptId:string){
 const review=await previewPayrollHistoryRevert(ctx,attemptId);
 await revertPayrollHistoryUpload(ctx,attemptId,review.previewHash,{acknowledgeWarnings:true});
 return review;
}
/** The payslips that count for the month, as the application reads them. */
const counting=async(code:string)=>(await withTenant(ctx,tx=>tx.select({id:schema.payslip.id,batchId:schema.payslip.batchId,gross:schema.payslip.grossPay})
 .from(schema.payslip).innerJoin(schema.payrollBatch,eq(schema.payrollBatch.id,schema.payslip.batchId))
 .where(and(eq(schema.payrollBatch.payPeriod,january),eq(schema.payslip.employmentId,ids[code])))));
const onRun=async(code:string)=>(await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId,batchId),eq(schema.payslip.employmentId,ids[code]))))[0];
const run=async()=>(await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id,batchId)))[0];
const marked=async()=>{const row=await run();return{at:row.needsRecalcAt!==null,ids:((row.recalcEmploymentIds??[]) as string[]).slice().sort()};};
const runEvents=async(type:string)=>(await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,batchId),eq(schema.domainEvent.eventType,type)))).map(row=>row.payload as Record<string,unknown>);
/** The month's one row on the Payroll Process list. */
async function listRow(){const grouped=groupPayrollMonthRows(await listBatches(ctx,[b.companyId],[january],undefined,'company'));expect(grouped).toHaveLength(1);return grouped[0];}
const month=async()=>(await payrollMonthView(ctx,[b.companyId],batchId,{page:parseKeysetPageQuery({})}))!;
const owed=async()=>{const page=await reprocessRequiredPage(ctx,{batchId,page:parsePageQuery()});return{total:page.owedRunTotal,ids:page.rows.filter(row=>row.owed).map(row=>row.employmentId)};};
const refresh=()=>withTenant(ctx,tx=>refreshRunOutstandingTx(tx,ctx,batchId));
const returned=()=>owner.client<{run_id:string}[]>`select run_id::text from app.payroll_history_native_return where tenant_id=${b.tenantId}::uuid`;
/** The stored filter is exactly what the live rule hides (with no job in flight). */
async function filterMatches(label:string){
 const stored=(await owner.client<{id:string}[]>`select payslip_id::text as id from payroll_history_ineffective_payslip where tenant_id=${b.tenantId}::uuid order by 1`).map(row=>row.id);
 const live=await owner.client.begin(async tx=>{
  await tx`select set_config('app.tenant_id',${b.tenantId},true)`;
  return(await tx<{id:string}[]>`select p.id::text as id from payslip p where p.tenant_id=${b.tenantId}::uuid and p.id not in(
   select x from app.payroll_history_effective_ids((select array_agg(id) from payslip where tenant_id=${b.tenantId}::uuid)) x where x is not null) order by 1`).map(row=>row.id);});
 expect(stored,`${label}: stored = live`).toEqual(live);
 const [check]=await owner.client<{r:{missing:number;extra:number}}[]>`select app.payroll_history_ineffective_verify(${b.tenantId}::uuid) as r`;
 expect(check.r,`${label}: verify`).toMatchObject({missing:0,extra:0});
}
/** Rolls the owner's connection forward to the end of a history job. */
async function drain(jobId:string){
 for(let i=0;i<5000;i++){
  const [row]=await owner.client<{state:string;error:string|null;notified:boolean}[]>`select state,error,notified_at is not null as notified from bulk_job where id=${jobId}::uuid`;
  if(['completed','failed','cancelled'].includes(row.state)&&row.notified){expect(row.state,row.error??'').toBe('completed');return;}
  if(!await runBulkJobTick(owner.client,{handlers:[payrollHistoryJobHandler]}))await new Promise(resolve=>setTimeout(resolve,25));
 }
 throw new Error('history job did not finish');
}

beforeAll(migrateTestDb);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 await setModule(b.tenantId,'payroll','active');await setModule(b.tenantId,'typed_pay_components','active');await setModule(b.tenantId,'multi_cycle_payroll','active');
 await setSetting(b.tenantId,'payroll.reset_enabled',true);ctx=await entitledCtx(b);
 await owner.db.update(schema.company).set({companyLabel:'000AC'}).where(eq(schema.company.id,b.companyId));
 await seedPayrollCycleCatalog(ctx,b.companyId);
 await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'BASIC',name:'Basic salary',kind:'allowance',displayCategory:'basic',includedInPcb:true,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'});
 ids={};
 for(const [i,[code,name,basic]] of PEOPLE.entries()){
  const hired=await hireEmployee(ctx,{person:{fullName:name,primaryEmail:`return-${code}@fixture.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:code,hiredOn:`${year-1}-01-01`});
  await setCompensation(ctx,{employmentId:hired.employmentId,basicSalary:basic,effectiveFrom:`${year-1}-01-01`});
  await setStatutoryProfileMY(ctx,{personId:hired.personId,icNumber:`8504040${String(20000+i).slice(-5)}`,taxCategory:1,numChildren:0});
  ids[code]=hired.employmentId;
 }
 batchId=(await createBatch(ctx,{companyId:b.companyId,payPeriod:january})).batchId;await generatePayslips(ctx,{batchId});
 expect(await listRow(),'fixture').toMatchObject({nativeEmployeeCount:3,importEmployeeCount:0});
});
afterAll(closeAll);

describe('10400 — a reverted import returns the employee to the AIHR payroll run',()=>{
 it('the reported case: By Import returns to 0, Reprocess lists the employee, reprocessing clears the mark and the run closes',async()=>{
  // The reported employee's own payslip carries an income tax correction, which a delete of it would refuse.
  const tax=await previewTaxBasisRecalculation(ctx,{companyId:b.companyId,year,upToMonth:1,employmentIds:[ids['0101']]});
  expect(tax.employees[0].reason).toBeNull();await confirmTaxBasisRecalculation(ctx,{previewId:tax.previewId,previewHash:tax.previewHash});
  await reprocessSelectedEmployees(ctx,{batchId,employmentIds:[ids['0101']],reason:'Settle the fictional tax correction',idempotencyKey:randomUUID()});
  const original=await onRun('0101');
  const attempt=await importOver(rows('0101','5000.00'));
  expect(await counting('0101')).toMatchObject([{gross:'5000.00'}]);expect((await counting('0101'))[0].batchId).not.toBe(batchId);
  expect(await listRow()).toMatchObject({nativeEmployeeCount:2,importEmployeeCount:1,employeeCount:3});
  await filterMatches('imported');

  const review=await revertAll(attempt);
  expect(review.plan.rows).toHaveLength(1);
  expect(review.plan.rows[0]).toMatchObject({withdrawal:true,returnsToRun:{batchId},values:{grossPay:original.grossPay}});
  expect(await returned()).toEqual([{run_id:batchId}]);
  // Issue 2: the run's own payslip is the month's figure again, and nothing is "By Import".
  expect(await counting('0101')).toEqual([{id:original.id,batchId,gross:original.grossPay}]);
  expect(await listRow()).toMatchObject({nativeEmployeeCount:3,importEmployeeCount:0,employeeCount:3});
  expect((await month()).counts).toEqual({system:3,imported:0,pending:0});
  await filterMatches('reverted');
  // Issue 1: the mark names someone the Reprocess page lists.
  expect(await marked()).toEqual({at:true,ids:[ids['0101']]});
  expect(await owed()).toEqual({total:1,ids:[ids['0101']]});
  await expect(closeBatch(ctx,{batchId})).rejects.toBeInstanceOf(BatchNeedsRecalculationError);

  await setCompensation(ctx,{employmentId:ids['0101'],basicSalary:4500,effectiveFrom:`${year}-01-01`});
  expect((await reprocessSelectedEmployees(ctx,{batchId,employmentIds:[ids['0101']],reason:'Fictional raise',idempotencyKey:randomUUID()})).status).toBe('completed');
  expect(await counting('0101')).toEqual([{id:original.id,batchId,gross:'4500.00'}]);
  expect(await marked()).toEqual({at:false,ids:[]});expect(await owed()).toEqual({total:0,ids:[]});
  await filterMatches('reprocessed');
  await closeBatch(ctx,{batchId});expect((await run()).status).toBe('closed');
  expect(await counting('0101')).toMatchObject([{batchId,gross:'4500.00'}]);
 },300_000);

 it('while an import is active its employees owe the run nothing: no mark, a later one is taken off, and Close is not held',async()=>{
  await importOver(rows('0101','5000.00'));
  expect(await marked()).toEqual({at:false,ids:[]});expect(await owed()).toEqual({total:0,ids:[]});
  expect(await runEvents('payroll-batch.recalc-cleared')).toEqual([{reason:'held_by_history_import',releasedEmploymentIds:[ids['0101']]}]);

  // Something else marks the held employee and one the import does not hold (the two October runs, and an ordinary change).
  await withTenant(ctx,tx=>markBatchNeedsRecalc(tx,ctx,{batchId,employmentIds:[ids['0101'],ids['0102']],category:'compensation'}));
  expect(await marked()).toEqual({at:true,ids:[ids['0101'],ids['0102']].sort()});
  // The payroll loop last ran right after that mark, so only what happens from here on is news to it.
  const [{at:since}]=await owner.client<{at:Date}[]>`select max(occurred_at) as at from domain_event where aggregate_id=${batchId}::uuid`;
  const changed=()=>payrollChangedCompanies(ctx,{companies:[b.companyId],since:new Map([[b.companyId,new Date(since)]])});
  expect(await changed()).toEqual([]);await owner.client`select pg_sleep(0.01)`;
  await refresh();
  expect(await changed(),'a partly released mark is a change the 15-minute payroll checks pick up').toEqual([b.companyId]);
  expect(await marked()).toEqual({at:true,ids:[ids['0102']]});expect(await owed()).toEqual({total:1,ids:[ids['0102']]});
  // Not "cleared": that event would forget why the remaining employee is marked.
  expect(await runEvents('payroll-batch.recalc-released')).toEqual([{reason:'held_by_history_import',releasedEmploymentIds:[ids['0101']],employmentIds:[ids['0102']]}]);
  expect(await runEvents('payroll-batch.recalc-cleared')).toHaveLength(1);
  expect(await listRecalcChangeCategories(ctx,{batchId})).toEqual({[ids['0102']]:['compensation']});
  // Close still refuses for the employee who does owe a recalculation, and names only them.
  await withTenant(ctx,tx=>markBatchNeedsRecalc(tx,ctx,{batchId,employmentIds:[ids['0101']]}));
  await expect(closeBatch(ctx,{batchId})).rejects.toMatchObject({employmentIds:[ids['0102']]});
  expect(await marked(),'a refused close changes nothing').toEqual({at:true,ids:[ids['0101'],ids['0102']].sort()});
  await reprocessSelectedEmployees(ctx,{batchId,employmentIds:[ids['0102']],reason:'Fictional salary change',idempotencyKey:randomUUID()});
  await withTenant(ctx,tx=>markBatchNeedsRecalc(tx,ctx,{batchId,employmentIds:[ids['0101']]}));
  await closeBatch(ctx,{batchId});expect((await run()).status).toBe('closed');expect(await marked()).toEqual({at:false,ids:[]});
  expect(await counting('0101')).toMatchObject([{gross:'5000.00'}]);
 },300_000);

 it('after the revert the month follows the run: resetting it, processing it again and deleting it never bring the copy back',async()=>{
  await revertAll(await importOver(rows('0101','5000.00')));
  await resetProcessedBatch(ctx,{batchId,reason:'Fictional reset after the revert'});
  expect(await counting('0101')).toEqual([]);expect(await listRow()).toMatchObject({importEmployeeCount:0});await filterMatches('reset');
  await generatePayslips(ctx,{batchId});
  expect(await counting('0101')).toMatchObject([{batchId,gross:'4000.00'}]);expect(await listRow()).toMatchObject({nativeEmployeeCount:3,importEmployeeCount:0});await filterMatches('processed again');
  await resetProcessedBatch(ctx,{batchId,reason:'Fictional reset before deleting'});await deleteDraftBatch(ctx,{batchId});
  expect(await counting('0101')).toEqual([]);await filterMatches('deleted');
  // Importing the month again still works: there is nothing in AIHR for it now.
  const again=await preview(rows('0101','5100.00'));expect(again.plan.rows[0]).toMatchObject({operation:'replace',beforeValues:null});
  await confirmPayrollHistoryUpload(ctx,{attemptId:again.attemptId,previewHash:again.plan.previewHash,confirmReplacement:true,acknowledgeWarnings:true});
  expect(await counting('0101')).toMatchObject([{gross:'5100.00'}]);await filterMatches('imported again');
  // The run is gone at this revert, so the figures kept from it are what the month has.
  const review=await revertAll(again.attemptId);expect(review.plan.rows[0].returnsToRun).toBeUndefined();
  expect(await counting('0101')).toMatchObject([{gross:'4000.00'}]);expect((await counting('0101'))[0].batchId).not.toBe(batchId);await filterMatches('reverted without a run');
 },300_000);

 it('a closed run: its own payslip counts again when it has one, and the kept copy counts when it has none',async()=>{
  const held=await importOver(rows('0101','5000.00')),gone=await importOver(rows('0102','5200.00')),original=await onRun('0101');
  await removeEmployeePayroll(ctx,{batchId,employmentIds:[ids['0102']],reason:'Fictional removal from the run'});
  expect(await onRun('0102')).toBeUndefined();await closeBatch(ctx,{batchId});
  const back=await revertAll(held);expect(back.plan.rows[0].returnsToRun).toEqual({batchId});
  expect(await counting('0101')).toEqual([{id:original.id,batchId,gross:original.grossPay}]);
  const kept=await revertAll(gone);expect(kept.plan.rows[0].returnsToRun).toBeUndefined();
  expect(await counting('0102')).toMatchObject([{gross:'4100.00'}]);expect((await counting('0102'))[0].batchId).not.toBe(batchId);
  await filterMatches('closed run');
  // Importing over the returned month of a closed run is an import over a closed month: it asks for that confirmation.
  const again=await preview(rows('0101','5300.00'));expect(again.plan.rows[0]).toMatchObject({operation:'replace',closedTarget:{batchId},beforeValues:{grossPay:original.grossPay}});
  await expect(confirmPayrollHistoryUpload(ctx,{attemptId:again.attemptId,previewHash:again.plan.previewHash,confirmReplacement:true,acknowledgeWarnings:true})).rejects.toThrow(/closed/i);
  expect(await counting('0101')).toEqual([{id:original.id,batchId,gross:original.grossPay}]);
 },300_000);

 it('importing again compares with the run as it is now, and refuses what it cannot do safely in words',async()=>{
  await revertAll(await importOver(rows('0101','5000.00')));
  // Unchanged since the import: "Update listed totals" works, as before.
  const listed=await preview([['0101',january,'ME','BASIC','000AC','4050.00']],'update_listed');expect(listed.plan.counts.invalid).toBe(0);expect(listed.plan.rows[0].beforeValues).toMatchObject({grossPay:'4000.00'});
  await setCompensation(ctx,{employmentId:ids['0101'],basicSalary:4500,effectiveFrom:`${year}-01-01`});
  const stale=await preview(rows('0101','5200.00'));
  await reprocessSelectedEmployees(ctx,{batchId,employmentIds:[ids['0101']],reason:'Fictional raise',idempotencyKey:randomUUID()});
  await expect(confirmPayrollHistoryUpload(ctx,{attemptId:stale.attemptId,previewHash:stale.plan.previewHash,confirmReplacement:true,acknowledgeWarnings:true})).rejects.toThrow(/changed/i);
  await expect(preview([['0101',january,'ME','BASIC','000AC','4050.00']],'update_listed')).rejects.toThrow(/Choose Replace/);

  const fresh=await preview(rows('0101','5200.00'));
  expect(fresh.plan.rows[0]).toMatchObject({operation:'replace',overwriteSource:'processed',beforeValues:{grossPay:'4500.00'}});
  expect(fresh.plan.rows[0].itemChanges!.find(item=>item.code==='BASIC')).toMatchObject({before:'4500.00',after:'5200.00'});
  await confirmPayrollHistoryUpload(ctx,{attemptId:fresh.attemptId,previewHash:fresh.plan.previewHash,confirmReplacement:true,acknowledgeWarnings:true});
  expect(await counting('0101')).toMatchObject([{gross:'5200.00'}]);expect(await marked()).toEqual({at:false,ids:[]});await filterMatches('imported again');
  // Reverting shows and restores the run's figures, not the copy taken before the raise.
  const review=await revertAll(fresh.attemptId);
  expect(review.plan.rows[0]).toMatchObject({returnsToRun:{batchId},values:{grossPay:'4500.00'}});
  expect(review.plan.rows[0].itemChanges!.find(item=>item.code==='BASIC')).toMatchObject({before:'5200.00',after:'4500.00'});
  expect(await counting('0101')).toMatchObject([{batchId,gross:'4500.00'}]);expect(await listRow()).toMatchObject({importEmployeeCount:0});await filterMatches('reverted again');

  // The run's payslip belongs to the record of the first import; the same month under another Pay Cycle cannot take it.
  await owner.db.insert(schema.payrollCycle).values({tenantId:b.tenantId,companyId:b.companyId,name:'Fictional second cycle',code:'SECOND',runType:'adjustment'});
  await expect(preview(rows('0101','5200.00','SECOND'))).rejects.toThrow(/imported before under another Pay Cycle/);
 },300_000);

 it('the revert says when the run has no result for the employee now',async()=>{
  const attempt=await importOver(rows('0101','5000.00'));await resetProcessedBatch(ctx,{batchId,reason:'Fictional reset while imported'});
  const review=await revertAll(attempt);
  expect(review.plan.rows[0]).toMatchObject({withdrawal:true,returnsToRun:{batchId},values:null});
  expect(review.plan.rows[0].impact!.map(entry=>entry.message).join(' ')).toMatch(/has no result for them now/);
  expect(await counting('0101')).toEqual([]);await filterMatches('reverted to a draft');
  await generatePayslips(ctx,{batchId});expect(await counting('0101')).toMatchObject([{batchId,gross:'4000.00'}]);expect(await listRow()).toMatchObject({nativeEmployeeCount:3,importEmployeeCount:0});
 },300_000);

 it('the background job gives the same answers for an import, its revert and a second import',async()=>{
  const original=await onRun('0101');
  const staged=async(amount:string)=>{const reviewed=await preview(rows('0101',amount));
   const job=await requestPayrollHistoryConfirm(ctx,{attemptId:reviewed.attemptId,previewHash:reviewed.plan.previewHash,confirmReplacement:true,acknowledgeWarnings:true});
   if(!('jobId' in job))throw new Error('expected a background job');await drain(job.jobId);return reviewed.attemptId;};
  const first=await staged('5000.00');
  expect(await counting('0101')).toMatchObject([{gross:'5000.00'}]);expect(await marked()).toEqual({at:false,ids:[]});await filterMatches('job import');
  const review=await previewPayrollHistoryRevert(ctx,first),revert=await requestPayrollHistoryRevert(ctx,first,review.previewHash,{acknowledgeWarnings:true});await drain(revert.jobId);
  expect(await counting('0101')).toEqual([{id:original.id,batchId,gross:original.grossPay}]);
  expect(await listRow()).toMatchObject({nativeEmployeeCount:3,importEmployeeCount:0});expect(await marked()).toEqual({at:true,ids:[ids['0101']]});expect(await owed()).toEqual({total:1,ids:[ids['0101']]});
  await filterMatches('job revert');
  await staged('5400.00');
  expect(await counting('0101')).toMatchObject([{gross:'5400.00'}]);expect(await marked()).toEqual({at:false,ids:[]});await filterMatches('job import again');
 },600_000);

 it('the migration records reverts made before it, and only the application may ask through its own function',async()=>{
  await revertAll(await importOver(rows('0101','5000.00')));await importOver(rows('0102','5200.00'));
  const original=await onRun('0101');
  // As production stood before 10400: the revert is on file and nothing says the employee is back on the run.
  await owner.client`delete from app.payroll_history_native_return where tenant_id=${b.tenantId}::uuid`;
  await owner.client`select app.payroll_history_ineffective_rebuild(${b.tenantId}::uuid)`;
  expect((await counting('0101'))[0].batchId).not.toBe(batchId);
  // This fixture's run names no Pay Cycle, so its kept copy is listed on a row of its own: both employees count as imported.
  const before=groupPayrollMonthRows(await listBatches(ctx,[b.companyId],[january],undefined,'company'));
  expect(before.reduce((n,row)=>n+row.importEmployeeCount,0)).toBe(2);expect(before.reduce((n,row)=>n+row.nativeEmployeeCount,0)).toBe(1);
  const last=readFileSync('db/migrations/10400_payroll_history_revert_returns_to_run.sql','utf8').split('--> statement-breakpoint').at(-1)!;
  expect(last).toContain('INSERT INTO app.payroll_history_native_return');await owner.client.unsafe(last);
  expect(await returned()).toEqual([{run_id:batchId}]);
  expect(await counting('0101')).toEqual([{id:original.id,batchId,gross:original.grossPay}]);expect(await counting('0102')).toMatchObject([{gross:'5200.00'}]);
  expect(await listRow()).toMatchObject({nativeEmployeeCount:2,importEmployeeCount:1});await filterMatches('recorded by the migration');

  const revisions=(await owner.db.select().from(schema.payrollHistoryImportRevision)).map(row=>row.id),other=await seedBase();await setModule(other.tenantId,'payroll','active');
  const ask=async(who:SessionContext)=>withTenant(who,async tx=>(await tx.execute<{revision_id:string}>(`select revision_id::text from app.payroll_history_native_returns('{${revisions.join(',')}}'::uuid[])`)));
  expect((await ask(ctx)).length).toBeGreaterThan(0);expect(await ask(await entitledCtx(other))).toHaveLength(0);
  await expect(withTenant(ctx,tx=>tx.execute('select 1 from app.payroll_history_native_return'))).rejects.toMatchObject({cause:{code:'42501'}});
 },300_000);
});
