/**
 * dea9ee30 — THE AUTOMATIC ENTITLEMENT SCHEDULER. At the hour HR chose for a leave type it adds the leave that is due and not yet
 * given, exactly as Generate Entitlement would on that day. Nothing here works out leave.
 *
 * ── THE SAME ENGINES, THE SAME CALLS ──────────────────────────────────────────────────────────────────────────────────────────
 * Who is reached (`planLeaveGeneration`), what goes to which engine (`leaveGenerationHandover`), the days, the posting date, the
 * carry forward and its limit (`openLeaveYear`, `accrueEarnedLeave`) are Generate Entitlement's. A run first asks both engines
 * WITHOUT writing who has something due, in set reads, and then writes for those employees only, five at a time, each batch in its
 * own short transaction. On most nights nobody has anything due and nothing is written but the record.
 *
 * ── DAILY ACCRUAL IS ADDED ONCE A MONTH (D5) ─────────────────────────────────────────────────────────────────────────────────
 * Leave is earned every day and added together: on the last day of a month, on somebody's last day of service, on the first run after
 * the schedule was turned on, and with a carry that is cut to its limit. On the other nights the engines are asked as always, the days
 * wait, and the record says the employee has their leave. Whoever needs the days earlier gets them with their application
 * (`daysNotAddedTx`, core/leave.ts). The engine adds what is earned to a date less what the leave year holds, so however often and
 * whenever it is asked, the year comes to the same. Nobody is given Daily Accrual days for a date after their last day of service.
 *
 * ── A SLOT RUNS ONCE ─────────────────────────────────────────────────────────────────────────────────────────────────────────
 * A slot is one hour of one Malaysian day. The record of a run (`leave_generation_run`, board a90db304) is its claim: it is
 * inserted first, as Running, and the database takes one for each tenant, slot and employee group. Every batch checks, in its own
 * transaction, that the claim is still this worker's. A claim nobody has touched for `CLAIM_STALE_MINUTES` was left by a crash; the
 * next look takes it over and finishes it. Days are never given twice: the engines count what the ledger holds, whoever wrote it.
 *
 * ── AFTER A MISSED NIGHT ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * The latest missed slot is run once, for its own date. When a leave year ended since the last complete run, that last day comes
 * first, for the leave types that earn over the year: a day earned on 31 December belongs to the year that ended, and the carry
 * into the new year is worked out on it. An employee that day fails for is not taken further in the same run.
 * Whose last day it is, is judged as of that day (D3): who had joined that year by the New Joiners setting and its runs, the others
 * by the Existing Employees setting and its runs. So a missed night gives nobody more, or less, than the night itself would have.
 * A missed month end is made up in the same way for Daily Accrual, dated that month end, and a last day of service that HR recorded
 * late (or a night missed) is made up for that employee, dated their last day.
 *
 * ── ONE EMPLOYEE NEVER STOPS THE OTHERS ──────────────────────────────────────────────────────────────────────────────────────
 * A batch that fails is tried again employee by employee, then leave type by leave type, and only what still fails is recorded,
 * with a reason code (core/leave-generation-failure.ts). Whoever waits for HR's review of a correction is left out before the
 * write, and recorded, when something is due to them. The next run tries again.
 *
 * WHO. The system, as the monthly run (scripts/accrue-earned.ts): an administrator's context inside one tenant, under its row
 * security. The owner connection reads only which schedules of which tenants are due, as core/sweep-scope.ts does; a suspended
 * tenant is stepped over there. Nothing starts this module but the resident scheduler (scripts/scheduled-jobs.ts), when an operator
 * has given it the job.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { withTenant, type createDb, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { uuidArrayParam } from '../db/sql-arrays';
import { company, employment, leaveGenerationRun, leaveGenerationRunItem, leaveType } from '../db/schema';
import { addCalendarDays } from '../lib/hr-date-calendar';
import { todayInKualaLumpur } from '../lib/hr-date';
import { earnsOverYear } from '../lib/leave-earning';
import { generationLinePasses, notGrantedCode } from '../lib/leave-generation-results';
import {
  countGenerationPairs,
  countPeople,
  countResults,
  employeesProcessed,
  generationPairStatuses,
  generationRunChoice,
  generationRunStatus,
  resultCountOf,
  type GenerationEmployeeGroup,
  type GenerationFailureReason,
  type GenerationPairResult,
  type GenerationRunStatus,
} from '../lib/leave-generation-status';
import { CLAIM_STALE_MINUTES, SCHEDULER_CHECK_MINUTES, employeeGroupOf, latestSlot, newJoinersFrom, slotOn, type ScheduleSlot } from '../lib/leave-schedule';
import {
  accrueEarnedLeave,
  informationLeaveReviewEmploymentIdsTx,
  isEarnedMethod,
  leaveEarningColumns,
  leaveGenerationHandover,
  openLeaveYear,
  pairsWithNextCycleStarted,
  planLeaveGeneration,
  resolveLeaveYearCycle,
  UP_FRONT_METHOD,
  type EarnedAccrualPair,
  type LeaveYearGrantRow,
} from '../packs/leave/service';
import { isTransientBulkJobError } from './bulk-job-worker';
import { batchesOf } from './leave-cohort-run';
import { generationFailureReasonOf, logGenerationFailure } from './leave-generation-failure';
import { loadSweepScope } from './sweep-scope';

/** How long before the last finished run a year end is still made up, when runs since then ended with a failure. */
const LOOK_BACK_DAYS = 35;
/** A temporary refusal (another writer holds the employee) is tried again this often, for about a minute in all. */
const TRANSIENT_RETRIES = 30;
/** This many employees in a row, with nobody written yet, and the fault is not theirs: the rest are not tried one by one. */
const GIVE_UP_AFTER = 25;
/** The set reads are split to find the employee they fail for: one among 3,000 needs about 24 reads. More, and the run failed. */
const SPLIT_READS = 64;
/** Failures of one run whose own text goes to the server log. */
const LOGGED_FAILURES = 20;

type OwnerDb = ReturnType<typeof createDb>['db'];
const systemContext = (tenantId: string): SessionContext => ({ tenantId, roles: ['hr_admin'], entitlementsExempt: 'sweeps' });
const keyOf = (p: { employmentId: string; leaveTypeId: string }): string => `${p.employmentId}|${p.leaveTypeId}`;
const pairOf = (key: string) => ({ employmentId: key.slice(0, 36), leaveTypeId: key.slice(37) });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** An instant as ISO text, so no driver decides how it is written. */
const iso = (column: SQL): SQL => sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** Another worker holds the claim now. Nothing more is written here, not even the end of the run. */
class ClaimLost extends Error {}

