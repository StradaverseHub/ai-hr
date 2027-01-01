/**
 * Board ff39792c — Leave > Leave Calendar: who is on approved leave on which day. READ ONLY: nothing here writes, and no
 * function returns anything a write needs. The reason, the remark and the document of a request are never read.
 *
 * WHO SEES WHOM is `leaveCalendarScopeSql`, and only that. It is one relation, `calendar_scope`, that the grid, the list, the
 * day panel, the details, the counts, the employee search and the filter choices all join. A request, a day, an employee or a leave
 * type named in the address is looked up inside it, so what is outside it reads as nothing, the same as what does not exist.
 *   - An HR administrator or Super Admin: every employee of the companies their role covers, within the companies chosen in the
 *     header (the admission of Employee Leave Record and Application History, core/leave-inquiry.ts).
 *   - Everybody, those administrators too: their own leave; the people who report to them, directly or through others; and the
 *     people whose department is headed by them or sits below one they head.
 * Row security decides every row again, so the relation can only be narrower than what the person may already read. It IS
 * narrower for a manager: row security also lets them read the rest of their own department, which this page leaves out (D1).
 * It lets a stand-in read the requests they may decide, too; those people are not in the relation either.
 *
 * WHAT IS APPROVED is `approvedLeaveSql`, and only that. A date is on leave when the request is not cancelled or rejected AND
 * the date itself is approved: its own row when the request is decided date by date, or the request when it has no such rows.
 * Neither is enough alone: a request that was cancelled whole can have date rows that still say approved (which is why
 * app.leave_calendar_presence is not used). The parts a cancellation of some days leaves are requests of their own, each with
 * its own status. A request to cancel that still waits changes nothing.
 *
 * A PERSON IS ON A DAY ONCE, whatever number of requests cover it: an emergency leave taken half from Annual Leave and half
 * unpaid is two requests over the same dates, and one person away.
 *
 * ONE SNAPSHOT. The whole screen is one read-only transaction. The number of statements does not grow with companies, people
 * or days; the three people of a day and the day's count come from the same statement.
 */
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { anyUuid, uuidArrayParam } from '../db/sql-arrays';
import { isAdmin } from '../lib/authz-model';
import { LEAVE_CALENDAR_DAY_PAGE, LEAVE_CALENDAR_DAY_SHOWN, LEAVE_CALENDAR_MAX_PAGE, LEAVE_CALENDAR_SEARCH_MAX, LEAVE_CALENDAR_SEARCH_ROWS, addIsoDays, calendarPeriod, dayPartOf, isoDaysBetween, rangeProblem,
  type CalendarDay, type DayLeave, type LeaveCalendarQuery, type StoredDuration } from '../lib/leave-calendar';
import { InquiryQueryError } from '../lib/leave-inquiry-query';
import { isPartiallyApproved } from '../lib/my-leave-history';
import { keysetReadLimit, keysetSlice, type KeysetPageQuery, type KeysetRead } from '../lib/pagination';
import { employeeSearchSql } from './employee-selection';
import { admittedInquiryCompaniesTx } from './leave-inquiry';
import { applicationPerDateOutcomesTx, splitRootsTx } from './my-leave';
import { ownPersonPredicate } from './own-person';
import { listLeaveTypes } from './read';

// ── Who sees whom ────────────────────────────────────────────────────────────────────────────────────────────────────

type LeaveCalendarViewer = {
  ctx: SessionContext;
  /** The companies this person administers, among the ones chosen in the header. Empty for everybody who is not HR. */
  hrCompanyIds: readonly string[];
  /** The companies offered in the header and not chosen: their people are left out of the personal part as well. */
  hiddenCompanyIds: readonly string[];
  /** The answer of `calendar_scope` for somebody who is not HR, once this snapshot has worked it out. The next statements name it
   * instead of walking the lines again; row security still decides every row they read. */
  resolvedIds?: readonly string[];
};

/** The assignment in force today: a move dated later has not happened yet, and one that was replaced never does. */
const placeNow = (a: string) => sql.raw(`${a}.superseded_at is null and ${a}.valid_from<=current_date and (${a}.valid_to is null or ${a}.valid_to>current_date)`);
const lineNow = (l: string) => sql.raw(`${l}.line_type='administrative' and ${l}.superseded_at is null and ${l}.valid_from<=current_date and (${l}.valid_to is null or ${l}.valid_to>current_date)`);

