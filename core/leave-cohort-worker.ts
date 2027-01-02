/** Generate Entitlement and Run Earned Accrual as clients of the shared bulk-job kernel (core/bulk-job-worker.ts).
 * Per-step: one batch of employees per step, the unchanged engine running for that batch inside the chunk
 * transaction (core/leave-cohort-run.ts). Each employee's result is independent, so a refused batch is recorded and
 * the others continue; cancel keeps what was written. The engine's one summary event (and Generate Entitlement's
 * processing log) is written once at the end, under the creator's re-checked authority. */
import {sql} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {withTenant, type SessionContext, type Tx} from '../db/client';
import {isAdmin} from '../lib/authz-model';
import {publicErrorMessage} from '../lib/public-error';
import {accrualDaysOf} from '../lib/leave-generation-days';
import {generationTargetMode, type GenerationFailureReason} from '../lib/leave-generation-status';
import {applyGenerationAccrual, assertInformationLeavePeriodTx, informationLeaveReviewEmploymentIdsTx, readEarnedAccrualRunInputsTx, type EarnedAccrualRunInputs, completeLeaveGeneration, leaveGenerationHandover, openLeaveYear, planLeaveGeneration,
  startGenerationAccrual, type EarnedAccrualResult, type FailedAccrualCall, type LeaveGenerationAccrualCall, type LeaveGenerationPlan, type LeaveGenerationResult, type LeaveYearGrantRow} from '../packs/leave/service';
import {isTransientBulkJobError, type BulkJobHandler, type BulkJobPrepared, type BulkJobRefused, type BulkJobStepOutcome, type BulkJobUnit} from './bulk-job-worker';
import type {BulkJobRow} from './bulk-job';
import {generationFailureReasonOf, LeaveGenerationAccessLost, LeaveGenerationKeptChanging, logGenerationFailure} from './leave-generation-failure';
import {LEAVE_ACCRUAL_JOB_KIND, LEAVE_GENERATION_JOB_KIND, leaveGenerationRequestOf} from './leave-cohort-job';
import {lockAccessConfigurationWriteTx} from './access-configuration-lock';
import {lockLeaveDependencyReadConfigurationTx} from './leave-dependency-lock';
import {discardLeaveStageRows, dropLeaveStageRowsTx, leaveConfigFingerprintTx, leaveRunInputFingerprintsTx, leaveStageConflictsTx, leaveStageFingerprintsTx, lockLeaveStageSubjectsTx,
  releaseLeaveStageTx, settleLeaveStages, useLeaveStageTx} from './leave-stage';
import {appendLeaveCohortSummaryTx, batchesOf, earnedAccrualBatchTx, earnedAccrualRunSummary, leaveCohortEmploymentIdsTx, yearOpenRunSummary,
  type AccrualBatchOutcome, type EarnedAccrualRunInput, type LeaveCohortSummary} from './leave-cohort-run';

/** Engine work per chunk transaction before it commits (one or more batches). */
export const LEAVE_COHORT_CHUNK_BUDGET_MS = Number(process.env.LEAVE_COHORT_CHUNK_BUDGET_MS ?? 100);
/** Batches per chunk transaction at most. One: a chunk then holds the tenant's locks for one batch only. */
export const LEAVE_COHORT_STEPS_PER_CHUNK = Math.max(1, Number(process.env.LEAVE_COHORT_STEPS_PER_CHUNK ?? 1));
/** Consecutive temporary refusals of one batch before it is recorded as not processed (the next run completes it). */
export const LEAVE_COHORT_STEP_RETRIES = 60;
type Batch = {employmentIds: string[]};
const notAdmin = 'Your access changed, so leave processing was stopped. Employees already processed keep their figures.';
const label = (tx: Tx, kind: string, phase: string) => tx.execute(sql`select set_config('application_name',${`aihr-bulk:${kind}:${phase}`},true)`);

/** A whole-run refusal decided before anything is written (the synchronous run refused the same way). */
async function refusal(run: () => Promise<unknown>, onRefused?: (error: unknown) => void): Promise<string | null> {
  try { await run(); return null; }
  catch (error) { if (isTransientBulkJobError(error)) throw error; onRefused?.(error); return publicErrorMessage(error); }
}
const appliedResults = async <R>(tx: Tx, job: BulkJobRow, kind?: string) =>
  (await tx.execute<{result: R}>(sql`select result from bulk_job_step where job_id=${job.id}::uuid and state='applied' ${kind ? sql`and kind=${kind}` : sql``} order by seq`)).map(r => r.result);
