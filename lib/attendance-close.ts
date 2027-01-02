/** Board 77cc26d7, step 2 — Close Attendance: the shapes a close stores, the status of an employee's dates and the difference between two
 * closes of a date. Pure and client-safe.
 *
 * What is closed is one employee on one date. The stored lines are the reader's own lines (lib/attendance-pay-results.ts) before the
 * monthly overtime maximum; nothing here works out pay. */
import type {AttendancePayAmount,AttendancePayCategory,AttendancePayLine,AttendancePayOvertimeDay,AttendancePayRecordedDay,AttendancePayRefusal,AttendancePayResult} from './attendance-pay-results';
import {isCalendarDate} from './calendar-date';
import {todayInKualaLumpur} from './hr-date';
import {addCalendarDays,calendarDaysBetween} from './hr-date-calendar';
import {NO_OVERTIME_MINUTES,addOvertimeMinutes,overtimeLimitHoursText,overtimeMinutesOf,overtimeMinutesText,type OvertimeMinutesText} from './overtime-monthly-limit';

/** The longest range one check or close covers: a payroll month with its cut-off. */
export const CLOSE_RANGE_MAX_DAYS=31;
/** How long a check can be closed from. Older than this, HR checks again. */
export const CLOSE_CHECK_VALID_HOURS=24;
export const CLOSE_REMARK_MAX=500;
/** Employees one unlock changes: it is answered at once, so it stays small enough for a page to wait for. */
export const UNLOCK_EMPLOYEES_MAX=200;

/** Why a check, a close or an unlock was refused. A screen has its own sentence for each; a job that was refused carries it as the code of its
 * error, and so does a close that gave up waiting (`wait_ended`). */
export type AttendanceCloseRefusal='permission'|'moved'|'range'|'selection'|'reason'|'check_expired'|'check_unfinished'|'payroll_closed'|'nothing';
export const CLOSE_WAIT_ENDED='wait_ended';
export type AttendanceCloseFailure=AttendanceCloseRefusal|typeof CLOSE_WAIT_ENDED;
/** Every reason a screen has a sentence for. running: this person's own check still runs. installing: the background service does not know this
 * kind of job yet. too_many: a narrowed list with more employees than one close takes, or one that could not be told in time. lost: no answer
 * came. unknown: an error without a sentence of its own. */
export const CLOSE_FAILURES=['permission','moved','range','selection','reason','check_expired','check_unfinished','payroll_closed','nothing','wait_ended','running','installing','too_many','lost','unknown'] as const;
export type CloseFailure=typeof CLOSE_FAILURES[number];
export const closeFailureOf=(code:string|undefined):CloseFailure=>CLOSE_FAILURES.find(one=>one===code)??'unknown';

export const ATTENDANCE_CLOSE_CHECK_JOB='attendance_close_check',ATTENDANCE_CLOSE_JOB='attendance_close';
/** Why a range cannot be closed, in words, or null. A date can be closed once it is over, so the last one is yesterday. */
export function closeRangeProblem(from:string,to:string,today=todayInKualaLumpur()):string|null{
 if(!isCalendarDate(from)||!isCalendarDate(to))return 'Choose the first and the last date.';
 if(to<from)return 'The last date is before the first date.';
 if(to>=today)return 'Attendance can be closed only after the date is over. Choose a last date before today.';
 if(addCalendarDays(from,CLOSE_RANGE_MAX_DAYS-1)<to)return `Close at most ${CLOSE_RANGE_MAX_DAYS} days at a time.`;
 return null;
}
/** The dates that Close Attendance offers for a payroll month: the overtime and the attendance cut-off period of the companies, inside the dates HR
 * chose, up to yesterday. `problem`: why there is nothing to offer. Companies with different periods: HR chooses both dates. */
export type ClosePeriod={from:string;to:string}|{problem:'companies_differ'}|{problem:'not_over';from:string}|{problem:'too_long';from:string;to:string;days:number};
type MonthPeriod={start:string;end:string};
export function closePeriodOf(p:{overtime:MonthPeriod|null;attendance:MonthPeriod|null;from?:string;to?:string},today=todayInKualaLumpur()):ClosePeriod{
 const yesterday=addCalendarDays(today,-1),later=(a:string,b?:string)=>b&&b>a?b:a,earlier=(a:string,b?:string)=>b&&b<a?b:a;
 const month=p.overtime&&p.attendance?{start:earlier(p.overtime.start,p.attendance.start),end:later(p.overtime.end,p.attendance.end)}:p.from&&p.to?{start:p.from,end:p.to}:null;
 if(!month)return {problem:'companies_differ'};
 const from=later(month.start,p.from),to=earlier(earlier(month.end,p.to),yesterday);
 if(to<from)return {problem:'not_over',from};
 const days=calendarDaysBetween(from,to)+1;
 return days>CLOSE_RANGE_MAX_DAYS?{problem:'too_long',from,to,days}:{from,to};
}
/** Why what HR checked is no longer the answer. attendance: what was recorded for a date is different. setting: the record is the same, and a
 * setting gives another result (a rule, shift, group, holiday, Pay Item, allowance policy, salary or employment record). */
