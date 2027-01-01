/**
 * Board 40efe4ea — Leave > HR > Application History: the leave applications of every employee in the HR administrator's
 * companies, and who each one is waiting for. READ ONLY: nothing here writes. Since 46df174c HR decides pending ones from this
 * screen (core/leave-application-decisions.ts): each row that waits says which step a decision would close, or why this person
 * may not decide it (`turn`). That is what the screen offers, never a permission: the decision checks everything again.
 *
 * WHO. An HR administrator or Super Admin (the same admission as the leave files, core/leave-inquiry.ts), and only the
 * companies that administrator may read, intersected with the companies chosen in the header. Row security then decides every
 * row again. A manager, an employee and a payroll partner are refused before anything is read.
 *
 * ONE SNAPSHOT. The page of ids is read first (keyset by when the application was made, then its id), with every filter
 * inside that statement; the approvers, level counts and names are read for those ids only. The totals use the same filters
 * except the status, in the same snapshot, so they always agree with the list. Nothing is filtered after paging, and
 * the number of statements does not grow with companies, rows or approvers.
 *
 * FOUR STATUSES (46df174c): the status of the stored application, so every application is in exactly one, and the four totals
 * together are every row the filters leave. Pending is every application still to be decided, whatever number of approvals it
 * has; each row says how many. Approved leave the employee asked to cancel stays under Approved until that is decided:
 * `filters.cancelling` lists only those, and each total is then still the number of rows its own list has.
 * WHO IT WAITS FOR is core/leave-on-behalf.ts leaveStepApproversSql, the rule the decision screens use: everybody whose step is
 * open, so in a level that asks all its people at once, each of them who has not decided (bf9cab9e). An approver who works
 * only in another company is named by app.leave_request_approver_names (10840): their name and Employee ID and nothing else.
 *
 * Rows are stored applications: the parts of an emergency leave, and the parts left by a cancellation of some days, are rows of
 * their own.
 *
 * THE FILE OF LEAVE RECORDS (0c66303a) reads the same rows with the same filters, whole: leaveApplicationRecords below.
 */
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { anyUuid, uuidArrayParam } from '../db/sql-arrays';
import { InquiryQueryError } from '../lib/leave-inquiry-query';
import { APPLICATION_STATUSES, APPLICATION_STATUS_MAX_PAGE, oldestFirst, referenceOf, type ApplicationStatusChoice, type ApplicationStatusFilters,
  type ApplicationStatusQuery, type ApproverFilter, type StatusApprover, type StatusLevel } from '../lib/leave-application-status';
import type { AnnualReplacementMark, AnnualReplacementPreview } from '../lib/leave-annual-replacement';
import { HR_KINDS, stepsOfOneDecision } from '../lib/leave-open-steps';
import { canAdminCancelLeave } from '../lib/leave-status';
import { leaveTypeIs } from '../lib/leave-type-role';
import { isPartiallyApproved } from '../lib/my-leave-history';
import { LIST_COUNT_CAP, cappedTotal, keysetReadLimit, keysetSlice, type KeysetPageQuery, type KeysetRead, type ListTotal } from '../lib/pagination';
import { actorDisplayNameSql } from './actor-display-names';
import { administersCompanySql } from './approvals';
import { annualReplacementsForRequestsTx } from './leave';
import { annualReplacementMarkOf, annualReplacementMarkSql, meetsAnnualLeaveSql } from './leave-annual-replacement';
import { emergencyLeaveGroupOriginOfLrSql } from './leave-group-origin-sql';
import { LEAVE_INQUIRY_EXPORT_LIMIT, admittedInquiryCompaniesTx, refuseLongLeaveFile } from './leave-inquiry';
import { leaveStepApproversSql } from './leave-on-behalf';
import { isHigherSuperiorSql, superiorDepthSql } from './leave-superiors';
import { applicationPerDateOutcomesTx, leaveRejectionsTx, splitRootsTx, type OwnPerDateOutcome, type OwnRejection } from './my-leave';
import { listLeaveTypes } from './read';

export type ApplicationStatusRow = {
  id: string;
  employee: string;
  employeeCode: string | null;
  company: string;
  department: string | null;
  leaveType: string;
  /** One part of an application submitted as Emergency Leave, which is stored as the leave types its days are taken from. The
   *  screen names the submitted type beside the stored one, as My Leave and Approvals do (559b2b0e). */
  emergencyPart: boolean;
  startDate: string;
  endDate: string;
  days: number;
  durationType: string;
  hours: number | null;
  halfDayEdge: string | null;
  appliedAt: Date;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  /** An approved application with some of its dates rejected: the employee reads "Partially approved". */
  partial: boolean;
  /** Approved leave the employee asked to cancel, not decided yet. */
  cancelling: boolean;
  /** Levels of the approval, and how many of them are approved. One without level rows is a single level. */
  levels: number;
  approvedLevels: number;
  /** Who it is waiting for now. Empty when it is not waiting. */
  approvers: StatusApprover[];
  /** Every one of them has to approve, not any one: a level that asks everybody at once, with two or more still to decide. */
  everyone: boolean;
  /** What a decision by this HR administrator would do. Null when nothing about it waits for a decision. */
  turn: ApplicationTurn | null;
  /** a57a182b — its part in approved Sick Leave replacing approved Annual Leave; null when it has none. */
  replacement: AnnualReplacementMark | null;
};

/**
 * 46df174c — what stands between this HR administrator and one application that waits, or the cancellation of approved leave
 * that waits.
 */
export type ApplicationTurn = {
  /** The open step their decision would close, sent with it so that a step that moved on is refused. In a level that asks
   *  everybody at once that is one person's step, not always the first one. Null for an application without steps. */
  stepIndex: number | null;
  /** Why they may not decide it here, the strongest reason first: their own leave (also for a Super Admin), leave they applied
   *  for on the employee's behalf, or an HR role that was not given for the employee's company. */
  barred: 'own' | 'filed' | 'notHr' | null;
  /** It is decided date by date: with Review Dates, one application at a time. */
  byDate: boolean;
  /** The kind of approver whose turn it is when HR decides in somebody else's place; null when the step asks HR, or them. */
  insteadOf: string | null;
};

