/** Board 77cc26d7 — what attendance gives to Payroll for one employee, one company and one payroll month: the shape the reader
 * (packs/attendance/pay-results.ts) returns and the totals the list, the file and the daily table show. Pure and client-safe.
 *
 * Every value is plain JSON, and every line carries its own date, Pay Item, quantity or amount, source and posting, so that a
 * closed result can keep the lines and give them back without working anything out again. */
import type {DeductionLeaveSession,AttendanceDeductionMethod} from './attendance-deduction';
import {NO_OVERTIME_MINUTES,addOvertimeMinutes,overtimeMinutesOf,overtimeMinutesText,type OvertimeMinutesText} from './overtime-monthly-limit';

export type AttendancePayPeriod={start:string;end:string};
/** A ringgit figure, hidden from a reader without payroll rights, worked out by Payroll from the quantity, or nothing Payroll pays. */
export type AttendancePayAmount={state:'shown';amount:string}|{state:'hidden'}|{state:'priced_at_payroll'}|{state:'not_paid'};
/** not_sent: HR sends it with a button. at_processing: Payroll reads it when it is processed. sent: a run of `payMonth` has it.
 * sent_unseen: a run has it that this reader may not see, so neither its month nor whether it is closed is said. no_access: only the
 * payroll itself says whether it was sent, and this reader may not see that. Both are for a reader without payroll rights. */
export type AttendancePayPosting={state:'not_sent'}|{state:'at_processing'}|{state:'sent';payMonth:string;final:boolean}|{state:'sent_unseen'}|{state:'no_access'};
export type AttendancePayCategory='overtime'|'allowance'|'shift_premium'|'late_early'|'absent'|'formula';
export const ATTENDANCE_PAY_CATEGORIES=['overtime','allowance','shift_premium','late_early','absent','formula'] as const satisfies readonly AttendancePayCategory[];
export type AttendancePayItem={id:string|null;code:string;name:string};

/** Where a line comes from, by reference: the record and what it says, never a sentence. */
export type AttendancePaySource=
 |{kind:'overtime_pattern';sourceId:string;calculationId:string;approval:'approved'|'notRequired';approvedOn:string|null;pattern:string|null}
 |{kind:'overtime_older';attendanceId:string;approvedOn:string|null}
 |{kind:'allowance';resultId:string;code:string;name:string;days:string[]}
 |{kind:'shift_premium';shift:string;minutes:number}
 |{kind:'late_early';revisionId:string;method:AttendanceDeductionMethod|null;lateIn:number;earlyOut:number;leaveMinutes:number;leaveSession:DeductionLeaveSession|null;overtimeOffset:number;exempted:boolean}
 |{kind:'absent';revisionId:string}
 |{kind:'absent_policy'}
 |{kind:'formula';resultId:string;code:string;name:string};

export type AttendancePayLine={
 key:string;category:AttendancePayCategory;
 /** The attendance date; null for a result of several days (a weekly or monthly allowance), which has its period instead. */
 date:string|null;periodFrom:string;periodTo:string;
 payItem:AttendancePayItem|null;
 /** Why there is no Pay Item: the reader has no payroll rights, Payroll makes one amount of the older overtime of the month, the
  * older overtime has none where Payroll pays by Pay Item, or the Payroll Policy deducts the day from basic pay. */
 payItemState:'known'|'hidden'|'payroll'|'none'|'policy';
 effect:'earning'|'deduction';
 inputType:'quantity'|'amount';quantity:string|null;unit:'minutes'|'hours'|'days'|null;amount:AttendancePayAmount|null;
 /** Shift premium only: the amount before Payroll rounds the employee's total of the period. */
 unrounded?:number;
 source:AttendancePaySource;posting:AttendancePayPosting};

/** Overtime of one date: what it is worth counting, or why it does not count (yet). */
export type AttendancePayOvertimeDay={date:string;kind:'pattern'|'older';minutes:OvertimeMinutesText|null;
 state:'counted'|'waiting'|'rejected'|'ineligible'|'time_off'|'refused';posting:AttendancePayPosting};
/** What attendance recorded on a date, whether or not it is deducted. */
export type AttendancePayRecordedDay={date:string;lateIn:number;earlyOut:number;absent:boolean};
export type AttendancePayRefusal={reason:'leaveUnknown'|'overtimeUnsettled'|'leaveHidden'|'overtimeRefused'|'payHidden';date:string|null};
export type AttendancePayNote=
 |{kind:'hourly'|'daily'|'noSalary'|'deductionsOff'|'attendanceOff'|'allowanceNotCalculated'|'monthlyLimit'|'excluded'|'imported'}
 /** The month was processed and took no older overtime from attendance: the salary is above the overtime wage limit, or an amount was entered by hand. */
 |{kind:'olderOvertimeNotPaid'}
 /** Payroll pays by Pay Item (typed pay items), and older overtime has none: it is not paid. */
 |{kind:'olderOvertimeNoItem'}
 /** The employee left after the cut-off, so the days from `date` belong to a payroll that no longer includes them. */
 |{kind:'leaverAfterPeriod';date:string}
 /** The date was deducted by the payroll of another month or company. */
 |{kind:'chargedEarlier';date:string;payMonth:string}
 /** The closed or processed payroll deducted another number of absent days than attendance shows now. */
 |{kind:'absentDiffers';days:number};

