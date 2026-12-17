/**
 * 2c3ed4c6 — A payroll month is one record per company, period and cycle; imports finalise employees, not months; Revert
 * scopes down to the employee (docs/adr/2026-12-17-payroll-month-one-record.md). Against the migrated test database:
 *
 *   1. Same company, month and cycle with System Processed and By Import employees: ONE Payroll Process row, counts by
 *      source, net pay not double counted (read back independently from the effective payslips).
 *   2. The month view lists each employee once with the right source and status; Source, Status and search filters.
 *   3. Importing some employees leaves the month open; the AIHR run processes the others and lists the imported ones as
 *      skipped (IMPORTED_HISTORY); closing the AIHR run closes the month.
 *   4. Reverting one imported employee leaves the other imported, the System Processed and other months' records as they
 *      were; the import's count and net follow; the records-reverted event names the employee, month, cycle and reason.
 *   5. October and November in one file: one November employee, then the rest of November, October intact.
 *   6. The whole import after a partial revert reverts the remainder; a second revert of the same record is refused.
 *   7. Results already used (an AIHR run of the month or later) need the server-checked acknowledgement.
 *   8. A reverted employee and month can be imported again, or processed in AIHR.
 *   9. The one-off data step reopens only months closed by imports alone (report first, then apply, idempotent).
 *  10. Without payroll.history.revert there is no revert (review or a direct job request), and the month view keeps to
 *      the caller's company scope.
 * Expected values are computed from the fixture's own inputs or read back independently. All names, codes and figures
 * are invented.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {
 previewPayrollHistoryUpload,confirmPayrollHistoryUpload,previewPayrollHistoryRevert,revertPayrollHistoryUpload,
 createBatch,generatePayslips,closeBatch,listBatches,listSkippedEmployees,payrollMonthView,payrollMonthRuns,
} from '../packs/payroll/service';
import {PAYROLL_HISTORY_RECORDS_REVERTED,PAYROLL_HISTORY_SCOPE_REVERTED} from '../core/payroll-history-maintenance';
import {requestPayrollHistoryRevert} from '../core/payroll-history-job';
import {groupPayrollMonthRows} from '../app/payroll/dashboard-logic';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {parseKeysetPageQuery} from '../lib/pagination';
import {MY_STATUTORY_VERSION} from '../localization/my/statutory-tables';
import {runReopenImportClosedPeriods,REOPEN_STEP} from '../scripts/reopen-import-closed-periods-2c3ed4c6';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

const URL=process.env.TEST_MIGRATION_DATABASE_URL!;
// Months an AIHR run may be calculated in next to imported history: the bundled income tax assessment year, with Basic
// salary set up for income tax (as test/payroll-history-scoped-revert-02e2e6f6.test.ts does for later months).
const readyYear=Number(MY_STATUTORY_VERSION.slice(0,4)),january=`${readyYear}-01`,february=`${readyYear}-02`,october=`${readyYear}-10`,november=`${readyYear}-11`;
const PEOPLE=[['0101','Fictional Aina Month',4000],['0102','Fictional Ben Month',4100],['0103','Fictional Chen Month',4200],['0104','Fictional Devi Month',4300]] as const;
let b:Base,ctx:SessionContext,ids:Record<string,string>;
const rows=(code:string,amount:string,month:string)=>[
 [code,month,'ME','BASIC','000AC',amount],[code,month,'ME','EEEPF','000AC','0.00'],[code,month,'ME','EESOCSO','000AC','0.00'],
 [code,month,'ME','EEEIS','000AC','0.00'],[code,month,'ME','PCB','000AC','0.00'],
];
async function importFile(name:string,...lines:string[][][]){return importWith(undefined,name,...lines);}
/** `replace` is the upload screen's default treatment (app/payroll/history-import/upload/route.ts). A record that was
 * reverted carries the reviewed-maintenance lineage, so importing it again goes through a treatment, as the screen does. */