type RunClaim = { id: string; token: string; slot: ScheduleSlot; group: GenerationEmployeeGroup; leaveTypeIds: string[] };
export type ScheduledRunResult = { tenantId: string; runId: string; status: Exclude<GenerationRunStatus, 'running'>; added: number; failed: number };
/** `ran`: tenants a run was made for. `errors`: tenants whose run could not be made or recorded; the next look tries again. */
export type ScheduledRunsSummary = { ran: number; skipped: number; runs: ScheduledRunResult[]; errors: { tenantId: string; error: unknown }[] };

// ── Which slots are due ──────────────────────────────────────────────────────────────────────────────────────────────────────

type ScheduleRow = { tenant_id: string; leave_type_id: string; run_hour: number; include_existing: boolean; include_new_joiners: boolean; saved_at: string };
type KnownRun = { tenant_id: string; slot_at: string; employee_group: GenerationEmployeeGroup; stale: boolean };
type DueSlot = { slot: ScheduleSlot; group: GenerationEmployeeGroup; leaveTypeIds: string[] };

/**
 * One look: every tenant's due slots, run now. Three small reads for all tenants together when nothing is due.
 * `now` is the moment the look stands for; a test gives its own.
 */
export async function runDueLeaveSchedules(owner: OwnerDb, { now = new Date() }: { now?: Date } = {}): Promise<ScheduledRunsSummary> {
  const scope = await loadSweepScope(owner);
  const out: ScheduledRunsSummary = { ran: 0, skipped: 0, runs: [], errors: [] };
  const tenantIds = scope.run.map((t) => t.id);
  if (tenantIds.length === 0) return out;
  const rows = [...(await owner.execute<ScheduleRow>(sql`select s.tenant_id, s.leave_type_id, s.run_hour, s.include_existing, s.include_new_joiners, ${iso(sql`s.saved_at`)} as saved_at
    from leave_type_schedule s join leave_type t on t.id = s.leave_type_id and t.tenant_id = s.tenant_id
    where s.enabled and t.archived_at is null and t.accrual_unconfigured is null and s.tenant_id = any(${uuidArrayParam(tenantIds)})
    order by s.tenant_id, s.leave_type_id`))];
  const scheduled = [...new Set(rows.map((r) => r.tenant_id))];
  await reportChecked(owner, scheduled);
  // Of every tenant, not the scheduled ones only: a crash may have left a run of a schedule HR has turned off since.
  const known = [...(await owner.execute<KnownRun>(sql`select tenant_id, ${iso(sql`slot_at`)} as slot_at, employee_group,
      status = 'running' and heartbeat_at < now() - make_interval(mins => ${CLAIM_STALE_MINUTES}) as stale
    from leave_generation_run where execution_type = 'scheduler' and tenant_id = any(${uuidArrayParam(tenantIds)})
      and slot_at >= ${addDaysTo(now, -3).toISOString()}::timestamptz`))];
  const work = dueWork(rows, known, now);
  // Whoever has a schedule and may not be written to: counted only when there was something to do.
  if (work.size > 0) out.skipped = scope.skipped.length;
  for (const [tenantId, due] of work) {
    try {
      const runs = await runTenant(tenantId, due, now);
      if (runs.length > 0) out.ran += 1;
      out.runs.push(...runs);
    } catch (error) {
      out.errors.push({ tenantId, error });
    }
    // A first run can take minutes: the screens still hear from the scheduler.
    await reportChecked(owner, scheduled);
  }
  return out;
}

const addDaysTo = (at: Date, days: number): Date => new Date(at.getTime() + days * 86_400_000);

/** Notes on the schedules that the scheduler is alive. The section shows a next execution only while this is recent. */
async function reportChecked(owner: OwnerDb, tenantIds: readonly string[]): Promise<void> {
  if (tenantIds.length === 0) return;
  await owner.execute(sql`update leave_type_schedule set checked_at = now() where enabled and tenant_id = any(${uuidArrayParam([...tenantIds])})
    and (checked_at is null or checked_at < now() - make_interval(mins => ${SCHEDULER_CHECK_MINUTES}))`);
}

/** The due slots by tenant; an empty list for a tenant with nothing but a run a crash left. Leave types of the same hour run together, once for each employee group. An hour before the settings
 *  were saved is not made up: HR chose it afterwards. */
export function dueWork(rows: readonly ScheduleRow[], known: readonly KnownRun[], now: Date): Map<string, DueSlot[]> {
  const slotKey = (tenantId: string, at: Date, group: string) => `${tenantId}|${at.getTime()}|${group}`;
  const claimed = new Set(known.map((k) => slotKey(k.tenant_id, new Date(k.slot_at), k.employee_group)));
  const work = new Map<string, DueSlot[]>();
  const slotsOf = (tenantId: string): DueSlot[] => {
    const found = work.get(tenantId) ?? [];
    work.set(tenantId, found);
    return found;
  };
  for (const k of known) if (k.stale) slotsOf(k.tenant_id);
  for (const r of rows) {
    const slot = latestSlot(r.run_hour, now);
    if (slot.at <= new Date(r.saved_at)) continue;
    for (const group of [...(r.include_existing ? ['existing' as const] : []), ...(r.include_new_joiners ? ['new_joiner' as const] : [])]) {
      if (claimed.has(slotKey(r.tenant_id, slot.at, group))) continue;
      const slots = slotsOf(r.tenant_id);
      const same = slots.find((s) => s.group === group && s.slot.at.getTime() === slot.at.getTime());
      if (same) same.leaveTypeIds.push(r.leave_type_id);
      else slots.push({ slot, group, leaveTypeIds: [r.leave_type_id] });
    }
  }
  for (const slots of work.values()) slots.sort((a, b) => a.slot.at.getTime() - b.slot.at.getTime() || a.group.localeCompare(b.group));
  return work;
}

async function runTenant(tenantId: string, slots: readonly DueSlot[], now: Date): Promise<ScheduledRunResult[]> {
  const ctx = systemContext(tenantId);
  const today = todayInKualaLumpur(now);
  const out: ScheduledRunResult[] = [];
  const finish = async (claim: RunClaim | null) => {
    const result = claim ? await runClaimed(ctx, claim, today) : null;
    if (result) out.push(result);
  };
  // What a crash left is finished first, oldest first, so the days of an earlier date are never added after a later one's.
  for (let claim = await takeOverStaleRun(ctx); claim; claim = await takeOverStaleRun(ctx)) await finish(claim);
  for (const s of slots) await finish(await claimSlot(ctx, s));
  return out;
}

