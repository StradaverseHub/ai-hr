/**
 * Board cd72cebb, Stage 1 — a shift's overtime time windows stop applying from a date HR chooses (owner decision D2 of
 * 22 December 2026, docs/adr/2026-12-22-shift-overtime-windows-end.md, migration 10470).
 *
 * The one owner of the end date: who may set it, what the settings are, the stored check, what HR accepts with a reason and the
 * date itself. The check is worked out by core/shift-ot-window-comparison-job.ts. Windows without an end date are edited by
 * core/roster.ts replaceShiftOtWindows, which makes a check out of date. Nothing here recalculates attendance or pay: the engine
 * leaves a window out from its end date on (core/attendance.ts otWindowsFor), so earlier days and closed payroll keep what they
 * have.
 *
 * Two things need a reason before the windows can end: an employee whose overtime would differ, and a company with employees on
 * the shift about which the check can say little: fewer than three closed payroll months, or no day compared at all. A closed month
 * is one that a regular run made here closed: imported payroll history and bonus or adjustment runs show nothing about how
 * attendance was counted (the same rule as board 94b2edd0, core/overtime-rules-switch.ts).
 *
 * A shift is shared by every company of the customer, so only a group-wide HR administrator who may also read the payroll of
 * every company may check and end them. Any administrator who can open the shift reads its windows.
 */
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { shiftOtWindow, shiftOtWindowComparison, shiftOtWindowComparisonAcceptance, shiftOtWindowComparisonCompanyAcceptance, shiftOtWindowComparisonLine } from '../db/schema';
import { isAdmin, isGroupAdmin, withEffectiveGrants } from '../lib/authz-model';
import { bulkJobActive, type BulkJobState } from '../lib/bulk-job';
import { isCalendarDate } from '../lib/calendar-date';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addDaysIso } from '../lib/roster-month';
import { SHIFT_WINDOW_COMPARISON_JOB, SHIFT_WINDOW_END_DAYS, SHIFT_WINDOW_MONTHS, closedMonthsRange, type ShiftWindowDay } from '../lib/shift-ot-window-retirement';
import { lockAccessConfigurationWriteTx } from './access-configuration-lock';
import { enqueueBulkJobTx, listBulkJobsTx } from './bulk-job';
import { isModuleEnabled } from './entitlements';
import { lockLeaveDependencyConfigurationTx } from './leave-dependency-lock';
import { withAttendanceTenant } from './module-gate';
import { employeesOnShiftsCte } from './shift-employees';

/** `changed`: the shift, its windows, a Schedule Group, a closed payroll month or the companies with employees on the shift are
 *  no longer the ones the check read. `running`: a check of the shift, whoever started it. `lastWindow`: an edit that would leave
 *  no window, which only the end date may do. */
export type ShiftWindowRefusal = 'notAllowed' | 'payroll' | 'shiftNotFound' | 'noWindows' | 'alreadyEnded' | 'lastWindow' | 'running' | 'notFinished' | 'changed' | 'differences' | 'companies' | 'date' | 'pastDate' | 'tooFar'
  | 'reason' | 'choice' | 'companyChoice';
/** A refusal the screen translates (admin.shiftWindows.refused.<code>). */
export class ShiftWindowRetirementRefused extends Error {
  constructor(readonly code: ShiftWindowRefusal) {
    super(`shift-window-refused:${code}`);
    this.name = 'ShiftWindowRetirementRefused';
  }
}
const refuse = (code: ShiftWindowRefusal): never => { throw new ShiftWindowRetirementRefused(code); };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
/** Employees shown on the screen, and the most one accept may name. */
const SHOWN_EMPLOYEES = 200;
/** The most companies one accept may name. */
const MAX_COMPANIES = 500;

/** THE permission of the check, its report, accepting a difference and the end date: narrower than changing a window or the
 *  premium, which every HR administrator may do (core/admin-delete-guard.ts). Asked before each transaction, so nobody else
 *  waits for or holds the configuration locks. The database asks it again on every row. */