export type ApplicationStatusDetails = {
  row: ApplicationStatusRow;
  reason: string | null;
  remark: string | null;
  documentName: string | null;
  /** When the application was made and, when it was filed for the employee, by whom. */
  submittedAt: Date | null;
  submittedByName: string | null;
  /** False for a part cut off before the link to its original was recorded: only its own decision is known. */
  originKnown: boolean;
  approval: StatusLevel[];
  /** The dates of a pending application that is decided date by date. Empty for any other. */
  dates: { id: string; leaveDate: string; days: string; status: string; rejectReason: string | null }[];
  /** The final decision, for an application without level rows. */
  decision: Pick<StatusLevel, 'decidedByName' | 'decidedAt' | 'actingMode' | 'onBehalfOfName'> | null;
  rejection: OwnRejection | null;
  perDateOutcome: OwnPerDateOutcome | null;
  /** The request to cancel that is waiting. */
  cancellation: { id: string; requestedAt: Date | null; reason: string | null; dates: string[]; levels: StatusLevel[] } | null;
  cancelled: { at: Date | null; byName: string | null; automatic: boolean; requestedAt: Date | null; reason: string | null } | null;
  /** a57a182b — while it waits: the approved Annual Leave its approval takes dates from, or that stops the approval. */
  annualReplacement: AnnualReplacementPreview | null;
  /** 0c66303a — what cancelling this application for the employee would give back, when HR is offered it here (lib/leave-status.ts
   *  canAdminCancelLeave, for an employee of a company their role covers); otherwise null. An offer, never a permission: adminCancelLeave
   *  checks everything again. `days` is the net of what it took from a balance, and `leaveType` the balance a cancellation gives them
   *  back to (resolveBalanceSourceTypeId, core/leave.ts), which is null when there are none. */
  cancellable: { days: number; leaveType: string | null } | null;
  /** 0c66303a — the days of it that are unpaid because the balance did not cover them (fef49b9a), and the name of the customer's own unpaid
   *  leave type; null when none are. lib/leave-split.ts shows them, as Employee Leave Record did. */
  unpaid: { days: number; leaveType: string | null } | null;
};

export type ApplicationStatusScreen = {
  companies: { id: string; name: string }[];
  departments: { id: string; name: string; companyId: string | null }[];
  leaveTypes: { id: string; name: string; active: boolean }[];
  /** How many applications each status lists with these filters. */
  totals: Record<ApplicationStatusChoice, ListTotal>;
  rows: ApplicationStatusRow[];
  read: KeysetRead;
  /** The chosen approver's name, when the filter names a person this administrator can see on these applications. */
  approverName: string | null;
  /** The opened application; null when none was asked for, or the one asked for is not theirs to read. */
  details: ApplicationStatusDetails | null;
};

const instant = (v: unknown): Date | null => (v == null ? null : v instanceof Date ? v : new Date(String(v)));
const FROM = sql`from leave_request lr join employment e on e.id=lr.employment_id join person p on p.id=e.person_id`;
const CANCELLING = sql`lr.id in (select c.leave_request_id from leave_cancellation_request c where c.status='pending')`;

/** One status, as its list and its total read it. */
const inStatus = (status: ApplicationStatusChoice, { cancelling }: ApplicationStatusFilters): SQL =>
  status === 'approved' && cancelling ? sql`lr.status='approved' and ${CANCELLING}` : sql`lr.status=${sql.raw(`'${status}'`)}`;

/** The deepest level above the first that a waiting step of either kind of request asks a superior at; 1 when none does. */
function deepestAskedSql(): SQL {
  const kinds = (table: string) => sql`select s.approver_kind as kind from ${sql.raw(table)} s where s.status='pending' and ${isHigherSuperiorSql(sql`s.approver_kind`)}
        union all select case when jsonb_typeof(o.entry)='string' then o.entry#>>'{}' else o.entry->>'kind' end from ${sql.raw(table)} s
          cross join lateral jsonb_array_elements(case when jsonb_typeof(s.approver_alternates)='array' then s.approver_alternates else '[]'::jsonb end) o(entry)
          where s.status='pending' and s.approver_alternates is not null`;
  return sql`select coalesce(max(${superiorDepthSql(sql`k.kind`)}),1) as level from (${kinds('leave_approval_step')} union all ${kinds('leave_cancellation_step')}) k`;
}

const lineNow = (l: string) => sql.raw(`${l}.line_type='administrative' and ${l}.superseded_at is null and ${l}.valid_from<=current_date and (${l}.valid_to is null or ${l}.valid_to>current_date)`);

/**
 * `waiting_for`: the applications that wait for this approver now, whichever kind of request is waiting.
 *
 * A person: starts from the pending levels that name them (the partial indexes of 10420) and the pending requests of the
 * people they answer for (everybody up to five levels below them, the units they head), and keeps those with an OPEN step
 * the shared approver rule resolves to them. A role: the pending requests with an open step that names that role.
 *
 * The way down only finds candidates, as app.leave_superior_reach (10830) does for the approver's own screens: no further than
 * the deepest level a waiting step asks for, so it ends at a loop as well. Who is above an employee is decided by the one walk
 * up, app.leave_superiors, inside the shared rule.
 */
