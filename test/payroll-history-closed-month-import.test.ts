/**
 * Board 6a93d02e — Import Payroll History over a month whose run is CLOSED in Payroll.
 *
 * The closed run's payslip is kept exactly as issued (adopted into history; the run register, its header and the
 * employee still see it), the imported figures become the effective month for year-to-date, tax and EA, confirming
 * needs a reason and an acknowledgement (server-enforced), the closed run carries a read-only notice, later processed
 * runs of the same year are marked for reprocessing (closed runs never), and a revert restores the issued payslip.
 * All data is fictional.
 */
import {afterAll,beforeEach,describe,expect,it} from 'vitest';
import {and,eq} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {hireEmployee,terminateEmployment} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {createBatch,generatePayslips,closeBatch,batchHeader,myPayslipDetail} from '../core/payroll';
import {previewPayrollHistoryUpload,confirmPayrollHistoryUpload,previewPayrollHistoryRevert,revertPayrollHistoryUpload,listClosedRunHistoryChanges} from '../core/payroll-history-revisions';
import {nativePayrollPayslip} from '../core/payroll-history-native-baseline';
import {requestPayrollHistoryConfirm,payrollHistoryJobHandler} from '../core/payroll-history-job';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {historyItemCounts} from '../lib/payroll-history-revisions';
import {toCsv} from '../lib/csv';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,setSetting,type Base} from './harness';

let b:Base,ctx:SessionContext,employee:SessionContext,employmentId:string,batchId:string;
const year=Number(todayInKualaLumpur().slice(0,4))-2,period=`${year}-01`;
const physical=()=>withTenant(ctx,tx=>tx.select().from(nativePayrollPayslip).where(eq(nativePayrollPayslip.batchId,batchId)));
const effective=()=>withTenant(ctx,tx=>tx.select().from(s.payslip).where(eq(s.payslip.employmentId,employmentId)));
const effectiveIn=(month:string)=>withTenant(ctx,tx=>tx.select({gross:s.payslip.grossPay}).from(s.payslip).innerJoin(s.payrollBatch,eq(s.payrollBatch.id,s.payslip.batchId)).where(and(eq(s.payslip.employmentId,employmentId),eq(s.payrollBatch.payPeriod,month))));
const statutoryZero=(targetPeriod:string)=>['EEEPF','EESOCSO','EEEIS','PCB'].map(code=>['N001',targetPeriod,'ME',code,'CLOSED','0.00']);
async function upload(rows:string[][],mode:'replace'|'update_listed'='replace'){
 const preview=await previewPayrollHistoryUpload(ctx,{name:'fictional-closed-history.csv',content:Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS),...rows])),maintenance:{version:1,mode,reason:'Correct fictional closed-month figures'}});
 return preview;
}
const confirm=(preview:Awaited<ReturnType<typeof upload>>,closedMonths?:{acknowledged:boolean;reason:string})=>confirmPayrollHistoryUpload(ctx,{attemptId:preview.attemptId,previewHash:preview.plan.previewHash,confirmReplacement:true,...(closedMonths?{closedMonths}:{})});
const ack={acknowledged:true,reason:'Correct January allowances migrated from the old system'};

beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'payroll','active');await setSetting(b.tenantId,'payroll.reset_enabled',true);ctx=await entitledCtx(b);
 await owner.db.update(s.company).set({companyLabel:'CLOSED'}).where(eq(s.company.id,b.companyId));await seedPayrollCycleCatalog(ctx,b.companyId);
 await owner.db.insert(s.payComponent).values({tenantId:b.tenantId,code:'BASIC',name:'Basic salary',kind:'allowance',displayCategory:'basic'});
 const hire=await hireEmployee(ctx,{person:{fullName:'Fictional closed-month employee',primaryEmail:'closed@fixture.invalid'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',employeeCode:'N001',hiredOn:`${year-1}-01-01`});employmentId=hire.employmentId;
 await setCompensation(ctx,{employmentId,basicSalary:4000,effectiveFrom:`${year-1}-01-01`});await setStatutoryProfileMY(ctx,{personId:hire.personId,icNumber:'850202025555',taxCategory:1,numChildren:0});
 const userId=await createAppUser(b.tenantId,hire.personId,'employee');employee={...await entitledCtx(b,['employee']),userId,personId:hire.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 batchId=(await createBatch(ctx,{companyId:b.companyId,payPeriod:period})).batchId;await generatePayslips(ctx,{batchId});await closeBatch(ctx,{batchId});
});
afterAll(closeAll);

describe('Import Payroll History over a closed month (board 6a93d02e)',()=>{
 it('accepts the closed month, keeps the issued payslip on the run and makes the import the effective month',async()=>{
  const [issued]=await physical(),[closedRun]=await owner.db.select().from(s.payrollBatch).where(eq(s.payrollBatch.id,batchId));
  expect(closedRun.status).toBe('closed');expect(issued.grossPay).toBe('4000.00');
  const preview=await upload([['N001',period,'ME','BASIC','CLOSED','6000.00'],...statutoryZero(period)]);
  expect(preview.plan.counts.invalid,JSON.stringify(preview.plan.rows.map(row=>row.reasons))).toBe(0);
  const [row]=preview.plan.rows;
  expect(row.operation).toBe('replace');expect(row.closedTarget?.batchId).toBe(batchId);expect(row.closedTarget?.closedOn).toBe(todayInKualaLumpur(closedRun.closedAt!));
  expect(row.warnings?.[0]).toContain('Closed in Payroll on');expect(row.reasons).toEqual([]);
  expect(historyItemCounts(preview.plan.rows).updated).toBeGreaterThan(0);

  // Server-enforced: no acknowledgement, a blank reason or an unticked box is refused and nothing is written.
  await expect(confirm(preview)).rejects.toThrow(/closed in Payroll/);
  await expect(confirm(preview,{acknowledged:true,reason:'   '})).rejects.toThrow(/closed in Payroll/);
  await expect(confirm(preview,{acknowledged:false,reason:ack.reason})).rejects.toThrow(/closed in Payroll/);
  expect((await effective()).map(p=>p.id)).toEqual([issued.id]);

  const result=await confirm(preview,ack);expect(result.alreadyCommitted).toBe(false);
  // The imported month is the effective record (year-to-date, tax and EA read it); the issued payslip is not.
  expect((await effective()).map(p=>p.grossPay)).toEqual(['6000.00']);
  // The closed run is untouched and still shows the payslip as issued, in its register and its header.
  const [after]=await owner.db.select().from(s.payrollBatch).where(eq(s.payrollBatch.id,batchId));
  expect(after.status).toBe('closed');expect(after.closedAt).toEqual(closedRun.closedAt);expect(after.needsRecalcAt).toBeNull();expect(after.totals).toEqual(closedRun.totals);
  expect(await physical()).toEqual([issued]);
  expect((await batchHeader(ctx,batchId))?.batch.totals).toEqual(closedRun.totals);
  expect((await owner.db.select().from(s.payslip).where(eq(s.payslip.id,issued.id)))[0].grossPay).toBe('4000.00');
  // The employee still opens the payslip as issued.
  expect((await myPayslipDetail(employee,issued.id))?.basic).toBe(issued.basicSalary);
  // Read-only notice on the run, and the reason in the import's audit.
  expect(await listClosedRunHistoryChanges(ctx,batchId)).toEqual([expect.objectContaining({attemptId:preview.attemptId,count:1,reverted:false})]);
  const [confirmed]=await owner.db.select().from(s.payrollHistoryImportEvent).where(and(eq(s.payrollHistoryImportEvent.attemptId,preview.attemptId),eq(s.payrollHistoryImportEvent.kind,'confirmed')));
  expect(confirmed.detail).toMatchObject({closedMonths:{reason:ack.reason,runs:[{batchId,period,employmentIds:[employmentId]}]}});
  // The same file again changes nothing.
  const again=await upload([['N001',period,'ME','BASIC','CLOSED','6000.00'],...statutoryZero(period)]);
  const differs=(a:unknown,b:unknown,path=''):string[]=>{if(JSON.stringify(a)===JSON.stringify(b))return[];if(a&&b&&typeof a==='object'&&typeof b==='object')return[...new Set([...Object.keys(a),...Object.keys(b)])].flatMap(k=>differs((a as Record<string,unknown>)[k],(b as Record<string,unknown>)[k],path+'.'+k));return[path+': '+JSON.stringify(a)+' -> '+JSON.stringify(b)];};
  expect(again.plan.counts,JSON.stringify(again.plan.rows.map(r=>({op:r.operation,items:r.itemChanges?.map(i=>i.code+':'+i.operation),diff:differs(r.beforeValues,r.values).slice(0,20)})))).toMatchObject({replaced:0,invalid:0});
 });

 it('treats a later import of the same closed month as a closed-month change, in Update listed Pay Item totals too',async()=>{
  await confirm(await upload([['N001',period,'ME','BASIC','CLOSED','6000.00'],...statutoryZero(period)]),ack);
  const listed=await upload([['N001',period,'ME','BASIC','CLOSED','6500.00']],'update_listed');
  expect(listed.plan.counts.invalid,JSON.stringify(listed.plan.rows.map(row=>row.reasons))).toBe(0);
  const [row]=listed.plan.rows;expect(row.closedTarget?.batchId).toBe(batchId);
  expect(row.itemChanges?.find(item=>item.code==='BASIC')).toMatchObject({before:'6000.00',after:'6500.00',operation:'change'});
  expect(row.itemChanges?.filter(item=>item.code!=='BASIC').every(item=>item.operation==='keep')).toBe(true);
  await expect(confirm(listed)).rejects.toThrow(/closed in Payroll/);
  await confirm(listed,{acknowledged:true,reason:'Second fictional correction'});
  expect((await effective()).map(p=>p.grossPay)).toEqual(['6500.00']);
  expect(await listClosedRunHistoryChanges(ctx,batchId)).toHaveLength(2);
 });

 it('marks a later processed run of the same year for reprocessing and never the closed run',async()=>{
  const february=(await createBatch(ctx,{companyId:b.companyId,payPeriod:`${year}-02`})).batchId;await generatePayslips(ctx,{batchId:february});
  await confirm(await upload([['N001',period,'ME','BASIC','CLOSED','6000.00'],...statutoryZero(period)]),ack);
  const rows=await owner.db.select({id:s.payrollBatch.id,status:s.payrollBatch.status,at:s.payrollBatch.needsRecalcAt,ids:s.payrollBatch.recalcEmploymentIds}).from(s.payrollBatch).where(eq(s.payrollBatch.companyId,b.companyId));
  const feb=rows.find(row=>row.id===february)!,jan=rows.find(row=>row.id===batchId)!;
  expect(feb.at).not.toBeNull();expect(feb.ids).toEqual([employmentId]);
  expect(jan.status).toBe('closed');expect(jan.at).toBeNull();
 });

 it('reverts an import over a closed month back to the payslip as issued',async()=>{
  const [issued]=await physical(),preview=await upload([['N001',period,'ME','BASIC','CLOSED','6000.00'],...statutoryZero(period)]);await confirm(preview,ack);
  const review=await previewPayrollHistoryRevert(ctx,preview.attemptId);await revertPayrollHistoryUpload(ctx,preview.attemptId,review.previewHash,{acknowledgeWarnings:true});
  expect((await effective()).map(p=>[p.id,p.grossPay])).toEqual([[issued.id,'4000.00']]);
  expect(await physical()).toEqual([issued]);
  expect(await listClosedRunHistoryChanges(ctx,batchId)).toEqual([expect.objectContaining({attemptId:preview.attemptId,reverted:true})]);
 });

 it('requires the acknowledgement on the screen path (background job) and commits through it',async()=>{
  const february=(await createBatch(ctx,{companyId:b.companyId,payPeriod:`${year}-02`})).batchId;await generatePayslips(ctx,{batchId:february});
  const preview=await upload([['N001',period,'ME','BASIC','CLOSED','6000.00'],...statutoryZero(period)]);
  const input={attemptId:preview.attemptId,previewHash:preview.plan.previewHash,confirmReplacement:true,selectedRecordKeys:preview.plan.rows.map(row=>[row.companyId,row.employmentId,row.period,row.cycleId].join(':'))};
  await expect(requestPayrollHistoryConfirm(ctx,input)).rejects.toThrow(/closed in Payroll/);
  const job=await requestPayrollHistoryConfirm(ctx,{...input,closedMonths:ack});if(!('jobId' in job))throw Error('Expected a staged confirm');
  let state='';for(let n=0;n<100&&state!=='completed'&&state!=='failed';n++){await runBulkJobTick(owner.client,{handlers:[payrollHistoryJobHandler]});[{state}]=await owner.client<{state:string}[]>`select state from public.bulk_job where id=${job.jobId}::uuid`;}
  expect(state).toBe('completed');
  expect((await effectiveIn(period)).map(p=>p.gross)).toEqual(['6000.00']);
  expect(await listClosedRunHistoryChanges(ctx,batchId)).toEqual([expect.objectContaining({attemptId:preview.attemptId,count:1})]);
  // The staged release marks the later processed run exactly as the single transaction does; never the closed run.
  const runs=await owner.db.select({id:s.payrollBatch.id,at:s.payrollBatch.needsRecalcAt}).from(s.payrollBatch).where(eq(s.payrollBatch.companyId,b.companyId));
  expect(runs.find(row=>row.id===february)?.at).not.toBeNull();expect(runs.find(row=>row.id===batchId)?.at).toBeNull();
 });

 it('accepts a terminated employee for a closed month inside their employment',async()=>{
  await terminateEmployment(ctx,{employmentId,terminationDate:`${year}-06-30`,terminationType:'voluntary'});
  const preview=await upload([['N001',period,'ME','BASIC','CLOSED','5000.00'],...statutoryZero(period)]);
  expect(preview.plan.counts.invalid,JSON.stringify(preview.plan.rows.map(row=>row.reasons))).toBe(0);
  expect(preview.plan.rows[0].closedTarget?.batchId).toBe(batchId);
  await confirm(preview,ack);expect((await effective()).map(p=>p.grossPay)).toEqual(['5000.00']);
 });

 it('names the runs when more than one payroll result matches, instead of a general refusal',async()=>{
  const [first]=await owner.db.select().from(s.payrollBatch).where(eq(s.payrollBatch.id,batchId)),[slip]=await owner.db.select().from(s.payslip).where(eq(s.payslip.batchId,batchId));
  const secondId=randomUUID();
  await owner.db.insert(s.payrollBatch).values({...first,id:secondId,runType:'off_cycle',runSeq:2,status:'draft',closedAt:null,releasedAt:null});
  await owner.db.insert(s.payslip).values({...slip,id:randomUUID(),batchId:secondId});
  await owner.db.update(s.payrollBatch).set({status:'processed'}).where(eq(s.payrollBatch.id,secondId));
  const preview=await upload([['N001',period,'ME','BASIC','CLOSED','6000.00'],...statutoryZero(period)]);
  const [row]=preview.plan.rows;expect(row.operation).toBe('invalid');
  expect(row.reasons.join(' ')).toMatch(/This employee has 2 payroll results for .*: Regular run 1 \(no Pay Cycle\), Off-cycle run 2 \(no Pay Cycle\)\. Fill in the Pay Cycle column/);
 });
});
