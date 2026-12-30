/**
 * fed8129b — GENERATE ENTITLEMENT, EMPLOYEES A PAGE AT A TIME: the list of step 2, the list of step 3, and everybody of a past run.
 *
 * NOBODY'S BROWSER HOLDS THE SELECTION. The rehearsal of the whole selection answers with counts, one letter for each employee, and
 * its first page. Another page, a filter or a search asks the server again, which selects the same people for this caller, keeps the
 * ones the letters say, and works out the twenty-five on the page alone, with the same calculation. When the selection or somebody
 * on the page has changed since, it says so and the screen makes the whole check again: a page never disagrees with the figures
 * above it. The letters come back from the browser, so they choose what is listed and nothing else.
 *
 * A PAST RUN is read back as it was stored: the letters are in its record, and the reasons in its lines.
 */
import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';

import { withTenant, type SessionContext, type Tx } from '../db/client';
import { anyUuid } from '../db/sql-arrays';
import { employment, leaveGenerationRun, leaveGenerationRunItem, leaveType } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { todayInKualaLumpur } from '../lib/hr-date';
import { orderWhy, rehearsalRows, storedDays, type GenerationPersonRow } from '../lib/leave-generation-people';
import {
  GENERATION_PERSON_STATUSES,
  statusLetter,
  statusOfLetter,
  type GenerationPeople,
  type GenerationPersonStatus,
} from '../lib/leave-generation-status';
import type { ListTotal } from '../lib/pagination';
import { leaveEarningColumns } from './leave';
import {
  leaveGenerationSelection,
  previewLeaveGeneration,
  type LeaveGenerationAccrual,
  type LeaveGenerationRequest,
  type LeaveGenerationResult,
} from './leave-generation';
import { explainStoredLines, runLettersSql, whyFacts } from './leave-generation-log';
import { inOwnCompanies } from './leave-generation-scope';