function waitingForSql(approver: ApproverFilter): SQL {
  if ('role' in approver) {
    const asString = JSON.stringify([approver.role]), asObject = JSON.stringify([{ kind: approver.role }]);
    const stepNames = sql`(s.approver_kind=${approver.role} or s.approver_alternates @> ${asString}::jsonb or s.approver_alternates @> ${asObject}::jsonb)`;
    return sql`waiting_for as materialized (
      select r.id from leave_request r cross join lateral app.leave_open_steps(r.id) s where r.status='pending' and ${stepNames}
      union
      select c.leave_request_id from leave_cancellation_request c cross join lateral app.leave_cancellation_open_steps(c.id) s where c.status='pending' and ${stepNames}
    )`;
  }
  const person = sql`${approver.employmentId}::uuid`;
  const named = sql`${JSON.stringify([{ kind: 'specific_employee', employmentId: approver.employmentId }])}::jsonb`;
  const candidates = (step: SQL, key: SQL, request: SQL) => sql`lr.id in (
        select st.${key} from ${step} st where st.status='pending' and st.approver_employment_id=${person}
        union select st.${key} from ${step} st where st.status='pending' and st.approver_alternates is not null and st.approver_alternates @> ${named}
        union select r.id from ${request} r where r.status='pending' and r.employment_id in (select af.id from answers_for af))`;
  const applications = leaveStepApproversSql({ of: 'application', requests: candidates(sql.raw('leave_approval_step'), sql.raw('leave_request_id'), sql.raw('leave_request')) });
  const cancellations = leaveStepApproversSql({ of: 'cancellation', requests: candidates(sql.raw('leave_cancellation_step'), sql.raw('cancellation_request_id'), sql.raw('leave_cancellation_request')) });
  return sql`answers_for as materialized (
      with recursive asked as materialized (${deepestAskedSql()}), below(id,level) as (
        select ${person},0
        union
        select l.subordinate_employment_id,b.level+1 from below b join reporting_line l on l.manager_employment_id=b.id and ${lineNow('l')}
          where b.level<(select asked.level from asked) and l.subordinate_employment_id<>${person}
      )
      select b.id from below b where b.level>0
      union
      select a.employment_id from assignment a where a.valid_to is null and a.superseded_at is null and a.department_id in (
        select d.id from department d where d.head_employment_id=${person}
        union select d.id from department d join business_unit b on b.id=d.business_unit_id where b.head_employment_id=${person})
    ), waiting_for as materialized (
      select q.leave_request_id as id from (${applications}) q where q.approver_employment_id=${person}
      union
      select c.leave_request_id from (${cancellations}) q join leave_cancellation_request c on c.id=q.leave_request_id where q.approver_employment_id=${person}
    )`;
}

/** What the filters compare with, once every id in them is known to be among this administrator's choices. */
type Narrowing = {
  /** The chosen companies, or all of this administrator's. */
  companyIds: readonly string[];
  /** Emergency Leave is among the chosen leave types. */
  emergency: boolean;
};
/** Every filter except the status, over `lr`, `e` and `p`. The totals and the list both use exactly this. */
function filterSql({ companyIds, emergency }: Narrowing, f: ApplicationStatusFilters): SQL {
  const parts: SQL[] = [anyUuid(sql`e.company_id`, companyIds)];
  if (f.q) {
    const pattern = `%${f.q.replace(/[\\%_]/g, '\\$&')}%`, reference = referenceOf(f.q);
    // What can be a reference is looked for both ways, each through its own index: as one condition over three tables it would be asked of
    // every application there is (0c66303a, measured at 100,000).
    parts.push(reference === null ? sql`(p.full_name ilike ${pattern} or e.employee_code ilike ${pattern})`
      : sql`lr.id in (select x.id from leave_request x join employment xe on xe.id=x.employment_id join person xp on xp.id=xe.person_id where xp.full_name ilike ${pattern} or xe.employee_code ilike ${pattern}
          union select x.id from leave_request x where x.id between ${reference.from}::uuid and ${reference.to}::uuid)`);
  }
  if (f.departmentIds) parts.push(sql`exists(select 1 from assignment a where a.employment_id=e.id and a.valid_to is null and a.superseded_at is null and ${anyUuid(sql`a.department_id`, f.departmentIds)})`);
  // A row found by a leave type names it: its own, or the Emergency Leave it was submitted as (559b2b0e).
  if (f.leaveTypeIds) {
    const own = anyUuid(sql`lr.leave_type_id`, f.leaveTypeIds);
    parts.push(emergency ? sql`(${own} or (lr.parent_group_id is not null and ${emergencyLeaveGroupOriginOfLrSql}))` : own);
  }
  // The Malaysian calendar day of the application, as bounds on the stored instant.
  if (f.appliedFrom) parts.push(sql`lr.created_at>=(${f.appliedFrom}::date::timestamp at time zone 'Asia/Kuala_Lumpur')`);
  if (f.appliedTo) parts.push(sql`lr.created_at<((${f.appliedTo}::date+1)::timestamp at time zone 'Asia/Kuala_Lumpur')`);
  // Leave that touches the range, however long it is.
  if (f.to) parts.push(sql`lr.start_date<=${f.to}::date`);
  if (f.from) parts.push(sql`lr.end_date>=${f.from}::date`);
  if (f.approver) parts.push(sql`lr.id in (select w.id from waiting_for w)`);
  return sql.join(parts, sql` and `);
}
const withApprover = (f: ApplicationStatusFilters): SQL => (f.approver ? sql`with ${waitingForSql(f.approver)} ` : sql``);

type Cursor = Pick<KeysetPageQuery, 'after' | 'before' | 'last'>;
/** One page of ids, in the order of its status (`oldestFirst`). */
async function pageIdsTx(tx: Tx, narrowing: Narrowing, query: ApplicationStatusQuery): Promise<Omit<KeysetRead, 'total'> & { ids: string[] }> {
  const { status, filters, page: q } = query;
  const forward = oldestFirst(query), where = filterSql(narrowing, filters), limit = keysetReadLimit(q);
  const read = async (cursor: Cursor) => {
    const ascending = forward !== (cursor.before !== undefined || cursor.last);
    const dir = ascending ? sql`asc` : sql`desc`;
    const anchor = cursor.after ?? cursor.before;
    const seek = anchor === undefined ? sql`` : sql` and (lr.created_at,lr.id)${ascending ? sql`>` : sql`<`}(select x.created_at,x.id from leave_request x where x.id=${anchor}::uuid)`;
    const rows = await tx.execute<{ id: string }>(sql`${withApprover(filters)}select lr.id ${FROM} where ${inStatus(status, filters)} and ${where}${seek} order by lr.created_at ${dir},lr.id ${dir} limit ${limit}`);
    return rows.map((r) => r.id);
  };
  const cursor: Cursor = { after: q.after, before: q.before, last: q.last };
  let fetched = await read(cursor), anchorFound = true;
  if (fetched.length === 0 && (q.after || q.before)) {
    anchorFound = false;
    fetched = await read({ last: false });
  }
  const { rows: ids, ...edges } = keysetSlice(fetched, { ...(anchorFound ? cursor : { last: false }), limit: q.limit }, anchorFound);
  return { ids, ...edges, anchorFound };
}

