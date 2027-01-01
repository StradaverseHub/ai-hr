/**
 * Board 6e7d2d2f — the check before transfer, and the transfer of a confirmed Payroll Transaction Submission into Individual Transaction, as
 * the bulk-job kind 'payroll_txn_submission_transfer' (migration 10180, default lane). Admission is
 * core/payroll-txn-submission.ts startSubmissionTransfer: a payroll administrator of the company who did not send the
 * submission and has no pay of their own in it, while the payroll cycle HR chose for it still takes transactions, from a finished
 * check of the submission as it stands (payrollTxnSubmissionCheckJobHandler below) that names this job. The rows that check
 * refused are left out, and stamped with its reason at the end.
 *
 * ONE STEP PER ROW the check found valid, 'per-step': a refused row is stamped with its reason and the others go on.
 * Each step, under the reviewer's own session (the kernel's fenced transaction):
 *  1. reads the row and its submission again: the submission must still take a transfer, the caller still review the
 *     company, and the row be neither stamped with a transaction (a step run twice does nothing) nor closed;
 *  2. prices it exactly as the Individual Transaction screen does: a Pay Item whose rule prices the entry
 *     (core/pay-components.ts deriveIndividualTxnAmountTx) is written with that price, otherwise the keyed amount. A row
 *     whose keyed amount is not that price is refused, never corrected; so is one whose amount is no longer what the check
 *     recorded, or whose Pay Item could not be submitted any more (payItemEntry: archived, or paid by Pay Formula Builder);
 *  3. writes it through core/payroll-individual-txn.ts createIndividualTxnsBulkTx, the save Individual Transaction
 *     uses, so every existing check applies (Pay Item, company, payroll month and cycle, closed run, exclusion, last day),
 *     into the cycle HR chose on the submission, never without one (cycle_pending), with source 'submission' and the row's id as its source reference. payroll_individual_txn_source_ref_uq makes a
 *     second write of the same row impossible; a conflict finds the existing transaction and stamps it.
 * Writes run in a savepoint, so a refusal rolls back only that row's attempt and is recorded on the row.
 *
 * finalize sets the submission to Transferred (every row has a transaction), Partly transferred, or Transfer Failed (none
 * has), and records the action and its event with counts only; settle does the same when the job itself stopped. Nothing
 * here calculates pay: amounts are typed or priced by the Pay Item.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import type { BulkJobHandler, BulkJobStepOutcome } from './bulk-job-worker';
import type { BulkJobRow } from './bulk-job';
import { deriveIndividualTxnAmountTx, orpTotalsOfItemsTx } from './pay-components';
import { checkIndividualTxnRowsTx, createIndividualTxnsBulkTx } from './payroll-individual-txn';
import { pgSqlState } from '../lib/db-error';
import { SUBMISSION_AMOUNT_MAX, SUBMISSION_IMPORT_JOB_CHUNK, SUBMISSION_MAX_LINES, isTransferable, sameAmount, type SubmissionStatus, type TransferProblem } from '../lib/payroll-txn-submission-model';
import {
  PAYROLL_TXN_SUBMISSION_CHECK_JOB, PAYROLL_TXN_SUBMISSION_IMPORT_JOB, PAYROLL_TXN_SUBMISSION_TRANSFER_JOB, applySubmissionImportChunkTx, finalizeSubmissionImport,
  finishSubmissionCheck, payItemEntry, prepareSubmissionImport, writeTransferOutcomeTx,
  type SubmissionImportChunk,
} from './payroll-txn-submission';

type Step = { lineId: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRANSIENT = new Set(['40001', '40P01', '55P03', '53300', '57P03']);
const KIND_TO_TXN: Record<string, 'earning' | 'deduction' | undefined> = { allowance: 'earning', non_payable: 'earning', deduction: 'deduction' };

/** A refusal of this module's own, before the writer is asked. */
class RowRefusedError extends Error {
  constructor(readonly code: TransferProblem) { super(`Row refused: ${code}`); this.name = 'RowRefusedError'; }
}
/** What stops a row from being written with this amount, for the check and the transfer alike. `amount` is its Pay Item's
 *  price, or what was typed where nothing prices it. A typed amount that is not the price is HR's to settle: neither wins. */
