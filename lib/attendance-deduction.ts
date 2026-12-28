/** Board 9f9e4adb — Late In, Early Out and Absent payroll deductions from attendance: what the settings, the payroll run and the
 * screens share. Pure and client-safe. packs/attendance/deduction-settings.ts keeps the settings, deduction-minutes.ts counts a
 * day and deduction-days.ts reads the days; packs/payroll/attendance-deduction.ts writes the payroll lines. */
import {formatDmy} from './date-display';

export const ATTENDANCE_DEDUCTION_METHODS=['late_in','early_out','late_in_early_out'] as const;
export type AttendanceDeductionMethod=(typeof ATTENDANCE_DEDUCTION_METHODS)[number];
export const isAttendanceDeductionMethod=(value:unknown):value is AttendanceDeductionMethod=>ATTENDANCE_DEDUCTION_METHODS.includes(value as AttendanceDeductionMethod);
export type AttendanceDeductionKind='late_early'|'absent';
export const ATTENDANCE_DEDUCTION_KINDS=['late_early','absent'] as const satisfies readonly AttendanceDeductionKind[];

/** How a line of Payroll Transaction Entry says that payroll wrote it from attendance: source 'attendance' and one of these as
 * source_ref. The unique index of migration 10890 names the same two values. */
export const ATTENDANCE_LINE_REF:Record<AttendanceDeductionKind,string>={late_early:'deduction:late_early',absent:'deduction:absent'};
export const attendanceLineKind=(row:{source?:string|null;sourceRef?:string|null}):AttendanceDeductionKind|null=>
 row.source!=='attendance'?null:row.sourceRef===ATTENDANCE_LINE_REF.late_early?'late_early':row.sourceRef===ATTENDANCE_LINE_REF.absent?'absent':null;
/** The unit of each kind's quantity. */
export const ATTENDANCE_LINE_UNIT:Record<AttendanceDeductionKind,'minutes'|'days'>={late_early:'minutes',absent:'days'};

/** Why a Pay Item cannot take a deduction. 'noAmount': it cannot work out an amount from what the deduction counts. */
export type AttendanceDeductionItemProblem='notDeduction'|'reserved'|'archived'|'noAmount';

export type AttendanceDeductionSetting={id:string;ruleId:string;ordinal:number;effectiveFrom:string;savedOn:string;
 minutesComponentId:string|null;minutesMethod:AttendanceDeductionMethod|null;absentComponentId:string|null};
/** What a group's saved rows mean, day by day. A save replaces every earlier row that had not started by the day it was made
 * (a scheduled one, or one that starts that same day); of what is left the latest that has started decides. So a day that has
 * passed keeps the setting it had, however often the setting is changed later. */
export function standingDeductionSettings<T extends AttendanceDeductionSetting>(rows:readonly T[]):T[]{
 let standing:T[]=[];
 for(const row of [...rows].sort((a,b)=>a.ordinal-b.ordinal))standing=[...standing.filter(one=>one.effectiveFrom<row.savedOn),row];
 return standing;
}
export function attendanceDeductionSettingOn(rows:readonly AttendanceDeductionSetting[]):(ruleId:string|null,date:string)=>AttendanceDeductionSetting|null{
 const byRule=new Map([...Map.groupBy(rows,row=>row.ruleId)].map(([ruleId,own])=>[ruleId,standingDeductionSettings(own)]));
 return (ruleId,date)=>ruleId===null?null:byRule.get(ruleId)?.findLast(row=>row.effectiveFrom<=date)??null;
}

export type DeductionLeaveSession='AM'|'PM'|'hourly'|'full_day'|'several';
/** One date behind a line, as Payroll Transaction Entry shows it. No amount. */
export type AttendanceDeductionDay={date:string;lateIn:number|null;earlyOut:number|null;leaveMinutes:number;leaveSession:DeductionLeaveSession|null;
 overtimeOffset:number;exempted:boolean;counted:number;method:AttendanceDeductionMethod|null};
/** A line of Payroll Transaction Entry that payroll wrote from attendance, with its dates in order. */
export type AttendanceDeductionLine={kind:AttendanceDeductionKind;days:AttendanceDeductionDay[]};
export type AttendanceDeductionNotCounted={reason:'exempted'|'lateIn'|'earlyOut'|'overtime'|`leave_${DeductionLeaveSession}`;minutes:number};
/** Why the late and early minutes of a date are more than what was counted. What it lists and the counted minutes add up to them. */
export function attendanceDeductionNotCounted(day:AttendanceDeductionDay):AttendanceDeductionNotCounted[]{
 const late=day.lateIn??0,early=day.earlyOut??0;
 const rows:AttendanceDeductionNotCounted[]=day.exempted?[{reason:'exempted',minutes:late+early}]:[
  {reason:'lateIn',minutes:day.method==='early_out'?late:0},{reason:'earlyOut',minutes:day.method==='late_in'?early:0},
  {reason:`leave_${day.leaveSession??'several'}`,minutes:day.leaveMinutes},{reason:'overtime',minutes:day.overtimeOffset}];
 return rows.filter(row=>row.minutes>0);
}

