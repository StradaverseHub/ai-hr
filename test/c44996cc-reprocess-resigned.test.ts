/**
 * c44996cc — A RESIGNED EMPLOYEE MUST NEVER STOP THE REPROCESS BATCH.
 *
 * The reporter's case: a month was processed while everyone was active; HR then recorded a Resignation Date and a
 * Termination Movement in Personnel for one of them, dated before the month; Reprocess of the selected employees
 * stopped with "Processing stopped before all selected employees finished" and the others stayed pending.
 *
 * Everything here runs through the BACKGROUND JOB (requestSelectiveReprocess + the bulk-job worker), which is what the
 * Reprocess screen submits, with fictional employees and amounts. What these tests pin:
 *   a. the reporter's shape — the leaver first of five, resignation recorded through Personnel: the leaver is
 *      excluded (No payroll – Resigned) with the effective date, the payslip leaves the run with exact totals and a
 *      history row, the other four reprocess, the job completes; another month and another tenant are untouched;
 *   b. a leaver whose overtime this same run already paid: recalculated to that overtime only (no basic pay after the
 *      last day), the overtime stays paid by this run;
 *   c. a leaver with overtime keyed after processing (written onto the run, 124a979e): recalculated to it, as today;
 *      one whose only item still waits with no run (keyed before 124a979e): the stale payslip leaves the run and the
 *      item stays waiting for the existing outstanding-payment route;
 *   d. a leaver whose payslip an Income Tax Recalculation saved a revision against: excluded, the correction archived
 *      and removed through 7775's definer (others untouched); one whose corrected payslip is the source of captured
 *      payroll history (the case 7775 leaves in place): a named per-employee refusal, nothing deleted, job continues;
 *   e. removal switched off: not_eligible, old result kept, job completes;
 *   f. a mid-month leaver: prorated to the Resignation Date, never excluded (decision 7da649d3 unchanged).
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { createMovementEvent } from '../core/movement';
import { createBatch, generatePayslips, getReprocessJob, removeEmployeePayroll, type ReprocessJobResult } from '../core/payroll';
import { requestSelectiveReprocess, payrollReprocessJobHandler } from '../core/payroll-reprocess-job';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { seedPayrollCycleCatalog, listPayrollCycles } from '../core/payroll-cycle';
import { createIndividualTxnsBulk } from '../core/payroll-individual-txn';
import { setPayrollBatchComponent } from '../core/pay-components';
import { previewTaxBasisRecalculation, confirmTaxBasisRecalculation } from '../core/payroll-tax-basis';
import { previewPayrollHistoryUpload, confirmPayrollHistoryUpload } from '../core/payroll-history-revisions';
import { PAYROLL_HISTORY_HEADERS } from '../lib/payroll-history-import-schema';
import { toCsv } from '../lib/csv';
import { adminCtx, closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const NOV = '2026-11';
const LAST_DAY = '2026-10-31';

async function drain() {
  for (let i = 0; i < 500; i++) {
    if (!await runBulkJobTick(owner.client, { handlers: [payrollReprocessJobHandler] })) {
      const [row] = await owner.client<{ n: number }[]>`select count(*)::int as n from bulk_job where kind='payroll_reprocess' and (state not in ('completed','failed','cancelled') or notified_at is null)`;
      if (!row.n) return;
      await new Promise((r) => setTimeout(r, 20));
    }
  }
  throw new Error('reprocess job did not finish');
}

describe('c44996cc a resigned employee never stops the background reprocess', () => {
  let base: Base;
  let ctx: SessionContext;
  let monthly: string;
  let ic = 720000;
  beforeAll(migrateTestDb);
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    for (const module of ['payroll', 'typed_pay_components', 'multi_cycle_payroll']) await setModule(base.tenantId, module, 'active');
    await setSetting(base.tenantId, 'payroll.reset_enabled', true);
    await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
    ctx = await entitledCtx(base);
    await seedPayrollCycleCatalog(ctx, base.companyId);
    monthly = (await listPayrollCycles(ctx, base.companyId)).find((c) => c.runType === 'regular')!.id;
    ic = 720000;
  });
  afterAll(closeAll);

  async function hire(name: string, basic = 3000, b: Base = base, c: SessionContext = ctx) {
    const e = await hireEmployee(c, {
      person: { fullName: name, primaryEmail: `${randomUUID()}@c44996cc.test` },
      companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2026-01-01',
    });
    await setStatutoryProfileMY(c, { personId: e.personId, icNumber: `900101${++ic}` });
    await setCompensation(c, { employmentId: e.employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
    return e;
  }
  const slip = async (batchId: string, employmentId: string) =>
    (await owner.db.select().from(schema.payslip)
      .where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId))))[0];
  const slipsOf = (batchId: string) => owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId));
  const batchRow = async (batchId: string) =>
    (await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batchId)))[0];
  async function processed(period = NOV) {
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: period, payrollCycleId: monthly });
    await generatePayslips(ctx, { batchId });
    return batchId;
  }
  /** The reporter's Personnel route: a Termination Movement with reason Resignation and its Resignation Date. */
  async function resignThroughPersonnel(employmentId: string, lastDay = LAST_DAY) {
    await createMovementEvent(adminCtx(base), {
      employmentId, kind: 'termination', effectiveDate: lastDay, endDate: lastDay,
      terminationReasonCode: 'resignation', resignationDate: '2026-09-30',
    });
    const [row] = await owner.db.select().from(schema.employment).where(eq(schema.employment.id, employmentId));
    expect(row.resignationDate).toBe(lastDay);
  }
  /** Submits as the Reprocess screen does and runs the background job to its end. */
  async function reprocessInBackground(batchId: string, employmentIds: string[]) {
    const requested = await requestSelectiveReprocess(ctx, { batchId, employmentIds, reason: 'c44996cc', idempotencyKey: randomUUID() });
    await drain();
    const job = await getReprocessJob(ctx, requested.jobId);
    const [bulk] = await owner.client<{ state: string; error: string | null }[]>`select state,error from bulk_job where kind='payroll_reprocess' and tenant_id=${base.tenantId}::uuid order by created_at desc limit 1`;
    return { job: job!, result: job!.result as ReprocessJobResult, bulk };
  }
  /** The job finished for everyone: printed in full when it did not, so a stop shows its recorded code and message. */
  const expectCompleted = (r: Awaited<ReturnType<typeof reprocessInBackground>>) =>
    expect({ status: r.job.status, stopCode: r.job.stopCode ?? null, bulk: r.bulk })
      .toEqual({ status: 'completed', stopCode: null, bulk: { state: 'completed', error: null } });

  it('the reporter case: the leaver first of five, resigned through Personnel, never stops the job', async () => {
    const hired = [];
    for (let i = 0; i < 5; i++) hired.push(await hire(`Fictional Staff ${i + 1}`, 3000 + i * 500));
    // The job takes the selection in id order: the leaver is the first employee it processes.
    const ids = hired.map((e) => e.employmentId).sort();
    const leaver = ids[0];
    const october = await processed('2026-10');
    const octoberSlips = await slipsOf(october);
    const batchId = await processed();
    // Another tenant processing the same month.
    const other = await seedBase();
    await setModule(other.tenantId, 'multi_cycle_payroll', 'active');
    const otherCtx = await entitledCtx(other);
    const stranger = await hire('Fictional Other Tenant', 4000, other, otherCtx);
    const { batchId: otherBatch } = await createBatch(otherCtx, { companyId: other.companyId, payPeriod: NOV });
    await generatePayslips(otherCtx, { batchId: otherBatch });
    const otherSlip = await slip(otherBatch, stranger.employmentId);

    await resignThroughPersonnel(leaver);
    const before = await batchRow(batchId);
    const oldSlip = await slip(batchId, leaver);

    const r = await reprocessInBackground(batchId, ids);
    expectCompleted(r);
    expect(r.result.reprocessed).toBe(4);
    expect(r.result.excluded).toBe(1);
    const outcome = r.result.outcomes.find((o) => o.employmentId === leaver)!;
    expect(outcome).toMatchObject({
      status: 'excluded', reasonCode: 'RESIGNED_BEFORE_PERIOD',
      validationDetails: [{ gap: 'RESIGNED_BEFORE_PERIOD', date: LAST_DAY }],
      resultRetained: false, payslipId: null, versionBefore: oldSlip.version, versionAfter: null,
    });
    expect(r.result.outcomes.filter((o) => o.employmentId !== leaver).every((o) => o.status === 'reprocessed')).toBe(true);

    // No old amount stays on the run: the payslip is gone and every total dropped by exactly what it carried.
    expect(await slip(batchId, leaver)).toBeUndefined();
    const after = await batchRow(batchId);
    expect(after.employeeCount).toBe(4);
    const oldStat = oldSlip.statutory as Record<string, number>;
    const was = before.totals as Record<string, number>, now = after.totals as Record<string, number>;
    for (const [key, removed] of [['gross', oldSlip.grossPay], ['net', oldSlip.netPay], ['epfEmployee', oldStat.epfEmployee],
      ['epfEmployer', oldStat.epfEmployer], ['socsoEmployee', oldStat.socsoEmployee], ['eisEmployee', oldStat.eisEmployee],
      ['pcb', oldStat.pcb]] as const) {
      expect(Number(now[key]), key).toBeCloseTo(Number(was[key]) - Number(removed ?? 0), 2);
    }
    // …and the stored total is the sum of the payslips left on the run (an independent figure).
    const remaining = await slipsOf(batchId);
    expect(remaining).toHaveLength(4);
    expect(Number(now.gross)).toBeCloseTo(remaining.reduce((s, p) => s + Number(p.grossPay), 0), 2);
    expect(Number(now.net)).toBeCloseTo(remaining.reduce((s, p) => s + Number(p.netPay), 0), 2);

    // History keeps the whole removed payslip.
    const [history] = await owner.db.select().from(schema.payrollEmployeeResultHistory)
      .where(eq(schema.payrollEmployeeResultHistory.id, outcome.historyId!));
    expect(history).toMatchObject({ action: 'remove', employmentId: leaver, versionAfter: null });
    expect((history.before as { payslip: { id: string } }).payslip.id).toBe(oldSlip.id);

    // October and the other tenant are untouched.
    expect(await slipsOf(october)).toEqual(octoberSlips);
    expect(await slip(otherBatch, stranger.employmentId)).toEqual(otherSlip);
  });

  it('a leaver whose overtime this run already paid is recalculated to that overtime only', async () => {
    const leaver = await hire('Fictional Overtime Leaver', 4000);
    const colleague = await hire('Fictional Colleague');
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: NOV, payrollCycleId: monthly });
    const { ids: [overtime] } = await createIndividualTxnsBulk(ctx, { companyId: base.companyId, payPeriod: NOV, intendedCycleId: monthly,
      employmentIds: [leaver.employmentId], rows: [{ kind: 'overtime', txnDate: '2026-10-25', amount: 250 }] });
    await generatePayslips(ctx, { batchId });
    const paid = await slip(batchId, leaver.employmentId);
    expect(Number(paid.basicSalary)).toBe(4000);
    expect(Number(paid.overtimePay)).toBe(250);
    await resignThroughPersonnel(leaver.employmentId);

    const r = await reprocessInBackground(batchId, [leaver.employmentId, colleague.employmentId]);
    expectCompleted(r);
    expect(r.result.outcomes.find((o) => o.employmentId === leaver.employmentId)).toMatchObject({ status: 'reprocessed', classification: 'recalculated' });
    const now = await slip(batchId, leaver.employmentId);
    expect(Number(now.basicSalary)).toBe(0);
    expect(Number(now.overtimePay)).toBe(250);
    expect(Number(now.grossPay)).toBe(250);
    expect(now.statutory).toMatchObject({ postEmploymentPayment: { endedOn: LAST_DAY } });
    const [txn] = await owner.db.select().from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.id, overtime));
    expect(txn.consumedBatchId).toBe(batchId);
  });

  it('a leaver with overtime keyed after the run was processed is recalculated to that overtime (the existing route)', async () => {
    const leaver = await hire('Fictional Late Overtime', 4000);
    const colleague = await hire('Fictional Colleague');
    const batchId = await processed();
    // 124a979e: a row keyed for a month whose run is processed is written onto that run, waiting to be paid by it.
    const { ids: [late] } = await createIndividualTxnsBulk(ctx, { companyId: base.companyId, payPeriod: NOV, intendedCycleId: monthly,
      employmentIds: [leaver.employmentId], rows: [{ kind: 'overtime', txnDate: '2026-10-28', amount: 180 }] });
    await resignThroughPersonnel(leaver.employmentId);

    const r = await reprocessInBackground(batchId, [leaver.employmentId, colleague.employmentId]);
    expectCompleted(r);
    expect(r.result.outcomes.find((o) => o.employmentId === leaver.employmentId)).toMatchObject({ status: 'reprocessed', classification: 'recalculated' });
    const now = await slip(batchId, leaver.employmentId);
    expect([Number(now.basicSalary), Number(now.overtimePay), Number(now.grossPay)]).toEqual([0, 180, 180]);
    const [txn] = await owner.db.select().from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.id, late));
    expect(txn.consumedBatchId).toBe(batchId);
  });

  it('a leaver whose only payable item is still waiting with no run comes off the run and the item keeps waiting', async () => {
    const leaver = await hire('Fictional Waiting Leaver', 4000);
    const colleague = await hire('Fictional Colleague');
    const batchId = await processed();
    // A row keyed before 124a979e waited period-keyed, with no run, after the month was processed: a recalculation
    // never collects it (today's keying writes it onto the run instead, previous test).
    const [{ id: waiting }] = await owner.db.insert(schema.payrollIndividualTxn).values({
      tenantId: base.tenantId, batchId: null, companyId: base.companyId, payPeriod: NOV, intendedCycleId: monthly,
      employmentId: leaver.employmentId, kind: 'overtime', txnDate: '2026-10-28', amount: '180.00',
    }).returning({ id: schema.payrollIndividualTxn.id });
    await resignThroughPersonnel(leaver.employmentId);

    const r = await reprocessInBackground(batchId, [leaver.employmentId, colleague.employmentId]);
    expectCompleted(r);
    // The old payslip (a full month's basic pay) does not stay payable.
    expect(r.result.outcomes.find((o) => o.employmentId === leaver.employmentId)).toMatchObject({
      status: 'excluded', reasonCode: 'RESIGNED_BEFORE_PERIOD', resultRetained: false,
    });
    expect(await slip(batchId, leaver.employmentId)).toBeUndefined();
    // The overtime is not dropped: it is still waiting for the outstanding-payment route (adding the leaver to the run).
    const [txn] = await owner.db.select().from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.id, waiting));
    expect({ batchId: txn.batchId, consumedBatchId: txn.consumedBatchId, amount: Number(txn.amount) }).toEqual({ batchId: null, consumedBatchId: null, amount: 180 });
  });

  const travelItem = async () => (await owner.db.insert(schema.payComponent).values({ tenantId: base.tenantId, code: 'TRV', name: 'Fictional travel',
    kind: 'allowance', displayCategory: 'allowance', includedInPcb: true, includedInEpf: false, includedInSocsoEis: false,
    pcbRemunerationType: 'normal', pcbExemptionCode: 'PCB_NON-TAXABLE' }).returning())[0];
  const archived = (batchId: string) => owner.client<{ kind: string; row_id: string; employment_id: string }[]>`
    select kind,row_id,employment_id from payroll_tax_basis_reset_removal where batch_id=${batchId}::uuid order by kind,row_id`;
  const revisionsOf = (payslipId: string) => owner.db.select().from(schema.payrollTaxBasisRevision).where(eq(schema.payrollTaxBasisRevision.payslipId, payslipId));

  it('a leaver whose payslip carries an Income Tax Recalculation leaves the run with the correction archived (7775), never a stop', async () => {
    const item = await travelItem();
    const leaver = await hire('Fictional Corrected Leaver', 7000);
    const corrected = await hire('Fictional Corrected Stayer', 6500);
    const colleague = await hire('Fictional Colleague');
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: NOV, payrollCycleId: monthly });
    for (const e of [leaver, corrected]) await setPayrollBatchComponent(ctx, { batchId, employmentId: e.employmentId, componentId: item.id, amount: 1500 });
    await generatePayslips(ctx, { batchId });
    // The travel item becomes taxable and November is corrected through Income Tax Recalculation for both.
    await owner.db.update(schema.payComponent).set({ pcbExemptionCode: 'PCB_TAXABLE' }).where(eq(schema.payComponent.id, item.id));
    const preview = await previewTaxBasisRecalculation(ctx, { companyId: base.companyId, year: 2026, upToMonth: 11, employmentIds: [leaver.employmentId, corrected.employmentId] });
    expect(preview.eligibleCount).toBe(2);
    await confirmTaxBasisRecalculation(ctx, { previewId: preview.previewId, previewHash: preview.previewHash });
    const oldSlip = await slip(batchId, leaver.employmentId), stayerSlip = await slip(batchId, corrected.employmentId);
    const leaverRevisions = await revisionsOf(oldSlip.id), stayerRevisions = await revisionsOf(stayerSlip.id);
    expect(leaverRevisions.length).toBeGreaterThan(0);
    expect(stayerRevisions.length).toBeGreaterThan(0);
    await resignThroughPersonnel(leaver.employmentId);

    const r = await reprocessInBackground(batchId, [leaver.employmentId, colleague.employmentId]);
    expectCompleted(r);
    expect(r.result.outcomes.find((o) => o.employmentId === leaver.employmentId)).toMatchObject({
      status: 'excluded', reasonCode: 'RESIGNED_BEFORE_PERIOD', resultRetained: false, payslipId: null, versionAfter: null,
      validationDetails: [{ gap: 'RESIGNED_BEFORE_PERIOD', date: LAST_DAY }],
    });
    expect(r.result.outcomes.find((o) => o.employmentId === colleague.employmentId)?.status).toBe('reprocessed');
    // The payslip is gone; the leaver's correction is archived exactly once and removed; nobody else's is touched.
    expect(await slip(batchId, leaver.employmentId)).toBeUndefined();
    expect(await revisionsOf(oldSlip.id)).toEqual([]);
    expect(await archived(batchId)).toEqual(leaverRevisions.map((row) => ({ kind: 'revision', row_id: row.id, employment_id: leaver.employmentId }))
      .sort((x, y) => x.row_id.localeCompare(y.row_id)));
    expect(await revisionsOf(stayerSlip.id)).toEqual(stayerRevisions);
    expect(await slip(batchId, corrected.employmentId)).toEqual(stayerSlip);
  });

  it('a leaver whose corrected payslip is the source of captured payroll history is kept by name; the job continues', async () => {
    // The payroll-history fixture of test/payroll-history-open-native-db.test.ts: a native month retained (captured) by a
    // payroll history correction after its income tax was corrected. November 2026, as the other cases: Income Tax
    // Recalculation needs verified assessment-year rules (run 46645504594 refused 2024 for that reason).
    const year = 2026, period = NOV;
    await owner.db.update(schema.company).set({ companyLabel: 'NATIVE' }).where(eq(schema.company.id, base.companyId));
    const item = await travelItem();
    const hireAt = async (name: string, code: string, basic: number) => {
      const e = await hireEmployee(ctx, { person: { fullName: name, primaryEmail: `${randomUUID()}@c44996cc.test` }, companyId: base.companyId,
        departmentId: base.deptA, employmentType: 'full_time', employeeCode: code, hiredOn: `${year}-10-01` });
      await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `900101${++ic}` });
      await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: `${year}-10-01` });
      return e;
    };
    const leaver = await hireAt('Fictional History Leaver', 'N001', 7000);
    const colleague = await hireAt('Fictional History Colleague', 'N002', 3000);
    // Joined in October and paid October and November (both months on record, as Income Tax Recalculation needs).
    let batchId = '';
    for (const month of [`${year}-10`, period]) {
      batchId = (await createBatch(ctx, { companyId: base.companyId, payPeriod: month })).batchId;
      await setPayrollBatchComponent(ctx, { batchId, employmentId: leaver.employmentId, componentId: item.id, amount: 1500 });
      await generatePayslips(ctx, { batchId });
    }
    await owner.db.update(schema.payComponent).set({ pcbExemptionCode: 'PCB_TAXABLE' }).where(eq(schema.payComponent.id, item.id));
    const preview = await previewTaxBasisRecalculation(ctx, { companyId: base.companyId, year, upToMonth: 11, employmentIds: [leaver.employmentId] });
    expect(preview.eligibleCount, JSON.stringify(preview).slice(0, 1500)).toBe(1);
    await confirmTaxBasisRecalculation(ctx, { previewId: preview.previewId, previewHash: preview.previewHash });
    const oldSlip = await slip(batchId, leaver.employmentId);
    const saved = await revisionsOf(oldSlip.id);
    expect(saved.length).toBeGreaterThan(0);
    // Payroll history retains the native month (it captures the payslip as its baseline, with its tax predecessor).
    // The history file's BASIC item, added only now: before processing it would change the basic Pay Item identity the
    // correction reads (run 46649344375: "the original basic Pay Item identity is unavailable").
    await owner.db.insert(schema.payComponent).values({ tenantId: base.tenantId, code: 'BASIC', name: 'Basic salary', kind: 'allowance', displayCategory: 'basic' });
    // Every item the native payslip paid is listed (run 46652556533: a replacement that drops the travel line has no
    // original item proof), with a changed basic amount.
    const rows = [['N001', period, 'ME', 'BASIC', 'NATIVE', '8500.00'], ['N001', period, 'ME', 'TRV', 'NATIVE', '1500.00'], ...['EEEPF', 'EESOCSO', 'EEEIS', 'PCB'].map((code) => ['N001', period, 'ME', code, 'NATIVE', '0.00'])];
    const upload = await previewPayrollHistoryUpload(ctx, { name: 'fictional-c44996cc-history.csv', content: Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS), ...rows])),
      maintenance: { version: 1, mode: 'replace', reason: 'Fictional retained native month' } });
    expect(upload.plan.counts.invalid, JSON.stringify(upload.plan)).toBe(0);
    await confirmPayrollHistoryUpload(ctx, { attemptId: upload.attemptId, previewHash: upload.plan.previewHash, confirmReplacement: true });
    const [capture] = await owner.client<{ source_payslip_id: string }[]>`select source_payslip_id from app.payroll_history_native_capture where source_batch_id=${batchId}::uuid and source_employment_id=${leaver.employmentId}::uuid`;
    expect(capture?.source_payslip_id).toBe(oldSlip.id);
    await resignThroughPersonnel(leaver.employmentId, `${year}-10-31`);

    const r = await reprocessInBackground(batchId, [leaver.employmentId, colleague.employmentId]);
    expectCompleted(r);
    expect(r.result.outcomes.find((o) => o.employmentId === leaver.employmentId)).toMatchObject({
      status: 'not_eligible', reasonCode: 'RESIGNED_BEFORE_PERIOD', validationCode: 'tax_history_source',
      resultRetained: true, payslipId: oldSlip.id, versionBefore: oldSlip.version, versionAfter: oldSlip.version, historyId: null,
    });
    expect(r.result.outcomes.find((o) => o.employmentId === colleague.employmentId)?.status).toBe('reprocessed');
    // Nothing deleted or archived: the correction, the payslip and the capture stay.
    expect(await revisionsOf(oldSlip.id)).toEqual(saved);
    expect(await slip(batchId, leaver.employmentId)).toEqual(oldSlip);
    expect(await archived(batchId)).toEqual([]);
    // The manual removal refuses the same payslip by name.
    await expect(removeEmployeePayroll(ctx, { batchId, employmentIds: [leaver.employmentId], reason: 'c44996cc manual removal' }))
      .rejects.toMatchObject({ name: 'RemovePayslipTaxHistorySourceError' });
  });

  it('removal switched off: not_eligible, the old result kept, the job completes', async () => {
    const leaver = await hire('Fictional Gate Closed');
    const colleague = await hire('Fictional Colleague');
    const batchId = await processed();
    const old = await slip(batchId, leaver.employmentId);
    await resignThroughPersonnel(leaver.employmentId);
    await setSetting(base.tenantId, 'payroll.reset_enabled', false);
    ctx = await entitledCtx(base);
    const r = await reprocessInBackground(batchId, [leaver.employmentId, colleague.employmentId]);
    expectCompleted(r);
    expect(r.result.outcomes.find((o) => o.employmentId === leaver.employmentId)).toMatchObject({
      status: 'not_eligible', reasonCode: 'RESIGNED_BEFORE_PERIOD', resultRetained: true, payslipId: old.id, historyId: null,
      validationDetails: [{ gap: 'RESIGNED_BEFORE_PERIOD', date: LAST_DAY }],
    });
    expect(await slip(batchId, leaver.employmentId)).toEqual(old);
  });

  it('a mid-month leaver is prorated to the Resignation Date, never excluded', async () => {
    const leaver = await hire('Fictional Mid Month');
    const colleague = await hire('Fictional Colleague');
    const batchId = await processed();
    const old = await slip(batchId, leaver.employmentId);
    await resignThroughPersonnel(leaver.employmentId, '2026-11-15');
    const r = await reprocessInBackground(batchId, [leaver.employmentId, colleague.employmentId]);
    expectCompleted(r);
    expect(r.result.outcomes.find((o) => o.employmentId === leaver.employmentId)?.status).toBe('reprocessed');
    const now = await slip(batchId, leaver.employmentId);
    expect(Number(now.basicSalary)).toBeCloseTo(3000 * 15 / 30, 2);
    expect(Number(now.grossPay)).toBeLessThan(Number(old.grossPay));
  });
});
