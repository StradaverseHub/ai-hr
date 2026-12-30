/**
 * Board 1d8bcf8e — Attendance > Approve On Behalf: every approver with attendance requests waiting that the caller may decide
 * for them, how many, and the requests of the one approver that is open.
 *
 * WHO MAY SEE AND DECIDE WHAT IS NOT DECIDED HERE. The rule is the database's own, asked again for every decision:
 * app.attendance_workflow_on_behalf_slot (migration 5142, over the open-slot rule of 0592 and 10340). Asking it for each
 * request and approver would be one security function per row, so this statement states the same rule once for the set:
 *   - the request is waiting (routing 3 or 4) and its current level still asks this approver: not decided, not refused, their
 *     turn in a level that goes in order or source by source;
 *   - the caller is not the applicant, not who filed it, not that approver, and has decided no level of it;
 *   - the caller is HR of the request's company, or sees the applicant and has the approver beneath them in the
 *     administrative reporting line; and holds attendance.approve_on_behalf for that company;
 *   - the approver's employment is active.
 * test/attendance-on-behalf-pending-1d8bcf8e.test.ts compares the two, request by request, over a mixed set.
 *
 * The approver is the one the level asks NOW: a slot that was handed over counts for whoever it was handed to. A level that
 * asks "HR administrators" in general has no approver to act for and stays in Approvals.
 *
 * ORDINARY READ: the caller's own row security applies to every table; no privileged function was added for it. An approver
 * whose employment the caller cannot read (HR of one company, an approver employed by another) is named as the request froze
 * them, without an Employee ID; whether they are still active is asked of the authority itself, once for each such approver.
 * An applicant employed by another company than the request's is named by app.attendance_application_subject, as in Approvals.
 *
 * COST: one statement whatever the number of companies, approvers and requests. The requests are found by the index of those
 * still waiting (11130), so decided ones and other companies' never reach the read rules, and of those the rule on
 * the visible people is asked first: the function of each request is asked only where the applicant is not one of them. An approver
 * carries their own requests, so nothing is looked up by approver again. The company tree is walked only for a company the caller's
 * own roles do not name.
 * test/attendance-on-behalf-read-budget-1d8bcf8e.test.ts measures it.
 */
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { anyUuid } from '../db/sql-arrays';
import { ON_BEHALF_APPROVERS_PER_PAGE, ON_BEHALF_REQUESTS_PER_PAGE, type OnBehalfFilters, type OnBehalfPosition, type OnBehalfQuery, type OnBehalfRequestType } from '../lib/attendance-on-behalf-query';
import { keysetSlice } from '../lib/pagination';
import type { AttendanceRequestKind } from '../db/schema';
import { administrativeDownline, permittedCompaniesTx } from './attendance-on-behalf-permission';
import { employeeSearchSql } from './employee-search-sql';

export type OnBehalfApprover = {
  employmentId: string; name: string;
  /** Null when none is recorded, and for an approver of a company the caller does not look after. */
  employeeCode: string | null;
  requests: number;
  /** Whole Malaysian calendar days the longest-waiting request has waited. */
  waitedDays: number;
};
export type OnBehalfRequest = {
  correctionId: string;
  /** What a decision names: the level and the approver's place in it. */
  stageIndex: number; slot: string;
  steps: number;
  employee: string; employeeCode: string | null;
  applicationType: OnBehalfRequestType; requestKind: AttendanceRequestKind | null; attendanceDate: string; requestedOtMinutes: number | null;
  /** Who filed it for the employee; null when the employee filed it. */
  submittedByName: string | null;
  submittedAt: Date;
  /** When it reached this level; null for a request from before that was recorded. */
  pendingSince: Date | null;
  /** The other approvers the same level is asking now. */
  alsoWaitingFor: string[];
  /** Dates in the overtime application this row belongs to; null for a request of its own. */
  applicationDates: number | null;
};
type Neighbours = { hasPrev: boolean; hasNext: boolean };
export type OnBehalfApprovals = {
  /** Over everything the filters match, not the page: approvers, and different requests. */
  approvers: number; requests: number;
  /** Requests listed under more than one approver, and the most approvers one of them has. */
  shared: { requests: number; most: number };
  page: Neighbours & { rows: OnBehalfApprover[] };
  /** The approver the address opens, wherever they stand in the list; null when nothing the filters match waits for them. */
  opened: (Neighbours & { approver: OnBehalfApprover; rows: OnBehalfRequest[] }) | null;
};