export const mayEndShiftWindows = (ctx: SessionContext) => !!ctx.userId && isGroupAdmin(withEffectiveGrants(ctx));
/** Without a payroll administrator's reading of every company its closed months would look empty, not equal. */
export async function assertShiftWindowPayrollTx(tx: Tx, ctx: SessionContext): Promise<void> {
  const [row] = await tx.execute<{ allowed: boolean }>(sql`select not exists(select 1 from public.company c where c.tenant_id=${ctx.tenantId}::uuid and c.id<>all((select app.payroll_admin_company_ids())::uuid[])) as allowed`);
  if (!row?.allowed) refuse('payroll');
}

export type ShiftWindowSettings = {
  /** Pay months ("YYYY-MM") per company, newest first: its last three with a closed regular run that was not imported. */
  months: Record<string, string[]>;
  /** Those runs. A bonus run or an imported one of the same month pays none of the days compared. */
  runIds: string[];
  windows: number;
  digest: string;
};
/**
 * What the check rests on, with one digest over it: the shift (its hours, breaks and overtime shape), its windows, the Schedule
 * Groups with their rates and dated settings, the Overtime Patterns of companies whose rules come from them (94b2edd0), the
 * clocking rules and the company attendance policies, and the closed payroll months (a month reopened and closed again is not the
 * one that was checked). The check stores the digest; ending the windows compares it again under the configuration locks.
 */
export async function shiftWindowSettingsTx(tx: Tx, ctx: SessionContext, shiftId: string): Promise<ShiftWindowSettings> {
  const tenant = sql`${ctx.tenantId}::uuid`;
  const [row] = await tx.execute<{ shift: string | null; windows: number; window_rows: string | null; rules: string | null; rows: string | null; revisions: string | null; patterns: string | null; clocks: string | null; policies: string | null }>(sql`
    select (select (to_jsonb(s)-'{code,name,color,description,differential,created_at,updated_at,archived_at}'::text[])::text from public.shift s where s.id=${shiftId}::uuid and s.tenant_id=${tenant}) as shift,
      (select count(*)::int from public.shift_ot_window w where w.shift_id=${shiftId}::uuid and w.tenant_id=${tenant}) as windows,
      (select string_agg((to_jsonb(w)-'{created_at,updated_at,retired_from}'::text[])::text,',' order by w.sort_order,w.id) from public.shift_ot_window w where w.shift_id=${shiftId}::uuid and w.tenant_id=${tenant}) as window_rows,
      (select md5(string_agg((to_jsonb(r)-'{created_at,updated_at}'::text[])::text,',' order by r.id)) from public.attendance_rule r where r.tenant_id=${tenant}) as rules,
      (select md5(string_agg((to_jsonb(o)-'created_at')::text,',' order by o.id)) from public.attendance_rule_ot_row o where o.tenant_id=${tenant}) as rows,
      (select md5(string_agg(v.id::text,',' order by v.id)) from public.attendance_group_policy_revision v where v.tenant_id=${tenant}) as revisions,
      (select md5(string_agg(concat_ws(':',a.id,a.version_id,a.priority,a.valid_from,a.valid_to,md5(a.target::text),pat.archived_at is not null,
          (select string_agg(st.id::text,',' order by st.sequence) from public.overtime_pattern_version_state st where st.version_id=a.version_id)),',' order by a.id))
        from public.overtime_pattern_assignment a join public.overtime_pattern_version ver on ver.id=a.version_id join public.overtime_pattern pat on pat.id=ver.pattern_id
        where a.tenant_id=${tenant} and a.superseded_at is null and exists(select 1 from public.overtime_pattern_version_company co
          join public.attendance_group_policy_revision g on g.tenant_id=co.tenant_id and g.company_id=co.company_id and g.policy->>'version'='2' where co.version_id=a.version_id)) as patterns,
      (select md5(string_agg(k.id::text,',' order by k.id)) from public.attendance_clock_policy_revision k where k.tenant_id=${tenant}) as clocks,
      (select md5(string_agg((to_jsonb(p)-'{created_at,updated_at}'::text[])::text,',' order by p.company_id)) from public.attendance_policy p where p.tenant_id=${tenant}) as policies`);
  if (!row?.shift) return refuse('shiftNotFound');
  const closed = await tx.execute<{ company_id: string; period: string; stamp: string; ids: string[] }>(sql`
    select company_id,period,stamp,ids from (select b.company_id,b.pay_period as period,array_agg(b.id::text order by b.id) as ids,md5(string_agg(concat_ws(':',b.id,extract(epoch from b.closed_at)),',' order by b.id)) as stamp,
      row_number() over (partition by b.company_id order by b.pay_period desc) as n
      from public.payroll_batch b where b.tenant_id=${tenant} and b.status='closed' and b.run_type='regular' and b.history_import_attempt_id is null and b.pay_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and b.pay_period<=${todayInKualaLumpur().slice(0, 7)}
      group by b.company_id,b.pay_period) m where n<=${SHIFT_WINDOW_MONTHS} order by company_id,period desc`);
  const months: Record<string, string[]> = {};
  for (const month of closed) (months[month.company_id] ??= []).push(month.period);
  const digest = createHash('sha256').update(JSON.stringify([row.shift, row.window_rows, row.rules, row.rows, row.revisions, row.patterns, row.clocks, row.policies,
    Array.from(closed, (month) => [month.company_id, month.period, month.stamp])])).digest('hex');
  return { months, runIds: closed.flatMap((month) => month.ids), windows: row.windows, digest };
}

