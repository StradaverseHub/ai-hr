import {createHash} from 'node:crypto';
import type postgres from 'postgres';
import type {SessionContext} from '../db/client';
import {readIndividualImportWorkbook, IndividualImportReadFailure} from '../lib/individual-import-read';
import {addIndividualImportMetrics, INDIVIDUAL_IMPORT_CANCELLED, type IndividualImportJob, type IndividualImportMetrics} from '../lib/individual-import-job';
import type {IndividualImportMethod} from '../lib/payroll-txn-import-schema';
import {
  confirmIndividualImportStep, handBackIndividualImportRevert, individualImportErrorCode, IndividualImportError,
  revertIndividualImportStep, stopIndividualImport, validateIndividualImport, type IndividualImportProgress,
} from './individual-txn-import';
import {readIndividualImportJob} from './individual-import-job';
import {OwnerConnectionUnresponsive,ownerClaimDeadline,ownerDeadlineMs,ownerStep,reservedWithin} from './owner-step-deadline';

type QueuedJob = IndividualImportJob & {
  context: SessionContext;
  revert_context: SessionContext | null;
  company_ids: string[];
  tenant_id: string;
  method: IndividualImportMethod;
  source_hash: string;
  template_version: number;
  cancel_requested_at: Date | null;
  metrics: IndividualImportMetrics | null;
};

/** Board 0ec0ee00 — test seams; production passes none. */
export type IndividualImportTickOptions = {
  /** Called before each attempt at a confirm or revert step (a throw counts as that attempt failing). */
  beforeStep?: (job: {id: string; state: string}) => Promise<void> | void;
  /** Wait between attempts at a step that failed for a reason other than its own data. */
  retryDelayMs?: number;
  /** Wall time of one tick (INDIVIDUAL_IMPORT_TICK_MS by default), and the measured length of each write transaction. */
  tickMs?: number;
  timings?: number[];
  /** The owner step deadline (core/owner-step-deadline.ts) in milliseconds. */
  ownerDeadlineMs?: number;
  /** Board 3da1419c — called once a workbook is marked validating, before it is checked (a Stop Import may arrive here). */
  beforeValidate?: (job: {id: string}) => Promise<void> | void;
};
/** A step is tried this many times before the batch is stopped; a refusal of its own data is not retried. */
const STEP_ATTEMPTS = 3;

async function withRetries<T>(run: () => Promise<T>, delayMs: number): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (error instanceof IndividualImportError || attempt >= STEP_ATTEMPTS) throw error;
      await new Promise(resolve => setTimeout(resolve, delayMs * attempt));
    }
  }
}

/**
 * One bounded unit of the Individual Transaction queue per call: validating one workbook, or about
 * INDIVIDUAL_IMPORT_TICK_MS of a confirmed import or of a revert (at most 250 rows), written by short time-budgeted
 * transactions, so a 10,000-row batch never holds the shared runner loop (scripts/bank-import-runner.ts) or a payroll
 * period for long. Every step commits on its own; a restarted worker
 * resumes after the last committed step and the outcome table and payroll_individual_txn_source_ref_uq keep any row
 * from being written twice. A step that keeps failing stops the batch, keeping the rows already written.
 */
