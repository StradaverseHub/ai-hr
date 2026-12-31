/**
 * WHAT WAS ADJUSTED, AND WHAT WOULD BE (board 864b2f2d): the reads behind the Leave Adjustments list, one adjustment's
 * details, and the employees and balances the Add Adjustment page shows before anything is written. Nothing here writes;
 * the writer is core/leave-adjustment.ts.
 *
 * WHO SEES AN ADJUSTMENT. The batch row is readable across the tenant, its ledger rows only for the employees a session may
 * see (`leave_ledger_rls`). An adjustment is therefore shown when one of ITS ROWS is visible, and every name, count and
 * balance comes from visible rows only. One that has no rows (every balance was frozen, or a reset removed them) has no
 * employee to go by: it is shown to an administrator of every company, and to the person who made it if it wrote nothing.
 *
 * SCALE. Page, count and facts are one statement each whatever the number of adjustments or employees; the lists are keyset
 * pages and the counts stop at 1,000 (lib/pagination.ts).
 */
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { anyUuid, uuidArrayParam } from '../db/sql-arrays';
import { isAdmin } from '../lib/authz-model';
import { isCalendarDate } from '../lib/calendar-date';
import type { LeaveAdjustmentFilters } from '../lib/leave-adjustment-list';
import {
  LIST_COUNT_CAP, cappedTotal, keysetReadLimit, keysetSlice, listCountCap,
  type KeysetPageQuery, type KeysetRead, type ListTotal,
} from '../lib/pagination';
import { actorDisplayNameSql } from './actor-display-names';
import { READABLE_EMPLOYMENTS, SELECTION_UUID, cleanSelectionCursor, employeeSearchSql, readEmployeePicksTx, type EmployeePick, type SelectionCursor } from './employee-selection';
import { LeaveAdjustmentError } from './leave-adjustment';
import { ADMINISTERS_EVERY_COMPANY } from './leave-reversal-scope';
import { orgCriteriaPredicate, type OrgCriteria } from './org-criteria';
import { listAllProfileOptions } from './profile-options';

/** Employees on one page of the details, of View Employees and of the review. */
export const ADJUSTMENT_EMPLOYEE_PAGE = 20;

/** Every read here in one snapshot, for an HR administrator only; row security then decides which employees. */
function readAsHr<T>(ctx: SessionContext, read: (tx: Tx) => Promise<T>): Promise<T> {
  if (!isAdmin(ctx)) throw new LeaveAdjustmentError('Only an HR administrator can see leave adjustments.');
  return withTenant(ctx, read, { readOnlySnapshot: true });
}
const round2 = (n: number): number => Math.round(n * 100) / 100;
const textOf = (raw: unknown) => (typeof raw === 'string' ? raw.trim().slice(0, 100) : '');
/** A timestamp as the Malaysian day it fell on. */
const klDay = (column: SQL) => sql`((${column} at time zone 'Asia/Kuala_Lumpur')::date)::text`;

/**
 * 470dbc9d — what Add Adjustment opens with when a link names one employee (`adjustmentForHref`): that employee, under this
 * administrator's own company access, and nobody when they may not be chosen. Read in the same transaction as the profile options
 * its filters show, so the page takes no more transactions with such a link than without one.
 */
export async function readAdjustmentStart(ctx: SessionContext, employmentId: string | null): Promise<{ profileOptions: Awaited<ReturnType<typeof listAllProfileOptions>>; employees: EmployeePick[] }> {
  const named = employmentId !== null && SELECTION_UUID.test(employmentId) ? [employmentId] : [];
  return readAsHr(ctx, async (tx) => ({ profileOptions: await listAllProfileOptions(ctx, {}, tx), employees: named.length ? await readEmployeePicksTx(tx, named) : [] }));
}

// ── Which adjustments, over `leave_adjustment_batch b` ───────────────────────────────────────────────────────────────

/** `b` as this session may see it, narrowed by the filters that concern its employees: company, leave type and employee
 *  must hold in the SAME ledger row. */
