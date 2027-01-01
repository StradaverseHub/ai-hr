/**
 * fed8129b, 470dbc9d — GENERATE ENTITLEMENT, EMPLOYEES A PAGE AT A TIME: who is selected in step 2, and everybody of a past run.
 *
 * NOBODY'S BROWSER HOLDS THE SELECTION. The form sends its choices; the server works out who they select for this caller, as it does
 * again when the run starts, and answers with their number and one page of them. Nothing is worked out about what the run will do
 * for anybody: that is on the record of the run, once it has ended.
 *
 * A PAST RUN is read back as it was stored: the letters are in its record, and the reasons in its lines.
 */
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';

import { withTenant, type SessionContext, type Tx } from '../db/client';
import { anyUuid } from '../db/sql-arrays';
import { employment, leaveGenerationRun, leaveGenerationRunItem, leaveType } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { todayInKualaLumpur } from '../lib/hr-date';
import { GENERATION_PEOPLE_PAGE, orderWhy, storedDays, type GenerationPersonRow, type GenerationSelectedRow } from '../lib/leave-generation-people';
import { GENERATION_PERSON_STATUSES, statusLetter, type GenerationPersonStatus } from '../lib/leave-generation-status';
import type { ListTotal } from '../lib/pagination';
import { employeeSearchSql } from './employee-selection';
import { leaveGenerationSelectionTx, type LeaveGenerationRequest } from './leave-generation';
import { explainStoredLines, runLettersSql } from './leave-generation-log';
import { administersCompanyWhere } from './approvals';

