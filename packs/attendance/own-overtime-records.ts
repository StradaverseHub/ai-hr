/**
 * d1ac7134 (Part 1) — Self Overtime > Overtime Records: the employee's OWN overtime, one row per date.
 *
 * A row is a date with overtime the employee worked (attendance recorded a payable figure), planned or applied for
 * (an overtime-only request). Each row shows the most live application for that date (pending, then approved, then
 * rejected, then withdrawn; newest first within a status), the day's clock-in and clock-out, the clocked overtime
 * the day's trace recorded, and the payable figure attendance recorded for payroll.
 *
 * DISPLAY ONLY. Nothing here calculates: the payable figure is `attendance.ot_minutes` on a legacy day and the stored
 * formula record (formulaOvertimeForRowsTx) on a formula/policy day; the clocked figure is the stored trace's
 * `overtime.rawMinutes`. No money is selected. Every past application stays readable on the Applications view
 * (myOvertimePlans), which this read does not replace.
 *
 * READ COST (docs/SCALE-AND-RELEASE-RULES.md, ADR 0181): one statement for the page (keyset on the date, no OFFSET),
 * one GROUP BY for the status chips (the pager total is the active chip's count), then set-based reads for the page's
 * rows only: stored formula records and approval workflows. The backdate limit is resolved once per read, never per
 * row. No per-day loop. Own employment only: the caller's employment is checked against the session person, and RLS
 * scopes every table read.
 */
import {sql, type SQL} from 'drizzle-orm';
import {withTenant, type SessionContext, type Tx} from '../../db/client';
import {cappedTotal, keysetReadLimit, keysetSlice, listCountCap, type KeysetPageQuery, type KeysetRead} from '../../lib/pagination';
import {todayInKualaLumpur, HR_LOCAL_TZ} from '../../lib/hr-date';
import type {FormulaOvertimeRecord} from '../../lib/overtime-records';
import {attendanceWorkflowsForTx} from '../../core/attendance-workflow';
import {ownOvertimeBackdateLimitTx} from '../../core/attendance';
import {autoPreplannedWithdrawalCause, type AutoPreplannedWithdrawal} from '../../lib/auto-preplanned-overtime';
import {formulaOvertimeForRowsTx} from './overtime-records';

/** What the row's status column says. `counted` = recorded for payroll with no application (no application was needed).
 *  `planned` = an approved plan whose day has not been worked yet. The rest are the application's own status. */
export const OWN_OVERTIME_RECORD_STATUSES = ['counted', 'pending', 'planned', 'approved', 'rejected', 'withdrawn'] as const;
export type OwnOvertimeRecordStatus = (typeof OWN_OVERTIME_RECORD_STATUSES)[number];
/** How the overtime was asked for: filed before the day, filed on or after it, or never applied for. */
export type OwnOvertimeRecordType = 'inAdvance' | 'afterWork' | 'notApplied';

export type OwnOvertimeRecord = {
  /** Keyset cursor: the shown application's id, or the attendance day's id when there is no application. */
  id: string;
  date: string;
  type: OwnOvertimeRecordType;
  status: OwnOvertimeRecordStatus;
  /** The shown application, or null for a day counted without one. */
  application: {
    id: string;
    status: 'pending' | 'approved' | 'rejected' | 'cancelled';
    plannedStart: string | null;
    plannedEnd: string | null;
    requestedMinutes: number | null;
    approvedMinutes: number | null;
    reason: string | null;
    remark: string | null;
    rejectReason: string | null;
    submittedOn: string;
    decidedOn: string | null;
    countedOn: string | null;
    /** Applications on this date, this one included (older ones stay on the Applications view). */
    count: number;
    /** Same rule as cancelPlannedOvertime; the service is the authority. */
    canWithdraw: boolean;
    /** cd72cebb: made by the shift's Auto Pre-Planned Overtime setting, not filed by a person. Absent otherwise. */
    autoPreplanned?: true;
    /** cd72cebb: why the setting's own job withdrew it; absent when a person did, or when it is not withdrawn. */
    autoWithdrawal?: AutoPreplannedWithdrawal;
    assignedApproverNames: string[] | null;
    workflow: Awaited<ReturnType<typeof attendanceWorkflowsForTx>> extends Map<string, infer W> ? W | null : never;
  } | null;
  clockIn: string | null;
  clockOut: string | null;
  /** Clocked overtime as the day's stored trace recorded it, before approval; null when not recorded. A day of a
   * switched-over Schedule Group records it only with the figures of its Overtime Minute Deduction (67038202). */
  clockedMinutes: number | null;
  /** Payable figure attendance recorded for payroll (legacy minutes). Null when none is recorded. */
  payableMinutes: number | null;
  /** Payable figure on a formula/policy day (stored record), shown instead of payableMinutes. */
  formulaOvertime: FormulaOvertimeRecord | null;
  /** False while the payable figure can still change: an application waits, or the plan is not worked yet. */
  payableFinal: boolean;
  /** Apply is offered (a new application would pass the duplicate guards); `tooLate` when only the backdate limit refuses. */
  apply: 'available' | 'tooLate' | null;
};

