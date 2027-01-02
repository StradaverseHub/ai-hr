/**
 * Board cd72cebb — the Auto Pre-Planned Overtime job on the shared bulk-job kernel (kind 'auto_preplanned_overtime',
 * migration 10460, default lane). The setting and who it runs as: core/attendance-auto-overtime.ts.
 *
 * WHAT ONE RUN DOES. For today and the next 14 days it brings every nominated employee's auto plans in line with their own
 * schedule and the shift's setting: files the missing plans, withdraws the ones nobody acted on whose day no longer asks for
 * them, and files again the ones bound to an earlier Overtime Setting or employer. The whole window is worked out again every
 * time, so a run that did not happen for days, a run repeated and two runs that overlap all end in the same place.
 *
 * WHERE THE FACTS COME FROM. Shift and day type: the attendance schedule owner (resolvedScheduleForTx: day adjustment,
 * roster, dated shift arrangement, rotation, default shift, and the holiday and replacement holiday calendar), never a
 * second roster reader. Leave: approved full days (packs/leave approvedLeaveDates). Employer: provenCompanyDatesTx.
 *
 * HOW IT WRITES. Only through core/attendance.ts: fileAutoPreplannedOvertimeTx (the ordinary submission owner, so routing,
 * locks, guards and audit are those of a plan the employee files) and withdrawUntouchedAutoPreplannedTx. `prepare` nominates
 * a superset set-based and looks at it a group of employees at a time, without a lock: an employee with nothing to do costs
 * no lock. What is left is ONE STEP PER EMPLOYEE AND DATE, each its own transaction: the facts are read again under the
 * employee's writer locks and decided there. A filing holds the company's policy epoch row (0590) until it commits, so no
 * transaction makes more than one and a policy save never waits for an employee's whole window. The partial unique index on
 * auto rows is the last word: a second plan for an employee and date cannot be stored. A replacement that cannot be filed leaves
 * the old plan where it is and is reported, unless something that replaces it already holds the date.
 *
 * WHAT IT LEAVES TO HR. An approved plan bound to an earlier Overtime Setting or employer is never withdrawn here: it is listed
 * for HR, first those whose date has passed, until the payroll month that pays their overtime is closed (pastPlansTx).
 *
 * WHAT IT TELLS HR. The outcome of every run is kept (shift_auto_overtime_run) for every administrator who may save the
 * setting. The bell notice of a run nobody asked for is sent only when it found a problem the run before it had not.
 */
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { closedAttendanceDaysTx } from './attendance-close-guard';
import { isGroupAdmin, withEffectiveGrants } from '../lib/authz-model';
import { AUTO_PREPLANNED_TRIGGERS, autoOvertimeOn, autoPlanAction, autoPreplannedCause, autoPreplannedReason, autoPreplannedWithdrawalReason, isAutoPreplannedRunResult, outdatedPlanLeft,
  type AutoPlanAction, type AutoPlanDay, type AutoPlanRow, type AutoPreplannedRunResult } from '../lib/auto-preplanned-overtime';
import { pgErrorDetail } from '../lib/db-error';
import { instantFromKualaLumpurLocal } from '../lib/hr-date';
import { OvertimeClaimNotAllowedError } from '../lib/overtime-claim';
import { publicErrorMessage } from '../lib/public-error';
import { datesBetween } from '../lib/roster-month';
import { AttendanceCorrectionPendingError, OvertimeAlreadyCountedError, OvertimePlanAlreadyApprovedError, autoPreplannedPlanOutdatedTx, fileAutoPreplannedOvertimeTx,
  lockAutoPreplannedSubjectTx, newScheduleMemo, resolvedScheduleForTx, withdrawUntouchedAutoPreplannedTx, workedDayKindForTx } from './attendance';
import { AUTO_PREPLANNED_JOB, autoOvertimeByShift, autoPlanInPlaySql, autoPreplannedWindow, liveAutoOvertimeRevisionsTx, outdatedPlansSince, shiftsPlannedIn, type AutoPreplannedJobInput } from './attendance-auto-overtime';
import type { BulkJobRow } from './bulk-job';
import { isTransientBulkJobError, type BulkJobHandler, type BulkJobPrepared, type BulkJobRefused } from './bulk-job-worker';
import { ClaimOverlapError } from './credit-ot-overlap';
import { provenCompanyDatesTx } from './employment-company';
import { isModuleEnabled } from './entitlements';
import { LeaveDependencyUnavailable } from './leave-dependency-lock';
import { employeesOnShiftsCte, uuidArray } from './shift-employees';
import { approvedLeaveDates } from '../packs/leave/service';
import { closedBatchesCoveringAttendanceDates } from '../packs/payroll/service';

