/**
 * 02e2e6f6 parts 2 and 3 — the combined "By Import" row of Payroll Process, its grouped view and the scoped Revert.
 *
 *   A. Two imports of one company, period and pay cycle that touch the same employee list as ONE row: employees and net
 *      pay are counted once (the effective revision wins), and the grouped view lists every employee once, from the
 *      import holding their effective result.
 *   B. A Revert limited to one company, period and pay cycle removes that scope only; each scope is reverted once; the
 *      import reads as reverted as a whole only when every scope it holds was reverted; a whole-import Revert after a
 *      partial one is refused.
 *   C. All or nothing: a scoped Revert whose review went stale is refused and removes nothing.
 *   D. Later months that used the history: a processed run is marked Reprocess Required; a closed run keeps what was
 *      issued, is remembered in the closed-run change log (so Unlock marks the employee) and shows the notice.
 *   E. A Closed run whose payslip an import replaced cannot be unlocked; the Unlock screen's read says so, and the refusal
 *      says reverting the import does not change this (the adopted payslip stays frozen after a revert, migration 0660).
 *   F. Several imports of one combined row reverted as ONE reviewed removal (owner approval 5 December 2026, migration
 *      8300's widened state binding): directly and through the screen's background job, all or nothing, and the
 *      database still refuses a removal revision for a record no chosen import holds.
 * All names, codes and figures are invented.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq,sql} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {withTenant,type SessionContext} from '../db/client';
import {actorOf,appendEvent} from '../db/events';
import * as schema from '../db/schema';
import {
 previewPayrollHistoryUpload,confirmPayrollHistoryUpload,previewPayrollHistoryRevert,revertPayrollHistoryUpload,payrollHistoryImportGroup,
 listClosedRunHistoryChanges,
 createBatch,generatePayslips,closeBatch,listBatches,unlockClosedBatch,unlockClosedBatchPreview,
} from '../packs/payroll/service';
import {PAYROLL_HISTORY_SCOPE_REVERTED} from '../core/payroll-history-maintenance';
import {requestPayrollHistoryRevert,payrollHistoryJobHandler} from '../core/payroll-history-job';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {groupImportRows} from '../app/payroll/dashboard-logic';
import {hireEmployee} from '../core/org';
import {createCompany,createDepartment} from '../core/admin';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {todayInKualaLumpur} from '../lib/hr-date';
import {MY_STATUTORY_VERSION} from '../localization/my/statutory-tables';
import {historyRecordKey} from '../lib/payroll-history-revisions';
import type {PayrollHistoryMaintenanceRequest} from '../lib/payroll-history-maintenance';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';

let b:Base,ctx:SessionContext,ana:string,anaPerson:string,ben:string;
const year=Number(todayInKualaLumpur().slice(0,4))-2,period=`${year}-01`;
const rows=(employee:string,amount:string,company='000AC',month=period)=>[
 [employee,month,'ME','BASIC',company,amount],[employee,month,'ME','EEEPF',company,'0.00'],
 [employee,month,'ME','EESOCSO',company,'0.00'],[employee,month,'ME','EEEIS',company,'0.00'],[employee,month,'ME','PCB',company,'0.00'],
];
const upload=(name:string,...lines:string[][][])=>previewPayrollHistoryUpload(ctx,{name,content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...lines.flat()])),operationKey:randomUUID()});
const confirm=(preview:Awaited<ReturnType<typeof upload>>,extra:Record<string,unknown>={})=>confirmPayrollHistoryUpload(ctx,{attemptId:preview.attemptId,previewHash:preview.plan.previewHash,confirmReplacement:true,...extra});
const effective=()=>withTenant(ctx,tx=>tx.select({id:schema.payslip.id,employmentId:schema.payslip.employmentId,batchId:schema.payslip.batchId,gross:schema.payslip.grossPay,net:schema.payslip.netPay}).from(schema.payslip));
const cycleOf=async(companyId:string)=>(await owner.db.select().from(schema.payrollCycle).where(and(eq(schema.payrollCycle.companyId,companyId),eq(schema.payrollCycle.code,'ME'))))[0].id;
const scopeEvents=(attemptId:string)=>owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,attemptId),eq(schema.domainEvent.eventType,PAYROLL_HISTORY_SCOPE_REVERTED)));
const reverted=(attemptId:string)=>owner.db.select().from(schema.payrollHistoryImportEvent).where(and(eq(schema.payrollHistoryImportEvent.attemptId,attemptId),eq(schema.payrollHistoryImportEvent.kind,'reverted')));
const importRunOf=async(attemptId:string)=>(await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.historyImportAttemptId,attemptId)));

beforeAll(migrateTestDb);
beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');
 await owner.db.insert(schema.roleAssignment).values([{tenantId:b.tenantId,appUserId:b.adminUserId,companyId:null,role:'super_admin'}]);
 await setSetting(b.tenantId,'payroll.unlock_enabled',true);
 ctx=await entitledCtx(b,['hr_admin','super_admin']);
 await owner.db.update(schema.company).set({companyLabel:'000AC'}).where(eq(schema.company.id,b.companyId));
 await seedPayrollCycleCatalog(ctx,b.companyId);
 await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'BASIC',name:'Basic salary',kind:'allowance',displayCategory:'basic'});
 const first=await hireEmployee(ctx,{person:{fullName:'Fictional Ana Scoped',primaryEmail:'ana-scoped@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:'0007',hiredOn:`${year-1}-01-01`});
 const second=await hireEmployee(ctx,{person:{fullName:'Fictional Ben Scoped',primaryEmail:'ben-scoped@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:'0008',hiredOn:`${year-1}-01-01`});
 ana=first.employmentId;ben=second.employmentId;
 anaPerson=(await owner.db.select().from(schema.employment).where(eq(schema.employment.id,ana)))[0].personId;
});
afterAll(closeAll);

describe('02e2e6f6 — combined By Import row and its grouped view',()=>{
 it('counts employees and net pay once when two imports of the same month touch the same employee',async()=>{
  await confirm(await upload('first.csv',rows('0007','5000.00'),rows('0008','3000.00')));
  // The second import overwrites Ana only: her effective result is now the second import's.
  const second=await upload('second.csv',rows('0007','6000.00'));expect(second.plan.counts).toMatchObject({replaced:1});
  await confirm(second);
  const listed=(await listBatches(ctx,[b.companyId])).filter(row=>row.historyImportAttemptId);
  expect(listed,'fixture: two imported runs for one company, period and cycle').toHaveLength(2);
  const grouped=groupImportRows(listed);
  expect(grouped).toHaveLength(1);
  expect(grouped[0]).toMatchObject({importCount:2,employeeCount:2});
  expect(new Set(grouped[0].importBatchIds)).toEqual(new Set(listed.map(row=>row.id)));
  // Net pay equals the effective payslips, independently read: no double count of Ana.
  const money=await effective();
  expect(money.map(row=>row.employmentId).sort()).toEqual([ana,ben].sort());
  const expectedNet=money.reduce((sum,row)=>sum+Math.round(Number(row.net)*100),0)/100;
  expect((grouped[0].totals as {net:number}).net).toBe(expectedNet);

  const group=await payrollHistoryImportGroup(ctx,listed[1].id);
  expect(group).not.toBeNull();
  expect(group!.runs).toHaveLength(2);
  expect(group!.runs.every(run=>!run.reverted&&!run.revertedHere)).toBe(true);
  expect(group!.employees.map(row=>row.employmentId).sort()).toEqual([ana,ben].sort());
  const anaRow=group!.employees.find(row=>row.employmentId===ana)!;
  expect(anaRow.batchId).toBe((await importRunOf(second.attemptId))[0].id);
  expect(group!.canRevert).toBe(true);
  // A native run is not a By Import row.
  const native=await createBatch(ctx,{companyId:b.companyId,payPeriod:`${year}-02`});
  expect(await payrollHistoryImportGroup(ctx,native.batchId)).toBeNull();
 });
});

describe('02e2e6f6 — scoped Revert',()=>{
 it('reverts one company, period and pay cycle once each; the import is reverted as a whole only when every scope is',async()=>{
  const other=await createCompany(ctx,{legalName:'Fictional Scoped Two Sdn Bhd',companyLabel:'000BC',country:'MY',currency:'MYR'});
  const department=await createDepartment(ctx,{companyId:other.id,name:'Fixture department'});await seedPayrollCycleCatalog(ctx,other.id);
  const cai=(await hireEmployee(ctx,{person:{fullName:'Fictional Cai Scoped',primaryEmail:'cai-scoped@fixture.test'},companyId:other.id,departmentId:department.id,employmentType:'full_time',employeeCode:'0009',hiredOn:`${year-1}-01-01`})).employmentId;
  const both=await upload('two-companies.csv',rows('0007','5000.00'),rows('0009','7000.00','000BC'));
  await confirm(both);
  const scopeA={companyId:b.companyId,period,cycleId:await cycleOf(b.companyId)},scopeB={companyId:other.id,period,cycleId:await cycleOf(other.id)};

  await expect(previewPayrollHistoryRevert(ctx,both.attemptId,{scope:scopeA,reason:'  '})).rejects.toThrow(/reason/);
  await expect(previewPayrollHistoryRevert(ctx,both.attemptId,{scope:{...scopeA,period:`${year}-02`},reason:'Fictional wrong month'})).rejects.toThrow(/no records for this company, period and pay cycle/);
  const reviewA=await previewPayrollHistoryRevert(ctx,both.attemptId,{scope:scopeA,reason:'Fictional wrong figures for company A'});
  expect(reviewA.count).toBe(1);
  expect(reviewA.plan.rows.map(row=>row.employmentId)).toEqual([ana]);
  await revertPayrollHistoryUpload(ctx,both.attemptId,reviewA.previewHash,{acknowledgeWarnings:true});
  // Only company A's result is gone; company B's stays.
  expect((await effective()).map(row=>row.employmentId)).toEqual([cai]);
  const [eventA]=await scopeEvents(both.attemptId);
  expect(eventA.payload).toMatchObject({scope:scopeA,reason:'Fictional wrong figures for company A',operation:'remove_batch'});
  expect(eventA.actorId).toBe(b.adminUserId);
  expect(await reverted(both.attemptId)).toEqual([]);
  const groupA=await payrollHistoryImportGroup(ctx,(await importRunOf(both.attemptId)).find(run=>run.companyId===b.companyId)!.id);
  expect(groupA!.runs).toMatchObject([{attemptId:both.attemptId,revertedHere:true,reverted:false}]);

  // Once only per scope. 2c3ed4c6 — the Log File's whole-import Revert now reviews the REMAINDER (company B's record
  // only), so company A is never reverted twice; it is no longer refused.
  await expect(previewPayrollHistoryRevert(ctx,both.attemptId,{scope:scopeA,reason:'Fictional second try'})).rejects.toThrow(/already been reverted for this company/);
  const rest=await previewPayrollHistoryRevert(ctx,both.attemptId);
  expect(rest.plan.rows.map(row=>row.employmentId)).toEqual([cai]);
  expect(rest.count).toBe(1);

  const reviewB=await previewPayrollHistoryRevert(ctx,both.attemptId,{scope:scopeB,reason:'Fictional wrong figures for company B'});
  await revertPayrollHistoryUpload(ctx,both.attemptId,reviewB.previewHash,{acknowledgeWarnings:true});
  expect(await effective()).toEqual([]);
  expect(await scopeEvents(both.attemptId)).toHaveLength(2);
  // Every scope reverted: the import now reads as reverted as a whole, exactly once.
  const whole=await reverted(both.attemptId);
  expect(whole).toHaveLength(1);
  expect(whole[0].detail).toMatchObject({completedByScope:scopeB,reason:'Fictional wrong figures for company B'});
  await expect(previewPayrollHistoryRevert(ctx,both.attemptId,{scope:scopeB,reason:'Fictional again'})).rejects.toThrow(/already been reverted/);
 });

 it('is all or nothing: a revert whose review went stale is refused and removes nothing',async()=>{
  const first=await upload('first.csv',rows('0007','5000.00'),rows('0008','3000.00'));await confirm(first);
  const scope={companyId:b.companyId,period,cycleId:await cycleOf(b.companyId)};
  const review=await previewPayrollHistoryRevert(ctx,first.attemptId,{scope,reason:'Fictional stale review'});
  expect(review.count).toBe(2);
  // A later correction of Ben changes a revision the review was based on.
  await confirm(await upload('correction.csv',rows('0008','3100.00')));
  const before=await effective();
  await expect(revertPayrollHistoryUpload(ctx,first.attemptId,review.previewHash,{acknowledgeWarnings:true})).rejects.toThrow();
  expect((await effective()).sort((x,y)=>x.id.localeCompare(y.id))).toEqual(before.sort((x,y)=>x.id.localeCompare(y.id)));
  expect(await scopeEvents(first.attemptId)).toEqual([]);
  expect(await reverted(first.attemptId)).toEqual([]);
 });

 it('marks a later processed month Reprocess Required and leaves a later closed month as issued, remembered and noticed',async()=>{
  for(const [employmentId,basic] of [[ana,4000],[ben,4100]] as const)await setCompensation(ctx,{employmentId,basicSalary:basic,effectiveFrom:`${year-1}-01-01`});
  await setStatutoryProfileMY(ctx,{personId:anaPerson,icNumber:'850202025555',taxCategory:1,numChildren:0});
  const benPerson=(await owner.db.select().from(schema.employment).where(eq(schema.employment.id,ben)))[0].personId;
  await setStatutoryProfileMY(ctx,{personId:benPerson,icNumber:'850303035555',taxCategory:1,numChildren:0});
  // A later month can be calculated over imported history only when the import's tax projection is ready: the bundled
  // assessment year, and Basic salary set up for income tax (as test/payroll-history-open-native-db.test.ts does).
  const readyYear=Number(MY_STATUTORY_VERSION.slice(0,4)),january=`${readyYear}-01`;
  await owner.db.update(schema.payComponent).set({includedInPcb:true,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'}).where(and(eq(schema.payComponent.tenantId,b.tenantId),eq(schema.payComponent.code,'BASIC')));
  const imported=await upload('january.csv',rows('0007','5000.00','000AC',january));
  const stamp=(imported.plan.rows[0].values?.statutory as {importedTaxBasis?:{state:string;missing:string[]}}|undefined)?.importedTaxBasis;
  expect(stamp?.state,'fixture: the import\'s tax projection is ready '+JSON.stringify(stamp?.missing??[])).toBe('ready');
  await confirm(imported);
  // February closed, March processed: both later months of the year paid both employees.
  const closed=await createBatch(ctx,{companyId:b.companyId,payPeriod:`${readyYear}-02`});await generatePayslips(ctx,{batchId:closed.batchId});await closeBatch(ctx,{batchId:closed.batchId});
  const processed=await createBatch(ctx,{companyId:b.companyId,payPeriod:`${readyYear}-03`});await generatePayslips(ctx,{batchId:processed.batchId});
  const closedSlips=await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId,closed.batchId));
  expect(closedSlips.map(row=>row.employmentId).sort(),'fixture: the closed run paid both employees').toEqual([ana,ben].sort());

  const review=await previewPayrollHistoryRevert(ctx,imported.attemptId,{scope:{companyId:b.companyId,period:january,cycleId:await cycleOf(b.companyId)},reason:'Fictional January file was wrong'});
  await revertPayrollHistoryUpload(ctx,imported.attemptId,review.previewHash,{acknowledgeWarnings:true});

  const [marked]=await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id,processed.batchId));
  expect(marked.needsRecalcAt).not.toBeNull();
  expect(marked.recalcEmploymentIds).toEqual([ana]);
  const [kept]=await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id,closed.batchId));
  expect(kept.status).toBe('closed');expect(kept.needsRecalcAt).toBeNull();
  expect(await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId,closed.batchId))).toEqual(closedSlips);
  const remembered=await owner.db.select().from(schema.payrollClosedRunChange).where(eq(schema.payrollClosedRunChange.batchId,closed.batchId));
  expect(remembered.map(row=>[row.employmentId,row.source,row.consumedAt])).toEqual([[ana,'statutory',null]]);
  const notices=await listClosedRunHistoryChanges(ctx,closed.batchId);
  expect(notices).toHaveLength(1);expect(notices[0]).toMatchObject({count:1,reverted:false});
  // Unlock then marks exactly Ana Reprocess Required on the reopened run.
  expect(await unlockClosedBatch(ctx,{batchId:closed.batchId,reason:'Fictional reopen after the January revert'})).toMatchObject({reprocessRequired:1});
  const [reopened]=await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id,closed.batchId));
  expect(reopened.status).toBe('processed');expect(reopened.recalcEmploymentIds).toEqual([ana]);
 });
});

describe('02e2e6f6 — several imports of one combined row reverted together',()=>{
 const grossOf=async()=>Object.fromEntries((await effective()).map(row=>[row.employmentId,row.gross]));
 it('reverts the chosen imports only (a subset), each once, and an import already reverted here cannot be chosen again',async()=>{
  const first=await upload('first.csv',rows('0007','5000.00'),rows('0008','3000.00'));await confirm(first);
  const second=await upload('second.csv',rows('0007','6000.00'));await confirm(second);
  const third=await upload('third.csv',rows('0008','3100.00'));await confirm(third);
  expect(await grossOf(),'fixture: the later imports hold the results in use').toEqual({[ana]:'6000.00',[ben]:'3100.00'});
  const scope={companyId:b.companyId,period,cycleId:await cycleOf(b.companyId)};
  // The second and third, not the first: one review, one reason, one confirmation.
  const review=await previewPayrollHistoryRevert(ctx,third.attemptId,{scope,reason:'Fictional two wrong files',alsoAttemptIds:[second.attemptId]});
  expect(review.count).toBe(2);
  expect(review.plan.rows.map(row=>row.employmentId).sort()).toEqual([ana,ben].sort());
  await revertPayrollHistoryUpload(ctx,third.attemptId,review.previewHash,{acknowledgeWarnings:true});
  // The first import's figures are in use again; it was not touched.
  expect(await grossOf()).toEqual({[ana]:'5000.00',[ben]:'3000.00'});
  for(const chosen of [second,third]){
   const events=await scopeEvents(chosen.attemptId);
   expect(events).toHaveLength(1);
   expect(events[0].payload).toMatchObject({scope,reason:'Fictional two wrong files',operation:'remove_batch'});
   // Each chosen import held only this company, period and pay cycle, so each now reads as reverted as a whole.
   expect(await reverted(chosen.attemptId)).toHaveLength(1);
  }
  // Each import's audit names only its own record.
  const ownRecords=async(attemptId:string)=>(await owner.db.select({recordId:schema.payrollHistoryImportRevision.recordId}).from(schema.payrollHistoryImportRevision).where(eq(schema.payrollHistoryImportRevision.attemptId,attemptId))).map(row=>row.recordId);
  expect(((await scopeEvents(second.attemptId))[0].payload as {changes:{recordId:string}[]}).changes.map(change=>change.recordId)).toEqual(await ownRecords(second.attemptId));
  expect(((await scopeEvents(third.attemptId))[0].payload as {changes:{recordId:string}[]}).changes.map(change=>change.recordId)).toEqual(await ownRecords(third.attemptId));
  expect(await scopeEvents(first.attemptId)).toEqual([]);expect(await reverted(first.attemptId)).toEqual([]);
  // The view offers only the import still in use; the service refuses a choice that includes a reverted one.
  const group=await payrollHistoryImportGroup(ctx,(await importRunOf(first.attemptId))[0].id);
  expect(group!.runs.filter(run=>!run.reverted&&!run.revertedHere).map(run=>run.attemptId)).toEqual([first.attemptId]);
  await expect(previewPayrollHistoryRevert(ctx,first.attemptId,{scope,reason:'Fictional again',alsoAttemptIds:[second.attemptId]})).rejects.toThrow(/already been reverted/);
  await expect(previewPayrollHistoryRevert(ctx,first.attemptId,{scope,reason:'Fictional twice',alsoAttemptIds:[first.attemptId]})).rejects.toThrow();
  // Several imports are reverted together only for one company, period and pay cycle.
  await expect(previewPayrollHistoryRevert(ctx,first.attemptId,{reason:'Fictional whole',alsoAttemptIds:[second.attemptId]})).rejects.toThrow(/company, period and pay cycle/);
 });

 it('is all or nothing: when the second chosen import is refused at confirmation, the first is not reverted either',async()=>{
  const first=await upload('first.csv',rows('0007','5000.00'),rows('0008','3000.00'));await confirm(first);
  const second=await upload('second.csv',rows('0008','3100.00'));await confirm(second);
  const scope={companyId:b.companyId,period,cycleId:await cycleOf(b.companyId)};
  // All of the row: the newest first, then the first import (the second scope of this one removal).
  const review=await previewPayrollHistoryRevert(ctx,second.attemptId,{scope,reason:'Fictional revert the whole row',alsoAttemptIds:[first.attemptId]});
  expect(review.count).toBe(2);
  const before=(await effective()).sort((x,y)=>x.id.localeCompare(y.id));
  // Injected failure: after the review, the first import's scope is recorded as reverted by someone else, so its own
  // once-only re-check at confirmation refuses — after the second import's scope was already handled in the same transaction.
  await withTenant(ctx,tx=>appendEvent(tx,{tenantId:b.tenantId,aggregateType:'payroll-history-import',aggregateId:first.attemptId,eventType:PAYROLL_HISTORY_SCOPE_REVERTED,actor:actorOf(ctx),
   payload:{scope,changes:[],maintenanceAttemptId:randomUUID(),operation:'remove_batch',reason:'Fictional injected refusal'}}));
  await expect(revertPayrollHistoryUpload(ctx,second.attemptId,review.previewHash,{acknowledgeWarnings:true})).rejects.toThrow(/already been reverted for this company/);
  // Nothing was removed and nothing recorded for the import handled first.
  expect((await effective()).sort((x,y)=>x.id.localeCompare(y.id))).toEqual(before);
  expect(await scopeEvents(second.attemptId)).toEqual([]);
  expect(await reverted(second.attemptId)).toEqual([]);
  expect(await reverted(first.attemptId)).toEqual([]);
 });
});

describe('02e2e6f6 — several imports reverted together: the screen\'s job and the database binding',()=>{
 const grossOf=async()=>Object.fromEntries((await effective()).map(row=>[row.employmentId,row.gross]));
 const tick=()=>runBulkJobTick(owner.client,{handlers:[payrollHistoryJobHandler]});
 async function drain(jobId:string){
  for(let i=0;i<5000;i++){
   const [row]=await owner.client<{state:string;notified:boolean}[]>`select state,notified_at is not null as notified from bulk_job where id=${jobId}::uuid`;
   if(['completed','failed','cancelled'].includes(row.state)&&row.notified)return row.state;
   if(!await tick())await new Promise(resolve=>setTimeout(resolve,25));
  }
  throw new Error('history job did not finish');
 }
 it('reverts two imports that both hold one employee in one background job, the way the screen confirms it',async()=>{
  const first=await upload('first.csv',rows('0007','5000.00'),rows('0008','3000.00'));await confirm(first);
  const second=await upload('second.csv',rows('0007','6000.00'));await confirm(second);
  const third=await upload('third.csv',rows('0007','7000.00'),rows('0008','3100.00'));await confirm(third);
  expect(await grossOf(),'fixture: the third import holds both results in use').toEqual({[ana]:'7000.00',[ben]:'3100.00'});
  const scope={companyId:b.companyId,period,cycleId:await cycleOf(b.companyId)};
  // Ana's record holds the first, second and third imports: removing the second and third together returns her to the first.
  const review=await previewPayrollHistoryRevert(ctx,third.attemptId,{scope,reason:'Fictional two wrong files, one job',alsoAttemptIds:[second.attemptId]});
  expect(review.count).toBe(2);
  const started=await requestPayrollHistoryRevert(ctx,third.attemptId,review.previewHash,{acknowledgeWarnings:true});
  expect(await drain(started.jobId)).toBe('completed');
  expect(await owner.client`select count(*)::int as n from bulk_job where tenant_id=${b.tenantId}::uuid`,'one job for the whole removal').toEqual([{n:1}]);
  expect(await grossOf()).toEqual({[ana]:'5000.00',[ben]:'3000.00'});
  // One removal: every revision it wrote belongs to its one maintenance attempt.
  const written=await owner.db.selectDistinct({attemptId:schema.payrollHistoryImportRevision.attemptId}).from(schema.payrollHistoryImportRevision)
   .where(sql`${schema.payrollHistoryImportRevision.attemptId} not in (${first.attemptId}::uuid,${second.attemptId}::uuid,${third.attemptId}::uuid)`);
  expect(written).toHaveLength(1);
  for(const chosen of [second,third]){
   const events=await scopeEvents(chosen.attemptId);
   expect(events).toHaveLength(1);
   expect(events[0].payload).toMatchObject({scope,reason:'Fictional two wrong files, one job',operation:'remove_batch',maintenanceAttemptId:written[0].attemptId});
   expect(await reverted(chosen.attemptId)).toHaveLength(1);
  }
  expect(await scopeEvents(first.attemptId)).toEqual([]);expect(await reverted(first.attemptId)).toEqual([]);
 });

 it('still refuses a removal revision for a record that none of the chosen imports holds',async()=>{
  const first=await upload('first.csv',rows('0007','5000.00'),rows('0008','3000.00'));await confirm(first);
  const second=await upload('second.csv',rows('0007','6000.00'));await confirm(second);
  const third=await upload('third.csv',rows('0008','3100.00'));await confirm(third);
  const scope={companyId:b.companyId,period,cycleId:await cycleOf(b.companyId)};
  const review=await previewPayrollHistoryRevert(ctx,third.attemptId,{scope,reason:'Fictional binding check',alsoAttemptIds:[second.attemptId]});
  const [removal]=await owner.db.select().from(schema.payrollHistoryImportAttempt).where(sql`${schema.payrollHistoryImportAttempt.plan}->>'previewHash'=${review.previewHash}`);
  expect(removal,'fixture: the reviewed removal').toBeTruthy();
  const anaRow=removal.plan.rows.find(row=>row.employmentId===ana)!;
  expect(anaRow.recordId&&anaRow.contributions,'fixture: Ana\'s planned removal state').toBeTruthy();
  // The same reviewed removal, except that it names only the third import: Ana's record holds the first and second only.
  const narrowed={...removal.plan.maintenance!.request as Extract<PayrollHistoryMaintenanceRequest,{operation:'remove_batch'}>};
  expect(narrowed.alsoAttemptIds,'fixture: the removal names the second import').toEqual([second.attemptId]);
  delete narrowed.alsoAttemptIds;
  const [lone]=await owner.db.insert(schema.payrollHistoryImportAttempt).values({...removal,id:randomUUID(),operationKey:randomUUID(),createdAt:undefined,
   plan:{...removal.plan,maintenance:{...removal.plan.maintenance!,request:narrowed}}}).returning({id:schema.payrollHistoryImportAttempt.id});
  const [current]=await owner.db.select().from(schema.payrollHistoryImportRevision).where(eq(schema.payrollHistoryImportRevision.id,anaRow.expectedRevisionId!));
  const refusal=async(attemptId:string)=>{
   try{
    await withTenant(ctx,async tx=>{
     await tx.insert(schema.payrollHistoryImportRevision).values({tenantId:b.tenantId,recordId:anaRow.recordId!,ordinal:current.ordinal+1,attemptId,snapshotId:null,previousRevisionId:current.id,kind:'correction',cycleName:anaRow.cycleName,
      maintenance:{version:1,state:anaRow.contributions!,operation:'remove_batch',reason:removal.plan.maintenance!.reason}});
     throw new Error('fixture: inserted (rolled back)');
    });
   }catch(error){return String((error as {cause?:{message?:string}}).cause?.message??(error as Error).message);}
   return 'unreachable';
  };
  // Named by the removal (the second import holds Ana's record): the ownership binding admits it; a later check refuses
  // the fabricated revision for its own reason.
  expect(await refusal(removal.id)).not.toMatch(/removal ownership unavailable/);
  // Not named: refused by the ownership binding, exactly as before 8300.
  expect(await refusal(lone.id)).toMatch(/Payroll history maintenance removal ownership unavailable/);
  expect(await owner.db.select().from(schema.payrollHistoryImportRevision).where(eq(schema.payrollHistoryImportRevision.previousRevisionId,current.id))).toEqual([]);
 });
});

describe('02e2e6f6 — Unlock of a run an import replaced',()=>{
 it('refuses, and the Unlock screen says so',async()=>{
  await setCompensation(ctx,{employmentId:ana,basicSalary:4000,effectiveFrom:`${year-1}-01-01`});
  await setStatutoryProfileMY(ctx,{personId:anaPerson,icNumber:'850202025555',taxCategory:1,numChildren:0});
  // Only Ana is set up for payroll in this case, so the run is limited to her.
  const run=await createBatch(ctx,{companyId:b.companyId,payPeriod:period,scope:{employmentIds:[ana]}});
  await generatePayslips(ctx,{batchId:run.batchId});await closeBatch(ctx,{batchId:run.batchId});
  const preview=await upload('overwrite.csv',rows('0007','6000.00'));
  const row=preview.plan.rows.find(item=>item.employmentId===ana)!;
  expect(row,'fixture: the import replaces the closed run\'s payslip').toMatchObject({operation:'replace',overwriteSource:'processed'});
  await confirm(preview,{selectedRecordKeys:[historyRecordKey(row)],acknowledgeWarnings:true});
  expect(await unlockClosedBatchPreview(ctx,run.batchId)).toMatchObject({status:'closed',adoptedByImport:true});
  // The refusal says what is true: the run cannot be unlocked, and reverting the import does not change that.
  const refusal=/replaced by imported payroll history, so the run cannot be unlocked\. Reverting the import does not change this\./;
  await expect(unlockClosedBatch(ctx,{batchId:run.batchId,reason:'Fictional reopen'})).rejects.toMatchObject({name:'BatchOverwrittenByImportError',message:expect.stringMatching(refusal)});
  expect((await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id,run.batchId)))[0].status).toBe('closed');
  // 02e2e6f6 — after the import is reverted the payslip it set aside is in use again but stays frozen (migration 0660),
  // so Unlock is still refused with the same message. (Releasing it is an open owner decision, not built.)
  const review=await previewPayrollHistoryRevert(ctx,preview.attemptId,{scope:{companyId:b.companyId,period,cycleId:await cycleOf(b.companyId)},reason:'Fictional overwrite was wrong'});
  await revertPayrollHistoryUpload(ctx,preview.attemptId,review.previewHash,{acknowledgeWarnings:true});
  expect(await unlockClosedBatchPreview(ctx,run.batchId)).toMatchObject({status:'closed',adoptedByImport:true});
  await expect(unlockClosedBatch(ctx,{batchId:run.batchId,reason:'Fictional reopen after the revert'})).rejects.toMatchObject({name:'BatchOverwrittenByImportError',message:expect.stringMatching(refusal)});
 });
});
