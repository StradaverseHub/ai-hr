/** Board 77cc26d7 — what the results of attendance say in words, for the list, the daily table and the file. Pure and
 * client-safe: the caller gives `t` for `attendance.payResults` (a page, or the worker that writes the file), so one line can
 * never read differently in two places. */
import {ATTENDANCE_PAY_CATEGORIES,type AttendancePayAmount,type AttendancePayLine,type AttendancePayNote,type AttendancePayOvertimeDay,type AttendancePayPosting,type AttendancePayRefusal,type AttendancePayResult,type AttendancePayUndeducted} from './attendance-pay-results';
import {formatDmy} from './date-display';
import {formatPayPeriodMonth} from './hr-date';
import {overtimeLimitHoursText,type OvertimeMinutesText} from './overtime-monthly-limit';

export type AttendancePaySay=(key:string,values?:Record<string,string|number>)=>string;
export type AttendancePayWords={t:AttendancePaySay;locale:string};
/** What attendance recorded on a date, for the sentence that explains Late In or Early Out. Times are 'HH:MM'. */
export type AttendancePayClock={in:string|null;out:string|null;start:string|null;end:string|null};

/** '150' → 2.50, '100/3' → 0.56: hours to two decimals, for reading only. */
export function payMinutesAsHours(minutes:string):string{
 const [whole,part='']=minutes.split('.'),[numerator,denominator]=minutes.includes('/')?minutes.split('/'):[whole+part,'1'+'0'.repeat(part.length)];
 return overtimeLimitHoursText({numerator,denominator});
}
const twoDecimals=(value:string)=>{const [n,d]=value.split('/');return (Number(n)/Number(d??1)).toFixed(2);};
export const payHours=(minutes:OvertimeMinutesText)=>overtimeLimitHoursText(minutes);
export const payPeriodText=(period:{start:string;end:string},t:AttendancePaySay)=>t('period',{from:formatDmy(period.start),to:formatDmy(period.end)});

