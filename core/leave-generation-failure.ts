/**
 * a90db304 — WHAT WENT WRONG, AS A CODE. The one place an error becomes the reason a Generate Entitlement record keeps, for
 * manual and automatic runs. The record never holds the error's text: it may name a table, a value or another company's employee.
 */
import { pgErrorDetail, pgSqlState } from '../lib/db-error';
import { DatabaseAdmissionError } from '../db/admission';
import type { GenerationFailureReason } from '../lib/leave-generation-status';
import { INFORMATION_LEAVE_REVIEW_MESSAGE, LeaveInformationCorrectionReviewError } from './leave';
import { LeaveDependencyUnavailable } from './leave-dependency-lock';

/** The person who started the run may not make it any more. */
export class LeaveGenerationAccessLost extends Error {}
/** The employees kept changing while the run was being written. Nothing of it was kept. */
export class LeaveGenerationKeptChanging extends Error {}

/** Statement timeout, lock timeout, deadlock, serialization failure. */
const TOO_SLOW: ReadonlySet<string> = new Set(['57014', '55P03', '40P01', '40001']);

export function generationFailureReasonOf(error: unknown): GenerationFailureReason {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if (e instanceof LeaveInformationCorrectionReviewError || e.message === INFORMATION_LEAVE_REVIEW_MESSAGE) return 'information_correction';
    if (e instanceof LeaveGenerationAccessLost || e.name === 'BulkJobAuthorityLost') return 'access_lost';
    if (e instanceof LeaveGenerationKeptChanging || e instanceof LeaveDependencyUnavailable || e instanceof DatabaseAdmissionError) return 'timeout';
  }
  return TOO_SLOW.has(pgSqlState(error) ?? '') ? 'timeout' : 'engine_error';
}

/** What support is given, and finds in the server log: the first part of the run's id. */
export const generationRunReference = (runId: string): string => runId.slice(0, 8).toUpperCase();

/** The error itself, for support, under the run's reference. A database error is logged by its code and rule, not its text. The two
 *  reasons that say everything themselves are not logged. */
export function logGenerationFailure(runId: string, error: unknown): void {
  const reason = generationFailureReasonOf(error);
  if (reason === 'information_correction' || reason === 'access_lost') return;
  const db = pgErrorDetail(error);
  const where = `[leave generation] run ${generationRunReference(runId)}`;
  if (db.sqlState) console.error(where, 'database', db.sqlState, db.constraint ?? '', db.table ?? '');
  else console.error(where, error instanceof Error ? (error.stack ?? error.message) : 'unknown error');
}