// ── The claim ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The run's record, inserted first. Null when the slot has one already: another worker's, or an earlier look's. */
async function claimSlot(ctx: SessionContext, s: DueSlot): Promise<RunClaim | null> {
  const claim: RunClaim = { id: randomUUID(), token: randomUUID(), slot: s.slot, group: s.group, leaveTypeIds: s.leaveTypeIds };
  const inserted = await withTenant(ctx, (tx) =>
    tx
      .insert(leaveGenerationRun)
      .values({
        id: claim.id,
        tenantId: ctx.tenantId,
        actorUserId: null,
        leaveYear: Number(s.slot.day.slice(0, 4)),
        leaveTypeIds: s.leaveTypeIds,
        targetMode: 'criteria',
        criteria: {},
        employmentIds: [],
        executionType: 'scheduler',
        employeeGroup: s.group,
        status: 'running',
        slotAt: s.slot.at,
        startedAt: sql`now()`,
        heartbeatAt: sql`now()`,
        claimToken: claim.token,
      })
      .onConflictDoNothing()
      .returning({ id: leaveGenerationRun.id }),
  );
  return inserted.length > 0 ? claim : null;
}

/** The oldest run a crash left, now held by this worker. The old one, if it is still alive after all, loses its claim. */
async function takeOverStaleRun(ctx: SessionContext): Promise<RunClaim | null> {
  const token = randomUUID();
  const [row] = await withTenant(ctx, (tx) =>
    tx.execute<{ id: string; slot_at: string; employee_group: GenerationEmployeeGroup; leave_type_ids: string[] }>(sql`update leave_generation_run
      set claim_token = ${token}::uuid, heartbeat_at = now()
      where id = (select r.id from leave_generation_run r where r.tenant_id = ${ctx.tenantId}::uuid and r.execution_type = 'scheduler' and r.status = 'running'
          and r.heartbeat_at < now() - make_interval(mins => ${CLAIM_STALE_MINUTES}) order by r.slot_at, r.employee_group limit 1 for update)
        and status = 'running'
      returning id, ${iso(sql`slot_at`)} as slot_at, employee_group, leave_type_ids`),
  );
  if (!row) return null;
  const at = new Date(row.slot_at);
  return { id: row.id, token, slot: { at, day: todayInKualaLumpur(at) }, group: row.employee_group, leaveTypeIds: row.leave_type_ids };
}

/** First in every transaction of a run: it is still this worker's, and it is alive. The row stays locked until the commit, so a
 *  take-over waits for the batch and then finds a claim that is not stale. */
async function holdClaimTx(tx: Tx, claim: RunClaim): Promise<void> {
  const held = await tx
    .update(leaveGenerationRun)
    .set({ heartbeatAt: sql`now()` })
    .where(and(eq(leaveGenerationRun.id, claim.id), eq(leaveGenerationRun.claimToken, claim.token), eq(leaveGenerationRun.status, 'running')))
    .returning({ id: leaveGenerationRun.id });
  if (held.length === 0) throw new ClaimLost();
}
const holdClaim = (ctx: SessionContext, claim: RunClaim): Promise<void> => withTenant(ctx, (tx) => holdClaimTx(tx, claim));

// ── One run ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What a run has come to so far. */
type RunState = {
  ctx: SessionContext;
  claim: RunClaim;
  /** The employees of the group on the run's date. */
  selected: number;
  /** The year opening's lines on the run's date, and the pairs its earned accrual reached: who has their leave, and who gets none. */
  rows: LeaveYearGrantRow[];
  reached: Set<string>;
  failures: Map<string, GenerationFailureReason>;
  /** Pairs this run has brought up to an earlier date. */
  madeUp: Set<string>;
  written: boolean;
  /** Employees refused while nobody has been written at all. At `GIVE_UP_AFTER`, `refusal` answers for everyone who is left. */
  refusedInARow: number;
  refusal: unknown;
  logged: number;
};

/** Runs a claimed slot to its end and records it. Null when another worker holds it now. */
async function runClaimed(ctx: SessionContext, claim: RunClaim, today: string): Promise<ScheduledRunResult | null> {
  const state: RunState = { ctx, claim, selected: 0, rows: [], reached: new Set(), failures: new Map(), madeUp: new Set(), written: false, refusedInARow: 0, refusal: null, logged: 0 };
  let stopped: unknown = null;
  let types: ScheduledType[] = [];
  try {
    types = await readScheduledTypes(ctx, claim);
    if (types.length > 0) await runDates(state, types, today);
  } catch (error) {
    if (error instanceof ClaimLost) return null;
    stopped = error;
    logGenerationFailure(claim.id, error);
  }
  try {
    return await recordEnd(state, types, stopped);
  } catch (error) {
    if (error instanceof ClaimLost) return null;
    // The full record could not be written. The run still ends, so nobody waits for it and no later look repeats it for ever.
    logGenerationFailure(claim.id, error);
    await withTenant(ctx, async (tx) => {
      await holdClaimTx(tx, claim);
      await tx.update(leaveGenerationRun).set({ status: 'failed', failureReason: generationFailureReasonOf(error), finishedAt: sql`now()` }).where(eq(leaveGenerationRun.id, claim.id));
    });
    return { tenantId: ctx.tenantId, runId: claim.id, status: 'failed', added: 0, failed: 0 };
  }
}

/** `daily`: its days wait for the month end. `since`: from when each employee group is on without a break; null for one that is off. */
type ScheduledType = { id: string; accrualMethod: string | null; yearCycleOverride: string | null; earns: boolean; daily: boolean; since: ByGroup<string | null> };
type ByGroup<T> = Record<GenerationEmployeeGroup, T>;

/** The run's leave types as they are now. One that was turned off, or made inactive, since the slot was claimed is left out. */
function readScheduledTypes(ctx: SessionContext, claim: RunClaim): Promise<ScheduledType[]> {
  return withTenant(ctx, async (tx) => {
    const on = [...(await tx.execute<{ id: string } & ByGroup<string | null>>(sql`select s.leave_type_id as id,
        ${iso(sql`s.existing_since`)} as existing, ${iso(sql`s.new_joiners_since`)} as new_joiner
      from leave_type_schedule s where s.enabled and s.leave_type_id = any(${uuidArrayParam(claim.leaveTypeIds)})
        and ${claim.group === 'existing' ? sql`s.include_existing` : sql`s.include_new_joiners`}`))];
    if (on.length === 0) return [];
    const since = new Map(on.map((r) => [r.id, { existing: r.existing, new_joiner: r.new_joiner }]));
    const types = await tx
      .select({ id: leaveType.id, ...leaveEarningColumns, accrualMethod: leaveType.accrualMethod })
      .from(leaveType)
      .where(and(eq(leaveType.tenantId, ctx.tenantId), inArray(leaveType.id, on.map((r) => r.id)), isNull(leaveType.archivedAt), isNull(leaveType.accrualUnconfigured)))
      .orderBy(leaveType.id);
    return types.map((t) => ({ id: t.id, accrualMethod: t.accrualMethod, yearCycleOverride: t.yearCycleOverride, earns: earnsOverYear(t), daily: earnsOverYear(t) && t.accrualMethod === 'earned_daily', since: since.get(t.id)! }));
  });
}

