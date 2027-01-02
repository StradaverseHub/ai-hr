/** Board 77cc26d7, step 2 — whether the dates of some employees are open, pending, closed or unlocked, and what still waits. Reads only.
 *
 * One statement, whatever the number of employees. Pending Closing is worked out here and stored nowhere. Whether a date is closed is asked
 * with the same question as every writer asks, so it is right also for dates that another company closed, before a transfer, and for a reader
 * who may not read the stored results. Who unlocked a date, when it was closed and whether leave changed afterwards is for those who may read
 * them: for others an unlocked date is open. */
import {and,asc,eq,sql,type SQL} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {employment} from '../../db/schema';
import {uuidArrayParam} from '../../db/sql-arrays';
import {employedByAnyCompanyDuring} from '../../core/employment-company';
import {withAttendanceTenant} from '../../core/module-gate';
import {adminCompaniesTx} from '../../core/read';
import {closeStatus,type AttendanceCloseState} from '../../lib/attendance-close';
import {HR_LOCAL_TZ,todayInKualaLumpur} from '../../lib/hr-date';
import {addCalendarDays} from '../../lib/hr-date-calendar';

/** The dates of one employee that are asked. The same employee can be asked for more than one range. */
export type CloseSpan={employmentId:string;from:string;to:string};
type Counted=Omit<AttendanceCloseState,'status'|'until'>&{n:number};
/** One answer for each span, in order; null for an employee the reader may not see. What is stored about the dates is read once for everybody, by
 * employee and date, and put together in memory. Whoever asks for thousands of employees says so first (manyRequestsTx): that decides the time. */
export async function closeStatesOfTx(tx:Tx,ctx:SessionContext,spans:readonly CloseSpan[]):Promise<(AttendanceCloseState|null)[]>{
 if(!spans.length)return [];
 const yesterday=addCalendarDays(todayInKualaLumpur(),-1),dates=(pick:(span:CloseSpan)=>string)=>sql`${`{${spans.map(pick).join(',')}}`}::date[]`,ids=uuidArrayParam(spans.map(span=>span.employmentId));
 const from=spans.reduce((least,span)=>span.from<least?span.from:least,spans[0].from),asked=spans.reduce((most,span)=>span.to>most?span.to:most,spans[0].to),to=asked<yesterday?asked:yesterday;
 const tenant=sql`${ctx.tenantId}::uuid`,among=(id:SQL)=>sql`${id}=any((select ids from everybody)::uuid[])`,inside=(day:SQL)=>sql`${day} between ${from}::date and ${to}::date`;
 const rows=await tx.execute<Counted>(sql`with asked as materialized (
   select s.n,e.id,greatest(e.hired_on,s.first_day) as from_,least(coalesce(e.terminated_on,s.last_day),s.last_day,${yesterday}::date) as to_
   from unnest(${ids},${dates(span=>span.from)},${dates(span=>span.to)}) with ordinality as s(id,first_day,last_day,n) join employment e on e.id=s.id where e.tenant_id=${tenant})
  ,everybody as materialized (select array_agg(distinct id) as ids from asked)
  ,facts as (select l.employment_id as id,l.attendance_date as day,'locked' as kind,null::timestamptz as at from app.attendance_closed_days((select ids from everybody),${from}::date,${to}::date) l
   union all select x.employment_id,x.attendance_date,x.state,x.closed_at from attendance_close x where x.tenant_id=${tenant} and ${among(sql`x.employment_id`)} and ${inside(sql`x.attendance_date`)} and x.state<>'open'
   union all select v.employment_id,v.attendance_date,'leave',null from attendance_close_event v join attendance_close x on x.tenant_id=v.tenant_id and x.employment_id=v.employment_id and x.attendance_date=v.attendance_date and x.job_id=v.job_id and x.state='closed'
    where v.tenant_id=${tenant} and ${among(sql`v.employment_id`)} and ${inside(sql`v.attendance_date`)} and v.kind='leave_changed'
   union all select r.employment_id,r.attendance_date,case when r.requested_ot_minutes is null then 'other' else 'overtime' end,null from attendance_correction r where r.tenant_id=${tenant} and ${among(sql`r.employment_id`)} and ${inside(sql`r.attendance_date`)} and r.status='pending'
   union all select t.employment_id,t.attendance_date,'clock',null from attendance t where t.tenant_id=${tenant} and ${among(sql`t.employment_id`)} and ${inside(sql`t.attendance_date`)} and t.status<>'absent' and (t.check_in_at is null)<>(t.check_out_at is null)
   union all select m.employment_id,(m.claimed_at at time zone ${HR_LOCAL_TZ})::date,'offline',null from mobile_offline_claim m where m.tenant_id=${tenant} and ${among(sql`m.employment_id`)} and m.outcome='needs_review'
    and m.claimed_at>=${from}::date::timestamp at time zone ${HR_LOCAL_TZ} and m.claimed_at<(${to}::date+1)::timestamp at time zone ${HR_LOCAL_TZ} and not exists(select 1 from mobile_offline_claim_resolution done where done.claim_id=m.id))
  ,days as (select a.n,bool_or(f.kind='locked') as locked,bool_or(f.kind='closing') as closing,bool_or(f.kind='unlocked') as unlocked,bool_or(f.kind='leave') as leave,max(f.at) filter(where f.kind='closed') as closed_at,
    count(*) filter(where f.kind='overtime') as overtime,count(*) filter(where f.kind='other') as other,count(*) filter(where f.kind='clock') as clock,count(*) filter(where f.kind='offline') as offline
   from asked a join facts f on f.id=a.id and f.day between a.from_ and a.to_ group by a.n,f.day)
  ,counted as (select n,count(*) filter(where locked) as locked,count(*) filter(where closing) as closing,count(*) filter(where unlocked) as unlocked,count(*) filter(where leave) as leave,max(closed_at) as closed_at,
    count(*) filter(where not locked and overtime+other+clock+offline>0) as waiting,sum(overtime) filter(where not locked) as overtime,sum(other) filter(where not locked) as other,sum(clock) filter(where not locked) as clock,
    count(*) filter(where not locked and offline>0) as offline from days group by n)
  select a.n::int as n,a.id::text as "employmentId",greatest(a.to_-a.from_+1,0) as days,(coalesce(c.locked,0)-coalesce(c.closing,0))::int as closed,coalesce(c.unlocked,0)::int as unlocked,coalesce(c.closing,0)::int as closing,
   (c.closed_at at time zone ${HR_LOCAL_TZ})::date::text as "closedOn",coalesce(c.waiting,0)::int as waiting,coalesce(c.overtime,0)::int as "overtimeRequests",coalesce(c.other,0)::int as "otherRequests",coalesce(c.offline,0)::int as offline,
   coalesce(c.clock,0)::int as "missingClock",coalesce(c.leave,0)::int as "leaveChanged" from asked a left join counted c on c.n=a.n`);
 // What waits on a closed date (it was accepted with a remark) no longer waits.
 const found=new Map(Array.from(rows,({n,...row})=>[Number(n),row] as const));
 return spans.map((span,index)=>{const row=found.get(index+1);return row?{...row,status:closeStatus(row),until:row.days>0?(span.to<yesterday?span.to:yesterday):null}:null;});
}
/** Before closeStatesOfTx for thousands of employees: the list of the people this reader sees is asked before the functions of each request
 * (11130, as Approve On Behalf does). It opens nothing. Measured on 2 January 2027 with 9,991 employees and a waiting request each: 1.1 seconds
 * instead of 3.7. It costs a few employees nothing either (50: 36 ms instead of 50), so a page that is read after it stays as fast. */