/** The four totals in one statement, each exact up to 1,000 and then "1,000+". "Count exactly" counts the chosen status only. */
async function totalsTx(tx: Tx, narrowing: Narrowing, { status, filters, page: { exactCount } }: ApplicationStatusQuery): Promise<ApplicationStatusScreen['totals']> {
  const where = filterSql(narrowing, filters), exact = (of: ApplicationStatusChoice) => exactCount && of === status;
  const seen = (of: ApplicationStatusChoice) => sql`(select count(*)::int from (select 1 ${FROM} where ${inStatus(of, filters)} and ${where}${exact(of) ? sql`` : sql` limit ${LIST_COUNT_CAP + 1}`}) n) as ${sql.raw(of)}`;
  const [row] = await tx.execute<Record<ApplicationStatusChoice, number>>(sql`${withApprover(filters)}select ${sql.join(APPLICATION_STATUSES.map(seen), sql`,`)}`);
  const total = (of: ApplicationStatusChoice) => cappedTotal(Number(row![of]), LIST_COUNT_CAP, exact(of));
  return { pending: total('pending'), approved: total('approved'), rejected: total('rejected'), cancelled: total('cancelled') };
}

type StoredTurn = { own: boolean; filed: boolean; administers: boolean; byDate: boolean };
type StoredRow = Omit<ApplicationStatusRow, 'company' | 'leaveType' | 'appliedAt' | 'partial' | 'approvers' | 'everyone' | 'turn' | 'replacement'>
  & StoredTurn & { companyId: string; leaveTypeId: string; appliedAt: string; rejectedDates: boolean; mark: Parameters<typeof annualReplacementMarkOf>[0] };
type Catalogue = { companies: ReadonlyMap<string, string>; leaveTypes: ReadonlyMap<string, string> };

/** The turn of one application that waits. `asked`: everybody its open steps ask. The step is chosen by the rule the decision
 *  itself uses (stepsOfOneDecision), for the HR administrator of this employee; the acting record follows ordinaryLeaveActingTx. */
function turnOf(ctx: SessionContext, { own, filed, administers, byDate }: StoredTurn, asked: readonly ResolvedApprover[]): ApplicationTurn {
  const me = ctx.personId ?? null;
  const open = [...new Set(asked.flatMap((a) => (a.stepIndex === null ? [] : [a.stepIndex])))].map((stepIndex) => ({ stepIndex, status: 'pending' }));
  const closed = open.length < 2 ? open
    : stepsOfOneDecision({ allowed: open, approvers: asked.flatMap(({ stepIndex, kind, who }) => (stepIndex === null ? [] : [{ stepIndex, kind, who }])), me, standIn: false, administers: true });
  const answered = asked.filter((a) => a.stepIndex === null || closed.some((step) => step.stepIndex === a.stepIndex));
  const forThemselves = answered.some((a) => (a.who !== null && a.who === me) || HR_KINDS.includes(a.kind));
  return {
    stepIndex: closed[0]?.stepIndex ?? null,
    barred: own ? 'own' : filed ? 'filed' : administers ? null : 'notHr',
    byDate,
    insteadOf: forThemselves ? null : answered.find((a) => a.approver !== null)?.kind ?? answered.find((a) => a.kind === 'payroll')?.kind ?? null,
  };
}

type Rows = { rows: ApplicationStatusRow[]; outcomes: ReadonlyMap<string, OwnPerDateOutcome>; /** The people the rows wait for, by employment. */ people: ReadonlyMap<string, string>;
  /** Whose application each row is to this HR administrator: their own, and of a company their role covers. */ standing: ReadonlyMap<string, Pick<StoredTurn, 'own' | 'administers'>> };