/** The last days missed since the last run, then the run's own date, then whoever left before it. */
async function runDates(state: RunState, types: readonly ScheduledType[], today: string): Promise<void> {
  const { claim } = state;
  const all = types.map((t) => t.id);
  const daily = new Set(types.filter((t) => t.daily).map((t) => t.id));
  const past = await readPastRuns(state, types.filter((t) => t.earns));
  for (const missed of missedLastDays(claim, types, past)) {
    const due = await readDue(state, { ...missed, today, daily, waits: null });
    await writeAccrual(state, missed.day, due);
    for (const key of due.accrual) state.madeUp.add(key);
  }
  const waits = isMonthEnd(claim.slot.day) ? null : { firstRunOf: past.firstRunOf, failedBefore: past.failedBefore };
  const due = await readDue(state, { day: claim.slot.day, typesOf: { existing: [], new_joiner: [], [claim.group]: all }, today, daily, waits });
  state.selected = due.selected;
  state.rows = due.rows;
  state.reached = due.reached;
  await writeYearOpening(state, Number(claim.slot.day.slice(0, 4)), due);
  await writeAccrual(state, claim.slot.day, due);
  for (const left of await readLeavers(state, types.filter((t) => t.daily), past)) {
    await writeAccrual(state, left.day, await readDue(state, { ...left, today, daily, waits: null }));
  }
}

const isMonthEnd = (day: string): boolean => addCalendarDays(day, 1).endsWith('-01');
const dayOf = (at: string): string => todayInKualaLumpur(new Date(at));
/** The run that speaks for a leave type's last year: the hour's Existing Employees run, or the New Joiners run where that group is off. */
const speaksForLastYear = (type: ScheduledType, claim: RunClaim): boolean => (type.since.existing !== null ? 'existing' : 'new_joiner') === claim.group;

/** When the last run of an employee group ended: `completed` without a failure, `finished` in any way, `done` with leave for somebody. */
type LastRuns = { completed: string | null; finished: string | null; done: string | null };
type PastRuns = {
  /** Every leave year in use follows the calendar, by leave type. */
  calendarOnly: ReadonlySet<string>;
  /** By leave type: the runs of the Existing Employees, those that spoke for last year's joiners, and this run's own group's. */
  last: ReadonlyMap<string, { existing: LastRuns; lastYearsJoiners: LastRuns; own: LastRuns }>;
  /** Leave types this group has had no run for since it was turned on. */
  firstRunOf: ReadonlySet<string>;
  /** Pairs of the group that the last run could not give their leave. */
  failedBefore: ReadonlySet<string>;
};

/** What earlier runs did for these leave types. Nothing is read when none of them earns over the year. */
async function readPastRuns(state: RunState, types: readonly ScheduledType[]): Promise<PastRuns> {
  const { ctx, claim } = state;
  if (types.length === 0) return { calendarOnly: new Set(), last: new Map(), firstRunOf: new Set(), failedBefore: new Set() };
  const thisYear = slotOn(newJoinersFrom(claim.slot.day), 0).at.toISOString();
  return withTenant(ctx, async (tx) => {
    const holdsType = (run: SQL) => sql`${run}.tenant_id = ${ctx.tenantId}::uuid and ${run}.execution_type = 'scheduler' and ${run}.leave_type_ids @> jsonb_build_array(t.id::text)`;
    const ended = (statuses: string, held: SQL) => sql`(select ${iso(sql`r.slot_at`)} from leave_generation_run r where ${holdsType(sql`r`)}
      and r.slot_at < ${claim.slot.at.toISOString()}::timestamptz and r.status = any(${statuses}::text[]) and ${held} order by r.slot_at desc limit 1)`;
    const lastRuns = (held: SQL) => sql`json_build_object('completed', ${ended('{completed}', held)}, 'finished', ${ended('{completed,partial,failed}', held)}, 'done', ${ended('{completed,partial}', held)})`;
    // Last year's joiners were New Joiners until 31 December; this year the Existing Employees run speaks for them, where there is one.
    const lastYearsJoiners = sql`case when r.slot_at < ${thisYear}::timestamptz then r.employee_group = 'new_joiner'
      else r.employee_group = 'existing' or not exists (select 1 from leave_generation_run e where ${holdsType(sql`e`)} and e.slot_at = r.slot_at and e.employee_group = 'existing') end`;
    const found = await tx.execute<{ id: string; existing: LastRuns; last_years_joiners: LastRuns; own: LastRuns }>(sql`select t.id,
        ${lastRuns(sql`r.employee_group = 'existing'`)} as existing, ${lastRuns(lastYearsJoiners)} as last_years_joiners, ${lastRuns(sql`r.employee_group = ${claim.group}`)} as own
      from unnest(${uuidArrayParam(types.map((t) => t.id))}) as t(id)`);
    const last = new Map([...found].map((r) => [r.id, { existing: r.existing, lastYearsJoiners: r.last_years_joiners, own: r.own }]));
    const companies = await tx.selectDistinct({ cycle: company.leaveCycle }).from(company);
    const cycles = companies.length > 0 ? companies.map((c) => c.cycle) : [null];
    const doneOf = new Map<string, string>();
    for (const type of types) {
      const since = type.since[claim.group];
      const done = last.get(type.id)?.own.done ?? null;
      if (type.daily && done !== null && since !== null && new Date(done) >= new Date(since)) doneOf.set(type.id, done);
    }
    const failed = doneOf.size === 0 ? [] : await tx.execute<{ employment_id: string; leave_type_id: string; slot_at: string }>(sql`select i.employment_id, i.leave_type_id, ${iso(sql`r.slot_at`)} as slot_at
      from leave_generation_run r join leave_generation_run_item i on i.run_id = r.id and i.tenant_id = r.tenant_id
      where r.tenant_id = ${ctx.tenantId}::uuid and r.execution_type = 'scheduler' and r.employee_group = ${claim.group} and i.outcome = 'failed' and i.leave_type_id = any(${uuidArrayParam([...doneOf.keys()])})
        and r.slot_at >= ${[...doneOf.values()].sort()[0]}::timestamptz and r.slot_at < ${claim.slot.at.toISOString()}::timestamptz`);
    return {
      calendarOnly: new Set(types.filter((t) => !cycles.some((cycle) => resolveLeaveYearCycle(t.yearCycleOverride, cycle) === 'anniversary')).map((t) => t.id)),
      last,
      firstRunOf: new Set(types.filter((t) => t.daily && !doneOf.has(t.id)).map((t) => t.id)),
      failedBefore: new Set([...failed].filter((f) => new Date(f.slot_at) >= new Date(doneOf.get(f.leave_type_id)!)).map((f) => keyOf({ employmentId: f.employment_id, leaveTypeId: f.leave_type_id }))),
    };
  });
}

