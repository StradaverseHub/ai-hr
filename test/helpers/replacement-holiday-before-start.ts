/** Board 274894d1 — employees whose schedule or company of an earlier time is not known, and the open cases an earlier build stored for
 * their public holidays before the date from which public holidays move. 04 Oct and 08 Nov 2026 are Sundays. All names are invented. */
import {eq,sql} from 'drizzle-orm';
import {expect} from 'vitest';
import type {SessionContext,Tx} from '../../db/client';
import * as schema from '../../db/schema';
import {setCompensation} from '../../core/comp';
import {checkIn,checkOut} from '../../packs/attendance/service';
import {createBatch,generatePayslips} from '../../packs/payroll/service';
import {entitledCtx,owner,seedBase,setModule,setSetting,type Base} from '../harness';
import {replacementBase,rosteredEmployee,secondCompany,storedCases,storedVersion,weekShift} from './replacement-holiday-fixture';

export const EARLY='2026-10-04',FROM='2026-11-01',AFTER='2026-11-08',NO_SCHEDULE='historical_schedule_policy_unknown',NO_COMPANY='company_coverage_unknown',BEFORE='policy_unconfirmed';
type Company={companyId:string;departmentId:string};
export type EarlierCases={b:Base;ctx:SessionContext;shiftId:string;/** The company employees were in before. */other:Company};
/** An organisation with two companies and the version every organisation has, from 1 November 2026. */
export async function earlierCases():Promise<EarlierCases>{
 const b=await seedBase();await replacementBase(b);const other=await secondCompany(b);
 await setModule(b.tenantId,'attendance','active');await setModule(b.tenantId,'payroll','active');
 await setModule(b.tenantId,'typed_pay_components',null);await setSetting(b.tenantId,'payroll.individual_txn_pay_enabled',false);
 await storedVersion(b,{effectiveFrom:FROM});
 return {b,ctx:await entitledCtx(b),shiftId:await weekShift(b),other};
}
/** Written as it was stored at its time: nobody is queued for it. */
export const asStored=(work:(tx:Tx)=>Promise<unknown>)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role = replica`);await work(tx as unknown as Tx);});
/** In the company `from` until `left`, in the first one from `joined`; nothing says where in between. */
export const transferred=(f:EarlierCases,employmentId:string,left:string,joined=left,from=f.other)=>asStored(async tx=>{
 await tx.update(schema.assignment).set({validFrom:joined}).where(eq(schema.assignment.employmentId,employmentId));
 await tx.insert(schema.assignment).values({tenantId:f.b.tenantId,employmentId,companyId:from.companyId,departmentId:from.departmentId,employmentType:'full_time',validFrom:'2025-01-01',validTo:left});
});
/** Nobody can say what the schedule was: it came from the attendance policy of a company the employee has left since. */
export async function scheduleUnknown(f:EarlierCases,name?:string,from=f.other){
 const {employmentId}=await rosteredEmployee(f.b,{shiftId:f.shiftId,name});await transferred(f,employmentId,'2027-01-01',undefined,from);
 await asStored(tx=>tx.update(schema.employment).set({defaultShiftId:null}).where(eq(schema.employment.id,employmentId)));return employmentId;
}
/** Nobody can say which company the employee was in. */
export const forgetCompany=(employmentId:string)=>asStored(tx=>tx.update(schema.assignment).set({companyId:null}).where(eq(schema.assignment.employmentId,employmentId)));
/** An open case as the check of an earlier build stored it. */
export const leftOpen=(employmentId:string,holiday:{id:string;tenantId:string|null;companyId:string|null;holidayDate:string;name:string},reason:string)=>asStored(tx=>tx.insert(schema.replacementHoliday).values({
 tenantId:holiday.tenantId!,employmentId,companyId:holiday.companyId!,sourceHolidayId:holiday.id,sourceDate:holiday.holidayDate,sourceName:holiday.name,inputDigest:'fixture',status:'review',reason}));
export const brief=async(employmentId:string)=>(await storedCases(employmentId)).map(row=>[row.sourceDate,row.status,row.replacementDate,row.reason]);
/** Every row that holds attendance, leave or pay of the organisation. */
export const records=async(tenantId:string):Promise<Record<string,unknown[]>>=>Object.fromEntries(await Promise.all([['attendance','attendance'],['leave','leave_request'],['ledger','leave_ledger'],['runs','payroll_batch'],['payslips','payslip']].map(async([name,table])=>
 [name,(await owner.client.unsafe(`select to_jsonb(t) as row from ${table} t where t.tenant_id='${tenantId}' order by t.id`)).map(one=>one.row as unknown)] as const)));
/** An employee with a day of attendance on the public holiday, a payslip for its month and approved leave after it. */
export async function recordedEmployee({b,ctx,shiftId}:EarlierCases,name?:string){
 const {employmentId}=await rosteredEmployee(b,{shiftId,name});
 await setCompensation(ctx,{employmentId,basicSalary:2600,monthlyAllowance:0,effectiveFrom:'2025-01-01'});
 await checkIn(ctx,{employmentId,date:EARLY,time:'09:00'});await checkOut(ctx,{employmentId,date:EARLY,time:'18:00'});
 const {batchId}=await createBatch(ctx,{companyId:b.companyId,payPeriod:EARLY.slice(0,7)});await generatePayslips(ctx,{batchId});
 await asStored(tx=>tx.insert(schema.leaveRequest).values({tenantId:b.tenantId,employmentId,leaveTypeId:b.annualLeaveTypeId,startDate:'2026-10-05',endDate:'2026-10-06',days:'2',status:'approved'}));
 const stored=await records(b.tenantId);expect([stored.attendance.length,stored.leave.length,stored.runs.length,stored.payslips.length]).toEqual([1,1,1,1]);
 return employmentId;
}
