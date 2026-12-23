/** Native payroll artifact access stays distinct from the effective historical source. No money is calculated here. */
import {and,inArray,sql} from 'drizzle-orm';
import {pgTable,uuid,numeric,jsonb,integer,timestamp,date} from 'drizzle-orm/pg-core';
import type {SessionContext,Tx} from '../db/client';
import {payrollBatch} from '../db/schema';
import type {ImportedPayrollValues} from '../lib/payroll-history-revisions';
import type {DetachedNativeHistoryBaseline,NativeHistorySource,NativeHistoryBaselineProof} from '../lib/payroll-history-native-baseline';
export type {DetachedNativeHistoryBaseline,NativeHistorySource,NativeHistoryBaselineProof} from '../lib/payroll-history-native-baseline';
import {nativeHistoryBaselineValueHash} from '../lib/payroll-history-native-baseline';
export {nativeHistoryBaselineIds,nativeHistoryBaselineValueHash} from '../lib/payroll-history-native-baseline';
/** SQL-owned, scope-checked, automatically updatable view. Use ONLY for a native run's physical artifacts, never YTD. */
const nativePayslipColumns=()=>({
 id:uuid('id').primaryKey().defaultRandom(),tenantId:uuid('tenant_id').notNull(),batchId:uuid('batch_id').notNull(),employmentId:uuid('employment_id').notNull(),
 basicSalary:numeric('basic_salary',{precision:12,scale:2}).notNull(),allowance:numeric('allowance',{precision:12,scale:2}).notNull().default('0'),overtimePay:numeric('overtime_pay',{precision:12,scale:2}).notNull().default('0'),bonus:numeric('bonus',{precision:12,scale:2}).notNull().default('0'),
 daysWorked:numeric('days_worked',{precision:5,scale:2}),coverageFrom:date('coverage_from'),coverageTo:date('coverage_to'),grossPay:numeric('gross_pay',{precision:12,scale:2}).notNull(),statutory:jsonb('statutory').notNull(),otherDeductions:numeric('other_deductions',{precision:12,scale:2}).notNull().default('0'),totalDeductions:numeric('total_deductions',{precision:12,scale:2}).notNull(),netPay:numeric('net_pay',{precision:12,scale:2}).notNull(),employerCost:numeric('employer_cost',{precision:12,scale:2}).notNull(),version:integer('version').notNull().default(1),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
});
export const nativePayrollPayslip=pgTable('payroll_history_native_payslip',nativePayslipColumns());
export const nativePayrollPayslipWrite=pgTable('payroll_history_native_payslip_write',nativePayslipColumns());
/** One set read before planning: SQL fingerprints physical source/status/version using its own JSON encoding. */
export async function nativeHistoryBaselineSourcesTx(tx:Tx,_ctx:SessionContext,payslipIds:readonly string[]):Promise<NativeHistorySource[]>{
 if(!payslipIds.length)return[];
 const rows=await tx.execute<{source:NativeHistorySource}>(sql`select value as source from app.payroll_history_native_sources(array(select jsonb_array_elements_text(${JSON.stringify([...new Set(payslipIds)])}::jsonb)::uuid)) as row(value)`);
 return rows.map(row=>row.source);
}
export async function captureNativeHistoryBaselineTx(tx:Tx,_ctx:SessionContext,input:{attemptId:string;recordId:string;row:DetachedNativeHistoryBaseline;cycleName:string}):Promise<{snapshotId:string;nativeSource:NativeHistoryBaselineProof}>{
 const valueHash=nativeHistoryBaselineValueHash(input.row.values);
 if(valueHash!==input.row.valueHash)throw Error('The retained native baseline value commitment changed. Review a new preview.');
 const [result]=await tx.execute<{result:{snapshotId:string;nativeSource:NativeHistoryBaselineProof}}>(sql`select app.payroll_history_capture_native(${input.attemptId}::uuid,${input.recordId}::uuid,${JSON.stringify(input.row)}::jsonb,${input.cycleName},${valueHash}) result`);return result.result;
}
export async function finalizeNativeHistoryBaselinesTx(tx:Tx,_ctx:SessionContext,attemptId:string):Promise<void>{await tx.execute(sql`select app.payroll_history_finalize_native(${attemptId}::uuid)`);}
/** 22 Dec 2026 — the AIHR run behind a record that kept a copy of an open run's payslip (migration 10400 owns the rule).
 * `returned`: the record's latest revision is a full revert, so that run holds the month again and the copy is evidence.
 * `runId`: the run a full revert returns the employee to now, or null when it cannot hold them (deleted, or closed
 * without a payslip for them), and then the copy becomes the month's figures. `payslipId`/`values`: what the run holds
 * for them now, null when it has no payslip for them that this session can read. */
export type NativeReturn={recordId:string;returned:boolean;runId:string|null;status:string|null;closedAt:Date|null;payslipId:string|null;values:ImportedPayrollValues|null};
/** One set read for the given records (each with the latest revision the caller reads), in a fixed number of statements. */
export async function nativeReturnsTx(tx:Tx,records:readonly {recordId:string;employmentId:string;revisionId:string}[]):Promise<NativeReturn[]>{
 if(!records.length)return[];
 const found=await tx.execute<{revisionId:string;returned:boolean;runId:string|null}>(sql`select revision_id as "revisionId",returned,run_id as "runId"
  from app.payroll_history_native_returns(array(select jsonb_array_elements_text(${JSON.stringify([...new Set(records.map(row=>row.revisionId))])}::jsonb)::uuid))`);
 if(!found.length)return[];
 const answers=new Map(found.map(row=>[row.revisionId,row])),captured=records.filter(row=>answers.has(row.revisionId));
 const runIds=[...new Set(found.map(row=>row.runId).filter((id):id is string=>!!id))];
 const runs=new Map((runIds.length?await tx.select({id:payrollBatch.id,status:payrollBatch.status,closedAt:payrollBatch.closedAt}).from(payrollBatch).where(inArray(payrollBatch.id,runIds)):[]).map(row=>[row.id,row]));
 const slips=new Map((runIds.length?await tx.select().from(nativePayrollPayslip).where(and(inArray(nativePayrollPayslip.batchId,runIds),inArray(nativePayrollPayslip.employmentId,[...new Set(captured.map(row=>row.employmentId))]))):[]).map(row=>[row.batchId+':'+row.employmentId,row]));
 return captured.map(row=>{const answer=answers.get(row.revisionId)!,run=answer.runId?runs.get(answer.runId):undefined,slip=answer.runId?slips.get(answer.runId+':'+row.employmentId):undefined;
  return{recordId:row.recordId,returned:answer.returned,runId:answer.runId,status:run?.status??null,closedAt:run?.closedAt??null,payslipId:slip?.id??null,
   values:slip?{basicSalary:slip.basicSalary,allowance:slip.allowance,overtimePay:slip.overtimePay,bonus:slip.bonus,grossPay:slip.grossPay,statutory:slip.statutory as Record<string,unknown>,otherDeductions:slip.otherDeductions,totalDeductions:slip.totalDeductions,netPay:slip.netPay,employerCost:slip.employerCost}:null};});
}