/**
 * `calendar_scope(id)`: the employments this person sees on the calendar. Goes after `with recursive`.
 *
 * `calendar_readable` is what row security lets this person read, asked once. Everything else is taken from it, so nothing can be wider.
 * The walk down starts at the person's own current employments and takes current administrative lines only, never a stand-in or
 * a dotted line. It stops at an employee who cannot be read or has left. `union` ends it at a loop.
 */
function leaveCalendarScopeSql({ ctx, hrCompanyIds, hiddenCompanyIds, resolvedIds }: LeaveCalendarViewer): SQL {
  if (resolvedIds) return sql`calendar_scope(id) as materialized (select unnest(${uuidArrayParam(resolvedIds)}))`;
  return sql`calendar_readable(id,person_id,company_id,active) as materialized (select e.id,e.person_id,e.company_id,e.terminated_on is null from employment e),
    calendar_own(id,active) as materialized (
      select e.id,e.active from calendar_readable e where ${ownPersonPredicate(ctx)} and e.person_id=${ctx.personId ?? null}::uuid
    ), calendar_line(id) as (
      select o.id from calendar_own o where o.active
      union
      select l.subordinate_employment_id from calendar_line c join reporting_line l on l.manager_employment_id=c.id and ${lineNow('l')}
        join calendar_readable e on e.id=l.subordinate_employment_id and e.active
    ), calendar_department(id) as (
      select d.id from department d join calendar_own o on o.id=d.head_employment_id and o.active
      union
      select d.id from calendar_department c join department d on d.parent_department_id=c.id
    ), calendar_scope(id) as materialized (
      select e.id from calendar_readable e where ${anyUuid(sql`e.company_id`, hrCompanyIds)} or (e.id in (
        select o.id from calendar_own o union select c.id from calendar_line c
        union select a.employment_id from calendar_department c join assignment a on a.department_id=c.id and ${placeNow('a')}
      ) and not ${anyUuid(sql`e.company_id`, hiddenCompanyIds)})
    )`;
}

// ── What is approved ─────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * `calendar_run(request_id,run_from,run_to)`: the approved dates of the requests that `where` picks out of the scope, as runs
 * of days that follow each other, and `calendar_request`, the requests themselves. Goes after `leaveCalendarScopeSql`.
 *
 * Leave runs from its first day to its last with the weekends and holidays between, which have no row of their own. A run of a
 * request decided date by date ends at a date that is not approved. Nothing is shown after an employee's last day.
 */
function approvedLeaveSql(where: SQL): SQL {
  return sql`calendar_request as materialized (
      select lr.id,lr.employment_id,e.person_id,e.employee_code,e.terminated_on,lr.leave_type_id,lr.start_date,lr.end_date,lr.days,lr.duration_type,lr.half_day_edge,lr.hours,lr.parent_group_id,lr.status
      from calendar_scope s join employment e on e.id=s.id join leave_request lr on lr.employment_id=e.id
      where lr.status not in ('rejected','cancelled') and ${where}
    ), calendar_date as materialized (
      select d.leave_request_id as request_id,d.leave_date,d.days,d.status='approved' as approved,
        count(*) filter (where d.status<>'approved') over (partition by d.leave_request_id order by d.leave_date) as refused_before,
        min(d.leave_date) over (partition by d.leave_request_id) as first_date,max(d.leave_date) over (partition by d.leave_request_id) as last_date
      from calendar_request q join leave_request_date d on d.leave_request_id=q.id
    ), calendar_run(request_id,run_from,run_to) as materialized (
      select r.id,r.run_from,r.run_to from (
        select q.id,q.start_date as run_from,least(q.end_date,q.terminated_on) as run_to from calendar_request q
          where q.status='approved' and not exists(select 1 from calendar_date d where d.request_id=q.id)
        union all
        select q.id,case when g.a=g.first_date then q.start_date else g.a end,least(case when g.b=g.last_date then q.end_date else g.b end,q.terminated_on)
          from (select d.request_id,min(d.leave_date) as a,max(d.leave_date) as b,min(d.first_date) as first_date,min(d.last_date) as last_date
            from calendar_date d where d.approved group by d.request_id,d.refused_before) g join calendar_request q on q.id=g.request_id
      ) r where r.run_from<=r.run_to
    )`;
}