/** The applications of these ids that belong to these companies, in the ids' own order, with who each one waits for. */
async function rowsTx(tx: Tx, ctx: SessionContext, ids: readonly string[], names: Catalogue): Promise<Rows> {
  const outcomes = new Map<string, OwnPerDateOutcome>();
  if (ids.length === 0) return { rows: [], outcomes, people: new Map(), standing: new Map() };
  // Seeing a record and being HR for its employee are two questions: the row is listed either way.
  const administers = administersCompanySql(ctx, sql`e.company_id`);
  const stored = await tx.execute<StoredRow>(sql`select lr.id,p.full_name as employee,e.employee_code as "employeeCode",e.company_id as "companyId",
      (select d.name from assignment a join department d on d.id=a.department_id where a.employment_id=e.id and a.valid_to is null and a.superseded_at is null limit 1) as department,
      lr.leave_type_id as "leaveTypeId",(lr.parent_group_id is not null and ${emergencyLeaveGroupOriginOfLrSql}) as "emergencyPart",lr.start_date::text as "startDate",lr.end_date::text as "endDate",lr.days::float8 as days,lr.duration_type as "durationType",
      lr.hours::float8 as hours,lr.half_day_edge as "halfDayEdge",lr.created_at::text as "appliedAt",lr.status::text as status,
      greatest(1,(select count(*)::int from leave_approval_step s where s.leave_request_id=lr.id)) as levels,
      (select count(*)::int from leave_approval_step s where s.leave_request_id=lr.id and s.status='approved') as "approvedLevels",
      (lr.status='approved' and ${CANCELLING}) as cancelling,
      exists(select 1 from leave_request_date rd where rd.leave_request_id=lr.id and rd.status='rejected') as "rejectedDates",
      exists(select 1 from leave_request_date rd where rd.leave_request_id=lr.id) as "byDate",
      coalesce(e.person_id=${ctx.personId ?? null}::uuid,false) as own,coalesce(lr.submitted_by_user_id=${ctx.userId ?? null}::uuid,false) as filed,
      ${typeof administers === 'boolean' ? sql.raw(String(administers)) : administers} as administers,
      ${annualReplacementMarkSql('lr')} as mark
    ${FROM} where ${anyUuid(sql`lr.id`, ids)} and ${anyUuid(sql`e.company_id`, [...names.companies.keys()])}`);
  const waiting = stored.filter((r) => r.status === 'pending' || r.cancelling).map((r) => r.id);
  const approvers = waiting.length ? await approversTx(tx, waiting, 'current') : [];
  // "Partially approved" is an application's own outcome, kept on the row it was decided on when some of its days were given back.
  const approved = stored.filter((r) => r.status === 'approved').map((r) => r.id);
  if (approved.length) {
    const roots = await splitRootsTx(tx, ctx, approved);
    const byRoot = await applicationPerDateOutcomesTx(tx, ctx, [...new Set([...roots.values()].filter((id): id is string => id !== null))]);
    for (const [id, root] of roots) { const outcome = root === null ? undefined : byRoot.get(root); if (outcome) outcomes.set(id, outcome); }
  }
  const byId = new Map(stored.map(({ companyId, leaveTypeId, appliedAt, rejectedDates, own, filed, administers, byDate, mark, ...r }) => {
   const waitsFor = approvers.filter((a) => a.requestId === r.id && a.part === (r.cancelling ? 'cancellation' : 'application'));
   return [r.id, {
    ...r, company: names.companies.get(companyId) ?? '', leaveType: names.leaveTypes.get(leaveTypeId) ?? '—', appliedAt: new Date(appliedAt),
    partial: isPartiallyApproved({ status: r.status, hasRejectedDates: rejectedDates }, { perDateOutcome: outcomes.get(r.id) ?? null }),
    approvers: waitsFor.map(({ kind, name, code }) => ({ kind, name, code })), everyone: new Set(waitsFor.map((a) => a.stepIndex)).size > 1,
    // The dates of an approved application are decided already: its cancellation is one decision.
    turn: r.status === 'pending' || r.cancelling ? turnOf(ctx, { own, filed, administers, byDate: byDate && r.status === 'pending' }, waitsFor) : null,
    replacement: annualReplacementMarkOf(mark),
   } satisfies ApplicationStatusRow] as const;
  }));
  return { rows: ids.flatMap((id) => byId.get(id) ?? []), outcomes, people: new Map(approvers.flatMap((a) => (a.approver && a.name ? [[a.approver, a.name] as const] : []))),
    standing: new Map(stored.map(({ id, own, administers }) => [id, { own, administers }])) };
}

type ResolvedApprover = StatusApprover & { requestId: string; part: 'application' | 'cancellation'; stepIndex: number | null; approver: string | null;
  /** The person behind the approver's employment, as the decision compares them. */ who: string | null };
/** Who each of these applications waits for: at the steps that are open, or at every step still to come. One statement. */
async function approversTx(tx: Tx, requestIds: readonly string[], levels: 'current' | 'waiting'): Promise<ResolvedApprover[]> {
  const applications = leaveStepApproversSql({ of: 'application', requests: anyUuid(sql`lr.id`, requestIds), levels, roles: true });
  const cancellations = leaveStepApproversSql({ of: 'cancellation', requests: anyUuid(sql`lr.leave_request_id`, requestIds), levels, roles: true });
  const rows = await tx.execute<ResolvedApprover>(sql`select q.request as "requestId",q.part,q.step_index as "stepIndex",q.kind,q.approver,coalesce(ae.person_id,q.approver) as who,n.full_name as name,n.employee_code as code
    from (select 'application' as part,a.leave_request_id as request,a.step_index,a.ord,a.kind,a.approver_employment_id as approver from (${applications}) a
      union all
      select 'cancellation',c.leave_request_id,a.step_index,a.ord,a.kind,a.approver_employment_id from (${cancellations}) a join leave_cancellation_request c on c.id=a.leave_request_id) q
    left join app.leave_request_approver_names(${uuidArrayParam(requestIds)}) n on n.leave_request_id=q.request and n.employment_id=q.approver
    left join employment ae on ae.id=q.approver
    order by q.request,q.part,q.step_index nulls first,q.ord,n.full_name,n.employment_id`);
  return [...rows];
}

type StoredLevel = Omit<StatusLevel, 'approvers' | 'decidedAt'> & { part: 'application' | 'cancellation'; stepIndex: number; decidedAt: string | null };

/** One application with its reason, document name and approval, under the same company check as the list. Null for an
 *  application outside these companies, an unknown one and one row security hides, alike. */
