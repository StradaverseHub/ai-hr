/** Board cd72cebb, Stage 1 — shared setup of the suites about a shift's overtime windows ending: closed pay months, real ticks of
 * the bulk-job worker, and a digest of what the check must leave alone. Dates are counted from today through the HR date owner,
 * because the database accepts an end date in the future of its own clock only. All names are invented. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {expect} from 'vitest';
import type {SessionContext} from '../../db/client';
import * as s from '../../db/schema';
import {runBulkJobTick} from '../../core/bulk-job-worker';
import {BULK_JOB_HANDLERS} from '../../core/bulk-job-handlers';
import {shiftWindowRetirementView,startShiftWindowComparison,type ShiftWindowReport,type ShiftWindowRetirementView} from '../../core/shift-ot-window-retirement';
import {adminCtx,owner,type Base} from '../harness';

/** A group-wide HR administrator, as getSession carries one. */
export const groupAdmin=(b:Base):SessionContext=>({...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]});
/** The pay month `back` calendar months before the month of `today`. */
export const monthBefore=(today:string,back:number)=>new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7))-1-back,1)).toISOString().slice(0,7);
/** A closed run of the month that paid these employees (the run and its payslips only): a regular run made here, or a bonus run, or
 * one that imported payroll history left behind. */
export async function closeMonth(b:Base,period:string,employmentIds:readonly string[],companyId=b.companyId,kind:'regular'|'bonus'|'imported'='regular'):Promise<string>{
 const same=and(eq(s.payPeriod.companyId,companyId),eq(s.payPeriod.period,period));
 const at=(await owner.db.select({id:s.payPeriod.id}).from(s.payPeriod).where(same))[0]??(await owner.db.insert(s.payPeriod).values({tenantId:b.tenantId,companyId,period,status:'closed'}).returning({id:s.payPeriod.id}))[0];
 const [batch]=await owner.db.insert(s.payrollBatch).values({tenantId:b.tenantId,companyId,payPeriodId:at.id,payPeriod:period,batchDate:`${period}-25`,runType:kind==='bonus'?'bonus':'regular',runSeq:kind==='bonus'?2:1,status:'closed',closedAt:new Date()}).returning({id:s.payrollBatch.id});
 if(employmentIds.length)await owner.db.insert(s.payslip).values(employmentIds.map(employmentId=>({tenantId:b.tenantId,batchId:batch.id,employmentId,basicSalary:'5000.00',grossPay:'5000.00',
  netPay:'5000.00',totalDeductions:'0.00',employerCost:'5000.00',statutory:{fixture:'fictional closed run'}})));
 // The import itself is not the subject: only that the run names one. Its row guards are held off for this one statement.
 if(kind==='imported')await owner.client.begin(async tx=>{
  await tx`set local session_replication_role=replica`;
  expect(await tx`update payroll_batch set history_import_attempt_id=${randomUUID()}::uuid where id=${batch.id}::uuid returning id`).toHaveLength(1);
 });
 return batch.id;
}
export async function finishJob(id:string):Promise<{state:string;error:string|null;steps:number}>{
 for(let i=0;i<2_000;i++){
  const [row]=await owner.client<{state:string;error:string|null;steps_total:number}[]>`select state,error,steps_total from bulk_job where id=${id}::uuid`;
  if(['completed','failed','cancelled'].includes(row.state))return {state:row.state,error:row.error,steps:Number(row.steps_total)};
  if(!await runBulkJobTick(owner.client,{handlers:BULK_JOB_HANDLERS}))await new Promise(resolve=>setTimeout(resolve,20));
 }
 throw new Error('The check did not finish');
}
/** Queues the check, runs the real worker, and returns the page's view with the finished report. */
export async function checkShift(ctx:SessionContext,shiftId:string):Promise<{view:ShiftWindowRetirementView;report:ShiftWindowReport;steps:number}>{
 const job=await finishJob((await startShiftWindowComparison(ctx,{shiftId})).jobId);
 expect(job,job.error??'').toMatchObject({state:'completed',error:null});
 const view=await shiftWindowRetirementView(ctx,shiftId);
 if(!view?.check?.report)throw new Error('Expected a finished check');
 return {view,report:view.check.report,steps:job.steps};
}
/** Row count and content of every attendance and pay table the check reads. */
export async function attendanceAndPayDigest():Promise<Record<string,string>>{
 const out:Record<string,string>={};
 for(const table of ['attendance','attendance_punch','attendance_correction','attendance_overtime_source','attendance_overtime_calculation','attendance_overtime_calculation_evidence',
  'attendance_group_policy_revision','payroll_batch','payslip','shift','shift_ot_window']){
  const [row]=await owner.client.unsafe<{n:string;digest:string|null}[]>(`select count(*)::text as n,md5(string_agg(md5(t::text),'' order by md5(t::text))) as digest from ${table} t`);
  out[table]=`${row.n}:${row.digest}`;
 }
 return out;
}