const touching = (from: string, to: string) => sql`lr.start_date<=${to}::date and lr.end_date>=${from}::date`;
/** The filters, over `lr` and `e`: the same for the grid, the day panel and the list, so their counts agree. */
function filterSql(query: LeaveCalendarQuery): SQL {
  const parts: SQL[] = [sql`true`];
  if (query.people.length > 0) parts.push(sql`${anyUuid(sql`e.id`, query.people)}`);
  if (query.companyId) parts.push(sql`e.company_id=${query.companyId}::uuid`);
  if (query.departmentId) parts.push(sql`exists(select 1 from assignment a where a.employment_id=e.id and a.department_id=${query.departmentId}::uuid and ${placeNow('a')})`);
  if (query.team) parts.push(sql`trim(e.org_team)=${query.team}`);
  if (query.leaveTypeId) parts.push(sql`lr.leave_type_id=${query.leaveTypeId}::uuid`);
  return sql.join(parts, sql` and `);
}

/** What one stored request says about a run of its days, in the shape lib/leave-calendar.ts reads. */
const DURATION = sql`q.start_date::text as "startDate",q.end_date::text as "endDate",q.duration_type as "durationType",q.half_day_edge as "halfDayEdge",q.hours::float8 as hours`;
type RunRow = StoredDuration & { requestId: string; leaveTypeId: string; from: string; to: string };
const dayLeave = (r: RunRow, day: string): DayLeave => {
  const part = dayPartOf(r, day);
  return { requestId: r.requestId, leaveTypeId: r.leaveTypeId, part, hours: part === 'hours' ? r.hours : null, from: r.from, to: r.to };
};

/**
 * `calendar_place(day,person_id,name,place,total)`: everybody away on each day of `from`..`to`, numbered in the order every view
 * uses: leave of more than one day first, then by name, then by id.
 */
const placesSql = (from: string, to: string): SQL => sql`calendar_place as (
    select a.day,a.person_id,p.full_name as name,row_number() over (partition by a.day order by a.several desc,p.full_name,a.person_id)::int as place,
      count(*) over (partition by a.day)::int as total
    from (select g.day::date as day,q.person_id,bool_or(r.run_from<r.run_to) as several from calendar_run r join calendar_request q on q.id=r.request_id
        cross join lateral generate_series(greatest(r.run_from,${from}::date)::timestamp,least(r.run_to,${to}::date)::timestamp,interval '1 day') g(day)
        group by 1,2) a join person p on p.id=a.person_id
  )`;

/** Every day of the grid: at most three people and how many are away. */
async function gridTx(tx: Tx, viewer: LeaveCalendarViewer, query: LeaveCalendarQuery, from: string, to: string): Promise<CalendarDay[]> {
  const rows = await tx.execute<RunRow & { day: string; place: number; total: number; personId: string; name: string }>(sql`with recursive ${leaveCalendarScopeSql(viewer)},
    ${approvedLeaveSql(sql`${touching(from, to)} and ${filterSql(query)}`)}, ${placesSql(from, to)}
    select k.day::text as day,k.place,k.total,k.person_id as "personId",k.name,q.id as "requestId",q.leave_type_id as "leaveTypeId",r.run_from::text as "from",r.run_to::text as "to",${DURATION}
    from calendar_place k join calendar_request q on q.person_id=k.person_id join calendar_run r on r.request_id=q.id and k.day between r.run_from and r.run_to
    where k.place<=${LEAVE_CALENDAR_DAY_SHOWN} order by k.day,k.place,r.run_from,q.start_date,q.leave_type_id,q.id`);
  const days = new Map<string, CalendarDay>(Array.from({ length: isoDaysBetween(from, to) + 1 }, (_, i) => addIsoDays(from, i)).map((day) => [day, { day, total: 0, shown: [] }]));
  for (const r of rows) {
    const day = days.get(r.day)!;
    day.total = r.total;
    if (day.shown.length < r.place) day.shown.push({ personId: r.personId, name: r.name, leaves: [] });
    day.shown[r.place - 1]!.leaves.push(dayLeave(r, r.day));
  }
  return [...days.values()];
}

export type LeaveCalendarDayRow = { personId: string; name: string; employeeCode: string | null; leaves: DayLeave[] };
export type LeaveCalendarDayPanel = { day: string; total: number; rows: LeaveCalendarDayRow[]; read: KeysetRead };

