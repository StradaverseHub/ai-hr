'use server';
import {revalidatePath} from 'next/cache';
import {requireAdmin} from '@/lib/authz';
import {requestPayrollHistoryConfirm,previewPayrollHistoryRevert,requestPayrollHistoryRevert,PayrollHistoryRevisionError} from '@/packs/payroll/service';
import type {PayrollHistoryRevertScope} from '@/lib/payroll-history-maintenance';

/** Confirm starts the background job (core/payroll-history-job.ts) after the same checks; the screen follows the job.
 * An attempt that was already committed reports its result, as before. */
export async function confirmHistoryUploadAction(input:{attemptId:string;previewHash:string;confirmReplacement:boolean;skipReplacements?:boolean;selectedRecordKeys?:string[];acknowledgeWarnings?:boolean;closedMonths?:{acknowledged:boolean;reason:string}}){
 const ctx=await requireAdmin();
 try{
  const started=await requestPayrollHistoryConfirm(ctx,input);
  if('alreadyCommitted' in started){revalidatePath('/payroll');revalidatePath('/payroll/history-import');return {ok:true as const,result:started.result as {skippedReplacements?:number}};}
  return {ok:true as const,jobId:started.jobId};
 }catch(error){
  if(!(error instanceof PayrollHistoryRevisionError))console.error('[history import confirmation]',error);
  return {ok:false as const,error:error instanceof PayrollHistoryRevisionError?error.message:null};
 }
}
/** 02e2e6f6 — the Payroll Process "By Import" row reviews a Revert of one company, period and pay cycle of an import,
 * with the operator's reason; the service re-checks the scope, the permission for that company and once-only. */
export async function previewHistoryRevertAction(id:string,options?:{scope?:PayrollHistoryRevertScope;reason?:string;alsoAttemptIds?:string[]}){
 const ctx=await requireAdmin();try{return {ok:true as const,result:await previewPayrollHistoryRevert(ctx,id,options??{})};}catch(error){if(!(error instanceof PayrollHistoryRevisionError))console.error('[history revert eligibility]',error);return {ok:false as const,error:error instanceof PayrollHistoryRevisionError?error.message:null};}
}
/** Revert starts the background job after the attempt's checks; the log screen follows it and refreshes when done. */
export async function revertHistoryUploadAction(id:string,previewHash:string,options?:{acknowledgeWarnings?:boolean}){
 const ctx=await requireAdmin();
 try{
  // 2c3ed4c6 — the review's acknowledgement is re-checked by the service when the reverted results were already used.
  const started=await requestPayrollHistoryRevert(ctx,id,previewHash,{acknowledgeWarnings:options?.acknowledgeWarnings===true});
  return {ok:true as const,jobId:started.jobId};
 }catch(error){
  if(!(error instanceof PayrollHistoryRevisionError))console.error('[history import revert]',error);
  return {ok:false as const,error:error instanceof PayrollHistoryRevisionError?error.message:null};
 }
}
