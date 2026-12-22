/**
 * Board cd72cebb, Stage 1 — a shift's overtime time windows stop applying from a date HR chooses (owner decision D2 of
 * 22 December 2026, docs/adr/2026-12-22-shift-overtime-windows-end.md, migration 10440).
 *
 * The one owner of the end date: who may set it, what the settings are, the stored check, the differences HR accepts and the
 * date itself. The check is worked out by core/shift-ot-window-comparison-job.ts. The windows are never edited or deleted, and
 * nothing here recalculates attendance or pay: the engine leaves a window out from its end date on (core/attendance.ts
 * otWindowsFor), so earlier days and closed payroll keep what they have.
 *
 * A shift is shared by every company of the customer, so only a group-wide HR administrator who may also read the payroll of
 * every company may check and end them. Any administrator who can open the shift reads its windows.
 */
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { shiftOtWindow, shiftOtWindowComparison, shiftOtWindowComparisonAcceptance, shiftOtWindowComparisonLine } from '../db/schema';
import { isAdmin, isGroupAdmin, withEffectiveGrants } from '../lib/authz-model';
import { bulkJobActive, type BulkJobState } from '../lib/bulk-job';
import { isCalendarDate } from '../lib/calendar-date';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addDaysIso } from '../lib/roster-month';
import { SHIFT_WINDOW_COMPARISON_JOB, SHIFT_WINDOW_END_DAYS, SHIFT_WINDOW_MONTHS, type ShiftWindowDay } from '../lib/shift-ot-window-retirement';
import { lockAccessConfigurationWriteTx } from './access-configuration-lock';
import { enqueueBulkJobTx, listBulkJobsTx } from './bulk-job';
import { isModuleEnabled } from './entitlements';
import { lockLeaveDependencyConfigurationTx } from './leave-dependency-lock';
import { withAttendanceTenant } from './module-gate';

/** `changed`: the shift, its windows, a Schedule Group or a closed payroll month is no longer the one the check read. */
export type ShiftWindowRefusal = 'notAllowed' | 'payroll' | 'shiftNotFound' | 'noWindows' | 'alreadyEnded' | 'notFinished' | 'changed' | 'differences' | 'date' | 'pastDate' | 'tooFar' | 'reason' | 'choice';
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

/** THE permission of the check, its report, accepting a difference and the end date. The database asks it again on every row. */
export const mayEndShiftWindows = (ctx: SessionContext) => !!ctx.userId && isGroupAdmin(withEffectiveGrants(ctx));
/** Without a payroll administrator's reading of every company its closed months would look empty, not equal. */
export async function assertShiftWindowPayrollTx(tx: Tx, ctx: SessionContext): Promise<void> {
  const [row] = await tx.execute<{ allowed: boolean }>(sql`select not exists(select 1 from public.company c where c.tenant_id=${ctx.tenantId}::uuid and c.id<>all((select app.payroll_admin_company_ids())::uuid[])) as allowed`);
  if (!row?.allowed) refuse('payroll');
}

export type ShiftWindowSettings = {
  /** Pay months ("YYYY-MM") per company, newest first: its last three with a closed run. */
  months: Record<string, string[]>;
  windows: number;
  digest: string;
};
/**
 * What the check rests on, with one digest over it: the shift (its hours, breaks and overtime shape), its windows, the Schedule
 * Groups with their rates and dated settings, the clocking rules and the company attendance policies, and the closed payroll
 * months (a month reopened and closed again is not the one that was checked). The check stores the digest; ending the windows
 * compares it again under the configuration locks.
 */
