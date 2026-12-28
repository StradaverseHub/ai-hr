/** Board 9f9e4adb — the dates behind the Late In / Early Out and Absent lines of Payroll Transaction Entry, for the people who may
 * read the lines. The table's own row security answers only for the companies they run payroll for. No amount. */
import {asc,eq,and} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {attendanceDeductionRevision,payrollAttendanceDeductionDay} from '../../db/schema';
import {rosterUuidSet} from '../../core/roster-write-batches';
import type {AttendanceDeductionKind,AttendanceDeductionLine,AttendanceDeductionMethod,DeductionLeaveSession} from '../../lib/attendance-deduction';

/** By transaction id; a transaction that payroll did not write from attendance is absent. One statement. */
export function attendanceDeductionLines(ctx:SessionContext,txnIds:readonly string[]):Promise<Record<string,AttendanceDeductionLine>>{
 if(!txnIds.length)return Promise.resolve({});
 return withTenant(ctx,async tx=>{
  const day=payrollAttendanceDeductionDay,rows=await tx.select({txnId:day.txnId,kind:day.kind,date:day.attendanceDate,lateIn:day.lateInMinutes,earlyOut:day.earlyOutMinutes,leaveMinutes:day.leaveMinutes,leaveSession:day.leaveSession,
    overtimeOffset:day.overtimeOffsetMinutes,exempted:day.exempted,counted:day.counted,method:attendanceDeductionRevision.minutesMethod})
   .from(day).innerJoin(attendanceDeductionRevision,and(eq(attendanceDeductionRevision.id,day.settingRevisionId),eq(attendanceDeductionRevision.tenantId,day.tenantId)))
   .where(and(eq(day.tenantId,ctx.tenantId),rosterUuidSet(day.txnId,txnIds))).orderBy(asc(day.txnId),asc(day.attendanceDate));
  const out:Record<string,AttendanceDeductionLine>={};
  for(const {txnId,kind,method,leaveSession,...row} of rows)(out[txnId]??={kind:kind as AttendanceDeductionKind,days:[]}).days.push({...row,leaveSession:leaveSession as DeductionLeaveSession|null,
   method:kind==='late_early'?method as AttendanceDeductionMethod|null:null});
  return out;
 });
}