/** Employees looked at together in one read-only transaction of `prepare`. */
export const AUTO_PREPLANNED_LOOK_EMPLOYEES = 32;
/** Tries at an employee whose locks stay taken (a long import) before their dates are left to the next run. */
const BUSY_TRIES = 30;
const LISTED = 20;
const NOT_ALLOWED = 'Only a group-wide HR administrator may run Auto Pre-Planned Overtime.';

type Window = { from: string; to: string };
type Person = { employmentId: string; code: string | null };
type Step = Person & { date: string };
type OutdatedPlan = AutoPreplannedRunResult['outdatedPlans'][number];
/** The job's plan: the window, and what the unlocked look already found for HR. `causes` are hashes (causeKey). */
type Plan = Window & { outdated: number; outdatedPlans: OutdatedPlan[]; causes: string[] };

const inputOf = (job: { input: unknown }): AutoPreplannedJobInput => {
  const raw = job.input as { trigger?: unknown; shiftId?: unknown } | null;
  return { trigger: AUTO_PREPLANNED_TRIGGERS.find((trigger) => trigger === raw?.trigger) ?? 'nightly', ...(typeof raw?.shiftId === 'string' ? { shiftId: raw.shiftId } : {}) };
};
const mayRun = (ctx: SessionContext) => !!ctx.userId && isGroupAdmin(withEffectiveGrants(ctx));
const isTransient = (error: unknown) => isTransientBulkJobError(error) || error instanceof LeaveDependencyUnavailable;

/**
 * Every employee whose schedule could put them on one of `shiftIds` in the window (core/shift-employees.ts), and everyone with an auto plan in it that is
 * waiting, approved, or withdrawn by a person (one that was out of date is filed again). A superset on purpose, in one statement: which shift a date really has is answered by the schedule owner.
 */
async function nominateTx(tx: Tx, ctx: SessionContext, shiftIds: readonly string[], window: Window): Promise<Person[]> {
  const rows = await tx.execute<{ id: string; employee_code: string | null }>(sql`
    with ${employeesOnShiftsCte(ctx.tenantId, shiftIds, window)}
    select e.id, e.employee_code from public.employment e where e.tenant_id=${ctx.tenantId}::uuid and (
      e.id in (select c.employment_id from public.attendance_correction c where c.tenant_id=${ctx.tenantId}::uuid and c.auto_preplanned_shift_id is not null
        and ${autoPlanInPlaySql} and c.attendance_date between ${window.from}::date and ${window.to}::date)
      or (e.id in (select id from asked) and e.hired_on<=${window.to}::date and (e.terminated_on is null or e.terminated_on>=${window.from}::date)))
    order by e.id`);
  return rows.map((row) => ({ employmentId: row.id, code: row.employee_code }));
}

type Facts = { days: Map<string, AutoPlanDay>; rows: Map<string, AutoPlanRow[]> };
const key = (employmentId: string, date: string) => `${employmentId}|${date}`;

/** The days and the applications of these employees in the window, or only the `only` days (key). Roster, day adjustments,
 *  settings, leave, employer and applications are one statement each for all of them; the schedule owner memoizes the rest per
 *  employee. */