export async function shiftWindowSettingsTx(tx: Tx, ctx: SessionContext, shiftId: string): Promise<ShiftWindowSettings> {
  const tenant = sql`${ctx.tenantId}::uuid`;
  const [row] = await tx.execute<{ shift: string | null; windows: number; window_rows: string | null; rules: string | null; rows: string | null; revisions: string | null; clocks: string | null; policies: string | null }>(sql`
    select (select (to_jsonb(s)-'{code,name,color,description,differential,created_at,updated_at,archived_at}'::text[])::text from public.shift s where s.id=${shiftId}::uuid and s.tenant_id=${tenant}) as shift,
      (select count(*)::int from public.shift_ot_window w where w.shift_id=${shiftId}::uuid and w.tenant_id=${tenant}) as windows,
      (select string_agg((to_jsonb(w)-'{created_at,updated_at,retired_from}'::text[])::text,',' order by w.sort_order,w.id) from public.shift_ot_window w where w.shift_id=${shiftId}::uuid and w.tenant_id=${tenant}) as window_rows,
      (select md5(string_agg((to_jsonb(r)-'{created_at,updated_at}'::text[])::text,',' order by r.id)) from public.attendance_rule r where r.tenant_id=${tenant}) as rules,
      (select md5(string_agg((to_jsonb(o)-'created_at')::text,',' order by o.id)) from public.attendance_rule_ot_row o where o.tenant_id=${tenant}) as rows,
      (select md5(string_agg(v.id::text,',' order by v.id)) from public.attendance_group_policy_revision v where v.tenant_id=${tenant}) as revisions,
      (select md5(string_agg(k.id::text,',' order by k.id)) from public.attendance_clock_policy_revision k where k.tenant_id=${tenant}) as clocks,
      (select md5(string_agg((to_jsonb(p)-'{created_at,updated_at}'::text[])::text,',' order by p.company_id)) from public.attendance_policy p where p.tenant_id=${tenant}) as policies`);
  if (!row?.shift) return refuse('shiftNotFound');
  const closed = await tx.execute<{ company_id: string; period: string; stamp: string }>(sql`
    select company_id,period,stamp from (select b.company_id,b.pay_period as period,md5(string_agg(concat_ws(':',b.id,extract(epoch from b.closed_at)),',' order by b.id)) as stamp,
      row_number() over (partition by b.company_id order by b.pay_period desc) as n
      from public.payroll_batch b where b.tenant_id=${tenant} and b.status='closed' and b.pay_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and b.pay_period<=${todayInKualaLumpur().slice(0, 7)}
      group by b.company_id,b.pay_period) m where n<=${SHIFT_WINDOW_MONTHS} order by company_id,period desc`);
  const months: Record<string, string[]> = {};
  for (const month of closed) (months[month.company_id] ??= []).push(month.period);
  const digest = createHash('sha256').update(JSON.stringify([row.shift, row.window_rows, row.rules, row.rows, row.revisions, row.clocks, row.policies,
    Array.from(closed, (month) => [month.company_id, month.period, month.stamp])])).digest('hex');
  return { months, windows: row.windows, digest };
}

/** The shift's windows as they stand: in grid order, with the one date they stop applying (null: they apply to every date). */
export async function shiftWindowsTx(tx: Tx, ctx: SessionContext, shiftId: string) {
  return tx.select().from(shiftOtWindow).where(and(eq(shiftOtWindow.shiftId, shiftId), eq(shiftOtWindow.tenantId, ctx.tenantId))).orderBy(asc(shiftOtWindow.sortOrder), asc(shiftOtWindow.id));
}
export type ShiftWindowRow = Awaited<ReturnType<typeof shiftWindowsTx>>[number];
/** Section 6 of the shift page. */
export const listShiftWindows = (ctx: SessionContext, shiftId: string): Promise<ShiftWindowRow[]> => withTenant(ctx, (tx) => shiftWindowsTx(tx, ctx, shiftId));

async function applyingWindowsTx(tx: Tx, ctx: SessionContext, shiftId: string): Promise<ShiftWindowRow[]> {
  const windows = isUuid(shiftId) ? await shiftWindowsTx(tx, ctx, shiftId) : [];
  if (!windows.length) return refuse('noWindows');
  return windows.some((window) => window.retiredFrom !== null) ? refuse('alreadyEnded') : windows;
}

/** Queues the read-only check. Ending the windows rests on the latest finished one. */
export function startShiftWindowComparison(ctx: SessionContext, p: { shiftId: string }): Promise<{ jobId: string }> {
  const { shiftId } = p;
  return withAttendanceTenant(ctx, async (tx) => {
    if (!mayEndShiftWindows(ctx)) refuse('notAllowed');
    await applyingWindowsTx(tx, ctx, shiftId);
    await assertShiftWindowPayrollTx(tx, ctx);
    const { row } = await enqueueBulkJobTx(tx, ctx, { kind: SHIFT_WINDOW_COMPARISON_JOB, input: { shiftId, comparisonId: randomUUID() } });
    return { jobId: row.id };
  });
}