function visibleBatch(ctx: SessionContext, f: Pick<LeaveAdjustmentFilters, 'companyId' | 'leaveTypeId' | 'search'>): SQL {
  const byPerson = Boolean(f.companyId || f.search);
  const withRows = sql`exists (select 1 from leave_ledger l
    ${byPerson ? sql`join employment e on e.id = l.employment_id join person p on p.id = e.person_id` : sql``}
    where l.adjustment_batch_id = b.id
      ${f.companyId ? sql`and e.company_id = ${f.companyId}::uuid` : sql``}
      ${f.leaveTypeId ? sql`and l.leave_type_id = ${f.leaveTypeId}::uuid` : sql``}
      ${f.search ? sql`and ${employeeSearchSql(f.search, sql`p.full_name`, sql`e.employee_code`)}` : sql``})`;
  if (byPerson) return withRows;
  return sql`(${withRows} or (
    (${ADMINISTERS_EVERY_COMPANY} or (b.written_count = 0 and b.actor_user_id = ${ctx.userId ?? null}::uuid))
    and not exists (select 1 from leave_ledger l where l.adjustment_batch_id = b.id)
    ${f.leaveTypeId ? sql`and exists (select 1 from domain_event ev where ${appliedEvent(sql`ev.aggregate_id = b.id`)}
      and ev.payload -> 'leaveTypeIds' @> to_jsonb(${f.leaveTypeId}::text))` : sql``}))`;
}
/** The one event that recorded the adjustment, which still names its leave types when no row does. */
const appliedEvent = (which: SQL) => sql`ev.aggregate_type = 'leave-adjustment-batch' and ${which} and ev.event_type = 'leave.adjustment.applied'`;

type BatchRow = {
  id: string; adjusted_on: string; days: string; effective_on: string; reason: string; targeted: number; written: number;
  adjusted_by: string | null; reversed_on: string | null; reversed_by: string | null; every: boolean;
};
const BATCH = sql`select b.id, ${klDay(sql`b.created_at`)} as adjusted_on, b.days::text as days, b.effective_on::text as effective_on,
    b.reason, b.targeted_count as targeted, b.written_count as written, ${actorDisplayNameSql(sql`b.actor_user_id`)} as adjusted_by,
    ${klDay(sql`b.reversed_at`)} as reversed_on, ${actorDisplayNameSql(sql`b.reversed_by_user_id`)} as reversed_by,
    ${ADMINISTERS_EVERY_COMPANY} as every
  from leave_adjustment_batch b`;

type Facts = { employees: number; readable: number; leaveTypes: string[] };
/** Leave types, employees and readable rows of the adjustments given, from the rows each one WROTE: a reversal's rows carry
 *  the same batch and "Reversal of: …" as their reason. */
async function batchFactsTx(tx: Tx, ids: readonly string[]): Promise<Map<string, Facts>> {
  if (!ids.length) return new Map();
  const rows = await tx.execute<{ id: string; employees: number; readable: number; leave_types: string[] | null }>(sql`
    select l.adjustment_batch_id as id, count(distinct l.employment_id)::int as employees, count(*)::int as readable,
        json_agg(distinct lt.name) as leave_types
      from leave_ledger l
      join leave_adjustment_batch b on b.id = l.adjustment_batch_id and b.reason = l.reason
      join leave_type lt on lt.id = l.leave_type_id
      where ${anyUuid(sql`l.adjustment_batch_id`, ids)}
      group by l.adjustment_batch_id
    union all
    select ev.aggregate_id, 0, 0, (select json_agg(lt.name order by lt.name)
        from jsonb_array_elements_text(ev.payload -> 'leaveTypeIds') asked(id) join leave_type lt on lt.id::text = asked.id)
      from domain_event ev
      where ${appliedEvent(anyUuid(sql`ev.aggregate_id`, ids))}
        and not exists (select 1 from leave_ledger l where l.adjustment_batch_id = ev.aggregate_id)`);
  return new Map([...rows].map((r) => [r.id, { employees: r.employees, readable: r.readable, leaveTypes: r.leave_types ?? [] }]));
}
const NO_FACTS: Facts = { employees: 0, readable: 0, leaveTypes: [] };