/** Everybody away on one day, a page at a time: the same people, in the same order, as the grid counts. */
async function dayPanelTx(tx: Tx, viewer: LeaveCalendarViewer, query: LeaveCalendarQuery, day: string): Promise<LeaveCalendarDayPanel> {
  const q = query.dayPage, anchor = q.after ?? q.before ?? null, back = q.before !== undefined;
  const rows = await tx.execute<{ total: number; anchorFound: boolean; place: number | null; personId: string; name: string; employeeCode: string | null; run: RunRow }>(sql`with recursive ${leaveCalendarScopeSql(viewer)},
    ${approvedLeaveSql(sql`${touching(day, day)} and ${filterSql(query)}`)}, ${placesSql(day, day)},
    calendar_all as materialized (select k.* from calendar_place k),
    calendar_anchor as (select max(k.place) as place from calendar_all k where k.person_id=${anchor}::uuid),
    calendar_page as (select k.* from calendar_all k,calendar_anchor a
      where a.place is null or ${back ? sql`k.place<a.place` : sql`k.place>a.place`} order by ${back ? sql`case when a.place is null then k.place else -k.place end` : sql`k.place`} limit ${keysetReadLimit(q)})
    select (select count(*)::int from calendar_all) as total,a.place is not null as "anchorFound",k.place,k.person_id as "personId",k.name,q.employee_code as "employeeCode",
      case when q.id is not null then (select to_jsonb(x) from (select q.id as "requestId",q.leave_type_id as "leaveTypeId",r.run_from::text as "from",r.run_to::text as "to",${DURATION}) x) end as run
    from calendar_anchor a left join calendar_page k on true
      left join (calendar_request q join calendar_run r on r.request_id=q.id and ${day}::date between r.run_from and r.run_to) on q.person_id=k.person_id
    order by k.place,r.run_from,q.start_date,q.leave_type_id,q.id`);
  const people = new Map<string, LeaveCalendarDayRow>();
  for (const r of rows) {
    if (r.place === null) continue;
    const person = people.get(r.personId) ?? { personId: r.personId, name: r.name, employeeCode: r.employeeCode, leaves: [] };
    person.leaves.push(dayLeave(r.run, day));
    people.set(r.personId, person);
  }
  const anchorFound = anchor === null || rows[0]!.anchorFound, inOrder = [...people.values()];
  // A page read backwards has its extra row at the front of the list; keysetSlice takes it from the end.
  const page = keysetSlice(back && anchorFound ? inOrder.reverse() : inOrder, { ...(anchorFound ? q : { last: false }), limit: q.limit }, anchorFound);
  const total = rows[0]!.total;
  return { day, total, rows: page.rows, read: { total: { count: total, capped: false }, hasPrev: page.hasPrev, hasNext: page.hasNext, anchorFound } };
}

export type LeaveCalendarListRow = {
  /** One of the requests of this leave: the address of its details, and the cursor of the list. */
  id: string;
  personId: string;
  name: string;
  employeeCode: string | null;
  department: string | null;
  from: string;
  to: string;
  /** One entry for each run of approved dates of each leave type. */
  leaves: (StoredDuration & { leaveTypeId: string; from: string; to: string })[];
};

/**
 * The List: one row for each leave, under the day it starts. An emergency leave of two types is one leave; the parts of a
 * leave that lost some days are leaves of their own. The range is at most a year and every leave in it has to be put
 * together before it can be sorted, so the count is the exact one.
 */
