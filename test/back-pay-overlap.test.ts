/**
 * Back Pay: two requests at the same moment for one company never pay a salary change twice.
 *
 * THE FAULT. Calculate read the waiting changes, worked them out and saved a run, and nothing held a second Calculate back
 * meanwhile. Both saw the same changes as waiting, both saved a full run, and approving both paid the change twice. Verify
 * and Cancel had the same gap: each read the run's status first and wrote a new one later, over whatever an approval had
 * done in between.
 * THE RULE NOW. One company's Back Pay does one thing at a time. The second request starts when the first one is saved, so
 * it sees that run.
 *
 * THE SAME FAULT AGAINST PAYROLL. Cancel takes its money out of the month it was posted to, which it may do only while that
 * month's payroll run is a draft. Payroll could be processed between that check and the removal: the payslip kept the back
 * pay of a cancelled run, and the change was paid again. Cancel now takes the month's payroll lock before it checks.
 *
 * Every overlap here is real and in a fixed order: another connection holds a row that the first request needs before it
 * can finish. The row is let go only when PostgreSQL itself reports the second request as waiting too, or when the second
 * one has already finished in the middle of the first.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { ACCESS_CONFIGURATION_LOCK_WAIT_MS } from '../core/access-configuration-lock';
import {
  approveAndPostBackPay, BackPayNothingToCalculateError, BackPayStatusError, BackPayTargetRunNotDraftError, calculateBackPay,
  cancelBackPayRun, detectArrears, verifyBackPayRun,
} from '../core/back-pay';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { seedPayComponentCatalog } from '../core/pay-components';
import { closeBatch, createBatch, generatePayslips } from '../core/payroll';
import { payrollProcessJobHandler, requestPayrollProcessing } from '../core/payroll-processing-job';
import { pgSqlState } from '../lib/db-error';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const MARCH = '2026-03', APRIL = '2026-04';

describe('two Back Pay requests at the same moment', () => {
  let base: Base;
  /** Two people in HR. */
  let ctx: SessionContext, colleague: SessionContext;
  let icSeq = 0;
  beforeAll(migrateTestDb);
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    await setModule(base.tenantId, 'typed_pay_components', 'active');
    await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
    ctx = await entitledCtx(base);
    colleague = { ...ctx, userId: await createAppUser(base.tenantId, null, 'hr_admin') };
    await seedPayComponentCatalog(ctx);
  });
  afterAll(closeAll);

  /** An employee on 5,000 whose March is a real payroll run, paid and closed. */
  async function paidInMarch(at: { companyId: string; departmentId: string } = { companyId: base.companyId, departmentId: base.deptA }) {
    const { employmentId, personId } = await hireEmployee(ctx, {
      person: { fullName: 'Fictional Ann', primaryEmail: `${randomUUID()}@back-pay-overlap.test` }, ...at, employmentType: 'full_time', hiredOn: '2026-01-01',
    });
    await setCompensation(ctx, { employmentId, basicSalary: 5000, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
    icSeq += 1;
    await setStatutoryProfileMY(ctx, { personId, icNumber: `9001010${String(icSeq).padStart(5, '0')}` });
    const { batchId } = await createBatch(ctx, { companyId: at.companyId, payPeriod: MARCH });
    await generatePayslips(ctx, { batchId });
    await closeBatch(ctx, { batchId });
    return { employmentId, batchId };
  }
  const change = async (employmentId: string, basicSalary: number, effectiveFrom: string) =>
    (await setCompensation(ctx, { employmentId, basicSalary, effectiveFrom })).compensationId;
  const calculate = (who = ctx, compensationIds?: string[], companyId = base.companyId) =>
    calculateBackPay(who, { companyId, targetPayPeriod: APRIL, compensationIds });
  const waiting = async () => (await detectArrears(ctx, { companyId: base.companyId })).map((c) => c.compensationId);
  const runs = () => owner.db.select().from(schema.backPayRun).orderBy(schema.backPayRun.createdAt);
  /** What reached April's payroll: earnings less deductions. */
  const inApril = async () => (await owner.db.select().from(schema.payrollIndividualTxn).orderBy(schema.payrollIndividualTxn.createdAt))
    .map((t) => (t.kind === 'deduction' ? -1 : 1) * Number(t.amount));
  const payslips = (batchId: string) => owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId)).orderBy(schema.payslip.id);

  /** Wait until PostgreSQL reports this many requests of this database as held back by another one, or until `over`. */
  async function untilHeldBack(count: number, over = () => false) {
    for (let i = 0; i < 1500; i++) {
      const [row] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity
        where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0`);
      if (row.n === count || over()) return;
      await new Promise((next) => setTimeout(next, 10));
    }
    throw new Error(`Expected ${count} requests to be held back`);
  }
  /** Hold a row on a connection of its own until `release`. */
  async function hold(row: SQL) {
    let held!: () => void, release!: () => void;
    const taken = new Promise<void>((yes) => { held = yes; }), finish = new Promise<void>((yes) => { release = yes; });
    const done = owner.db.transaction(async (tx) => { await tx.execute(row); held(); await finish; });
    await Promise.race([taken, done]);
    return async () => { release(); await done; };
  }
  /** Every new Back Pay run needs its company's row, and every new status needs the run's own row. */
  const companyRow = () => sql`select 1 from company where id = ${base.companyId}::uuid for update`;
  const runRow = (runId: string) => sql`select 1 from back_pay_run where id = ${runId}::uuid for update`;
  /** Both requests under way at once: the first one first, and not finished before the second one waits or is done. */
  async function overlap<A, B>(row: SQL, first: () => Promise<A>, second: () => Promise<B>) {
    const release = await hold(row);
    const started: Promise<unknown>[] = [];
    const start = <T,>(work: () => Promise<T>) => { const p = work(); started.push(p.catch(() => undefined)); return p; };
    try {
      const one = start(first);
      await untilHeldBack(1);
      const two = start(second);
      let done = false;
      void two.then(() => { done = true; }, () => { done = true; });
      await untilHeldBack(2, () => done);
      await release();
      return await Promise.allSettled([one, two]);
    } finally {
      await release();
      await Promise.all(started);
    }
  }

  it('Calculate twice: the second finds nothing left, and the change is paid once', async () => {
    const { employmentId, batchId } = await paidInMarch();
    const paid = await payslips(batchId);
    await change(employmentId, 6000, `${MARCH}-01`);

    const [, second] = await overlap(companyRow(), () => calculate(), () => calculate(colleague));
    // HR approves every run that was saved. 6,000 less the 5,000 March paid is owed, once.
    for (const run of await runs()) await approveAndPostBackPay(ctx, { runId: run.id });
    expect(await inApril()).toEqual([1000]);
    expect(await runs()).toHaveLength(1);
    expect(second).toMatchObject({ status: 'rejected', reason: expect.any(BackPayNothingToCalculateError) });
    expect(await waiting()).toEqual([]);
    expect(await payslips(batchId)).toEqual(paid);
  });

  it('Calculate for one ticked change and for everything: the second takes only what is left', async () => {
    const { employmentId } = await paidInMarch();
    const first = await change(employmentId, 5500, `${MARCH}-01`);
    await change(employmentId, 6000, `${MARCH}-16`);

    const settled = await overlap(companyRow(), () => calculate(ctx, [first]), () => calculate(colleague));
    // 5,500 for 15 days and 6,000 for 16 of March's 31 is 5,758.06, so 758.06 is owed: 500.00 for the first change.
    expect(settled.map((s) => (s.status === 'fulfilled' ? s.value.total : s.reason))).toEqual([500, 258.06]);
    for (const run of await runs()) await approveAndPostBackPay(ctx, { runId: run.id });
    expect(await inApril()).toEqual([500, 258.06]);
    expect(await waiting()).toEqual([]);
  });

  const answer = (s: PromiseSettledResult<unknown>) => (s.status === 'fulfilled' ? 'done'
    : s.reason instanceof BackPayStatusError || s.reason instanceof BackPayTargetRunNotDraftError ? `refused: ${s.reason.status}` : s.reason);
  const request = {
    approve: (runId: string) => approveAndPostBackPay(ctx, { runId }),
    cancel: (runId: string) => cancelBackPayRun(colleague, { runId }),
    verify: (runId: string) => verifyBackPayRun(colleague, { runId }),
  };
  it.each([
    { first: 'approve', second: 'approve', then: 'refused: posted', status: 'posted', april: [1000] },
    // The run was posted by then, so Cancel takes its money out of April again.
    { first: 'approve', second: 'cancel', then: 'done', status: 'cancelled', april: [] },
    { first: 'approve', second: 'verify', then: 'refused: posted', status: 'posted', april: [1000] },
    { first: 'cancel', second: 'approve', then: 'refused: cancelled', status: 'cancelled', april: [] },
    { first: 'cancel', second: 'verify', then: 'refused: cancelled', status: 'cancelled', april: [] },
    { first: 'cancel', second: 'cancel', then: 'refused: cancelled', status: 'cancelled', april: [] },
  ] as const)('$first and $second of one run: the second is $then, and the change is paid once', async ({ first, second, then, status, april }) => {
    const { employmentId } = await paidInMarch();
    await change(employmentId, 6000, `${MARCH}-01`);
    const { runId } = await calculate();

    const settled = await overlap<unknown, unknown>(runRow(runId), () => request[first](runId), () => request[second](runId));
    const after = { answers: settled.map(answer), status: (await runs())[0].status, april: await inApril() };
    // HR carries on: approve this run if it still can be, and calculate and approve whatever is waiting again.
    await approveAndPostBackPay(ctx, { runId }).catch(() => undefined);
    if ((await waiting()).length > 0) await approveAndPostBackPay(ctx, { runId: (await calculate()).runId });
    expect({ ...after, paidInTheEnd: await inApril() }).toEqual({ answers: ['done', then], status, april, paidInTheEnd: [1000] });
  });

  it('a Calculate in one company does not hold another company back', async () => {
    const { employmentId } = await paidInMarch();
    const [other] = await owner.db.insert(schema.company).values({ tenantId: base.tenantId, legalName: 'Fictional Other Sdn Bhd', country: 'MY' }).returning({ id: schema.company.id });
    const [department] = await owner.db.insert(schema.department).values({ tenantId: base.tenantId, companyId: other.id, name: 'Fictional Finance' }).returning({ id: schema.department.id });
    const elsewhere = await paidInMarch({ companyId: other.id, departmentId: department.id });
    await change(employmentId, 6000, `${MARCH}-01`);
    await change(elsewhere.employmentId, 5200, `${MARCH}-01`);

    const release = await hold(companyRow());
    const here = calculate();
    void here.catch(() => undefined);
    try {
      await untilHeldBack(1);
      expect((await calculate(colleague, undefined, other.id)).total).toBe(200);
    } finally {
      await release();
    }
    expect((await here).total).toBe(1000);
  });

  it('an approval that waits for a Calculate keeps nobody outside Back Pay waiting', async () => {
    const { employmentId } = await paidInMarch();
    await change(employmentId, 5500, `${MARCH}-01`);
    const { runId } = await calculate();
    await change(employmentId, 6000, `${MARCH}-16`);

    const release = await hold(companyRow());
    const calculating = calculate();
    void calculating.catch(() => undefined);
    let approving: Promise<{ total: number }> | undefined;
    try {
      await untilHeldBack(1);
      approving = approveAndPostBackPay(colleague, { runId });
      void approving.catch(() => undefined);
      await untilHeldBack(2);
      // An approval holds the whole customer's Access lock while it posts. It must not hold it while it waits here.
      const [access] = await owner.db.execute<{ free: boolean }>(sql`select pg_try_advisory_xact_lock_shared(
        hashtextextended(${'access-configuration:' + base.tenantId}, 0)) as free`);
      expect(access.free).toBe(true);
    } finally {
      await release();
    }
    expect([(await calculating).total, (await approving)?.total]).toEqual([258.06, 500]);
  });

  // It waits out the whole limit, 5 seconds.
  it('a Calculate held back for too long gives up with the "busy, try again" error and saves nothing', async () => {
    const { employmentId } = await paidInMarch();
    await change(employmentId, 6000, `${MARCH}-01`);

    const release = await hold(companyRow());
    const first = calculate();
    void first.catch(() => undefined);
    try {
      await untilHeldBack(1);
      const answer = await Promise.race([
        calculate(colleague).then(() => 'saved', (e: unknown) => pgSqlState(e) ?? e),
        new Promise((next) => setTimeout(next, ACCESS_CONFIGURATION_LOCK_WAIT_MS + 3000, 'still waiting')),
      ]);
      expect(answer).toBe('55P03');
    } finally {
      await release();
    }
    expect((await first).total).toBe(1000);
    expect(await runs()).toHaveLength(1);
    await expect(calculate(colleague)).rejects.toBeInstanceOf(BackPayNothingToCalculateError);
  }, 30_000);

  describe('and the payroll run of the month it is paid in', () => {
    /** April's payroll as the screen runs it: opened when there is no run yet, then processed by the worker's job. */
    async function processApril(batchId?: string) {
      const run = batchId ?? (await createBatch(ctx, { companyId: base.companyId, payPeriod: APRIL })).batchId;
      const { jobId } = await requestPayrollProcessing(ctx, { batchId: run });
      for (let i = 0; i < 400; i++) {
        const [job] = await owner.client<{ state: string; notified: boolean }[]>`select state, notified_at is not null as notified from bulk_job where id = ${jobId}::uuid`;
        if (job.state === 'completed' && job.notified) return;
        if (['failed', 'cancelled'].includes(job.state)) throw new Error(`The payroll job is ${job.state}`);
        if (!await runBulkJobTick(owner.client, { handlers: [payrollProcessJobHandler] })) await new Promise((next) => setTimeout(next, 40));
      }
      throw new Error('The payroll job did not finish');
    }
    /** April's gross pay: 6,000, and 1,000 more when the payslip carries the back pay. */
    const aprilGross = async () => (await owner.db.select({ gross: schema.payslip.grossPay }).from(schema.payslip)
      .innerJoin(schema.payrollBatch, eq(schema.payrollBatch.id, schema.payslip.batchId)).where(eq(schema.payrollBatch.payPeriod, APRIL))).map((r) => Number(r.gross));
    const linesOf = (runId: string) => sql`select 1 from back_pay_line where run_id = ${runId}::uuid for update`;
    const postedIn = (batchId: string) => sql`select 1 from payroll_individual_txn where batch_id = ${batchId}::uuid for update`;
    /** 1,000 is owed for March, and April's run is a draft. */
    async function owed() {
      const { employmentId } = await paidInMarch();
      const changed = await change(employmentId, 6000, `${MARCH}-01`);
      return { changed, runId: (await calculate()).runId };
    }
    const openApril = async () => (await createBatch(ctx, { companyId: base.companyId, payPeriod: APRIL })).batchId;

    it.each([{ name: 'a draft run', opened: true }, { name: 'no run yet', opened: false }])(
      'Cancel, then payroll for a month with $name: the payslip does not carry the cancelled back pay', async ({ opened }) => {
        const { changed, runId } = await owed();
        const batchId = opened ? await openApril() : undefined;
        await approveAndPostBackPay(ctx, { runId });

        const settled = await overlap<unknown, unknown>(linesOf(runId), () => request.cancel(runId), () => processApril(batchId));
        expect({ answers: settled.map(answer), status: (await runs())[0].status, aprilGross: await aprilGross(), waiting: await waiting() })
          .toEqual({ answers: ['done', 'done'], status: 'cancelled', aprilGross: [6000], waiting: [changed] });
      });

    it('payroll, then Cancel: Cancel is refused, and the back pay stays posted and paid', async () => {
      const { runId } = await owed();
      const batchId = await openApril();
      await approveAndPostBackPay(ctx, { runId });

      const settled = await overlap<unknown, unknown>(postedIn(batchId), () => generatePayslips(ctx, { batchId }), () => request.cancel(runId));
      expect({ answers: settled.map(answer), status: (await runs())[0].status, aprilGross: await aprilGross(), waiting: await waiting() })
        .toEqual({ answers: ['done', 'refused: processed'], status: 'posted', aprilGross: [7000], waiting: [] });
    });

    it('Approve, then payroll: the payslip carries the back pay', async () => {
      const { runId } = await owed();
      const batchId = await openApril();

      const settled = await overlap<unknown, unknown>(linesOf(runId), () => request.approve(runId), () => processApril(batchId));
      expect({ answers: settled.map(answer), status: (await runs())[0].status, aprilGross: await aprilGross() })
        .toEqual({ answers: ['done', 'done'], status: 'posted', aprilGross: [7000] });
    });

    it('payroll, then Approve: Approve is refused, and nothing is posted', async () => {
      const { runId } = await owed();
      const batchId = await openApril();

      const settled = await overlap<unknown, unknown>(sql`select 1 from payroll_batch where id = ${batchId}::uuid for update`,
        () => generatePayslips(ctx, { batchId }), () => request.approve(runId));
      expect({ answers: settled.map(answer), status: (await runs())[0].status, aprilGross: await aprilGross(), posted: await inApril() })
        .toEqual({ answers: ['done', 'refused: processed'], status: 'draft', aprilGross: [6000], posted: [] });
    });

    // It waits out the whole limit, 5 seconds.
    it('a Cancel held back by payroll for too long gives up with the "busy, try again" error and changes nothing', async () => {
      const { runId } = await owed();
      const batchId = await openApril();
      await approveAndPostBackPay(ctx, { runId });

      const release = await hold(postedIn(batchId));
      const payroll = generatePayslips(ctx, { batchId });
      void payroll.catch(() => undefined);
      let cancelling: Promise<unknown> | undefined;
      try {
        await untilHeldBack(1);
        cancelling = request.cancel(runId).then(() => 'cancelled', (e: unknown) => pgSqlState(e) ?? e);
        expect(await Promise.race([cancelling, new Promise((next) => setTimeout(next, ACCESS_CONFIGURATION_LOCK_WAIT_MS + 3000, 'still waiting'))])).toBe('55P03');
      } finally {
        await release();
        await cancelling;
      }
      await payroll;
      expect({ status: (await runs())[0].status, aprilGross: await aprilGross(), posted: await inApril() }).toEqual({ status: 'posted', aprilGross: [7000], posted: [1000] });
    }, 30_000);
  });
});