/**
 * From when to when an employee counts as being on the shift: from the first date the compared months can own (three calendar
 * months back where nothing is closed yet) to the last end date HR could choose.
 */
export function shiftPeopleWindow(months: ShiftWindowSettings['months']): { from: string; to: string } {
  const today = todayInKualaLumpur(), start = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - SHIFT_WINDOW_MONTHS, 1)).toISOString().slice(0, 10);
  const compared = closedMonthsRange(months)?.from;
  return { from: compared && compared < start ? compared : start, to: addDaysIso(today, SHIFT_WINDOW_END_DAYS) };
}
/** Whether an employment row `e` was employed in that time. */
export const employedInWindow = (window: { from: string; to: string }) => sql`e.hired_on<=${window.to}::date and (e.terminated_on is null or e.terminated_on>=${window.from}::date)`;

/** The companies with employees whose shift, roster or rotation can put them on this shift. */
async function companiesOnShiftTx(tx: Tx, ctx: SessionContext, shiftId: string, months: ShiftWindowSettings['months']): Promise<string[]> {
  const window = shiftPeopleWindow(months);
  const rows = await tx.execute<{ company_id: string }>(sql`with ${employeesOnShiftsCte(ctx.tenantId, [shiftId], window)}
    select distinct e.company_id from public.employment e where e.tenant_id=${ctx.tenantId}::uuid and e.id in (select id from asked) and ${employedInWindow(window)}`);
  return rows.map((row) => row.company_id);
}

/** The shift's windows as they stand: in grid order, with the one date they stop applying (null: they apply to every date). */
export async function shiftWindowsTx(tx: Tx, ctx: SessionContext, shiftId: string) {
  return tx.select().from(shiftOtWindow).where(and(eq(shiftOtWindow.shiftId, shiftId), eq(shiftOtWindow.tenantId, ctx.tenantId))).orderBy(asc(shiftOtWindow.sortOrder), asc(shiftOtWindow.id));
}
export type ShiftWindowRow = Awaited<ReturnType<typeof shiftWindowsTx>>[number];
/** Section 6 of the shift page, where they are edited while they have no end date. */
export const listShiftWindows = (ctx: SessionContext, shiftId: string): Promise<ShiftWindowRow[]> => withTenant(ctx, (tx) => shiftWindowsTx(tx, ctx, shiftId));

async function applyingWindowsTx(tx: Tx, ctx: SessionContext, shiftId: string): Promise<ShiftWindowRow[]> {
  const windows = isUuid(shiftId) ? await shiftWindowsTx(tx, ctx, shiftId) : [];
  if (!windows.length) return refuse('noWindows');
  return windows.some((window) => window.retiredFrom !== null) ? refuse('alreadyEnded') : windows;
}

