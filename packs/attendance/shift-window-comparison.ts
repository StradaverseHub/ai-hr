/**
 * Board cd72cebb, Stage 1 — one employee's recorded days on a shift, worked out again without that shift's overtime time
 * windows (shift_ot_window). Read-only. The arithmetic is not repeated here: the day is worked out by its own owner twice, with
 * the schedules as they are and with the same schedules minus the windows (core/attendance.ts withoutOtWindows).
 *
 *  - a day a Schedule Group's own overtime setting works out: canonicalOvertimeInputTx and the duration contract its recorded
 *    calculation came from. Recorded = that calculation's minutes.
 *  - every other day: recomputeDayFigures, the owner of Recalculate attendance. Recorded = attendance.ot_minutes, what payroll
 *    read. An approved request keeps the approver's figure unless the windows change what that figure was worked out from.
 *
 * A day is the same only when today's settings still give the recorded minutes and leaving the windows out changes nothing. A
 * day that paid no overtime and that neither way can work out is not compared, and says why; it is never "the same".
 * Windows are read on working days only (deriveAttendance, attendancePolicySchedulePlacement); the caller leaves out the rest.
 * Same shape as the check for overtime rules in board item 94b2edd0, which compares another setting on its own branch.
 */
import {randomUUID} from 'node:crypto';
import {and,eq,inArray,isNotNull} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {attendance,attendanceCorrection,attendanceOvertimeCalculation,attendanceOvertimeSource} from '../../db/schema';
import {newScheduleMemo,recomputeDayFigures,resolveApprovedOt,resolvedScheduleForTx,withoutOtWindows,type ScheduleMemo} from '../../core/attendance';
import {isAttendanceTrace} from '../../core/attendance-trace';
import {OvertimePatternError} from '../../lib/overtime-pattern-model';
import type {ShiftWindowDay,ShiftWindowNotComparedReason} from '../../lib/shift-ot-window-retirement';
import {canonicalOvertimeInputTx} from './overtime-input';
import {OvertimeOwnerError} from './overtime-patterns';
import {attendancePolicyStoredPartCount} from './policy-count-attribution';
import {attendancePolicyIndependentSource} from './policy-duration-replay';
import {attendancePolicyFinancialDurationContract} from './policy-financial-contract';
import {recordedAttendanceGroupPolicyTx} from './policy-selection';

/** `parts`: which date and kind of day the minutes fall on, for a day worked out by a Schedule Group's own setting. */
type Figure={minutes:number;parts:string};
type Day={employmentId:string;date:string};

/** The owners refuse one day with their own error or a plain Error. A database, connection or programming failure is a
 * subclass or carries a code: it is not a figure and stops the check. */
const refusesDay=(error:unknown)=>error instanceof OvertimeOwnerError?error.code==='unavailable'
 :error instanceof OvertimePatternError||error instanceof Error&&error.constructor===Error&&!('code' in error)&&error.cause===undefined;
async function orNull<T>(work:()=>Promise<T>):Promise<T|null>{
 try{return await work();}catch(error){if(refusesDay(error))return null;throw error;}
}

/** Null: the setting in force cannot work the day out (unfinished clocking, undecided request, changed schedule). */
const policyFigureTx=(tx:Tx,ctx:SessionContext,day:Day,sourceId:string,schedules:ScheduleMemo):Promise<Figure|null>=>orNull(async()=>{
 const snapshot=await canonicalOvertimeInputTx(tx,ctx,{...day,schedules}),independent=attendancePolicyIndependentSource(snapshot),policy=snapshot.attendanceGroupPolicy;
 if(!independent||!policy)return null;
 const contract=attendancePolicyFinancialDurationContract({tenantId:ctx.tenantId,companyId:policy.companyId,employmentId:day.employmentId,
  sourceId,calculationId:randomUUID(),date:day.date},independent);
 if(contract.state==='none')return {minutes:0,parts:''};
 if(contract.state!=='prepared')return null;
 return {minutes:contract.minutes,parts:contract.parts.map(part=>[part.calendarDate,part.dayClass,part.moneyDay,attendancePolicyStoredPartCount(part)].join(':')).join('|')};
});
/** Null as above, or a Schedule Group setting now works the day out and did not when it was recorded. */
const measuredTx=(tx:Tx,ctx:SessionContext,day:Day&{checkInAt:string;checkOutAt:string},schedules:ScheduleMemo):Promise<Figure|null>=>orNull(async()=>{
 const figures=await recomputeDayFigures(tx,ctx,{...day,schedules});
 return figures.clockPolicyReview||figures.columns.otMinutes===null?null:{minutes:figures.columns.otMinutes,parts:''};
});

/** One verdict from the three figures. `today`: with the windows, by the settings that apply now. `unknown`: why neither way
 * could work the day out, when nothing was paid for it either. */
function verdict(date:string,recorded:number,today:Figure|null,without:Figure|null,unknown:ShiftWindowNotComparedReason):ShiftWindowDay{
 if(!without)return {date,recorded,without:null,reason:today?'notRecalculated':recorded>0?'dayChanged':unknown};
 if(today?today.minutes!==recorded:recorded>0)return {date,recorded,without:without.minutes,reason:'dayChanged'};
 return {date,recorded,without:without.minutes,...(today&&today.minutes===without.minutes&&today.parts!==without.parts?{reason:'otherDay' as const}:{})};
}

