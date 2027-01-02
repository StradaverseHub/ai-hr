/** Board 77cc26d7, step 2 — the closing status of some dates of one employee in words: the word itself and the small lines below it. Pure and
 * client-safe, like lib/attendance-pay-text.ts: the caller gives `t` for `attendance.closing`, so the list, an employee, a date and the
 * employee's Attendance screen can never say it differently. */
import {CLOSE_STATUSES,type AttendanceCloseState} from './attendance-close';
import type {AttendancePaySay} from './attendance-pay-text';
import {formatDmy} from './date-display';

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
/** Every key read by a computed name, so that a test can hold each of them to all six languages. */
export const CLOSE_STATE_TEXT_KEYS=[...CLOSE_STATUSES.map(status=>`status.${status}`),
 ...['notOver','until','closing','dates','overtimeRequests','otherRequests','offline','offlineHere','missingClock','missingClockHere','partly','leaveChanged','leaveChangedHere'].map(key=>`line.${key}`)];