async function importWith(mode:'replace'|undefined,name:string,...lines:string[][][]){
 const preview=await previewPayrollHistoryUpload(ctx,{name,content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...lines.flat()])),operationKey:randomUUID(),
  ...(mode?{maintenance:{version:1 as const,mode}}:{})});
 expect(preview.plan.counts.invalid,name+' '+JSON.stringify(preview.plan.issues)).toBe(0);
 await confirmPayrollHistoryUpload(ctx,{attemptId:preview.attemptId,previewHash:preview.plan.previewHash,confirmReplacement:true,acknowledgeWarnings:true});
 return preview;
}
const cycleId=async()=>(await owner.db.select().from(schema.payrollCycle).where(and(eq(schema.payrollCycle.companyId,b.companyId),eq(schema.payrollCycle.code,'ME'))))[0].id;
/** The effective payslips the application sees (an import over an AIHR payslip, or a revert, is reflected here). */
const effective=async(period:string)=>withTenant(ctx,tx=>tx.select({employmentId:schema.payslip.employmentId,batchId:schema.payslip.batchId,gross:schema.payslip.grossPay,net:schema.payslip.netPay})
 .from(schema.payslip).innerJoin(schema.payrollBatch,eq(schema.payrollBatch.id,schema.payslip.batchId)).where(eq(schema.payrollBatch.payPeriod,period)));
const grossBy=async(period:string)=>Object.fromEntries((await effective(period)).map(row=>[row.employmentId,row.gross]));
const periodStatus=async(period:string)=>(await owner.db.select().from(schema.payPeriod).where(and(eq(schema.payPeriod.companyId,b.companyId),eq(schema.payPeriod.period,period))))[0]?.status;
const importRuns=async(attemptId:string)=>owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.historyImportAttemptId,attemptId));
const domainEvents=(attemptId:string,type:string)=>owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,attemptId),eq(schema.domainEvent.eventType,type)));
const wholeReverted=(attemptId:string)=>owner.db.select().from(schema.payrollHistoryImportEvent).where(and(eq(schema.payrollHistoryImportEvent.attemptId,attemptId),eq(schema.payrollHistoryImportEvent.kind,'reverted')));
const monthView=(anchor:string,q:{source?:string;status?:string;search?:string}={},scope=[b.companyId])=>payrollMonthView(ctx,scope,anchor,{...q,page:parseKeysetPageQuery({})});
const sen=(value:string|number)=>Math.round(Number(value)*100);
const applied=<R extends {operation:string}>(review:{plan:{rows:R[]}})=>review.plan.rows.filter(row=>row.operation==='replace'||row.operation==='create');
async function nativeRun(period:string){
 const run=await createBatch(ctx,{companyId:b.companyId,payPeriod:period}),generated=await generatePayslips(ctx,{batchId:run.batchId});
 const skipped='skipped' in generated&&Array.isArray(generated.skipped)?generated.skipped as {employmentId:string;reason:string}[]:[];
 return{batchId:run.batchId,skipped};
}
const nativeSlips=(batchId:string)=>owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId,batchId));