async function factsTx(tx: Tx, ctx: SessionContext, employmentIds: readonly string[], window: Window, only?: ReadonlySet<string>): Promise<Facts> {
  const ids = [...employmentIds], dates = datesBetween(window.from, window.to);
  const byShift = autoOvertimeByShift(await liveAutoOvertimeRevisionsTx(tx, ctx, window.from));
  const memo = await newScheduleMemo(tx, { employmentIds: ids, from: window.from, to: window.to });
  const companies = await provenCompanyDatesTx(tx, ids.flatMap((employmentId) => dates.flatMap((date) => (!only || only.has(key(employmentId, date)) ? [{ employmentId, date }] : []))));
  const leave = await approvedLeaveDates(tx, ids, window.from, window.to);
  const applications = await tx.execute<{ id: string; employment_id: string; date: string; auto_shift_id: string | null; status: AutoPlanRow['status'];
    overtime: boolean; overtime_only: boolean; start_time: string | null; end_time: string | null; cancellation_reason: string | null;
    filed_company: string | null; filed_revision: string | null; by_job: boolean | null; was_outdated: boolean | null }>(sql`
    select c.id, c.employment_id, c.attendance_date::text as date, c.auto_preplanned_shift_id as auto_shift_id, c.status::text as status,
      c.requested_ot_minutes is not null as overtime, (c.requested_ot_minutes is not null and c.proposed_check_in is null and c.proposed_check_out is null and c.clock_changes is null) as overtime_only,
      left(c.planned_start_time::text,5) as start_time, left(c.planned_end_time::text,5) as end_time, c.cancellation_reason,
      filed.company_id as filed_company, filed.policy_binding->>'revisionId' as filed_revision, gone.by_job, gone.was_outdated
    from public.attendance_correction c left join public.attendance_policy_request_contract filed on filed.correction_id=c.id and filed.tenant_id=c.tenant_id
      and c.auto_preplanned_shift_id is not null and c.status in ('pending','approved')
    left join lateral (select ev.payload->>'autoPreplannedShiftId' is not null as by_job, ev.payload->>'outdatedPlan'='true' as was_outdated from public.domain_event ev
      where c.auto_preplanned_shift_id is not null and c.status='cancelled' and ev.tenant_id=c.tenant_id and ev.aggregate_type='attendance-correction'
        and ev.aggregate_id=c.id and ev.event_type='attendance-correction.cancelled' order by ev.sequence desc limit 1) gone on true
    where c.tenant_id=${ctx.tenantId}::uuid and c.employment_id=any(${uuidArray(ids)})
      and c.attendance_date between ${window.from}::date and ${window.to}::date order by c.created_at, c.id`);
  const rows = new Map<string, AutoPlanRow[]>();
  for (const a of applications) {
    const at = key(a.employment_id, a.date);
    rows.set(at, [...(rows.get(at) ?? []), { id: a.id, autoShiftId: a.auto_shift_id, status: a.status, overtime: a.overtime, overtimeOnly: a.overtime_only,
      startTime: a.start_time, endTime: a.end_time,
      // The job's own withdrawal is told by its event, so a reason a person typed never passes for one.
      cancellationReason: a.auto_shift_id && a.status === 'cancelled' && a.by_job !== true ? null : a.cancellation_reason,
      outdatedWhenWithdrawn: a.by_job === false && a.was_outdated === true,
      filedUnder: a.filed_company ? { companyId: a.filed_company, revisionId: a.filed_revision } : null }]);
  }
  const days = new Map<string, AutoPlanDay>(), bound: BoundPoint[] = [];
  for (const employmentId of ids) for (const date of dates) {
    const at = key(employmentId, date), company = companies.get(at);
    if (only && !only.has(at)) continue;
    const outside = company?.reason === 'outside_tenure' || company?.reason === 'employment_unavailable';
    // Left alone: a date whose employer is not known, and every date once the customer has no Attendance (the question every
    // Attendance service asks, so an ordinary plan would be refused too).
    const proven = outside || (!!company?.companyId && !company.reason && isModuleEnabled(ctx, 'attendance'));
    if (!proven || outside) { days.set(at, { proven, employed: false, working: false, onLeave: false, shiftId: null, setting: null, rules: null }); continue; }
    const schedule = await resolvedScheduleForTx(tx, employmentId, date, memo), shiftId = schedule.displayShiftId ?? null;
    // Asked only for a date that holds a plan which could be out of date.
    if (rows.get(at)?.some((row) => row.filedUnder)) bound.push({ employmentId, date, companyId: company!.companyId!, ruleId: schedule.rule?.id ?? null, companySchedule: schedule.source === 'policy', past: !!only });
    days.set(at, { proven, employed: true, working: (await workedDayKindForTx(tx, employmentId, date, memo)) === 'workday',
      onLeave: leave.get(employmentId)?.has(date) ?? false, shiftId, setting: shiftId ? autoOvertimeOn(byShift.get(shiftId) ?? [], date) : null, rules: null });
  }
  for (const [at, rules] of await rulesTx(tx, ctx, bound)) days.set(at, { ...days.get(at)!, rules });
  return { days, rows };
}

