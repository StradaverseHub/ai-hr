/** Board 9f9e4adb — which processed or closed payroll a leave decision changes through the Late In, Early Out and Absent
 * deductions that payroll made from attendance. Used by lockPayrollForLeaveChangeTx (core/payroll-leave.ts), which has already
 * proved that the caller may decide the leave and holds the runs.
 *
 * Leave only ever takes away from these deductions. So approving it changes a run where it covers a date the run COUNTED: a
 * processed run is marked for recalculation, and a closed one, which never changes, goes to Payroll's list of leave to follow up
 * (the date was deducted as Absent or late there, and unpaid leave would charge it once more).
 * Cancelling it changes a run where it had REDUCED the minutes of a date, or where the date may now be Absent. Only processed
 * runs are marked: in a closed one nobody was charged for the date, so there is nothing to undo and the cancellation goes on. */
import {sql} from 'drizzle-orm';
import type {Tx} from '../../db/client';
import {attendanceDeductionSettingOn} from '../../lib/attendance-deduction';
import {attendanceDeductionRevisionsTx} from '../attendance/service';
import {cutOffWindowFor,type PayrollPolicyConfig} from '../../core/payroll-policy-config';
import type {LeavePayrollHit} from '../../core/payroll-leave';
import {scheduleGroupLookupTx} from '../../core/schedule-group-controls';

export type LeaveDeductionRun={requestId:string;employmentId:string;batchId:string;status:'processed'|'closed';payPeriod:string;policyConfig:PayrollPolicyConfig|null};
export async function attendanceDeductionLeaveHitsTx(tx:Tx,p:{tenantId:string;cancelled:boolean;runs:readonly LeaveDeductionRun[];datesOf:(requestId:string)=>readonly string[]}):Promise<LeavePayrollHit[]>{
 const runs=p.cancelled?p.runs.filter(row=>row.status==='processed'):p.runs;if(!runs.length)return [];
 const uuids=(ids:readonly string[])=>sql`ARRAY(select jsonb_array_elements_text(${JSON.stringify([...new Set(ids)])}::jsonb))::uuid[]`;
 const rows=await tx.execute(sql`select request_id,batch_id,attendance_cut_off_day,counted_dates,leave_dates
  from app.leave_attendance_deduction_days(${uuids(runs.map(row=>row.requestId))},${uuids(runs.map(row=>row.batchId))})`) as unknown as
  {request_id:string;batch_id:string;attendance_cut_off_day:number|null;counted_dates:string[];leave_dates:string[]}[];
 const known=new Map(rows.map(row=>[`${row.request_id}|${row.batch_id}`,row]));
 const absentOn=p.cancelled?await absentDeductedTx(tx,p.tenantId,runs,p.datesOf):null;
 return runs.flatMap((run):LeavePayrollHit[]=>{
  const row=known.get(`${run.requestId}|${run.batchId}`);if(!row)return [];
  const window=cutOffWindowFor('attendance',run.policyConfig,{attendanceCutOffDay:row.attendance_cut_off_day},run.payPeriod),dates=new Set(p.cancelled?row.leave_dates:row.counted_dates);
  const affected=[...new Set(p.datesOf(run.requestId))].filter(date=>dates.has(date)||absentOn!==null&&date>=window.start&&date<=window.end&&absentOn(run.employmentId,date)).sort();
  return affected.length?[{requestId:run.requestId,employmentId:run.employmentId,batchId:run.batchId,status:run.status,dates:affected}]:[];
 });
}
/** Whether the Schedule Group of a date deducts Absent. A group the caller cannot see counts as one that does. */
async function absentDeductedTx(tx:Tx,tenantId:string,runs:readonly LeaveDeductionRun[],datesOf:(requestId:string)=>readonly string[]):Promise<(employmentId:string,date:string)=>boolean>{
 const revisions=await attendanceDeductionRevisionsTx(tx,{tenantId}),dates=runs.flatMap(row=>datesOf(row.requestId)).sort();
 if(!dates.length||!revisions.some(row=>row.absentComponentId))return ()=>false;
 const groupOn=await scheduleGroupLookupTx(tx,[...new Set(runs.map(row=>row.employmentId))],dates[0],dates.at(-1)!),settingOn=attendanceDeductionSettingOn(revisions);
 return (employmentId,date)=>{const group=groupOn(employmentId,date);return group===null||!!settingOn(group,date)?.absentComponentId;};
}