async function listTx(tx: Tx, viewer: LeaveCalendarViewer, query: LeaveCalendarQuery, from: string, to: string): Promise<{ rows: LeaveCalendarListRow[]; read: KeysetRead }> {
  const read = (q: Pick<KeysetPageQuery, 'after' | 'before' | 'last' | 'limit'>) => {
    const anchor = q.after ?? q.before ?? null, back = q.before !== undefined || q.last;
    return tx.execute<Omit<LeaveCalendarListRow, 'leaves'> & { total: number; anchorFound: boolean; place: number | null; leaves: LeaveCalendarListRow['leaves'] }>(sql`with recursive ${leaveCalendarScopeSql(viewer)},
    ${approvedLeaveSql(sql`${touching(from, to)} and ${filterSql(query)}`)},
    calendar_leave as (
      select min(q.id::text)::uuid as id,q.employment_id,q.person_id,min(q.employee_code) as employee_code,min(r.run_from) as run_from,max(r.run_to) as run_to,array_agg(distinct q.id) as request_ids
      from calendar_request q join calendar_run r on r.request_id=q.id
      group by q.employment_id,q.person_id,coalesce(q.parent_group_id,q.id),q.start_date,q.end_date having bool_or(r.run_from<=${to}::date and r.run_to>=${from}::date)
    ), calendar_all as materialized (
      select l.*,p.full_name as name,row_number() over (order by l.run_from,(l.run_from<l.run_to) desc,p.full_name,l.person_id,l.id)::int as place from calendar_leave l join person p on p.id=l.person_id
    ), calendar_anchor as (select max(k.place) as place from calendar_all k where k.id=${anchor}::uuid),
    calendar_page as (select k.* from calendar_all k,calendar_anchor a
      where a.place is null or ${q.before !== undefined ? sql`k.place<a.place` : sql`k.place>a.place`} order by ${back ? sql`case when a.place is null and not ${q.last ? sql`true` : sql`false`} then k.place else -k.place end` : sql`k.place`} limit ${keysetReadLimit(q)})
    select (select count(*)::int from calendar_all) as total,a.place is not null as "anchorFound",k.place,k.id,k.person_id as "personId",k.name,k.employee_code as "employeeCode",k.run_from::text as "from",k.run_to::text as "to",
      (select d.name from assignment s join department d on d.id=s.department_id where s.employment_id=k.employment_id and ${placeNow('s')} order by s.valid_from desc,s.id limit 1) as department,
      (select jsonb_agg(to_jsonb(x) order by x."from",x."leaveTypeId",x.id) from (select q.id,q.leave_type_id as "leaveTypeId",r.run_from::text as "from",r.run_to::text as "to",${DURATION}
        from calendar_request q join calendar_run r on r.request_id=q.id where q.id=any(k.request_ids)) x) as leaves
    from calendar_anchor a left join calendar_page k on true order by k.place`);
  };
  const q = query.page, rows = await read(q), first = rows[0]!;
  const anchorFound = (q.after ?? q.before) === undefined || first.anchorFound;
  const found = rows.filter((r) => r.place !== null), backwards = anchorFound && (q.before !== undefined || q.last);
  const page = keysetSlice(backwards ? found.reverse() : found, { ...(anchorFound ? q : { last: false }), limit: q.limit }, anchorFound);
  return {
    rows: page.rows.map(({ id, personId, name, employeeCode, department, from: a, to: b, leaves }) => ({ id, personId, name, employeeCode, department, from: a, to: b,
      leaves: leaves.map((l) => ({ leaveTypeId: l.leaveTypeId, from: l.from, to: l.to, startDate: l.startDate, endDate: l.endDate, durationType: l.durationType, halfDayEdge: l.halfDayEdge, hours: l.hours })) })),
    read: { total: { count: first.total, capped: false }, hasPrev: page.hasPrev, hasNext: page.hasNext, anchorFound },
  };
}

export type LeaveCalendarDetails = {
  personId: string;
  name: string;
  employeeCode: string | null;
  position: string | null;
  /** This person's approved leave on these dates, one entry for each request: two for an emergency leave of two types. */
  leaves: (StoredDuration & {
    requestId: string;
    leaveTypeId: string;
    runs: { from: string; to: string }[];
    /** Days counted for the dates shown. Null when the request runs past the last day of employment and its days are not stored one by one. */
    days: number | null;
    /** The last day of employment, when it cuts this leave short. */
    endsWithEmployment: string | null;
    partial: boolean;
    /** The employee asked to cancel some of it and nobody has decided. */
    cancelling: boolean;
  })[];
};

/** The position of an employment today. */
const positionSql = (employment: string) => sql`(select coalesce(nullif(trim(o.label),''),nullif(trim(o.description),''),o.title) from assignment a join position o on o.id=a.position_id
        where a.employment_id=${sql.raw(employment)} and ${placeNow('a')} order by a.valid_from desc,a.id limit 1)`;