async function detailsTx(tx: Tx, ctx: SessionContext, requestId: string, names: Catalogue): Promise<ApplicationStatusDetails | null> {
  const { rows: [row], outcomes, standing } = await rowsTx(tx, ctx, [requestId], names);
  if (!row) return null;
  // A part that a cancellation of some days cut off has no approval of its own: it reads the application it came from.
  const root = (await splitRootsTx(tx, ctx, [requestId])).get(requestId) ?? null, origin = root ?? requestId;
  const [facts] = await tx.execute<{ reason: string | null; remark: string | null; documentName: string | null; submittedAt: string; submittedByName: string | null;
    decidedAt: string | null; decidedByName: string | null; actingMode: string | null; onBehalfOfName: string | null;
    dates: ApplicationStatusDetails['dates'] | null; cancelId: string | null; cancelRequestedAt: string | null; cancelReason: string | null; cancelDates: string[] | null;
    typeCode: string; taken: number; givesBackTo: string; unpaidDays: number | null; unpaidType: string | null; meetsAnnualLeave: boolean }>(sql`
    with named as materialized (select distinct n.employment_id,n.full_name from app.leave_request_approver_names(${uuidArrayParam([origin])}) n)
    select nullif(btrim(lr.reason),'') as reason,nullif(btrim(lr.employee_remark),'') as remark,
      (select a.file_name from leave_request_attachment a where a.leave_request_id=lr.id order by a.created_at desc limit 1) as "documentName",
      o.created_at::text as "submittedAt",${actorDisplayNameSql(sql`o.submitted_by_user_id`)} as "submittedByName",
      o.decided_at::text as "decidedAt",coalesce((select n.full_name from named n where n.employment_id=o.decided_by_employment_id),${actorDisplayNameSql(sql`o.decided_by_user_id`)}) as "decidedByName",
      o.decided_acting_mode as "actingMode",(select n.full_name from named n where n.employment_id=o.decided_on_behalf_of_employment_id) as "onBehalfOfName",
      case when lr.status='pending' then (select jsonb_agg(jsonb_build_object('id',rd.id,'leaveDate',rd.leave_date::text,'days',rd.days::text,'status',rd.status::text,'rejectReason',rd.reject_reason) order by rd.leave_date)
        from leave_request_date rd where rd.leave_request_id=lr.id) end as dates,
      c.id as "cancelId",c.created_at::text as "cancelRequestedAt",nullif(btrim(c.reason),'') as "cancelReason",c.cancel_dates as "cancelDates",
      lt.code as "typeCode",
      greatest(0,-coalesce((select sum(l.days) from leave_ledger l where l.source_request_id=lr.id),0))::float8 as taken,
      coalesce(lt.balance_source_type_id,lt.id) as "givesBackTo",
      lr.unpaid_days::float8 as "unpaidDays",(select u.id from leave_type u where u.code='UNPAID' and u.archived_at is null limit 1) as "unpaidType",
      ${meetsAnnualLeaveSql('lr', 'lt')} as "meetsAnnualLeave"
    from leave_request lr join leave_type lt on lt.id=lr.leave_type_id join leave_request o on o.id=${origin}::uuid
    left join lateral (select x.id,x.created_at,x.reason,x.cancel_dates from leave_cancellation_request x where x.leave_request_id=lr.id and x.status='pending' order by x.created_at desc limit 1) c on true
    where lr.id=${requestId}::uuid`);
  if (!facts) return null;
  const levels = root === null ? [] : await tx.execute<StoredLevel>(sql`
    with named as materialized (select distinct n.employment_id,n.full_name from app.leave_request_approver_names(${uuidArrayParam([...new Set([origin, requestId])])}) n)
    select l.part,l.step_index as "stepIndex",l.kind,l.status,l.decided_at::text as "decidedAt",l.acting_mode as "actingMode",
      coalesce((select n.full_name from named n where n.employment_id=l.decider limit 1),${actorDisplayNameSql(sql`l.decider_login`)}) as "decidedByName",
      coalesce((select n.full_name from named n where n.employment_id=l.decided_for limit 1),(select p.full_name from employment fe join person p on p.id=fe.person_id where fe.id=l.decided_for)) as "onBehalfOfName",l.level_index as "levelIndex",l.open_together as "openTogether"
    from (select 'application' as part,s.level_index,s.open_together,s.step_index,s.approver_kind as kind,s.status::text as status,s.decided_at,s.acting_mode,s.decided_by_employment_id as decider,
        s.decided_by_user_id as decider_login,s.on_behalf_of_employment_id as decided_for from leave_approval_step s where s.leave_request_id=${origin}::uuid
      union all
      select 'cancellation',s.level_index,s.open_together,s.step_index,s.approver_kind,s.status::text,s.decided_at,s.acting_mode,s.decided_by_employment_id,s.decided_by_user_id,s.on_behalf_of_employment_id
        from leave_cancellation_step s join leave_cancellation_request c on c.id=s.cancellation_request_id where c.leave_request_id=${requestId}::uuid and c.status='pending') l
    order by l.part,l.step_index`);
  const waiting = row.status === 'pending' || row.cancelling ? await approversTx(tx, [requestId], 'waiting') : [];
  /** An approval's levels; one without level rows is a single level that waits for the direct superior. */
  const levelsOf = (part: StoredLevel['part'], pending: boolean): StatusLevel[] => {
    const at = (stepIndex: number | null) => waiting.filter((a) => a.part === part && a.stepIndex === stepIndex).map(({ kind, name, code }) => ({ kind, name, code }));
    const stored = levels.filter((l) => l.part === part);
    if (stored.length === 0) return pending ? [{ kind: 'direct_manager', status: 'pending', approvers: at(null), decidedByName: null, decidedAt: null, actingMode: null, onBehalfOfName: null }] : [];
    return stored.map(({ kind, status, decidedByName, decidedAt, actingMode, onBehalfOfName, levelIndex, openTogether, stepIndex }) =>
      ({ kind, status, decidedByName, decidedAt: instant(decidedAt), actingMode, onBehalfOfName, levelIndex, openTogether, approvers: status === 'pending' ? at(stepIndex) : [] }));
  };
  const approval = levelsOf('application', row.status === 'pending');
  const mine = standing.get(requestId);
  const rejection = row.status === 'rejected' ? (await leaveRejectionsTx(tx, [requestId])).get(requestId) ?? null : null;
  return {
    row, reason: facts.reason, remark: facts.remark, documentName: facts.documentName,
    submittedAt: root === null ? null : instant(facts.submittedAt), submittedByName: facts.submittedByName, originKnown: root !== null, approval, dates: facts.dates ?? [],
    decision: approval.length === 0 && facts.decidedAt ? { decidedByName: facts.decidedByName, decidedAt: instant(facts.decidedAt), actingMode: facts.actingMode, onBehalfOfName: facts.onBehalfOfName } : null,
    rejection, perDateOutcome: outcomes.get(requestId) ?? null,
    cancellation: row.cancelling && facts.cancelId ? { id: facts.cancelId, requestedAt: instant(facts.cancelRequestedAt), reason: facts.cancelReason, dates: [...(facts.cancelDates ?? [])].sort(), levels: levelsOf('cancellation', true) } : null,
    cancelled: row.status === 'cancelled' ? await cancelledTx(tx, requestId) : null,
    annualReplacement: facts.meetsAnnualLeave ? (await annualReplacementsForRequestsTx(tx, [requestId])).get(requestId) ?? null : null,
    cancellable: mine?.administers && canAdminCancelLeave({ status: row.status, typeCode: facts.typeCode, personId: mine.own ? ctx.personId ?? null : null }, ctx.personId)
      ? { days: facts.taken, leaveType: facts.taken > 0 ? names.leaveTypes.get(facts.givesBackTo) ?? null : null } : null,
    unpaid: facts.unpaidDays ? { days: facts.unpaidDays, leaveType: names.leaveTypes.get(facts.unpaidType ?? '') ?? null } : null,
  };
}

