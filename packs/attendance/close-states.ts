/** Board 77cc26d7, step 2 — whether the dates of some employees are open, pending, closed or unlocked, and what still waits. Reads only.
 *
 * One statement, whatever the number of employees. Pending Closing is worked out here and stored nowhere. Whether a date is closed is asked
 * with the same question as every writer asks, so it is right also for dates that another company closed, before a transfer, and for a reader
 * who may not read the stored results. Who unlocked a date, when it was closed and whether leave changed afterwards is for those who may read
 * them: for others an unlocked date is open. */
import {and,asc,eq,sql} from 'drizzle-orm';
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
/** One answer for each span, in order; null for an employee the reader may not see. */
export async function closeStatesOfTx(tx:Tx,ctx:SessionContext,spans:readonly CloseSpan[]):Promise<(AttendanceCloseState|null)[]>{
 if(!spans.length)return [];
 const yesterday=addCalendarDays(todayInKualaLumpur(),-1),dates=(pick:(span:CloseSpan)=>string)=>sql`${`{${spans.map(pick).join(',')}}`}::date[]`,ids=uuidArrayParam(spans.map(span=>span.employmentId));
 const from=spans.reduce((least,span)=>span.from<least?span.from:least,spans[0].from),to=spans.reduce((most,span)=>span.to>most?span.to:most,spans[0].to);
 const rows=await tx.execute<Counted>(sql`with asked as materialized (
   select s.n,e.id,greatest(e.hired_on,s.first_day) as from_,least(coalesce(e.terminated_on,s.last_day),s.last_day,${yesterday}::date) as to_
   from unnest(${ids},${dates(span=>span.from)},${dates(span=>span.to)}) with ordinality as s(id,first_day,last_day,n) join employment e on e.id=s.id where e.tenant_id=${ctx.tenantId}::uuid)
  ,locked as materialized (select employment_id as id,attendance_date as day from app.attendance_closed_days(${ids},${from}::date,least(${to}::date,${yesterday}::date)))
  ,marks as (select a.n,l.day,'closed' as kind from locked l join asked a on a.id=l.id and l.day between a.from_ and a.to_
   union all select a.n,w.day,w.kind from asked a cross join lateral (select found.day,found.kind from (
     select r.attendance_date as day,case when r.requested_ot_minutes is null then 'other' else 'overtime' end as kind from attendance_correction r where r.tenant_id=${ctx.tenantId}::uuid and r.employment_id=a.id and r.status='pending' and r.attendance_date between a.from_ and a.to_
     union all select t.attendance_date,'clock' from attendance t where t.tenant_id=${ctx.tenantId}::uuid and t.employment_id=a.id and t.attendance_date between a.from_ and a.to_ and t.status<>'absent' and (t.check_in_at is null)<>(t.check_out_at is null)
     union all select (m.claimed_at at time zone ${HR_LOCAL_TZ})::date,'offline' from mobile_offline_claim m where m.tenant_id=${ctx.tenantId}::uuid and m.employment_id=a.id and m.outcome='needs_review'
      and m.claimed_at>=a.from_::timestamp at time zone ${HR_LOCAL_TZ} and m.claimed_at<(a.to_+1)::timestamp at time zone ${HR_LOCAL_TZ} and not exists(select 1 from mobile_offline_claim_resolution done where done.claim_id=m.id)
    ) found offset 0) w)
  ,days as (select n,day,bool_or(kind='closed') as closed,count(*) filter(where kind='overtime') as overtime,count(*) filter(where kind='other') as other,count(*) filter(where kind='offline') as offline,count(*) filter(where kind='clock') as clock from marks group by n,day)
  ,counted as (select n,count(*) filter(where closed) as locked,count(*) filter(where not closed) as waiting,sum(overtime) filter(where not closed) as overtime,sum(other) filter(where not closed) as other,
    count(*) filter(where not closed and offline>0) as offline,sum(clock) filter(where not closed) as clock from days group by n)
  select a.n::int as n,a.id::text as "employmentId",greatest(a.to_-a.from_+1,0) as days,(coalesce(w.locked,0)-coalesce(c.closing,0))::int as closed,coalesce(c.unlocked,0)::int as unlocked,coalesce(c.closing,0)::int as closing,c.closed_on::text as "closedOn",
   coalesce(w.waiting,0)::int as waiting,coalesce(w.overtime,0)::int as "overtimeRequests",coalesce(w.other,0)::int as "otherRequests",coalesce(w.offline,0)::int as offline,coalesce(w.clock,0)::int as "missingClock",coalesce(m.changed,0)::int as "leaveChanged" from asked a
  left join counted w on w.n=a.n
  left join lateral (select count(*) filter(where x.state='unlocked') as unlocked,count(*) filter(where x.state='closing') as closing,(max(x.closed_at) filter(where x.state='closed') at time zone ${HR_LOCAL_TZ})::date as closed_on from attendance_close x
   where x.tenant_id=${ctx.tenantId}::uuid and x.employment_id=a.id and x.attendance_date between a.from_ and a.to_) c on true
  left join lateral (select count(distinct v.attendance_date) as changed from attendance_close_event v join attendance_close x on x.tenant_id=v.tenant_id and x.employment_id=v.employment_id and x.attendance_date=v.attendance_date and x.job_id=v.job_id and x.state='closed'
   where v.tenant_id=${ctx.tenantId}::uuid and v.employment_id=a.id and v.attendance_date between a.from_ and a.to_ and v.kind='leave_changed') m on true`);
 // What waits on a closed date (it was accepted with a remark) no longer waits. Both are put together by date once, for everybody: asking for each
 // item whether its date is closed would cost more with every employee (test/attendance-close-status-scale-77cc26d7.test.ts).
 const found=new Map(Array.from(rows,({n,...row})=>[Number(n),row] as const));
 return spans.map((span,index)=>{const row=found.get(index+1);return row?{...row,status:closeStatus(row),until:row.days>0?(span.to<yesterday?span.to:yesterday):null}:null;});
}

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