/** Why payroll stops because of these deductions, with what HR needs to correct it. `item` is the Pay Item as "code · name";
 * `employee` is somebody the reader of the run may already see. */
export type AttendanceDeductionRefusal=
 |{reason:'itemUnavailable'|'itemCompany'|'itemFormula'|'itemAmount';employee:string;item:string}
 |{reason:'leaveUnknown'|'overtimeUnsettled';employee:string;date:string}
 |{reason:'leaveHidden';employee:string};
export type AttendanceDeductionRefusalSay=(key:AttendanceDeductionRefusal['reason'],values:Record<string,string>)=>string;
/** One sentence for every place that refuses; `say` is payroll.attendanceDeduction.refusal in the reader's language. */
export function attendanceDeductionRefusalText(refusal:AttendanceDeductionRefusal,say:AttendanceDeductionRefusalSay):string{
 const {reason,...values}=refusal;
 return say(reason,'date' in values?{...values,date:formatDmy(values.date)}:values);
}
const REFUSAL_ENGLISH:Record<AttendanceDeductionRefusal['reason'],(v:Record<string,string>)=>string>={
 itemUnavailable:v=>`The attendance deduction of ${v.employee} is set to ${v.item}, but that pay item is archived or no longer works out an amount. Correct the pay item, or choose another one in Attendance > Settings > Schedule, then process again.`,
 itemCompany:v=>`The attendance deduction of ${v.employee} is set to ${v.item}, but that pay item is not available to this company. Make it available, or choose another one in Attendance > Settings > Schedule, then process again.`,
 itemFormula:v=>`${v.item} could not work out the attendance deduction of ${v.employee}. Check the formula of the pay item and the details it reads, then process again.`,
 itemAmount:v=>`${v.item} works out an amount below zero for the attendance deduction of ${v.employee}. Correct the formula of the pay item, then process again.`,
 leaveUnknown:v=>`The approved leave of ${v.employee} on ${v.date} does not say how much of the day it covers, so the late or early minutes cannot be worked out. Correct the leave or the attendance of that day, then process again.`,
 overtimeUnsettled:v=>`The overtime of ${v.employee} on ${v.date} is not settled, so it is not known how many late minutes were already taken from it. Complete that overtime, then process again.`,
 leaveHidden:v=>`Your access does not include the leave and schedule of ${v.employee}, so the attendance deduction cannot be worked out. Ask somebody with HR access to this company to process this payroll.`,
};
export const attendanceDeductionRefusalMessage=(refusal:AttendanceDeductionRefusal)=>attendanceDeductionRefusalText(refusal,(key,values)=>REFUSAL_ENGLISH[key](values));
/** Payroll cannot work out an attendance deduction. Nothing of the run is kept. */
export class AttendanceDeductionError extends Error{
 constructor(readonly refusal:AttendanceDeductionRefusal,readonly employmentId?:string){super(attendanceDeductionRefusalMessage(refusal));this.name='AttendanceDeductionError';}
}
const text=(value:unknown):value is string=>typeof value==='string';
export function isAttendanceDeductionRefusal(value:unknown):value is AttendanceDeductionRefusal{
 const row=value as Record<string,unknown>|null;if(!row||typeof row!=='object'||!text(row.employee))return false;
 if(row.reason==='leaveHidden')return true;
 if(row.reason==='leaveUnknown'||row.reason==='overtimeUnsettled')return text(row.date)&&/^\d{4}-\d{2}-\d{2}$/.test(row.date);
 return (row.reason==='itemUnavailable'||row.reason==='itemCompany'||row.reason==='itemFormula'||row.reason==='itemAmount')&&text(row.item);
}
/** The refusal a caught payroll error carries, or null. By shape, so the result and job modules need no payroll import. */
export function attendanceDeductionRefusalOf(error:unknown):AttendanceDeductionRefusal|null{
 const refusal=error instanceof Error&&error.name==='AttendanceDeductionError'?(error as {refusal?:unknown}).refusal:null;
 return isAttendanceDeductionRefusal(refusal)?refusal:null;
}
/** D4: a line that payroll writes from attendance is corrected in attendance, never in Payroll Transaction Entry. */
export class AttendanceLineReadOnlyError extends Error{
 constructor(){super('This line comes from attendance and cannot be changed here. Correct the attendance record, then process payroll again.');this.name='AttendanceLineReadOnlyError';}
}