type BoundPoint = { employmentId: string; date: string; companyId: string; ruleId: string | null; companySchedule: boolean; past: boolean };
/** The dated Overtime Setting an application filed now would be bound to, for every point in one statement: the choice
 *  attendanceGroupPolicyOnTx makes for one date. It only selects candidates; the submission owner's own resolution
 *  (autoPreplannedPlanOutdatedTx) confirms each one under its locks before anything is withdrawn. A date answered by the company
 *  schedule of an employer the employee has since left cannot be told, exactly as the submission would refuse it. A date that has
 *  passed is answered by the Schedule Group its attendance was recorded under, which is the one Payroll goes by. */
async function rulesTx(tx: Tx, ctx: SessionContext, points: readonly BoundPoint[]): Promise<Map<string, AutoPlanDay['rules']>> {
  if (!points.length) return new Map();
  const rows = await tx.execute<{ employment_id: string; date: string; company_id: string; revision_id: string | null; known: boolean }>(sql`
    select p."employmentId" as employment_id, p.date::text as date, p."companyId" as company_id, chosen.id as revision_id,
      (not p."companySchedule" or e.company_id=p."companyId" or day.rule_id is not null) as known
    from jsonb_to_recordset(${JSON.stringify(points)}::jsonb) as p("employmentId" uuid, date date, "companyId" uuid, "ruleId" uuid, "companySchedule" boolean, past boolean)
    join public.employment e on e.id=p."employmentId" and e.tenant_id=${ctx.tenantId}::uuid
    left join lateral (select a.calc_trace#>>'{schedule,ruleId}' as rule_id from public.attendance a
      where p.past and a.tenant_id=e.tenant_id and a.employment_id=e.id and a.attendance_date=p.date) day on true
    left join lateral (select r.id from public.attendance_group_policy_revision r where r.tenant_id=${ctx.tenantId}::uuid and r.company_id=p."companyId"
      and r.rule_id::text=coalesce(day.rule_id,p."ruleId"::text) and r.effective_from<=p.date order by r.effective_from desc, r.ordinal desc limit 1) chosen on true`);
  return new Map(rows.map((row) => [key(row.employment_id, row.date), row.known ? { companyId: row.company_id, revisionId: row.revision_id } : null]));
}

/** A plan is only filed or withdrawn while its start is still ahead (Kuala Lumpur, on its start date: a 22:00 to 02:00 plan
 *  belongs to the day it starts). Once the time has come the plan is history. */
const aheadOn = (date: string, now: number) => (startTime: string) => (instantFromKualaLumpurLocal(`${date}T${startTime}`) ?? 0) > now;

/** The date already holds what an auto plan would be: the employee's own overtime request, an approved plan, counted overtime, or
 *  another run's plan. Nothing to report, and a plan on it may go. */
const isTaken = (error: unknown) => error instanceof AttendanceCorrectionPendingError || error instanceof OvertimePlanAlreadyApprovedError
  || error instanceof OvertimeAlreadyCountedError || pgErrorDetail(error).constraint === 'attendance_correction_auto_preplanned_uq';

type Counters = Partial<Record<'created' | 'withdrawn' | 'kept' | 'skipped' | 'refused', number>>;
type StepResult = { refusal?: string; left?: OutdatedPlan };
type Filing = { startTime: string; endTime: string; shiftId: string };
/** Undoes the withdrawal of a replacement that was refused, so the old plan stays. */
class KeepOldPlan extends Error { constructor(readonly refusal: string) { super(refusal); this.name = 'KeepOldPlan'; } }

/** b0cdd1da — the run result is read by HR, who may open the page; it names the setting and never the template or the reason. */
const AUTO_PLAN_NOT_CLAIMABLE = 'OT Claimable Condition does not allow Overtime Pay for this employee on this date.';