// ── The list ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type LeaveAdjustmentRow = {
  id: string;
  /** The Malaysian day it was made. */
  adjustedOn: string;
  leaveTypes: string[];
  reason: string;
  /** Signed: below zero deducts. */
  days: number;
  effectiveOn: string;
  /** Employees this reader may see. */
  employees: number;
  adjustedBy: string | null;
  reversed: boolean;
  /** False when it also covers employees outside this reader's access: reversing is all or nothing. */
  reversible: boolean;
};
export type LeaveAdjustmentListPage = KeysetRead & { rows: LeaveAdjustmentRow[] };

/** The adjustments this reader may see, newest first, one keyset page. Three statements: the page, its facts, the count. */
export async function listLeaveAdjustmentsPage(
  ctx: SessionContext,
  filters: LeaveAdjustmentFilters,
  page: Pick<KeysetPageQuery, 'size' | 'limit' | 'after' | 'before' | 'last' | 'exactCount'>,
): Promise<LeaveAdjustmentListPage> {
  const where = sql.join(
    [
      visibleBatch(ctx, filters),
      ...(filters.direction ? [filters.direction === 'add' ? sql`b.days > 0` : sql`b.days < 0`] : []),
      ...(filters.from ? [sql`b.created_at >= (${filters.from}::date)::timestamp at time zone 'Asia/Kuala_Lumpur'`] : []),
      ...(filters.to ? [sql`b.created_at < (${filters.to}::date + 1)::timestamp at time zone 'Asia/Kuala_Lumpur'`] : []),
    ],
    sql` and `,
  );
  const anchor = (id: string) => sql`(select a.created_at, a.id from leave_adjustment_batch a where a.id = ${id}::uuid)`;
  return readAsHr(ctx, async (tx) => {
    const read = async (at: Pick<KeysetPageQuery, 'after' | 'before' | 'last'>) => {
      const backwards = at.before !== undefined || at.last;
      const from = at.after ? sql`and (b.created_at, b.id) < ${anchor(at.after)}` : at.before ? sql`and (b.created_at, b.id) > ${anchor(at.before)}` : sql``;
      return [...(await tx.execute<BatchRow>(sql`${BATCH} where ${where} ${from}
        order by ${backwards ? sql`b.created_at asc, b.id asc` : sql`b.created_at desc, b.id desc`} limit ${keysetReadLimit(page)}`))];
    };
    let at: Pick<KeysetPageQuery, 'after' | 'before' | 'last'> = { after: page.after, before: page.before, last: page.last };
    let found = await read(at);
    let anchorFound = true;
    if (!found.length && (at.after || at.before)) {
      anchorFound = false;
      at = { last: false };
      found = await read(at);
    }
    const { rows, hasPrev, hasNext } = keysetSlice(found, { ...at, limit: page.limit }, anchorFound);
    const facts = await batchFactsTx(tx, rows.map((r) => r.id));
    const cap = listCountCap(page.size);
    const [count] = await tx.execute<{ seen: number }>(sql`select count(*)::int as seen
      from (select 1 from leave_adjustment_batch b where ${where} ${page.exactCount ? sql`` : sql`limit ${cap + 1}`}) matching`);
    return {
      rows: rows.map((r) => {
        const own = facts.get(r.id) ?? NO_FACTS;
        return {
          id: r.id, adjustedOn: r.adjusted_on, leaveTypes: own.leaveTypes, reason: r.reason, days: Number(r.days),
          effectiveOn: r.effective_on, employees: own.employees, adjustedBy: r.adjusted_by, reversed: r.reversed_on !== null,
          reversible: r.every || own.readable >= r.written,
        };
      }),
      total: cappedTotal(Number(count?.seen ?? 0), cap, page.exactCount),
      hasPrev, hasNext, anchorFound,
    };
  });
}

// ── One adjustment ───────────────────────────────────────────────────────────────────────────────────────────────────