/**
 * Queues the read-only check. Ending the windows rests on the latest finished one, and waits for every one that is running: a
 * background job is visible to the person who started it only, so the unfinished report is stored here, with the job, for the
 * others to see. The shift's row lock orders this with the save that ends the windows.
 */
export async function startShiftWindowComparison(ctx: SessionContext, p: { shiftId: string }): Promise<{ jobId: string }> {
  const { shiftId } = p;
  if (!mayEndShiftWindows(ctx)) refuse('notAllowed');
  return withAttendanceTenant(ctx, async (tx) => {
    if (isUuid(shiftId)) await tx.execute(sql`select id from public.shift where id=${shiftId}::uuid and tenant_id=${ctx.tenantId}::uuid for share`);
    await applyingWindowsTx(tx, ctx, shiftId);
    await assertShiftWindowPayrollTx(tx, ctx);
    const comparisonId = randomUUID();
    const { row } = await enqueueBulkJobTx(tx, ctx, { kind: SHIFT_WINDOW_COMPARISON_JOB, input: { shiftId, comparisonId } });
    await tx.insert(shiftOtWindowComparison).values({ id: comparisonId, tenantId: ctx.tenantId, shiftId, bulkJobId: row.id, createdByUserId: ctx.userId! });
    return { jobId: row.id };
  });
}

/** Why a company with employees on the shift needs a reason: fewer than three closed months, or none of its days was compared. */
export type ShiftWindowCompanyAsks = 'fewMonths' | 'nothingCompared';
export type ShiftWindowReportCompany = { companyId: string; name: string | null; people: number; compared: number; months: string[]; asks: ShiftWindowCompanyAsks | null; accepted: string | null };
export type ShiftWindowReportRow = { employmentId: string; name: string | null; code: string | null; recordedMinutes: number; proposedMinutes: number; differs: boolean;
  /** Days compared, and days that could not be (each of those is in `days` with why). */
  compared: number; notCompared: number; days: ShiftWindowDay[]; accepted: string | null };
export type ShiftWindowReport = {
  id: string; createdAt: string;
  /** Every closed month compared, whichever company it is of, oldest first. */
  months: string[];
  /** False once a setting or a closed month changed: run the check again. */
  current: boolean;
  /** Employees with at least one compared day, and the days compared. */
  employees: number; days: number;
  /** Days that could not be compared, whoever's they are. */
  notCompared: number;
  differing: number; open: number;
  /** Employees listed or not: with a compared day or with one that could not be compared. */
  listed: number;
  /** Differences still to accept first, then accepted ones, then days not compared, then the rest. At most 200. */
  rows: ShiftWindowReportRow[];
  /** The companies with employees on the shift, those that need a reason first, and how many still do. */
  companies: ShiftWindowReportCompany[]; openCompanies: number;
};
export type ShiftWindowRetirementView = {
  shift: { id: string; name: string; code: string | null };
  windows: ShiftWindowRow[];
  retiredFrom: string | null;
  /** Null for an administrator who may only read the windows. */
  check: {
    /** The person's own latest check, while it runs or after it stopped without a report. */
    job: { id: string; state: BulkJobState; active: boolean; stepsDone: number; stepsTotal: number; error: string | null } | null;
    /** Another administrator's check of this shift is still running. */
    runningElsewhere: boolean;
    report: ShiftWindowReport | null;
    minimumDate: string; maximumDate: string; suggestedDate: string;
  } | null;
};

