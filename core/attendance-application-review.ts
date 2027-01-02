/** Read-only request context. Historical missing evidence stays missing; no schedule re-derivation. */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { attendance, assignment, department, businessUnit, position, shift } from '../db/schema';
import { isAttendanceTrace } from './attendance-trace';
import { readOvertimeDeductionFigures } from '../lib/overtime-minute-deduction';
import { recordedAttendanceProgress, type AttendanceProgressWorkflow } from '../lib/attendance-progress';
import type { attendanceWorkflowForTx } from './attendance-workflow';

type Workflow = Awaited<ReturnType<typeof attendanceWorkflowForTx>>;
export async function attendanceProgressTx(tx: Tx, flow: Workflow, status: string) {
  if(status!=='pending'||!flow)return recordedAttendanceProgress(flow,status);
  const rows=await tx.execute(sql`select * from app.attendance_workflow_review_participants(${flow.correctionId}::uuid)`) as unknown as {
    participant_slot:string|null;employment_id:string|null;employee_code:string|null;kind:string;eligible:boolean;acting_mode:'assigned'|'administrator';
  }[];
  const identities=new Map<string,{employeeCode:string|null;eligible:boolean}>();
  for(const row of rows)if(row.employment_id||row.kind==='hr_admin')identities.set(row.employment_id??'hr_admin',{employeeCode:row.employee_code,eligible:row.eligible});
  const progress=recordedAttendanceProgress(flow as AttendanceProgressWorkflow,status,identities);
  if(!rows.length)return {...progress,state:'unresolved' as const,next:[]};
  if(!progress.next.some(actor=>actor.eligible)&&rows.some(row=>row.acting_mode==='administrator'&&row.eligible)){
    progress.next.push({name:'',employeeCode:null,kind:'hr_admin',eligible:true,actingMode:'administrator'});
    progress.state='pending';
  }
  return progress;
}

export async function attendanceApplicationReviewTx(tx: Tx, p: { employmentId: string; date: string }) {
  const [record] = await tx.select({ id: attendance.id, checkInAt: attendance.checkInAt, checkOutAt: attendance.checkOutAt,
    status: attendance.status, dayType: attendance.dayType, workedMinutes: attendance.workedMinutes,
    underMinutes: attendance.underMinutes, otMinutes: attendance.otMinutes, calcTrace: attendance.calcTrace })
    .from(attendance).where(and(eq(attendance.employmentId, p.employmentId), eq(attendance.attendanceDate, p.date))).limit(1);
  const trace = isAttendanceTrace(record?.calcTrace) ? record.calcTrace : null;
  const [shiftReference] = trace?.schedule.shiftId ? await tx.select({ name: shift.name }).from(shift).where(eq(shift.id, trace.schedule.shiftId)).limit(1) : [];
  const assignments = await tx.select({ department: department.name, businessUnit: businessUnit.name, position: position.title })
    .from(assignment).leftJoin(department, eq(department.id, assignment.departmentId)).leftJoin(businessUnit, eq(businessUnit.id, sql`coalesce(${assignment.businessUnitId},${department.businessUnitId})`))
    .leftJoin(position, eq(position.id, assignment.positionId)).where(and(eq(assignment.employmentId, p.employmentId), isNull(assignment.supersededAt), sql`${assignment.validFrom}<=${p.date}::date`, sql`(${assignment.validTo} is null or ${assignment.validTo}>${p.date}::date)`))
    .orderBy(asc(assignment.id)).limit(2);
  // 67038202: the day's overtime mark, only when a break was taken off or considered; every other day returns nothing here.
  const mark = (record?.calcTrace as { overtimePattern?: { minuteDeduction?: unknown } } | null | undefined)?.overtimePattern;
  return { overtimeDeduction: readOvertimeDeductionFigures(mark?.minuteDeduction) ? { actualMinutes: record!.otMinutes, calcTrace: { overtimePattern: mark } } : null, record: record ? { id: record.id, checkInAt: record.checkInAt, checkOutAt: record.checkOutAt, status: record.status, dayType: record.dayType, workedMinutes: record.workedMinutes, underMinutes: record.underMinutes } : null,
    schedule: trace?.schedule ?? null, currentShiftName: shiftReference?.name ?? null, organisation: assignments.length === 1 ? assignments[0] : null };
}