/** One leave: the request in the address, when it is in the scope and has approved dates, and what else covers those dates. */
async function detailsTx(tx: Tx, ctx: SessionContext, viewer: LeaveCalendarViewer, requestId: string): Promise<LeaveCalendarDetails | null> {
  type Row = StoredDuration & { requestId: string; leaveTypeId: string; status: string; personId: string; name: string; employeeCode: string | null; position: string | null;
    runs: { from: string; to: string }[]; days: number | null; lastDay: string | null; rejectedDates: boolean; cancelling: boolean };
  const rows = await tx.execute<Row>(sql`with recursive ${leaveCalendarScopeSql(viewer)},
    calendar_asked as materialized (select e.person_id,lr.start_date,lr.end_date from leave_request lr join calendar_scope s on s.id=lr.employment_id join employment e on e.id=s.id where lr.id=${requestId}::uuid),
    ${approvedLeaveSql(sql`exists(select 1 from calendar_asked k where k.person_id=e.person_id and lr.start_date<=k.end_date and lr.end_date>=k.start_date)`)},
    calendar_asked_run as (select r.run_from,r.run_to from calendar_run r where r.request_id=${requestId}::uuid)
    select q.id as "requestId",q.leave_type_id as "leaveTypeId",q.status::text as status,q.person_id as "personId",p.full_name as name,q.employee_code as "employeeCode",${DURATION},
      (select jsonb_agg(jsonb_build_object('from',r.run_from::text,'to',r.run_to::text) order by r.run_from) from calendar_run r where r.request_id=q.id) as runs,
      case when exists(select 1 from calendar_date d where d.request_id=q.id)
          then (select sum(d.days) from calendar_date d where d.request_id=q.id and d.approved and (q.terminated_on is null or d.leave_date<=q.terminated_on))
        when q.terminated_on<q.end_date then null else q.days end::float8 as days,
      case when q.terminated_on<q.end_date then q.terminated_on::text end as "lastDay",
      exists(select 1 from leave_request_date d where d.leave_request_id=q.id and d.status='rejected') as "rejectedDates",
      exists(select 1 from leave_cancellation_request c where c.leave_request_id=q.id and c.status='pending') as cancelling,
      ${positionSql('q.employment_id')} as position
    from calendar_request q join person p on p.id=q.person_id
    where exists(select 1 from calendar_run r join calendar_asked_run k on r.run_from<=k.run_to and r.run_to>=k.run_from where r.request_id=q.id)
    order by (q.id=${requestId}::uuid) desc,q.start_date,q.leave_type_id,q.id`);
  const asked = rows[0];
  if (!asked) return null;
  // "Partially approved" is the application's own outcome, kept by the parts a cancellation of some days left: the rule every other screen reads.
  const roots = await splitRootsTx(tx, ctx, rows.map((r) => r.requestId));
  const outcomes = await applicationPerDateOutcomesTx(tx, ctx, [...new Set([...roots.values()].filter((id): id is string => id !== null))]);
  const outcomeOf = (id: string) => { const root = roots.get(id); return root ? outcomes.get(root) ?? null : null; };
  return {
    personId: asked.personId, name: asked.name, employeeCode: asked.employeeCode, position: asked.position,
    leaves: rows.map((r) => ({
      requestId: r.requestId, leaveTypeId: r.leaveTypeId, startDate: r.startDate, endDate: r.endDate, durationType: r.durationType, halfDayEdge: r.halfDayEdge, hours: r.hours,
      runs: r.runs, days: r.days, endsWithEmployment: r.lastDay, cancelling: r.cancelling,
      partial: isPartiallyApproved({ status: r.status, hasRejectedDates: r.rejectedDates }, { perDateOutcome: outcomeOf(r.requestId) }),
    })),
  };
}

/** An employee who can be chosen on the calendar. */
export type LeaveCalendarPerson = { id: string; name: string; employeeCode: string | null; position: string | null };
/** What HR narrows by. A department without a company is shared by all of them. */
export type LeaveCalendarOrganisation = { companies: { id: string; name: string }[]; departments: { id: string; name: string; companyId: string | null }[]; /** Empty while no employee has a team: the filter is not shown then. */ teams: string[] };
export type LeaveCalendarType = { id: string; code: string; name: string; color: string | null; active: boolean };
export type LeaveCalendarScreen = {
  /** The person can see somebody else's leave: entries carry names. An employee sees only their own, so theirs carry the leave type. */
  seesOthers: boolean;
  /** The leave types that can be chosen. HR: all of them. Everybody else: the ones on approved leave they can see. */
  leaveTypes: LeaveCalendarType[];
  /** The employees chosen, by name, in the order they were chosen. */
  people: LeaveCalendarPerson[];
  /** Null for everybody who is not HR: those filters are not theirs. */
  organisation: LeaveCalendarOrganisation | null;
  /** Something in the address is outside what this person can choose. Nothing is listed, and it is not said whether it exists. */
  unavailable: boolean;
  days: CalendarDay[] | null;
  list: { rows: LeaveCalendarListRow[]; read: KeysetRead } | null;
  dayPanel: LeaveCalendarDayPanel | null;
  /** The opened leave; null when none was asked for, or the one asked for is not theirs to see. */
  details: LeaveCalendarDetails | null;
};