type StoredReport = { id: string; settingsDigest: string | null; createdAt: Date; createdByUserId: string };
/** The shift's latest finished check, and one that is still running, whoever started it. */
async function checksOfShiftTx(tx: Tx, ctx: SessionContext, shiftId: string): Promise<{ finished: StoredReport | null; running: StoredReport | null }> {
  const c = shiftOtWindowComparison, running = sql<boolean>`(${c.completedAt} is null)`;
  const rows = await tx.selectDistinctOn([running], { id: c.id, settingsDigest: c.settingsDigest, createdAt: c.createdAt, createdByUserId: c.createdByUserId, running }).from(c)
    .where(and(eq(c.tenantId, ctx.tenantId), eq(c.shiftId, shiftId), sql`(${c.completedAt} is not null or ${c.stoppedAt} is null)`)).orderBy(running, desc(c.createdAt), desc(c.id));
  return { finished: rows.find((row) => !row.running) ?? null, running: rows.find((row) => row.running) ?? null };
}
/** The companies `c` of one check, each with what it asks a reason for. app.guard_shift_ot_window_retirement (10470) asks the same. */
const companyAsksSql = (reportId: string) => sql<ShiftWindowCompanyAsks | null>`case when c.short_history then 'fewMonths' when c.people>0
  and c.company_id not in (select l.company_id from public.shift_ot_window_comparison_line l where l.comparison_id=${reportId}::uuid and l.days_compared>0) then 'nothingCompared' end`;
async function reportCompaniesTx(tx: Tx, reportId: string): Promise<ShiftWindowReportCompany[]> {
  const rows = await tx.execute<{ company_id: string; name: string | null; people: number; compared: number; months: string[]; asks: ShiftWindowCompanyAsks | null; accepted: string | null }>(sql`
    with compared as (select l.company_id,count(distinct l.employment_id)::int as n from public.shift_ot_window_comparison_line l
        where l.comparison_id=${reportId}::uuid and l.days_compared>0 group by l.company_id),
      listed as (select c.company_id,co.legal_name as name,c.people,coalesce(n.n,0) as compared,c.months,${companyAsksSql(reportId)} as asks,a.reason as accepted
    from public.shift_ot_window_comparison_company c left join compared n on n.company_id=c.company_id left join public.company co on co.id=c.company_id
      left join public.shift_ot_window_comparison_company_acceptance a on a.comparison_id=c.comparison_id and a.company_id=c.company_id
    where c.comparison_id=${reportId}::uuid and (c.people>0 or n.n>0))
    select * from listed order by (asks is not null and accepted is null) desc,asks is not null desc,name,company_id`);
  return rows.map((row) => ({ companyId: row.company_id, name: row.name, people: row.people, compared: row.compared, months: [...row.months].sort(), asks: row.asks, accepted: row.accepted }));
}
async function reportTx(tx: Tx, report: StoredReport, digest: string): Promise<ShiftWindowReport> {
  const companies = await reportCompaniesTx(tx, report.id);
  const rows = Array.from(await tx.execute<{ employment_id: string | null; recorded: number; proposed: number; differs: boolean; accepted: string | null; days: ShiftWindowDay[] | null; compared: number; not_compared: number;
    name: string | null; code: string | null; listed: number; employees: number; total_compared: number; total_not_compared: number; differing: number; open: number }>(sql`
    with line as (select l.employment_id,sum(l.recorded_minutes)::int as recorded,sum(l.proposed_minutes)::int as proposed,bool_or(l.differs) as differs,sum(l.days_compared)::int as compared,sum(l.days_not_compared)::int as not_compared
        from public.shift_ot_window_comparison_line l where l.comparison_id=${report.id}::uuid group by l.employment_id),
      marked as (select line.*,a.reason as accepted from line left join public.shift_ot_window_comparison_acceptance a on a.comparison_id=${report.id}::uuid and a.employment_id=line.employment_id),
      total as (select count(*)::int as listed,(count(*) filter (where compared>0))::int as employees,coalesce(sum(compared),0)::int as total_compared,coalesce(sum(not_compared),0)::int as total_not_compared,
        count(*) filter (where differs)::int as differing,count(*) filter (where differs and accepted is null)::int as open from marked),
      shown as (select * from marked order by (differs and accepted is null) desc,differs desc,(not_compared>0) desc,employment_id limit ${SHOWN_EMPLOYEES})
    select s.employment_id,s.recorded,s.proposed,s.differs,s.accepted,s.compared,s.not_compared,p.full_name as name,e.employee_code as code,t.listed,t.employees,t.total_compared,t.total_not_compared,t.differing,t.open,
      (select jsonb_agg(d.value order by d.value->>'date') from public.shift_ot_window_comparison_line l cross join lateral jsonb_array_elements(l.days) d
        where l.comparison_id=${report.id}::uuid and l.employment_id=s.employment_id) as days
    from total t left join shown s on true left join public.employment e on e.id=s.employment_id left join public.person p on p.id=e.person_id
    order by (s.differs and s.accepted is null) desc,s.differs desc,(s.not_compared>0) desc,e.employee_code,s.employment_id`));
  const total = rows[0];
  return {
    id: report.id, createdAt: report.createdAt.toISOString(), months: [...new Set(companies.flatMap((company) => company.months))].sort(), current: report.settingsDigest === digest,
    employees: total?.employees ?? 0, days: total?.total_compared ?? 0, notCompared: total?.total_not_compared ?? 0, differing: total?.differing ?? 0, open: total?.open ?? 0, listed: total?.listed ?? 0,
    rows: rows.flatMap((row) => row.employment_id === null ? [] : [{ employmentId: row.employment_id, name: row.name, code: row.code, recordedMinutes: row.recorded,
      proposedMinutes: row.proposed, differs: row.differs, compared: row.compared, notCompared: row.not_compared, days: row.days ?? [], accepted: row.accepted }]),
    companies, openCompanies: companies.filter((company) => company.asks !== null && company.accepted === null).length,
  };
}

