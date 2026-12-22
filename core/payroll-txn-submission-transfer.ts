/**
 * Board 6e7d2d2f (stage 1) — the transfer of a confirmed Payroll Transaction Submission into Individual Transaction, as
 * the bulk-job kind 'payroll_txn_submission_transfer' (migration 10180, default lane). Admission is
 * core/payroll-txn-submission.ts startSubmissionTransfer: a payroll administrator of the company who did not send the
 * submission and has no pay of their own in it, while its payroll month and cycle still takes transactions.
 *
 * ONE STEP PER ROW not yet transferred, 'per-step': a refused row is stamped with its reason and the others go on.
 * Each step, under the reviewer's own session (the kernel's fenced transaction):
 *  1. reads the row and its submission again: the submission must still be confirmed or partly transferred, the
 *     caller still a reviewer of the company, and the row not already stamped with a transaction (a step run twice
 *     does nothing);
 *  2. prices it exactly as the Individual Transaction screen does: a Pay Item whose rule prices the entry
 *     (core/pay-components.ts deriveIndividualTxnAmountTx) is written with that price, otherwise the keyed amount;
 *  3. writes it through core/payroll-individual-txn.ts createIndividualTxnsBulkTx, the save Individual Transaction
 *     uses, so every existing check applies (Pay Item, company, payroll month and cycle, closed run, exclusion, last day),
 *     into the cycle chosen on the submission, with source 'submission' and the row's id as its source reference. payroll_individual_txn_source_ref_uq makes a
 *     second write of the same row impossible; a conflict finds the existing transaction and stamps it.
 * Writes run in a savepoint, so a refusal rolls back only that row's attempt and is recorded on the row.
 *
 * finalize sets the submission to Transferred (every row has a transaction) or Partly transferred, and records the
 * action and its event with counts only. Nothing here calculates pay: amounts are typed or priced by the Pay Item.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import type { BulkJobHandler, BulkJobStepOutcome } from './bulk-job-worker';
import type { BulkJobRow } from './bulk-job';
import { deriveIndividualTxnAmountTx } from './pay-components';
import { createIndividualTxnsBulkTx } from './payroll-individual-txn';
import { pgSqlState } from '../lib/db-error';
import { SUBMISSION_IMPORT_JOB_CHUNK, SUBMISSION_MAX_LINES, isTransferable, type SubmissionStatus, type TransferProblem } from '../lib/payroll-txn-submission-model';
import {
  PAYROLL_TXN_SUBMISSION_IMPORT_JOB, PAYROLL_TXN_SUBMISSION_TRANSFER_JOB, applySubmissionImportChunkTx, finalizeSubmissionImport, prepareSubmissionImport,
  type SubmissionImportChunk,
} from './payroll-txn-submission';

type Step = { lineId: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRANSIENT = new Set(['40001', '40P01', '55P03', '53300', '57P03']);
const KIND_TO_TXN: Record<string, 'earning' | 'deduction' | undefined> = { allowance: 'earning', non_payable: 'earning', deduction: 'deduction' };

/** The reason code stamped on a refused row (shown translated; never an amount or a person). */
export function transferErrorCode(e: unknown): TransferProblem {
  const state = pgSqlState(e);
  if (state === '42501') return 'forbidden';
  if (state === '23514' || state === '22P02') return 'invalid';
  const name = e instanceof Error ? e.name : '';
  const known: Record<string, TransferProblem | undefined> = {
    TxnAfterLeavingDateError: 'afterLastDay', CompanyMismatchError: 'otherCompany', EmploymentNotInBatchScopeError: 'notInRun',
    EmploymentNotActiveInPeriodError: 'notEmployed', PayrollExclusionCoversPeriodError: 'excluded', ComponentRequiredError: 'payItem',
    InvalidTxnComponentError: 'payItem', AmountNotPositiveError: 'amount', DuplicateTxnRowError: 'duplicate', InvalidTxnDateError: 'date',
    TxnEffectiveDateInvalidError: 'date', TxnQuantityRequiredError: 'quantity', EmployeeDailyRateUnavailableError: 'dailyRate',
    MissingTxnTargetError: 'noRun', InvalidPayPeriodError: 'month', InvalidTxnCycleError: 'cycle', BatchNotDraftError: 'runClosed',
  };
  const code = known[name];
  if (code) return code;
  if (/closed|not writable|locked/i.test(e instanceof Error ? e.message : '')) return 'runClosed';
  return 'refused';
}

type LineRow = { id: string; submission_id: string; company_id: string; employment_id: string; component_id: string; txn_date: string; unit: string | null;
  quantity: string | null; amount: string | null; remarks: string | null; txn_id: string | null; status: SubmissionStatus; pay_period: string; payroll_cycle_id: string | null;
  reference: string; is_reviewer: boolean; kind: string };

