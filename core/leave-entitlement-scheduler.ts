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
  employeesProcessed,
  generationRunStatus,
  type GenerationEmployeeGroup,
  type GenerationFailureReason,
  type GenerationPairResult,
  type GenerationRunStatus,
} from '../lib/leave-generation-status';
import { SCHEDULER_CHECK_MINUTES, latestSlot, newJoinersFrom, slotOn, type ScheduleSlot } from '../lib/leave-schedule';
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

/** A running record nobody has touched for this long was left by a crash. A batch takes well under a second. */
export const CLAIM_STALE_MINUTES = 10;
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
  written: boolean;
  /** Employees refused while nobody has been written at all. At `GIVE_UP_AFTER`, `refusal` answers for everyone who is left. */
  refusedInARow: number;
  refusal: unknown;
  logged: number;
};

/** Runs a claimed slot to its end and records it. Null when another worker holds it now. */
async function runClaimed(ctx: SessionContext, claim: RunClaim, today: string): Promise<ScheduledRunResult | null> {
  const state: RunState = { ctx, claim, selected: 0, rows: [], reached: new Set(), failures: new Map(), written: false, refusedInARow: 0, refusal: null, logged: 0 };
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

/** `since`: from when each employee group is on without a break; null for one that is off. */
type ScheduledType = { id: string; accrualMethod: string | null; yearCycleOverride: string | null; earns: boolean; since: ByGroup<string | null> };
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
    return types.map((t) => ({ id: t.id, accrualMethod: t.accrualMethod, yearCycleOverride: t.yearCycleOverride, earns: earnsOverYear(t), since: since.get(t.id)! }));
  });
}

/** The leave years that ended since the last complete run, then the run's own date. */
async function runDates(state: RunState, types: readonly ScheduledType[], today: string): Promise<void> {
  const { claim } = state;
  const all = types.map((t) => t.id);
  for (const { day, typesOf } of await missedYearEnds(state, types.filter((t) => t.earns))) {
    await writeAccrual(state, day, await readDue(state, { day, typesOf, today, yearEndOnly: true }));
  }
  const due = await readDue(state, { day: claim.slot.day, typesOf: { existing: [], new_joiner: [], [claim.group]: all }, today, yearEndOnly: false });
  state.selected = due.selected;
  state.rows = due.rows;
  state.reached = due.reached;
  await writeYearOpening(state, Number(claim.slot.day.slice(0, 4)), due);
  await writeAccrual(state, claim.slot.day, due);
}

/** The last day of a leave year, and the leave types it was missed for: for each employee group AS IT WAS ON THAT DAY. */
type YearEnd = { day: string; typesOf: ByGroup<string[]> };

/**
 * The last days of leave years between the last complete run and this one, oldest first, each with the leave types it matters to.
 * 31 December for a calendar leave year; a month end where a leave type or a company uses joining anniversaries. The pairs whose
 * leave year ends on that day are picked by the engine's own answer (`cycleEnd`).
 *
 * WHO WAS COVERED ON THAT DAY (D3). Last year's joiners were New Joiners until 31 December and are Existing Employees now. Their last
 * day is asked of the New Joiners setting: since when it is on, and how its runs went. Runs of this year say nothing about them,
 * except the one that makes such days up: the hour's Existing Employees run, before it opens the new year for the same people, or
 * the New Joiners run where Existing Employees is off. This year's joiners have no leave year that ended yet.
 */