export type CloseChangeReason='attendance'|'setting';
/** `dates`: where the answer is different. Empty: an answer that belongs to no single date, such as an allowance. */
export type CloseChange={reason:CloseChangeReason;dates:string[]};
/** What a close did. `open`: employees of the check who had something open. `changed`: employees for whom the check is no longer right, so they
 * stay open. `failed`: steps that could not be stored; their employees stay open too. `allowancesLeft`: allowance periods that could not be
 * stored with this close, because another date of the period is not closed, was marked, or was closed after the check. */
export type CloseAttendanceResult={checkId:string;employees:number;/** Employees whose every checked date somebody had closed by then, so that this close had nothing left to do. */already:number;days:number;allowances:number;allowancesLeft:number;open:number;changed:(CloseChange&{employmentId:string})[];failed:number};

/** Allowances cover a period, so they are stored for the period and not for one of its dates. */
export type ClosedLineCategory=Exclude<AttendancePayCategory,'allowance'>;
/** Overtime that is waiting or has no clear figure is never closed. */
export type ClosedOvertime={kind:'pattern'|'older';minutes:OvertimeMinutesText|null;state:Exclude<AttendancePayOvertimeDay['state'],'waiting'|'refused'>};
export type ClosedLine=Pick<AttendancePayLine,'key'|'payItem'|'effect'|'inputType'|'quantity'|'unit'|'unrounded'|'source'>&{
 category:ClosedLineCategory;payMonth:string;payItemState:Exclude<AttendancePayLine['payItemState'],'hidden'>;amount:Exclude<AttendancePayAmount,{state:'hidden'}>|null};
/** included: Payroll reads the date. excluded: a Payroll Exclusion covers it. left: the employee had left, and no payroll month takes it. */
export type ClosedPayroll='included'|'excluded'|'left';
export type ClosedDay={date:string;lateIn:number;earlyOut:number;absent:boolean;overtime:ClosedOvertime[];payroll:ClosedPayroll;lines:ClosedLine[]};
/** One date as the check found it. `digest` stands for the recorded rows: it tells the close whether another answer comes from the
 * attendance or from a setting. */
export type CheckedDay=ClosedDay&{digest:string};
/** What one check found for one employee at one company. */
export type CheckedEmployee={employmentId:string;companyId:string;days:CheckedDay[];allowances:CheckedAllowance[];openItems:CloseOpenItem[]};
/** An allowance period that this close completes. `dates`: every date of the period on which the company employed the employee. */
export type CheckedAllowance={policyId:string;policyVersion:number;policyCode:string;policyName:string;payComponentId:string;effect:'earning'|'deduction';
 from:string;to:string;qualified:boolean;amount:string;evidence:Record<string,unknown>;dates:string[]};

/** Why an employee cannot be closed yet. Only a missing clocking can be accepted, with a remark. */
export type CloseOpenItem=
 |{kind:'request_waiting';date:string;overtime:boolean}
 |{kind:'offline_waiting';date:string}
 |{kind:'overtime_waiting';date:string}
 |{kind:'missing_clock';date:string;side:'in'|'out'}
 /** The shift of the date has not ended, or the date is today or later. */
 |{kind:'not_over';date:string}
 /** The reader gives no figure: unclear leave, unsettled overtime, hidden leave or hidden pay. `date` null: the whole employee. */
 |{kind:'no_figure';date:string|null;reason:AttendancePayRefusal['reason']}
 /** An employee who has not left, on a date that no payroll month takes. */
 |{kind:'no_payroll_month';date:string}
 /** Another close is storing the date. */
 |{kind:'closing_elsewhere';date:string}
 /** The allowance owner refuses to evaluate this policy, so the period has no answer that could be stored. */
 |{kind:'allowance_refused';date:null;code:string;message:string};
export type AcceptedClock={employmentId:string;date:string;remark:string};
const acceptedKey=(row:{employmentId:string;date:string})=>`${row.employmentId}|${row.date}`;
export const acceptedClocks=(rows:readonly AcceptedClock[])=>new Map(rows.map(row=>[acceptedKey(row),row.remark.trim()] as const));
/** An employee whose only open items are missing clockings: HR can still close them, with a remark for each. */
export const onlyMissingClocks=(items:readonly CloseOpenItem[])=>items.every(item=>item.kind==='missing_clock');
/** Where an employee of a check belongs, in the order HR works through them: somebody is counted once. `clock`: only missing clockings, which HR
 * can accept with a remark. */