/** Employees left unchanged by refused batches, kept on the job for the screen. */
async function failedEmployeesTx(tx: Tx, job: BulkJobRow) {
  const [row] = await tx.execute<{n: number}>(sql`select coalesce(sum(jsonb_array_length(payload->'employmentIds')),0)::int as n from bulk_job_step where job_id=${job.id}::uuid and state='failed' and kind in ('employees','open')`);
  return Number(row?.n ?? 0);
}
/** Exactly once: the work in `write` commits with the job's own marker, under the creator's re-checked authority.
 * In finalize the fence holds the job row's lock and the marker is written through unit.set. After a terminal state
 * (`unit` null) nothing may write the job any more: the kernel calls afterTerminal at most once per job, and the
 * committed marker read here still stops a second write after a finalize that already made it. */
async function onceTx(ctx: SessionContext, job: BulkJobRow, unit: Pick<BulkJobUnit, 'fenceTx' | 'set'> | null, marker: string, write: (tx: Tx) => Promise<void>) {
  await withTenant(ctx, async tx => {
    await label(tx, job.kind, 'finalize');
    if (unit) await unit.fenceTx(tx);
    if (!isAdmin(ctx)) throw new LeaveGenerationAccessLost(notAdmin);
    const [row] = await tx.execute<{done: boolean}>(sql`select coalesce((plan->>${marker})::boolean,false) as done from bulk_job where id=${job.id}::uuid`);
    if (!row || row.done) return;
    await write(tx);
    if (unit) await unit.set(tx, {planMerge: {[marker]: true}});
  });
}

// ── Run Earned Accrual ─────────────────────────────────────────────────────────────────────────────────────────────
type AccrualStepResult = Pick<AccrualBatchOutcome, 'summary' | 'granted' | 'forfeits'>;
async function accrualSummaryOnce(ctx: SessionContext, job: BulkJobRow, unit: Pick<BulkJobUnit, 'fenceTx' | 'set'> | null) {
  await onceTx(ctx, job, unit, 'finalized', async tx => {
    const payload = earnedAccrualRunSummary(await appliedResults<AccrualStepResult>(tx, job), null);
    if (payload) await appendLeaveCohortSummaryTx(tx, ctx, 'leave.earned-accrual.run', payload);
  });
}
/**
 * The run's once-per-run reads (leave types, tables in force, the template resolver for every employee), made once
 * per run in `prepare` (its own READ ONLY snapshot, no transaction or tenant lock held; at 3,000 employees about a
 * second) and reused by every batch while they are still current, instead of again in every batch's lock hold.
 * Before each batch, under the same first locks the engine takes (the tenant's Access lock, which every workforce
 * writer takes too, and the leave configuration shared), one statement re-checks the configuration and the batch's
 * employment and assignment rows against what the reads saw; anything changed and the batch reads for itself. Kept
 * in this worker process: a batch run by another process (after a restart) simply reads for itself. Never built
 * inside a chunk: a second transaction opened while the chunk holds its connection is refused by background
 * admission, and the step would retry for ever.
 */