async function missedYearEnds(state: RunState, types: readonly ScheduledType[]): Promise<YearEnd[]> {
  const { ctx, claim } = state;
  const mine = types.filter((t) => (t.since.existing !== null ? 'existing' : 'new_joiner') === claim.group);
  if (mine.length === 0) return [];
  const thisYear = newJoinersFrom(claim.slot.day);
  const { last, cycles } = await withTenant(ctx, async (tx) => {
    const holdsType = (run: SQL) => sql`${run}.tenant_id = ${ctx.tenantId}::uuid and ${run}.execution_type = 'scheduler' and ${run}.leave_type_ids @> jsonb_build_array(t.id::text)`;
    const ended = (statuses: string, held: SQL) => sql`(select ${iso(sql`r.slot_at`)} from leave_generation_run r where ${holdsType(sql`r`)}
      and r.slot_at < ${claim.slot.at.toISOString()}::timestamptz and r.status = any(${statuses}::text[]) and ${held} order by r.slot_at desc limit 1)`;
    const existing = sql`r.employee_group = 'existing'`;
    const lastYearsJoiners = sql`case when r.slot_at < ${slotOn(thisYear, 0).at.toISOString()}::timestamptz then r.employee_group = 'new_joiner'
      else r.employee_group = 'existing' or not exists (select 1 from leave_generation_run e where ${holdsType(sql`e`)} and e.slot_at = r.slot_at and e.employee_group = 'existing') end`;
    const found = await tx.execute<{ id: string; existing_completed: string | null; existing_finished: string | null; joiners_completed: string | null; joiners_finished: string | null }>(sql`select t.id,
        ${ended('{completed}', existing)} as existing_completed, ${ended('{completed,partial,failed}', existing)} as existing_finished,
        ${ended('{completed}', lastYearsJoiners)} as joiners_completed, ${ended('{completed,partial,failed}', lastYearsJoiners)} as joiners_finished
      from unnest(${uuidArrayParam(mine.map((t) => t.id))}) as t(id)`);
    const companies = await tx.selectDistinct({ cycle: company.leaveCycle }).from(company);
    return { last: new Map([...found].map((r) => [r.id, r])), cycles: companies.map((c) => c.cycle) };
  });
  const dayOf = (at: string) => todayInKualaLumpur(new Date(at));
  const out = new Map<string, ByGroup<string[]>>();
  for (const type of mine) {
    const runs = last.get(type.id);
    const byAnniversary = (cycles.length ? cycles : [null]).some((cycle) => resolveLeaveYearCycle(type.yearCycleOverride, cycle) === 'anniversary');
    const missed = (group: GenerationEmployeeGroup, finished: string | null | undefined, completed: string | null | undefined, before: string) => {
      const since = type.since[group];
      if (since === null) return;
      // Up to which day this group's earned leave is complete. A run that ended with a failure completes nothing.
      let covered = addCalendarDays(dayOf(since), -1);
      if (finished) covered = later(covered, addCalendarDays(dayOf(finished), -LOOK_BACK_DAYS));
      if (completed) covered = later(covered, dayOf(completed));
      for (const day of monthEndsBetween(covered, before)) {
        if (!byAnniversary && !day.endsWith('-12-31')) continue;
        const typesOf = out.get(day) ?? { existing: [], new_joiner: [] };
        typesOf[group].push(type.id);
        out.set(day, typesOf);
      }
    };
    missed('existing', runs?.existing_finished, runs?.existing_completed, claim.slot.day);
    missed('new_joiner', runs?.joiners_finished, runs?.joiners_completed, thisYear);
  }
  return [...out].sort(([a], [b]) => a.localeCompare(b)).map(([day, typesOf]) => ({ day, typesOf }));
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

/** `typesOf`: the leave types to look at for the employees who are in each group on `day`. */
async function readDue(state: RunState, p: { day: string; typesOf: ByGroup<string[]>; today: string; yearEndOnly: boolean }): Promise<Due> {
  const { ctx, claim } = state;
  const year = Number(p.day.slice(0, 4));
  const leaveTypeIds = [...new Set([...p.typesOf.existing, ...p.typesOf.new_joiner])];
  const due: Due = { selected: 0, rows: [], reached: new Set(), opening: new Set(), accrual: new Set(), pairByPair: false };
  await holdClaim(ctx, claim);
  const planned = await planLeaveGeneration(ctx, { year, leaveTypeIds, targetMode: 'criteria', criteria: {} }, p.day);
  if (planned.empty) return due;
  const joiners = await joinedInYearOf(ctx, planned.plan.targets, p.day);
  const typesFor = (employmentId: string) => p.typesOf[joiners.has(employmentId) ? 'new_joiner' : 'existing'];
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

  // Some pairs are left alone: their next leave year has started, their year end failed a moment ago, it is not their year end, or
  // the leave type did not cover their group on that day.
  due.pairByPair = p.yearEndOnly || started.size > 0 || state.failures.size > 0;
  for (const a of answers) {
    due.rows.push(...a.rows);
    // A year that has ended is not opened here: only its last day of earning is added.
    if (!p.yearEndOnly) for (const r of a.rows) if (r.outcome === 'granted' && !state.failures.has(keyOf(r))) due.opening.add(keyOf(r));
    const endsToday = new Set(a.pairs.filter((x) => x.cycleEnd === p.day).map(keyOf));
    const wanted = (key: string) => !state.failures.has(key) && (!due.pairByPair || a.handed.has(key)) && (!p.yearEndOnly || (endsToday.has(key) && typesFor(pairOf(key).employmentId).includes(pairOf(key).leaveTypeId)));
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

/** New Joiners on `day` among these employees: who joined on 1 January of its year or later. The others are Existing Employees (D3). */
async function joinedInYearOf(ctx: SessionContext, employmentIds: string[], day: string): Promise<Set<string>> {
  if (employmentIds.length === 0) return new Set();
  const joined = await withTenant(ctx, (tx) =>
    tx.select({ id: employment.id }).from(employment).where(sql`${employment.id} = any(${uuidArrayParam(employmentIds)}) and ${employment.hiredOn} >= ${newJoinersFrom(day)}`));
  return new Set(joined.map((e) => e.id));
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
        summary: pairs.length > 0 || stopped === null ? totals : null,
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