async function applyLineTx(tx: Tx, ctx: SessionContext, job: BulkJobRow, lineId: string): Promise<BulkJobStepOutcome> {
  const [line] = await tx.execute<LineRow>(sql`select l.id, l.submission_id, l.company_id, l.employment_id, l.component_id, l.txn_date::text as txn_date, l.unit,
      l.quantity::text as quantity, l.amount::text as amount, l.remarks, l.txn_id, x.status, x.pay_period, x.payroll_cycle_id, x.reference, p.kind::text as kind,
      x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[]) as is_reviewer
    from payroll_txn_submission_line l join payroll_txn_submission x on x.id = l.submission_id join pay_component p on p.id = l.component_id
    where l.id = ${lineId}::uuid and l.tenant_id = ${ctx.tenantId}::uuid for update of l`);
  if (!line) return { result: { o: 'skipped', r: 'gone' }, counters: { skipped: 1 } };
  if (line.txn_id) return { result: { o: 'skipped', r: 'alreadyTransferred' }, counters: { skipped: 1 } };
  if (!line.is_reviewer || !isTransferable(line.status)) {
    return { result: { o: 'skipped', r: 'notTransferable' }, counters: { skipped: 1 } };
  }
  const stamp = async (fields: { txnId?: string; error?: string }) => {
    await tx.execute(sql`update payroll_txn_submission_line set txn_id = ${fields.txnId ?? null}::uuid,
      transferred_at = ${fields.txnId ? sql`now()` : sql`null`}, transfer_error = ${fields.error ?? null}, updated_at = now() where id = ${line.id}::uuid`);
  };
  const kind = KIND_TO_TXN[line.kind];
  if (!kind) { await stamp({ error: 'payItem' }); return { result: { o: 'failed', r: 'payItem' }, counters: { failed: 1 } }; }
  const quantity = line.quantity == null ? null : Number(line.quantity);
  try {
    const ids = await tx.transaction(async (sp) => {
      const priced = await deriveIndividualTxnAmountTx(sp, ctx, { componentId: line.component_id, employmentId: line.employment_id, companyId: line.company_id,
        payPeriod: line.pay_period, quantity, unit: line.unit, effectiveDate: line.txn_date, profileDailyRate: 'lump' });
      const amount = priced.derived ? priced.amount : line.amount == null ? null : Number(line.amount);
      if (amount == null || !(amount > 0)) throw Object.assign(new Error('The Pay Item did not price this row.'), { name: 'AmountNotPositiveError' });
      const written = await createIndividualTxnsBulkTx(sp, ctx, {
        companyId: line.company_id, payPeriod: line.pay_period, employmentIds: [line.employment_id], refuseAfterLeavingDate: true, entry: 'lump',
        // The cycle chosen on the submission: the writer puts the row in that cycle's run and refuses a cycle that is not the company's.
        intendedCycleId: line.payroll_cycle_id,
        rows: [{ kind, txnDate: line.txn_date, amount, quantity, unit: line.unit, componentId: line.component_id,
          notes: [line.reference, line.remarks].filter(Boolean).join(' · ').slice(0, 500) || null, source: 'submission', sourceRef: line.id }],
      });
      return written.ids;
    });
    if (ids.length !== 1) throw new Error('The transaction was not written.');
    await stamp({ txnId: ids[0] });
    return { result: { o: 'transferred' }, counters: { transferred: 1 } };
  } catch (e) {
    const state = pgSqlState(e);
    if (state && TRANSIENT.has(state)) throw e;
    if (state === '23505') {
      // Written by an earlier attempt of this step: find it by its source reference and stamp it.
      const [existing] = await tx.execute<{ id: string }>(sql`select id from payroll_individual_txn where tenant_id = ${ctx.tenantId}::uuid
        and employment_id = ${line.employment_id}::uuid and source = 'submission' and source_ref = ${line.id} limit 1`);
      if (existing) { await stamp({ txnId: existing.id }); return { result: { o: 'transferred' }, counters: { transferred: 1 } }; }
    }
    const code = transferErrorCode(e);
    await stamp({ error: code });
    return { result: { o: 'failed', r: code }, counters: { failed: 1 } };
  }
}

function submissionIdOf(job: { input: unknown }): string {
  const id = (job.input as { submissionId?: unknown } | null)?.submissionId;
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error('This transfer is not valid. Start it again.');
  return id;
}