type AccrualRunCache = {inputs: EarnedAccrualRunInputs; configFp: string; orgFp: Record<string, string>};
const accrualRunInputs = new Map<string, AccrualRunCache>();
async function readAccrualRunInputs(ctx: SessionContext, input: EarnedAccrualRunInput, employmentIds: string[]): Promise<AccrualRunCache> {
  return withTenant(ctx, async read => {
    const fresh = await leaveRunInputFingerprintsTx(read, employmentIds);
    const inputs = await readEarnedAccrualRunInputsTx(read, {asOf: input.asOf, leaveTypeIds: input.leaveTypeIds, employmentIds, periodChecked: true});
    return {inputs, configFp: fresh.configFp, orgFp: fresh.orgFp};
  }, {readOnlySnapshot: true});
}
async function accrualRunInputsTx(tx: Tx, ctx: SessionContext, job: BulkJobRow, batch: string[]): Promise<EarnedAccrualRunInputs | undefined> {
  const held = accrualRunInputs.get(job.id);
  if (!held) return undefined;
  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await lockLeaveDependencyReadConfigurationTx(tx, ctx.tenantId);
  const now = await leaveRunInputFingerprintsTx(tx, batch);
  // The configuration moved: this batch and every later one read for themselves.
  if (held.configFp !== now.configFp) { accrualRunInputs.delete(job.id); return undefined; }
  return batch.every(id => held.orgFp[id] !== undefined && held.orgFp[id] === now.orgFp[id]) ? held.inputs : undefined;
}
export const earnedAccrualJobHandler: BulkJobHandler<Batch> = {
  kind: LEAVE_ACCRUAL_JOB_KIND,
  mode: 'per-step',
  chunkBudgetMs: LEAVE_COHORT_CHUNK_BUDGET_MS,
  maxStepsPerChunk: LEAVE_COHORT_STEPS_PER_CHUNK,
  transientStepLimit: LEAVE_COHORT_STEP_RETRIES,
  stepRef: step => `${step.payload.employmentIds.length}`,
  async prepare(ctx, job) {
    if (!isAdmin(ctx)) return {refused: notAdmin};
    const input = job.input as EarnedAccrualRunInput;
    let ids: string[] = [];
    const refused = await refusal(() => withTenant(ctx, async tx => {
      // The whole-scope check the synchronous run made before writing (information-only corrections).
      await assertInformationLeavePeriodTx(tx, input.asOf, {companyIds: input.companyIds, gradeIds: input.gradeIds});
      ids = await leaveCohortEmploymentIdsTx(tx, input);
    }));
    if (refused) return {refused};
    accrualRunInputs.set(job.id, await readAccrualRunInputs(ctx, input, ids));
    return {steps: batchesOf(ids).map((employmentIds, i) => ({kind: 'employees', rowNum: i + 1, payload: {employmentIds}})), counters: {employees: ids.length, granted: 0, forfeits: 0}, plan: {}};
  },
  async applyStepTx(tx, ctx, job, step) {
    const input = job.input as EarnedAccrualRunInput;
    const preload = await accrualRunInputsTx(tx, ctx, job, step.payload.employmentIds);
    const o = await earnedAccrualBatchTx(tx, ctx, input, step.payload.employmentIds, {preload});
    const result: AccrualStepResult = {summary: o.summary, granted: o.granted, forfeits: o.forfeits};
    return {result, counters: {granted: o.granted, forfeits: o.forfeits}};
  },
  async finalize(ctx, job, unit) {
    accrualRunInputs.delete(job.id);
    await accrualSummaryOnce(ctx, job, unit);
    // The counter write and the read of the run's totals, as the creator on the lease (no owner finalize here).
    const {failedEmployees, counters} = await withTenant(ctx, async tx => {
      await unit.fenceTx(tx);
      const n = await failedEmployeesTx(tx, job);
      await unit.set(tx, {countersMerge: {failedEmployees: n}});
      const [row] = await tx.execute<{counters: Record<string, number>}>(sql`select counters from bulk_job where id=${job.id}::uuid`);
      return {failedEmployees: n, counters: row.counters};
    });
    return {result: {granted: Number(counters.granted ?? 0), forfeits: Number(counters.forfeits ?? 0)}, counters: {failedEmployees}};
  },
  /** Stopped or failed after some batches: their summary event is still written once (best effort). */
  async afterTerminal(ctx, job) {
    accrualRunInputs.delete(job.id);
    if (!ctx || job.state === 'completed' || !Number(job.steps_done) || !isAdmin(ctx)) return;
    await accrualSummaryOnce(ctx, job, null);
  },
};

// ── Generate Entitlement ───────────────────────────────────────────────────────────────────────────────────────────
// All-or-nothing, as the synchronous run was: its year-open was one transaction and its earned leave part a
// second one, and a failure in either wrote nothing of that part. Here every batch writes STAGED rows
// (core/leave-stage.ts): the year-open's under one stage, the earned part's under another, both visible to the
// job's own transactions only. A year-open batch that is refused stops the job and discards both stages (the old
// run threw before writing). An earned batch that is refused marks the earned part failed: the remaining earned
// batches are skipped and, at release, its stage is dropped while the year-open is released, so the entitlement
// stays and the earned part reads as not run, exactly as the old run reported it. Release is one short transaction
// under every selected employee's lock that first re-checks what each batch read; a changed employee is computed
// again before release is tried again. The two summary events are written in the release transaction, with the rows.
// 790f6fbc — a run until a month has a second earned part (`accrue_month`, its own stage) for the leave types the month
// applies to, worked out as at that month. The two parts have different leave types and stand or fall alone: a refused
// batch drops its own part's stage only. A run without a month, and a job prepared before this, has the one part it had.
type GenerationStage = {open: string; accrue: string; accrueMonth?: string};
type AccrualPart = {part: LeaveGenerationAccrualCall['part']; kind: 'accrue' | 'accrue_month'; stage: string};
const accrualPartsOf = (s: GenerationStage): AccrualPart[] => [{part: 'rest', kind: 'accrue', stage: s.accrue},
  ...(s.accrueMonth ? [{part: 'monthly', kind: 'accrue_month', stage: s.accrueMonth} as const] : [])];
type GenerationStoredPlan = {generation?: LeaveGenerationPlan; empty?: LeaveGenerationResult; finalized?: boolean;
  stage?: GenerationStage; released?: boolean; settled?: boolean; restage?: number[]; releaseAttempts?: number;
  /** a90db304 — why the job failed, as the run's record keeps it. */
  failure?: GenerationFailureReason};