/** One employee and date, decided under their own writer locks from facts read after the locks were granted. */
async function reconcileTx(tx: Tx, ctx: SessionContext, step: Step, reasons: Map<string, string>): Promise<{ counters: Counters; result: StepResult }> {
  const counters: Counters = {}, result: StepResult = {}, { employmentId, date } = step;
  const add = (name: keyof Counters) => { counters[name] = (counters[name] ?? 0) + 1; };
  await lockAutoPreplannedSubjectTx(tx, ctx, employmentId);
  const facts = await factsTx(tx, ctx, [employmentId], { from: date, to: date }), ahead = aheadOn(date, Date.now());
  const day = facts.days.get(key(employmentId, date)), rows = [...(facts.rows.get(key(employmentId, date)) ?? [])];
  /** 'claimed': a Replacement Credit claim holds the date, which stops an ordinary request too. Nothing to report for a date that
   *  never had a plan, but a claim does not replace the plan that is there, or the one HR withdrew because it was out of date. */
  const file = async (parent: Tx, plan: Filing): Promise<'created' | 'skipped' | { refusal: string; claimed: boolean }> => {
    const reason = reasons.get(plan.shiftId) ?? await reasonTx(parent, ctx, plan.shiftId);
    reasons.set(plan.shiftId, reason);
    try {
      await parent.transaction((savepoint) => fileAutoPreplannedOvertimeTx(savepoint, ctx, { employmentId, date, shiftId: plan.shiftId,
        startTime: plan.startTime, endTime: plan.endTime, reason }));
      return 'created';
    } catch (error) {
      if (isTransient(error)) throw error;
      return isTaken(error) ? 'skipped' : { refusal: (error instanceof OvertimeClaimNotAllowedError ? AUTO_PLAN_NOT_CLAIMABLE : publicErrorMessage(error)).slice(0, 300), claimed: error instanceof ClaimOverlapError };
    }
  };
  const refused = (refusal: string) => { add('refused'); result.refusal = refusal; };
  // At most a withdrawal and the plan the date then asks for.
  for (let turn = 0; day && turn < 2; turn++) {
    const action: AutoPlanAction = autoPlanAction(day, rows, ahead);
    if (action.kind === 'none') break;
    if (action.kind === 'create') {
      const outcome = await file(tx, action);
      if (typeof outcome === 'string') add(outcome); else if (outcome.claimed && !rows.some((row) => row.outdatedWhenWithdrawn)) add('skipped'); else refused(outcome.refusal);
      break;
    }
    if (action.kind === 'withdraw') {
      if (await tx.transaction((savepoint) => withdrawUntouchedAutoPreplannedTx(savepoint, ctx, { correctionId: action.id, cause: action.cause })) === 'kept') { add('kept'); break; }
      add('withdrawn');
      const at = rows.findIndex((row) => row.id === action.id);
      rows[at] = { ...rows[at], status: 'cancelled', cancellationReason: autoPreplannedWithdrawalReason(action.cause) };
      continue;
    }
    const outdated = action.cause === 'settingChanged' || action.cause === 'companyChanged' ? action.cause : null;
    if (outdated && !await autoPreplannedPlanOutdatedTx(tx, ctx, { correctionId: action.id, employmentId, date })) break;
    try {
      const outcome = await tx.transaction(async (savepoint) => {
        if (await withdrawUntouchedAutoPreplannedTx(savepoint, ctx, { correctionId: action.id, cause: action.cause }) === 'kept') return 'kept' as const;
        const again = await file(savepoint, action);
        if (typeof again !== 'string') throw new KeepOldPlan(again.refusal);
        return again;
      });
      if (outcome === 'kept') {
        add('kept');
        // An approver has already acted, so the plan is HR's to withdraw although it no longer matches.
        if (outdated) result.left = { id: action.id, code: step.code, date, cause: outdated, approved: false };
      } else { add('withdrawn'); add(outcome); }
    } catch (error) {
      if (!(error instanceof KeepOldPlan)) throw error;
      refused(error.refusal);
      if (outdated) result.left = { id: action.id, code: step.code, date, cause: outdated, approved: false };
    }
    break;
  }
  return { counters, result };
}
async function reasonTx(tx: Tx, ctx: SessionContext, shiftId: string): Promise<string> {
  const [row] = await tx.execute<{ code: string | null; name: string }>(sql`select code, name from public.shift where id=${shiftId}::uuid and tenant_id=${ctx.tenantId}::uuid`);
  return autoPreplannedReason(row?.code ?? null, row?.name ?? '');
}