export const manyRequestsTx=(tx:Tx)=>tx.execute(sql`select set_config('app.attendance_visible_first','on',true)`);

/** The same range for some employees, by employee. With `companyIds` it answers for Attendance Payroll Results: only for employees whom one of
 * these companies employed in the range, and only companies where the reader is an HR administrator, as the list itself. */
export async function attendanceCloseStatesTx(tx:Tx,ctx:SessionContext,p:{employmentIds:readonly string[];from:string;to:string;companyIds?:readonly string[]}):Promise<Map<string,AttendanceCloseState>>{
 let ids=[...new Set(p.employmentIds)].sort();if(!ids.length)return new Map();
 if(p.companyIds){
  const asked=new Set(p.companyIds),own=(await adminCompaniesTx(tx)).flatMap(row=>asked.has(row.id)?[row.id]:[]);if(!own.length)return new Map();
  ids=(await tx.select({id:employment.id}).from(employment).where(and(eq(employment.tenantId,ctx.tenantId),sql`${employment.id}=any(${uuidArrayParam(ids)})`,employedByAnyCompanyDuring(own,p.from,p.to))).orderBy(asc(employment.id))).map(row=>row.id);
 }
 const states=await closeStatesOfTx(tx,ctx,ids.map(employmentId=>({employmentId,from:p.from,to:p.to})));
 return new Map(states.flatMap(state=>state?[[state.employmentId,state] as const]:[]));
}
export const attendanceCloseStates=(ctx:SessionContext,p:{employmentIds:readonly string[];from:string;to:string;companyIds?:readonly string[]})=>withAttendanceTenant(ctx,tx=>attendanceCloseStatesTx(tx,ctx,p));