/** A last day to make up, and the leave types it was missed for: for each employee group AS IT WAS ON THAT DAY. `wholeMonth`: the leave
 *  types whose every pair is made up, for Daily Accrual. For the others only a leave year that ended on that day counts. */
type MissedLastDay = { day: string; typesOf: ByGroup<string[]>; wholeMonth: ByGroup<string[]> };

/**
 * The last days between the earlier runs and this one, oldest first, each with the leave types it matters to.
 *
 *  · THE LAST DAY OF A LEAVE YEAR, for every leave type that earns over the year: 31 December for a calendar leave year; a month end
 *    where a leave type or a company uses joining anniversaries. The pairs whose leave year ends on that day are picked by the
 *    engine's own answer (`cycleEnd`). A run that ended with a failure completes nothing, so whoever failed is made up here.
 *  · EVERY MONTH END, for Daily Accrual, since the last run that gave leave. Whoever failed in it is tried on the run's own date. The
 *    first run after the schedule was turned on makes up no month end: it adds everything on its own date.
 *
 * WHO WAS COVERED ON THAT DAY (D3). Last year's joiners were New Joiners until 31 December and are Existing Employees now. Their last
 * day is asked of the New Joiners setting: since when it is on, and how its runs went. Runs of this year say nothing about them,
 * except the one that makes such days up: the hour's Existing Employees run, before it opens the new year for the same people, or
 * the New Joiners run where Existing Employees is off. This year's joiners have no leave year that ended yet; their month ends are
 * the New Joiners run's.
 */
function missedLastDays(claim: RunClaim, types: readonly ScheduledType[], past: PastRuns): MissedLastDay[] {
  const thisYear = newJoinersFrom(claim.slot.day);
  const out = new Map<string, MissedLastDay>();
  const missed = (type: ScheduledType, group: GenerationEmployeeGroup, runs: LastRuns, before: string) => {
    const since = type.since[group];
    if (since === null) return;
    // Up to which day this group's earned leave is complete: for the leave years that ended, and for the months of Daily Accrual.
    const start = addCalendarDays(dayOf(since), -1);
    let years = runs.completed ? later(start, dayOf(runs.completed)) : start;
    if (runs.finished) years = later(years, addCalendarDays(dayOf(runs.finished), -LOOK_BACK_DAYS));
    const months = new Set(type.daily && runs.done && new Date(runs.done) >= new Date(since) ? monthEndsBetween(dayOf(runs.done), before) : []);
    for (const day of new Set([...monthEndsBetween(years, before), ...months])) add(type, group, day, months.has(day));
  };
  const add = (type: ScheduledType, group: GenerationEmployeeGroup, day: string, wholeMonth: boolean) => {
    if (!wholeMonth && past.calendarOnly.has(type.id) && !day.endsWith('-12-31')) return;
    const found = out.get(day) ?? { day, typesOf: { existing: [], new_joiner: [] }, wholeMonth: { existing: [], new_joiner: [] } };
    found.typesOf[group].push(type.id);
    if (wholeMonth) found.wholeMonth[group].push(type.id);
    out.set(day, found);
  };
  for (const type of types) {
    const runs = past.last.get(type.id);
    if (!runs) continue;
    if (speaksForLastYear(type, claim)) {
      missed(type, 'existing', runs.existing, claim.slot.day);
      missed(type, 'new_joiner', runs.lastYearsJoiners, thisYear);
    }
    if (!type.daily || claim.group !== 'new_joiner' || runs.own.done === null || past.firstRunOf.has(type.id)) continue;
    const from = later(addCalendarDays(thisYear, -1), dayOf(runs.own.done));
    for (const day of monthEndsBetween(from, claim.slot.day)) add(type, 'new_joiner', day, true);
  }
  return [...out.values()].sort((a, b) => a.day.localeCompare(b.day));
}
const later = (a: string, b: string): string => (a > b ? a : b);

/** The last days of months after `after` and before `before`: a year of them at most. */
export function monthEndsBetween(after: string, before: string): string[] {
  const out: string[] = [];
  for (let day = addCalendarDays(`${before.slice(0, 7)}-01`, -1); day > after && out.length < 12; day = addCalendarDays(`${day.slice(0, 7)}-01`, -1)) out.unshift(day);
  return out;
}

// ── Who has something due: set reads, nothing written ────────────────────────────────────────────────────────────────────────

type Due = {
  selected: number;
  rows: LeaveYearGrantRow[];
  reached: Set<string>;
  /** Pairs of the year opening, and of the earned accrual (days, or a carry to cut to its limit). */
  opening: Set<string>;
  accrual: Set<string>;
  /** The accrual writes every pair of its employees and leave types. True when some of those must be left alone. */
  pairByPair: boolean;
};

type DueQuestion = {
  day: string;
  /** The leave types to look at for the employees who are in each group on `day`. */
  typesOf: ByGroup<string[]>;
  /** A day before the run's own: no year is opened, and of a leave type that is not among these only a leave year that ends on `day` counts. */
  wholeMonth?: ByGroup<string[]>;
  /** Only these employees, for a last day of service. */
  employmentIds?: string[];
  today: string;
  /** Daily Accrual: nothing for a date after somebody's last day of service, and `waits`, on a night that is not a month end. */
  daily: ReadonlySet<string>;
  waits: Pick<PastRuns, 'firstRunOf' | 'failedBefore'> | null;
};