/** Who cancelled a cancelled application, and when: the event that did it, and the request to cancel it came from (the
 *  rule of app.own_leave_request_cancellations, 0472, the employee's own reader). */
async function cancelledTx(tx: Tx, requestId: string): Promise<ApplicationStatusDetails['cancelled']> {
  const [row] = await tx.execute<{ at: string; automatic: boolean; byName: string | null; requestedAt: string | null; reason: string | null }>(sql`
    select ev.occurred_at::text as at,ev.actor_type='system' as automatic,cr.created_at::text as "requestedAt",nullif(btrim(cr.reason),'') as reason,
      coalesce((select p.full_name from employment de join person p on p.id=de.person_id where de.id=cr.decided_by_employment_id),
        case when ev.actor_type='user' then ${actorDisplayNameSql(sql`ev.actor_id`)} end) as "byName"
    from (select d.event_type,d.actor_type,d.actor_id,d.occurred_at from domain_event d where d.tenant_id=app.current_tenant_id() and d.aggregate_type='leave-request' and d.aggregate_id=${requestId}::uuid
      and d.event_type in ('leave-request.self-cancelled','leave-request.admin-cancelled','leave-request.cancelled') order by d.sequence desc limit 1) ev
    left join lateral (select c.reason,c.created_at,c.decided_by_employment_id from domain_event a join leave_cancellation_request c on c.id=a.aggregate_id
      where ev.event_type='leave-request.cancelled' and a.tenant_id=app.current_tenant_id() and a.event_type='leave-cancellation.approved' and a.subject_employment_id=(select r.employment_id from leave_request r where r.id=${requestId}::uuid)
        and (a.payload->'cancelledRowIds') ? ${requestId} order by a.sequence desc limit 1) cr on true`);
  return row ? { at: instant(row.at), byName: row.byName, automatic: row.automatic, requestedAt: instant(row.requestedAt), reason: row.reason } : null;
}

/** What this administrator may choose from among the companies at the top of the screen, and the filters as the statements compare them.
 *  Every id of a list is checked, one by one: a list with one id from outside is refused whole, never read without it. `narrowing` is null
 *  when there is no company to read. */
async function admittedChoicesTx(tx: Tx, ctx: SessionContext, scope: readonly string[], filters: ApplicationStatusFilters, locale: string):
Promise<Pick<ApplicationStatusScreen, 'companies' | 'departments' | 'leaveTypes'> & { narrowing: Narrowing | null }> {
  const companies = await admittedInquiryCompaniesTx(tx, ctx, scope), companyIds = companies.map((c) => c.id);
  const refuseOthers = (chosen: readonly string[] | undefined, offered: readonly { id: string }[], what: string) => {
    if (chosen?.some((id) => !offered.some((o) => o.id === id))) throw new InquiryQueryError(`${what} is unavailable`);
  };
  refuseOthers(filters.companyIds, companies, 'Company');
  if (companyIds.length === 0) return { companies, departments: [], leaveTypes: [], narrowing: null };
  const departments = [...await tx.execute<ApplicationStatusScreen['departments'][number]>(sql`select d.id,d.name,case when d.is_global then null else d.company_id end as "companyId"
    from department d where d.archived_at is null and (d.is_global or ${anyUuid(sql`d.company_id`, companyIds)}) order by d.name,d.id`)];
  const types = await listLeaveTypes(ctx, { locale, includeArchived: true }, tx), leaveTypes = types.map((t) => ({ id: t.id, name: t.name, active: t.archivedAt == null }));
  refuseOthers(filters.departmentIds, departments, 'Department');
  refuseOthers(filters.leaveTypeIds, leaveTypes, 'Leave type');
  return { companies, departments, leaveTypes,
    narrowing: { companyIds: filters.companyIds ?? companyIds, emergency: types.some((t) => filters.leaveTypeIds?.includes(t.id) && leaveTypeIs(t, 'emergency')) } };
}

const NOTHING: ListTotal = { count: 0, capped: false };
/** The whole screen in one read-only snapshot. A company, department or leave type that is not among this administrator's
 *  choices refuses the address: it never widens to everything, and never says whether such a record exists. */
export function leaveApplicationStatus(actor: SessionContext, scopeIds: readonly string[], query: ApplicationStatusQuery, locale: string): Promise<ApplicationStatusScreen> {
  const ctx = structuredClone(actor), q = structuredClone(query), scope = [...scopeIds];
  if (q.page.limit > APPLICATION_STATUS_MAX_PAGE) throw new InquiryQueryError('Invalid page');
  return withTenant(ctx, async (tx) => {
    const { filters } = q, { companies, departments, leaveTypes, narrowing } = await admittedChoicesTx(tx, ctx, scope, filters, locale);
    if (!narrowing) return { companies, departments, leaveTypes, totals: { pending: NOTHING, approved: NOTHING, rejected: NOTHING, cancelled: NOTHING },
      rows: [], read: { total: NOTHING, hasPrev: false, hasNext: false, anchorFound: true }, approverName: null, details: null };
    const names: Catalogue = { companies: new Map(companies.map((c) => [c.id, c.name])), leaveTypes: new Map(leaveTypes.map((t) => [t.id, t.name])) };
    const { ids, ...edges } = await pageIdsTx(tx, narrowing, q);
    const totals = await totalsTx(tx, narrowing, q);
    const { rows, people } = await rowsTx(tx, ctx, ids, names), asked = filters.approver && 'employmentId' in filters.approver ? filters.approver.employmentId : null;
    return { companies, departments, leaveTypes, totals, rows, read: { ...edges, total: totals[q.status] },
      approverName: asked === null ? null : people.get(asked) ?? await ownNameTx(tx, asked),
      details: q.requestId ? await detailsTx(tx, ctx, q.requestId, names) : null };
  }, { readOnlySnapshot: true });
}

