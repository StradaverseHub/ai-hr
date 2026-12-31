/**
 * 470dbc9d — WHO A GENERATE ENTITLEMENT RUN FAILED FOR, AND GENERATING AGAIN FOR THEM.
 *
 * READ BACK AS IT WAS STORED, never worked out again: what a line came to is `storedVerdictSql`, and whether HR has something to
 * correct is `isCorrectable` (lib/leave-generation-status.ts), the rule the run's own counts were made by. An employee is one of
 * `employees` however many leave types failed for them; the list has a row for each, because each has its own correction.
 *
 * AN AUTOMATIC RUN keeps a line only for a calculation that failed, so it lists those; the rest it has as counts.
 */
import { and, eq, sql, type SQL } from 'drizzle-orm';

import { withTenant, type SessionContext, type Tx } from '../db/client';
import { leaveGenerationRun } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { GENERATION_PEOPLE_PAGE, type GenerationFailedRow } from '../lib/leave-generation-people';
import { NOT_INCLUDED_REASONS } from '../lib/leave-generation-results';
import {
  GENERATION_FAILURE_REASONS,
  GENERATION_FAILED_REASONS,
  NOT_CLEARED_BY_GENERATING,
  SAME_CORRECTION,
  correctableIn,
  generationRunChoice,
  generationTargetMode,
  readReasonDetail,
  type GenerationCorrectable,
  type GenerationFailedReason,
} from '../lib/leave-generation-status';
import type { ListTotal } from '../lib/pagination';
import { administersCompanyWhere } from './approvals';
import { EMPLOYEE_PICK_PASTE_MAX, employeeSearchSql, readEmployeePicksTx, type EmployeePick } from './employee-selection';
import { storedVerdictSql, textArray } from './leave-generation-people';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_RE = new RegExp(`^${UUID}$`, 'i');
const KEY_RE = new RegExp(`^(${UUID})\\|(${UUID})?$`, 'i');

export type LeaveGenerationFailedPage = {
  rows: GenerationFailedRow[];
  /** The next page starts after this row: `employment|leave type`. Null on the last page. */
  next: string | null;
  /** Rows the search and the reason find. */
  total: ListTotal;
  /** Of the whole run: the employees it failed for, and for how many of them each reason stands. */
  employees: number;
  reasons: { reason: GenerationFailedReason; employees: number }[];
  /** How many of them "Generate Again" takes: everyone with a reason another run can clear, up to what the form holds. */
  again: number;
};

/** What a run made before its employees were kept counts as failed: the calculation, and nothing else. */
const FAILURES: ReadonlySet<string> = new Set(GENERATION_FAILURE_REASONS);

type Run = { id: string; tenantId: string; leaveYear: number; untilMonth: number | null; leaveTypeIds: string[]; automatic: boolean; reasons: GenerationCorrectable[] };

async function readRun(tx: Tx, ctx: SessionContext, runId: string): Promise<Run | null> {
  const [run] = await tx
    .select({
      id: leaveGenerationRun.id,
      tenantId: leaveGenerationRun.tenantId,
      leaveYear: leaveGenerationRun.leaveYear,
      untilMonth: leaveGenerationRun.untilMonth,
      leaveTypeIds: leaveGenerationRun.leaveTypeIds,
      targetMode: leaveGenerationRun.targetMode,
      executionType: leaveGenerationRun.executionType,
      kept: sql<boolean>`${leaveGenerationRun.summary} -> 'people' is not null`,
    })
    .from(leaveGenerationRun)
    .where(and(eq(leaveGenerationRun.id, runId), eq(leaveGenerationRun.tenantId, ctx.tenantId)));
  if (!run) return null;
  const automatic = run.executionType === 'scheduler';
  const leaveTypeIds = Array.isArray(run.leaveTypeIds) ? run.leaveTypeIds.map(String) : [];
  const choice = generationRunChoice({ automatic, targetMode: generationTargetMode(run.targetMode), leaveTypes: leaveTypeIds.length });
  return { id: run.id, tenantId: run.tenantId, leaveYear: run.leaveYear, untilMonth: run.untilMonth, leaveTypeIds, automatic, reasons: correctableIn(choice).filter((r) => run.kept || FAILURES.has(r)) };
}

