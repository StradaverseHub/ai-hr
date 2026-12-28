/** Board 9f9e4adb — the minutes one attended day adds to the Late In / Early Out payroll deduction. Pure: the two rules it applies
 * (latenessMinutes, earlyOutMinutes) are the ones attendance itself was worked out with. */
import {earlyOutMinutes,latenessMinutes} from '../../core/attendance-calc';
import type {AttendanceTraceV1} from '../../core/attendance-trace';
import type {AttendanceDeductionMethod,DeductionLeaveSession} from '../../lib/attendance-deduction';

/** One approved piece of leave on the day, as the Leave owner reports it (ApprovedAllowanceLeavePiece). */
export type DeductionLeavePiece={session:'AM'|'PM'|'hourly'|'full_day';days:number;minutes:number|null};
export type DeductionMinutesDay={
 lateIn:number|null;earlyOut:number|null;
 trace:Pick<AttendanceTraceV1,'lateness'|'earlyOut'|'schedule'|'formulaSchedule'>|null;
 /** null: there is approved leave, but how much of the day it covers cannot be told. */
 leave:readonly DeductionLeavePiece[]|null;
 /** Late minutes already taken from the day's overtime; null when the day's overtime is not settled. */
 overtimeOffset:number|null;
 exempted:boolean;
};
export type DeductionMinutesResult=
 |{state:'counted';counted:number;leaveMinutes:number;leaveSession:DeductionLeaveSession|null;overtimeOffset:number;exempted:boolean}
 |{state:'unknown';reason:'leaveUnknown'|'overtimeUnsettled'};

type Break={from:number;to:number};
const MINUTES_PER_DAY=1440;
const measured=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=0;
const clock=(value:string):number|null=>{const at=/^(\d{2}):(\d{2})/.exec(value);return at?Number(at[1])*60+Number(at[2]):null;};
/** The unpaid breaks of the day as it was recorded: those with a place in the shift, and the minutes that have none (a flexible
 * break, or a shift that says only how long its break is). */
function breaksOf(trace:NonNullable<DeductionMinutesDay['trace']>,startAbs:number,endAbs:number):{placed:Break[];unplaced:number}{
 const recorded=trace.formulaSchedule;
 if(measured(recorded?.flexibleBreakMinutes))return {placed:[],unplaced:recorded.flexibleBreakMinutes};
 const inside=(recorded?.breakPeriods??[]).filter(row=>row.paid!==true&&row.breakType!=='before_shift'&&row.breakType!=='after_shift');
 if(!recorded?.breakPeriods?.length)return {placed:[],unplaced:measured(trace.schedule.breakMinutes)?trace.schedule.breakMinutes:0};
 const placed:Break[]=[];let unplaced=0;
 for(const row of inside){
  if(row.flexible&&measured(row.flexibleMinutes)){unplaced+=row.flexibleMinutes;continue;}
  const start=clock(row.start),end=clock(row.end);if(start===null||end===null)continue;
  const from=start<startAbs?start+MINUTES_PER_DAY:start,to=end<=start?end+(from-start)+MINUTES_PER_DAY:end+(from-start);
  if(from<endAbs&&to>startAbs)placed.push({from,to});
 }
 return {placed:placed.sort((a,b)=>a.from-b.from),unplaced};
}
/** Where `minutes` of working time counted from `from` end. A break is not working time; one that begins exactly where the
 * minutes end is passed too, because the next working minute is after it. */
function afterWorking(from:number,minutes:number,breaks:readonly Break[]):number{
 if(minutes<=0)return from;
 let at=from,left=minutes;
 for(const row of breaks){
  if(row.to<=at)continue;
  const until=Math.max(row.from,at)-at;
  if(left<until)return at+left;
  left-=until;at=row.to;
 }
 return at+left;
}
/** Working minutes between two moments. */
const workingBetween=(from:number,to:number,breaks:readonly Break[])=>
 Math.max(0,to-from-breaks.reduce((sum,row)=>sum+Math.max(0,Math.min(to,row.to)-Math.max(from,row.from)),0));
const mirrored=(breaks:readonly Break[])=>breaks.map(row=>({from:-row.to,to:-row.from})).sort((a,b)=>a.from-b.from);

/**
 * The minutes one attended day adds to the deduction, and what was left out of it. The late and early minutes are the ones
 * attendance recorded, after the Schedule Group's own grace; this only takes away:
 *  - everything, for a day the group exempts;
 *  - minutes that approved leave covers. No minute inside an approved half is counted, as late or as early. A first half moves
 *    the time the employee was due to the end of that half, and a clock-out before then counts as one at that end. A second half
 *    moves the time they could leave to its start, and a first clock-in after then counts as one at that start. The same grace is
 *    applied, once, to what remains; a break inside what remains is part of it, as in the minutes attendance records. Hourly
 *    leave has no place in the day: it covers Late In first and then Early Out, of the two that are deducted. Full day leave
 *    covers the day, and so does half-day leave on a half working day. Never less than zero;
 *  - late minutes that were already taken from the day's overtime.
 * It answers 'unknown', and never a guess, when the leave of the day has no certain length or its overtime is not settled.
 */