export type ShiftWindowReportRow = { employmentId: string; name: string | null; code: string | null; recordedMinutes: number; proposedMinutes: number; differs: boolean; days: ShiftWindowDay[]; accepted: string | null };
export type ShiftWindowReport = {
  id: string; createdAt: string;
  /** Every closed month compared, whichever company it is of, oldest first. */
  months: string[];
  /** False once a setting or a closed month changed: run the check again. */
  current: boolean;
  employees: number; days: number; differing: number; open: number;
  /** Differences still to accept first, then accepted ones, then employees without any. At most 200. */
  rows: ShiftWindowReportRow[];
};
export type ShiftWindowRetirementView = {
  shift: { id: string; name: string; code: string | null };
  windows: ShiftWindowRow[];
  retiredFrom: string | null;
  /** Null for an administrator who may only read the windows. */
  check: {
    /** The person's own latest check, while it runs or after it stopped without a report. */
    job: { id: string; state: BulkJobState; active: boolean; stepsDone: number; stepsTotal: number; error: string | null } | null;
    report: ShiftWindowReport | null;
    minimumDate: string; maximumDate: string; suggestedDate: string;
  } | null;
};

async function latestReportTx(tx: Tx, ctx: SessionContext, shiftId: string) {
  const c = shiftOtWindowComparison;
  const [report] = await tx.select({ id: c.id, months: c.months, settingsDigest: c.settingsDigest, createdAt: c.createdAt }).from(c)
    .where(and(eq(c.tenantId, ctx.tenantId), eq(c.shiftId, shiftId), isNotNull(c.completedAt))).orderBy(desc(c.createdAt), desc(c.id)).limit(1);
  return report ?? null;
}
async function reportTx(tx: Tx, report: NonNullable<Awaited<ReturnType<typeof latestReportTx>>>, digest: string): Promise<ShiftWindowReport> {
  const rows = Array.from(await tx.execute<{ employment_id: string | null; recorded: number; proposed: number; differs: boolean; accepted: string | null; days: ShiftWindowDay[] | null;
    name: string | null; code: string | null; employees: number; compared: number; differing: number; open: number }>(sql`
    with line as (select l.employment_id,sum(l.recorded_minutes)::int as recorded,sum(l.proposed_minutes)::int as proposed,bool_or(l.differs) as differs,sum(l.days_compared)::int as compared
        from public.shift_ot_window_comparison_line l where l.comparison_id=${report.id}::uuid group by l.employment_id),
      marked as (select line.*,a.reason as accepted from line left join public.shift_ot_window_comparison_acceptance a on a.comparison_id=${report.id}::uuid and a.employment_id=line.employment_id),
      total as (select count(*)::int as employees,coalesce(sum(compared),0)::int as compared,count(*) filter (where differs)::int as differing,count(*) filter (where differs and accepted is null)::int as open from marked),
      shown as (select * from marked order by (differs and accepted is null) desc,differs desc,employment_id limit ${SHOWN_EMPLOYEES})
    select s.employment_id,s.recorded,s.proposed,s.differs,s.accepted,p.full_name as name,e.employee_code as code,t.employees,t.compared,t.differing,t.open,
      (select jsonb_agg(d.value order by d.value->>'date') from public.shift_ot_window_comparison_line l cross join lateral jsonb_array_elements(l.days) d
        where l.comparison_id=${report.id}::uuid and l.employment_id=s.employment_id) as days
    from total t left join shown s on true left join public.employment e on e.id=s.employment_id left join public.person p on p.id=e.person_id
    order by (s.differs and s.accepted is null) desc,s.differs desc,e.employee_code,s.employment_id`));
  const total = rows[0];
  return {
    id: report.id, createdAt: report.createdAt.toISOString(), months: [...new Set(Object.values(report.months).flat())].sort(), current: report.settingsDigest === digest,
    employees: total?.employees ?? 0, days: total?.compared ?? 0, differing: total?.differing ?? 0, open: total?.open ?? 0,
    rows: rows.flatMap((row) => row.employment_id === null ? [] : [{ employmentId: row.employment_id, name: row.name, code: row.code, recordedMinutes: row.recorded,
      proposedMinutes: row.proposed, differs: row.differs, days: row.days ?? [], accepted: row.accepted }]),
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
    const stored = await latestReportTx(tx, ctx, shiftId), report = stored ? await reportTx(tx, stored, (await shiftWindowSettingsTx(tx, ctx, shiftId)).digest) : null;
    // The kernel clears a finished job's input; its plan still names the shift.
    const last = (await listBulkJobsTx(tx, ctx, SHIFT_WINDOW_COMPARISON_JOB, 20)).find((row) => ((row.input ?? row.plan) as { shiftId?: unknown } | null)?.shiftId === shiftId);
    const job = last && (bulkJobActive(last.state) || (last.state !== 'completed' && (!stored || new Date(last.created_at) > stored.createdAt)))
      ? { id: last.id, state: last.state, active: bulkJobActive(last.state), stepsDone: last.steps_done, stepsTotal: last.steps_total, error: last.error } : null;
    const today = todayInKualaLumpur();
    return { shift, windows, retiredFrom, check: { job, report, minimumDate: addDaysIso(today, 1), maximumDate: addDaysIso(today, SHIFT_WINDOW_END_DAYS),
      suggestedDate: new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1)).toISOString().slice(0, 10) } };
  });
}