/** Employees on a page, in every one of these lists. */
export const GENERATION_PEOPLE_PAGE = 25;
export type LeaveGenerationPeoplePage = {
  rows: GenerationPersonRow[];
  /** The next page starts after this employee. Null on the last page. */
  next: string | null;
  total: ListTotal;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOBODY: LeaveGenerationPeoplePage = { rows: [], next: null, total: { count: 0, capped: false } };

type Place = { search?: string; after?: string | null };
type Named = { employmentId: string; name: string; employeeCode: string | null; hiredOn: string; position: string | null };

/** One page of these employments by name, or of those a name or an Employee ID finds. The order and the search are the database's. */
async function pageOfNames(tx: Tx, ctx: SessionContext, among: SQL, at: Place): Promise<{ people: Named[]; next: string | null; total: ListTotal }> {
  const typed = (at.search ?? '').trim().slice(0, 100);
  const like = `%${typed.replace(/[\\%_]/g, '\\$&')}%`;
  const after = at.after && UUID_RE.test(at.after) ? at.after : null;
  const today = todayInKualaLumpur();
  const found = [...(await tx.execute<{ id: string; name: string; code: string | null; hired_on: string; position: string | null; total: number }>(sql`
    with matching as materialized (
      select employment.id, person.full_name as name, employment.employee_code as code, employment.hired_on
      from employment join person on person.id = employment.person_id
      where ${among} and ${inOwnCompanies(ctx, sql`employment.company_id`) ?? sql`true`}
        ${typed ? sql`and (person.full_name ilike ${like} or employment.employee_code ilike ${like})` : sql``}),
    page as (
      select m.* from matching m
      ${after ? sql`where (m.name, m.id) > (select a.name, a.id from matching a where a.id = ${after}::uuid)` : sql``}
      order by m.name, m.id limit ${GENERATION_PEOPLE_PAGE + 1})
    select page.id, page.name, page.code, page.hired_on::text as hired_on, (select count(*)::int from matching) as total,
      (select coalesce(nullif(trim(po.label), ''), nullif(trim(po.description), ''), po.title)
        from assignment a join position po on po.id = a.position_id
        where a.employment_id = page.id and a.superseded_at is null and a.valid_from <= ${today}::date and (a.valid_to is null or a.valid_to >= ${today}::date)
        order by a.valid_from desc limit 1) as position
    from page order by page.name, page.id`))];
  const people = found.slice(0, GENERATION_PEOPLE_PAGE).map((r) => ({ employmentId: r.id, name: r.name, employeeCode: r.code, hiredOn: r.hired_on, position: r.position }));
  return { people, next: found.length > people.length ? people[people.length - 1].employmentId : null, total: { count: found[0]?.total ?? 0, capped: false } };
}

// ── The rehearsal ────────────────────────────────────────────────────────────────────────────────────

/** What step 3 is drawn from: the counts and days of the whole selection, and its first page of employees. */
export type LeaveGenerationPreview = {
  year: number;
  /** The month the run applies; absent when none was sent, or no leave type in it uses Monthly Accrual. */
  untilMonth?: number;
  people: GenerationPeople;
  /** What the run gives up front, by leave type. The earned days are in `accrual`. */
  granted: { leaveTypeId: string; leaveTypeName: string; employees: number; days: number }[];
  accrual: LeaveGenerationAccrual | null;
  /** One letter for each employee (`statusLetter`), in the order of their ids. */
  statuses: string;
  /** Stands for who they are: another selection has another one. */
  selection: string;
  /** Picked one by one: the first of them by name, and the references that are nobody this administrator may choose. */
  picked: { names: string[]; more: number; unread: string[] } | null;
  /** The first page of everybody. */
  first: LeaveGenerationPeoplePage;
};

/** Picked employees named one by one; the rest are a number. */
const NAMED = 10;
const selectionOf = (ids: readonly string[]): string => createHash('sha256').update(ids.join(' ')).digest('hex').slice(0, 24);

async function rowsOf(ctx: SessionContext, res: Pick<LeaveGenerationResult, 'year' | 'employees' | 'lines' | 'decidedBy'>): Promise<Map<string, GenerationPersonRow>> {
  const facts = await withTenant(ctx, (tx) =>
    whyFacts(tx, {
      year: res.year,
      held: res.lines.filter((l) => l.outcome === 'already_open' || l.earnedAccrual === 'up_to_date'),
      leftOut: res.employees.filter((e) => e.notIncluded?.reason === 'information_correction_review').map((e) => e.employmentId),
    }),
  );
  return new Map(rehearsalRows(res, facts).map((row) => [row.employmentId, row]));
}

/** The whole check, with nothing written: `previewLeaveGeneration`, without the lines nobody has asked to see yet. */
export async function previewLeaveGenerationSummary(ctx: SessionContext, p: LeaveGenerationRequest): Promise<LeaveGenerationPreview> {
  const res = await previewLeaveGeneration(ctx, p);
  const byId = [...res.employees].sort((a, b) => (a.employmentId < b.employmentId ? -1 : 1));
  const ids = byId.map((e) => e.employmentId);
  const page = ids.length ? await withTenant(ctx, (tx) => pageOfNames(tx, ctx, anyUuid(sql`employment.id`, ids), {})) : { people: [], next: null, total: NOBODY.total };
  const shown = new Set(page.people.map((e) => e.employmentId));
  const mine = <T extends { employmentId: string }>(rows: readonly T[]) => rows.filter((r) => shown.has(r.employmentId));
  const rows = await rowsOf(ctx, { year: res.year, employees: mine(res.employees), lines: mine(res.lines), decidedBy: mine(res.decidedBy) });
  const byType = new Map<string, LeaveGenerationPreview['granted'][number]>();
  for (const l of res.lines) {
    if (l.outcome !== 'granted') continue;
    const row = byType.get(l.leaveTypeId) ?? { leaveTypeId: l.leaveTypeId, leaveTypeName: l.leaveTypeName, employees: 0, days: 0 };
    byType.set(l.leaveTypeId, { ...row, employees: row.employees + 1, days: Math.round((row.days + l.days) * 100) / 100 });
  }
  const known = new Set(ids);
  return {
    year: res.year,
    ...(res.untilMonth === undefined ? {} : { untilMonth: res.untilMonth }),
    people: res.people,
    granted: [...byType.values()].sort((a, b) => a.leaveTypeName.localeCompare(b.leaveTypeName)),
    accrual: res.accrual,
    statuses: byId.map((e) => statusLetter(e.person)).join(''),
    selection: selectionOf(ids),
    picked:
      p.targetMode === 'individual'
        ? {
            names: page.people.slice(0, NAMED).map((e) => [e.name, e.employeeCode].filter(Boolean).join(' · ')),
            more: Math.max(ids.length - NAMED, 0),
            unread: (p.employmentIds ?? []).filter((id) => !known.has(id)),
          }
        : null,
    first: { rows: page.people.flatMap((e) => rows.get(e.employmentId) ?? []), next: page.next, total: page.total },
  };
}

/** Another page of a rehearsal. `changed`: the selection, or somebody on this page, is not what it was; make the whole check again. */
export async function leaveGenerationPreviewPage(
  ctx: SessionContext,
  p: Place & {
    request: LeaveGenerationRequest;
    statuses: string;
    selection: string;
    /** Employees of one status only. */
    status?: GenerationPersonStatus | null;
    /** Who they are, and nothing worked out (step 2). */
    names?: boolean;
  },
): Promise<LeaveGenerationPeoplePage | { changed: true }> {
  const ids = await leaveGenerationSelection(ctx, p.request);
  if (selectionOf(ids) !== p.selection || ids.length !== p.statuses.length) return { changed: true };
  const status = GENERATION_PERSON_STATUSES.find((s) => s === p.status);
  const among = status ? ids.filter((_, i) => p.statuses[i] === statusLetter(status)) : ids;
  if (among.length === 0) return NOBODY;
  const page = await withTenant(ctx, (tx) => pageOfNames(tx, ctx, anyUuid(sql`employment.id`, among), p));
  if (page.people.length === 0) return { ...NOBODY, total: page.total };
  const letterOf = (id: string) => p.statuses[ids.indexOf(id)];
  if (p.names) {
    const rows = page.people.map((e): GenerationPersonRow => ({
      employmentId: e.employmentId, name: e.name, employeeCode: e.employeeCode, position: e.position, status: statusOfLetter(letterOf(e.employmentId)) ?? 'not_eligible', days: null, why: [],
    }));
    return { rows, next: page.next, total: page.total };
  }
  const res = await previewLeaveGeneration(ctx, { ...p.request, targetMode: 'individual', criteria: undefined, employmentIds: page.people.map((e) => e.employmentId) });
  const rows = await rowsOf(ctx, res);
  const shown = page.people.flatMap((e) => rows.get(e.employmentId) ?? []);
  if (shown.length !== page.people.length || shown.some((r) => statusLetter(r.status) !== letterOf(r.employmentId))) return { changed: true };
  return { rows: shown, next: page.next, total: page.total };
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
          startedAt: sql<string | null>`${leaveGenerationRun.startedAt}::text`,
          finishedAt: sql<string | null>`${leaveGenerationRun.finishedAt}::text`,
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
          type: { ...leaveEarningColumns, accrualMethod: leaveType.accrualMethod },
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