/** The reasons of a run as the list names them, in its order, and the ones another run can clear. */
const listedReasons = (run: Run): GenerationFailedReason[] => GENERATION_FAILED_REASONS.filter((reason) => run.reasons.includes(reason));
const clearedByGenerating = (run: Run) => listedReasons(run).filter((reason) => !NOT_CLEARED_BY_GENERATING.includes(reason));
const asListed: SQL = sql`case l.reason ${sql.join(Object.entries(SAME_CORRECTION).map(([reason, as]) => sql`when ${reason} then ${as}`), sql` `)} else l.reason end`;

/** Each employee of this administrator and each leave type the run failed for, once. Somebody left out before processing has the same
 *  reason on the line of every leave type: it is about them, and is one row without a leave type. */
const failedSql = (ctx: SessionContext, run: Run): SQL => sql`
  lines as materialized (
    select i.employment_id, case when i.outcome = any(${textArray(NOT_INCLUDED_REASONS)}) then null else i.leave_type_id end as leave_type_id,
      ${storedVerdictSql} as reason, i.reason_detail
    from leave_generation_run_item i where i.tenant_id = ${run.tenantId}::uuid and i.run_id = ${run.id}::uuid),
  failed as materialized (
    select l.employment_id, l.leave_type_id, ${asListed} as reason, min(l.reason_detail::text)::jsonb as detail
    from lines l where l.reason = any(${textArray(run.reasons)}) group by 1, 2, 3),
  people as materialized (
    select employment.id, person.full_name as name, employment.employee_code as code
    from employment join person on person.id = employment.person_id
    where employment.id in (select failed.employment_id from failed) and ${administersCompanyWhere(ctx, sql`employment.company_id`) ?? sql`true`})`;

/**
 * The employees one run failed for, twenty-five rows at a time: by reason, in the order HR meets them (`GENERATION_FAILED_REASONS`), then
 * by name; all of them, those of one reason, or those a name or an Employee ID finds. Null for a run that is not there.
 */