export type LeaveGenerationPeoplePage = {
  rows: GenerationPersonRow[];
  /** The next page starts after this employee. Null on the last page. */
  next: string | null;
  total: ListTotal;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOBODY: LeaveGenerationPeoplePage = { rows: [], next: null, total: { count: 0, capped: false } };

type Place = { search?: string; after?: string | null };
type Named = GenerationSelectedRow;

/** One page of these employments by name, or of those a name or an Employee ID finds, by the house search rule. The order and the
 *  search are the database's; the company, the department and the position are the ones they have today. */
async function pageOfNames(tx: Tx, ctx: SessionContext, among: SQL, at: Place): Promise<{ people: Named[]; next: string | null; total: ListTotal }> {
  const after = at.after && UUID_RE.test(at.after) ? at.after : null;
  const today = todayInKualaLumpur();
  const found = [...(await tx.execute<{ id: string; name: string; code: string | null; company: string; department: string | null; position: string | null; total: number }>(sql`
    with matching as materialized (
      select employment.id, person.full_name as name, employment.employee_code as code, employment.company_id
      from employment join person on person.id = employment.person_id
      where ${among} and ${administersCompanyWhere(ctx, sql`employment.company_id`) ?? sql`true`}
        and ${employeeSearchSql(at.search?.slice(0, 100), sql`person.full_name`, sql`employment.employee_code`)}),
    page as (
      select m.* from matching m
      ${after ? sql`where (m.name, m.id) > (select a.name, a.id from matching a where a.id = ${after}::uuid)` : sql``}
      order by m.name, m.id limit ${GENERATION_PEOPLE_PAGE + 1})
    select page.id, page.name, page.code, (select count(*)::int from matching) as total, c.legal_name as company, held.department, held.position
    from page join company c on c.id = page.company_id
      left join lateral (select coalesce(nullif(trim(po.label), ''), nullif(trim(po.description), ''), po.title) as position,
          coalesce(nullif(trim(de.label), ''), nullif(trim(de.description), ''), de.name) as department
        from assignment a left join position po on po.id = a.position_id left join department de on de.id = a.department_id
        where a.employment_id = page.id and a.superseded_at is null and a.valid_from <= ${today}::date and (a.valid_to is null or a.valid_to >= ${today}::date)
        order by a.valid_from desc limit 1) held on true
    order by page.name, page.id`))];
  const people = found.slice(0, GENERATION_PEOPLE_PAGE).map((r) => ({ employmentId: r.id, name: r.name, employeeCode: r.code, company: r.company, department: r.department, position: r.position }));
  return { people, next: found.length > people.length ? people[people.length - 1].employmentId : null, total: { count: found[0]?.total ?? 0, capped: false } };
}

// ── Who is selected ──────────────────────────────────────────────────────────────────────────────────

export type LeaveGenerationSelectionPage = {
  rows: GenerationSelectedRow[];
  /** The next page starts after this employee. Null on the last page. */
  next: string | null;
  /** Those the search finds. */
  total: ListTotal;
  /** Everybody the run would be for, whatever is searched. */
  selected: number;
  /** A run for the entitlement tables: how many employees are in none of them, and the leave type whose list shows them. */
  outside: { employees: number; leaveType: { id: string; name: string } | null } | null;
};

/**
 * 470dbc9d — EVERYBODY A RUN WOULD BE FOR, one page of them by name, and their number. The same people as the run's own, by the same
 * function over the same two dates (`leaveGenerationSelectionTx`), within the companies of this administrator. Nothing is written, and
 * no entitlement is worked out.
 */
export async function leaveGenerationSelectionPage(ctx: SessionContext, p: Place & { request: LeaveGenerationRequest }): Promise<LeaveGenerationSelectionPage> {
  if (!isAdmin(ctx)) throw new Error('Only an HR administrator can select employees for Generate Entitlement.');
  return withTenant(
    ctx,
    async (tx) => {
      const { employmentIds, tables } = await leaveGenerationSelectionTx(tx, ctx, p.request);
      const outside = tables ? { employees: tables.outside, leaveType: tables.leaveType } : null;
      if (employmentIds.length === 0) return { rows: [], next: null, total: NOBODY.total, selected: 0, outside };
      const page = await pageOfNames(tx, ctx, anyUuid(sql`employment.id`, employmentIds), p);
      return { rows: page.people, next: page.next, total: page.total, selected: employmentIds.length, outside };
    },
    { readOnlySnapshot: true },
  );
}

// ── A past run ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Everybody a manual run was asked for, by name, twenty-five at a time: all of them, or those of one status, or those a name or an
 * Employee ID finds. Null for a run that is not there, and for one that did not keep them: an automatic run, or a run made before
 * this. An administrator of some companies is given their own employees.
 */
export async function leaveGenerationRunEmployees(
  ctx: SessionContext,
  p: Place & { runId: string; status?: GenerationPersonStatus | null },
): Promise<LeaveGenerationPeoplePage | null> {
  if (!isAdmin(ctx)) throw new Error('Only an HR administrator can see past Generate Entitlement runs.');
  if (!UUID_RE.test(p.runId)) return null;
  const status = GENERATION_PERSON_STATUSES.find((s) => s === p.status);
  return withTenant(
    ctx,
    async (tx) => {
      const [run] = await tx
        .select({
          id: leaveGenerationRun.id,
          tenantId: leaveGenerationRun.tenantId,
          leaveYear: leaveGenerationRun.leaveYear,
          untilMonth: leaveGenerationRun.untilMonth,
          createdAt: sql<string>`${leaveGenerationRun.createdAt}::text`,
          listed: sql<boolean>`${leaveGenerationRun.summary} #> '{people,statuses}' is not null`,
        })
        .from(leaveGenerationRun)
        .where(and(eq(leaveGenerationRun.id, p.runId), eq(leaveGenerationRun.tenantId, ctx.tenantId)));
      if (!run?.listed) return null;
      const letters = runLettersSql(run);
      const page = await pageOfNames(tx, ctx, sql`employment.id in (select l.employment_id from (${letters}) l ${status ? sql`where l.status = ${statusLetter(status)}` : sql``})`, p);
      if (page.people.length === 0) return { ...NOBODY, total: page.total };
      const items = await tx
        .select({
          employmentId: leaveGenerationRunItem.employmentId,
          leaveTypeId: leaveGenerationRunItem.leaveTypeId,
          leaveTypeName: leaveType.name,
          outcome: leaveGenerationRunItem.outcome,
          days: leaveGenerationRunItem.days,
          earnedDays: leaveGenerationRunItem.earnedDays,
          failureReason: leaveGenerationRunItem.failureReason,
          reasonDetail: leaveGenerationRunItem.reasonDetail,
          earningMethod: leaveGenerationRunItem.earningMethod,
          hiredOn: employment.hiredOn,
          terminatedOn: employment.terminatedOn,
        })
        .from(leaveGenerationRunItem)
        .innerJoin(leaveType, eq(leaveType.id, leaveGenerationRunItem.leaveTypeId))
        .innerJoin(employment, eq(employment.id, leaveGenerationRunItem.employmentId))
        .where(
          and(
            eq(leaveGenerationRunItem.tenantId, run.tenantId),
            eq(leaveGenerationRunItem.runId, run.id),
            inArray(leaveGenerationRunItem.employmentId, page.people.map((e) => e.employmentId)),
          ),
        )
        .orderBy(asc(leaveType.name));
      const { why, statusOf } = await explainStoredLines(tx, run, items);
      const rows = page.people.map((e): GenerationPersonRow => {
        const mine = items.flatMap((i, at) => (i.employmentId === e.employmentId ? [{ days: storedDays(i), why: why[at] }] : []));
        const now = statusOf(e.employmentId) ?? 'not_eligible';
        const days = Math.round(mine.reduce((n, i) => n + i.days, 0) * 100) / 100;
        // Somebody left out has the same reason on the line of every leave type: it is about them, and is said once.
        const reasons = mine[0]?.why.leaveTypeId === null ? [mine[0].why] : mine.map((i) => i.why);
        return { employmentId: e.employmentId, name: e.name, employeeCode: e.employeeCode, position: e.position, status: now, days: days > 0 ? days : null, why: orderWhy(now, reasons) };
      });
      return { rows, next: page.next, total: page.total };
    },
    { readOnlySnapshot: true },
  );
}