type OpenStepResult = {rows: LeaveYearGrantRow[]; summary: LeaveCohortSummary | null; granted: number; skipped: number; forfeits: number;
  /** fed8129b — the employees of the batch who need a review first, so the engine was not asked for them. */
  review?: string[];
  /** What the batch read (core/leave-stage.ts), compared at release. */
  fp?: Record<string, string>; configFp?: string};
/** ea0042b0 — `others`: the engine's summaries for the last days of service in this batch, beside the one for the call's own day. */
type GenerationAccrualOutcome = AccrualBatchOutcome & {others?: LeaveCohortSummary[]};
type AccrueStepResult = {skip: true; error?: undefined} | {skip?: undefined; error: string; reason?: GenerationFailureReason} | (GenerationAccrualOutcome & {skip?: undefined; error?: undefined});
const isAccrued = (r: AccrueStepResult): r is GenerationAccrualOutcome & {skip?: undefined; error?: undefined} => !r.skip && !r.error;
const generationPlanOf = (job: BulkJobRow) => (job.plan ?? {}) as GenerationStoredPlan;
/** Release attempts before the job gives up because the selected employees keep changing (then nothing is kept). */
export const LEAVE_STAGE_RELEASE_ATTEMPTS = 40;
const stagesOf = (s: GenerationStage) => [s.open, ...accrualPartsOf(s).map(p => p.stage)];

/** Every year-open line written so far, in step order (the accrual hand-over reads the whole run's lines). */
async function openRowsTx(tx: Tx, job: BulkJobRow, cache?: Map<string, unknown>) {
  const cached = cache?.get('openRows') as OpenStepResult[] | undefined;
  if (cached) return cached;
  const rows = await appliedResults<OpenStepResult>(tx, job, 'open');
  cache?.set('openRows', rows);
  return rows;
}
/** Whether an earned batch of this part was refused (the part then fails as a whole, as its one accrual call did). */
async function accrualFailedTx(tx: Tx, job: BulkJobRow, kind: AccrualPart['kind']) {
  const [row] = await tx.execute<{failed: boolean}>(sql`select exists(select 1 from bulk_job_step where job_id=${job.id}::uuid and kind=${kind} and result ? 'error') as failed`);
  return Boolean(row?.failed);
}
const handoverKey = ({calls}: Pick<ReturnType<typeof leaveGenerationHandover>, 'calls'>) => JSON.stringify(calls.map(call => [call.part, call.asOf, [...call.leaveTypeIds].sort()]));

/**
 * fed8129b — THE EMPLOYEES THE RUN LEAVES OUT: a correction of their record waits for HR's review, by the engine's own predicate
 * and for the year it opens. Read under the batch's own locks, which every writer of such a correction takes, so the engine that
 * runs next sees the same answer and its guard, which stays, has nobody to refuse.
 */
async function reviewOfTx(tx: Tx, ctx: SessionContext, plan: LeaveGenerationPlan, employmentIds: string[]): Promise<string[]> {
  await lockLeaveStageSubjectsTx(tx, ctx, employmentIds);
  return informationLeaveReviewEmploymentIdsTx(tx, plan.asOf, employmentIds);
}

/** One year-open batch, staged, with what it read. Its rows carry the job's id, which is also the id of the run's record. */
async function openBatchTx(tx: Tx, ctx: SessionContext, job: BulkJobRow, plan: LeaveGenerationPlan, stage: GenerationStage, employmentIds: string[]): Promise<OpenStepResult> {
  await useLeaveStageTx(tx, stage.open, stagesOf(stage));
  let summary: LeaveCohortSummary | null = null;
  const review = await reviewOfTx(tx, ctx, plan, employmentIds);
  const process = employmentIds.filter(id => !review.includes(id));
  // An EMPTY list means EVERYONE to the engine: a batch in which everybody needs review never asks it.
  const res = process.length
    ? await openLeaveYear(ctx, {year: plan.year, leaveTypeIds: plan.leaveTypeIds, employmentIds: process, generationRunId: job.id}, {tx, onSummary: p => { summary = p; }})
    : {rows: [], granted: 0, skipped: 0, forfeits: 0};
  const fp = await leaveStageFingerprintsTx(tx, employmentIds, stagesOf(stage));
  return {rows: res.rows, summary, granted: res.granted, skipped: res.skipped, forfeits: res.forfeits, ...(review.length ? {review} : {}), fp, configFp: await leaveConfigFingerprintTx(tx)};
}
/** ea0042b0 — one batch's outcome over the days it was asked for. One day, which is every batch without somebody who joined and left in
 *  the year, is that day's outcome as it is. */