export const payCategoryText=(line:Pick<AttendancePayLine,'category'>,t:AttendancePaySay)=>t(`category.${line.category}`);
/** The Pay Item, or the plain reason there is none to show. */
export const payItemText=(line:AttendancePayLine,t:AttendancePaySay):{name:string;code:string|null}=>line.payItem?{name:line.payItem.name||line.payItem.code,code:line.payItem.code}:{name:t(`payItem.${line.payItemState==='known'?'payroll':line.payItemState}`),code:null};
export function payAmountText(amount:AttendancePayAmount,t:AttendancePaySay,effect:AttendancePayLine['effect']='earning'):string{
 return amount.state==='hidden'?t('amountHidden'):amount.state==='priced_at_payroll'?t('pricedByPayroll'):amount.state==='not_paid'?t('notPaidByPayroll'):`${effect==='deduction'?'-':''}RM ${Number(amount.amount).toLocaleString('en-MY',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
}
/** Input Type, Result and Unit of one line. Overtime without a Pay Item yet is shown in hours. */
export function payResultText(line:AttendancePayLine,t:AttendancePaySay):{inputType:string;result:string;unit:string|null;amount:string|null}{
 if(line.inputType==='amount')return {inputType:t('inputType.amount'),result:line.amount?payAmountText(line.amount,t,line.effect):'-',unit:null,amount:null};
 const quantity=line.quantity??'0',hours=line.category==='overtime'&&line.unit==='minutes'&&!line.payItem;
 return {inputType:t('inputType.quantity'),result:hours?payMinutesAsHours(quantity):line.unit==='hours'||quantity.includes('/')?twoDecimals(quantity):quantity,unit:hours?t('unit.hours'):line.unit?t(`unit.${line.unit}`):null,
  // A quantity that carries its own amount, or whose amount only Payroll works out.
  amount:line.amount&&line.category==='overtime'?payAmountText(line.amount,t,line.effect):null};
}
/** Where the line comes from, one sentence for each fact. */
export function paySourceText(line:AttendancePayLine,{t}:Pick<AttendancePayWords,'t'>,clock?:AttendancePayClock|null):string[]{
 const source=line.source;
 if(source.kind==='overtime_pattern'||source.kind==='overtime_older'){
  const approved=source.approvedOn?t('source.requestApproved',{date:formatDmy(source.approvedOn)}):source.kind==='overtime_pattern'&&source.approval==='notRequired'?t('source.noApproval'):t('source.recordedOvertime');
  return source.kind==='overtime_pattern'&&source.pattern?[approved,t('source.pattern',{name:source.pattern})]:[approved];
 }
 if(source.kind==='allowance')return [line.date!==null||!source.days.length?source.name||source.code:t('source.allowanceDays',{name:source.name||source.code,count:source.days.length})];
 if(source.kind==='shift_premium')return [t('source.shiftPremium',{shift:source.shift,hours:payMinutesAsHours(String(source.minutes))})];
 if(source.kind==='late_early')return [
  ...(source.lateIn?[clock?.in&&clock.start?t('source.lateInClock',{count:source.lateIn,in:clock.in,start:clock.start}):t('lateInMinutes',{count:source.lateIn})]:[]),
  ...(source.earlyOut?[clock?.out&&clock.end?t('source.earlyOutClock',{count:source.earlyOut,out:clock.out,end:clock.end}):t('earlyOutMinutes',{count:source.earlyOut})]:[]),
  ...(source.leaveMinutes?[t('source.leave',{count:source.leaveMinutes})]:[]),...(source.overtimeOffset?[t('source.overtimeOffset',{count:source.overtimeOffset})]:[]),...(source.exempted?[t('source.exempted')]:[])];
 if(source.kind==='formula')return [t('source.formula',{name:source.name||source.code})];
 return [t(source.kind==='absent'?'source.absent':'source.absentPolicy')];
}
const POSTING_TEXT={not_sent:'notSent',at_processing:'atProcessing',sent_unseen:'sentUnseen',no_access:'noAccess'} as const satisfies Record<Exclude<AttendancePayPosting['state'],'sent'>,string>;
export const payPostingText=(posting:AttendancePayPosting,{t,locale}:AttendancePayWords)=>posting.state==='sent'?t(posting.final?'posting.final':'posting.sent',{month:formatPayPeriodMonth(posting.payMonth,locale)})
 :t(`posting.${POSTING_TEXT[posting.state]}`);
/** Overtime of a date that is not (yet) counted for pay; null for overtime that is, which has its own line. */
export const payOvertimeStateText=(day:AttendancePayOvertimeDay,t:AttendancePaySay)=>day.state==='counted'?null:day.state==='refused'?t('refusal.overtimeRefused',{date:formatDmy(day.date)})
 :day.minutes?t(`overtimeState.${day.state}`,{hours:payHours(day.minutes)}):t(`overtimeStateOnly.${day.state}`);
/** Why a figure cannot be given. The reasons of one kind are one sentence with their dates. */
export function payRefusalTexts(refusals:readonly AttendancePayRefusal[],t:AttendancePaySay):string[]{
 return [...Map.groupBy(refusals,refusal=>refusal.reason)].map(([reason,rows])=>t(`refusal.${reason}`,{date:[...new Set(rows.flatMap(row=>row.date?[formatDmy(row.date)]:[]))].join(', ')}));
}
export function payNoteText(note:AttendancePayNote,result:Pick<AttendancePayResult,'payMonth'>,{t,locale}:AttendancePayWords):string{
 if(note.kind==='leaverAfterPeriod')return t('note.leaverAfterPeriod',{date:formatDmy(note.date)});
 if(note.kind==='chargedEarlier')return t('note.chargedEarlier',{date:formatDmy(note.date),month:formatPayPeriodMonth(note.payMonth,locale)});
 if(note.kind==='absentDiffers')return t('note.absentDiffers',{count:note.days});
 return t(`note.${note.kind}`,{month:formatPayPeriodMonth(result.payMonth,locale)});
}
/** Why what was recorded on a date is not deducted: the remark of the month, beside the date it explains. */
export const payUndeductedText=(why:AttendancePayUndeducted,words:AttendancePayWords)=>why.kind==='chargedEarlier'?payNoteText(why,why,words):words.t(`note.${why.kind}`);

/** Every key read above by a computed name, so that a test can hold each of them to all six languages. */
export const ATTENDANCE_PAY_TEXT_KEYS=[
 ...ATTENDANCE_PAY_CATEGORIES.map(category=>`category.${category}`),
 ...['payroll','hidden','none','policy'].map(state=>`payItem.${state}`),...['quantity','amount'].map(type=>`inputType.${type}`),...['minutes','hours','days'].map(unit=>`unit.${unit}`),
 ...['waiting','rejected','ineligible','time_off'].flatMap(state=>[`overtimeState.${state}`,`overtimeStateOnly.${state}`]),
 ...['leaveUnknown','overtimeUnsettled','leaveHidden','overtimeRefused','payHidden'].map(reason=>`refusal.${reason}`),
 ...['hourly','daily','noSalary','deductionsOff','attendanceOff','allowanceNotCalculated','monthlyLimit','excluded','imported','olderOvertimeNotPaid','olderOvertimeNoItem','leaverAfterPeriod','chargedEarlier','absentDiffers'].map(kind=>`note.${kind}`),
 ...['sent','final',...Object.values(POSTING_TEXT)].map(state=>`posting.${state}`),
 ...['requestApproved','noApproval','recordedOvertime','pattern','allowanceDays','shiftPremium','lateInClock','earlyOutClock','leave','overtimeOffset','exempted','absent','absentPolicy','formula'].map(key=>`source.${key}`),
 'period','amountHidden','pricedByPayroll','notPaidByPayroll','lateInMinutes','earlyOutMinutes'];