const TODAY = sql`(now() at time zone 'Asia/Kuala_Lumpur')::date`;
/** The instant a Malaysian calendar day begins. */
const dayStart = (day: SQL) => sql`(${day})::timestamp at time zone 'Asia/Kuala_Lumpur'`;

/** The conditions on a request, over `w`, `c`, `subject` and `away` of the statement below. */
function requestFilters(f: OnBehalfFilters): SQL {
  const parts: SQL[] = [];
  if (f.type) parts.push(sql`and w.application_type=${f.type}`);
  if (f.from) parts.push(sql`and c.created_at>=${dayStart(sql`${f.from}::date`)}`);
  if (f.to) parts.push(sql`and c.created_at<${dayStart(sql`${f.to}::date+1`)}`);
  // A request from before the level's own clock was recorded has waited since it was filed.
  if (f.waiting) parts.push(sql`and coalesce(w.stage_reached_at,c.created_at)<${dayStart(sql`${TODAY}-${f.waiting}::integer+1`)}`);
  if (f.employee?.trim()) parts.push(sql`and (select ${employeeSearchSql(f.employee, sql`coalesce(named.full_name,away.who->>'employee')`, sql`coalesce(subject.employee_code,away.who->>'employee_code')`)}
    from (select 1) one left join person named on named.id=subject.person_id and named.tenant_id=subject.tenant_id)`);
  return sql.join(parts, sql` `);
}

/** One page of a ranked list, by the row it continues after or steps back before. The whole list is ranked in memory, so the
 *  row's place is known. A row that has left the list (it was decided) opens the first page, and so does a step past an end:
 *  deciding the last request of the last page never leaves an empty one. */
function pageOf(ranked: SQL, id: SQL, at: OnBehalfPosition, limit: number) {
  const end = at.before ? sql`1` : sql`(select max(last.rank) from ${ranked} last)`;
  const anchor = sql`(select nullif(anchor.rank,${end}) from ${ranked} anchor where anchor.${id}=${at.after ?? at.before ?? null}::uuid)`;
  const rows = at.before
    ? sql`select r.* from ${ranked} r where r.rank<${anchor} or ${anchor} is null order by case when ${anchor} is null then r.rank else -r.rank end limit ${limit + 1}`
    : sql`select r.* from ${ranked} r where r.rank>coalesce(${anchor},0) order by r.rank limit ${limit + 1}`;
  return { rows, found: sql`${anchor} is not null` };
}
/** The rows arrive in list order; keysetSlice takes a step back in reading order, the row nearest the anchor first. */
function cut<T>(rows: T[], at: OnBehalfPosition, found: boolean, limit: number) {
  return keysetSlice(at.before && found ? [...rows].reverse() : rows, { limit, after: at.after, before: at.before, last: false }, found);
}