/** The employee's days that were recorded on the shift, in date order. Dates recorded on another shift are left out. */
export async function compareShiftWindowDaysTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;shiftId:string;dates:readonly string[]}):Promise<ShiftWindowDay[]>{
 const dates=[...new Set(p.dates)].sort();if(!dates.length)return [];
 const s=attendanceOvertimeSource,c=attendanceOvertimeCalculation,r=attendanceCorrection;
 const stored=await tx.select({date:attendance.attendanceDate,checkInAt:attendance.checkInAt,checkOutAt:attendance.checkOutAt,otMinutes:attendance.otMinutes,
  trace:attendance.calcTrace,attested:attendance.attestedWorkCorrectionId}).from(attendance)
  .where(and(eq(attendance.tenantId,ctx.tenantId),eq(attendance.employmentId,p.employmentId),inArray(attendance.attendanceDate,dates))).orderBy(attendance.attendanceDate);
 const calculations=new Map((await tx.select({date:s.attendanceDate,sourceId:s.id,outcome:c.durationOutcome,numerator:c.payableNumerator,denominator:c.payableDenominator})
  .from(s).leftJoin(c,and(eq(c.id,s.currentCalculationId),eq(c.tenantId,ctx.tenantId)))
  .where(and(eq(s.tenantId,ctx.tenantId),eq(s.employmentId,p.employmentId),inArray(s.attendanceDate,dates)))).map(row=>[row.date,row]));
 const approvals=new Map((await tx.select({date:r.attendanceDate,requested:r.requestedOtMinutes,method:r.otApprovalMethod}).from(r)
  .where(and(eq(r.tenantId,ctx.tenantId),eq(r.employmentId,p.employmentId),inArray(r.attendanceDate,dates),eq(r.status,'approved'),isNotNull(r.approvedOtMinutes)))
  .orderBy(r.decidedAt)).map(row=>[row.date,row]));
 const undecided=new Set((await tx.select({date:r.attendanceDate}).from(r).where(and(eq(r.tenantId,ctx.tenantId),eq(r.employmentId,p.employmentId),
  inArray(r.attendanceDate,dates),eq(r.status,'pending'),isNotNull(r.requestedOtMinutes)))).map(row=>row.date));
 const schedules=await newScheduleMemo(tx,{employmentIds:[p.employmentId],from:dates[0],to:dates[dates.length-1]});
 const days:ShiftWindowDay[]=[];
 for(const row of stored){
  const {date}=row,day={employmentId:p.employmentId,date},trace=isAttendanceTrace(row.trace)?row.trace:null,recordedShift=trace?.schedule.shiftId;
  if(recordedShift!==undefined&&recordedShift!==p.shiftId)continue;
  const onShift=(await resolvedScheduleForTx(tx,p.employmentId,date,schedules)).displayShiftId===p.shiftId;
  // Without a recorded shift the schedule owner says which it was; with one, a different answer now is a changed day.
  if(recordedShift===undefined&&!onShift)continue;
  const selection=await recordedAttendanceGroupPolicyTx(tx,ctx,day),calculation=calculations.get(date);
  const recorded=selection.state!=='policy'?row.otMinutes??0
   :calculation?.outcome==='ready'&&calculation.numerator!==null&&calculation.denominator!==null?Math.round(Number(calculation.numerator)/Number(calculation.denominator)):0;
  if(!onShift||selection.state==='unavailable'){days.push({date,recorded,without:null,reason:'dayChanged'});continue;}
  // A day HR attested has no clocking to finish.
  const unfinished=row.attested===null&&(row.checkInAt===null||row.checkOutAt===null);
  const unknown:ShiftWindowNotComparedReason=unfinished?'unfinishedClocking':undecided.has(date)?'undecidedRequest':'notWorkedOut';
  // After the schedule above is read: the copy leaves the windows out and shares everything else.
  const without=withoutOtWindows(schedules,p.shiftId);
  if(selection.state==='policy'){
   const sourceId=calculation?.sourceId??randomUUID();
   days.push(verdict(date,recorded,await policyFigureTx(tx,ctx,day,sourceId,schedules),await policyFigureTx(tx,ctx,day,sourceId,without),unknown));
   continue;
  }
  // Without both clockings no overtime can be worked out: what was recorded came from a request or an attestation, not a window.
  if(row.checkInAt===null||row.checkOutAt===null){days.push(unfinished&&recorded===0?{date,recorded,without:null,reason:unknown}:{date,recorded,without:recorded});continue;}
  const clocks={...day,checkInAt:row.checkInAt,checkOutAt:row.checkOutAt},today=await measuredTx(tx,ctx,clocks,schedules),proposed=await measuredTx(tx,ctx,clocks,without);
  const approval=approvals.get(date);
  if(!approval){days.push(verdict(date,recorded,today,proposed,unknown));continue;}
  // The approver's figure stands while the windows do not touch what it was worked out from.
  if(today&&proposed&&today.minutes===proposed.minutes){days.push({date,recorded,without:recorded});continue;}
  const decided=(figure:Figure|null)=>figure&&approval.requested!==null&&approval.method?{minutes:resolveApprovedOt(approval.requested,figure.minutes,approval.method),parts:''}:null;
  days.push(verdict(date,recorded,decided(today),decided(proposed),unknown));
 }
 return days;
}
