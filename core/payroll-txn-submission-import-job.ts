/**
 * Board 6e7d2d2f (owner's answers, 19 Dec 2026) — a Transaction Submission file of more than 2,000 rows, added to the
 * submitter's draft in the background as the bulk-job kind 'payroll_txn_submission_import' (migration 10210, default
 * lane, one running import per person). Admission is core/payroll-txn-submission.ts importSubmissionLines, which keeps
 * the in-request path for files of up to 2,000 rows and names the job on the submission (import_job_id) so the draft
 * cannot be submitted, withdrawn or trimmed while it loads.
 *
 * prepare reads the file once (up to SUBMISSION_IMPORT_JOB_MAX_ROWS rows) and checks every row as the in-request import
 * does, set-based in one read-only snapshot; the refused rows (with row number, Employee ID, Pay Item and reasons) are
 * kept on the job's plan for the page and the errors file. Each STEP adds one chunk of up to
 * SUBMISSION_IMPORT_JOB_CHUNK accepted rows in its own short transaction under the submitter's session, checking them
 * again under the submission's lock, so other work never waits on the whole file. finalize marks possible duplicates
 * once and records the import in the submission's history.
 */
import type { BulkJobHandler } from './bulk-job-worker';
import { SUBMISSION_IMPORT_JOB_CHUNK } from '../lib/payroll-txn-submission-model';
import {
  PAYROLL_TXN_SUBMISSION_IMPORT_JOB, applySubmissionImportChunkTx, finalizeSubmissionImport, prepareSubmissionImport, type SubmissionImportChunk,
} from './payroll-txn-submission';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function submissionIdOf(job: { input: unknown }): string {
  const id = (job.input as { submissionId?: unknown } | null)?.submissionId;
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error('This import is not valid. Import the file again.');
  return id;
}

export const payrollTxnSubmissionImportJobHandler: BulkJobHandler<SubmissionImportChunk> = {
  kind: PAYROLL_TXN_SUBMISSION_IMPORT_JOB,
  mode: 'per-step',
  transientStepLimit: 20,
  // One chunk per transaction: a chunk is up to 500 rows, so the submission's lock is held briefly.
  maxStepsPerChunk: 1,
  phaseOf: () => 'rows',
  // The first spreadsheet row of the chunk, never an employee or an amount.
  stepRef: (step) => String(step.payload?.lines?.[0]?.importRow ?? ''),
  async prepare(ctx, job) {
    const prepared = await prepareSubmissionImport(ctx, { id: job.id, submissionId: submissionIdOf(job), content: job.source_content, chunk: SUBMISSION_IMPORT_JOB_CHUNK });
    if ('refused' in prepared) return { refused: prepared.refused };
    return {
      steps: prepared.chunks.map((chunk) => ({ kind: 'chunk', rowNum: chunk.lines[0]?.importRow ?? null, payload: chunk })),
      plan: prepared.plan, counters: prepared.counters,
    };
  },
  async applyStepTx(tx, ctx, job, step) {
    const r = await applySubmissionImportChunkTx(tx, ctx, { id: job.id, submissionId: submissionIdOf(job) }, step.payload);
    return { counters: { added: r.added, refusedLater: r.refused } };
  },
  async finalize(ctx, job) {
    const result = await finalizeSubmissionImport(ctx, { id: job.id, submissionId: submissionIdOf(job) });
    return { result, counters: { duplicates: result.duplicates } };
  },
};