export async function leaveGenerationRunFailed(
  ctx: SessionContext,
  p: { runId: string; reason?: string | null; search?: string; after?: string | null },
): Promise<LeaveGenerationFailedPage | null> {
  if (!isAdmin(ctx)) throw new Error('Only an HR administrator can see past Generate Entitlement runs.');
  if (!UUID_RE.test(p.runId)) return null;
  const [, afterEmployment, afterType] = KEY_RE.exec(p.after ?? '') ?? [];
  return withTenant(
    ctx,
    async (tx) => {
      const run = await readRun(tx, ctx, p.runId);
      if (!run) return null;
      const reasons = listedReasons(run);
      const reason = reasons.find((r) => r === p.reason);
      const order = (m: SQL) => sql`${m}.place, ${m}.name, ${m}.employment_id, ${m}.type_name, ${m}.type_key`;
      const [read] = await tx.execute<{
        rows: { employment_id: string; name: string; code: string | null; leave_type_id: string | null; type_name: string; reason: GenerationFailedReason; detail: unknown }[];
        total: number;
        employees: number;
        again: number;
        reasons: { reason: GenerationFailedReason; employees: number }[];
      }>(sql`with ${failedSql(ctx, run)},
        listed as materialized (
          select f.employment_id, p.name, p.code, f.leave_type_id, coalesce(t.name, '') as type_name, coalesce(f.leave_type_id::text, '') as type_key,
            f.reason, f.detail, array_position(${textArray(reasons)}, f.reason) as place
          from failed f join people p on p.id = f.employment_id left join leave_type t on t.id = f.leave_type_id),
        matching as materialized (
          select l.* from listed l where ${reason ? sql`l.reason = ${reason}` : sql`true`}
            and ${employeeSearchSql(p.search?.slice(0, 100), sql`l.name`, sql`l.code`)}),
        page as materialized (
          select m.* from matching m
          ${
            afterEmployment
              ? sql`where (${order(sql`m`)}) > (select ${order(sql`a`)} from matching a where a.employment_id = ${afterEmployment}::uuid and a.type_key = ${(afterType ?? '').toLowerCase()} limit 1)`
              : sql``
          }
          order by ${order(sql`m`)} limit ${GENERATION_PEOPLE_PAGE + 1})
        select (select coalesce(json_agg(to_json(page) order by ${order(sql`page`)}), '[]'::json) from page) as rows,
          (select count(*)::int from matching) as total,
          (select count(distinct l.employment_id)::int from listed l) as employees,
          (select count(distinct l.employment_id)::int from listed l where l.reason = any(${textArray(clearedByGenerating(run))})) as again,
          (select coalesce(json_agg(json_build_object('reason', r.reason, 'employees', r.employees) order by r.place), '[]'::json)
            from (select l.reason, l.place, count(distinct l.employment_id)::int as employees from listed l group by l.reason, l.place) r) as reasons`);
      const rows = read.rows.slice(0, GENERATION_PEOPLE_PAGE).map((r): GenerationFailedRow => ({
        employmentId: r.employment_id,
        name: r.name,
        employeeCode: r.code,
        leaveTypeId: r.leave_type_id,
        leaveTypeName: r.leave_type_id === null ? null : r.type_name,
        reason: r.reason,
        detail: readReasonDetail(r.detail),
      }));
      const last = rows[rows.length - 1];
      return {
        rows,
        next: read.rows.length > rows.length && last ? `${last.employmentId}|${last.leaveTypeId ?? ''}` : null,
        total: { count: read.total, capped: false },
        employees: read.employees,
        reasons: read.reasons,
        // An automatic run is made again by itself; nobody chose the people of it.
        again: run.automatic ? 0 : Math.min(read.again, EMPLOYEE_PICK_PASTE_MAX),
      };
    },
    { readOnlySnapshot: true },
  );
}

/** What the form opens with for "Generate Again for Failed Employees". */
export type LeaveGenerationAgain = {
  runId: string;
  year: number;
  untilMonth: number | null;
  leaveTypeIds: string[];
  employees: EmployeePick[];
};

/**
 * The choices of one manual run, with the employees it failed for picked one by one: read from the run, never from an address, for the
 * companies of this administrator. Whoever has only reasons another run cannot clear is left out. Null for a run that is not there,
 * an automatic one, or one with nobody to take.
 */
export async function leaveGenerationRunAgain(ctx: SessionContext, p: { runId: string }): Promise<LeaveGenerationAgain | null> {
  if (!isAdmin(ctx)) throw new Error('Only an HR administrator can see past Generate Entitlement runs.');
  if (!UUID_RE.test(p.runId)) return null;
  return withTenant(
    ctx,
    async (tx) => {
      const run = await readRun(tx, ctx, p.runId);
      if (!run || run.automatic) return null;
      const found = await tx.execute<{ id: string }>(sql`with ${failedSql(ctx, run)}
        select people.id from people where people.id in (select failed.employment_id from failed where failed.reason = any(${textArray(clearedByGenerating(run))}))
        order by people.name, people.id limit ${EMPLOYEE_PICK_PASTE_MAX}`);
      const ids = [...found].map((r) => r.id);
      if (ids.length === 0) return null;
      const employees = await readEmployeePicksTx(tx, ids);
      return { runId: run.id, year: run.leaveYear, untilMonth: run.untilMonth, leaveTypeIds: run.leaveTypeIds, employees };
    },
    { readOnlySnapshot: true },
  );
}