/** One request as the file of leave records prints it. */
export type LeaveRecord = {
  id: string; employeeCode: string | null; employee: string; company: string; department: string | null; startDate: string; endDate: string;
  days: string; durationType: string; hours: string | null; halfDayEdge: string | null; typeCode: string | null; leaveType: string;
  status: ApplicationStatusChoice; reason: string | null; hasDocument: boolean; appliedOn: string; decidedAt: string | null;
};
/** 0c66303a — every request the filters leave, for the status shown or (`every`) for the four together, which is then what the four boxes
 *  count. One statement in one read-only snapshot, in the order of the list; the four together are listed latest first. A file longer than
 *  the limit is refused, never cut. */
export function leaveApplicationRecords(actor: SessionContext, scopeIds: readonly string[], query: ApplicationStatusQuery, every: boolean, locale: string): Promise<LeaveRecord[]> {
  const ctx = structuredClone(actor), q = structuredClone(query), scope = [...scopeIds];
  return withTenant(ctx, async (tx) => {
    const { narrowing } = await admittedChoicesTx(tx, ctx, scope, q.filters, locale);
    if (!narrowing) return [];
    const listed = every ? sql`(${sql.join(APPLICATION_STATUSES.map((status) => inStatus(status, q.filters)), sql` or `)})` : inStatus(q.status, q.filters);
    const dir = !every && oldestFirst(q) ? sql`asc` : sql`desc`;
    const rows = await tx.execute<LeaveRecord>(sql`${withApprover(q.filters)}select lr.id,e.employee_code as "employeeCode",p.full_name as employee,(select c.legal_name from company c where c.id=e.company_id) as company,
        (select d.name from assignment a join department d on d.id=a.department_id where a.employment_id=e.id and a.valid_to is null and a.superseded_at is null limit 1) as department,
        lr.start_date::text as "startDate",lr.end_date::text as "endDate",lr.days::text as days,lr.duration_type as "durationType",lr.hours::text as hours,lr.half_day_edge as "halfDayEdge",
        lt.code as "typeCode",lt.name as "leaveType",lr.status::text as status,lr.reason,exists(select 1 from leave_request_attachment x where x.leave_request_id=lr.id) as "hasDocument",
        lr.created_at::text as "appliedOn",lr.decided_at::text as "decidedAt"
      ${FROM} join leave_type lt on lt.id=lr.leave_type_id where ${listed} and ${filterSql(narrowing, q.filters)} order by lr.created_at ${dir},lr.id ${dir} limit ${LEAVE_INQUIRY_EXPORT_LIMIT + 1}`);
    refuseLongLeaveFile(rows.length);
    return [...rows];
  }, { readOnlySnapshot: true });
}

/** The chosen approver's name when nothing on the page waits for them: from their own record, if this administrator may read it. */
async function ownNameTx(tx: Tx, employmentId: string): Promise<string | null> {
  const [row] = await tx.execute<{ name: string }>(sql`select p.full_name as name from employment e join person p on p.id=e.person_id where e.id=${employmentId}::uuid`);
  return row?.name ?? null;
}

/** The people who can be chosen as Current approver: whoever an application in these companies is waiting for now. */
export const APPLICATION_APPROVER_LIMIT = 2000;
export type ApplicationApproverChoice = { id: string; name: string; code: string | null };
export function leaveApplicationApprovers(actor: SessionContext, scopeIds: readonly string[], signal?: AbortSignal): Promise<{ people: ApplicationApproverChoice[]; more: boolean }> {
  const ctx = structuredClone(actor), scope = [...scopeIds];
  return withTenant(ctx, async (tx) => {
    const companyIds = (await admittedInquiryCompaniesTx(tx, ctx, scope)).map((c) => c.id);
    if (companyIds.length === 0) return { people: [], more: false };
    const inScope = sql`exists(select 1 from employment se where se.id=lr.employment_id and ${anyUuid(sql`se.company_id`, companyIds)})`;
    // One application per approver is enough to name them, so the name function is asked once, for at most 2,000 of them.
    const rows = await tx.execute<ApplicationApproverChoice & { found: number }>(sql`with waits as materialized (
        select q.approver as id,min(q.request::text)::uuid as request from (
          select a.approver_employment_id as approver,a.leave_request_id as request from (${leaveStepApproversSql({ of: 'application', requests: inScope })}) a
          union all
          select a.approver_employment_id,c.leave_request_id from (${leaveStepApproversSql({ of: 'cancellation', requests: inScope })}) a join leave_cancellation_request c on c.id=a.leave_request_id) q
        group by q.approver
      ), chosen as materialized (select w.id,w.request from waits w order by w.id limit ${APPLICATION_APPROVER_LIMIT})
      select ch.id,n.full_name as name,n.employee_code as code,(select count(*)::int from waits) as found
      from chosen ch join app.leave_request_approver_names((select array_agg(distinct c2.request) from chosen c2)) n on n.leave_request_id=ch.request and n.employment_id=ch.id
      order by n.full_name,n.employee_code,ch.id`);
    return { people: rows.map(({ id, name, code }) => ({ id, name, code })), more: (rows[0]?.found ?? 0) > APPLICATION_APPROVER_LIMIT };
  }, { readOnlySnapshot: true, readSignal: signal });
}