export type LeaveAdjustmentDetails = Omit<LeaveAdjustmentRow, 'reversed'> & {
  reversal: { on: string; by: string | null } | null;
  /** Balances left alone because they are frozen for encashment. Null for a reader who cannot see every row it wrote. */
  skipped: number | null;
};
/** One employee and leave type. `previous` is the balance on the effective date without this adjustment. */
export type LeaveAdjustmentLine = {
  id: string; name: string; employeeCode: string | null; leaveType: string; previous: number; days: number; next: number;
};
export type LeaveAdjustmentDetailsPage = {
  /** Null when there is no such adjustment, or none this reader may see. The two are not told apart. */
  details: LeaveAdjustmentDetails | null;
  rows: LeaveAdjustmentLine[];
  next: string | null;
  total: ListTotal;
};

/**
 * One adjustment and a page of the employees it changed.
 *
 * THE BALANCES ARE WORKED OUT, not stored: `previous` is the sum of the leave records dated on or before the effective date,
 * leaving out every row of this adjustment (its reversal too), and `next` adds this row's days. So a reversed adjustment
 * still shows what it did. Leave Management's Adjustment History counts a reversal of the same date in its "before".
 */
export async function readLeaveAdjustmentDetails(
  ctx: SessionContext,
  input: { id?: unknown; search?: unknown; after?: unknown },
): Promise<LeaveAdjustmentDetailsPage> {
  const nothing: LeaveAdjustmentDetailsPage = { details: null, rows: [], next: null, total: { count: 0, capped: false } };
  const id = typeof input?.id === 'string' && SELECTION_UUID.test(input.id) ? input.id.toLowerCase() : null;
  if (!id) return nothing;
  const after = typeof input.after === 'string' && SELECTION_UUID.test(input.after) ? input.after : null;
  const lines = sql`from leave_ledger l join employment e on e.id = l.employment_id join person p on p.id = e.person_id
    join leave_type lt on lt.id = l.leave_type_id`;
  const place = sql`p.full_name, e.id, lt.name, l.id`;
  return readAsHr(ctx, async (tx) => {
    const [b] = await tx.execute<BatchRow>(sql`${BATCH} where b.id = ${id}::uuid and ${visibleBatch(ctx, {})}`);
    if (!b) return nothing;
    const own = (await batchFactsTx(tx, [id])).get(id) ?? NO_FACTS;
    const wrote = sql`l.adjustment_batch_id = ${id}::uuid and l.reason = ${b.reason}
      and ${employeeSearchSql(textOf(input.search), sql`p.full_name`, sql`e.employee_code`)}`;
    const found = [...(await tx.execute<{ id: string; name: string; code: string | null; leave_type: string; days: string; previous: string }>(sql`
      with page as materialized (
        select l.id, l.employment_id, l.leave_type_id, l.days, p.full_name as name, e.employee_code as code, lt.name as leave_type
          ${lines} where ${wrote} ${after ? sql`and (${place}) > (select ${place} ${lines} where l.id = ${after}::uuid)` : sql``}
          order by ${place} limit ${ADJUSTMENT_EMPLOYEE_PAGE + 1})
      select page.id, page.name, page.code, page.leave_type, page.days::text as days, coalesce(sum(o.days), 0)::text as previous
        from page left join leave_ledger o on o.employment_id = page.employment_id and o.leave_type_id = page.leave_type_id
          and o.effective_on <= ${b.effective_on}::date and o.adjustment_batch_id is distinct from ${id}::uuid
        group by page.id, page.employment_id, page.name, page.code, page.leave_type, page.days
        order by page.name, page.employment_id, page.leave_type, page.id`))];
    const [count] = await tx.execute<{ seen: number }>(sql`select count(*)::int as seen
      from (select 1 ${lines} where ${wrote} limit ${LIST_COUNT_CAP + 1}) matching`);
    const rows = found.slice(0, ADJUSTMENT_EMPLOYEE_PAGE).map((r) => {
      const days = Number(r.days), previous = round2(Number(r.previous));
      return { id: r.id, name: r.name, employeeCode: r.code, leaveType: r.leave_type, previous, days, next: round2(previous + days) };
    });
    const reversible = b.every || own.readable >= b.written;
    return {
      details: {
        id, adjustedOn: b.adjusted_on, leaveTypes: own.leaveTypes, reason: b.reason, days: Number(b.days), effectiveOn: b.effective_on,
        employees: own.employees, adjustedBy: b.adjusted_by, reversible,
        reversal: b.reversed_on ? { on: b.reversed_on, by: b.reversed_by } : null,
        skipped: reversible ? b.targeted - b.written : null,
      },
      rows,
      next: found.length > rows.length ? (rows.at(-1)?.id ?? null) : null,
      total: cappedTotal(Number(count?.seen ?? 0), LIST_COUNT_CAP),
    };
  });
}

