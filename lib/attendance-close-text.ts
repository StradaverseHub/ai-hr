/** Board 77cc26d7, step 2 — the closing status of some dates of one employee in words: the word itself and the small lines below it. Pure and
 * client-safe, like lib/attendance-pay-text.ts: the caller gives `t` for `attendance.closing`, so the list, an employee, a date and the
 * employee's Attendance screen can never say it differently. */
import {CLOSE_FAILURES,CLOSE_STATUSES,type AttendanceCloseState,type CloseDifference,type CloseFailure,type CloseHistoryEntry,type CloseLineFigure,type CloseOpenItem} from './attendance-close';
import type {AttendancePayLine} from './attendance-pay-results';
import {payAmountText,payCategoryText,payResultText,type AttendancePaySay} from './attendance-pay-text';
import {formatDmy,formatDmyTime} from './date-display';
import {formatPayPeriodMonth} from './hr-date';

export type CloseStateLine={text:string;/** Somebody has to look at it. */warn?:boolean};
/** `to`: the last date of the period, where the line stands for a period. A period that is not over says up to which date it counts. Without it
 * the state is that of one date, and a number of dates says nothing. */
export function closeStateLines(state:AttendanceCloseState|null,t:AttendancePaySay,to?:string):CloseStateLine[]{
 if(!state)return [];
 const period=to!==undefined,some=(count:number,key:string,warn?:boolean):CloseStateLine[]=>count>0?[{text:t(`line.${key}`,{count}),...(warn?{warn}:{})}]:[];
 if(!state.days)return [{text:t('line.notOver')}];
 const until:CloseStateLine[]=period&&state.until!==null&&state.until<to?[{text:t('line.until',{date:formatDmy(state.until)})}]:[];
 if(state.closing)return [{text:t('line.closing')},...until];
 return [
  ...(state.status==='closed'&&state.closedOn?[{text:formatDmy(state.closedOn)}]:[]),
  ...(period&&state.status==='unlocked'?some(state.unlocked,'dates'):[]),
  ...some(state.overtimeRequests,'overtimeRequests'),...some(state.otherRequests,'otherRequests'),
  ...some(state.offline,period?'offline':'offlineHere'),...some(state.missingClock,period?'missingClock':'missingClockHere'),
  ...(state.status!=='closed'&&state.closed>0?[{text:t('line.partly',{closed:state.closed,days:state.days})}]:[]),
  ...some(state.leaveChanged,period?'leaveChanged':'leaveChangedHere',true),...until,
 ];
}
/** Why a check, a close or an unlock did not happen. `dates`: the dates it is about. */
export const closeFailureText=(code:CloseFailure,t:AttendancePaySay,dates:readonly string[]=[])=>t(`failure.${code}`,{dates:datesText(dates)});
const NAMED_DATES=10;
/** The first dates, and how many more there are: '04-May-2026, 05-May-2026 (+3)'. */
const datesText=(dates:readonly string[])=>`${dates.slice(0,NAMED_DATES).map(formatDmy).join(', ')}${dates.length>NAMED_DATES?` (+${dates.length-NAMED_DATES})`:''}`;

const ITEM_KEY={offline_waiting:'offline',overtime_waiting:'overtimeWaiting',not_over:'notOver',no_payroll_month:'noPayrollMonth',closing_elsewhere:'closingElsewhere',allowance_refused:'allowance'} as const;
const itemKey=(item:CloseOpenItem)=>item.kind==='request_waiting'?item.overtime?'overtimeRequest':'otherRequest':item.kind==='missing_clock'?item.side==='in'?'noClockIn':'noClockOut':item.kind==='no_figure'?item.reason:ITEM_KEY[item.kind];
/** What keeps an employee open: each thing once, with the dates it is about. No date: it is about the employee or a whole period. */
export function closeOpenItemLines(items:readonly CloseOpenItem[],t:AttendancePaySay):{text:string;dates:string[]}[]{
 const dates=new Map<string,Set<string>>();
 for(const item of items){const key=itemKey(item),own=dates.get(key)??new Set<string>();if(item.date)own.add(item.date);dates.set(key,own);}
 return [...dates].map(([key,own])=>({text:t(`item.${key}`),dates:[...own].sort()}));
}