/** The report an answer rests on: the latest finished check of the shift, and the very one the person was looking at. */
async function answeredReportTx(tx: Tx, ctx: SessionContext, p: { shiftId: string; comparisonId: string }) {
  const report = await latestReportTx(tx, ctx, p.shiftId);
  if (!report || !isUuid(p.comparisonId)) return refuse('notFinished');
  return report.id === p.comparisonId.toLowerCase() ? report : refuse('changed');
}

/** Accepts employees' differences with one reason. A person's decision: the database refuses an AI agent. */
export function acceptShiftWindowDifferences(ctx: SessionContext, p: { shiftId: string; comparisonId: string; employmentIds: readonly string[]; reason: string }): Promise<{ accepted: number }> {
  const reason = typeof p.reason === 'string' ? p.reason.trim() : '', ids = [...new Set(p.employmentIds.map((id) => String(id).toLowerCase()))], { shiftId, comparisonId } = p;
  return withAttendanceTenant(ctx, async (tx) => {
    if (!mayEndShiftWindows(ctx)) refuse('notAllowed');
    await applyingWindowsTx(tx, ctx, shiftId);
    if (!reason || reason.length > 500) refuse('reason');
    if (!ids.length || ids.length > SHOWN_EMPLOYEES || !ids.every(isUuid)) refuse('choice');
    const report = await answeredReportTx(tx, ctx, { shiftId, comparisonId });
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

/**
 * Sets the date from which the shift's windows no longer apply. Refused unless the latest finished check still matches the
 * settings and every difference is zero or accepted. It changes that date and nothing else: no window is deleted, no day is
 * recalculated. Same locks, in the same order, as every other save of a shift.
 */
export function endShiftWindows(ctx: SessionContext, p: { shiftId: string; comparisonId: string; retiredFrom: string }): Promise<{ retiredFrom: string }> {
  const { shiftId, comparisonId, retiredFrom } = p;
  return withAttendanceTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    if (!mayEndShiftWindows(ctx)) refuse('notAllowed');
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    if (!isUuid(shiftId)) refuse('shiftNotFound');
    await tx.execute(sql`select id from public.shift where id=${shiftId}::uuid and tenant_id=${ctx.tenantId}::uuid for update`);
    const windows = await applyingWindowsTx(tx, ctx, shiftId), today = todayInKualaLumpur();
    if (typeof retiredFrom !== 'string' || !isCalendarDate(retiredFrom)) refuse('date');
    if (retiredFrom <= today) refuse('pastDate');
    if (retiredFrom > addDaysIso(today, SHIFT_WINDOW_END_DAYS)) refuse('tooFar');
    const report = await answeredReportTx(tx, ctx, { shiftId, comparisonId });
    await assertShiftWindowPayrollTx(tx, ctx);
    if ((await shiftWindowSettingsTx(tx, ctx, shiftId)).digest !== report.settingsDigest) refuse('changed');
    const l = shiftOtWindowComparisonLine, a = shiftOtWindowComparisonAcceptance;
    const [open] = await tx.select({ id: l.employmentId }).from(l).leftJoin(a, and(eq(a.comparisonId, l.comparisonId), eq(a.employmentId, l.employmentId)))
      .where(and(eq(l.comparisonId, report.id), eq(l.differs, true), isNull(a.employmentId))).limit(1);
    if (open) refuse('differences');
    const ended = await tx.update(shiftOtWindow).set({ retiredFrom, updatedAt: new Date() }).where(and(eq(shiftOtWindow.shiftId, shiftId), eq(shiftOtWindow.tenantId, ctx.tenantId), isNull(shiftOtWindow.retiredFrom)))
      .returning({ id: shiftOtWindow.id });
    if (ended.length !== windows.length) throw new Error('The end date was not saved for every overtime window.');
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'shift', aggregateId: shiftId, eventType: 'shift.ot-windows.retired', actor: actorOf(ctx),
      payload: { retiredFrom, comparisonId: report.id, windowIds: ended.map((row) => row.id).sort() } });
    return { retiredFrom };
  });
}