export type CloseCheckGroup='ready'|'waiting'|'clock'|'other';
export const WAITING_ITEMS=['request_waiting','offline_waiting','overtime_waiting'] as const satisfies readonly CloseOpenItem['kind'][];
export const closeCheckGroup=(items:readonly CloseOpenItem[]):CloseCheckGroup=>!items.length?'ready':items.some(item=>(WAITING_ITEMS as readonly string[]).includes(item.kind))?'waiting':onlyMissingClocks(items)?'clock':'other';
/** The open items that still keep the employee open: everything but a missing clocking HR accepted with a remark. */
export const blockingItems=(employmentId:string,items:readonly CloseOpenItem[],accepted:ReadonlyMap<string,string>):CloseOpenItem[]=>
 items.filter(item=>item.kind!=='missing_clock'||!accepted.get(acceptedKey({employmentId,date:item.date})));

/** What the reader says about some dates of one employee at one company: the day and its lines, and what stands in the way.
 * `payrollOf`: whether Payroll reads the date. `recorded`: the day as it was recorded, for a date that no payroll month takes. */
export function closedDaysOf(p:{dates:readonly string[];results:readonly AttendancePayResult[];payrollOf:(date:string)=>ClosedPayroll|null;recorded:(date:string)=>AttendancePayRecordedDay|null}):{days:ClosedDay[];open:CloseOpenItem[]}{
 const open:CloseOpenItem[]=[],asked=new Set(p.dates);
 for(const reason of new Set(p.results.flatMap(result=>result.refusals.filter(refusal=>refusal.date===null).map(refusal=>refusal.reason))))open.push({kind:'no_figure',date:null,reason});
 if(p.results.some(result=>!result.amountsVisible)&&!open.some(item=>item.kind==='no_figure'&&item.reason==='payHidden'))open.push({kind:'no_figure',date:null,reason:'payHidden'});
 const linesOf=Map.groupBy(p.results.flatMap(result=>result.lines.filter(line=>line.category!=='allowance').map(line=>({line,payMonth:result.payMonth}))),row=>row.line.date??row.line.periodTo);
 const overtimeOf=Map.groupBy(p.results.flatMap(result=>result.overtimeDays),day=>day.date);
 const recordedOf=new Map(p.results.flatMap(result=>result.recordedDays).map(day=>[day.date,day]));
 for(const refusal of p.results.flatMap(result=>result.refusals))if(refusal.date!==null&&asked.has(refusal.date)&&!open.some(item=>item.kind==='no_figure'&&item.date===refusal.date&&item.reason===refusal.reason))
  open.push({kind:'no_figure',date:refusal.date,reason:refusal.reason});
 const days=p.dates.map((date):ClosedDay=>{
  const payroll=p.payrollOf(date);if(payroll===null)open.push({kind:'no_payroll_month',date});
  const overtime:ClosedOvertime[]=[];
  for(const day of overtimeOf.get(date)??[]){
   if(day.state==='waiting'){open.push({kind:'overtime_waiting',date});continue;}
   // The refusal of the same date is the open item.
   if(day.state==='refused')continue;
   overtime.push({kind:day.kind,minutes:day.minutes,state:day.state});
  }
  const lines=(linesOf.get(date)??[]).flatMap(({line,payMonth}):ClosedLine[]=>{
   if(line.category==='allowance'||line.payItemState==='hidden'||line.amount?.state==='hidden')return [];
   return [{key:line.key,category:line.category,payMonth,payItem:line.payItem,payItemState:line.payItemState,effect:line.effect,inputType:line.inputType,quantity:line.quantity,unit:line.unit,amount:line.amount,
    ...(line.unrounded===undefined?{}:{unrounded:line.unrounded}),source:line.source}];
  });
  // A figure the reader may not see is never stored as if there were none.
  if((linesOf.get(date)??[]).length!==lines.length&&!open.some(item=>item.kind==='no_figure'&&item.reason==='payHidden'))open.push({kind:'no_figure',date,reason:'payHidden'});
  const day=payroll==='included'?recordedOf.get(date):p.recorded(date);
  return {date,lateIn:day?.lateIn??0,earlyOut:day?.earlyOut??0,absent:day?.absent??false,overtime,payroll:payroll??'left',lines};
 });
 return {days,open};
}

/** Open, Pending Closing, Closed or Unlocked. Pending Closing is never stored: it is an open date with something that needs action. */
export const CLOSE_STATUSES=['open','pending','closed','unlocked'] as const;
export type CloseStatus=typeof CLOSE_STATUSES[number];
/** The status of some dates of one employee. `days`: how many of them there are to close; `unlocked` wins over what waits, because it
 * says that an administrator opened them again. Dates a job is storing now count as not closed yet. */