// ── Before it is applied ─────────────────────────────────────────────────────────────────────────────────────────────

/** Who an adjustment would reach: the question the save resolves, on the same effective date. */
export type AdjustmentAudience = { targetMode: 'criteria' | 'individual'; criteria: OrgCriteria; employmentIds: string[]; effectiveOn: string };

/** Over the table `employment`: the criteria resolver's own predicate (`resolveAdjustmentTargets`), or the people picked. The
 *  save takes picked people as they are, so nobody is left out here for having resigned. */
const reached = (a: AdjustmentAudience): SQL => a.targetMode === 'criteria'
  ? orgCriteriaPredicate({ criteria: a.criteria, asOf: a.effectiveOn })
  : sql`employment.id = any(${uuidArrayParam(a.employmentIds.filter((id) => SELECTION_UUID.test(id)))})`;
const PEOPLE = sql`from ${READABLE_EMPLOYMENTS} join employment on employment.id = readable.id join person pp on pp.id = employment.person_id`;

export type AdjustmentEmployee = { id: string; name: string; employeeCode: string | null; company: string; department: string | null };
export type AdjustmentEmployeePage = { rows: AdjustmentEmployee[]; next: SelectionCursor | null; total: ListTotal };

/** View Employees: a page of the people an adjustment would reach, with their department on the effective date. */
export async function listAdjustmentAudience(
  ctx: SessionContext, input: AdjustmentAudience & { search?: unknown; after?: unknown },
): Promise<AdjustmentEmployeePage> {
  if (!isCalendarDate(input.effectiveOn)) return { rows: [], next: null, total: { count: 0, capped: false } };
  const after = cleanSelectionCursor(input.after);
  const matching = sql`${reached(input)} and ${employeeSearchSql(textOf(input.search), sql`pp.full_name`, sql`employment.employee_code`)}`;
  return readAsHr(ctx, async (tx) => {
    const found = [...(await tx.execute<{ id: string; name: string; code: string | null; company: string; department: string | null }>(sql`
      select pg.id, pg.name, pg.code, c.legal_name as company, dp.name as department from (
        select employment.id, employment.company_id, pp.full_name as name, employment.employee_code as code ${PEOPLE}
          where ${matching} ${after ? sql`and (pp.full_name, employment.id) > (${after.name}::text, ${after.id}::uuid)` : sql``}
          order by pp.full_name, employment.id limit ${ADJUSTMENT_EMPLOYEE_PAGE + 1}) pg
      join company c on c.id = pg.company_id
      left join lateral (select d.name from assignment a join department d on d.id = a.department_id
        where a.employment_id = pg.id and a.superseded_at is null and a.valid_from <= ${input.effectiveOn}::date
          and (a.valid_to is null or a.valid_to >= ${input.effectiveOn}::date)
        order by a.valid_from desc limit 1) dp on true
      order by pg.name, pg.id`))];
    const [count] = await tx.execute<{ seen: number }>(
      sql`select count(*)::int as seen from (select 1 ${PEOPLE} where ${matching} limit ${LIST_COUNT_CAP + 1}) matching`,
    );
    const rows = found.slice(0, ADJUSTMENT_EMPLOYEE_PAGE);
    const last = rows.at(-1);
    return {
      rows: rows.map((r) => ({ id: r.id, name: r.name, employeeCode: r.code, company: r.company, department: r.department })),
      next: found.length > rows.length && last ? { name: last.name, id: last.id } : null,
      total: cappedTotal(Number(count?.seen ?? 0), LIST_COUNT_CAP),
    };
  });
}