/** The words of one date's history. `say`: for `attendance.payResults`, whose words the figures already have. */
export type CloseHistoryWords={t:AttendancePaySay;say:AttendancePaySay;locale:string};
function figuresText(rows:readonly CloseLineFigure[],difference:Extract<CloseDifference,{kind:'line'}>,{t,say,locale}:CloseHistoryWords,month:boolean):string{
 if(!rows.length)return t('history.none');
 return rows.map(row=>{
  const {result,unit}=row.quantity===null?{result:row.amount?payAmountText(row.amount,say):t('history.none'),unit:null}
   :payResultText({category:difference.category,inputType:'quantity',quantity:row.quantity,unit:row.unit,amount:null,payItem:difference.item?{id:'',code:'',name:difference.item}:null} as unknown as AttendancePayLine,say);
  return [result,unit,month?`(${formatPayPeriodMonth(row.payMonth,locale)})`:null].filter(Boolean).join(' ');
 }).join(', ');
}
export function closeDifferenceText(difference:CloseDifference,words:CloseHistoryWords):string{
 const {t,say}=words;
 if(difference.kind==='absent')return t(difference.to?'history.absentNow':'history.absentNoLonger');
 if(difference.kind==='payroll')return t(`history.payroll.${difference.to}`);
 if(difference.kind!=='line')return t(`history.change.${difference.kind}`,{from:difference.from,to:difference.to});
 // The same figure can move to another payroll month: then the month is what changed.
 const text=(month:boolean)=>[figuresText(difference.from,difference,words,month),figuresText(difference.to,difference,words,month)],plain=text(false),[from,to]=plain[0]===plain[1]?text(true):plain;
 return t('history.change.line',{item:difference.item??payCategoryText(difference,say),from,to});
}
export type CloseHistoryText={title:string;at:string;lines:string[]};
/** One entry of the history: who did what, when, and what it says more. `leaveName` gives a leave its name in the reader's language. */
export function closeHistoryText(entry:CloseHistoryEntry,words:CloseHistoryWords,leaveName:(leave:{name:string;i18n:Record<string,{name:string}>|null})=>string):CloseHistoryText{
 const {t}=words,by=entry.by??t('history.somebody'),at=formatDmyTime(entry.at);
 if(entry.kind==='unlocked')return {title:t('history.unlocked',{name:by}),at,lines:[t('history.reason',{reason:entry.reason})]};
 if(entry.kind==='leave_changed')return {title:t('history.leaveChanged',{name:by}),at,lines:[
  !entry.leave?t('history.leave.hidden'):entry.replacedBy?t('history.leave.replaced',{leave:leaveName(entry.leave),by:leaveName(entry.replacedBy)}):t(`history.leave.${entry.action==='cancellation'?'cancelled':entry.action==='replacement'?'taken':'approved'}`,{leave:leaveName(entry.leave)})]};
 return {title:t('history.closed',{name:by}),at,lines:[
  ...(entry.missingClock?[t(`history.accepted.${entry.missingClock}`,{remark:entry.remark??'-'})]:[]),
  ...(entry.changes===null?[]:entry.changes.length?entry.changes.map(change=>t('history.changed',{what:closeDifferenceText(change,words)})):[t('history.unchanged')])]};
}

/** Every key read by a computed name, so that a test can hold each of them to all six languages. */
export const CLOSE_STATE_TEXT_KEYS=[...CLOSE_STATUSES.map(status=>`status.${status}`),
 ...['notOver','until','closing','dates','overtimeRequests','otherRequests','offline','offlineHere','missingClock','missingClockHere','partly','leaveChanged','leaveChangedHere'].map(key=>`line.${key}`),
 ...CLOSE_FAILURES.map(code=>`failure.${code}`),
 ...['overtimeRequest','otherRequest','noClockIn','noClockOut','leaveUnknown','overtimeUnsettled','leaveHidden','overtimeRefused','payHidden',...Object.values(ITEM_KEY)].map(key=>`item.${key}`),
 ...['overtime','late_in','early_out'].map(kind=>`history.change.${kind}`),...['included','excluded','left'].map(state=>`history.payroll.${state}`),...['in','out'].map(side=>`history.accepted.${side}`),
 ...['approved','cancelled','taken'].map(action=>`history.leave.${action}`)];

/** As many dates as a phone shows in a line or two. */
const CLOSED_DATES_NAMED = 3;
/** What somebody reads who meets a closed date: that it is closed, and who can help. Short, and never with the name of an administrator. `t` reads
 * the namespace `attendance`, on the web and in the app. Without dates (the database itself refused) it speaks of this date. */
export function attendanceClosedText(t: (key: string, values?: Record<string, string | number>) => string | null, dates: readonly string[], own: boolean): string {
  const who = own ? 'own' : 'hr', more = dates.length - CLOSED_DATES_NAMED, named = dates.slice(0, CLOSED_DATES_NAMED).map(formatDmy).join(', ');
  return (dates.length ? t(`closedDate.${who}Dates`, {dates: more > 0 ? `${named} ${t('closing.unlock.more', {count: more}) ?? ''}`.trimEnd() : named}) : t(`closedDate.${who}`)) ?? '';
}