/** Null when the caller holds attendance.approve_on_behalf for no company. */
export async function attendanceOnBehalfPending(ctx: SessionContext, query: Pick<OnBehalfQuery, 'filters' | 'open'> & Partial<Pick<OnBehalfQuery, 'approvers' | 'requests'>>): Promise<OnBehalfApprovals | null> {
  const { userId, personId } = ctx;
  if (!userId || !personId) return null;
  const { filters } = query, approversAt = query.approvers ?? {}, requestsAt = query.requests ?? {};
  return withTenant(ctx, async tx => {
    // Many requests are read here: the list of visible people is asked before the function of each request (11130). It opens nothing.
    // First of all, as a shared read hands a transaction with a setting of its own back to its owner.
    await tx.execute(sql`select set_config('app.attendance_visible_first','on',true)`);
    const permitted = await permittedCompaniesTx(tx, ctx, 'approve');
    if (!permitted.length) return null;
    const me = sql`${personId}::uuid`, mine = (d: SQL, user: SQL) => sql`(${d}.actual_user_id=${user} or ${d}.actual_person_id=${me})`;
    const bySource = sql`(w.routing_version=4 and coalesce(w.level->>'sequentialSources','')='true')`;
    const approvers = pageOf(sql`ranked`, sql`approver`, approversAt, ON_BEHALF_APPROVERS_PER_PAGE);
    const requests = pageOf(sql`opened`, sql`correction_id`, requestsAt, ON_BEHALF_REQUESTS_PER_PAGE);
    const approverJson = (r: SQL) => sql`jsonb_build_object('employmentId',${r}.approver,'name',${r}.name,'employeeCode',${r}.code,'requests',${r}.requests,
      'waitedDays',greatest(0,${TODAY}-(${r}.since at time zone 'Asia/Kuala_Lumpur')::date))`;
    type Json = { approvers: number; requests: number; shared: number; most: number; page: OnBehalfApprover[]; pageFound: boolean; approver: OnBehalfApprover | null;
      rows: (Omit<OnBehalfRequest, 'submittedAt' | 'pendingSince'> & { submittedAt: string; pendingSince: string | null })[]; rowsFound: boolean };
    const [read] = await tx.execute<Json>(sql`with managed as materialized (select app.employment_admin_maps(true)->'a' as companies),
     hr_role as materialized (select r.company_id from role_assignment r where r.app_user_id=${userId}::uuid and r.tenant_id=app.current_tenant_id() and r.role::text in ('hr_admin','super_admin')),
     hr_company as materialized (
      select c.id from company c cross join managed where c.tenant_id=app.current_tenant_id() and ${anyUuid(sql`c.id`, permitted)}
       and (managed.companies->'all' is not null or managed.companies->'ids'->c.id::text is not null)
       and (exists(select 1 from hr_role r where r.company_id is null or r.company_id=c.id) or exists(select 1 from hr_role r where app.is_company_descendant(c.id,r.company_id)))
     ), line as materialized (${administrativeDownline(personId)}),
     waiting as materialized (
      select w.id,w.correction_id,w.employment_id,w.current_stage,w.routing_version,w.application_type,jsonb_array_length(w.stages) as steps,w.stages->w.current_stage as level,
       w.company_id=any(array(select h.id from hr_company h)) as hr,coalesce(subject.person_id::text,away.who->>'person_id') as subject_person,away.who as away,
       c.created_at,w.stage_reached_at,coalesce(w.stage_reached_at,c.created_at) as since,c.attendance_date,c.request_kind,c.requested_ot_minutes,c.submitted_by_name,c.overtime_application_id,
       handed.slots as handed,decided.slots as decided
      from attendance_workflow_request w
       join attendance_correction c on c.id=w.correction_id and c.tenant_id=w.tenant_id
       left join employment subject on subject.id=w.employment_id and subject.tenant_id=w.tenant_id
       cross join lateral (select case when subject.id is null then (select to_jsonb(o) from app.attendance_application_subject(w.correction_id) o) end as who limit 1) away
       cross join lateral (select jsonb_object_agg(d.participant_slot,d.decision) filter (where d.stage_index=w.current_stage) as slots,bool_or(${mine(sql`d`, sql`${userId}::uuid`)}) as mine
        from attendance_workflow_participant_decision d where d.request_id=w.id and d.tenant_id=w.tenant_id and (d.stage_index=w.current_stage or ${mine(sql`d`, sql`${userId}::uuid`)})) decided
       cross join lateral (select count(*) as found from attendance_workflow_decision d
        where d.request_id=w.id and d.tenant_id=w.tenant_id and (d.stage_index=w.current_stage or ${mine(sql`d`, sql`${userId}::text`)})) closed
       cross join lateral (select jsonb_object_agg(latest.participant_slot,latest.assigned) as slots from (
         select distinct on (r.participant_slot) r.participant_slot,r.assigned from attendance_workflow_participant_reassignment r
         where r.request_id=w.id and r.tenant_id=w.tenant_id and r.stage_index=w.current_stage order by r.participant_slot,r.occurred_at desc,r.id desc) latest) handed
      where w.tenant_id=app.current_tenant_id() and ${anyUuid(sql`w.company_id`, permitted)}
       and (w.company_id=any(array(select h.id from hr_company h)) or w.employment_id=any((select app.access_visible_employment_ids())::uuid[]))
       and w.routing_version in (3,4) and c.status='pending' and w.current_stage<jsonb_array_length(w.stages) and (select app.principal_snapshot_current())
       and coalesce(subject.person_id::text,away.who->>'person_id')<>${personId}::text and c.submitted_by_person_id is distinct from ${me} and decided.mine is not true and closed.found=0
       ${requestFilters(filters)}
     ), slot as (
      select w.id,w.correction_id,w.hr,w.subject_person,w.since,w.created_at,w.routing_version,w.level->>'mode' as mode,${bySource} as by_source,
       a.ordinality,(a.frozen->>'sourceIndex')::integer as source,coalesce(w.handed->(a.frozen->>'slot'),a.frozen) as actor,w.decided->>(a.frozen->>'slot') as decision
      from waiting w cross join lateral jsonb_array_elements(w.level->'approvers') with ordinality a(frozen,ordinality)
      where w.decided is null or (w.decided->(w.current_stage::text||':hr') is null and (w.level->>'mode' is distinct from 'any_one' or ${bySource})
       and not exists(select 1 from jsonb_each_text(w.decided) said(slot,decision) where said.decision='rejected'))
     ), turn as (
      select s.*,min(s.ordinality) filter (where s.decision is null) over (partition by s.id) as first_open,
       count(*) over (partition by s.id,s.source) as asked,count(*) filter (where s.decision='approved') over (partition by s.id,s.source) as approved from slot s
     ), source_turn as (
      select t.*,min(t.source) filter (where case when t.mode='any_one' then t.approved=0 else t.approved<t.asked end) over (partition by t.id) as active_source from turn t
     ), open_slot as materialized (
      select t.id,t.correction_id,t.hr,t.subject_person,t.since,t.created_at,t.ordinality,t.actor->>'slot' as slot,t.actor->>'name' as approver_name,t.actor->>'personId' as approver_person,
       case when t.actor->>'kind' in ('direct_manager','specific_employee') and t.actor->>'employmentId'~*'^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then (t.actor->>'employmentId')::uuid end as approver
      from source_turn t where t.decision is null
       and case when t.by_source then t.source=t.active_source when t.mode='any_one' or (t.routing_version=4 and t.mode='all_required') then true else t.ordinality=t.first_open end
     ), allowed as materialized (
      select distinct on (o.id,o.approver) o.* from open_slot o where o.approver is not null and o.approver_person<>${personId}::text and o.approver_person<>o.subject_person
       and (o.hr or o.approver=any(array(select l.id from line l))) order by o.id,o.approver,o.ordinality
     ), approver as materialized (
      select x.approver,x.approver_person,coalesce(p.full_name,x.frozen_name) as name,e.employee_code as code,x.ids,x.corrections,x.slots,x.sinces
      from (select a.approver,a.approver_person,(array_agg(a.approver_name order by a.created_at desc,a.id))[1] as frozen_name,(array_agg(a.correction_id order by a.id))[1] as sample,
        array_agg(a.id order by a.id) as ids,array_agg(a.correction_id order by a.id) as corrections,array_agg(a.slot order by a.id) as slots,array_agg(a.since order by a.id) as sinces from allowed a group by 1,2) x
       left join employment e on e.id=x.approver and e.tenant_id=app.current_tenant_id() left join person p on p.id=e.person_id and p.tenant_id=e.tenant_id
      where case when e.id is null then app.attendance_workflow_on_behalf_slot(x.sample,x.approver) is not null
        else e.person_id::text=x.approver_person and e.blacklisted_at is null and e.hired_on<=${TODAY} and (e.terminated_on is null or e.terminated_on>${TODAY}) end
       and ${employeeSearchSql(filters.approver, sql`coalesce(p.full_name,x.frozen_name)`, sql`e.employee_code`)}
     ), listed as materialized (
      select a.id,a.correction_id,a.slot,a.since,who.approver,who.name,who.code from approver who cross join lateral unnest(who.ids,who.corrections,who.slots,who.sinces) a(id,correction_id,slot,since)
     ), ranked as materialized (
      select g.*,row_number() over (order by g.since,g.name,g.approver) as rank from (select l.approver,l.name,l.code,count(*)::int as requests,min(l.since) as since from listed l group by 1,2,3) g
     ), opened as materialized (
      select l.id,l.correction_id,l.slot,l.approver,row_number() over (order by l.since,l.correction_id) as rank from listed l where l.approver=${query.open ?? null}::uuid
     )
     select (select count(*)::int from ranked) as approvers,(select count(distinct l.id)::int from listed l) as requests,s.requests as shared,s.most,
      (select coalesce(jsonb_agg(${approverJson(sql`r`)} order by r.rank),'[]') from (${approvers.rows}) r) as page,${approvers.found} as "pageFound",
      (select ${approverJson(sql`r`)} from ranked r where r.approver=${query.open ?? null}::uuid) as approver,
      (select coalesce(jsonb_agg(jsonb_build_object('correctionId',o.correction_id,'stageIndex',w.current_stage,'slot',o.slot,'steps',w.steps,'employee',coalesce(p.full_name,w.away->>'employee'),'employeeCode',coalesce(e.employee_code,w.away->>'employee_code'),
        'applicationType',w.application_type,'requestKind',w.request_kind,'attendanceDate',w.attendance_date,'requestedOtMinutes',w.requested_ot_minutes,
        'submittedByName',w.submitted_by_name,'submittedAt',w.created_at,'pendingSince',w.stage_reached_at,
        'alsoWaitingFor',(select coalesce(jsonb_agg(distinct coalesce(who.name,other.approver_name)),'[]') from open_slot other left join approver who on who.approver=other.approver and who.approver_person=other.approver_person where other.id=o.id and other.approver<>o.approver),
        'applicationDates',case when w.overtime_application_id is not null then (select count(*) from attendance_correction filed where filed.overtime_application_id=w.overtime_application_id and filed.tenant_id=app.current_tenant_id()) end) order by o.rank),'[]')
       from (${requests.rows}) o join waiting w on w.id=o.id left join employment e on e.id=w.employment_id and e.tenant_id=app.current_tenant_id() left join person p on p.id=e.person_id and p.tenant_id=e.tenant_id) as rows,${requests.found} as "rowsFound"
     from (select count(*)::int as requests,coalesce(max(x.approvers),0)::int as most from (select count(*) as approvers from listed l group by l.id having count(*)>1) x) s`);
    const page = cut(read.page, approversAt, read.pageFound, ON_BEHALF_APPROVERS_PER_PAGE);
    const rows = cut(read.rows, requestsAt, read.rowsFound, ON_BEHALF_REQUESTS_PER_PAGE);
    return {
      approvers: read.approvers, requests: read.requests, shared: { requests: read.shared, most: read.most }, page,
      opened: read.approver && { ...rows, approver: read.approver, rows: rows.rows.map(r => ({ ...r, submittedAt: new Date(r.submittedAt), pendingSince: r.pendingSince === null ? null : new Date(r.pendingSince) })) },
    };
  }, { readOnlySnapshot: true });
}
