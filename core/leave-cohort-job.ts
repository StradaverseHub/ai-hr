/** Admission and creator-scoped progress of the background leave processing jobs on the shared bulk-job kernel
 * (kinds leave_generation and leave_accrual, draft 5030). The request checks authority and enqueues; the protected
 * import worker runs the unchanged engines in batches of employees (core/leave-cohort-worker.ts). */
import {withTenant, type SessionContext, type Tx} from '../db/client';
import {isAdmin} from '../lib/authz-model';
import {bulkJobActive, type BulkJobState} from '../lib/bulk-job';
import {LEAVE_A2C_JOB_KIND, LEAVE_ACCRUAL_JOB_KIND, LEAVE_GENERATION_JOB_KIND, LEAVE_RECALC_JOB_KIND, type LeaveCohortJobKind, type LeaveCohortJobProgress, type LeaveCohortJobState} from '../lib/leave-cohort-job';
import {assertGenerationMonth} from '../lib/leave-generation-month';
import type {LeaveGenerationRequest} from './leave-generation';
import type {EarnedAccrualRunInput} from './leave-cohort-run';
import {BULK_JOB_ALREADY_RUNNING, BulkJobError, bulkJobTx, bulkJobWorkerStatusTx, enqueueBulkJobTx, isBulkJobId, listBulkJobsTx, type BulkJobRow} from './bulk-job';

export {LEAVE_A2C_JOB_KIND, LEAVE_ACCRUAL_JOB_KIND, LEAVE_GENERATION_JOB_KIND, LEAVE_RECALC_JOB_KIND};
/** Entitlement recalculation after a leave-type earning-rule, table or eligibility-rule save. */
export type LeaveRecalcJobInput = {leaveTypeId: string; trigger: string; asOf: string};
/** The A2C re-projection after a Leave Year Type save, and the Leave Year Type it sets at release (draft 5036). */
export type LeaveA2cJobInput = {leaveTypeId: string; trigger: string; asOf: string; yearCycleOverride?: string};
/** Another administrator's run of the same kind is still going (one per tenant). Translated by the screen. */
export const LEAVE_COHORT_ALREADY_RUNNING = 'leave-cohort-already-running';
/** fed8129b — the person's own Generate Entitlement is still going, and it was started with other choices: this one did not start. */
export const LEAVE_GENERATION_OTHER_RUNNING = 'leave-generation-other-running';
const KINDS: readonly string[] = [LEAVE_GENERATION_JOB_KIND, LEAVE_ACCRUAL_JOB_KIND, LEAVE_RECALC_JOB_KIND, LEAVE_A2C_JOB_KIND];

const uiState: Record<BulkJobState, LeaveCohortJobState> = {
  queued: 'queued', preparing: 'running', running: 'running', finalizing: 'running', discarding: 'running',
  completed: 'completed', failed: 'failed', cancelled: 'failed',
};
export function leaveCohortJobProgress(row: BulkJobRow, worker: 'running' | 'unavailable' = 'running'): LeaveCohortJobProgress {
  const total = Number(row.counters?.employees ?? 0);
  const done = row.state === 'completed' ? total : row.steps_total > 0 ? Math.min(total, Math.floor(row.steps_done / row.steps_total * total)) : 0;
  return {
    id: row.id, kind: row.kind as LeaveCohortJobKind, state: uiState[row.state], total, done,
    failedEmployees: Number(row.counters?.failedEmployees ?? 0),
    error: row.state === 'completed' ? (row.errors?.[0]?.message ?? null) : row.error,
    updatedAt: new Date(row.updated_at).toISOString(),
    result: row.state === 'completed' ? (row.result as LeaveCohortJobProgress['result']) : null,
    worker: row.state === 'queued' ? worker : 'running',
  };
}
async function progressTx(tx: Tx, row: BulkJobRow) {
  return leaveCohortJobProgress(row, row.state === 'queued' ? await bulkJobWorkerStatusTx(tx, row.kind) : 'running');
}

/** Admit a run after the same authority check its synchronous screen made. The person's own running job of the same
 * kind is rejoined; another administrator's is refused with LEAVE_COHORT_ALREADY_RUNNING (one per tenant). With `asked`, only
 * a run that was asked the same thing is rejoined: showing the progress of another one would say the new choices are being run. */
async function enqueue(ctx: SessionContext, kind: LeaveCohortJobKind, input: unknown, asked?: (input: unknown) => string): Promise<LeaveCohortJobProgress> {
  if (!ctx.userId) throw new BulkJobError('Sign in again to run this.', 401);
  if (!isAdmin(ctx)) throw new BulkJobError('Only HR administrators can run leave processing.', 403);
  return withTenant(ctx, async tx => {
    try {
      const {row} = await enqueueBulkJobTx(tx, ctx, {kind, input});
      return progressTx(tx, row);
    } catch (error) {
      if (!(error instanceof BulkJobError) || error.message !== BULK_JOB_ALREADY_RUNNING) throw error;
      const own = (await listBulkJobsTx(tx, ctx, kind, 5)).find(row => bulkJobActive(row.state));
      if (own && asked && asked(own.input) !== asked(input)) throw new BulkJobError(LEAVE_GENERATION_OTHER_RUNNING, 409);
      if (own) return progressTx(tx, own);
      throw new BulkJobError(LEAVE_COHORT_ALREADY_RUNNING, 409);
    }
  });
}
/**
 * 790f6fbc — a run until a month, as the queue carries it: the year moves to `untilYear` and `year` is 0. A worker from before
 * the month would drop an unknown `untilMonth` in silence and give every month to today, which HR did not choose; no worker
 * accepts the year 0, so that worker refuses the run and writes nothing. A run without a month is queued exactly as before.
 * 470dbc9d — a run over the entitlement tables is refused by every worker from before it, for the same reason: they read 'tables' as
 * filters with none chosen, which is everybody. The one just before knows `untilYear`, so the year is not moved there: it is kept below
 * zero, which no worker takes as a year. It carries no filter and no employee: who they are is worked out when the run starts.
 */