function accrualOfDays([first, ...rest]: AccrualBatchOutcome[]): GenerationAccrualOutcome {
  if (!rest.length) return first;
  const all = [first, ...rest];
  return {summary: first.summary, others: rest.flatMap(o => o.summary ? [o.summary] : []), granted: all.reduce((n, o) => n + o.granted, 0), forfeits: all.reduce((n, o) => n + o.forfeits, 0),
    pairs: all.flatMap(o => o.pairs), typeNames: [...new Map(all.flatMap(o => o.typeNames)).entries()]};
}
/** One earned batch of one part, staged: the batch's own handed employees across the part's handed leave types. A
 * refusal is returned (its writes rolled back by the savepoint), never thrown: it fails that earned part only. */
async function accrueBatchTx(tx: Tx, ctx: SessionContext, job: BulkJobRow, plan: LeaveGenerationPlan, stage: GenerationStage, part: AccrualPart, opens: OpenStepResult[], batch: string[]): Promise<AccrueStepResult> {
  // The hand-over is decided on the WHOLE run's year-open lines, as in the synchronous run.
  const call = leaveGenerationHandover(plan, opens.flatMap(o => o.rows)).calls.find(c => c.part === part.part);
  const mine = new Set(batch);
  const handed = call?.employmentIds.filter(id => mine.has(id)) ?? [];
  if (!call || !handed.length) return {skip: true};
  // Somebody corrected since their year was opened gets nothing more here; the release finds them and computes the batch again.
  const review = await reviewOfTx(tx, ctx, plan, handed);
  const employmentIds = handed.filter(id => !review.includes(id));
  if (!employmentIds.length) return {skip: true};
  await useLeaveStageTx(tx, part.stage, stagesOf(stage));
  try {
    return await tx.transaction(async savepoint => {
      const days: AccrualBatchOutcome[] = [];
      for (const day of accrualDaysOf(call, employmentIds)) days.push(await earnedAccrualBatchTx(savepoint, ctx, {asOf: day.asOf}, day.employmentIds, {leaveTypeIds: call.leaveTypeIds, generationRunId: job.id}));
      return accrualOfDays(days);
    });
  } catch (error) {
    if (isTransientBulkJobError(error)) throw error;
    // As in the synchronous run, a failed earned part is reported and never undoes the entitlement.
    logGenerationFailure(job.id, error);
    return {error: (error as Error).message || 'Earned accrual failed.', reason: generationFailureReasonOf(error)};
  }
}
const stepRowsTx = async <R>(tx: Tx, job: BulkJobRow, kind: string) =>
  [...await tx.execute<{seq: number; payload: Batch; result: R}>(sql`select seq,payload,result from bulk_job_step where job_id=${job.id}::uuid and kind=${kind} order by seq`)];
/** A plan merge through the kernel (sealed), in a transaction the caller has fenced. */
const setPlanTx = (tx: Tx, unit: Pick<BulkJobUnit, 'set'>, patch: Partial<GenerationStoredPlan>) => unit.set(tx, {planMerge: {...patch}});

/** One changed batch computed again: its staged rows dropped, its year-open and earned part re-run. */
async function restageUnit(ctx: SessionContext, job: BulkJobRow, unit: BulkJobUnit, seq: number) {
  const stored = generationPlanOf(job), plan = stored.generation!, stage = stored.stage!;
  await withTenant(ctx, async tx => {
    await label(tx, job.kind, 'restage');
    await unit.fenceTx(tx);
    if (!isAdmin(ctx)) throw new LeaveGenerationAccessLost(notAdmin);
    await useLeaveStageTx(tx, null, stagesOf(stage));
    const opens = await stepRowsTx<OpenStepResult>(tx, job, 'open');
    const index = opens.findIndex(o => o.seq === seq);
    const batch = opens[index].payload.employmentIds;
    const before = handoverKey(leaveGenerationHandover(plan, opens.flatMap(o => o.result.rows)));
    await dropLeaveStageRowsTx(tx, stagesOf(stage), batch);
    const fresh = await openBatchTx(tx, ctx, job, plan, stage, batch);
    await unit.step(tx, seq, {result: fresh});
    opens[index] = {...opens[index], result: fresh};
    const results = opens.map(o => o.result);
    let restage = (stored.restage ?? []).filter(s => s !== seq);
    if (handoverKey(leaveGenerationHandover(plan, results.flatMap(r => r.rows))) !== before) {
      // The run's handed leave types moved, which changes every earned batch: compute them all again.
      restage = opens.map(o => o.seq).filter(s => s !== seq);
    }
    // Each part's steps follow the year-open's, in the same order of batches (see `prepare`).
    for (const [i, part] of accrualPartsOf(stage).entries()) {
      if (await accrualFailedTx(tx, job, part.kind)) continue;
      const acc = await accrueBatchTx(tx, ctx, job, plan, stage, part, results, batch);
      await unit.step(tx, opens.length * (i + 1) + index, {result: acc});
    }
    await setPlanTx(tx, unit, {restage});
  });
}

