/**
 * Board cd72cebb — the Auto Pre-Planned Overtime job on the shared bulk-job kernel (kind 'auto_preplanned_overtime',
 * migration 10430, default lane). The setting and who it runs as: core/attendance-auto-overtime.ts.
 *
 * WHAT ONE RUN DOES. For today and the next 14 days it brings every nominated employee's auto plans in line with their own
 * schedule and the shift's setting: files the missing plans and withdraws the ones nobody acted on whose day no longer asks
 * for them. The whole window is worked out again every time, so a run that did not happen for days, a run repeated and two
 * runs that overlap all end in the same place.
 *
 * WHERE THE FACTS COME FROM. Shift and day type: the attendance schedule owner (resolvedScheduleForTx: day adjustment,
 * roster, dated shift arrangement, rotation, default shift, and the holiday and replacement holiday calendar), never a
 * second roster reader. Leave: approved full days (packs/leave approvedLeaveDates). Employer: provenCompanyDatesTx.
 *
 * HOW IT WRITES. Only through core/attendance.ts: fileAutoPreplannedOvertimeTx (the ordinary submission owner, so routing,
 * locks, guards and audit are those of a plan the employee files) and withdrawUntouchedAutoPreplannedTx. `prepare` nominates
 * a superset set-based. Each chunk looks at its employees together without a lock; an employee with nothing to do takes no
 * lock. The others are read again under their own writer locks and decided there, one employee per transaction. The partial
 * unique index on auto rows is the last word: a second plan for an employee and date cannot be stored.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { isGroupAdmin, withEffectiveGrants } from '../lib/authz-model';
import { autoOvertimeOn, autoPlanAction, autoPreplannedReason, autoPreplannedWithdrawalReason, type AutoPlanDay, type AutoPlanRow } from '../lib/auto-preplanned-overtime';
import { pgErrorDetail } from '../lib/db-error';
import { instantFromKualaLumpurLocal } from '../lib/hr-date';
import { publicErrorMessage } from '../lib/public-error';
import { datesBetween } from '../lib/roster-month';
import { AttendanceCorrectionPendingError, OvertimeAlreadyCountedError, OvertimePlanAlreadyApprovedError, fileAutoPreplannedOvertimeTx,
  lockAutoPreplannedSubjectTx, newScheduleMemo, resolvedScheduleForTx, withdrawUntouchedAutoPreplannedTx, workedDayKindForTx } from './attendance';
import { AUTO_PREPLANNED_JOB, autoOvertimeByShift, autoPreplannedWindow, liveAutoOvertimeRevisionsTx, shiftsPlannedIn, type AutoPreplannedJobInput } from './attendance-auto-overtime';
import type { BulkJobRow } from './bulk-job';
import { isTransientBulkJobError, type BulkJobHandler, type BulkJobPrepared, type BulkJobRefused } from './bulk-job-worker';
import { ClaimOverlapError } from './credit-ot-overlap';
import { provenCompanyDatesTx } from './employment-company';
import { isModuleEnabled } from './entitlements';
import { LeaveDependencyUnavailable } from './leave-dependency-lock';
import { approvedLeaveDates } from '../packs/leave/service';

/** Employees looked at together. Each write commits before the next employee is taken. */
export const AUTO_PREPLANNED_CHUNK_EMPLOYEES = 32;
const REFUSALS_KEPT = 20;
const NOT_ALLOWED = 'Only a group-wide HR administrator may run Auto Pre-Planned Overtime.';

type Window = { from: string; to: string };
type Step = { employmentId: string; code: string | null };
type Refusal = { code: string | null; date: string; message: string };
export type AutoPreplannedRunResult = Window & {
  trigger: AutoPreplannedJobInput['trigger']; employees: number; created: number; withdrawn: number; kept: number; skipped: number; refused: number; failed: number;
  refusals: Refusal[];
};
export function isAutoPreplannedRunResult(value: unknown): value is AutoPreplannedRunResult {
  const r = value as AutoPreplannedRunResult | null;
  return !!r && typeof r === 'object' && typeof r.created === 'number' && typeof r.from === 'string' && Array.isArray(r.refusals);
}

const uuids = (ids: readonly string[]) => sql`${`{${ids.join(',')}}`}::uuid[]`;
const inputOf = (job: { input: unknown }): AutoPreplannedJobInput => {
  const raw = job.input as { trigger?: unknown; shiftId?: unknown } | null;
  return { trigger: raw?.trigger === 'setting' ? 'setting' : 'nightly', ...(typeof raw?.shiftId === 'string' ? { shiftId: raw.shiftId } : {}) };
};
const mayRun = (ctx: SessionContext) => !!ctx.userId && isGroupAdmin(withEffectiveGrants(ctx));
const isTransient = (error: unknown) => isTransientBulkJobError(error) || error instanceof LeaveDependencyUnavailable;