function amountProblem(typed: string | null, amount: number): TransferProblem | null {
  if (!(amount <= SUBMISSION_AMOUNT_MAX)) return 'amountTooLarge';
  return typed != null && !sameAmount(typed, amount) ? 'amountDiffers' : null;
}

/** The reason code stamped on a refused row (shown translated; never an amount or a person). */
export function transferErrorCode(e: unknown): TransferProblem {
  if (e instanceof RowRefusedError) return e.code;
  const state = pgSqlState(e);
  if (state === '22003') return 'amountTooLarge';
  if (state === '42501') return 'forbidden';
  if (state === '23514' || state === '22P02') return 'invalid';
  const name = e instanceof Error ? e.name : '';
  const known: Record<string, TransferProblem | undefined> = {
    TxnAfterLeavingDateError: 'afterLastDay', CompanyMismatchError: 'otherCompany', EmploymentNotInBatchScopeError: 'notInRun',
    PayComponentCompanyError: 'payItem', PayComponentCalculationPendingError: 'payItem', PayItemReadsSavedFormulaError: 'payItem',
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
  quantity: string | null; amount: string | null; remarks: string | null; txn_id: string | null; closed_at: Date | string | null; status: SubmissionStatus; pay_period: string; cycle_pending: boolean; payroll_cycle_id: string | null;
  reference: string; is_reviewer: boolean; checked_amount: string | null } & PayItemFacts;
type PayItemFacts = Parameters<typeof payItemEntry>[0];

async function applyLineTx(tx: Tx, ctx: SessionContext, job: BulkJobRow, lineId: string): Promise<BulkJobStepOutcome> {
  const [line] = await tx.execute<LineRow>(sql`select l.id, l.submission_id, l.company_id, l.employment_id, l.component_id, l.txn_date::text as txn_date, l.unit,
      l.quantity::text as quantity, l.amount::text as amount, l.remarks, l.txn_id, l.closed_at, x.status, x.pay_period, x.cycle_pending, x.payroll_cycle_id, x.reference, p.kind::text as kind, p.rule, p.archived_at is not null as archived,
      (select c.amount::text from payroll_txn_submission_check k join payroll_txn_submission_check_line c on c.submission_id = k.submission_id and c.job_id = k.job_id
        where k.submission_id = l.submission_id and k.transfer_job_id = ${job.id}::uuid and c.line_id = l.id and c.problem is null) as checked_amount,
      x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[]) as is_reviewer
    from payroll_txn_submission_line l join payroll_txn_submission x on x.id = l.submission_id join pay_component p on p.id = l.component_id
    where l.id = ${lineId}::uuid and l.tenant_id = ${ctx.tenantId}::uuid for update of l`);
  if (!line) return { result: { o: 'skipped', r: 'gone' }, counters: { skipped: 1 } };
  if (line.txn_id) return { result: { o: 'skipped', r: 'alreadyTransferred' }, counters: { skipped: 1 } };
  // Not chosen yet is asked first: no cycle on the submission would otherwise read as the regular payroll.
  if (line.cycle_pending || !line.is_reviewer || !isTransferable(line.status) || line.closed_at) {
    return { result: { o: 'skipped', r: 'notTransferable' }, counters: { skipped: 1 } };
  }
  const stamp = async (fields: { txnId?: string; error?: string }) => {
    await tx.execute(sql`update payroll_txn_submission_line set txn_id = ${fields.txnId ?? null}::uuid,
      transferred_at = ${fields.txnId ? sql`now()` : sql`null`}, transfer_error = ${fields.error ?? null}, updated_at = now() where id = ${line.id}::uuid`);
  };
  const kind = KIND_TO_TXN[line.kind];
  if (!kind || !payItemEntry(line)) { await stamp({ error: 'payItem' }); return { result: { o: 'failed', r: 'payItem' }, counters: { failed: 1 } }; }
  const quantity = line.quantity == null ? null : Number(line.quantity);
  try {
    const ids = await tx.transaction(async (sp) => {
      // db45b286 — an amount worked out from an ORP total is priced as the check priced it: without the rows this same
      // transfer has already written. Otherwise the second row of an employee would be refused as "price changed".
      const exceptTxnIds = line.rule && (await orpTotalsOfItemsTx(sp, ctx, [line.component_id])).needs.size
        ? (await sp.execute<{ txn_id: string }>(sql`select l.txn_id from payroll_txn_submission_check k
            join payroll_txn_submission_check_line c on c.submission_id = k.submission_id and c.job_id = k.job_id
            join payroll_txn_submission_line l on l.id = c.line_id
            where k.submission_id = ${line.submission_id}::uuid and k.transfer_job_id = ${job.id}::uuid and l.txn_id is not null`)).map((r) => r.txn_id)
        : [];
      const priced = await deriveIndividualTxnAmountTx(sp, ctx, { componentId: line.component_id, employmentId: line.employment_id, companyId: line.company_id,
        payPeriod: line.pay_period, quantity, unit: line.unit, effectiveDate: line.txn_date, profileDailyRate: 'lump', cycleId: line.payroll_cycle_id, exceptTxnIds });
      const amount = priced.derived ? priced.amount : line.amount == null ? null : Number(line.amount);
      if (amount == null || !(amount > 0)) throw Object.assign(new Error('The Pay Item did not price this row.'), { name: 'AmountNotPositiveError' });
      const problem = amountProblem(line.amount, amount) ?? (line.checked_amount != null && sameAmount(line.checked_amount, amount) ? null : 'priceChanged');
      if (problem) throw new RowRefusedError(problem);
      const written = await createIndividualTxnsBulkTx(sp, ctx, {
        companyId: line.company_id, payPeriod: line.pay_period, employmentIds: [line.employment_id], refuseAfterLeavingDate: true, entry: 'lump',
        // The cycle HR chose on the submission (null: the regular payroll): the writer puts the row in that cycle's run and refuses a cycle that is not the company's.
        intendedCycleId: line.payroll_cycle_id, exceptTxnIds,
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
    // The rows the check behind this job found valid, and nothing else: what HR was shown is what is transferred.
    const lines = await withTenant(ctx, (tx) => tx.execute<{ id: string; line_no: number }>(sql`select l.id, l.line_no from payroll_txn_submission_check k
      join payroll_txn_submission x on x.id = k.submission_id
      join payroll_txn_submission_line l on l.submission_id = x.id
      join payroll_txn_submission_check_line c on c.line_id = l.id and c.job_id = k.job_id and c.problem is null
      where k.submission_id = ${submissionId}::uuid and k.transfer_job_id = ${job.id}::uuid and l.tenant_id = ${ctx.tenantId}::uuid and l.txn_id is null and l.closed_at is null
        and not x.cycle_pending and x.status in ('confirmed', 'transfer_failed', 'partly_transferred') and x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[])
      order by l.line_no limit ${SUBMISSION_MAX_LINES}`));
    if (!lines.length) return { refused: 'This submission has no rows left to transfer.' };
    return { steps: lines.map((l) => ({ kind: 'line', rowNum: Number(l.line_no), payload: { lineId: l.id } })), plan: { submissionId }, counters: { total: lines.length } };
  },
  async applyStepTx(tx, ctx, job, step) {
    if (!UUID.test(step.payload?.lineId ?? '')) throw new Error('This transfer is not valid. Start it again.');
    return applyLineTx(tx, ctx, job, step.payload.lineId);
  },
  async finalize(ctx, job) {
    const outcome = await withTenant(ctx, (tx) => recordTransferOutcomeTx(tx, ctx, job));
    const counters: Record<string, number> = outcome.status ? { rows: outcome.rows, transferred: outcome.transferred, failed: outcome.failed } : {};
    return { result: outcome, counters };
  },
  // The job stopped before it could finish (its budget ran out, or it was cancelled): the rows it did transfer are on
  // record, so the submission says what happened. Without the person's access any more, the next action of another payroll
  // administrator does (core/payroll-txn-submission.ts recordMissedOutcomeTx).
  async settle(ctx, job, unit) {
    if (job.state === 'completed' || !ctx) return;
    await withTenant(ctx, async (tx) => { await unit.fenceTx(tx); await recordTransferOutcomeTx(tx, ctx, job); });
  },
};

type TransferOutcome = { submissionId: string; status: SubmissionStatus | null; rows: number; transferred: number; failed: number };
/** What a transfer came to, recorded once per transfer on the submission, its rows, its history and one event. */
async function recordTransferOutcomeTx(tx: Tx, ctx: SessionContext, job: BulkJobRow): Promise<TransferOutcome> {
  const submissionId = submissionIdOf(job);
  const [x] = await tx.execute<Parameters<typeof writeTransferOutcomeTx>[2] & { last_action: string | null }>(sql`
    select x.id, x.tenant_id, x.company_id, x.submitted_by, x.pay_period, x.reference, x.status, x.version, x.round,
      (select c.legal_name from company c where c.id = x.company_id) as company,
      (select a.action from payroll_txn_submission_action a where a.submission_id = x.id order by a.created_at desc, a.id desc limit 1) as last_action
    from payroll_txn_submission x where x.id = ${submissionId}::uuid and x.tenant_id = ${ctx.tenantId}::uuid and x.transfer_job_id = ${job.id}::uuid for update`);
  if (!x) return { submissionId, status: null, rows: 0, transferred: 0, failed: 0 };
  // This transfer is the submission's current one, and its outcome is not on record yet.
  const due = isTransferable(x.status) && x.last_action === 'transfer_started';
  // The rows the check refused, which HR left out knowingly, carry its reason.
  if (due) await tx.execute(sql`update payroll_txn_submission_line l set transfer_error = c.problem, updated_at = now()
    from payroll_txn_submission_check k join payroll_txn_submission_check_line c on c.submission_id = k.submission_id and c.job_id = k.job_id and c.problem is not null
    where k.submission_id = ${x.id}::uuid and k.transfer_job_id = ${job.id}::uuid and l.id = c.line_id and l.submission_id = ${x.id}::uuid and l.txn_id is null and l.closed_at is null`);
  const [n] = await tx.execute<{ total: number; done: number; failed: number }>(sql`select count(*)::int as total, count(*) filter (where txn_id is not null)::int as done,
      count(*) filter (where txn_id is null and transfer_error is not null)::int as failed
    from payroll_txn_submission_line where submission_id = ${x.id}::uuid`);
  const counts = { rows: Number(n?.total ?? 0), transferred: Number(n?.done ?? 0), failed: Number(n?.failed ?? 0) };
  if (!due) return { submissionId, status: x.status, ...counts };
  const { status } = await writeTransferOutcomeTx(tx, ctx, x, counts, job.id);
  return { submissionId, status, ...counts };
}

// ── Check before transfer (stage 2) ─────────────────────────────────────────────────────────────────────────────────
/** Rows checked per step: a row whose Pay Item prices it is priced one at a time, so a step stays short. */
const SUBMISSION_CHECK_CHUNK = 100;
type CheckStep = { from: number; to: number };

/**
 * Board 6e7d2d2f (plan revision 2, stage 2) — "Check before transfer" as the bulk-job kind 'payroll_txn_submission_check'
 * (migration 10490, default lane). Admission is core/payroll-txn-submission.ts startSubmissionCheck, which names the job on
 * the submission's check record. It WRITES NO PAYROLL ROW: each step asks core/payroll-individual-txn.ts
 * checkIndividualTxnRowsTx what the Individual Transaction writer would answer for a chunk of rows, adds the transfer's own
 * refusals (payItemEntry, amountProblem), looks for Individual Transaction rows HR keyed meanwhile (same employee, Pay Item
 * and the amount the row would be written with, or its quantity where it has none; for a row the Pay Item prices also the
 * same quantity at the amount that calculation was saved as before 80728604), and records both on the check's own rows,
 * which only the company's payroll administrators read. A check replaced by a newer one, or whose submission changed since,
 * records nothing more. The transfer decides every row again.
 */
export const payrollTxnSubmissionCheckJobHandler: BulkJobHandler<CheckStep> = {
  kind: PAYROLL_TXN_SUBMISSION_CHECK_JOB,
  mode: 'per-step',
  transientStepLimit: 20,
  phaseOf: () => 'check',
  // Up to 1,000 rows finish while the person watches the page; a larger check tells them when it is done.
  quietNotice: (job) => Number(job.steps_total ?? 0) <= 10,
  stepRef: (step) => String(step.payload?.from ?? ''),
  async prepare(ctx, job) {
    const submissionId = submissionIdOf(job);
    const lines = await withTenant(ctx, (tx) => tx.execute<{ line_no: number }>(sql`select l.line_no from payroll_txn_submission_check k
      join payroll_txn_submission x on x.id = k.submission_id and x.version = k.submission_version
      join payroll_txn_submission_line l on l.submission_id = x.id
      where k.submission_id = ${submissionId}::uuid and k.job_id = ${job.id}::uuid and k.tenant_id = ${ctx.tenantId}::uuid and l.txn_id is null and l.closed_at is null
        and not x.cycle_pending and x.status in ('confirmed', 'transfer_failed', 'partly_transferred') and x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[])
      order by l.line_no limit ${SUBMISSION_MAX_LINES}`), { readOnlySnapshot: true });
    if (!lines.length) return { refused: 'This submission has no rows left to transfer.' };
    const steps = [];
    for (let i = 0; i < lines.length; i += SUBMISSION_CHECK_CHUNK) {
      const part = lines.slice(i, i + SUBMISSION_CHECK_CHUNK);
      const from = Number(part[0].line_no);
      steps.push({ kind: 'rows', rowNum: from, payload: { from, to: Number(part[part.length - 1].line_no) } });
    }
    return { steps, plan: { submissionId }, counters: { total: lines.length } };
  },
  async applyStepTx(tx, ctx, job, step): Promise<BulkJobStepOutcome> {
    const submissionId = submissionIdOf(job), { from, to } = step.payload ?? {};
    if (!Number.isInteger(from) || !Number.isInteger(to)) throw new Error('This check is not valid. Start it again.');
    const lines = await tx.execute<{ id: string; company_id: string; employment_id: string; component_id: string; txn_date: string; unit: string | null; quantity: string | null;
      amount: string | null; pay_period: string; payroll_cycle_id: string | null } & PayItemFacts>(sql`
      select l.id, l.company_id, l.employment_id, l.component_id, l.txn_date::text as txn_date, l.unit, l.quantity::text as quantity, l.amount::text as amount, x.pay_period,
        x.payroll_cycle_id, p.kind::text as kind, p.rule, p.archived_at is not null as archived
      from payroll_txn_submission_check k join payroll_txn_submission x on x.id = k.submission_id and x.version = k.submission_version
      join payroll_txn_submission_line l on l.submission_id = x.id join pay_component p on p.id = l.component_id
      where k.submission_id = ${submissionId}::uuid and k.job_id = ${job.id}::uuid and k.tenant_id = ${ctx.tenantId}::uuid and not x.cycle_pending
        and x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[]) and l.txn_id is null and l.closed_at is null
        and l.line_no between ${from} and ${to} order by l.line_no`);
    if (!lines.length) return { result: { o: 'skipped', r: 'superseded' }, counters: {} };
    const num = (v: string | null) => (v == null ? null : Number(v));
    const { company_id: companyId, pay_period: payPeriod } = lines[0];
    const found = await checkIndividualTxnRowsTx(tx, ctx, { companyId, payPeriod, intendedCycleId: lines[0].payroll_cycle_id,
      rows: lines.map((l) => ({ employmentId: l.employment_id, componentId: l.component_id, txnDate: l.txn_date, amount: num(l.amount), quantity: num(l.quantity), unit: l.unit })) });
    const answers = lines.map((l, i) => {
      const r = found[i];
      if (!r.ok) { const state = pgSqlState(r.error); if (state && TRANSIENT.has(state)) throw r.error; }
      const problem = !payItemEntry(l) ? 'payItem' : r.ok ? amountProblem(l.amount, r.amount) : transferErrorCode(r.error);
      // The calculated amount is kept where the row can be written with it, and beside a typed one that differs from it.
      return { line_id: l.id, employment_id: l.employment_id, component_id: l.component_id, quantity: l.quantity, unit: l.unit, problem,
        amount_before: r.ok && r.amountBefore !== undefined ? r.amountBefore.toFixed(2) : null,
        amount: r.ok && (!problem || problem === 'amountDiffers') ? r.amount.toFixed(2) : l.amount };
    });
    const [n] = await tx.execute<{ invalid: number; same: number }>(sql`with found as materialized (
        select * from jsonb_to_recordset(${JSON.stringify(answers)}::jsonb) a(line_id uuid, employment_id uuid, component_id uuid, quantity numeric, unit text, problem text, amount numeric, amount_before numeric)
      ), keyed as materialized (
        select t.id, t.employment_id, t.component_id, t.amount, t.quantity, t.unit, t.created_at from payroll_individual_txn t
        where t.tenant_id = ${ctx.tenantId}::uuid and t.employment_id in (select employment_id from found) and t.component_id is not null
          and (t.batch_id in (select b.id from payroll_batch b where b.tenant_id = ${ctx.tenantId}::uuid and b.company_id = ${companyId}::uuid and b.pay_period = ${payPeriod})
            or (t.batch_id is null and t.company_id = ${companyId}::uuid and t.pay_period = ${payPeriod}))
      ), put as (
        insert into payroll_txn_submission_check_line (line_id, submission_id, tenant_id, company_id, job_id, problem, amount, same_txn_id)
        select f.line_id, ${submissionId}::uuid, ${ctx.tenantId}::uuid, ${companyId}::uuid, ${job.id}::uuid, f.problem, f.amount,
          (select t.id from keyed t where t.employment_id = f.employment_id and t.component_id = f.component_id
            and case when f.amount is not null then t.amount = f.amount
                or (t.amount = f.amount_before and t.quantity is not distinct from f.quantity and (t.quantity is null or t.unit is not distinct from f.unit))
              else f.quantity is not null and t.quantity = f.quantity end
            order by t.amount is distinct from f.amount, t.created_at, t.id limit 1)
        from found f
        on conflict (line_id) do update set job_id = excluded.job_id, problem = excluded.problem, amount = excluded.amount, same_txn_id = excluded.same_txn_id
        returning problem, same_txn_id
      ) select count(problem)::int as invalid, count(same_txn_id)::int as same from put`);
    const invalid = Number(n?.invalid ?? 0);
    return { result: { o: 'checked' }, counters: { valid: answers.length - invalid, invalid, same: Number(n?.same ?? 0) } };
  },
  async finalize(ctx, job) {
    const result = await finishSubmissionCheck(ctx, { id: job.id, submissionId: submissionIdOf(job) });
    return { result, counters: {} };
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