export const closeStatus=(p:{days:number;closed:number;unlocked:number;waiting:number}):CloseStatus=>
 p.days>0&&p.closed>=p.days?'closed':p.unlocked>0?'unlocked':p.waiting>0?'pending':'open';

/** What one line of a list says about closing. The counts are dates, except the two of requests. */
export type AttendanceCloseState={employmentId:string;status:CloseStatus;/** Dates of the range that are over and on which they were employed. */days:number;closed:number;unlocked:number;/** Dates a job is storing now. */closing:number;
 /** Dates with a request, an offline clocking or a missing clocking that needs action first, and below it how many of each. */
 waiting:number;overtimeRequests:number;otherRequests:number;offline:number;missingClock:number;
 /** Closed dates on which leave changed after they were closed (D3). */leaveChanged:number;
 /** The day of the last close, and the last date that is counted: a period that is not over is closed up to yesterday. */closedOn:string|null;until:string|null};

/** Whether one date has a history: it is closed, or it was. */
export const wasClosed=(state:Pick<AttendanceCloseState,'closed'|'unlocked'>)=>state.closed>0||state.unlocked>0;

const overtimeHours=(day:Pick<ClosedDay,'overtime'>)=>overtimeMinutesText(day.overtime.reduce((sum,row)=>{const minutes=row.state==='counted'&&row.minutes?overtimeMinutesOf(row.minutes):null;return minutes?addOvertimeMinutes(sum,minutes):sum;},NO_OVERTIME_MINUTES));
export type CloseLineFigure={quantity:string|null;unit:ClosedLine['unit'];amount:ClosedLine['amount'];payMonth:string};
/** One thing that is different between two closes of a date: "overtime from 2.00 to 3.00 hours". */
export type CloseDifference=
 |{kind:'overtime';from:string;to:string}
 |{kind:'late_in'|'early_out';from:number;to:number}
 |{kind:'absent';from:boolean;to:boolean}
 |{kind:'payroll';from:ClosedPayroll;to:ClosedPayroll}
 |{kind:'line';category:ClosedLineCategory;item:string|null;from:CloseLineFigure[];to:CloseLineFigure[]};
export function closeDifferences(before:ClosedDay,after:ClosedDay):CloseDifference[]{
 const out:CloseDifference[]=[],from=overtimeHours(before),to=overtimeHours(after);
 if(from.numerator!==to.numerator||from.denominator!==to.denominator)out.push({kind:'overtime',from:overtimeLimitHoursText(from),to:overtimeLimitHoursText(to)});
 if(before.lateIn!==after.lateIn)out.push({kind:'late_in',from:before.lateIn,to:after.lateIn});
 if(before.earlyOut!==after.earlyOut)out.push({kind:'early_out',from:before.earlyOut,to:after.earlyOut});
 if(before.absent!==after.absent)out.push({kind:'absent',from:before.absent,to:after.absent});
 if(before.payroll!==after.payroll)out.push({kind:'payroll',from:before.payroll,to:after.payroll});
 const group=(day:ClosedDay)=>Map.groupBy(day.lines,line=>`${line.category}|${line.payItem?.code??''}|${line.effect}`);
 const figures=(lines:readonly ClosedLine[]|undefined):CloseLineFigure[]=>(lines??[]).map(({quantity,unit,amount,payMonth})=>({quantity,unit,amount,payMonth}));
 const old=group(before),now=group(after);
 for(const key of [...new Set([...old.keys(),...now.keys()])].sort()){
  const a=figures(old.get(key)),b=figures(now.get(key)),[line]=old.get(key)??now.get(key)!;
  if(JSON.stringify(a)!==JSON.stringify(b))out.push({kind:'line',category:line.category,item:line.payItem?.name??null,from:a,to:b});
 }
 return out;
}

export type CloseHistoryEntry=
 |{kind:'closed';at:string;by:string|null;revision:number;missingClock:'in'|'out'|null;remark:string|null;/** Against the close before it. Null: the first close. */changes:CloseDifference[]|null}
 |{kind:'unlocked';at:string;by:string|null;revision:number;reason:string}
 |{kind:'leave_changed';at:string;by:string|null;revision:number;action:string;/** The leave that changed. Null: the reader may not see it. */leave:LeaveNamed|null;/** The leave that took its place on the date, when one leave replaced another. */replacedBy:LeaveNamed|null};
/** A leave type with its names in the other languages. */
export type LeaveNamed={name:string;i18n:Record<string,{name:string}>|null};