export function countDeductionMinutes(day:DeductionMinutesDay,method:AttendanceDeductionMethod):DeductionMinutesResult{
 const takesLate=method!=='early_out',takesEarly=method!=='late_in';
 const rawLate=takesLate&&measured(day.lateIn)?day.lateIn:0,rawEarly=takesEarly&&measured(day.earlyOut)?day.earlyOut:0;
 const counted=(late:number,early:number,offset:number,session:DeductionLeaveSession|null):DeductionMinutesResult=>
  ({state:'counted',counted:late-offset+early,leaveMinutes:rawLate+rawEarly-late-early,leaveSession:late+early<rawLate+rawEarly?session:null,overtimeOffset:offset,exempted:false});
 if(day.exempted)return {state:'counted',counted:0,leaveMinutes:0,leaveSession:null,overtimeOffset:0,exempted:true};
 let late=rawLate,early=rawEarly,session:DeductionLeaveSession|null=null;
 if((late||early)&&day.leave===null)return {state:'unknown',reason:'leaveUnknown'};
 if((late||early)&&day.leave!.length){
  const pieces=day.leave!;session=pieces.length>1?'several':pieces[0].session;
  if(pieces.some(piece=>piece.session==='full_day'))return counted(0,0,0,'full_day');
  const trace=day.trace,startAbs=trace?.lateness?.startAbs??trace?.schedule.startAbs??null,endAbs=trace?.earlyOut?.endAbs??trace?.schedule.endAbs??null;
  if(!trace||startAbs===null||endAbs===null||rawLate>0&&!trace.lateness||rawEarly>0&&!trace.earlyOut)return {state:'unknown',reason:'leaveUnknown'};
  const {placed,unplaced}=breaksOf(trace,startAbs,endAbs),back=mirrored(placed),fullDay=trace.schedule.fullDayNormalMinutes;
  let morning=0,afternoon=0,hours=0;
  for(const piece of pieces){
   if(piece.session==='hourly'){if(!measured(piece.minutes))return {state:'unknown',reason:'leaveUnknown'};hours+=piece.minutes;continue;}
   if(!measured(piece.days)||piece.days>1||!measured(fullDay)||fullDay===0)return {state:'unknown',reason:'leaveUnknown'};
   if(piece.session==='AM')morning+=piece.days*fullDay;else afternoon+=piece.days*fullDay;
  }
  // Half-day leave is measured in full days, as the allowances measure it (core/attendance-shortfall.ts), so on a half working day
  // it is as long as the day itself. There it covers the day like full-day leave: whichever half was taken, nothing in it is late or early.
  const ownMinutes=trace.schedule.normalMinutesOverride??trace.schedule.scheduledMinutes;
  if(measured(ownMinutes)&&ownMinutes>0&&morning+afternoon>=ownMinutes)return counted(0,0,0,session);
  // The minutes hourly leave has left for Early Out once it has covered the time from the start of work to the clock-in.
  const lateHours=rawLate>0?Math.min(hours,workingBetween(startAbs,trace.lateness!.checkInAbs,placed)):0;
  // Where an approved half ends or starts. A clocking inside it is moved there; any other day keeps the clocking it has.
  const morningEnd=morning?afterWorking(startAbs,morning,placed)+unplaced:-Infinity,afternoonStart=afternoon?-afterWorking(-endAbs,afternoon,back)-unplaced:Infinity;
  if(rawLate>0&&(morning||lateHours||trace.lateness!.checkInAbs>afternoonStart)){
   // A break without a place may be taken right after a morning off, so the half day is given it.
   const due=afterWorking(startAbs,morning+lateHours,placed)+(morning?unplaced:0);
   late=Math.min(rawLate,Math.floor(latenessMinutes({checkInAbs:Math.min(trace.lateness!.checkInAbs,afternoonStart),startAbs:due,graceMinutes:trace.lateness!.graceMinutes,includeGrace:trace.lateness!.includeGrace})));
  }
  if(rawEarly>0&&(afternoon||hours-lateHours>0||trace.earlyOut!.checkOutAbs<morningEnd)){
   const free=-afterWorking(-endAbs,afternoon+hours-lateHours,back)-(afternoon?unplaced:0);
   early=Math.min(rawEarly,Math.floor(earlyOutMinutes({checkOutAbs:Math.max(trace.earlyOut!.checkOutAbs,morningEnd),endAbs:free,graceMinutes:trace.earlyOut!.graceMinutes,includeGrace:trace.earlyOut!.includeGrace})));
  }
 }
 if(late>0&&day.overtimeOffset===null)return {state:'unknown',reason:'overtimeUnsettled'};
 return counted(late,early,Math.min(late,late>0?Math.ceil(day.overtimeOffset!):0),session);
}