type PastPlan = Step & { id: string };
/**
 * Approved auto plans of the dates before `before` that may be out of date and still wait for their payroll: set-based, a superset.
 * A plan counted on its day by the older calculation (applied_at) is paid and is not one of them. Out of date needs a later
 * revision of a setting of the employer it was filed under, or another employer on the date (app.proven_company_date_points reads
 * the same assignments); which it is, and whether, is answered by the job's own reading (autoPlanOutdated).
 */
async function pastPlansTx(tx: Tx, ctx: SessionContext, before: string): Promise<PastPlan[]> {
  const rows = await tx.execute<{ id: string; employment_id: string; employee_code: string | null; date: string }>(sql`
    select c.id, c.employment_id, e.employee_code, c.attendance_date::text as date from public.attendance_correction c
    join public.employment e on e.id=c.employment_id and e.tenant_id=c.tenant_id
    join public.attendance_policy_request_contract filed on filed.correction_id=c.id and filed.tenant_id=c.tenant_id
    where c.tenant_id=${ctx.tenantId}::uuid and c.auto_preplanned_shift_id is not null and c.status='approved' and c.applied_at is null
      and c.attendance_date>=${outdatedPlansSince(before)}::date and c.attendance_date<${before}::date
      and (exists (select 1 from public.attendance_group_policy_revision r where r.tenant_id=c.tenant_id and r.company_id=filed.company_id
          and r.effective_from<=c.attendance_date and r.activation_epoch>filed.visible_epoch)
        or not exists (select 1 from public.assignment a where a.employment_id=c.employment_id and a.superseded_at is null and a.company_id=filed.company_id
          and a.valid_from<=c.attendance_date and (a.valid_to is null or a.valid_to>c.attendance_date)))
    order by c.attendance_date, c.employment_id, c.id`);
  return rows.map((row) => ({ id: row.id, employmentId: row.employment_id, code: row.employee_code, date: row.date }));
}
/** The candidates by month, a group of employees at a time, so one reading never covers a long stretch of dates. */
function* pastGroups(plans: readonly PastPlan[]): Generator<PastPlan[]> {
  const months = new Map<string, PastPlan[]>();
  for (const plan of plans) months.set(plan.date.slice(0, 7), [...(months.get(plan.date.slice(0, 7)) ?? []), plan]);
  for (const month of months.values()) {
    const people = [...new Set(month.map((plan) => plan.employmentId))];
    for (let at = 0; at < people.length; at += AUTO_PREPLANNED_LOOK_EMPLOYEES) {
      const group = new Set(people.slice(at, at + AUTO_PREPLANNED_LOOK_EMPLOYEES));
      yield month.filter((plan) => group.has(plan.employmentId));
    }
  }
}
/** Which of these plans are out of date and not yet behind a closed payroll: the month of the employer the date belongs to, by the
 *  overtime cut-off of the employee. */
async function pastOutdatedTx(tx: Tx, ctx: SessionContext, plans: readonly PastPlan[]): Promise<(OutdatedPlan & { employmentId: string })[]> {
  const only = new Set(plans.map((plan) => key(plan.employmentId, plan.date))), dates = plans.map((plan) => plan.date).sort();
  const facts = await factsTx(tx, ctx, [...new Set(plans.map((plan) => plan.employmentId))], { from: dates[0], to: dates[dates.length - 1] }, only);
  const found: (OutdatedPlan & { employmentId: string; companyId: string })[] = [];
  for (const plan of plans) {
    const at = key(plan.employmentId, plan.date), day = facts.days.get(at), left = day && outdatedPlanLeft(day, facts.rows.get(at) ?? [], () => false);
    if (left?.id === plan.id && day?.rules) found.push({ id: plan.id, employmentId: plan.employmentId, code: plan.code, date: plan.date, cause: left.outdated, approved: true, companyId: day.rules.companyId });
  }
  const closed = new Set<string>();
  for (const companyId of new Set(found.map((plan) => plan.companyId)))
    for (const run of await closedBatchesCoveringAttendanceDates(tx, { companyId, cutOff: 'overtime', entries: found.filter((plan) => plan.companyId === companyId).map(({ employmentId, date }) => ({ employmentId, date })) }))
      for (const entry of run.entries) closed.add(key(entry.employmentId, entry.date));
  // 77cc26d7 — a date whose attendance HR closed keeps its plan, as a date behind a closed payroll does.
  if (found.length) for (const day of await closedAttendanceDaysTx(tx, { employmentIds: found.map((plan) => plan.employmentId), from: dates[0], to: dates[dates.length - 1] })) closed.add(key(day.employmentId, day.date));
  return found.filter((plan) => !closed.has(key(plan.employmentId, plan.date))).map(({ id, employmentId, code, date, cause, approved }) => ({ id, employmentId, code, date, cause, approved }));
}

