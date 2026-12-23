/** Board e51a0471 — Limitation of Overtime Work: the split of an employee's working-day overtime at the monthly maximum, and
 * the record of it a payslip keeps. Pure and client-safe; every minute is an exact fraction, never a decimal.
 *
 * The overtime is taken day by day from the start of the cut-off period. Up to the maximum it stays under its own pay item;
 * from the maximum on it goes to the pay item chosen in the Schedule Group. The day (and the overtime line) that crosses the
 * maximum is cut there, so the two parts always add up to the recorded minutes. packs/payroll/overtime-limit.ts reads the
 * facts and applies the result; nothing here is money. */
import type {AttendancePolicyDayClass} from './attendance-group-policy';
import {formatDmy} from './date-display';

/** A non-negative exact number of minutes. */
export type OvertimeMinutes={n:bigint;d:bigint};
/** The same, as stored on a payslip. */
export type OvertimeMinutesText={numerator:string;denominator:string};
/** 'holiday' is a day of an individually assigned pattern, which does not record which kind of holiday it was. */
export type OvertimeLimitDayClass=AttendancePolicyDayClass|'holiday';
export type OvertimeLimitItem={id:string;code:string;name:string};
export type OvertimeMonthlyLimitEvidence={
 v:1;
 /** The rule: the Schedule Group setting in force on the first day counted. */
 maximumMinutes:number;excessItem:OvertimeLimitItem;revisionId:string;ruleId:string;
 /** The employee's overtime cut-off period, and the first day counted in it (later than its start for somebody who joined it). */
 window:{from:string;to:string};countedFrom:string;
 /** Working-day overtime of this period already posted by an earlier payroll run, which counts first. */
 earlier:{minutes:OvertimeMinutesText;payPeriods:string[]}|null;
 /** This run's working-day overtime: within + above = worked. */
 worked:OvertimeMinutesText;within:OvertimeMinutesText;above:OvertimeMinutesText;
 withinItems:OvertimeLimitItem[];
 /** Day by day; `total` runs over the whole period, earlier runs included. */
 days:{date:string;worked:OvertimeMinutesText;total:OvertimeMinutesText;within:OvertimeMinutesText;above:OvertimeMinutesText}[];
 /** Overtime of other day types: paid as before, never counted. */
 notCounted:{dayClass:Exclude<OvertimeLimitDayClass,'normal'>;minutes:OvertimeMinutesText;items:OvertimeLimitItem[]}[];
};

const ZERO=BigInt(0),ONE=BigInt(1),TEN=BigInt(10),SIXTY=BigInt(60);
const gcd=(a:bigint,b:bigint):bigint=>{while(b){const c=a%b;a=b;b=c;}return a<ZERO?-a:a;};
export const overtimeMinutes=(n:bigint,d:bigint=ONE):OvertimeMinutes=>{const g=gcd(n,d)||ONE;return {n:n/g,d:d/g};};
const add=(a:OvertimeMinutes,b:OvertimeMinutes)=>overtimeMinutes(a.n*b.d+b.n*a.d,a.d*b.d);
const sub=(a:OvertimeMinutes,b:OvertimeMinutes)=>overtimeMinutes(a.n*b.d-b.n*a.d,a.d*b.d);
const less=(a:OvertimeMinutes,b:OvertimeMinutes)=>a.n*b.d<b.n*a.d;
export const NO_OVERTIME_MINUTES:OvertimeMinutes={n:ZERO,d:ONE};
export const addOvertimeMinutes=add;
/** A saved maximum (whole minutes or tenths of one) exactly. */
export const overtimeLimitMinutes=(minutes:number)=>overtimeMinutes(BigInt(Math.round(minutes*10)),TEN);
/** Stored minutes read back; null for anything that is not a non-negative fraction. */
export function overtimeMinutesOf(value:{numerator:string;denominator:string}):OvertimeMinutes|null{
 return /^\d{1,78}$/.test(value.numerator)&&/^[1-9]\d{0,77}$/.test(value.denominator)?overtimeMinutes(BigInt(value.numerator),BigInt(value.denominator)):null;
}
export const overtimeMinutesText=(value:OvertimeMinutes):OvertimeMinutesText=>({numerator:value.n.toString(),denominator:value.d.toString()});
/** Hundredths of an hour, half up: display only. */
const hourHundredths=(value:OvertimeMinutes)=>(value.n*BigInt(200)+value.d*SIXTY)/(value.d*SIXTY*BigInt(2));
/** Hours to two decimals for a screen ('104.00'), from the exact stored minutes. */
export function overtimeLimitHoursText(value:OvertimeMinutesText):string{
 const minutes=overtimeMinutesOf(value);if(!minutes)return '';
 const text=hourHundredths(minutes).toString().padStart(3,'0');
 return text.slice(0,-2)+'.'+text.slice(-2);
}
/** The hours to print beside each of one item's overtime lines, to two decimals, so that the figures of the lines add up to
 * the item's own total: each line shows the step of the running total, never its own separately rounded figure. */