export async function runIndividualImportTick(
  owner: postgres.Sql,
  refreshContext: (ctx: SessionContext) => Promise<SessionContext>,
  options: IndividualImportTickOptions = {},
): Promise<boolean> {
  const retryDelayMs = options.retryDelayMs ?? 250;
  // The owner steps (reservation, lock, claim, job-state writes, unlock) are bounded by core/owner-step-deadline.ts;
  // validating, confirming and reverting are not. A reservation whose statement missed its deadline is neither
  // unlocked nor released: the worker exits, and the session's end frees the advisory lock.
  const deadlineMs = ownerDeadlineMs(options.ownerDeadlineMs);
  const claimStep = ownerClaimDeadline(deadlineMs);
  const own = <T>(work: Promise<T>, step: string) => ownerStep(work, step, deadlineMs);
  const connection = await reservedWithin(owner.reserve(), deadlineMs);
  let unresponsive = false;
  const lost = (error: unknown) => {
    if (error instanceof OwnerConnectionUnresponsive) unresponsive = true;
    throw error;
  };
  try {
    const [lock] = await claimStep(connection<{ok: boolean}[]>`select pg_try_advisory_lock(hashtextextended('payroll-individual-import-worker', 0)) as ok`, 'the Individual import lock');
    if (!lock?.ok) return false;
    try {
      const [job] = await claimStep(connection<QueuedJob[]>`
        select id, tenant_id, created_by, company_ids, context, revert_context, source_name, source_hash, method, template_version, state, attempt_id,
          cancel_requested_at, metrics
        from payroll_individual_import_job where state in ('pending', 'validating', 'confirmed', 'importing', 'reverting')
        order by cancel_requested_at is null, created_at, id limit 1`, 'the Individual import claim');
      if (!job) return false;
      if (job.state === 'reverting') {
        await revertTick(connection, job, refreshContext, options, retryDelayMs, own);
        return true;
      }
      let ctx: SessionContext | null = null;
      // Board 3da1419c — Stop Import. A requested stop is honoured before validation and before each write step: an
      // attempt already made is stopped as a step failure would stop it (rows written stay, and stay revertable), then
      // the batch records that it was cancelled. A batch that completed meanwhile stays completed.
      const cancelRequested = async () => Boolean((await own(connection<{c: boolean}[]>`select cancel_requested_at is not null as c from payroll_individual_import_job where id = ${job.id}`, 'the Individual import stop check'))[0]?.c);
      const finishCancelled = async (stepCtx: SessionContext, attemptId: string | null, metrics: IndividualImportMetrics | null, method?: IndividualImportMethod) => {
        const state = attemptId ? await stopIndividualImport(stepCtx, {id: attemptId, scopeIds: job.company_ids, reason: INDIVIDUAL_IMPORT_CANCELLED}) : 'stopped';
        const done = state === 'completed';
        await own(connection`update payroll_individual_import_job set attempt_id = coalesce(attempt_id, ${attemptId}::uuid), method = coalesce(${method ?? null}, method), state = ${done ? 'completed' : 'stopped'},
          error = ${done ? null : INDIVIDUAL_IMPORT_CANCELLED}, cancelled_at = case when ${done} then null else now() end, finished_at = now(),
          metrics = ${JSON.stringify(metrics ?? job.metrics ?? {})}::text::jsonb where id = ${job.id}`, 'the Individual import state');
      };
      try {
        ctx = await refreshContext({...job.context, tenantId: job.tenant_id, userId: job.created_by});
        if (!await readIndividualImportJob(ctx, job.id, job.company_ids)) throw new IndividualImportError('importAccessDenied');
        if (job.cancel_requested_at) {
          await finishCancelled(ctx, job.state === 'confirmed' || job.state === 'importing' ? job.attempt_id : null, null);
          return true;
        }
        if (job.state === 'pending' || job.state === 'validating') {
          await own(connection`update payroll_individual_import_job set state = 'validating', started_at = coalesce(started_at, now()) where id = ${job.id}`, 'the Individual import state');
          await options.beforeValidate?.({id: job.id});
          const checking = Date.now();
          const [payload] = await own(connection<{source: Buffer}[]>`select source from payroll_individual_import_job where id = ${job.id}`, 'the Individual import source read');
          if (createHash('sha256').update(payload.source).digest('hex') !== job.source_hash) throw new IndividualImportError('fileReadError');
          // 0ec0ee00 — only the transaction sheet is measured and read; the template's reference sheets are ignored.
          // 6e53dd5f — the layout is the file's own (its headings), not a choice made at upload; the job records it.
          const text = await readIndividualImportWorkbook(new Uint8Array(payload.source), job.source_name);
          const attempt = await validateIndividualImport(ctx, {
            operationId: job.id, sourceName: job.source_name, csv: text, scopeIds: job.company_ids,
            allowPreviousDaily: job.template_version === 1,
          });
          const error = attempt.preview.fileError ?? (attempt.preview.valid ? null : 'noValidRows');
          const metrics = addIndividualImportMetrics(job.metrics, {validateMs: Date.now() - checking});
          // A stop asked for while the file was being checked: the checked attempt is stopped, nothing is written.
          if (!error && await cancelRequested()) {
            await finishCancelled(ctx, attempt.id, metrics, attempt.method);
            return true;
          }
          const [moved] = await own(connection<{id: string}[]>`update payroll_individual_import_job set attempt_id = ${attempt.id}, method = ${attempt.method},
            state = ${error ? 'failed' : 'ready'}, error = ${error},
            finished_at = case when ${Boolean(error)} then now() else null end,
            metrics = ${JSON.stringify(metrics)}::text::jsonb
            where id = ${job.id} and (cancel_requested_at is null or ${Boolean(error)}) returning id`, 'the Individual import state');
          // The stop arrived after the check above: honour it rather than leave a ready batch with a stop request.
          if (!moved) await finishCancelled(ctx, attempt.id, metrics, attempt.method);
          return true;
        }
        if (!job.attempt_id) throw new IndividualImportError('importFailed');
        if (job.state === 'confirmed') await own(connection`update payroll_individual_import_job set state = 'importing', processed = 0, import_started_at = coalesce(import_started_at, now()) where id = ${job.id}`, 'the Individual import state');
        const stepCtx = ctx;
        const tickStarted = Date.now(), writes: number[] = [], lockWaits: number[] = [];
        let stopSeen = false;
        const progress: IndividualImportProgress = await withRetries(async () => {
          await options.beforeStep?.({id: job.id, state: 'importing'});
          return confirmIndividualImportStep(stepCtx, {id: job.attempt_id!, scopeIds: job.company_ids}, {tickMs: options.tickMs, timings: writes, lockWaits,
            cancelled: async () => stopSeen ||= await cancelRequested()});
        }, retryDelayMs);
        options.timings?.push(...writes);
        const metrics = JSON.stringify(addIndividualImportMetrics(job.metrics, {tickMs: Date.now() - tickStarted, writes, lockWaits}));
        if (progress.state === 'completed') {
          await own(connection`update payroll_individual_import_job set state = 'completed', processed = ${progress.processed}, finished_at = now(), metrics = ${metrics}::text::jsonb where id = ${job.id}`, 'the Individual import state');
        } else if (progress.state === 'stopped') {
          await own(connection`update payroll_individual_import_job set state = 'stopped', processed = ${progress.processed}, error = coalesce(error, 'importStopped'), finished_at = now(), metrics = ${metrics}::text::jsonb where id = ${job.id}`, 'the Individual import state');
        } else if (stopSeen) {
          await finishCancelled(stepCtx, job.attempt_id, JSON.parse(metrics) as IndividualImportMetrics);
        } else {
          await own(connection`update payroll_individual_import_job set processed = ${progress.processed}, metrics = ${metrics}::text::jsonb where id = ${job.id}`, 'the Individual import state');
        }
      } catch (error) {
        // An unresponsive owner connection is the worker's failure, not the batch's: the job keeps its state and the
        // restarted worker resumes it.
        if (error instanceof OwnerConnectionUnresponsive) throw error;
        // Driver exceptions may contain payroll values. Persist only bounded application codes.
        const code = error instanceof IndividualImportReadFailure ? error.code : individualImportErrorCode(error, 'importFailed');
        if ((job.state === 'confirmed' || job.state === 'importing') && job.attempt_id) {
          // Rows written by earlier steps stay written (and revertable); the batch says it stopped.
          const state = ctx ? await stopIndividualImport(ctx, {id: job.attempt_id, scopeIds: job.company_ids, reason: code}).catch(() => 'stopped') : 'stopped';
          await own(connection`update payroll_individual_import_job set state = ${state === 'completed' ? 'completed' : 'stopped'},
            error = ${state === 'completed' ? null : code}, finished_at = now() where id = ${job.id}`, 'the Individual import state');
        } else {
          await own(connection`update payroll_individual_import_job set state = 'failed', error = ${code}, finished_at = now() where id = ${job.id}`, 'the Individual import state');
        }
      }
      return true;
    } catch (error) {
      return lost(error);
    } finally {
      if (!unresponsive) await own(connection`select pg_advisory_unlock(hashtextextended('payroll-individual-import-worker', 0))`, 'the Individual import unlock');
    }
  } catch (error) {
    return lost(error);
  } finally {
    if (!unresponsive) connection.release();
  }
}