async function readDue(state: RunState, p: DueQuestion): Promise<Due> {
  const { ctx, claim } = state;
  const year = Number(p.day.slice(0, 4));
  const leaveTypeIds = [...new Set([...p.typesOf.existing, ...p.typesOf.new_joiner])];
  const due: Due = { selected: 0, rows: [], reached: new Set(), opening: new Set(), accrual: new Set(), pairByPair: false };
  await holdClaim(ctx, claim);
  const planned = await planLeaveGeneration(ctx, { year, leaveTypeIds, ...(p.employmentIds ? { targetMode: 'individual' as const, employmentIds: p.employmentIds } : { targetMode: 'criteria' as const, criteria: {} }) }, p.day);
  if (planned.empty) return due;
  const { joiners, lastDays } = await readGroupsOf(ctx, planned.plan.targets, p.day);
  const groupOf = (employmentId: string): GenerationEmployeeGroup => (joiners.has(employmentId) ? 'new_joiner' : 'existing');
  const typesFor = (employmentId: string) => p.typesOf[groupOf(employmentId)];
  const targets = planned.plan.targets.filter((id) => typesFor(id).length > 0);
  due.selected = targets.length;
  if (targets.length === 0) return due;
  const started = await pairsWithNextCycleStarted(ctx, { employmentIds: targets, leaveTypeIds: planned.plan.earnedAnnualTypeIds, asOf: p.day, today: p.today });
  const plan = { ...planned.plan, targets, nextYearStarted: [...started] };

  /** Both engines, asked without writing, exactly as a preview asks them. */
  const ask = async (employmentIds: string[]) => {
    await holdClaim(ctx, claim);
    const { rows } = await openLeaveYear(ctx, { year, leaveTypeIds, employmentIds, dryRun: true, prePass: true });
    const handover = leaveGenerationHandover(plan, rows);
    const pairs: EarnedAccrualPair[] = [];
    const forfeits: { employmentId: string; leaveTypeId: string }[] = [];
    for (const call of handover.calls) {
      const answer = await accrueEarnedLeave(ctx, { asOf: call.asOf, leaveTypeIds: call.leaveTypeIds, employmentIds: call.employmentIds, dryRun: true, prePass: true });
      pairs.push(...answer.pairs);
      forfeits.push(...(answer.forfeitPairs ?? []));
    }
    return { rows, pairs, forfeits, handed: new Set(handover.handedLines.map(keyOf)) };
  };
  let splits = SPLIT_READS;
  const answers: Awaited<ReturnType<typeof ask>>[] = [];
  const askAll = async (employmentIds: string[]): Promise<void> => {
    try {
      answers.push(await patiently(() => ask(employmentIds)));
    } catch (error) {
      if (error instanceof ClaimLost || splits <= 0) throw error;
      if (employmentIds.length === 1) {
        // Nobody can say what is due to them, so they fail for every leave type they are asked for.
        for (const leaveTypeId of typesFor(employmentIds[0])) fail(state, { employmentId: employmentIds[0], leaveTypeId }, error);
        return;
      }
      splits -= 2;
      const half = Math.ceil(employmentIds.length / 2);
      await askAll(employmentIds.slice(0, half));
      await askAll(employmentIds.slice(half));
    }
  };
  await askAll(targets);

  /** Daily Accrual days that stay where they are: earned after the last day of service, or not to be added before the month end. */
  const waiting = (a: (typeof answers)[number]): Set<string> => {
    const cut = new Set(a.forfeits.map(keyOf));
    return new Set([...a.pairs.filter((x) => x.days > 0), ...a.forfeits].filter((x) => {
      if (!p.daily.has(x.leaveTypeId)) return false;
      const key = keyOf(x), lastDay = lastDays.get(x.employmentId);
      if (lastDay !== undefined && lastDay < p.day) return true;
      if (p.waits === null || cut.has(key) || lastDay === p.day || p.waits.firstRunOf.has(x.leaveTypeId) || firstYearAtOnce(x)) return false;
      return !p.waits.failedBefore.has(key) || state.madeUp.has(key);
    }).map(keyOf));
  };
  const left = answers.map(waiting);
  // Some pairs are left alone: their next leave year has started, their year end failed a moment ago, it is not their year end, the
  // leave type did not cover their group on that day, or their days wait.
  due.pairByPair = p.wholeMonth !== undefined || started.size > 0 || state.failures.size > 0 || left.some((keys) => keys.size > 0);
  for (const [at, a] of answers.entries()) {
    due.rows.push(...a.rows);
    // A year that has ended is not opened here: only its last day of earning is added.
    if (!p.wholeMonth) for (const r of a.rows) if (r.outcome === 'granted' && !state.failures.has(keyOf(r))) due.opening.add(keyOf(r));
    const endsToday = new Set(a.pairs.filter((x) => x.cycleEnd === p.day).map(keyOf));
    const isMadeUp = (key: string): boolean => {
      const { employmentId, leaveTypeId } = pairOf(key);
      return typesFor(employmentId).includes(leaveTypeId) && (p.wholeMonth![groupOf(employmentId)].includes(leaveTypeId) || endsToday.has(key));
    };
    const wanted = (key: string) => !state.failures.has(key) && !left[at].has(key) && (!due.pairByPair || a.handed.has(key)) && (!p.wholeMonth || isMadeUp(key));
    for (const x of a.pairs) {
      if (a.handed.has(keyOf(x))) due.reached.add(keyOf(x));
      if (x.days > 0 && wanted(keyOf(x))) due.accrual.add(keyOf(x));
    }
    for (const x of a.forfeits) if (wanted(keyOf(x))) due.accrual.add(keyOf(x));
  }
  // The engines refuse an employee whose record HR still has to review, and with them the whole batch.
  await leaveOutReviewed(state, due.opening, `${year}-01-01`);
  await leaveOutReviewed(state, due.accrual, p.day);
  return due;
}

async function leaveOutReviewed(state: RunState, due: Set<string>, asOf: string): Promise<void> {
  if (due.size === 0) return;
  const ids = [...new Set([...due].map((key) => pairOf(key).employmentId))];
  const review = new Set(await withTenant(state.ctx, (tx) => informationLeaveReviewEmploymentIdsTx(tx, asOf, ids)));
  for (const key of due) {
    if (!review.has(pairOf(key).employmentId)) continue;
    due.delete(key);
    state.failures.set(key, 'information_correction');
  }
}

/** Among these employees, the New Joiners on `day`: who joined on 1 January of its year or later. The others are Existing Employees (D3).
 *  And the last day of service of whoever has one up to `day`. */
async function readGroupsOf(ctx: SessionContext, employmentIds: string[], day: string): Promise<{ joiners: Set<string>; lastDays: Map<string, string> }> {
  const found = employmentIds.length === 0 ? [] : await withTenant(ctx, (tx) =>
    tx.select({ id: employment.id, hiredOn: employment.hiredOn, lastDay: employment.terminatedOn }).from(employment)
      .where(sql`${employment.id} = any(${uuidArrayParam(employmentIds)}) and (${employment.hiredOn} >= ${newJoinersFrom(day)} or ${employment.terminatedOn} <= ${day})`));
  return {
    joiners: new Set(found.filter((e) => e.hiredOn >= newJoinersFrom(day)).map((e) => e.id)),
    lastDays: new Map(found.flatMap((e) => (e.lastDay !== null && e.lastDay <= day ? [[e.id, e.lastDay] as const] : []))),
  };
}