/** Where a page of the review ended: the employee, then the leave type. */
export type AdjustmentReviewCursor = SelectionCursor & { leaveType: string; leaveTypeId: string };
/** `frozen` is a balance the save skips, so `next` stays at `previous`. */
export type AdjustmentReviewLine = Omit<LeaveAdjustmentLine, 'days'> & { frozen: boolean };
export type AdjustmentReviewPage = { rows: AdjustmentReviewLine[]; next: AdjustmentReviewCursor | null; total: ListTotal };

/** Review & Process: each employee's balance before and after, one line per leave type, as the details will show it. */
export async function reviewAdjustmentBalances(
  ctx: SessionContext, input: AdjustmentAudience & { leaveTypeIds: string[]; days: number; search?: unknown; after?: unknown },
): Promise<AdjustmentReviewPage> {
  const typeIds = [...new Set(input.leaveTypeIds.filter((id) => SELECTION_UUID.test(id)))];
  if (!isCalendarDate(input.effectiveOn) || !Number.isFinite(input.days) || !typeIds.length) {
    return { rows: [], next: null, total: { count: 0, capped: false } };
  }
  const after = reviewCursorOf(input.after);
  const lines = sql`${PEOPLE} cross join leave_type lt where ${anyUuid(sql`lt.id`, typeIds)} and ${reached(input)}
    and ${employeeSearchSql(textOf(input.search), sql`pp.full_name`, sql`employment.employee_code`)}`;
  return readAsHr(ctx, async (tx) => {
    const found = [...(await tx.execute<{ id: string; type_id: string; name: string; code: string | null; leave_type: string; previous: string }>(sql`
      with page as materialized (
        select employment.id, lt.id as type_id, pp.full_name as name, employment.employee_code as code, lt.name as leave_type ${lines}
          ${after ? sql`and (pp.full_name, employment.id, lt.name, lt.id) > (${after.name}::text, ${after.id}::uuid, ${after.leaveType}::text, ${after.leaveTypeId}::uuid)` : sql``}
          order by pp.full_name, employment.id, lt.name, lt.id limit ${ADJUSTMENT_EMPLOYEE_PAGE + 1})
      select page.*, coalesce(sum(o.days), 0)::text as previous
        from page left join leave_ledger o on o.employment_id = page.id and o.leave_type_id = page.type_id
          and o.effective_on <= ${input.effectiveOn}::date
        group by page.id, page.type_id, page.name, page.code, page.leave_type
        order by page.name, page.id, page.leave_type, page.type_id`))];
    const [count] = await tx.execute<{ seen: number }>(
      sql`select count(*)::int as seen from (select 1 ${lines} limit ${LIST_COUNT_CAP + 1}) matching`,
    );
    const rows = found.slice(0, ADJUSTMENT_EMPLOYEE_PAGE);
    // The save's own answer to which balances it leaves alone.
    const { frozenAdjustmentKeys } = await import('./leave');
    const frozen = await frozenAdjustmentKeys(tx, [...new Set(rows.map((r) => r.id))], typeIds);
    const last = rows.at(-1);
    return {
      rows: rows.map((r) => {
        const key = `${r.id}|${r.type_id}`, previous = round2(Number(r.previous)), skipped = frozen.has(key);
        return { id: key, name: r.name, employeeCode: r.code, leaveType: r.leave_type, previous, next: skipped ? previous : round2(previous + input.days), frozen: skipped };
      }),
      next: found.length > rows.length && last ? { name: last.name, id: last.id, leaveType: last.leave_type, leaveTypeId: last.type_id } : null,
      total: cappedTotal(Number(count?.seen ?? 0), LIST_COUNT_CAP),
    };
  });
}

function reviewCursorOf(raw: unknown): AdjustmentReviewCursor | null {
  const person = cleanSelectionCursor(raw);
  if (!person) return null;
  const { leaveType, leaveTypeId } = raw as Record<string, unknown>;
  return typeof leaveType === 'string' && typeof leaveTypeId === 'string' && SELECTION_UUID.test(leaveTypeId)
    ? { ...person, leaveType, leaveTypeId } : null;
}