export const payrollTxnSubmissionTransferJobHandler: BulkJobHandler<Step> = {
  kind: PAYROLL_TXN_SUBMISSION_TRANSFER_JOB,
  mode: 'per-step',
  transientStepLimit: 20,
  phaseOf: () => 'transfer',
  // Identifiers only: the submission row, never an amount or an employee.
  stepRef: (step) => step.payload.lineId,
  async prepare(ctx, job) {
    const submissionId = submissionIdOf(job);
    const lines = await withTenant(ctx, (tx) => tx.execute<{ id: string; line_no: number }>(sql`select l.id, l.line_no from payroll_txn_submission_line l
      join payroll_txn_submission x on x.id = l.submission_id
      where l.submission_id = ${submissionId}::uuid and l.tenant_id = ${ctx.tenantId}::uuid and l.txn_id is null
        and x.status in ('confirmed', 'partly_transferred') and x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[])
      order by l.line_no limit ${SUBMISSION_MAX_LINES}`));
    if (!lines.length) return { refused: 'This submission has no rows left to transfer.' };
    return { steps: lines.map((l) => ({ kind: 'line', rowNum: Number(l.line_no), payload: { lineId: l.id } })), plan: { submissionId }, counters: { total: lines.length } };
  },
  async applyStepTx(tx, ctx, job, step) {
    if (!UUID.test(step.payload?.lineId ?? '')) throw new Error('This transfer is not valid. Start it again.');
    return applyLineTx(tx, ctx, job, step.payload.lineId);
  },
  async finalize(ctx, job) {
    const submissionId = submissionIdOf(job);
    return withTenant(ctx, async (tx) => {
      const [x] = await tx.execute<{ id: string; tenant_id: string; company_id: string; submitted_by: string; pay_period: string; reference: string; status: SubmissionStatus;
        version: number; round: number; total: number; done: number; failed: number; company: string | null }>(sql`
        select x.id, x.tenant_id, x.company_id, x.submitted_by, x.pay_period, x.reference, x.status, x.version, x.round,
          (select c.legal_name from company c where c.id = x.company_id) as company,
          (select count(*)::int from payroll_txn_submission_line l where l.submission_id = x.id) as total,
          (select count(*)::int from payroll_txn_submission_line l where l.submission_id = x.id and l.txn_id is not null) as done,
          (select count(*)::int from payroll_txn_submission_line l where l.submission_id = x.id and l.txn_id is null and l.transfer_error is not null) as failed
        from payroll_txn_submission x where x.id = ${submissionId}::uuid and x.tenant_id = ${ctx.tenantId}::uuid for update`);
      if (!x) return { result: { submissionId, status: null } };
      const counts = { rows: Number(x.total), transferred: Number(x.done), failed: Number(x.failed) };
      if (!isTransferable(x.status)) return { result: { submissionId, status: x.status, ...counts }, counters: counts };
      const next: SubmissionStatus = counts.transferred === counts.rows ? 'transferred' : counts.transferred > 0 ? 'partly_transferred' : x.status;
      if (counts.transferred > 0) {
        // At least one row has its Individual Transaction: the submission moves to (or stays at) Partly transferred, or Transferred.
        await tx.execute(sql`update payroll_txn_submission set status = ${next}, version = version + 1, updated_at = now(),
          transferred_by = ${ctx.userId ?? null}::uuid, transferred_at = ${next === 'transferred' ? sql`now()` : sql`transferred_at`}
          where id = ${x.id}::uuid and version = ${x.version}`);
        await tx.execute(sql`insert into payroll_txn_submission_action (tenant_id, submission_id, company_id, submitter_user_id, action, actor_user_id, actor_name, round, counts)
          values (${x.tenant_id}::uuid, ${x.id}::uuid, ${x.company_id}::uuid, ${x.submitted_by}::uuid, ${next},
            ${ctx.userId}::uuid, (select left(pe.full_name, 300) from app_user u join person pe on pe.id = u.person_id where u.id = ${ctx.userId}::uuid),
            ${x.round}, ${JSON.stringify(counts)}::jsonb)`);
      }
      // No row transferred: the submission stays Confirmed with each row's reason stamped; only the event records the attempt.
      const eventType = counts.transferred > 0 ? `payroll.txn-submission.${next.replace(/_/g, '-')}` : 'payroll.txn-submission.transfer-refused';
      await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'payroll-txn-submission', aggregateId: x.id, eventType,
        actor: actorOf(ctx), payload: { companyId: x.company_id, ...(x.company ? { company: x.company } : {}), payPeriod: x.pay_period, reference: x.reference, round: x.round, counts, jobId: job.id,
          // Plan point 7: the submitter is told only when this transfer changed the status (a retry that moves nothing new is silent).
          notify: counts.transferred > 0 && next !== x.status } });
      return { result: { submissionId, status: next, ...counts }, counters: counts };
    });
  },
};

/**
 * Board 6e7d2d2f (owner's answers, 19 Dec 2026), kept in this module with the transfer (the same payroll implementation
 * behind the payroll facade, wired by core/bulk-job-handlers.ts the same way) — a Transaction Submission file of more than 2,000 rows, added to the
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
function importSubmissionIdOf(job: { input: unknown }): string {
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
    const prepared = await prepareSubmissionImport(ctx, { id: job.id, submissionId: importSubmissionIdOf(job), content: job.source_content, chunk: SUBMISSION_IMPORT_JOB_CHUNK });
    if ('refused' in prepared) return { refused: prepared.refused };
    return {
      steps: prepared.chunks.map((chunk) => ({ kind: 'chunk', rowNum: chunk.lines[0]?.importRow ?? null, payload: chunk })),
      plan: prepared.plan, counters: prepared.counters,
    };
  },
  async applyStepTx(tx, ctx, job, step) {
    const r = await applySubmissionImportChunkTx(tx, ctx, { id: job.id, submissionId: importSubmissionIdOf(job) }, step.payload);
    return { counters: { added: r.added, refusedLater: r.refused } };
  },
  async finalize(ctx, job) {
    const result = await finalizeSubmissionImport(ctx, { id: job.id, submissionId: importSubmissionIdOf(job) });
    return { result, counters: { duplicates: result.duplicates } };
  },
};