/** The release: every selected employee's lock, the re-check, then the stages and their summary events at once. */
async function releaseUnit(ctx: SessionContext, job: BulkJobRow, unit: BulkJobUnit) {
  const stored = generationPlanOf(job), plan = stored.generation!, stage = stored.stage!;
  const started = performance.now();
  await withTenant(ctx, async tx => {
    await label(tx, job.kind, 'release');
    await unit.fenceTx(tx);
    if (!isAdmin(ctx)) throw new LeaveGenerationAccessLost(notAdmin);
    await useLeaveStageTx(tx, null, stagesOf(stage));
    await lockLeaveStageSubjectsTx(tx, ctx, plan.targets);
    const opens = await stepRowsTx<OpenStepResult>(tx, job, 'open');
    const configFp = await leaveConfigFingerprintTx(tx);
    const expected: Record<string, string> = {};
    for (const o of opens) Object.assign(expected, o.result.fp ?? {});
    const changed = new Set(await leaveStageConflictsTx(tx, expected, stagesOf(stage)));
    // fed8129b — somebody whose record was corrected since their batch ran is left out, not granted: the batch is computed again.
    const review = new Set(await informationLeaveReviewEmploymentIdsTx(tx, plan.asOf, plan.targets));
    const reviewed = (o: (typeof opens)[number]) => { const then = new Set(o.result.review); return o.payload.employmentIds.some(id => review.has(id) !== then.has(id)); };
    const restage = opens.filter(o => o.result.configFp !== configFp || o.payload.employmentIds.some(id => changed.has(id)) || reviewed(o)).map(o => o.seq);
    if (restage.length) {
      const attempts = (stored.releaseAttempts ?? 0) + 1;
      if (attempts > LEAVE_STAGE_RELEASE_ATTEMPTS) throw new LeaveGenerationKeptChanging('Leave generation was stopped because the selected employees kept changing while it ran. Nothing was changed; run it again.');
      await setPlanTx(tx, unit, {restage, releaseAttempts: attempts});
      return;
    }
    const written: AccrualPart[] = [];
    for (const part of accrualPartsOf(stage)) {
      if (await accrualFailedTx(tx, job, part.kind)) await dropLeaveStageRowsTx(tx, [part.stage]);
      else written.push(part);
    }
    await releaseLeaveStageTx(tx, job.id, stage.open);
    for (const part of written) await releaseLeaveStageTx(tx, job.id, part.stage);
    const results = opens.map(o => o.result);
    const yearOpen = yearOpenRunSummary(results.map(o => o.summary));
    if (yearOpen) await appendLeaveCohortSummaryTx(tx, ctx, 'leave-year.opened', yearOpen);
    const handover = leaveGenerationHandover(plan, results.flatMap(o => o.rows));
    for (const part of written) {
      const call = handover.calls.find(c => c.part === part.part);
      const accrues = (await appliedResults<AccrueStepResult>(tx, job, part.kind)).filter(isAccrued);
      // ea0042b0 — one event for each day the part was worked out for, as the direct run leaves: one, unless somebody who left was picked.
      const summaries = accrues.flatMap(o => [o.summary, ...(o.others ?? [])].map(summary => ({summary})));
      for (const day of call ? accrualDaysOf(call) : []) {
        const accrual = earnedAccrualRunSummary(summaries.filter(({summary}) => summary?.asOf === day.asOf), day.employmentIds);
        if (accrual) await appendLeaveCohortSummaryTx(tx, ctx, 'leave.earned-accrual.run', accrual);
      }
    }
    await setPlanTx(tx, unit, {released: true, restage: []});
  });
  unit.metric('releaseTxMs', performance.now() - started);
}