/**
 * Every employee whose schedule could put them on one of `shiftIds` in the window, and everyone whose auto plan is still
 * waiting. A superset on purpose, in one statement: which shift a date really has is answered by the schedule owner. A
 * rotation counts for its own Schedule Group and for employees who have no group of their own (their shift names it).
 */
async function nominateTx(tx: Tx, ctx: SessionContext, shiftIds: readonly string[], window: Window): Promise<Step[]> {
  const rows = await tx.execute<{ id: string; employee_code: string | null }>(sql`
    with rotating as (select distinct r.rule_id from public.attendance_rotation r where r.tenant_id=${ctx.tenantId}::uuid and r.allowed_shift_ids && ${uuids(shiftIds)}),
    asked(id) as (
      select e.id from public.employment e where e.tenant_id=${ctx.tenantId}::uuid and (e.default_shift_id=any(${uuids(shiftIds)})
        or e.attendance_rule_id in (select rule_id from rotating) or (e.attendance_rule_id is null and exists(select 1 from rotating)))
      union select a.employment_id from public.employment_shift_arrangement a where a.tenant_id=${ctx.tenantId}::uuid and a.superseded_at is null
        and a.shift_id=any(${uuids(shiftIds)}) and a.valid_from<=${window.to}::date and (a.valid_to is null or a.valid_to>=${window.from}::date)
      union select r.employment_id from public.roster_assignment r where r.tenant_id=${ctx.tenantId}::uuid and r.shift_id=any(${uuids(shiftIds)})
        and r.shift_date between ${window.from}::date and ${window.to}::date
      union select d.employment_id from public.attendance_day_adjustment d where d.tenant_id=${ctx.tenantId}::uuid and d.shift_id=any(${uuids(shiftIds)})
        and d.attendance_date between ${window.from}::date and ${window.to}::date
    )
    select e.id, e.employee_code from public.employment e where e.tenant_id=${ctx.tenantId}::uuid and (
      e.id in (select c.employment_id from public.attendance_correction c where c.tenant_id=${ctx.tenantId}::uuid and c.auto_preplanned_shift_id is not null
        and c.status='pending' and c.attendance_date between ${window.from}::date and ${window.to}::date)
      or (e.id in (select id from asked) and e.hired_on<=${window.to}::date and (e.terminated_on is null or e.terminated_on>=${window.from}::date)))
    order by e.id`);
  return rows.map((row) => ({ employmentId: row.id, code: row.employee_code }));
}

type Facts = { days: Map<string, AutoPlanDay>; rows: Map<string, AutoPlanRow[]> };
const key = (employmentId: string, date: string) => `${employmentId}|${date}`;

/** The days and the applications of these employees in the window. Roster, day adjustments, settings, leave, employer and
 *  applications are one statement each for all of them; the schedule owner memoizes the rest per employee. */
