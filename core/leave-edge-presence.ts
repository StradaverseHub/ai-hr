/** b19e17cd Stage 2 — the half days on the edges of a multi-day leave (leave_request.half_day_edge, migrations 10300 and
 * 10410), as the calendar displays see them.
 *
 * app.leave_calendar_presence answers 'full_day' for every date of a full-day request, the edge date included, and that
 * answer is what absence relief reads (core/leave.ts approvedLeaveDates: absence days, roster no-shows, attendance
 * on-leave status, the Before-payroll bundle). The edge date must stay relieved there: an unclocked edge date is not an
 * absence, and owner decision D3 changes nothing else about pay. So the presence function is left exactly as it is, and
 * the displays mark the edge date beside its row instead:
 *
 *  - `edge` is true when an edge request of the same employment and status has a half on that date ('first': the
 *    start date, afternoon off; 'last': the end date, morning off; 'both': each of the two dates);
 *  - a display shows a 'full_day' row with `edge` as 'part_day'; absence relief keeps the row's own presence.
 *
 * One correlated EXISTS per presence row inside the same statement (leave_request is indexed by employment), so every
 * caller stays set-based. The predicate runs as the caller, under the caller's own row security, like the INVOKER
 * presence function it sits beside. */
import {sql,type SQL} from 'drizzle-orm';

/** `alias` is the presence function's row alias (employment_id, on_date). */
export function leaveEdgePresenceFlagSql(alias:string,status:'approved'|'pending'):SQL{
 const p=sql.raw(alias);
 return sql`EXISTS(SELECT 1 FROM public.leave_request edge_request WHERE edge_request.employment_id=${p}.employment_id
  AND edge_request.status::text=${status}
  AND ((edge_request.half_day_edge IN ('first','both') AND ${p}.on_date=edge_request.start_date)
   OR (edge_request.half_day_edge IN ('last','both') AND ${p}.on_date=edge_request.end_date)))`;
}

/** A display's presence of one row: the edge date of a full-day request is a half day. */
export function displayedLeavePresence(presence:'full_day'|'part_day',edge:boolean|undefined):'full_day'|'part_day'{
 return presence==='full_day'&&edge===true?'part_day':presence;
}