const planOf = (job: Pick<BulkJobRow, 'plan'>) => job.plan as Plan;
const windowOf = (job: Pick<BulkJobRow, 'plan'>): Window => ({ from: planOf(job).from, to: planOf(job).to });
/** A problem HR can recognise from night to night, stored as a short hash. */
const causeKey = (subject: string, message: string) => createHash('md5').update(autoPreplannedCause(subject, message)).digest('hex').slice(0, 12);

/** The causes HR already knows: those of the last run over every shift and of the shift saves since. */
async function knownCausesTx(tx: Tx, ctx: SessionContext, jobId: string): Promise<Set<string>> {
  const rows = await tx.execute<{ cause: string }>(sql`select distinct unnest(r.causes) as cause from public.shift_auto_overtime_run r
    where r.tenant_id=${ctx.tenantId}::uuid and r.completed and r.job_id<>${jobId}::uuid
      and r.finished_at>=coalesce((select max(f.finished_at) from public.shift_auto_overtime_run f
        where f.tenant_id=${ctx.tenantId}::uuid and f.completed and f.shift_id is null and f.job_id<>${jobId}::uuid),'-infinity')`);
  return new Set(rows.map((row) => row.cause));
}
/** The run as every administrator who may save the setting reads it. A finalize repeated after a crash writes nothing twice. */
async function recordRunTx(tx: Tx, ctx: SessionContext, job: BulkJobRow, result: AutoPreplannedRunResult | null, causes: readonly string[]): Promise<void> {
  const input = inputOf(job);
  await tx.execute(sql`insert into public.shift_auto_overtime_run(job_id,tenant_id,shift_id,trigger,completed,result,causes)
    values (${job.id}::uuid,${ctx.tenantId}::uuid,${input.shiftId ?? null}::uuid,${input.trigger},${result !== null},${result ? JSON.stringify(result) : null}::jsonb,
      ${`{${causes.join(',')}}`}::text[]) on conflict (job_id) do nothing`);
}