async function factsTx(tx: Tx, ctx: SessionContext, employmentIds: readonly string[], window: Window): Promise<Facts> {
  const ids = [...employmentIds], dates = datesBetween(window.from, window.to);
  const byShift = autoOvertimeByShift(await liveAutoOvertimeRevisionsTx(tx, ctx, window.from));
  const memo = await newScheduleMemo(tx, { employmentIds: ids, from: window.from, to: window.to });
  const companies = await provenCompanyDatesTx(tx, ids.flatMap((employmentId) => dates.map((date) => ({ employmentId, date }))));
  const leave = await approvedLeaveDates(tx, ids, window.from, window.to);
  const applications = await tx.execute<{ id: string; employment_id: string; date: string; auto_shift_id: string | null; status: AutoPlanRow['status'];
    overtime_only: boolean; start_time: string | null; end_time: string | null; cancellation_reason: string | null }>(sql`
    select c.id, c.employment_id, c.attendance_date::text as date, c.auto_preplanned_shift_id as auto_shift_id, c.status::text as status,
      (c.requested_ot_minutes is not null and c.proposed_check_in is null and c.proposed_check_out is null and c.clock_changes is null) as overtime_only,
      left(c.planned_start_time::text,5) as start_time, left(c.planned_end_time::text,5) as end_time, c.cancellation_reason
    from public.attendance_correction c where c.tenant_id=${ctx.tenantId}::uuid and c.employment_id=any(${uuids(ids)})
      and c.attendance_date between ${window.from}::date and ${window.to}::date order by c.created_at, c.id`);
  const rows = new Map<string, AutoPlanRow[]>();
  for (const a of applications) {
    const at = key(a.employment_id, a.date);
    rows.set(at, [...(rows.get(at) ?? []), { id: a.id, autoShiftId: a.auto_shift_id, status: a.status, overtimeOnly: a.overtime_only,
      startTime: a.start_time, endTime: a.end_time, cancellationReason: a.cancellation_reason }]);
  }
  const days = new Map<string, AutoPlanDay>();
  for (const employmentId of ids) for (const date of dates) {
    const at = key(employmentId, date), company = companies.get(at);
    const outside = company?.reason === 'outside_tenure' || company?.reason === 'employment_unavailable';
    // A company that does not use Attendance is left alone, like a date whose employer is not known.
    const proven = outside || (!!company?.companyId && !company.reason && isModuleEnabled(ctx, 'attendance', company.companyId));
    if (!proven || outside) { days.set(at, { proven, employed: false, working: false, onLeave: false, shiftId: null, setting: null }); continue; }
    const shiftId = (await resolvedScheduleForTx(tx, employmentId, date, memo)).displayShiftId ?? null;
    days.set(at, { proven, employed: true, working: (await workedDayKindForTx(tx, employmentId, date, memo)) === 'workday',
      onLeave: leave.get(employmentId)?.has(date) ?? false, shiftId, setting: shiftId ? autoOvertimeOn(byShift.get(shiftId) ?? [], date) : null });
  }
  return { days, rows };
}

/** A plan is only filed or withdrawn while its start is still ahead (Kuala Lumpur, on its start date: a 22:00 to 02:00 plan
 *  belongs to the day it starts). Once the time has come the plan is history. */
const ahead = (date: string, startTime: string, now: number) => (instantFromKualaLumpurLocal(`${date}T${startTime}`) ?? 0) > now;
const needsWork = (facts: Facts, employmentId: string, dates: readonly string[], now: number) => dates.some((date) => {
  const day = facts.days.get(key(employmentId, date));
  const action = day ? autoPlanAction(day, facts.rows.get(key(employmentId, date)) ?? []) : { kind: 'none' as const };
  return action.kind !== 'none' && ahead(date, action.startTime, now);
});

/** The employee already has something for the date that stops an ordinary submission too: their own request, an approved plan,
 *  counted overtime or a Replacement Credit claim, or another run's plan. Nothing to report. */
const isOccupied = (error: unknown) => error instanceof AttendanceCorrectionPendingError || error instanceof OvertimePlanAlreadyApprovedError
  || error instanceof OvertimeAlreadyCountedError || error instanceof ClaimOverlapError || pgErrorDetail(error).constraint === 'attendance_correction_auto_preplanned_uq';

type Counters = { created: number; withdrawn: number; kept: number; skipped: number; refused: number };