export function overtimeLineHours<T>(lines:readonly {line:T;item:string;minutes:OvertimeMinutesText}[]):Map<T,number>{
 const totals=new Map<string,OvertimeMinutes>(),out=new Map<T,number>();
 for(const row of lines){const minutes=overtimeMinutesOf(row.minutes);if(!minutes)continue;
  const before=totals.get(row.item)??NO_OVERTIME_MINUTES,after=add(before,minutes);totals.set(row.item,after);
  out.set(row.line,Number(hourHundredths(after)-hourHundredths(before))/100);}
 return out;
}

export type OvertimeLimitEntry={key:string;date:string;minutes:OvertimeMinutes};
export type OvertimeLimitSplit={
 /** Every entry: the two parts, which add up to its minutes exactly. */
 parts:Map<string,{within:OvertimeMinutes;above:OvertimeMinutes}>;
 worked:OvertimeMinutes;within:OvertimeMinutes;above:OvertimeMinutes;
 days:{date:string;worked:OvertimeMinutes;total:OvertimeMinutes;within:OvertimeMinutes;above:OvertimeMinutes}[];
};
/** Splits `entries` (working-day overtime lines, already in date order) at the maximum. `earlier` is what the same period has
 * already been paid for; it takes its share of the maximum first. */
export function splitOvertimeAtMonthlyLimit(p:{maximum:OvertimeMinutes;earlier:OvertimeMinutes;entries:readonly OvertimeLimitEntry[]}):OvertimeLimitSplit{
 let left=less(p.earlier,p.maximum)?sub(p.maximum,p.earlier):NO_OVERTIME_MINUTES,total=p.earlier;
 const out:OvertimeLimitSplit={parts:new Map(),worked:NO_OVERTIME_MINUTES,within:NO_OVERTIME_MINUTES,above:NO_OVERTIME_MINUTES,days:[]};
 for(const entry of p.entries){
  const within=less(entry.minutes,left)?entry.minutes:left,above=sub(entry.minutes,within);
  left=sub(left,within);total=add(total,entry.minutes);
  out.parts.set(entry.key,{within,above});
  out.worked=add(out.worked,entry.minutes);out.within=add(out.within,within);out.above=add(out.above,above);
  let day=out.days.at(-1);
  if(day&&day.date>entry.date)throw new Error('Overtime must be split in date order.');
  if(day?.date!==entry.date){day={date:entry.date,worked:NO_OVERTIME_MINUTES,total,within:NO_OVERTIME_MINUTES,above:NO_OVERTIME_MINUTES};out.days.push(day);}
  day=out.days[out.days.length-1];
  day.worked=add(day.worked,entry.minutes);day.total=total;day.within=add(day.within,within);day.above=add(day.above,above);
 }
 return out;
}

const text=(value:unknown):value is string=>typeof value==='string';
const minutesText=(value:unknown):value is OvertimeMinutesText=>!!value&&typeof value==='object'&&text((value as OvertimeMinutesText).numerator)
 &&text((value as OvertimeMinutesText).denominator)&&overtimeMinutesOf(value as OvertimeMinutesText)!==null;