export const leaveGenerationJobHandler: BulkJobHandler<Batch> = {
  kind: LEAVE_GENERATION_JOB_KIND,
  mode: 'atomic',
  chunkBudgetMs: LEAVE_COHORT_CHUNK_BUDGET_MS,
  maxStepsPerChunk: LEAVE_COHORT_STEPS_PER_CHUNK,
  stepRef: step => `${step.payload.employmentIds.length}`,
  phaseOf: kind => kind === 'open' ? 'entitlement' : 'earned_accrual',
  // Settling the released stages clears their markers on the queue-owner connection (bulk_job_kind.finalize_owner, 5030).
  finalizeOwner: true,
  /** ③ once, with no write transaction: who is selected, and the facts the earned hand-over needs. */
  async prepare(ctx, job): Promise<BulkJobPrepared | BulkJobRefused> {
    if (!isAdmin(ctx)) return {refused: notAdmin, plan: {failure: 'access_lost'} satisfies GenerationStoredPlan};
    const holder: {planned?: Awaited<ReturnType<typeof planLeaveGeneration>>; failure?: GenerationFailureReason} = {};
    const refused = await refusal(async () => {
      // fed8129b — an employee who needs a review first no longer refuses the run for everybody: each batch leaves them out.
      holder.planned = await planLeaveGeneration(ctx, leaveGenerationRequestOf(job.input));
    }, error => { holder.failure = generationFailureReasonOf(error); logGenerationFailure(job.id, error); });
    if (refused || !holder.planned) return {refused: refused ?? 'Leave generation could not be prepared.', plan: {failure: holder.failure ?? 'engine_error'} satisfies GenerationStoredPlan};
    const {plan, empty} = holder.planned;
    if (empty) return {steps: [], counters: {employees: 0}, plan: {empty} satisfies GenerationStoredPlan};
    const batches = batchesOf(plan.targets);
    const stage: GenerationStage = {open: randomUUID(), accrue: randomUUID(), ...(plan.month ? {accrueMonth: randomUUID()} : {})};
    return {
      steps: ['open', ...accrualPartsOf(stage).map(part => part.kind)].flatMap(kind => batches.map((employmentIds, i) => ({kind, rowNum: i + 1, payload: {employmentIds}}))),
      counters: {employees: plan.targets.length, granted: 0, skipped: 0, forfeits: 0},
      plan: {generation: plan, stage} satisfies GenerationStoredPlan,
    };
  },
  async applyStepTx(tx, ctx, job, step, cache): Promise<BulkJobStepOutcome> {
    const stored = generationPlanOf(job), plan = stored.generation!, stage = stored.stage!;
    if (step.kind === 'open') {
      const result = await openBatchTx(tx, ctx, job, plan, stage, step.payload.employmentIds);
      return {result, counters: {granted: result.granted, skipped: result.skipped, forfeits: result.forfeits}};
    }
    const part = accrualPartsOf(stage).find(p => p.kind === step.kind);
    if (!part) throw new Error(`Leave generation has no "${step.kind}" step.`);
    const failed = `${part.kind}Failed`;
    if (cache.get(failed) || await accrualFailedTx(tx, job, part.kind)) { cache.set(failed, true); return {result: {skip: true} satisfies AccrueStepResult}; }
    const result = await accrueBatchTx(tx, ctx, job, plan, stage, part, await openRowsTx(tx, job, cache), step.payload.employmentIds);
    if (result.error) cache.set(failed, true);
    return {result, counters: isAccrued(result) ? {forfeits: result.forfeits} : {}};
  },
  /** Release (re-checking and re-computing changed batches first), settle, then the processing log and result. */
  async finalize(ctx, job, unit) {
    const stored = generationPlanOf(job);
    if (stored.empty) return {result: stored.empty};
    if (stored.finalized) {
      const [done] = await withTenant(ctx, async tx => {
        await unit.fenceTx(tx);
        return tx.execute<{result: unknown}>(sql`select result from bulk_job where id=${job.id}::uuid`);
      });
      return {result: done.result};
    }
    if (!stored.released) {
      if (stored.restage?.length) await restageUnit(ctx, job, unit, stored.restage[0]);
      else await releaseUnit(ctx, job, unit);
      return 'more';
    }
    if (!stored.settled) {
      // One bounded owner transaction per unit, attributed to the job; the last batch commits with its plan marker.
      const settled = await unit.ownerTx!(async owner => {
        if (await settleLeaveStages(owner, job.tenant_id, stagesOf(stored.stage!)) === 'more') return false;
        await unit.set(owner, {planMerge: {settled: true}});
        return true;
      });
      if (!settled) return 'more';
    }
    const {opens, accrues} = await withTenant(ctx, async tx => {
      const accrues = new Map<AccrualPart['part'], AccrueStepResult[]>();
      for (const part of accrualPartsOf(stored.stage!)) accrues.set(part.part, await appliedResults<AccrueStepResult>(tx, job, part.kind));
      return {opens: await openRowsTx(tx, job), accrues};
    });
    const needsReview = opens.flatMap(o => o.review ?? []);
    const plan: LeaveGenerationPlan = needsReview.length ? {...stored.generation!, needsReview} : stored.generation!;
    const engineRows = opens.flatMap(o => o.rows);
    const counts = {granted: 0, skipped: 0, forfeits: 0};
    for (const o of opens) { counts.granted += o.granted; counts.skipped += o.skipped; counts.forfeits += o.forfeits; }
    const handover = leaveGenerationHandover(plan, engineRows);
    // As in the synchronous run: the accrual half from what the engine wrote, or its failure (and nothing of that part).
    const accrual = handover.accrualStart();
    let accrued: EarnedAccrualResult['pairs'] = [];
    const failed: FailedAccrualCall[] = [];
    if (accrual) startGenerationAccrual(accrual, plan, handover.calls);
    for (const call of accrual ? handover.calls : []) {
      const results = accrues.get(call.part) ?? [];
      const failure = results.find(r => Boolean(r.error));
      if (failure) { accrual!.error = accrual!.error ?? failure.error!; failed.push({...call, reason: 'reason' in failure ? failure.reason : undefined}); continue; }
      const written = results.filter(isAccrued);
      const acc = {pairs: written.flatMap(r => r.pairs) as EarnedAccrualResult['pairs'], forfeits: written.reduce((n, r) => n + r.forfeits, 0),
        breakdown: [...new Map(written.flatMap(r => r.typeNames)).entries()].map(([leaveTypeId, leaveTypeName]) => ({leaveTypeId, leaveTypeName}))};
      accrued = [...accrued, ...applyGenerationAccrual(accrual!, handover, acc)];
      counts.forfeits += acc.forfeits;
    }
    let result: unknown = null;
    await completeLeaveGeneration(ctx, plan, engineRows, counts, {accrual, accrued, failed}, false, {runId: job.id, startedAt: new Date(job.created_at), finishedAt: sql`now()`}, async (tx, runId, done) => {
      await unit.fenceTx(tx);
      if (!isAdmin(ctx)) throw new LeaveGenerationAccessLost(notAdmin);
      result = {...done, runId};
      await unit.set(tx, {result, planMerge: {finalized: true}});
    });
    return {result, counters: {failedEmployees: 0}};
  },
  /** The message everybody else's failure gets, with the reason beside it for the run's record (`settle`). */
  async describeFailure(job, error) {
    logGenerationFailure(job.id, error);
    return {error: publicErrorMessage(error), planMerge: {failure: generationFailureReasonOf(error)} satisfies GenerationStoredPlan};
  },
  /**
   * a90db304 — A RUN THAT FAILED IS IN THE LIST TOO. The record of a run that finished is written with its result (`finalize`);
   * this one is written after the failure is final, in its own transaction, under the job's id, so it exists once however often the
   * kernel asks. A cancelled run is not a failure and leaves no record, nor does one whose year nobody can choose.
   */
  async settle(ctx, job, unit) {
    const request = leaveGenerationRequestOf(job.input);
    if (job.state !== 'failed' || !Number.isInteger(request.year) || request.year < 2020 || request.year > 2100) return;
    const stored = generationPlanOf(job);
    // The kernel's own two endings name no reason: the creator's access could not be confirmed, and other work in the way.
    const reason: GenerationFailureReason = stored.failure ?? (/kept the system busy/.test(job.error ?? '') ? 'timeout' : ctx === null ? 'access_lost' : 'engine_error');
    const targetMode = generationTargetMode(request.targetMode);
    const [filters, picked] = targetMode === 'criteria' ? [request.criteria ?? {}, []] : [{}, targetMode === 'individual' ? [...new Set(request.employmentIds ?? [])] : []];
    await unit.ownerTx(async owner => {
      // Only the record was refused after the leave was released: the days are the employees', and the ledger says whose.
      const [held] = stored.released
        ? await owner<{employees: number}[]>`select count(distinct employment_id)::int as employees from leave_ledger where tenant_id=${job.tenant_id}::uuid and generation_run_id=${job.id}::uuid`
        : [{employees: 0}];
      await owner`insert into leave_generation_run (id, tenant_id, actor_user_id, leave_year, until_month, leave_type_ids, target_mode, criteria, employment_ids,
          employees_selected, employees_passed, status, failure_reason, started_at, finished_at)
        values (${job.id}::uuid, ${job.tenant_id}::uuid, (select u.id from app_user u where u.id=${job.created_by}::uuid), ${request.year}, ${stored.generation?.month?.untilMonth ?? null},
          ${JSON.stringify([...new Set(request.leaveTypeIds ?? [])])}::text::jsonb, ${targetMode},
          ${JSON.stringify(filters)}::text::jsonb, ${JSON.stringify(picked)}::text::jsonb,
          ${stored.generation?.targets.length ?? 0}, ${held.employees}, ${held.employees > 0 ? 'partial' : 'failed'}, ${reason}, ${new Date(job.created_at).toISOString()}::timestamptz, now())
        on conflict (id) do nothing`;
    });
  },
  /** Failed or stopped before release: the staged rows are deleted (nobody saw them). After a release (the log
   * failed), the released stages are only settled. */
  async discard(job, unit) {
    const stage = generationPlanOf(job).stage;
    if (!stage) return 'done';
    // One bounded owner transaction per unit: a batch of never-released rows, or (nothing left) a settle batch.
    return unit.ownerTx<'more' | 'done'>(async owner => {
      const removed = await discardLeaveStageRows(owner, job.tenant_id, stagesOf(stage));
      unit.metric('discardedRows', removed);
      if (removed) return 'more';
      return settleLeaveStages(owner, job.tenant_id, stagesOf(stage));
    });
  },
};
