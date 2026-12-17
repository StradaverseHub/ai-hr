import type {ImportActor} from './import-reference';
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
};

/** Percent of `done` out of `total`, never 100 before the work has finished. */
export function individualImportPercent(done: number, total: number, finished: boolean): number {
  if (finished) return 100;
  return total > 0 ? Math.min(99, Math.floor(done * 100 / total)) : 0;
}