/** The page "Overtime Schedule of a shift". Null when the reader is not an administrator, the shift has no windows, or
 *  Attendance is off for the customer. */
export async function shiftWindowRetirementView(ctx: SessionContext, shiftId: string): Promise<ShiftWindowRetirementView | null> {
  if (!isAdmin(ctx) || !isUuid(shiftId) || !isModuleEnabled(ctx, 'attendance')) return null;
  return withTenant(ctx, async (tx) => {
    const [target] = await tx.execute<{ id: string; name: string; code: string | null }>(sql`select id,name,code from public.shift where id=${shiftId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
    const windows = target ? await shiftWindowsTx(tx, ctx, shiftId) : [];
    if (!target || !windows.length) return null;
    const retiredFrom = windows[0].retiredFrom, shift = { id: target.id, name: target.name, code: target.code };
    if (!mayEndShiftWindows(ctx)) return { shift, windows, retiredFrom, check: null };
    const { finished: stored, running } = await checksOfShiftTx(tx, ctx, shiftId), report = stored ? await reportTx(tx, stored, (await shiftWindowSettingsTx(tx, ctx, shiftId)).digest) : null;
    // The kernel clears a finished job's input; its plan still names the shift.
    const last = (await listBulkJobsTx(tx, ctx, SHIFT_WINDOW_COMPARISON_JOB, 20)).find((row) => ((row.input ?? row.plan) as { shiftId?: unknown } | null)?.shiftId === shiftId);
    const job = last && (bulkJobActive(last.state) || (last.state !== 'completed' && (!stored || new Date(last.created_at) > stored.createdAt)))
      ? { id: last.id, state: last.state, active: bulkJobActive(last.state), stepsDone: last.steps_done, stepsTotal: last.steps_total, error: last.error } : null;
    const today = todayInKualaLumpur();
    return { shift, windows, retiredFrom, check: { job, runningElsewhere: running !== null && running.createdByUserId !== ctx.userId, report, minimumDate: addDaysIso(today, 1), maximumDate: addDaysIso(today, SHIFT_WINDOW_END_DAYS),
      suggestedDate: new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1)).toISOString().slice(0, 10) } };
  });
}

/** The report an answer rests on: the latest finished check of the shift, and the very one the person was looking at. */
async function answeredReportTx(tx: Tx, ctx: SessionContext, p: { shiftId: string; comparisonId: string }) {
  const { finished, running } = await checksOfShiftTx(tx, ctx, p.shiftId);
  if (!finished || !isUuid(p.comparisonId)) return refuse(running ? 'running' : 'notFinished');
  return finished.id === p.comparisonId.toLowerCase() ? { report: finished, running: running !== null } : refuse('changed');
}
const reasonOf = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const chosen = (ids: readonly string[]) => [...new Set(ids.map((id) => String(id).toLowerCase()))];

/** Accepts employees' differences with one reason. A person's decision: the database refuses an AI agent. */
export async function acceptShiftWindowDifferences(ctx: SessionContext, p: { shiftId: string; comparisonId: string; employmentIds: readonly string[]; reason: string }): Promise<{ accepted: number }> {
  const reason = reasonOf(p.reason), ids = chosen(p.employmentIds), { shiftId, comparisonId } = p;
  if (!mayEndShiftWindows(ctx)) refuse('notAllowed');
  return withAttendanceTenant(ctx, async (tx) => {
    await applyingWindowsTx(tx, ctx, shiftId);
    if (!reason || reason.length > 500) refuse('reason');
    if (!ids.length || ids.length > SHOWN_EMPLOYEES || !ids.every(isUuid)) refuse('choice');
    // The figures come from closed payroll, so whoever answers for them must be able to manage it.
    await assertShiftWindowPayrollTx(tx, ctx);
    const { report } = await answeredReportTx(tx, ctx, { shiftId, comparisonId });
    const l = shiftOtWindowComparisonLine, a = shiftOtWindowComparisonAcceptance;
    const differing = await tx.selectDistinct({ id: l.employmentId }).from(l).where(and(eq(l.comparisonId, report.id), eq(l.differs, true), inArray(l.employmentId, ids)));
    if (differing.length !== ids.length) refuse('choice');
    const saved = await tx.insert(a).values(differing.map((row) => ({ comparisonId: report.id, employmentId: row.id, tenantId: ctx.tenantId, reason, acceptedByUserId: ctx.userId! })))
      .onConflictDoNothing().returning({ id: a.employmentId });
    if (saved.length) await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'shift', aggregateId: shiftId, eventType: 'shift.ot-windows.differences-accepted', actor: actorOf(ctx),
      payload: { comparisonId: report.id, employmentIds: saved.map((row) => row.id).sort(), reason } });
    return { accepted: saved.length };
  });
}

/** Accepts companies with employees on the shift about which the check says little (ShiftWindowCompanyAsks). */
export async function acceptShiftWindowCompanies(ctx: SessionContext, p: { shiftId: string; comparisonId: string; companyIds: readonly string[]; reason: string }): Promise<{ accepted: number }> {
  const reason = reasonOf(p.reason), ids = chosen(p.companyIds), { shiftId, comparisonId } = p;
  if (!mayEndShiftWindows(ctx)) refuse('notAllowed');
  return withAttendanceTenant(ctx, async (tx) => {
    await applyingWindowsTx(tx, ctx, shiftId);
    if (!reason || reason.length > 500) refuse('reason');
    if (!ids.length || ids.length > MAX_COMPANIES || !ids.every(isUuid)) refuse('companyChoice');
    await assertShiftWindowPayrollTx(tx, ctx);
    const { report } = await answeredReportTx(tx, ctx, { shiftId, comparisonId });
    const a = shiftOtWindowComparisonCompanyAcceptance;
    const asking = Array.from(await tx.execute<{ id: string; months: string[]; people: number; asks: ShiftWindowCompanyAsks | null }>(sql`select c.company_id as id,c.months,c.people,${companyAsksSql(report.id)} as asks
      from public.shift_ot_window_comparison_company c where c.comparison_id=${report.id}::uuid and c.company_id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`)).filter((row) => row.asks !== null);
    if (asking.length !== ids.length) refuse('companyChoice');
    const saved = await tx.insert(a).values(asking.map((row) => ({ comparisonId: report.id, companyId: row.id, tenantId: ctx.tenantId, reason, acceptedByUserId: ctx.userId! })))
      .onConflictDoNothing().returning({ id: a.companyId });
    if (saved.length) await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'shift', aggregateId: shiftId, eventType: 'shift.ot-windows.companies-accepted', actor: actorOf(ctx),
      payload: { comparisonId: report.id, companies: asking.filter((row) => saved.some((done) => done.id === row.id)).sort((x, y) => (x.id < y.id ? -1 : 1)).map((row) => ({ companyId: row.id, months: row.months, people: row.people, asks: row.asks })), reason } });
    return { accepted: saved.length };
  });
}

/**
 * Sets the date from which the shift's windows no longer apply. Refused while any check of the shift is running, and unless the
 * latest finished one still matches the settings, every difference is zero or accepted, and every company with employees on the
 * shift is in it with three closed months and a compared day, or accepted. It changes that date and nothing else: no window is deleted, no day is
 * recalculated. Same locks, in the same order, as every other save of a shift.
 */
export async function endShiftWindows(ctx: SessionContext, p: { shiftId: string; comparisonId: string; retiredFrom: string }): Promise<{ retiredFrom: string }> {
  const { shiftId, comparisonId, retiredFrom } = p;
  if (!mayEndShiftWindows(ctx)) refuse('notAllowed');
  return withAttendanceTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    if (!isUuid(shiftId)) refuse('shiftNotFound');
    await tx.execute(sql`select id from public.shift where id=${shiftId}::uuid and tenant_id=${ctx.tenantId}::uuid for update`);
    const windows = await applyingWindowsTx(tx, ctx, shiftId), today = todayInKualaLumpur();
    if (typeof retiredFrom !== 'string' || !isCalendarDate(retiredFrom)) refuse('date');
    if (retiredFrom <= today) refuse('pastDate');
    if (retiredFrom > addDaysIso(today, SHIFT_WINDOW_END_DAYS)) refuse('tooFar');
    const { report, running } = await answeredReportTx(tx, ctx, { shiftId, comparisonId });
    if (running) refuse('running');
    await assertShiftWindowPayrollTx(tx, ctx);
    const settings = await shiftWindowSettingsTx(tx, ctx, shiftId);
    if (settings.digest !== report.settingsDigest) refuse('changed');
    const companies = await tx.execute<{ id: string; people: number; asks: ShiftWindowCompanyAsks | null; reason: string | null }>(sql`select c.company_id as id,c.people,${companyAsksSql(report.id)} as asks,a.reason
      from public.shift_ot_window_comparison_company c left join public.shift_ot_window_comparison_company_acceptance a on a.comparison_id=c.comparison_id and a.company_id=c.company_id
      where c.comparison_id=${report.id}::uuid`);
    // An assignment is not a setting: a company whose first employee came onto the shift after the check was never asked about.
    const asked = new Set(companies.filter((row) => row.people > 0).map((row) => row.id));
    if ((await companiesOnShiftTx(tx, ctx, shiftId, settings.months)).some((id) => !asked.has(id))) refuse('changed');
    const l = shiftOtWindowComparisonLine, a = shiftOtWindowComparisonAcceptance;
    const [open] = await tx.select({ id: l.employmentId }).from(l).leftJoin(a, and(eq(a.comparisonId, l.comparisonId), eq(a.employmentId, l.employmentId)))
      .where(and(eq(l.comparisonId, report.id), eq(l.differs, true), isNull(a.employmentId))).limit(1);
    if (open) refuse('differences');
    if (companies.some((row) => row.asks !== null && row.reason === null)) refuse('companies');
    const ended = await tx.update(shiftOtWindow).set({ retiredFrom, updatedAt: new Date() }).where(and(eq(shiftOtWindow.shiftId, shiftId), eq(shiftOtWindow.tenantId, ctx.tenantId), isNull(shiftOtWindow.retiredFrom)))
      .returning({ id: shiftOtWindow.id });
    if (ended.length !== windows.length) throw new Error('The end date was not saved for every overtime window.');
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'shift', aggregateId: shiftId, eventType: 'shift.ot-windows.retired', actor: actorOf(ctx),
      payload: { retiredFrom, comparisonId: report.id, windowIds: ended.map((row) => row.id).sort() } });
    return { retiredFrom };
  });
}