/**
 * Daily Accrual for whoever left before the run's date and has no leave up to their last day yet: HR recorded the last day late, or
 * that night was missed. Asked as of that day, which is as far as they earned. Only last days since the schedule was turned on: whoever
 * left before gets from it what Generate Entitlement gives them. After the first run only the weeks before the last one are looked at.
 */
async function readLeavers(state: RunState, types: readonly ScheduledType[], past: PastRuns): Promise<Pick<DueQuestion, 'day' | 'typesOf' | 'employmentIds'>[]> {
  const { ctx, claim } = state;
  if (types.length === 0) return [];
  const { day } = claim.slot, thisYear = newJoinersFrom(day);
  /** The first last day of service this run looks at, for a group; null where the schedule is off for it. */
  const lookedAtFrom = (type: ScheduledType, group: GenerationEmployeeGroup): string | null => {
    const since = type.since[group], before = past.firstRunOf.has(type.id) ? null : (past.last.get(type.id)?.own.finished ?? null);
    if (since === null) return null;
    return before === null ? dayOf(since) : later(dayOf(since), addCalendarDays(dayOf(before), -LOOK_BACK_DAYS));
  };
  const earliest = types.flatMap((t) => [lookedAtFrom(t, 'existing'), lookedAtFrom(t, 'new_joiner')]).filter((from) => from !== null).sort()[0];
  if (earliest === undefined) return [];
  const found = await withTenant(ctx, (tx) => tx.execute<{ id: string; hired_on: string; last_day: string; leave_type_id: string }>(sql`select e.id, e.hired_on::text as hired_on, e.terminated_on::text as last_day, t.id as leave_type_id
    from employment e cross join unnest(${uuidArrayParam(types.map((t) => t.id))}) as t(id)
    where e.tenant_id = ${ctx.tenantId}::uuid and e.terminated_on < ${day}::date and e.terminated_on >= ${earliest}::date
      and not exists (select 1 from leave_ledger l where l.tenant_id = e.tenant_id and l.employment_id = e.id and l.leave_type_id = t.id and l.entry_type = 'accrual' and l.effective_on >= e.terminated_on)
    order by e.terminated_on, e.id`));
  const typeOf = new Map(types.map((t) => [t.id, t]));
  const byDay = new Map<string, { typesOf: ByGroup<Set<string>>; employmentIds: Set<string> }>();
  for (const e of found) {
    const type = typeOf.get(e.leave_type_id)!;
    const group = employeeGroupOf(e.hired_on, e.last_day), from = lookedAtFrom(type, group);
    // This year's by their own group's run. Last year's by the run that makes up their year end.
    if (from === null || e.last_day < from || !(e.last_day >= thisYear ? group === claim.group : speaksForLastYear(type, claim))) continue;
    const at = byDay.get(e.last_day) ?? { typesOf: { existing: new Set(), new_joiner: new Set() }, employmentIds: new Set() };
    at.typesOf[group].add(type.id);
    at.employmentIds.add(e.id);
    byDay.set(e.last_day, at);
  }
  return [...byDay].map(([lastDay, at]) => ({ day: lastDay, typesOf: { existing: [...at.typesOf.existing], new_joiner: [...at.typesOf.new_joiner] }, employmentIds: [...at.employmentIds] }));
}

// ── The writes: five employees at a time ─────────────────────────────────────────────────────────────────────────────────────

/** One engine call for some employees and leave types, inside the batch's transaction. */
type EngineCall = (tx: Tx, employmentIds: string[], leaveTypeIds: string[]) => Promise<unknown>;

async function writeYearOpening(state: RunState, year: number, due: Due): Promise<void> {
  await writeAll(state, due.opening, (tx, employmentIds, leaveTypeIds) =>
    openLeaveYear(state.ctx, { year, leaveTypeIds, employmentIds, generationRunId: state.claim.id }, { tx, onSummary: noSummary }));
}

async function writeAccrual(state: RunState, asOf: string, due: Due): Promise<void> {
  const write: EngineCall = (tx, employmentIds, leaveTypeIds) =>
    accrueEarnedLeave(state.ctx, { asOf, leaveTypeIds, employmentIds, generationRunId: state.claim.id }, { tx, onSummary: noSummary });
  if (!due.pairByPair) return writeAll(state, due.accrual, write);
  const types = [...new Set([...due.accrual].map((key) => pairOf(key).leaveTypeId))].sort();
  for (const id of types) await writeAll(state, new Set([...due.accrual].filter((key) => pairOf(key).leaveTypeId === id)), write);
}
/** The first part year of an Anniversary to Calendar type is given whole, not day by day. */
const firstYearAtOnce = (x: Pick<EarnedAccrualPair, 'employmentId' | 'working'>): boolean => x.working?.firstYearAtOnce === true;
/** The run appends one event of its own, with the counts. */
const noSummary = (): void => undefined;

/** Every due pair, five employees to a transaction. `call` answers for its employees times its leave types; a pair with nothing due
 *  adds nothing. */
async function writeAll(state: RunState, due: ReadonlySet<string>, call: EngineCall): Promise<void> {
  // ⚠️ The year opening reads an empty list as everyone.
  if (due.size === 0) return;
  const typesOf = new Map<string, string[]>();
  for (const key of due) {
    const { employmentId, leaveTypeId } = pairOf(key);
    typesOf.set(employmentId, [...(typesOf.get(employmentId) ?? []), leaveTypeId]);
  }
  const allTypes = [...new Set([...typesOf.values()].flat())].sort();
  for (const batch of batchesOf([...typesOf.keys()].sort())) {
    const refusal = state.refusal ?? (await write(state, call, batch, allTypes));
    if (refusal === null) continue;
    for (const employmentId of batch) await writeOne(state, call, employmentId, typesOf.get(employmentId)!, refusal);
  }
}

/** One employee of a batch that was refused: alone, then each leave type alone. What is still refused is recorded. */
async function writeOne(state: RunState, call: EngineCall, employmentId: string, leaveTypeIds: string[], refusal: unknown): Promise<void> {
  const alone = state.refusal ?? (await write(state, call, [employmentId], leaveTypeIds));
  if (alone === null) return;
  let written = false;
  for (const leaveTypeId of leaveTypeIds) {
    const error = state.refusal ?? (leaveTypeIds.length === 1 ? alone : await write(state, call, [employmentId], [leaveTypeId]));
    if (error === null) written = true;
    else fail(state, { employmentId, leaveTypeId }, error);
  }
  if (written) return;
  state.refusedInARow += 1;
  if (!state.written && state.refusedInARow >= GIVE_UP_AFTER) state.refusal ??= refusal;
}