beforeAll(migrateTestDb);
beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');
 ctx=await entitledCtx(b);
 await owner.db.update(schema.company).set({companyLabel:'000AC'}).where(eq(schema.company.id,b.companyId));
 await seedPayrollCycleCatalog(ctx,b.companyId);
 await owner.db.insert(schema.payComponent).values({tenantId:b.tenantId,code:'BASIC',name:'Basic salary',kind:'allowance',displayCategory:'basic',includedInPcb:true,pcbRemunerationType:'normal',pcbExemptionCode:'PCB_TAXABLE'});
 ids={};
 for(const [i,[code,name,basic]] of PEOPLE.entries()){
  const hired=await hireEmployee(ctx,{person:{fullName:name,primaryEmail:`month-${code}@fixture.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:code,hiredOn:`${readyYear-1}-01-01`});
  await setCompensation(ctx,{employmentId:hired.employmentId,basicSalary:basic,effectiveFrom:`${readyYear-1}-01-01`});
  await setStatutoryProfileMY(ctx,{personId:hired.personId,icNumber:`8504040${String(20000+i).slice(-5)}`,taxCategory:1,numChildren:0});
  ids[code]=hired.employmentId;
 }
});
afterAll(closeAll);

describe('2c3ed4c6 — one month record, the month view and imports that finalise employees only',()=>{
 it('imports two of four employees, runs AIHR for the other two, and shows one row and one view of the month',async()=>{
  const imported=await importFile('january.csv',rows('0101','5000.00',january),rows('0102','3000.00',january));
  // 3 — the import finalised its own employees only: its run is closed, the month is not.
  const [importRun]=await importRuns(imported.attemptId);
  expect(importRun.status).toBe('closed');
  expect(await periodStatus(january)).toBe('open');
  // 2 — before the AIHR run: the imported employees, and the regular run's population not yet processed.
  const before=await monthView(importRun.id);
  expect(before!.run).toBeNull();
  expect(before!.counts).toEqual({system:0,imported:2,pending:2});
  expect(before!.employees.map(row=>[row.employeeCode,row.source,row.status])).toEqual([
   ['0101','import','imported'],['0102','import','imported'],['0103','system','not_processed'],['0104','system','not_processed']]);

  // 3 — the AIHR run of the month processes the other two and names the imported two as skipped.
  const {batchId,skipped:runSkipped}=await nativeRun(january);
  expect((await nativeSlips(batchId)).map(row=>row.employmentId).sort()).toEqual([ids['0103'],ids['0104']].sort());
  expect(runSkipped.filter(row=>row.reason==='IMPORTED_HISTORY').map(row=>row.employmentId).sort()).toEqual([ids['0101'],ids['0102']].sort());
  const skipped=await listSkippedEmployees(ctx,[batchId]);
  expect(skipped.filter(row=>row.reason==='IMPORTED_HISTORY').map(row=>row.employeeCode).sort()).toEqual(['0101','0102']);
  expect(await periodStatus(january)).toBe('open');

  // 1 — ONE row for the company, month and cycle, counts by source, net pay once (independent read).
  const listed=await listBatches(ctx,[b.companyId],[january],undefined,'company');
  expect(listed,'fixture: an AIHR run and an import of the month').toHaveLength(2);
  const grouped=groupPayrollMonthRows(listed);
  expect(grouped).toHaveLength(1);
  expect(grouped[0]).toMatchObject({id:batchId,monthSource:'both',nativeEmployeeCount:2,importEmployeeCount:2,employeeCount:4,importCount:1,importBatchIds:[importRun.id]});
  const money=await effective(january);
  expect(money).toHaveLength(4);
  expect(sen((grouped[0].totals as {net:number}).net)).toBe(money.reduce((sum,row)=>sum+sen(row.net),0));

  // 2 — the view from the row (the AIHR run) and from the import shows the same month: every employee once.
  const view=await monthView(batchId);
  expect(view!.run).toMatchObject({batchId,status:'processed'});
  expect(view!.imports.map(run=>run.attemptId)).toEqual([imported.attemptId]);
  expect(view!.counts).toEqual({system:2,imported:2,pending:0});
  expect(view!.employees.map(row=>[row.employeeCode,row.source,row.status])).toEqual([
   ['0101','import','imported'],['0102','import','imported'],['0103','system','processed'],['0104','system','processed']]);
  const netOf=Object.fromEntries(money.map(row=>[row.employmentId,row.net]));
  for(const row of view!.employees)expect(sen(row.netPay!),row.employeeCode!).toBe(sen(netOf[row.employmentId]));
  expect((await monthView(importRun.id))!.employees.map(row=>row.employmentId)).toEqual(view!.employees.map(row=>row.employmentId));
  expect((await monthView(batchId,{source:'import'}))!.employees.map(row=>row.employeeCode)).toEqual(['0101','0102']);
  expect((await monthView(batchId,{status:'processed'}))!.employees.map(row=>row.employeeCode)).toEqual(['0103','0104']);
  expect((await monthView(batchId,{search:'0103'}))!.employees.map(row=>row.employeeCode)).toEqual(['0103']);
  expect((await monthView(batchId,{search:'devi'}))!.employees.map(row=>row.employeeCode)).toEqual(['0104']);
  expect((await monthView(batchId,{search:'%'}))!.employees).toEqual([]);
  // The counts describe the whole month, whatever the filter.
  expect((await monthView(batchId,{source:'import'}))!.counts).toEqual({system:2,imported:2,pending:0});

  // 3 — closing the AIHR run closes the month (every run of it is closed).
  await closeBatch(ctx,{batchId});
  expect(await periodStatus(january)).toBe('closed');
  expect((await monthView(batchId))!.employees.filter(row=>row.source==='system').map(row=>row.status)).toEqual(['closed','closed']);
 });

 it('pairs the month view with the list: imports of another cycle and other months stay out',()=>{
  const run=(id:string,extra:Partial<{companyId:string;payPeriod:string;runType:string;cycleRunType:string|null;payrollCycleId:string|null;attemptId:string|null;importCycleName:string|null}>={})=>({
   batchId:id,companyId:'c1',payPeriod:'2026-11',runType:'regular',cycleRunType:'regular',payrollCycleId:null,attemptId:null,importCycleName:null,...extra});
  const runs=[run('native'),run('imp-monthly',{runType:'adjustment',payrollCycleId:'monthly',attemptId:'a1',importCycleName:'Monthly'}),
   run('imp-other-month',{payPeriod:'2026-10',runType:'adjustment',payrollCycleId:'monthly',attemptId:'a4',importCycleName:'Monthly'}),
   run('imp-bonus',{runType:'adjustment',cycleRunType:'bonus',payrollCycleId:'bonus',attemptId:'a2',importCycleName:'Bonus'}),
   run('imp-bonus-2',{runType:'adjustment',cycleRunType:'bonus',payrollCycleId:'bonus',attemptId:'a3',importCycleName:' bonus '})];
  expect(payrollMonthRuns(runs,'native')).toMatchObject({run:{batchId:'native'},imports:[{batchId:'imp-monthly'}]});
  expect(payrollMonthRuns(runs,'native')!.imports).toHaveLength(1);
  expect(payrollMonthRuns(runs,'imp-monthly')).toMatchObject({run:{batchId:'native'},imports:[{batchId:'imp-monthly'}]});
  // No AIHR run of the bonus cycle: its imports combine by company, month, cycle and imported cycle name.
  expect(payrollMonthRuns(runs,'imp-bonus')!.run).toBeNull();
  expect(payrollMonthRuns(runs,'imp-bonus')!.imports.map(r=>r.batchId)).toEqual(['imp-bonus','imp-bonus-2']);
  expect(payrollMonthRuns(runs,'missing')).toBeNull();
 });
});

describe('2c3ed4c6 — Revert down to the employee',()=>{
 it('reverts one imported employee only, needs the acknowledgement once results were used, and then the remainder',async()=>{
  const imported=await importFile('january.csv',rows('0101','5000.00',january),rows('0102','3000.00',january));
  const other=await importFile('february-aina.csv',rows('0101','5100.00',february));
  const {batchId}=await nativeRun(january);
  const before=await grossBy(january),februaryBefore=await grossBy(february);
  expect(Object.keys(before),'fixture: two imported and two processed employees').toHaveLength(4);
  expect(februaryBefore).toEqual({[ids['0101']]:'5100.00'});
  const scope={companyId:b.companyId,period:january,cycleId:await cycleId()};

  // 4 — the review names exactly the chosen employee and month; the AIHR run of the month already used the figures on file.
  const review=await previewPayrollHistoryRevert(ctx,imported.attemptId,{scope:{...scope,employmentIds:[ids['0101']]},reason:'Fictional wrong allowance for Aina'});
  expect(review.attemptId).toBe(imported.attemptId);
  expect(review.count).toBe(1);
  expect(applied(review).map(row=>[row.employmentId,row.period])).toEqual([[ids['0101'],january]]);
  // 7 — the dependency needs the acknowledgement, checked by the service: refused without it, and nothing removed.
  expect(review.acknowledgementRequired).toBe(true);
  await expect(revertPayrollHistoryUpload(ctx,imported.attemptId,review.previewHash)).rejects.toThrow(/already used/);
  await expect(requestPayrollHistoryRevert(ctx,imported.attemptId,review.previewHash)).rejects.toThrow(/already used/);
  expect(await grossBy(january)).toEqual(before);
  await revertPayrollHistoryUpload(ctx,imported.attemptId,review.previewHash,{acknowledgeWarnings:true});

  // Only Aina's imported January is gone; Ben's import, the AIHR payslips and Aina's February are exactly as they were.
  const {[ids['0101']]:_gone,...kept}=before;
  expect(await grossBy(january)).toEqual(kept);
  expect(await grossBy(february)).toEqual(februaryBefore);
  const [event]=await domainEvents(imported.attemptId,PAYROLL_HISTORY_RECORDS_REVERTED);
  expect(event.payload).toMatchObject({scope,employmentIds:[ids['0101']],companyId:b.companyId,period:january,cycleId:scope.cycleId,attemptId:imported.attemptId,
   operation:'remove_batch',reason:'Fictional wrong allowance for Aina'});
  expect(event.actorId).toBe(b.adminUserId);
  // Ben still holds the month for this import: neither the month nor the import reads as reverted.
  expect(await domainEvents(imported.attemptId,PAYROLL_HISTORY_SCOPE_REVERTED)).toEqual([]);
  expect(await wholeReverted(imported.attemptId)).toEqual([]);
  // The import's run is kept, and the row's counts and net pay follow the effective results.
  const [importRun]=await importRuns(imported.attemptId);
  const row=groupPayrollMonthRows(await listBatches(ctx,[b.companyId],[january],undefined,'company'))[0];
  expect(row).toMatchObject({id:batchId,nativeEmployeeCount:2,importEmployeeCount:1,employeeCount:3,importBatchIds:[importRun.id]});
  expect(sen((row.totals as {net:number}).net)).toBe((await effective(january)).reduce((sum,payslip)=>sum+sen(payslip.net),0));

  // 6 — once only: Aina cannot be reverted again from this import, and a System Processed employee never.
  await expect(previewPayrollHistoryRevert(ctx,imported.attemptId,{scope:{...scope,employmentIds:[ids['0101']]},reason:'Fictional twice'})).rejects.toThrow(/no imported result left|already been reverted/);
  await expect(previewPayrollHistoryRevert(ctx,imported.attemptId,{scope:{...scope,employmentIds:[ids['0103']]},reason:'Fictional native'})).rejects.toThrow(/no imported result left/);

  // 6 — the whole import after the partial revert reverts the remainder (Ben), and only once.
  const rest=await previewPayrollHistoryRevert(ctx,imported.attemptId);
  expect(applied(rest).map(r=>[r.employmentId,r.period])).toEqual([[ids['0102'],january]]);
  await revertPayrollHistoryUpload(ctx,imported.attemptId,rest.previewHash,{acknowledgeWarnings:true});
  expect(Object.keys(await grossBy(january)).sort()).toEqual([ids['0103'],ids['0104']].sort());
  expect(await grossBy(february)).toEqual(februaryBefore);
  expect(await wholeReverted(imported.attemptId)).toHaveLength(1);
  // Nothing is reverted twice: the month and its employees are refused (above, and here), and the whole-import Revert
  // reviews again as a retry with nothing left to remove (its existing idempotent contract, test/payroll-history-revisions).
  await expect(previewPayrollHistoryRevert(ctx,imported.attemptId,{scope,reason:'Fictional month again'})).rejects.toThrow(/already been reverted/);
  expect((await previewPayrollHistoryRevert(ctx,imported.attemptId)).count).toBe(0);
  expect(Object.keys(await grossBy(january)).sort()).toEqual([ids['0103'],ids['0104']].sort());
  // The import's run is never deleted; the other file is untouched.
  expect(await importRuns(imported.attemptId)).toHaveLength(1);
  expect(await wholeReverted(other.attemptId)).toEqual([]);
 });

 it('reverts one November employee, then the rest of November, and leaves October of the same file intact',async()=>{
  const both=await importFile('october-november.csv',rows('0101','5000.00',october),rows('0102','3000.00',october),rows('0101','5100.00',november),rows('0102','3100.00',november));
  const scope={companyId:b.companyId,period:november,cycleId:await cycleId()};
  const october0=await grossBy(october);
  expect(october0).toEqual({[ids['0101']]:'5000.00',[ids['0102']]:'3000.00'});

  const one=await previewPayrollHistoryRevert(ctx,both.attemptId,{scope:{...scope,employmentIds:[ids['0101']]},reason:'Fictional November Aina'});
  expect(applied(one).map(r=>[r.employmentId,r.period])).toEqual([[ids['0101'],november]]);
  // Nothing was produced from these months yet: no acknowledgement is asked for.
  expect(one.acknowledgementRequired).toBe(false);
  await revertPayrollHistoryUpload(ctx,both.attemptId,one.previewHash);
  expect(await grossBy(november)).toEqual({[ids['0102']]:'3100.00'});
  expect(await grossBy(october)).toEqual(october0);

  // The rest of November (the month's own Revert) takes Ben's November only.
  const month=await previewPayrollHistoryRevert(ctx,both.attemptId,{scope,reason:'Fictional November file was wrong'});
  expect(applied(month).map(r=>[r.employmentId,r.period])).toEqual([[ids['0102'],november]]);
  await revertPayrollHistoryUpload(ctx,both.attemptId,month.previewHash);
  expect(await grossBy(november)).toEqual({});
  expect(await grossBy(october)).toEqual(october0);
  expect((await domainEvents(both.attemptId,PAYROLL_HISTORY_SCOPE_REVERTED)).map(event=>(event.payload as {scope:unknown}).scope)).toEqual([scope]);
  // October is still held, so the import is not reverted as a whole, and November is not reverted twice.
  expect(await wholeReverted(both.attemptId)).toEqual([]);
  await expect(previewPayrollHistoryRevert(ctx,both.attemptId,{scope,reason:'Fictional again'})).rejects.toThrow(/already been reverted/);
  // The original import records are kept for the audit: both months of both employees.
  const records=await owner.db.select().from(schema.payrollHistoryImportRecord).where(eq(schema.payrollHistoryImportRecord.tenantId,b.tenantId));
  expect(records.map(r=>r.period).sort()).toEqual([october,october,november,november]);
 });

 it('asks for the acknowledgement when a statutory report exists, and marks a later processed run Reprocess Required',async()=>{
  const imported=await importFile('january.csv',rows('0101','5000.00',january),rows('0102','3000.00',january));
  const stamp=(imported.plan.rows[0].values?.statutory as {importedTaxBasis?:{state:string;missing:string[]}}|undefined)?.importedTaxBasis;
  expect(stamp?.state,'fixture: the import\'s tax projection is ready '+JSON.stringify(stamp?.missing??[])).toBe('ready');
  const scope={companyId:b.companyId,period:january,cycleId:await cycleId()};
  // A statutory report of a later month of the year was generated; no AIHR run exists yet.
  await owner.db.insert(schema.statutoryReport).values({tenantId:b.tenantId,companyId:b.companyId,jurisdiction:'MY',reportType:'my.cp39',periodKind:'month',
   periodKey:`${readyYear}-03`,status:'draft',statutoryVersion:MY_STATUTORY_VERSION,rowCount:1,generatedBy:b.adminUserId});
  const ben=await previewPayrollHistoryRevert(ctx,imported.attemptId,{scope:{...scope,employmentIds:[ids['0102']]},reason:'Fictional Ben after the report'});
  expect(ben.acknowledgementRequired).toBe(true);
  expect(applied(ben)[0].warnings?.join(' ')).toMatch(/statutory return or report/);
  await expect(revertPayrollHistoryUpload(ctx,imported.attemptId,ben.previewHash)).rejects.toThrow(/already used/);
  expect(await grossBy(january)).toEqual({[ids['0101']]:'5000.00',[ids['0102']]:'3000.00'});
  await revertPayrollHistoryUpload(ctx,imported.attemptId,ben.previewHash,{acknowledgeWarnings:true});
  expect(await grossBy(january)).toEqual({[ids['0101']]:'5000.00'});

  // February processed in AIHR for everyone, worked out with Aina's imported January.
  const {batchId}=await nativeRun(february);
  expect((await nativeSlips(batchId)).map(row=>row.employmentId).sort(),'fixture: February paid all four').toEqual(Object.values(ids).sort());
  const aina=await previewPayrollHistoryRevert(ctx,imported.attemptId,{scope:{...scope,employmentIds:[ids['0101']]},reason:'Fictional Aina after February'});
  expect(aina.acknowledgementRequired).toBe(true);
  await expect(revertPayrollHistoryUpload(ctx,imported.attemptId,aina.previewHash)).rejects.toThrow(/already used/);
  const [untouched]=await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id,batchId));
  expect(untouched.needsRecalcAt).toBeNull();
  await revertPayrollHistoryUpload(ctx,imported.attemptId,aina.previewHash,{acknowledgeWarnings:true});
  const [marked]=await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id,batchId));
  expect(marked.needsRecalcAt).not.toBeNull();
  expect(marked.recalcEmploymentIds).toEqual([ids['0101']]);
  // The month view says so.
  const view=await monthView(batchId);
  expect(view!.employees.find(row=>row.employmentId===ids['0101'])!.status).toBe('reprocess_required');
  expect(view!.employees.filter(row=>row.status==='processed').map(row=>row.employeeCode)).toEqual(['0102','0103','0104']);
 });

 it('lets a reverted employee and month be imported again, or processed in AIHR',async()=>{
  const first=await importFile('january.csv',rows('0101','5000.00',january),rows('0102','3000.00',january));
  const scope={companyId:b.companyId,period:january,cycleId:await cycleId()};
  for(const code of ['0101','0102']){
   const review=await previewPayrollHistoryRevert(ctx,first.attemptId,{scope:{...scope,employmentIds:[ids[code]]},reason:`Fictional revert ${code}`});
   await revertPayrollHistoryUpload(ctx,first.attemptId,review.previewHash);
  }
  // Both employees reverted one by one: the month reads as reverted for the import, and the import as a whole.
  expect(await domainEvents(first.attemptId,PAYROLL_HISTORY_SCOPE_REVERTED)).toHaveLength(1);
  expect(await wholeReverted(first.attemptId)).toHaveLength(1);
  expect(await grossBy(january)).toEqual({});
  // 8 — Ben is imported again for January…
  const again=await importWith('replace','january-ben-corrected.csv',rows('0102','3200.00',january));
  expect(await grossBy(january)).toEqual({[ids['0102']]:'3200.00'});
  // …and the new import's Ben can be reverted in turn (the old import's revert of him does not block it).
  const review=await previewPayrollHistoryRevert(ctx,again.attemptId,{scope:{...scope,employmentIds:[ids['0102']]},reason:'Fictional revert of the correction'});
  expect(review.attemptId).toBe(again.attemptId);
  expect(applied(review).map(r=>r.employmentId)).toEqual([ids['0102']]);
  // 8 — Aina, reverted, is processed in AIHR; Ben (imported again) is skipped.
  const {batchId}=await nativeRun(january);
  expect((await nativeSlips(batchId)).map(row=>row.employmentId).sort()).toEqual([ids['0101'],ids['0103'],ids['0104']].sort());
  expect((await listSkippedEmployees(ctx,[batchId])).filter(row=>row.reason==='IMPORTED_HISTORY').map(row=>row.employeeCode)).toEqual(['0102']);
 });

 it('refuses Revert without payroll.history.revert, also as a direct job request, and keeps the view to the company scope',async()=>{
  const imported=await importFile('january.csv',rows('0101','5000.00',january));
  const [importRun]=await importRuns(imported.attemptId);
  const scope={companyId:b.companyId,period:january,cycleId:await cycleId()};
  const review=await previewPayrollHistoryRevert(ctx,imported.attemptId,{scope:{...scope,employmentIds:[ids['0101']]},reason:'Fictional before the denial'});
  expect((await monthView(importRun.id))!.canRevert).toBe(true);
  const jobs=async()=>(await owner.db.select({id:schema.bulkJob.id}).from(schema.bulkJob)).length;
  const jobsBefore=await jobs();
  await owner.db.insert(schema.payrollPermissionGrant).values({tenantId:b.tenantId,companyId:b.companyId,permissionKey:'payroll.history.revert',role:'hr_admin',allowed:false});
  await expect(previewPayrollHistoryRevert(ctx,imported.attemptId,{scope:{...scope,employmentIds:[ids['0101']]},reason:'Fictional denied'})).rejects.toThrow();
  // A direct request with a review taken before the denial (what the screen's server action posts) is refused too.
  await expect(requestPayrollHistoryRevert(ctx,imported.attemptId,review.previewHash,{acknowledgeWarnings:true})).rejects.toThrow();
  await expect(revertPayrollHistoryUpload(ctx,imported.attemptId,review.previewHash,{acknowledgeWarnings:true})).rejects.toThrow();
  expect(await grossBy(january)).toEqual({[ids['0101']]:'5000.00'});
  expect(await domainEvents(imported.attemptId,PAYROLL_HISTORY_RECORDS_REVERTED)).toEqual([]);
  expect(await jobs()).toBe(jobsBefore);
  // The view says so, and is not served outside the caller's company scope.
  expect((await monthView(importRun.id))!.canRevert).toBe(false);
  expect(await monthView(importRun.id,{},[randomUUID()])).toBeNull();
  expect(await payrollMonthView(ctx,[b.companyId],'not-a-uuid',{page:parseKeysetPageQuery({})})).toBeNull();
 });
});

describe('2c3ed4c6 — the one-off reopen step for months closed by imports alone',()=>{
 it('reports, then reopens only import-only closed months, with an audit event each, and finds nothing the second time',async()=>{
  // January closed by its AIHR run; February holding only an import, closed as imports closed months before 2c3ed4c6.
  const {batchId}=await nativeRun(january);await closeBatch(ctx,{batchId});
  const imported=await importFile('february.csv',rows('0101','5000.00',february));
  const [februaryPeriod]=await owner.db.select().from(schema.payPeriod).where(and(eq(schema.payPeriod.companyId,b.companyId),eq(schema.payPeriod.period,february)));
  expect(februaryPeriod.status,'2c3ed4c6: an import leaves the month open').toBe('open');
  await owner.db.update(schema.payPeriod).set({status:'closed'}).where(eq(schema.payPeriod.id,februaryPeriod.id));
  expect([await periodStatus(january),await periodStatus(february)]).toEqual(['closed','closed']);

  const report=await runReopenImportClosedPeriods(URL,{apply:false,tenantIds:[b.tenantId]});
  expect(report.candidates.map(row=>[row.id,row.period,row.importRuns])).toEqual([[februaryPeriod.id,february,1]]);
  expect(report).toMatchObject({apply:false,reopened:0,remainingAfter:1,nativeClosedLeft:1});
  expect(await periodStatus(february)).toBe('closed');
  expect(await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,februaryPeriod.id),eq(schema.domainEvent.eventType,'pay-period.reopened')))).toEqual([]);

  const done=await runReopenImportClosedPeriods(URL,{apply:true,tenantIds:[b.tenantId]});
  expect(done).toMatchObject({apply:true,reopened:1,remainingAfter:0,nativeClosedLeft:1});
  expect([await periodStatus(january),await periodStatus(february)]).toEqual(['closed','open']);
  const events=await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,februaryPeriod.id),eq(schema.domainEvent.eventType,'pay-period.reopened')));
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({tenantId:b.tenantId,aggregateType:'pay-period',actorType:'system'});
  expect(events[0].payload).toMatchObject({companyId:b.companyId,period:february,source:REOPEN_STEP,importRuns:1});
  // The imported run and its figures are untouched.
  expect((await importRuns(imported.attemptId)).map(run=>run.status)).toEqual(['closed']);
  expect(await grossBy(february)).toEqual({[ids['0101']]:'5000.00'});
  expect(await runReopenImportClosedPeriods(URL,{apply:true,tenantIds:[b.tenantId]})).toMatchObject({candidates:[],reopened:0,remainingAfter:0});
  // Reopened, the month can be processed in AIHR for the employees the import did not contain.
  const {batchId:februaryRun}=await nativeRun(february);
  expect((await nativeSlips(februaryRun)).map(row=>row.employmentId).sort()).toEqual([ids['0102'],ids['0103'],ids['0104']].sort());
 });
});