export const autoPreplannedOvertimeJobHandler: BulkJobHandler<Step> = {
  kind: AUTO_PREPLANNED_JOB,
  mode: 'per-step',
  // One employee and date for each transaction (see the header).
  maxStepsPerChunk: 1,
  transientStepLimit: BUSY_TRIES,
  isTransient,
  phaseOf: () => 'plans',
  stepRef: (step) => step.payload.code ?? '',
  /** A save of the shift's setting always reports back. Any other run is silent unless it found something new for HR. */
  quietNotice: (job) => inputOf(job).trigger !== 'setting' && job.state === 'completed' && !(isAutoPreplannedRunResult(job.result) && job.result.news),
  async prepare(ctx, job): Promise<BulkJobPrepared | BulkJobRefused> {
    if (!mayRun(ctx)) return { refused: NOT_ALLOWED };
    const window = autoPreplannedWindow(), input = inputOf(job), dates = datesBetween(window.from, window.to);
    const people = await withTenant(ctx, async (tx) => {
      const planned = shiftsPlannedIn(await liveAutoOvertimeRevisionsTx(tx, ctx, window.from), window);
      return nominateTx(tx, ctx, input.shiftId ? planned.filter((id) => id === input.shiftId) : planned, window);
    });
    const steps: Step[] = [], outdatedPlans: OutdatedPlan[] = [], causes = new Set<string>();
    let outdated = 0;
    const list = ({ employmentId, ...left }: OutdatedPlan & { employmentId: string }) => {
      outdated++;
      causes.add(causeKey(employmentId, left.cause));
      if (outdatedPlans.length < LISTED) outdatedPlans.push(left);
    };
    // The dates that have passed come first: they hold the payroll that is being prepared now.
    if (isModuleEnabled(ctx, 'payroll')) for (const group of pastGroups(await withTenant(ctx, (tx) => pastPlansTx(tx, ctx, window.from))))
      for (const left of await withTenant(ctx, (tx) => pastOutdatedTx(tx, ctx, group))) list(left);
    for (let at = 0; at < people.length; at += AUTO_PREPLANNED_LOOK_EMPLOYEES) {
      const group = people.slice(at, at + AUTO_PREPLANNED_LOOK_EMPLOYEES), now = Date.now();
      const facts = await withTenant(ctx, (tx) => factsTx(tx, ctx, group.map((person) => person.employmentId), window));
      for (const person of group) for (const date of dates) {
        const day = facts.days.get(key(person.employmentId, date)), rows = facts.rows.get(key(person.employmentId, date)) ?? [];
        if (!day) continue;
        if (autoPlanAction(day, rows, aheadOn(date, now)).kind !== 'none') { steps.push({ ...person, date }); continue; }
        const left = outdatedPlanLeft(day, rows, aheadOn(date, now));
        if (left) list({ id: left.id, employmentId: person.employmentId, code: person.code, date, cause: left.outdated, approved: left.status === 'approved' });
      }
    }
    return { steps: steps.map((payload, index) => ({ kind: 'plan', rowNum: index + 1, payload })), counters: { employees: people.length },
      plan: { ...window, outdated, outdatedPlans, causes: [...causes] } satisfies Plan };
  },
  async applyStepTx(tx, ctx, _job, step, cache) {
    if (!mayRun(ctx)) throw new Error(NOT_ALLOWED);
    const held = (name: string) => { const map = (cache.get(name) as Map<string, unknown> | undefined) ?? new Map<string, unknown>(); cache.set(name, map); return map; };
    const reasons = held('reasons') as Map<string, string>, busy = held('busy') as Map<string, number>, id = step.payload.employmentId;
    // The kernel waits this long for one step. An employee's other dates would each wait as long again for the same lock.
    if ((busy.get(id) ?? 0) >= BUSY_TRIES) throw new Error('The records of this employee were in use by other work for too long.');
    try {
      const { counters, result } = await reconcileTx(tx, ctx, step.payload, reasons);
      busy.delete(id);
      return { ...(result.refusal || result.left ? { result } : {}), counters: counters as Record<string, number> };
    } catch (error) {
      if (isTransient(error)) busy.set(id, (busy.get(id) ?? 0) + 1);
      throw error;
    }
  },
  async finalize(ctx, job) {
    const counters = job.counters ?? {}, n = (name: string) => counters[name] ?? 0, plan = planOf(job);
    return withTenant(ctx, async (tx) => {
      const rows = await tx.execute<{ payload: Step; error: string | null; result: StepResult | null }>(sql`select payload, error, result from public.bulk_job_step
        where job_id=${job.id}::uuid and (state='failed' or (state='applied' and jsonb_typeof(result)='object')) order by seq`);
      const refusals: AutoPreplannedRunResult['refusals'] = [], left: OutdatedPlan[] = [], causes = new Set(plan.causes);
      for (const { payload, error, result } of rows) {
        const message = error ?? result?.refusal;
        if (message) { refusals.push({ code: payload.code, date: payload.date, message: message.slice(0, 300) }); causes.add(causeKey(payload.employmentId, message)); }
        if (result?.left) { left.push(result.left); causes.add(causeKey(payload.employmentId, result.left.cause)); }
      }
      const known = causes.size ? await knownCausesTx(tx, ctx, job.id) : new Set<string>();
      const result: AutoPreplannedRunResult = { ...windowOf(job), trigger: inputOf(job).trigger, employees: n('employees'), created: n('created'),
        withdrawn: n('withdrawn'), kept: n('kept'), skipped: n('skipped'), refused: n('refused'), failed: n('failed'), refusals: refusals.slice(0, LISTED),
        outdated: plan.outdated + left.length, outdatedPlans: [...plan.outdatedPlans, ...left].slice(0, LISTED), news: [...causes].some((cause) => !known.has(cause)) };
      await recordRunTx(tx, ctx, job, result, [...causes]);
      return { result };
    });
  },
  /** A run that did not finish is shown too. */
  async afterTerminal(ctx, job) {
    if (ctx && mayRun(ctx) && job.state !== 'completed') await withTenant(ctx, (tx) => recordRunTx(tx, ctx, job, null, []));
  },
};