export function leaveGenerationJobInput(request: LeaveGenerationRequest): LeaveGenerationRequest & {untilYear?: number} {
  const {untilMonth, ...rest} = structuredClone(request);
  const month = untilMonth === undefined ? {} : {untilMonth};
  if (rest.targetMode === 'tables') return {year: -rest.year, ...(rest.leaveTypeIds ? {leaveTypeIds: rest.leaveTypeIds} : {}), targetMode: rest.targetMode, ...month};
  return untilMonth === undefined ? rest : {...rest, year: 0, untilMonth, untilYear: request.year};
}
/** The request a queued run was made from: the worker's side of `leaveGenerationJobInput`. */
export function leaveGenerationRequestOf(input: unknown): LeaveGenerationRequest {
  const {untilYear, ...request} = input as ReturnType<typeof leaveGenerationJobInput>;
  if (request.targetMode === 'tables') return {...request, year: -request.year};
  return untilYear === undefined ? request : {...request, year: untilYear};
}
/** What a queued run was asked, whatever order the choices were made or stored in. A filter nobody chose is no filter. */
function askedOf(input: unknown): string {
  const {year, untilMonth, leaveTypeIds, targetMode, criteria, employmentIds} = leaveGenerationRequestOf(input);
  const list = (value: unknown) => (Array.isArray(value) ? [...new Set(value.map(String))].sort() : value);
  const filters = targetMode !== 'criteria' ? [] : Object.entries(criteria ?? {}).map(([axis, value]) => [axis, list(value)] as const)
    .filter(([, value]) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0))
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify([year, untilMonth ?? null, list(leaveTypeIds ?? []), targetMode, filters, targetMode === 'individual' ? list(employmentIds ?? []) : null]);
}
/** Generate Entitlement (year-open plus its earned leave top-up) in the background. A month nobody can choose is
 * refused here, before anything is queued, and again when the worker plans the run. */
export async function createLeaveGenerationJob(ctx: SessionContext, request: LeaveGenerationRequest) {
  assertGenerationMonth(request);
  return enqueue(ctx, LEAVE_GENERATION_JOB_KIND, leaveGenerationJobInput(request), askedOf);
}
/** Run Earned Accrual in the background, for the scope the review card previewed. */
export function createEarnedAccrualJob(ctx: SessionContext, input: EarnedAccrualRunInput) {
  return enqueue(ctx, LEAVE_ACCRUAL_JOB_KIND, {asOf: input.asOf, companyIds: input.companyIds ?? [], gradeIds: input.gradeIds ?? [], leaveTypeIds: input.leaveTypeIds ?? []});
}

/** Entitlement recalculation after a save, in the background (exclusive 'none': each save queues its own job).
 * Called after the configuration write committed, exactly where the synchronous recalculation ran. */
export async function createLeaveRecalcJob(ctx: SessionContext, input: LeaveRecalcJobInput): Promise<LeaveCohortJobProgress> {
  if (!ctx.userId) throw new BulkJobError('Sign in again to run this.', 401);
  if (!isAdmin(ctx)) throw new BulkJobError('Only HR administrators can run leave processing.', 403);
  return withTenant(ctx, async tx => progressTx(tx, (await enqueueBulkJobTx(tx, ctx, {kind: LEAVE_RECALC_JOB_KIND, input: {...input}})).row));
}
/** The A2C re-projection, admitted INSIDE the Leave Year Type save's own transaction, so the job exists exactly
 * when the save committed (the save's caller has already checked admin). */
export async function enqueueLeaveA2cJobTx(tx: Tx, ctx: SessionContext, input: LeaveA2cJobInput) {
  return (await enqueueBulkJobTx(tx, ctx, {kind: LEAVE_A2C_JOB_KIND, input: {...input}})).row;
}

/** One job's progress for the person who started it; row security hides everyone else's. */
export async function readLeaveCohortJob(ctx: SessionContext, id: string): Promise<LeaveCohortJobProgress | null> {
  if (!isBulkJobId(id)) return null;
  return withTenant(ctx, async tx => {
    try {
      const row = await bulkJobTx(tx, id);
      return KINDS.includes(row.kind) ? progressTx(tx, row) : null;
    } catch (error) { if (error instanceof BulkJobError && error.status === 404) return null; throw error; }
  });
}
/** The person's running job of one kind, so a screen can rejoin it after a reload. */
export async function activeLeaveCohortJob(ctx: SessionContext, kind: LeaveCohortJobKind): Promise<LeaveCohortJobProgress | null> {
  return withTenant(ctx, async tx => {
    const row = (await listBulkJobsTx(tx, ctx, kind, 5)).find(r => bulkJobActive(r.state));
    return row ? progressTx(tx, row) : null;
  });
}
