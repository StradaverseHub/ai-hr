import type {ImportActor} from './import-reference';
import {PAGE_SIZE_OPTIONS} from './pagination';
/** Board 0ec0ee00 — the Individual Transaction upload limits, in one place (the client, action, admission, reader,
 *  worker, validation and parser). The Fixed Transaction import keeps its own 2,000-row limit (core/payroll-txn-import.ts). */
export const INDIVIDUAL_IMPORT_MAX_BYTES = 10 * 1024 * 1024;
export const INDIVIDUAL_IMPORT_MAX_RECORDS = 10_000;
/** The transaction sheet decoded to CSV: about 800 bytes a row at the record limit, which no real row approaches. */
export const INDIVIDUAL_IMPORT_MAX_CSV_BYTES = 8_000_000;
/** Filled cells of the transaction sheet (header + records × at most 20 columns); the template has 9 or 10. */
export const INDIVIDUAL_IMPORT_MAX_CELLS = (INDIVIDUAL_IMPORT_MAX_RECORDS + 1) * 20;
/** Stage 2 — at most this many rows are prepared per worker tick and written (or reverted) by one transaction. */
export const INDIVIDUAL_IMPORT_STEP_ROWS = 250;
/** Each write or revert transaction holds payroll period locks; it is sized from measured cost to about this long
 *  (as core/payroll-processing-job.ts sizes its chunks), and one that runs past the ceiling is rolled back and
 *  retried with fewer rows, so processing, reprocessing and edits of those periods never wait long. */
export const INDIVIDUAL_IMPORT_STEP_TARGET_MS = 250;
export const INDIVIDUAL_IMPORT_STEP_CEILING_MS = 1000;
/** Wall time one worker tick spends on an import before the shared runner loop moves on. */
export const INDIVIDUAL_IMPORT_TICK_MS = 2000;
/** Production 17 Dec 2026 — a Qty, Hours, Days or Units row on a Formula Builder item is priced twice on its way in: by
 *  the fresh re-check and by the writer under the locks (about 0.5 s each on production). So one window, re-checked and
 *  then written in full, holds only as many of those priced rows as about this much time for both allows, measured per
 *  attempt. Rows that are not priced join a window without limit. */
export const INDIVIDUAL_IMPORT_WINDOW_TARGET_MS = 1000;
/** Priced rows in an attempt's first window, before its pace has been measured. */
export const INDIVIDUAL_IMPORT_WINDOW_START_PRICED = 2;
/** Rows shown per page of an Import Log batch. */
export const INDIVIDUAL_IMPORT_PAGE_ROWS = 100;

export type IndividualImportJobState =
  | 'pending' | 'validating' | 'ready' | 'confirmed' | 'importing' | 'completed' | 'failed'
  | 'stopped' | 'reverting' | 'reverted';

export type IndividualImportJob = {
  id: string;
  source_name: string;
  created_by: string;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  attempt_id: string | null;
  state: IndividualImportJobState;
  processed: number;
  total: number;
  written: number;
  failed_rows: number;
  /** Rows of this batch's import already removed by a revert (0ec0ee00). */
  reverted_rows: number;
  method: 'monthly' | 'daily';
  error: string | null;
  /** Board 8d02748a: readable "Imported by"; set by the readers, absent on writer results. */
  created_by_actor?: ImportActor;
  /** Board 3da1419c — when each stage happened (null until it did; absent on writer results). */
  confirmed_at?: Date | null;
  import_started_at?: Date | null;
  cancel_requested_at?: Date | null;
  cancel_requested_by?: string | null;
  cancelled_at?: Date | null;
  metrics?: IndividualImportMetrics | null;
};

/**
 * Board 3da1419c — the worker's bounded timing record of one batch (whole milliseconds; fixed keys, nothing else):
 * how long the file check took, and for the import its worker ticks, its write transactions (each holding payroll
 * period locks) and the time those transactions waited for their locks.
 */