export type AttendancePayResult={
 employmentId:string;companyId:string;payMonth:string;
 /** Each type has its own cut-off. `leave` only where the Payroll Policy deducts absent days: those follow the leave cut-off. */
 periods:{overtime:AttendancePayPeriod;attendance:AttendancePayPeriod;leave:AttendancePayPeriod|null};
 /** The first and the last date of overtime and attendance that this result can hold: inside those periods, the days this company pays and the
  * dates that were asked for. Null where there is none. Its closing status is about these dates. */
 covered:{from:string;to:string}|null;
 amountsVisible:boolean;
 lines:AttendancePayLine[];overtimeDays:AttendancePayOvertimeDay[];recordedDays:AttendancePayRecordedDay[];
 refusals:AttendancePayRefusal[];notes:AttendancePayNote[]};

const sumMinutes=(values:readonly (OvertimeMinutesText|null)[])=>overtimeMinutesText(values.reduce((sum,value)=>{const minutes=value&&overtimeMinutesOf(value);return minutes?addOvertimeMinutes(sum,minutes):sum;},NO_OVERTIME_MINUTES));
const cents=(amount:string)=>Math.round(Number(amount)*100);
const ringgit=(value:number)=>(value/100).toFixed(2);
/** One amount for some lines: hidden as soon as one is, null where there is none. */
const total=(lines:readonly AttendancePayLine[]):AttendancePayAmount|null=>!lines.length?null:lines.some(line=>line.amount?.state==='hidden')?{state:'hidden'}
 :{state:'shown',amount:ringgit(lines.reduce((sum,line)=>sum+(line.amount?.state==='shown'?cents(line.amount.amount):0),0))};

export type AttendancePayTotals={
 /** Approved overtime that counts for pay, and whether part of it is older overtime: one amount that Payroll works out, or not paid. */
 overtime:OvertimeMinutesText;overtimeDays:number;overtimeAtPayroll:boolean;overtimeNotPaid:boolean;
 waiting:OvertimeMinutesText;waitingDays:number;unsentDays:number;
 allowances:AttendancePayAmount|null;
 /** Recorded minutes apart; `deducted` is what the one deduction line counts, null where nothing is deducted. */
 lateIn:number;earlyOut:number;deducted:number|null;
 absentDays:number;absentDeduction:'pay_item'|'policy'|null;absentDeducted:number;
 /** Shift premium, deductions made by an allowance policy, and older formula results. */
 other:{category:'shift_premium'|'allowance'|'formula';code:string;name:string;effect:'earning'|'deduction';amount:AttendancePayAmount}[]};
/** The part of a result that its figures are made of: of a month, or of one date. */
export type AttendancePayFigureFacts=Pick<AttendancePayResult,'lines'|'overtimeDays'|'recordedDays'|'refusals'|'notes'>;
export function attendancePayTotals(result:Pick<AttendancePayResult,'lines'|'overtimeDays'|'recordedDays'>):AttendancePayTotals{
 const of=(category:AttendancePayCategory)=>result.lines.filter(line=>line.category===category);
 const counted=result.overtimeDays.filter(day=>day.state==='counted'),waiting=result.overtimeDays.filter(day=>day.state==='waiting');
 const late=of('late_early'),absent=of('absent'),count=(lines:readonly AttendancePayLine[])=>lines.reduce((sum,line)=>sum+Number(line.quantity??0),0);
 const older=(state:'priced_at_payroll'|'not_paid')=>of('overtime').some(line=>line.source.kind==='overtime_older'&&line.amount?.state===state);
 const premium=of('shift_premium'),other:AttendancePayTotals['other']=[];
 // Payroll rounds the shift premium once, on the total.
 if(premium.length){const item=premium[0].payItem;other.push({category:'shift_premium',code:item?.code??'',name:item?.name??'',effect:'earning',
  amount:premium.some(line=>line.amount?.state==='hidden')?{state:'hidden'}:{state:'shown',amount:attendancePremiumTotal(premium)}});}
 const named=[...of('allowance').filter(line=>line.effect==='deduction'),...of('formula')];
 for(const lines of Map.groupBy(named,line=>`${line.category}|${line.payItem?.code??''}|${line.source.kind==='allowance'||line.source.kind==='formula'?line.source.code:''}`).values()){
  const [first]=lines,source=first.source as Extract<AttendancePaySource,{code:string}>;
  other.push({category:first.category as 'allowance'|'formula',code:source.code,name:source.name,effect:first.effect,amount:total(lines)!});
 }
 return {overtime:sumMinutes(counted.map(day=>day.minutes)),overtimeDays:counted.length,overtimeAtPayroll:older('priced_at_payroll'),overtimeNotPaid:older('not_paid'),
  waiting:sumMinutes(waiting.map(day=>day.minutes)),waitingDays:waiting.length,unsentDays:counted.filter(day=>day.kind==='pattern'&&day.posting.state==='not_sent').length,
  allowances:total(of('allowance').filter(line=>line.effect==='earning')),
  lateIn:result.recordedDays.reduce((sum,day)=>sum+day.lateIn,0),earlyOut:result.recordedDays.reduce((sum,day)=>sum+day.earlyOut,0),deducted:late.length?count(late):null,
  absentDays:result.recordedDays.filter(day=>day.absent).length,absentDeduction:!absent.length?null:absent[0].payItemState==='policy'?'policy':'pay_item',absentDeducted:count(absent),other};
}
/** The shift premium as Payroll gets it: the days added up first, then rounded to the sen once. */
export const attendancePremiumTotal=(lines:readonly AttendancePayLine[])=>(Math.round(lines.reduce((sum,line)=>sum+(line.unrounded??0),0)*100)/100).toFixed(2);

