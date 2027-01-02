/** Board 77cc26d7, step 2 — the lock of a closed date, asked by every service that writes attendance (migration 11230). A leaf: only the
 * database and the date format, so that Attendance, Roster, Leave and Replacement Credit can ask it without importing each other.
 *
 * The database refuses the write in any case (app.guard_closed_attendance_*). These functions refuse earlier and in words, before a
 * service changes anything else. They take no lock: a date that is closed between the question and the write is refused by the database. */
import {sql} from 'drizzle-orm';
import type {Tx} from '../db/client';
import {uuidArrayParam} from '../db/sql-arrays';
import {formatDmy} from '../lib/date-display';
import {pgErrorDetail} from '../lib/db-error';

/** The constraint name every guard raises with. */
export const ATTENDANCE_CLOSED_CONSTRAINT='attendance_closed';
/** The dates are closed: an administrator unlocks them first. `dates` in order, so that a caller can name them. */
export class AttendanceClosedError extends Error{
 constructor(readonly dates:readonly string[]){
  super(`Attendance is closed for ${dates.slice(0,10).map(formatDmy).join(', ')}${dates.length>10?` and ${dates.length-10} more dates`:''}. An administrator must unlock it before it can be changed.`);
  this.name='AttendanceClosedError';
 }
}
/** The dates of a refusal because attendance is closed: none of them when the database itself refused, for a date that was closed while the
 * service was working. Null for every other error. */
export const closedAttendanceRefusal=(error:unknown):readonly string[]|null=>{
 if(error instanceof AttendanceClosedError)return error.dates;
 const {sqlState,constraint}=pgErrorDetail(error);
 return sqlState==='23514'&&constraint===ATTENDANCE_CLOSED_CONSTRAINT?[]:null;
};
export const isAttendanceClosedRefusal=(error:unknown)=>closedAttendanceRefusal(error)!==null;

export type ClosedAttendanceDay={employmentId:string;date:string};
/** Which dates of these employees are closed (or being closed), in order. One statement, answered from the key of attendance_close. */
export async function closedAttendanceDaysTx(tx:Tx,p:{employmentIds:readonly string[];from:string;to:string}):Promise<ClosedAttendanceDay[]>{
 const ids=[...new Set(p.employmentIds)];
 if(!ids.length||p.from>p.to)return [];
 return Array.from(await tx.execute<ClosedAttendanceDay>(sql`select employment_id::text as "employmentId",attendance_date::text as date
  from app.attendance_closed_days(${uuidArrayParam(ids)},${p.from}::date,${p.to}::date)`));
}
/** The closed dates among these dates of one employee. */
export async function closedAttendanceDatesTx(tx:Tx,employmentId:string,dates:string|readonly string[]):Promise<string[]>{
 const asked=[...new Set(typeof dates==='string'?[dates]:dates)].sort();
 if(!asked.length)return [];
 const wanted=new Set(asked);
 return (await closedAttendanceDaysTx(tx,{employmentIds:[employmentId],from:asked[0],to:asked[asked.length-1]})).map(row=>row.date).filter(date=>wanted.has(date));
}
/** Refuses when one of the dates is closed. */
export async function assertAttendanceOpenTx(tx:Tx,employmentId:string,dates:string|readonly string[]):Promise<void>{
 const closed=await closedAttendanceDatesTx(tx,employmentId,dates);
 if(closed.length)throw new AttendanceClosedError(closed);
}
/** The same for a dated setting that decides every date from `from` to the day before `before` (null: from then on). */
export async function assertAttendanceOpenFromTx(tx:Tx,employmentId:string,from:string,before:string|null):Promise<void>{
 const closed=(await closedAttendanceDaysTx(tx,{employmentIds:[employmentId],from,to:before??'9999-12-31'})).map(row=>row.date).filter(date=>before===null||date<before);
 if(closed.length)throw new AttendanceClosedError(closed);
}

/** Leave that changed on closed dates (D3): allowed, and noted on each of them. The one call Leave makes. Returns how many dates were noted. */
export async function markClosedAttendanceLeaveTx(tx:Tx,action:'approval'|'import'|'cancellation'|'replacement',changes:readonly {requestId:string;dates:readonly string[]}[]):Promise<number>{
 if(!changes.length)return 0;
 const [row]=await tx.execute<{marked:number}>(sql`select app.mark_closed_attendance_leave(${action},${JSON.stringify(changes)}::text::jsonb) as marked`);
 return Number(row?.marked??0);
}