export type IndividualImportMetrics = Partial<Record<typeof INDIVIDUAL_IMPORT_METRIC_KEYS[number], number>>;
export const INDIVIDUAL_IMPORT_METRIC_KEYS = [
  'validateMs', 'ticks', 'tickMs', 'tickMaxMs', 'writes', 'writeMs', 'writeMaxMs', 'lockWaitMs', 'lockWaitMaxMs',
] as const;
/** One import tick's measurements folded into the batch's record: counts and totals add, maxima keep the largest. */
export function addIndividualImportMetrics(previous: IndividualImportMetrics | null | undefined,
  sample: {validateMs?: number; tickMs?: number; writes?: readonly number[]; lockWaits?: readonly number[]}): IndividualImportMetrics {
  const out: IndividualImportMetrics = {};
  for (const key of INDIVIDUAL_IMPORT_METRIC_KEYS) {
    const value = Number(previous?.[key]);
    if (Number.isSafeInteger(value) && value >= 0) out[key] = value;
  }
  const ms = (value: number) => Math.max(0, Math.round(value));
  const add = (key: keyof IndividualImportMetrics, value: number) => { out[key] = (out[key] ?? 0) + ms(value); };
  const max = (key: keyof IndividualImportMetrics, value: number) => { out[key] = Math.max(out[key] ?? 0, ms(value)); };
  if (sample.validateMs !== undefined) add('validateMs', sample.validateMs);
  if (sample.tickMs !== undefined) { add('ticks', 1); add('tickMs', sample.tickMs); max('tickMaxMs', sample.tickMs); }
  for (const value of sample.writes ?? []) { add('writes', 1); add('writeMs', value); max('writeMaxMs', value); }
  for (const value of sample.lockWaits ?? []) { add('lockWaitMs', value); max('lockWaitMaxMs', value); }
  return out;
}

/** Board 3da1419c — a batch the user stopped is a stopped batch (state 'stopped') whose error is 'cancelled'. */
export const INDIVIDUAL_IMPORT_CANCELLED = 'cancelled';
/** The batch-state label key: 'cancelled' for a stopped batch the user cancelled, otherwise its state. */
export function individualImportStateKey(job: {state: IndividualImportJobState; error: string | null}): IndividualImportJobState | 'cancelled' {
  return job.state === 'stopped' && job.error === INDIVIDUAL_IMPORT_CANCELLED ? 'cancelled' : job.state;
}
/** States in which Stop Import is offered (and app.payroll_individual_import_request_cancel accepts a request). */
export const INDIVIDUAL_IMPORT_STOPPABLE: readonly IndividualImportJobState[] = ['pending', 'validating', 'confirmed', 'importing'];

/** Board 3da1419c — rows per page of an Import Log batch: the shared choices (lib/pagination.ts), 100 by default. */
export function individualImportPageSize(raw: string | undefined | null): number {
  const n = Number(raw);
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(n) ? n : INDIVIDUAL_IMPORT_PAGE_ROWS;
}
/** The rows of a batch a page lists: every row, or one outcome group. */
export const INDIVIDUAL_IMPORT_ROW_FILTERS = ['all', 'imported', 'failed', 'not_imported'] as const;
export type IndividualImportRowFilter = typeof INDIVIDUAL_IMPORT_ROW_FILTERS[number];
export function individualImportRowFilter(raw: string | undefined | null): IndividualImportRowFilter {
  return (INDIVIDUAL_IMPORT_ROW_FILTERS as readonly string[]).includes(raw ?? '') ? raw as IndividualImportRowFilter : 'all';
}

/** Percent of `done` out of `total`, never 100 before the work has finished. */
export function individualImportPercent(done: number, total: number, finished: boolean): number {
  if (finished) return 100;
  return total > 0 ? Math.min(99, Math.floor(done * 100 / total)) : 0;
}