/** One transaction of the run. The error that refused it, or null. */
async function write(state: RunState, call: EngineCall, employmentIds: string[], leaveTypeIds: string[]): Promise<unknown> {
  try {
    await patiently(() => withTenant(state.ctx, async (tx) => {
      await tx.execute(sql`select set_config('application_name', 'aihr-bulk:leave_schedule:batch', true)`);
      await holdClaimTx(tx, state.claim);
      await call(tx, employmentIds, leaveTypeIds);
    }));
    state.written = true;
    return null;
  } catch (error) {
    if (error instanceof ClaimLost) throw error;
    return error ?? new Error('Refused without a reason.');
  }
}

/** A temporary refusal is waited out, as the bulk jobs do. */
async function patiently<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= TRANSIENT_RETRIES || !isTransientBulkJobError(error)) throw error;
      await sleep(Math.min(2000, 50 * 2 ** Math.min(attempt, 6)));
    }
  }
}

function fail(state: RunState, pair: { employmentId: string; leaveTypeId: string }, error: unknown): void {
  if (state.failures.has(keyOf(pair))) return;
  state.failures.set(keyOf(pair), generationFailureReasonOf(error));
  if (state.logged < LOGGED_FAILURES) logGenerationFailure(state.claim.id, error);
  state.logged += 1;
}

// ── The record ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The end of a run, in one transaction: what the ledger got from it, a line for each failure, the counts and one event. */
async function recordEnd(state: RunState, types: readonly ScheduledType[], stopped: unknown): Promise<ScheduledRunResult> {
  const { ctx, claim, failures } = state;
  return withTenant(ctx, async (tx) => {
    await holdClaimTx(tx, claim);
    // The ledger says what was added, also by the batches a crashed worker had committed.
    const ledger = await tx.execute<{ employment_id: string; leave_type_id: string; days: number; cuts: number }>(sql`select employment_id, leave_type_id,
        coalesce(sum(days) filter (where entry_type = 'accrual' and days > 0), 0)::float8 as days, count(*) filter (where entry_type = 'adjustment')::int as cuts
      from leave_ledger where tenant_id = ${ctx.tenantId}::uuid and generation_run_id = ${claim.id}::uuid group by employment_id, leave_type_id`);
    const added = new Map<string, number>();
    let forfeits = 0;
    for (const l of ledger) {
      if (l.days > 0) added.set(keyOf({ employmentId: l.employment_id, leaveTypeId: l.leave_type_id }), l.days);
      forfeits += l.cuts;
    }
    const lines = new Map(state.rows.map((r) => [keyOf(r), r]));
    const pairs = [...new Set([...lines.keys(), ...added.keys(), ...failures.keys()])].map((key): GenerationPairResult => {
      if (failures.has(key)) return { ...pairOf(key), result: 'failed' };
      const line = lines.get(key);
      if (added.has(key) || !line) return { ...pairOf(key), result: 'added', days: added.get(key) ?? 0 };
      return generationLinePasses({ outcome: line.outcome, earnedAccrual: state.reached.has(key) ? 'up_to_date' : null })
        ? { ...pairOf(key), result: 'up_to_date' }
        : { ...pairOf(key), result: 'not_granted', reason: notGrantedCode(line) };
    });
    const { counts, totals, processed } = countGenerationPairs(pairs);
    // fed8129b — the four counts of employees, by the same rule as a manual run's.
    const people = countPeople(generationPairStatuses(pairs).values());
    // 470dbc9d — and the results, by the same rule as well. Nobody was chosen, so an employee in no table is not somebody it failed for.
    const cameTo = new Map<string, string[]>();
    for (const p of pairs) {
      const verdict = p.result === 'failed' ? failures.get(keyOf(p))! : p.result === 'not_granted' ? (lines.get(keyOf(p))?.noEntitlementReason?.kind ?? p.reason!) : p.result;
      cameTo.set(p.employmentId, [...(cameTo.get(p.employmentId) ?? []), verdict]);
    }
    const choice = generationRunChoice({ automatic: true, targetMode: 'criteria', leaveTypes: types.length });
    const results = countResults([...cameTo.values()].map((verdicts) => resultCountOf(verdicts, choice)));
    const error = stopped !== null || counts.failed > 0;
    const status = generationRunStatus({ processed, error });
    const failureReason = stopped === null ? null : generationFailureReasonOf(stopped);
    const methodOf = new Map(types.map((t) => [t.id, isEarnedMethod(t.accrualMethod) ? t.accrualMethod : UP_FRONT_METHOD]));
    const failed = [...failures];
    for (let at = 0; at < failed.length; at += 1000) {
      await tx.insert(leaveGenerationRunItem).values(failed.slice(at, at + 1000).map(([key, reason]) => ({
        tenantId: ctx.tenantId, runId: claim.id, ...pairOf(key), outcome: 'failed', earningMethod: methodOf.get(pairOf(key).leaveTypeId) ?? null, failureReason: reason,
      })));
    }
    // The month Monthly Accrual was brought up to, when a leave type of the run builds up over the year.
    const untilMonth = types.some((t) => t.earns) ? Number(claim.slot.day.slice(5, 7)) : null;
    const leaveYear = Number(claim.slot.day.slice(0, 4));
    await tx
      .update(leaveGenerationRun)
      .set({
        status,
        failureReason,
        untilMonth,
        finishedAt: sql`now()`,
        // A last day made up may be of somebody who is not in the group today, so there are never fewer selected than processed.
        employeesSelected: Math.max(state.selected, employeesProcessed(counts)),
        employeesPassed: counts.successful,
        employeesFailed: counts.notGranted,
        employeesErrored: counts.failed,
        granted: added.size,
        skipped: pairs.length - added.size,
        forfeits,
        summary: pairs.length > 0 || stopped === null ? { ...totals, people: { ...people, results } } : null,
      })
      .where(eq(leaveGenerationRun.id, claim.id));
    // Counts and codes only: the audit log is never rewritten, so no name goes into it.
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-generation-run',
      aggregateId: claim.id,
      eventType: 'leave.generation.scheduled',
      actor: actorOf(ctx),
      payload: {
        date: claim.slot.day, slotAt: claim.slot.at.toISOString(), employeeGroup: claim.group, leaveYear, ...(untilMonth ? { untilMonth } : {}), leaveTypeIds: claim.leaveTypeIds,
        status, ...(failureReason ? { failureReason } : {}), processed: employeesProcessed(counts), ...counts, forfeits,
      },
    });
    const employeesAdded = new Set([...added.keys()].map((key) => pairOf(key).employmentId)).size;
    return { tenantId: ctx.tenantId, runId: claim.id, status, added: employeesAdded, failed: counts.failed };
  });
}