/** One revert step, under the session of the administrator who asked for it. */
async function revertTick(
  connection: postgres.ReservedSql, job: QueuedJob, refreshContext: (ctx: SessionContext) => Promise<SessionContext>,
  options: IndividualImportTickOptions, retryDelayMs: number,
  own: <T>(work: Promise<T>, step: string) => Promise<T>,
) {
  let ctx: SessionContext | null = null;
  const p = {id: job.attempt_id!, scopeIds: job.company_ids};
  try {
    if (!job.attempt_id || !job.revert_context?.userId) throw new IndividualImportError('revertUnavailable');
    ctx = await refreshContext({...job.revert_context, tenantId: job.tenant_id});
    if (!await readIndividualImportJob(ctx, job.id, job.company_ids)) throw new IndividualImportError('importAccessDenied');
    const stepCtx = ctx;
    const progress = await withRetries(async () => {
      await options.beforeStep?.({id: job.id, state: 'reverting'});
      return revertIndividualImportStep(stepCtx, p, {tickMs: options.tickMs, timings: options.timings});
    }, retryDelayMs);
    if (progress.state !== 'reverting') {
      // Reverted, or handed back by someone else meanwhile.
      await own(connection`update payroll_individual_import_job set state = ${progress.state === 'reverted' ? 'reverted' : progress.state === 'completed' ? 'completed' : 'stopped'},
        finished_at = now() where id = ${job.id}`, 'the Individual import state');
    }
  } catch (error) {
    if (error instanceof OwnerConnectionUnresponsive) throw error;
    const code = individualImportErrorCode(error, 'revertFailed');
    const back = ctx ? await handBackIndividualImportRevert(ctx, p, error).catch(() => null) : null;
    await own(connection`update payroll_individual_import_job set state = ${back === 'completed' ? 'completed' : back === 'reverted' ? 'reverted' : 'stopped'},
      error = ${back === 'reverted' ? null : code}, finished_at = now() where id = ${job.id}`, 'the Individual import state');
  }
}