const NOTHING_READ: KeysetRead = { total: { count: 0, capped: false }, hasPrev: false, hasNext: false, anchorFound: true };

/** Who is in the scope of somebody who is not HR, whether that is anybody but themselves, and the leave types of the approved leave in it. */
async function personalChoicesTx(tx: Tx, viewer: LeaveCalendarViewer): Promise<{ scopeIds: string[]; seesOthers: boolean; typeIds: string[] }> {
  const [row] = await tx.execute<{ ids: string[]; others: boolean; types: string[] }>(sql`with recursive ${leaveCalendarScopeSql(viewer)}
    select coalesce((select array_agg(s.id::text) from calendar_scope s),'{}') as ids,exists(select 1 from calendar_scope s where s.id not in (select o.id from calendar_own o)) as others,
      coalesce((select array_agg(distinct lr.leave_type_id::text) from leave_request lr where lr.employment_id in (select s.id from calendar_scope s) and lr.status not in ('rejected','cancelled')
        and case when exists(select 1 from leave_request_date d where d.leave_request_id=lr.id)
          then exists(select 1 from leave_request_date d where d.leave_request_id=lr.id and d.status='approved') else lr.status='approved' end),'{}') as types`);
  return { scopeIds: row!.ids, seesOthers: row!.others, typeIds: row!.types };
}

/** The companies this person administers among the chosen ones; none for everybody else. */
const hrCompaniesTx = async (tx: Tx, ctx: SessionContext, scopeIds: readonly string[]) =>
  isAdmin(ctx) && scopeIds.length > 0 ? admittedInquiryCompaniesTx(tx, ctx, scopeIds) : [];

/** The departments of HR's companies and the teams of the employees in them, in one statement. */
async function organisationTx(tx: Tx, companies: LeaveCalendarOrganisation['companies']): Promise<LeaveCalendarOrganisation> {
  const ids = companies.map((c) => c.id);
  const [row] = await tx.execute<Pick<LeaveCalendarOrganisation, 'departments' | 'teams'>>(sql`select
    coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'companyId',case when d.is_global then null else d.company_id end) order by d.name,d.id)
      from department d where d.archived_at is null and (d.is_global or ${anyUuid(sql`d.company_id`, ids)})),'[]'::jsonb) as departments,
    coalesce((select array_agg(distinct trim(e.org_team) order by trim(e.org_team)) from employment e where ${anyUuid(sql`e.company_id`, ids)} and nullif(trim(e.org_team),'') is not null),'{}') as teams`);
  return { companies: companies.map(({ id, name }) => ({ id, name })), departments: row!.departments, teams: row!.teams };
}

/** The employees of the scope that `where` picks, over `e` and `p`: `rows` of them at most, the ones who have not left first. */
const peopleTx = async (tx: Tx, viewer: LeaveCalendarViewer, where: SQL, rows: number): Promise<LeaveCalendarPerson[]> =>
  [...await tx.execute<LeaveCalendarPerson>(sql`with recursive ${leaveCalendarScopeSql(viewer)}, calendar_found as materialized (
      select e.id,p.full_name as name,e.employee_code,e.terminated_on is null as active from calendar_scope s join employment e on e.id=s.id join person p on p.id=e.person_id
      where ${where} order by e.terminated_on is null desc,p.full_name,e.id limit ${rows}
    ) select f.id,f.name,f.employee_code as "employeeCode",${positionSql('f.id')} as position from calendar_found f order by f.active desc,f.name,f.id`)]
    .map(({ id, name, employeeCode, position }) => ({ id, name, employeeCode, position }));

/** The companies of the header: every one offered, and the ones chosen. */
export type LeaveCalendarCompanies = { allowedIds: readonly string[]; scopeIds: readonly string[] };