/** The dates of a result that have something to show, in order, with the lines and the overtime of each. */
export type AttendancePayDate={date:string;lines:AttendancePayLine[];overtime:AttendancePayOvertimeDay[];recorded:AttendancePayRecordedDay|null;
 /** Why a figure of the date cannot be given, also where the reason (no access) holds for the whole month of a date with something recorded. */
 refusals:AttendancePayRefusal[];
 /** Why what was recorded is not deducted, as far as the result says. */
 undeducted:AttendancePayUndeducted[];
 /** Results of several days that count this date: a weekly or monthly allowance. */
 within:AttendancePayLine[]};
/** A date without any result, for a list that names the date for another reason. */
export const attendancePayNoDate=(date:string):AttendancePayDate=>({date,lines:[],overtime:[],recorded:null,refusals:[],undeducted:[],within:[]});
export type AttendancePayUndeducted={kind:'hourly'|'daily'|'noSalary'|'deductionsOff'}|Extract<AttendancePayNote,{kind:'chargedEarlier'}>;
/** The remarks of a result that explain a recorded day without a deduction. Somebody paid by the day keeps the minutes of Late In and Early Out. */
const undeductedOn=(notes:readonly AttendancePayNote[],day:AttendancePayRecordedDay):AttendancePayUndeducted[]=>notes.flatMap((note):AttendancePayUndeducted[]=>note.kind==='chargedEarlier'?note.date===day.date?[note]:[]
 :note.kind==='hourly'||note.kind==='noSalary'||note.kind==='deductionsOff'||note.kind==='daily'&&day.absent?[{kind:note.kind}]:[]);
export function attendancePayDates(results:readonly AttendancePayResult[],only?:{from:string;to:string}):AttendancePayDate[]{
 const dates=new Map<string,AttendancePayDate>(),inside=(date:string)=>!only||date>=only.from&&date<=only.to;
 const at=(date:string)=>{const found=dates.get(date)??attendancePayNoDate(date);dates.set(date,found);return found;};
 for(const result of results){
  for(const line of result.lines)if(line.date!==null&&inside(line.date))at(line.date).lines.push(line);
  for(const day of result.overtimeDays)if(inside(day.date))at(day.date).overtime.push(day);
  for(const day of result.recordedDays)if(inside(day.date)&&(day.lateIn||day.earlyOut||day.absent)){const shown=at(day.date);
   shown.recorded=day;shown.undeducted=undeductedOn(result.notes,day);shown.refusals.push(...result.refusals.filter(refusal=>refusal.date===null));}
  for(const refusal of result.refusals)if(refusal.date!==null&&inside(refusal.date))at(refusal.date).refusals.push(refusal);
 }
 for(const result of results)for(const line of result.lines)if(line.date===null&&line.source.kind==='allowance')for(const date of line.source.days)if(inside(date))at(date).within.push(line);
 return [...dates.values()].sort((a,b)=>a.date<b.date?-1:1);
}
/** One date as a result of its own, so that its figures follow the rules of the month's totals. */
export const attendancePayOfDate=(day:Pick<AttendancePayDate,'lines'|'overtime'|'recorded'|'refusals'>):AttendancePayFigureFacts=>({lines:day.lines,overtimeDays:day.overtime,recordedDays:day.recorded?[day.recorded]:[],refusals:day.refusals,notes:[]});

/** One company in the warning of Payroll Process and of closing a payroll. `href`: the list, for somebody who may open it. */
export type OvertimeNotSentRow={companyId:string;company:string;employees:number;days:number;href:string|null};
