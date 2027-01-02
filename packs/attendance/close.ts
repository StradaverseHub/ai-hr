/** Board 77cc26d7, step 2 — closing and unlocking attendance, for a page or a request.
 *
 * Checking and closing are background jobs (close-job.ts); these functions start them and read them. Unlocking is answered at once.
 *
 * READING. What was closed is read by the payroll administrators of the company (row rule of migration 11230): they also read the pay
 * amounts of Attendance Payroll Results, so nothing stored here has to be hidden from them, and nobody else gets a row. */
import {and,asc,eq,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {actorOf,appendEvents} from '../../db/events';
import {employment} from '../../db/schema';
import {uuidArrayParam} from '../../db/sql-arrays';
import {actorDisplayNamesTx} from '../../core/actor-display-names';
import {bulkJobProgress,bulkJobTx,bulkJobWorkerStatusTx,enqueueBulkJobTx,requestBulkJobCancel} from '../../core/bulk-job';
import {employedByAnyCompanyDuring} from '../../core/employment-company';
import {withAttendanceTenant} from '../../core/module-gate';
import {ATTENDANCE_CLOSE_CHECK_JOB,ATTENDANCE_CLOSE_JOB,CLOSE_RANGE_MAX_DAYS,CLOSE_REMARK_MAX,UNLOCK_EMPLOYEES_MAX,closeDifferences,closeRangeProblem,closeStatus,type AcceptedClock,type CloseDifference,type CloseOpenItem,type CloseStatus,type ClosedDay,type ClosedLine} from '../../lib/attendance-close';
import {isCalendarDate} from '../../lib/calendar-date';
import {formatDmy} from '../../lib/date-display';
import {HR_LOCAL_TZ,todayInKualaLumpur} from '../../lib/hr-date';
import {addCalendarDays} from '../../lib/hr-date-calendar';
import {lockPayrollForAttendanceUnlockTx,markPayrollForAttendanceUnlockTx} from '../payroll/service';
import {AttendanceCloseRefused,assertMayCloseTx,attendanceCloseCompaniesTx} from './close-access';
import {usableCloseCheckTx,type CloseCheckInput,type CloseInput} from './close-job';
import {attendancePayCompaniesTx} from './pay-results-list';

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uuids=(ids:readonly string[])=>{if(ids.some(id=>!UUID.test(id)))throw new AttendanceCloseRefused('selection','Choose the employees and companies again.');return [...new Set(ids.map(id=>id.toLowerCase()))].sort();};
const dateList=(dates:readonly string[])=>sql`${`{${dates.join(',')}}`}::date[]`;

/** Where this person may close attendance and where they may unlock it. */
export const attendanceCloseAccess=(ctx:SessionContext)=>withAttendanceTenant(ctx,async tx=>({close:[...await attendanceCloseCompaniesTx(tx,ctx,'close')].sort(),unlock:[...await attendanceCloseCompaniesTx(tx,ctx,'unlock')].sort()}));

/** Starts the check of who can be closed. Without `employmentIds`: everyone the companies employed in the range. */
export async function startAttendanceCloseCheck(ctx:SessionContext,p:{companyIds:readonly string[];employmentIds?:readonly string[];from:string;to:string;operationKey?:string}):Promise<{jobId:string}>{
 const companyIds=uuids(p.companyIds),employmentIds=p.employmentIds&&uuids(p.employmentIds),problem=closeRangeProblem(p.from,p.to);
 if(problem)throw new AttendanceCloseRefused('range',problem);
 if(!companyIds.length||employmentIds?.length===0)throw new AttendanceCloseRefused('selection','Choose at least one employee.');
 return withAttendanceTenant(ctx,async tx=>{
  await assertMayCloseTx(tx,ctx,companyIds);
  const {row}=await enqueueBulkJobTx(tx,ctx,{kind:ATTENDANCE_CLOSE_CHECK_JOB,operationKey:p.operationKey,companyIds,input:{companyIds,...(employmentIds?{employmentIds}:{}),from:p.from,to:p.to} satisfies CloseCheckInput});
  return {jobId:row.id};
 });
}
export type CloseCheckRow={employmentId:string;companyId:string;days:number;allowances:number;openItems:CloseOpenItem[]};
export type CloseCheckCursor={open:boolean;employmentId:string;companyId:string};
/** What the check found, a page at a time: who has something open first, then who is ready. Only for the person who started it. The totals are
 * the job's counters. */
export const readAttendanceCloseCheck=(ctx:SessionContext,p:{checkId:string;limit?:number;after?:CloseCheckCursor})=>withAttendanceTenant(ctx,async tx=>{
 const job=bulkJobProgress(await bulkJobTx(tx,p.checkId,{kind:ATTENDANCE_CLOSE_CHECK_JOB})),limit=Math.min(Math.max(p.limit??50,1),200),after=p.after;
 if(after)uuids([after.employmentId,after.companyId]);
 const rows=Array.from(await tx.execute<CloseCheckRow>(sql`select employment_id::text as "employmentId",company_id::text as "companyId",jsonb_array_length(days) as days,jsonb_array_length(allowances) as allowances,open_items as "openItems"
  from attendance_close_check where job_id=${p.checkId}::uuid and tenant_id=${ctx.tenantId}::uuid ${after?sql`and (open_items='[]'::jsonb,employment_id,company_id)>(${!after.open}::boolean,${after.employmentId}::uuid,${after.companyId}::uuid)`:sql``}
  order by open_items='[]'::jsonb,employment_id,company_id limit ${limit+1}`)),page=rows.slice(0,limit),last=page[page.length-1];
 return {job,worker:await bulkJobWorkerStatusTx(tx,ATTENDANCE_CLOSE_CHECK_JOB),rows:page,next:rows.length>limit?{open:last.openItems.length>0,employmentId:last.employmentId,companyId:last.companyId} satisfies CloseCheckCursor:null};
});

/** Starts the close of what one check found. `accept`: the missing clockings HR accepts, each with a remark. The same check can be closed
 * again, for example after a stop: dates that are closed already are left as they are. */
export async function startAttendanceClose(ctx:SessionContext,p:{checkId:string;accept?:readonly AcceptedClock[];operationKey?:string}):Promise<{jobId:string}>{
 uuids([p.checkId]);
 const accept=(p.accept??[]).map(row=>({employmentId:row.employmentId.toLowerCase(),date:row.date,remark:row.remark.trim()}));
 if(accept.some(row=>!UUID.test(row.employmentId)||!isCalendarDate(row.date)))throw new AttendanceCloseRefused('selection','Choose the missing clockings again.');
 if(accept.some(row=>!row.remark||row.remark.length>CLOSE_REMARK_MAX))throw new AttendanceCloseRefused('reason',`Write a remark of at most ${CLOSE_REMARK_MAX} characters for each missing clocking you accept.`);
 return withAttendanceTenant(ctx,async tx=>{
  const {plan}=await usableCloseCheckTx(tx,p.checkId);
  await assertMayCloseTx(tx,ctx,plan.companyIds);
  const {row}=await enqueueBulkJobTx(tx,ctx,{kind:ATTENDANCE_CLOSE_JOB,operationKey:p.operationKey,companyIds:plan.companyIds,input:{checkId:p.checkId,accept} satisfies CloseInput});
  return {jobId:row.id};
 });
}
export const readAttendanceClose=(ctx:SessionContext,jobId:string)=>withAttendanceTenant(ctx,async tx=>({job:bulkJobProgress(await bulkJobTx(tx,jobId,{kind:ATTENDANCE_CLOSE_JOB})),worker:await bulkJobWorkerStatusTx(tx,ATTENDANCE_CLOSE_JOB)}));
/** Stops a check or a close. Who is closed stays closed; the rest stays open. */
export const stopAttendanceClose=(ctx:SessionContext,jobId:string)=>requestBulkJobCancel(ctx,jobId);

/** Opens closed dates again. All of them or none.
 *
 * Order: the payroll runs, then the closed dates in key order, then their allowances. Nobody who writes attendance locks a closed date, and a
 * close holds no payroll run, so an unlock waits for neither. A leave note holds a key share lock on the closed date (foreign key); the lock
 * taken here leaves room for it. `nothingToUnlock`: how many of the chosen employees had no closed date in the range that this person could
 * open. No names: it also counts employees whose closed dates they may not read. */
export async function unlockAttendance(ctx:SessionContext,p:{employmentIds:readonly string[];from:string;to:string;reason:string}):Promise<{employees:number;days:number;allowances:number;nothingToUnlock:number}>{
 const ids=uuids(p.employmentIds),reason=p.reason.trim();
 if(!ids.length||ids.length>UNLOCK_EMPLOYEES_MAX)throw new AttendanceCloseRefused('selection',`Choose 1 to ${UNLOCK_EMPLOYEES_MAX} employees to unlock.`);
 if(!isCalendarDate(p.from)||!isCalendarDate(p.to)||p.to<p.from||addCalendarDays(p.from,CLOSE_RANGE_MAX_DAYS-1)<p.to)throw new AttendanceCloseRefused('range',`Choose 1 to ${CLOSE_RANGE_MAX_DAYS} days to unlock.`);
 if(!reason||reason.length>CLOSE_REMARK_MAX)throw new AttendanceCloseRefused('reason',`Write a reason of at most ${CLOSE_REMARK_MAX} characters.`);
 return withAttendanceTenant(ctx,async tx=>{
  const allowed=await attendanceCloseCompaniesTx(tx,ctx,'unlock');
  if(!allowed.size)throw new AttendanceCloseRefused('permission','You may not unlock attendance.');
  const range=sql`tenant_id=${ctx.tenantId}::uuid and employment_id=any(${uuidArrayParam(ids)}) and attendance_date between ${p.from}::date and ${p.to}::date and state='closed'`;
  const found=Array.from(await tx.execute<{employmentId:string;date:string;companyId:string}>(sql`select employment_id::text as "employmentId",attendance_date::text as date,company_id::text as "companyId" from attendance_close where ${range} order by employment_id,attendance_date`));
  if(!found.length)throw new AttendanceCloseRefused('nothing','None of these dates is closed.');
  if(found.some(row=>!allowed.has(row.companyId)))throw new AttendanceCloseRefused('permission','You may not unlock attendance for one of these companies.');
  const dates=new Map([...Map.groupBy(found,row=>row.employmentId)].map(([id,rows])=>[id,rows.map(row=>row.date)] as const));
  const correctable=await tx.execute<{ok:boolean}>(sql`select coalesce(bool_and(app.can_correct_attendance(e)),true) as ok from unnest(${uuidArrayParam([...dates.keys()])}) e`);
  if(!correctable[0]?.ok)throw new AttendanceCloseRefused('permission','One of these employees now works at a company where you are not an HR administrator. An administrator of that company must unlock their attendance.');
  const runs=await lockPayrollForAttendanceUnlockTx(tx,ctx,{companyIds:found.map(row=>row.companyId),employees:dates});
  const paid=[...new Set(runs.filter(run=>run.status==='closed').flatMap(run=>run.dates))].sort();
  if(paid.length)throw new AttendanceCloseRefused('payroll_closed',`Payroll is closed for ${paid.slice(0,10).map(formatDmy).join(', ')}${paid.length>10?` and ${paid.length-10} more dates`:''}. Unlock that payroll first.`);

  const wanted=uuidArrayParam(found.map(row=>row.employmentId)),days=dateList(found.map(row=>row.date));
  // Locked in key order; a date somebody else unlocked meanwhile is no longer in the answer.
  const held=Array.from(await tx.execute<{employmentId:string;date:string;companyId:string}>(sql`select c.employment_id::text as "employmentId",c.attendance_date::text as date,c.company_id::text as "companyId" from attendance_close c
   join unnest(${wanted},${days}) as x(e,d) on x.e=c.employment_id and x.d=c.attendance_date where c.tenant_id=${ctx.tenantId}::uuid and c.state='closed' order by c.tenant_id,c.employment_id,c.attendance_date for no key update of c`));
  if(!held.length)throw new AttendanceCloseRefused('nothing','None of these dates is closed any more.');
  const who=uuidArrayParam(held.map(row=>row.employmentId)),which=dateList(held.map(row=>row.date));
  const withdrawn=Array.from(await tx.execute<{employmentId:string}>(sql`update attendance_close_allowance a set withdrawn_by=${ctx.userId!}::uuid,withdrawn_at=now(),withdrawn_reason=${reason}
   where a.tenant_id=${ctx.tenantId}::uuid and a.withdrawn_at is null and a.employment_id=any(${who}) and exists(select 1 from unnest(${who},${which}) as x(e,d) where x.e=a.employment_id and x.d=any(a.dates)) returning a.employment_id::text as "employmentId"`));
  await tx.execute(sql`insert into attendance_close_event(tenant_id,employment_id,attendance_date,company_id,kind,revision,job_id,reason,actor_user_id)
   select c.tenant_id,c.employment_id,c.attendance_date,c.company_id,'unlocked',c.revision,c.job_id,${reason},${ctx.userId!}::uuid from attendance_close c join unnest(${who},${which}) as x(e,d) on x.e=c.employment_id and x.d=c.attendance_date where c.tenant_id=${ctx.tenantId}::uuid`);
  await tx.execute(sql`update attendance_close c set state='unlocked',unlocked_by=${ctx.userId!}::uuid,unlock_reason=${reason} from unnest(${who},${which}) as x(e,d) where x.e=c.employment_id and x.d=c.attendance_date and c.tenant_id=${ctx.tenantId}::uuid and c.state='closed'`);
  const byEmployee=Map.groupBy(held,row=>row.employmentId);
  await markPayrollForAttendanceUnlockTx(tx,ctx,runs.filter(run=>run.status==='processed'&&byEmployee.has(run.employmentId)));
  await appendEvents(tx,[...byEmployee].map(([employmentId,rows])=>({tenantId:ctx.tenantId,aggregateType:'attendance-close',aggregateId:employmentId,eventType:'attendance-close.unlocked',actor:actorOf(ctx),subjectEmploymentId:employmentId,
   payload:{dates:rows.map(row=>row.date),companyIds:[...new Set(rows.map(row=>row.companyId))],reason,allowances:withdrawn.filter(row=>row.employmentId===employmentId).length}})));
  return {employees:byEmployee.size,days:held.length,allowances:withdrawn.length,nothingToUnlock:ids.length-byEmployee.size};
 });
}

/** Those of the employees whom the reader's own companies among these employed in the range, by id. */
async function employedAtTx(tx:Tx,ctx:SessionContext,p:{employmentIds:readonly string[];companyIds:readonly string[];from:string;to:string}):Promise<string[]>{
 const own=(await attendancePayCompaniesTx(tx,p.companyIds)).map(row=>row.id);if(!own.length||!p.employmentIds.length)return [];
 return (await tx.select({id:employment.id}).from(employment).where(and(eq(employment.tenantId,ctx.tenantId),sql`${employment.id}=any(${uuidArrayParam(p.employmentIds)})`,employedByAnyCompanyDuring(own,p.from,p.to))).orderBy(asc(employment.id))).map(row=>row.id);
}
export type AttendanceCloseState={employmentId:string;status:CloseStatus;/** Dates of the range that are over and on which they were employed. */days:number;closed:number;unlocked:number;/** Dates a job is storing now. */closing:number;
 /** Dates with a request, an offline clocking or a missing clocking that needs action first. */waiting:number};
/** The status of each employee over a range, for a list: one statement. Pending Closing is worked out here and stored nowhere. Whether a date
 * is closed is asked with the same question as every writer asks, so it is right also for dates that another company closed, before a
 * transfer, and for a reader who may not read the stored results. Who unlocked a date is for those who may read them: for others it is open.
 * With `companyIds` it answers for Attendance Payroll Results: only for employees whom one of these companies employed in the range, and only
 * companies where the reader is an HR administrator, as the list itself. */
export async function attendanceCloseStatesTx(tx:Tx,ctx:SessionContext,p:{employmentIds:readonly string[];from:string;to:string;companyIds?:readonly string[]}):Promise<Map<string,AttendanceCloseState>>{
 const ids=p.companyIds?await employedAtTx(tx,ctx,{...p,employmentIds:uuids(p.employmentIds),companyIds:uuids(p.companyIds)}):uuids(p.employmentIds),last=addCalendarDays(todayInKualaLumpur(),-1),to=p.to<last?p.to:last;
 if(!ids.length||to<p.from)return new Map(ids.map(id=>[id,{employmentId:id,status:'open',days:0,closed:0,unlocked:0,closing:0,waiting:0}]));
 const rows=await tx.execute<Omit<AttendanceCloseState,'status'>>(sql`with asked as materialized (
   select e.id,greatest(e.hired_on,${p.from}::date) as from_,least(coalesce(e.terminated_on,${to}::date),${to}::date) as to_ from employment e where e.tenant_id=${ctx.tenantId}::uuid and e.id=any(${uuidArrayParam(ids)}))
  ,locked as materialized (select employment_id as id,attendance_date as day from app.attendance_closed_days(${uuidArrayParam(ids)},${p.from}::date,${to}::date))
  ,locked_days as materialized (select a.id,count(*) as n from locked l join asked a on a.id=l.id and l.day between a.from_ and a.to_ group by a.id)
  select a.id::text as "employmentId",greatest(a.to_-a.from_+1,0) as days,(coalesce(k.n,0)-coalesce(c.closing,0))::int as closed,coalesce(c.unlocked,0)::int as unlocked,coalesce(c.closing,0)::int as closing,coalesce(w.waiting,0)::int as waiting from asked a
  left join locked_days k on k.id=a.id
  left join lateral (select count(*) filter(where x.state='unlocked') as unlocked,count(*) filter(where x.state='closing') as closing from attendance_close x
   where x.tenant_id=${ctx.tenantId}::uuid and x.employment_id=a.id and x.attendance_date between a.from_ and a.to_) c on true
  left join lateral (select count(distinct d.day) as waiting from (
    select r.attendance_date as day from attendance_correction r where r.tenant_id=${ctx.tenantId}::uuid and r.employment_id=a.id and r.status='pending' and r.attendance_date between a.from_ and a.to_
    union all select t.attendance_date from attendance t where t.tenant_id=${ctx.tenantId}::uuid and t.employment_id=a.id and t.attendance_date between a.from_ and a.to_ and t.status<>'absent' and (t.check_in_at is null)<>(t.check_out_at is null)
    union all select (m.claimed_at at time zone ${HR_LOCAL_TZ})::date from mobile_offline_claim m where m.tenant_id=${ctx.tenantId}::uuid and m.employment_id=a.id and m.outcome='needs_review'
     and m.claimed_at>=a.from_::timestamp at time zone ${HR_LOCAL_TZ} and m.claimed_at<(a.to_+1)::timestamp at time zone ${HR_LOCAL_TZ} and not exists(select 1 from mobile_offline_claim_resolution done where done.claim_id=m.id)
   ) d where not exists(select 1 from locked x where x.id=a.id and x.day=d.day)) w on true`);
 return new Map(Array.from(rows,row=>[row.employmentId,{...row,status:closeStatus(row)}] as const));
}
export const attendanceCloseStates=(ctx:SessionContext,p:{employmentIds:readonly string[];from:string;to:string;companyIds?:readonly string[]})=>withAttendanceTenant(ctx,tx=>attendanceCloseStatesTx(tx,ctx,p));

export type StoredCloseDay=ClosedDay&{employmentId:string;companyId:string;revision:number;missingClock:'in'|'out'|null;remark:string|null;closedBy:string;closedAt:string;jobId:string;sourceDigest:string};
/** What was stored for the closed dates of some employees: the result in force, or with `every` all of them in order. */
export async function storedCloseDaysTx(tx:Tx,ctx:SessionContext,p:{employmentIds:readonly string[];from:string;to:string;every?:boolean}):Promise<StoredCloseDay[]>{
 const ids=uuids(p.employmentIds);
 if(!ids.length)return [];
 const rows=await tx.execute<Omit<StoredCloseDay,'lines'>&{lines:(Omit<ClosedLine,'payItem'|'amount'|'unrounded'>&{payItem:ClosedLine['payItem'];amount:ClosedLine['amount'];unrounded:number|null})[]}>(sql`select r.employment_id::text as "employmentId",r.company_id::text as "companyId",r.attendance_date::text as date,r.revision,
   r.late_in as "lateIn",r.early_out as "earlyOut",r.absent,r.overtime,r.payroll,r.missing_clock as "missingClock",r.remark,r.closed_by::text as "closedBy",to_json(r.closed_at)#>>'{}' as "closedAt",r.job_id::text as "jobId",r.source_digest as "sourceDigest",
   coalesce((select jsonb_agg(jsonb_build_object('key',l.line_key,'category',l.category,'payMonth',l.pay_month,'payItem',case when l.pay_component_id is not null then jsonb_build_object('id',l.pay_component_id,'code',l.item_code,'name',l.item_name) end,
     'payItemState',l.item_state,'effect',l.effect,'inputType',l.input_type,'quantity',l.quantity,'unit',l.unit,
     'amount',case l.amount_state when 'shown' then jsonb_build_object('state','shown','amount',l.amount::text) when 'priced_at_payroll' then '{"state":"priced_at_payroll"}'::jsonb when 'not_paid' then '{"state":"not_paid"}'::jsonb end,
     'unrounded',l.unrounded,'source',l.source) order by l.line_no) from attendance_close_line l where l.tenant_id=r.tenant_id and l.employment_id=r.employment_id and l.attendance_date=r.attendance_date and l.revision=r.revision),'[]'::jsonb) as lines
  from attendance_close_result r ${p.every?sql``:sql`join attendance_close c on c.tenant_id=r.tenant_id and c.employment_id=r.employment_id and c.attendance_date=r.attendance_date and c.revision=r.revision and c.state='closed'`}
  where r.tenant_id=${ctx.tenantId}::uuid and r.employment_id=any(${uuidArrayParam(ids)}) and r.attendance_date between ${p.from}::date and ${p.to}::date order by r.employment_id,r.attendance_date,r.revision`);
 return Array.from(rows,row=>({...row,lines:row.lines.map(({unrounded,...line}):ClosedLine=>({...line,...(unrounded===null?{}:{unrounded})}))}));
}
export const storedCloseDays=(ctx:SessionContext,p:{employmentIds:readonly string[];from:string;to:string})=>withAttendanceTenant(ctx,tx=>storedCloseDaysTx(tx,ctx,p));

export type CloseHistoryEntry=
 |{kind:'closed';at:string;by:string|null;revision:number;missingClock:'in'|'out'|null;remark:string|null;/** Against the close before it. Null: the first close. */changes:CloseDifference[]|null}
 |{kind:'unlocked';at:string;by:string|null;revision:number;reason:string}
 |{kind:'leave_changed';at:string;by:string|null;revision:number;action:string;/** The leave that changed. Null: the reader may not see it. */leave:LeaveNamed|null;/** The leave that took its place on the date, when one leave replaced another. */replacedBy:LeaveNamed|null};
/** A leave type with its names in the other languages. */
export type LeaveNamed={name:string;i18n:Record<string,{name:string}>|null};
/** Everything that happened to one date, oldest first: who, when, why, and what the next close changed. The differences are worked out from the
 * stored results, which never change. */
export const attendanceCloseHistory=(ctx:SessionContext,p:{employmentId:string;date:string})=>withAttendanceTenant(ctx,async(tx):Promise<CloseHistoryEntry[]>=>{
 if(!isCalendarDate(p.date))throw new AttendanceCloseRefused('range','Choose the date again.');
 const days=await storedCloseDaysTx(tx,ctx,{employmentIds:[p.employmentId],from:p.date,to:p.date,every:true});
 // A leave that was replaced on some of its dates is split: the part of this date says which leave took them (11220).
 const events=Array.from(await tx.execute<{kind:'unlocked'|'leave_changed';at:string;by:string|null;revision:number;reason:string|null;action:string|null;leave:LeaveNamed|null;replacedBy:LeaveNamed|null}>(sql`select v.kind,to_json(v.created_at)#>>'{}' as at,v.actor_user_id::text as by,v.revision,v.reason,v.leave_action as action,
   case when t.id is not null then jsonb_build_object('name',t.name,'i18n',t.i18n) end as leave,
   case when v.leave_action='replacement' then (select jsonb_build_object('name',bt.name,'i18n',bt.i18n) from leave_request part join leave_request taken on taken.id=part.replaced_by_request_id join leave_type bt on bt.id=taken.leave_type_id
    where part.tenant_id=r.tenant_id and part.employment_id=r.employment_id and (part.id=r.id or part.parent_group_id=r.parent_group_id) and v.attendance_date between part.start_date and part.end_date order by part.id limit 1) end as "replacedBy"
  from attendance_close_event v left join leave_request r on r.id=v.leave_request_id and r.tenant_id=v.tenant_id left join leave_type t on t.id=r.leave_type_id
  where v.tenant_id=${ctx.tenantId}::uuid and v.employment_id=${p.employmentId}::uuid and v.attendance_date=${p.date}::date order by v.created_at,v.id`));
 const names=await actorDisplayNamesTx(tx,[...new Set([...days.map(day=>day.closedBy),...events.flatMap(event=>event.by??[])])]),nameOf=(id:string|null)=>id?names.get(id.toLowerCase())??null:null;
 const entries:CloseHistoryEntry[]=[...days.map((day,index):CloseHistoryEntry=>({kind:'closed',at:day.closedAt,by:nameOf(day.closedBy),revision:day.revision,missingClock:day.missingClock,remark:day.remark,changes:index?closeDifferences(days[index-1],day):null})),
  ...events.map((event):CloseHistoryEntry=>event.kind==='unlocked'?{kind:'unlocked',at:event.at,by:nameOf(event.by),revision:event.revision,reason:event.reason!}:{kind:'leave_changed',at:event.at,by:nameOf(event.by),revision:event.revision,action:event.action!,leave:event.leave,replacedBy:event.replacedBy})];
 const order=(entry:CloseHistoryEntry)=>entry.kind==='closed'?0:entry.kind==='leave_changed'?1:2;
 return entries.sort((a,b)=>a.revision-b.revision||order(a)-order(b)||Date.parse(a.at)-Date.parse(b.at));
});