/** The whole screen in one read-only snapshot. */
export function leaveCalendar(actor: SessionContext, companies: LeaveCalendarCompanies, query: LeaveCalendarQuery, locale: string): Promise<LeaveCalendarScreen> {
  const ctx = structuredClone(actor), q = structuredClone(query), scopeIds = [...companies.scopeIds], hiddenCompanyIds = companies.allowedIds.filter((id) => !scopeIds.includes(id));
  if (q.page.limit > LEAVE_CALENDAR_MAX_PAGE || q.dayPage.limit > LEAVE_CALENDAR_DAY_PAGE) throw new InquiryQueryError('Invalid page');
  return withTenant(ctx, async (tx) => {
    const hrCompanies = await hrCompaniesTx(tx, ctx, scopeIds), hr = hrCompanies.length > 0;
    const asked: LeaveCalendarViewer = { ctx, hrCompanyIds: hrCompanies.map((c) => c.id), hiddenCompanyIds };
    const personal = hr ? null : await personalChoicesTx(tx, asked);
    const viewer: LeaveCalendarViewer = personal ? { ...asked, resolvedIds: personal.scopeIds } : asked;
    const leaveTypes = (await listLeaveTypes(ctx, { locale, includeArchived: true }, tx))
      .filter((t) => personal === null || personal.typeIds.includes(t.id))
      .map((t) => ({ id: t.id, code: t.code, name: t.name, color: t.color ?? null, active: t.archivedAt == null }));
    const organisation = hr ? await organisationTx(tx, hrCompanies) : null;
    const chosen = q.people.length > 0 ? await peopleTx(tx, viewer, anyUuid(sql`e.id`, q.people), q.people.length) : [];
    const people = q.people.flatMap((id) => chosen.find((p) => p.id === id) ?? []);
    const outside = (id: string | undefined, offered: readonly { id: string }[] | undefined) => id !== undefined && !offered?.some((o) => o.id === id);
    const unavailable = people.length !== q.people.length || outside(q.leaveTypeId, leaveTypes) || outside(q.companyId, organisation?.companies)
      || outside(q.departmentId, organisation?.departments) || (q.team !== undefined && !organisation?.teams.includes(q.team));
    const period = calendarPeriod(q), readable = !unavailable && rangeProblem(q) === null, isList = q.view === 'list';
    return {
      seesOthers: hr || personal!.seesOthers, leaveTypes, people, organisation, unavailable,
      days: isList ? null : readable ? await gridTx(tx, viewer, q, period.readFrom, period.readTo) : [],
      list: !isList ? null : readable ? await listTx(tx, viewer, q, period.from, period.to) : { rows: [], read: NOTHING_READ },
      dayPanel: q.day && !unavailable ? await dayPanelTx(tx, viewer, q, q.day) : null,
      details: q.leaveId ? await detailsTx(tx, ctx, viewer, q.leaveId) : null,
    };
  }, { readOnlySnapshot: true });
}

/** The employments on this person's calendar, by the scope rule alone. For the tests that hold it against what each role may see. */
export function leaveCalendarScope(actor: SessionContext, companies: LeaveCalendarCompanies): Promise<string[]> {
  const ctx = structuredClone(actor), scopeIds = [...companies.scopeIds], hiddenCompanyIds = companies.allowedIds.filter((id) => !scopeIds.includes(id));
  return withTenant(ctx, async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`with recursive ${leaveCalendarScopeSql({ ctx, hrCompanyIds: (await hrCompaniesTx(tx, ctx, scopeIds)).map((c) => c.id), hiddenCompanyIds })} select s.id from calendar_scope s order by s.id`);
    return rows.map((r) => r.id);
  }, { readOnlySnapshot: true });
}

/** The employee search: the people of the calendar whose name or Employee ID holds `search`; the first ones when nothing is typed. `more`: there are others. */
export function leaveCalendarPeople(actor: SessionContext, companies: LeaveCalendarCompanies, search: string): Promise<{ people: LeaveCalendarPerson[]; more: boolean }> {
  const ctx = structuredClone(actor), scopeIds = [...companies.scopeIds], hiddenCompanyIds = companies.allowedIds.filter((id) => !scopeIds.includes(id));
  if (typeof search !== 'string' || search.length > LEAVE_CALENDAR_SEARCH_MAX) throw new InquiryQueryError('Invalid search');
  return withTenant(ctx, async (tx) => {
    const viewer = { ctx, hrCompanyIds: (await hrCompaniesTx(tx, ctx, scopeIds)).map((c) => c.id), hiddenCompanyIds };
    const found = await peopleTx(tx, viewer, employeeSearchSql(search, sql`p.full_name`, sql`e.employee_code`), LEAVE_CALENDAR_SEARCH_ROWS + 1);
    return { people: found.slice(0, LEAVE_CALENDAR_SEARCH_ROWS), more: found.length > LEAVE_CALENDAR_SEARCH_ROWS };
  }, { readOnlySnapshot: true });
}