/** One employee, decided under their own writer locks from facts read after the locks were granted. */
async function reconcileTx(tx: Tx, ctx: SessionContext, step: Step, window: Window, reasons: Map<string, string>): Promise<{ counters: Counters; refusals: Refusal[] }> {
  const counters: Counters = { created: 0, withdrawn: 0, kept: 0, skipped: 0, refused: 0 }, refusals: Refusal[] = [];
  await lockAutoPreplannedSubjectTx(tx, ctx, step.employmentId);
  const facts = await factsTx(tx, ctx, [step.employmentId], window), now = Date.now();
  for (const date of datesBetween(window.from, window.to)) {
    const day = facts.days.get(key(step.employmentId, date)), rows = [...(facts.rows.get(key(step.employmentId, date)) ?? [])];
    // At most a withdrawal and the plan that replaces it.
    for (let turn = 0; day && turn < 2; turn++) {
      const action = autoPlanAction(day, rows);
      if (action.kind === 'none' || !ahead(date, action.startTime, now)) break;
      if (action.kind === 'withdraw') {
        const outcome = await tx.transaction((savepoint) => withdrawUntouchedAutoPreplannedTx(savepoint, ctx, { correctionId: action.id, cause: action.cause }));
        if (outcome === 'kept') { counters.kept++; break; }
        counters.withdrawn++;
        const at = rows.findIndex((row) => row.id === action.id);
        rows[at] = { ...rows[at], status: 'cancelled', cancellationReason: autoPreplannedWithdrawalReason(action.cause) };
        continue;
      }
      try {
        const reason = reasons.get(action.shiftId) ?? await reasonTx(tx, ctx, action.shiftId);
        reasons.set(action.shiftId, reason);
        await tx.transaction((savepoint) => fileAutoPreplannedOvertimeTx(savepoint, ctx, { employmentId: step.employmentId, date, shiftId: action.shiftId,
          startTime: action.startTime, endTime: action.endTime, reason }));
        counters.created++;
      } catch (error) {
        if (isTransient(error)) throw error;
        if (isOccupied(error)) counters.skipped++;
        else { counters.refused++; refusals.push({ code: step.code, date, message: publicErrorMessage(error).slice(0, 300) }); }
      }
      break;
    }
  }
  return { counters, refusals };
}
async function reasonTx(tx: Tx, ctx: SessionContext, shiftId: string): Promise<string> {
  const [row] = await tx.execute<{ code: string | null; name: string }>(sql`select code, name from public.shift where id=${shiftId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
  return autoPreplannedReason(row?.code ?? null, row?.name ?? '');
}

const windowOf = (job: Pick<BulkJobRow, 'plan'>) => job.plan as Window;

export const autoPreplannedOvertimeJobHandler: BulkJobHandler<Step> = {
  kind: AUTO_PREPLANNED_JOB,
  mode: 'per-step',
  chunkBudgetMs: 200,
  maxStepsPerChunk: AUTO_PREPLANNED_CHUNK_EMPLOYEES,
  // An employee whose locks stay taken (a long import) is recorded and left for the next run.
  transientStepLimit: 30,
  isTransient,
  phaseOf: () => 'employees',
  stepRef: (step) => step.payload.code ?? '',
  /** The nightly run is silent when everything went through; a save by HR always reports back. */
  quietNotice: (job) => inputOf(job).trigger === 'nightly' && job.state === 'completed' && !(job.counters?.refused ?? 0) && !(job.counters?.failed ?? 0),
  async prepare(ctx, job): Promise<BulkJobPrepared | BulkJobRefused> {
    if (!mayRun(ctx)) return { refused: NOT_ALLOWED };
    const window = autoPreplannedWindow(), input = inputOf(job);
    const steps = await withTenant(ctx, async (tx) => {
      const planned = shiftsPlannedIn(await liveAutoOvertimeRevisionsTx(tx, ctx, window.from), window);
      return nominateTx(tx, ctx, input.shiftId ? planned.filter((id) => id === input.shiftId) : planned, window);
    });
    return { steps: steps.map((payload, index) => ({ kind: 'employee', rowNum: index + 1, payload })), plan: window, counters: { employees: steps.length } };
  },
  async applyStepTx(tx, ctx, job, step, cache, following) {
    if (!mayRun(ctx)) throw new Error(NOT_ALLOWED);
    const window = windowOf(job), id = step.payload.employmentId;
    // Employees of this chunk (and of the chunks a write ended early) that were looked at together and still wait their turn.
    let look = cache.get('look') as Map<string, boolean> | undefined;
    if (!look?.has(id)) {
      const ids = [...new Set([id, ...(following ?? []).map((next) => next.payload.employmentId)])], dates = datesBetween(window.from, window.to), now = Date.now();
      const facts = await factsTx(tx, ctx, ids, window);
      look = new Map(ids.map((employmentId) => [employmentId, needsWork(facts, employmentId, dates, now)]));
      cache.set('look', look);
    }
    const needed = look.get(id) === true;
    look.delete(id);
    if (!needed) return;
    const reasons = (cache.get('reasons') as Map<string, string> | undefined) ?? new Map<string, string>();
    cache.set('reasons', reasons);
    const { counters, refusals } = await reconcileTx(tx, ctx, step.payload, window, reasons);
    return { ...(refusals.length ? { result: { refusals: refusals.slice(0, REFUSALS_KEPT) } } : {}), counters, endChunk: true };
  },
  async finalize(ctx, job) {
    const counters = job.counters ?? {}, n = (name: string) => counters[name] ?? 0;
    const refusals = await withTenant(ctx, async (tx) => (await tx.execute<{ refusals: Refusal[] }>(sql`select result->'refusals' as refusals from public.bulk_job_step
      where job_id=${job.id}::uuid and state='applied' and result ? 'refusals' order by seq limit ${REFUSALS_KEPT}`)).flatMap((row) => row.refusals).slice(0, REFUSALS_KEPT));
    const result: AutoPreplannedRunResult = { ...windowOf(job), trigger: inputOf(job).trigger, employees: n('employees'), created: n('created'),
      withdrawn: n('withdrawn'), kept: n('kept'), skipped: n('skipped'), refused: n('refused'), failed: n('failed'), refusals };
    return { result };
  },
};