/** The split a payslip recorded, or null: no limit applied, or a shape this version does not know. */
export function payslipOvertimeMonthlyLimit(statutory:unknown):OvertimeMonthlyLimitEvidence|null{
 const cash=(statutory as {overtimePatternCash?:{monthlyLimit?:unknown}}|null|undefined)?.overtimePatternCash;
 const limit=cash?.monthlyLimit as OvertimeMonthlyLimitEvidence|undefined;
 if(!limit||limit.v!==1||!minutesText(limit.worked)||!minutesText(limit.within)||!minutesText(limit.above)||!Array.isArray(limit.days)||!Array.isArray(limit.notCounted)
  ||!Array.isArray(limit.withinItems)||!text(limit.excessItem?.name)||!text(limit.window?.from)||!text(limit.window?.to))return null;
 return limit;
}

/** Why Payroll refuses a run because of the limit, with what the reader needs to correct it. `item` is the chosen pay item as
 * "code · name"; `employee` and `names` are people the reader of the run may already see. */
export type OvertimeLimitRefusal={reason:'item'|'dayLength';item:string}|{reason:'floor';item:string;date:string;employee:string}|{reason:'changed';n:number;names:string};
export type OvertimeLimitRefusalSay=(key:OvertimeLimitRefusal['reason'],values:Record<string,string|number>)=>string;
/** One sentence for every place that refuses; `say` is payroll.overtimeLimit.refusal in the reader's language. */
export function overtimeLimitRefusalText(refusal:OvertimeLimitRefusal,say:OvertimeLimitRefusalSay):string{
 const {reason,...values}=refusal;
 return say(reason,'date' in values?{...values,date:formatDmy(values.date)}:values);
}
const REFUSAL_ENGLISH:Record<OvertimeLimitRefusal['reason'],(v:Record<string,string|number>)=>string>={
 item:v=>`Overtime above the monthly limit is paid under ${v.item}, but that pay item is archived, no longer prices overtime hours, or no longer has the EPF, SOCSO and PCB settings of overtime. Correct the pay item, then try again.`,
 dayLength:v=>`Overtime above the monthly limit is paid under ${v.item}, which is priced by the day, but the Overtime Pattern does not say how many minutes one working day has. Give the pay item a rate per hour, or complete the Overtime Pattern and recalculate the attendance, then try again.`,
 floor:v=>`The overtime of ${v.employee} on ${v.date} is below the legal minimum: part of it is above the monthly limit and ${v.item} pays too little for it. Review the rate of that pay item, then try again.`,
 changed:v=>`The hours above the monthly overtime limit changed after this run was processed: ${v.names}. Reprocess ${v.n===1?'this employee':'these employees'}, then close again.`,
};
export const overtimeLimitRefusalMessage=(refusal:OvertimeLimitRefusal)=>overtimeLimitRefusalText(refusal,(key,values)=>REFUSAL_ENGLISH[key](values));
/** The refusal a caught payroll error carries, or null. By shape, so the result and job modules need no payroll import. */
export function overtimeLimitRefusalOf(error:unknown):OvertimeLimitRefusal|null{
 const refusal=error instanceof Error&&error.name==='OvertimePayrollError'?(error as {limit?:unknown}).limit:null;
 return isOvertimeLimitRefusal(refusal)?refusal:null;
}
export function isOvertimeLimitRefusal(value:unknown):value is OvertimeLimitRefusal{
 const row=value as Record<string,unknown>|null;if(!row||typeof row!=='object')return false;
 if(row.reason==='changed')return Number.isSafeInteger(row.n)&&text(row.names);
 if(!text(row.item))return false;
 return row.reason==='item'||row.reason==='dayLength'||row.reason==='floor'&&text(row.employee)&&text(row.date)&&/^\d{4}-\d{2}-\d{2}$/.test(row.date);
}