export type OwnOvertimeRecordCounts = Record<OwnOvertimeRecordStatus, number>;
export type OwnOvertimeRecordsPage = KeysetRead & {
  rows: OwnOvertimeRecord[];
  counts: OwnOvertimeRecordCounts;
  backdate: {limitDays: number; earliestDate: string} | null;
};

export type OwnOvertimeRecordsInput = {
  from?: string;
  to?: string;
  status?: OwnOvertimeRecordStatus;
  dir?: 'asc' | 'desc';
  page: Pick<KeysetPageQuery, 'limit' | 'after' | 'before' | 'last' | 'exactCount' | 'size'>;
  /** Tests only: the tenant calendar day. */
  today?: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RawRecord = {
  row_id: string; day: string; status: OwnOvertimeRecordStatus; type: OwnOvertimeRecordType;
  attendance_id: string | null; clock_in: string | null; clock_out: string | null; ot_minutes: number | null;
  raw_minutes: number | null; calc_trace: unknown; has_source: boolean;
  req_id: string | null; req_status: 'pending' | 'approved' | 'rejected' | 'cancelled' | null;
  planned_start: string | null; planned_end: string | null; requested: number | null; approved: number | null;
  reason: string | null; remark: string | null; reject_reason: string | null; applied: boolean;
  auto_preplanned: boolean; cancellation_reason: string | null;
  submitted_on: string | null; decided_on: string | null; counted_on: string | null; req_count: number | null;
};

/**
 * The record set as one CTE. The window bounds both inputs by the overtime date; the request side keeps OT-only
 * applications (no proposed clock time), the same predicate as myOvertimePlans. A day with no application is a record
 * only when attendance recorded a payable figure for it: a legacy `ot_minutes > 0`, or a stored formula calculation
 * with a positive payable quantity. So "counted" is true by construction, and a day whose rule pays nothing without an
 * application is never shown as counted (it arrives as Pending Submission Request in Part 2).
 */
function recordsCte(tenantId: string, employmentId: string, w: {from?: string; to?: string}, today: string): SQL {
  const window = (col: SQL) => sql`${w.from ? sql`and ${col} >= ${w.from}::date` : sql``} ${w.to ? sql`and ${col} <= ${w.to}::date` : sql``}`;
  return sql`req as (
    select distinct on (c.attendance_date) c.id, c.attendance_date, c.status::text as status, c.planned_start_time, c.planned_end_time,
      c.requested_ot_minutes, c.approved_ot_minutes, c.applied_at, c.created_at, c.decided_at, c.reject_reason, c.reason, c.remark,
      c.auto_preplanned_shift_id is not null as auto_preplanned, c.cancellation_reason,
      count(*) over (partition by c.attendance_date) as req_count
    from attendance_correction c
    where c.tenant_id = ${tenantId}::uuid and c.employment_id = ${employmentId}::uuid
      and c.proposed_check_in is null and c.requested_ot_minutes is not null ${window(sql`c.attendance_date`)}
    order by c.attendance_date,
      (case c.status when 'pending' then 4 when 'approved' then 3 when 'rejected' then 2 else 1 end) desc, c.created_at desc, c.id desc
  ), day as (
    select a.id, a.attendance_date, a.check_in_at, a.check_out_at, a.ot_minutes, a.calc_trace,
      case when jsonb_typeof(a.calc_trace->'overtime'->'rawMinutes') = 'number' then (a.calc_trace->'overtime'->>'rawMinutes')::int end as raw_minutes,
      src.id is not null as has_source,
      coalesce(calc.duration_outcome <> 'refused' and calc.payable_numerator is not null and calc.payable_numerator <> '0', false) as formula_payable
    from attendance a
    left join attendance_overtime_source src
      on src.tenant_id = a.tenant_id and src.employment_id = a.employment_id and src.attendance_date = a.attendance_date
    left join attendance_overtime_calculation calc on calc.id = src.current_calculation_id
    where a.tenant_id = ${tenantId}::uuid and a.employment_id = ${employmentId}::uuid ${window(sql`a.attendance_date`)}
  ), rec as (
    select coalesce(req.id, day.id) as row_id, coalesce(day.attendance_date, req.attendance_date) as d,
      case when req.id is null then 'counted'
        when req.status = 'pending' then 'pending'
        when req.status = 'approved' and req.applied_at is null and req.attendance_date >= ${today}::date and day.check_in_at is null then 'planned'
        when req.status = 'approved' then 'approved'
        when req.status = 'rejected' then 'rejected'
        else 'withdrawn' end as status,
      case when req.id is null then 'notApplied'
        when (req.created_at at time zone ${HR_LOCAL_TZ})::date < req.attendance_date then 'inAdvance'
        else 'afterWork' end as type,
      day.id as attendance_id, day.check_in_at::text as clock_in, day.check_out_at::text as clock_out, day.ot_minutes, day.raw_minutes,
      day.calc_trace, coalesce(day.has_source, false) as has_source,
      req.id as req_id, req.status as req_status, req.planned_start_time::text as planned_start, req.planned_end_time::text as planned_end,
      req.requested_ot_minutes as requested, req.approved_ot_minutes as approved, req.reason, req.remark, req.reject_reason,
      req.applied_at is not null as applied, coalesce(req.auto_preplanned, false) as auto_preplanned, req.cancellation_reason,
      (req.created_at at time zone ${HR_LOCAL_TZ})::date::text as submitted_on,
      (req.decided_at at time zone ${HR_LOCAL_TZ})::date::text as decided_on,
      (req.applied_at at time zone ${HR_LOCAL_TZ})::date::text as counted_on,
      req.req_count::int as req_count
    from day full join req on req.attendance_date = day.attendance_date
    where req.id is not null or day.ot_minutes > 0 or day.formula_payable
  )`;
}

/** Own employment only: the employment must belong to the session's person. RLS already hides other people's rows;
 *  this refuses a manager reading a report's records through the self-service read. */
async function assertOwnEmploymentTx(tx: Tx, ctx: SessionContext, employmentId: string) {
  if (!UUID.test(employmentId) || !ctx.personId) throw new Error('Overtime records are available for your own employment only.');
  const [own] = await tx.execute<{ok: boolean}>(sql`select exists(select 1 from employment e where e.id = ${employmentId}::uuid
    and e.tenant_id = ${ctx.tenantId}::uuid and e.person_id = ${ctx.personId}::uuid) as ok`);
  if (!own?.ok) throw new Error('Overtime records are available for your own employment only.');
}

export function ownOvertimeRecords(ctx: SessionContext, employmentId: string, input: OwnOvertimeRecordsInput): Promise<OwnOvertimeRecordsPage> {
  const {page} = input;
  if (!Number.isSafeInteger(page.limit) || page.limit < 1 || page.limit > 2000) throw new RangeError('Invalid overtime records page');
  if (input.from !== undefined && !ISO_DATE.test(input.from)) throw new RangeError('Invalid overtime records window');
  if (input.to !== undefined && !ISO_DATE.test(input.to)) throw new RangeError('Invalid overtime records window');
  if (input.status !== undefined && !OWN_OVERTIME_RECORD_STATUSES.includes(input.status)) throw new RangeError('Invalid overtime record status');
  const today = input.today ?? todayInKualaLumpur();
  const desc = input.dir !== 'asc';
  return withTenant(ctx, async (tx) => {
    await assertOwnEmploymentTx(tx, ctx, employmentId);
    const cte = recordsCte(ctx.tenantId, employmentId, input, today);
    const statusWhere = input.status ? sql`and rec.status = ${input.status}` : sql``;
    // The anchor is the date of the row the cursor names. Dates are unique per record, so the date is the whole key.
    const anchor = (id: string) => sql`(select x.attendance_date from (
      select a.attendance_date from attendance a where a.id = ${id}::uuid and a.employment_id = ${employmentId}::uuid
      union all
      select c.attendance_date from attendance_correction c where c.id = ${id}::uuid and c.employment_id = ${employmentId}::uuid) x limit 1)`;
    const read = async (cursor: Pick<KeysetPageQuery, 'after' | 'before' | 'last'>) => {
      const backwards = cursor.before !== undefined || cursor.last;
      // List order is date desc (default) or asc; "after" continues in list order, "before" steps back against it.
      const forwardOp = desc ? sql`<` : sql`>`, backOp = desc ? sql`>` : sql`<`;
      const seek = cursor.after ? sql`and rec.d ${forwardOp} ${anchor(cursor.after)}` : cursor.before ? sql`and rec.d ${backOp} ${anchor(cursor.before)}` : sql``;
      const order = desc !== backwards ? sql`rec.d desc` : sql`rec.d asc`;
      return [...await tx.execute<RawRecord>(sql`with ${cte} select rec.*, to_char(rec.d, 'YYYY-MM-DD') as day from rec where true ${statusWhere} ${seek}
        order by ${order} limit ${keysetReadLimit(page)}`)];
    };
    const cursor = {after: page.after, before: page.before, last: page.last};
    let fetched = await read(cursor), anchorFound = true;
    if (fetched.length === 0 && (cursor.after || cursor.before)) { anchorFound = false; fetched = await read({last: false}); }
    const sliced = keysetSlice(fetched, {...(anchorFound ? cursor : {last: false}), limit: page.limit}, anchorFound);
    const grouped = [...await tx.execute<{status: OwnOvertimeRecordStatus; n: number}>(sql`with ${cte}
      select rec.status, count(*)::int as n from rec group by rec.status`)];
    const counts = Object.fromEntries(OWN_OVERTIME_RECORD_STATUSES.map((s) => [s, 0])) as OwnOvertimeRecordCounts;
    for (const g of grouped) counts[g.status] = Number(g.n);
    const seen = input.status ? counts[input.status] : Object.values(counts).reduce((a, b) => a + b, 0);
    // The chips are exact per-status counts for one employee's window, so the pager total is exact too.
    const total = cappedTotal(seen, listCountCap(page.size), true);
    const rows = sliced.rows;
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    // One transaction connection: the three page reads run in turn, each set-based over the page's rows.
    const formulas = await formulaOvertimeForRowsTx(tx, ctx, rows.filter((r) => r.attendance_id).map((r) => ({employmentId, date: r.day, calcTrace: r.calc_trace})));
    const workflows = await attendanceWorkflowsForTx(tx, rows.flatMap((r) => (r.req_id ? [r.req_id] : [])));
    // Resolved once for the whole page: the submit check re-resolves it for the chosen date.
    const backdate = rows.some((r) => r.req_status === 'rejected' || r.req_status === 'cancelled')
      ? await ownOvertimeBackdateLimitTx(tx, ctx, {employmentId, date: yesterday}) : null;
    return {
      rows: rows.map((r) => toRecord(r, employmentId, today, formulas, workflows, backdate)),
      counts, backdate, total, hasPrev: sliced.hasPrev, hasNext: sliced.hasNext, anchorFound,
    };
  }, {readOnlySnapshot: true});
}

function toRecord(r: RawRecord, employmentId: string, today: string, formulas: Map<string, FormulaOvertimeRecord | null>,
  workflows: Awaited<ReturnType<typeof attendanceWorkflowsForTx>>, backdate: {earliestDate: string} | null): OwnOvertimeRecord {
  const workflow = r.req_id ? workflows.get(r.req_id) ?? null : null;
  const reqStatus = r.req_status;
  // Apply only where a new application passes the duplicate guards: no pending application and no approved one on the
  // date. A day counted without an application is NOT offered Apply: it is already paid, and an approved application
  // would replace the automatic figure (the plan's warning). Past the backdate limit the row says so instead.
  const reopen = reqStatus === 'rejected' || reqStatus === 'cancelled';
  const apply = !reopen ? null : r.day >= today || !backdate || r.day >= backdate.earliestDate ? 'available' : 'tooLate';
  const autoWithdrawal = reqStatus === 'cancelled' ? autoPreplannedWithdrawalCause(r.cancellation_reason) : null;
  const formulaOvertime = r.attendance_id ? formulas.get(`${employmentId}|${r.day}`) ?? null : null;
  return {
    id: r.row_id, date: r.day, type: r.type, status: r.status,
    application: r.req_id && reqStatus ? {
      id: r.req_id, status: reqStatus, plannedStart: r.planned_start?.slice(0, 5) ?? null, plannedEnd: r.planned_end?.slice(0, 5) ?? null,
      requestedMinutes: r.requested, approvedMinutes: r.approved, reason: r.reason, remark: r.remark, rejectReason: r.reject_reason,
      submittedOn: r.submitted_on ?? '', decidedOn: r.decided_on, countedOn: r.counted_on, count: Number(r.req_count ?? 1),
      canWithdraw: reqStatus === 'pending' || (reqStatus === 'approved' && !r.applied && r.day >= today),
      ...(r.auto_preplanned ? {autoPreplanned: true as const} : {}), ...(autoWithdrawal ? {autoWithdrawal} : {}),
      assignedApproverNames: workflow ? (workflow.effectiveStages[workflow.currentStage]?.approvers.map((a) => a.name) ?? []) : null,
      workflow,
    } : null,
    clockIn: r.clock_in?.slice(0, 5) ?? null, clockOut: r.clock_out?.slice(0, 5) ?? null,
    clockedMinutes: r.raw_minutes ?? formulaOvertime?.minuteDeduction?.actual ?? null, payableMinutes: r.ot_minutes, formulaOvertime,
    payableFinal: r.status !== 'pending' && r.status !== 'planned',
    apply,
  };
}
