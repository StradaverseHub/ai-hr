/**
 * d8da094f — MARK OPEN PROCESSED RUNS THAT PAID A MULTI-RATE MONTH AT A SINGLE BASIC SALARY RATE.
 *
 * NOT PART OF THE DEPLOY, AND NOT RUN BY THE BUILD. From this release payroll pays a month with more than one
 * Basic Salary rate part by part (lib/payroll-basic.ts `payrollBasicSplit`) for every monthly-rated employee.
 * Before it, unless a payroll policy had the old switch on, the newest rate was paid for the whole month. This
 * one-off script sets the EXISTING recalculation mark through `markBatchNeedsRecalc` (the Payroll Process list's
 * "Reprocess Required") so HR reviews and reprocesses. It recalculates nothing. Run it, and record its count in
 * the release evidence, separately from the deployment:
 *
 *   cd /opt/ai-hr && set -a && . ./.env.production && set +a \
 *     && AIHR_DB_PROCESS_ROLE=worker node --conditions=react-server --import tsx scripts/mark-basic-split-recalc-d8da094f.ts   # read-only count (default)
 *   …same, with --apply, to mark. (react-server: the payroll service graph imports `server-only`.)
 *
 * WHICH ROWS (one set-wise read finds them; no per-company or per-employee query loop):
 *   - a payslip in a REGULAR run that is still PROCESSED or PROCESSING (never a draft, never a closed run, never an
 *     imported history run), so closed payroll, payslips and statutory records are never touched;
 *   - whose employment has a non-superseded MONTHLY compensation record starting inside the slip's salary window
 *     (its recorded statutory.reportContext.proration.window, else the calendar month), after its first day, with
 *     a Basic Salary different from the record before it: the only shape the split changes;
 *   - whose payslip is still the old calculation: it carries no statutory.basicSegments stamp;
 *   - and that is not already in the run's recalculation set.
 * The last two conditions make it idempotent: a second run before reprocessing finds the employee already marked,
 * and after reprocessing the payslip carries basicSegments, so nothing is selected again. A change after a
 * leaver's last payable day can select a slip whose figure will not move; reprocessing then reports it unchanged.
 */
import { sql } from 'drizzle-orm';
import { createDb, type Db, type SessionContext } from '../db/client';
import { markBatchNeedsRecalc } from '../packs/payroll/service';

export type BasicSplitTarget = {
  tenantId: string; companyId: string; batchId: string; payPeriod: string; runSeq: number; batchStatus: string; employmentIds: string[];
};
export type BasicSplitReport = {
  apply: boolean;
  /** Runs and the employments in each that would be (or were) marked. */
  targets: BasicSplitTarget[];
  /** Distinct (run, employment) pairs selected. This is the count for the release evidence. */
  count: number;
  /** Runs whose recalculation set was extended. 0 in count mode. */
  marked: number;
};

const WINDOW_START = sql`coalesce((p.statutory #>> '{reportContext,proration,window,from}')::date, to_date(b.pay_period || '-01', 'YYYY-MM-DD'))`;
const WINDOW_END = sql`coalesce((p.statutory #>> '{reportContext,proration,window,to}')::date,
  (to_date(b.pay_period || '-01', 'YYYY-MM-DD') + interval '1 month' - interval '1 day')::date)`;

/** `db` is an OWNER-role connection; the caller owns its lifetime (the CLI below opens and closes one). */
export async function runBasicSplitRecalcMark(db: Db, opts: { apply: boolean } = { apply: false }): Promise<BasicSplitReport> {
  const rows = await db.execute<{ tenant_id: string; company_id: string; batch_id: string; pay_period: string; run_seq: number; status: string; employment_ids: string[] }>(sql`
    WITH rate_change AS (
      SELECT c.employment_id, c.valid_from, c.pay_mode,
             c.basic_salary IS DISTINCT FROM lag(c.basic_salary) OVER (PARTITION BY c.employment_id ORDER BY c.valid_from, c.id) AS changed,
             lag(c.pay_mode) OVER (PARTITION BY c.employment_id ORDER BY c.valid_from, c.id) AS prior_mode
        FROM compensation c
       WHERE c.superseded_at IS NULL
    )
    SELECT b.tenant_id, b.company_id, b.id AS batch_id, b.pay_period, b.run_seq, b.status,
           jsonb_agg(DISTINCT p.employment_id ORDER BY p.employment_id) AS employment_ids
      FROM payroll_batch b
      JOIN payslip p ON p.batch_id = b.id
     WHERE b.status IN ('processed', 'processing') AND b.run_type = 'regular' AND b.history_import_attempt_id IS NULL
       AND (p.statutory -> 'basicSegments') IS NULL
       AND NOT (coalesce(b.recalc_employment_ids, '[]'::jsonb) ? p.employment_id::text)
       AND EXISTS (
         SELECT 1 FROM rate_change r
          WHERE r.employment_id = p.employment_id AND r.changed AND r.prior_mode = 'monthly' AND r.pay_mode = 'monthly'
            AND r.valid_from > ${WINDOW_START} AND r.valid_from <= ${WINDOW_END})
     GROUP BY b.tenant_id, b.company_id, b.id, b.pay_period, b.run_seq, b.status
     ORDER BY b.tenant_id, b.company_id, b.pay_period, b.run_seq, b.id`);
  const targets: BasicSplitTarget[] = rows.map((r) => ({
    tenantId: r.tenant_id, companyId: r.company_id, batchId: r.batch_id, payPeriod: r.pay_period, runSeq: Number(r.run_seq),
    batchStatus: r.status, employmentIds: r.employment_ids,
  }));
  const count = targets.reduce((sum, t) => sum + t.employmentIds.length, 0);
  let marked = 0;
  if (opts.apply && targets.length) {
    // One transaction. markBatchNeedsRecalc locks each run row, merges into its existing set (never dropping an
    // employment someone else marked), keeps the first mark's instant, skips a run that is no longer processed,
    // and records the same `payroll-batch.recalc-required` event as the in-app writers, as a system actor.
    await db.transaction(async (tx) => {
      for (const target of targets) {
        const ctx: SessionContext = { tenantId: target.tenantId };
        await markBatchNeedsRecalc(tx, ctx, { batchId: target.batchId, employmentIds: target.employmentIds, category: 'compensation' });
        marked++;
      }
    });
  }
  return { apply: opts.apply, targets, count, marked };
}

if (process.argv[1]?.endsWith('mark-basic-split-recalc-d8da094f.ts')) {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    console.error('mark-basic-split-recalc-d8da094f requires MIGRATION_DATABASE_URL (owner role).');
    process.exit(1);
  }
  const owner = createDb(url);
  runBasicSplitRecalcMark(owner.db, { apply: process.argv.includes('--apply') })
    .then(async (r) => {
      console.log(`d8da094f Basic Salary split recalculation mark — mode=${r.apply ? 'APPLY' : 'COUNT ONLY'}`);
      console.log(`${r.apply ? 'Marked' : 'Would mark'} ${r.count} employee(s) in ${r.targets.length} open processed run(s):`);
      for (const t of r.targets) console.log(`  tenant ${t.tenantId} company ${t.companyId} ${t.payPeriod} run #${t.runSeq} (${t.batchId}, ${t.batchStatus}): ${t.employmentIds.join(', ')}`);
      console.log(r.apply ? `Updated ${r.marked} run(s).` : 'Nothing was written. Re-run with --apply to mark.');
      await owner.client.end();
      process.exit(0);
    })
    .catch((e) => { console.error(e); process.exit(1); });
}
