/**
 * 02e2e6f6 part 4 — an employee held for income tax review moves to Reprocess Required once the review is resolved in
 * Recalculate Income Tax Value, and stays held while another issue remains: real PostgreSQL, real RLS, real worker
 * ticks, fictional people.
 *
 * Fixture (the 016276b7 one): employee 0007 has imported January–March wages whose travel allowance was later made
 * taxable, so processing April holds them; 0008 is paid. Resolving January only leaves February and March to review
 * (still held); resolving the year up to March clears the hold: the run is told
 * (`payroll-batch.employee-tax-hold-resolved`), runTaxSkippedSql no longer reports them, and the Payroll Process list
 * counts them under Reprocess Required instead of "held for income tax review".
 */
import {and, eq} from 'drizzle-orm';
import {randomUUID} from 'node:crypto';
import {afterAll, afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {withTenant, type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {setStatutoryProfileMY} from '../localization/my/statutory';
import {createBatch, reprocessSelectedEmployees} from '../core/payroll';
import {seedPayrollCycleCatalog} from '../core/payroll-cycle';
import {previewPayrollHistoryUpload, confirmPayrollHistoryUpload} from '../core/payroll-history-revisions';
import {previewTaxBasisRecalculation, confirmTaxBasisRecalculation} from '../core/payroll-tax-basis';
import {payrollProcessJobHandler, requestPayrollProcessing} from '../core/payroll-processing-job';
import {payrollRunOutstandingCounts} from '../core/payroll-view';
import {refreshRunOutstandingTx} from '../core/payroll-run-outstanding';
import {runTaxSkippedIdsTx, TAX_HOLD_RESOLVED_EVENT} from '../core/payroll-tax-holds';
import {PAYROLL_HISTORY_HEADERS} from '../lib/payroll-history-import-schema';
import {toCsv} from '../lib/csv';
import {closeAll, entitledCtx, owner, resetDb, seedBase, setModule, setSetting, type Base} from './harness';

vi.hoisted(() => {
  vi.stubEnv('AIHR_DB_PROCESS_ROLE', 'worker');
  vi.stubEnv('AIHR_DB_POOL_MAX', '2');
});

let b: Base, ctx: SessionContext, travel: string;
const hired = new Map<string, string>();
const historyRows = (employeeNo: string) => ['01', '02', '03'].flatMap(month => [
  [employeeNo, `2026-${month}`, 'ME', 'BASIC', 'TAXCO', '5000'], [employeeNo, `2026-${month}`, 'ME', 'TRV', 'TAXCO', '500'],
  [employeeNo, `2026-${month}`, 'ME', 'EEEPF', 'TAXCO', '0'], [employeeNo, `2026-${month}`, 'ME', 'EESOCSO', 'TAXCO', '0'],
  [employeeNo, `2026-${month}`, 'ME', 'EEEIS', 'TAXCO', '0'], [employeeNo, `2026-${month}`, 'ME', 'PCB', 'TAXCO', '0'],
]);
const tick = () => runBulkJobTick(owner.client, {handlers: [payrollProcessJobHandler]});
async function runJob(id: string, max = 400) {
  for (let i = 0; i < max; i++) {
    const [row] = await owner.client<{state: string; notified: boolean}[]>`select state,notified_at is not null as notified from bulk_job where id=${id}::uuid`;
    if (['completed', 'failed', 'cancelled'].includes(row.state) && row.notified) return row;
    if (!await tick()) await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error('payroll processing job did not finish');
}
const resolvedEvents = (batchId: string) => owner.db.select().from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.aggregateId, batchId), eq(schema.domainEvent.eventType, TAX_HOLD_RESOLVED_EVENT)));
const skipped = async (batchId: string) => [...await withTenant(ctx, tx => runTaxSkippedIdsTx(tx, batchId))].sort();
const listed = async (batchId: string) => {
  await withTenant(ctx, tx => refreshRunOutstandingTx(tx, ctx, batchId));
  return (await payrollRunOutstandingCounts(ctx, [batchId])).get(batchId);
};
async function resolveUpTo(employmentId: string, upToMonth: number) {
  const preview = await previewTaxBasisRecalculation(ctx, {companyId: b.companyId, year: 2026, upToMonth, employmentIds: [employmentId]});
  expect(preview.eligibleCount, `fixture: the review up to month ${upToMonth} has the employee to confirm`).toBe(1);
  await confirmTaxBasisRecalculation(ctx, {previewId: preview.previewId, previewHash: preview.previewHash});
}

beforeEach(async () => {
  process.env.PAYROLL_PROCESS_STEP_EMPLOYEES = '1'; process.env.PAYROLL_PROCESS_CHUNK_BUDGET_MS = '1';
  await resetDb(); b = await seedBase(); hired.clear();
  await setModule(b.tenantId, 'payroll', 'active');
  await setModule(b.tenantId, 'multi_cycle_payroll', 'disabled');
  await setSetting(b.tenantId, 'payroll.reset_enabled', true);
  ctx = await entitledCtx(b);
  await owner.db.update(schema.company).set({companyLabel: 'TAXCO'}).where(eq(schema.company.id, b.companyId));
  await seedPayrollCycleCatalog(ctx, b.companyId);
  const [component] = await owner.db.insert(schema.payComponent).values({tenantId: b.tenantId, code: 'TRV', name: 'Travel allowance', kind: 'allowance',
    displayCategory: 'allowance', includedInPcb: false, pcbRemunerationType: 'normal', pcbExemptionCode: 'PCB_TAXABLE'}).returning({id: schema.payComponent.id});
  travel = component.id;
  for (const [code, name, ic] of [['0007', 'Fictional Aina Resolved', '850202025555'], ['0008', 'Fictional Badrul Resolved', '850303035555']] as const) {
    const employmentId = (await hireEmployee(ctx, {person: {fullName: name, primaryEmail: `tax-resolved-${code}@example.test`}, companyId: b.companyId,
      departmentId: b.deptA, employmentType: 'full_time', employeeCode: code, hiredOn: '2025-01-01'})).employmentId;
    hired.set(code, employmentId);
    const [subject] = await owner.db.select().from(schema.employment).where(eq(schema.employment.id, employmentId));
    await setCompensation(ctx, {employmentId, basicSalary: 5000, effectiveFrom: '2025-01-01'});
    await setStatutoryProfileMY(ctx, {personId: subject.personId, icNumber: ic, taxCategory: 1, numChildren: 0});
  }
  const draft = await previewPayrollHistoryUpload(ctx, {name: 'source.csv', operationKey: randomUUID(),
    content: Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS), ...historyRows('0007')]))});
  expect(draft.plan.counts.invalid).toBe(0);
  await confirmPayrollHistoryUpload(ctx, {attemptId: draft.attemptId, previewHash: draft.plan.previewHash, confirmReplacement: true});
  // The allowance becomes taxable after the import: its imported months now need review before PCB can use them.
  await owner.db.update(schema.payComponent).set({includedInPcb: true}).where(eq(schema.payComponent.id, travel));
});
afterEach(() => { delete process.env.PAYROLL_PROCESS_STEP_EMPLOYEES; delete process.env.PAYROLL_PROCESS_CHUNK_BUDGET_MS; });
afterAll(closeAll);

describe('02e2e6f6 — a resolved income tax review moves the held employee to Reprocess Required', () => {
  it('keeps the employee held while another month still needs review, then tells the run once the review is resolved', async () => {
    const aina = hired.get('0007')!, badrul = hired.get('0008')!;
    const {batchId} = await createBatch(ctx, {companyId: b.companyId, payPeriod: '2026-04'});
    const job = await runJob((await requestPayrollProcessing(ctx, {batchId})).jobId);
    expect(job.state).toBe('completed');
    const slips = await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId));
    expect(slips.map(s => s.employmentId), 'fixture: only Badrul is paid; Aina is held').toEqual([badrul]);
    expect(await skipped(batchId)).toEqual([aina]);
    expect(await listed(batchId)).toMatchObject({count: 0, held: 1});

    // January resolved, February and March still need review: the run keeps holding Aina and is told nothing.
    await resolveUpTo(aina, 1);
    expect(await resolvedEvents(batchId)).toEqual([]);
    expect(await skipped(batchId)).toEqual([aina]);
    expect(await listed(batchId)).toMatchObject({count: 0, held: 1});

    // The whole year to March resolved: the run is told once, and Aina counts under Reprocess Required.
    await resolveUpTo(aina, 3);
    const told = await resolvedEvents(batchId);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({subjectEmploymentId: aina, aggregateType: 'payroll-batch'});
    expect(told[0].payload).toMatchObject({employmentId: aina, taxBasisBatchId: expect.any(String)});
    expect(await skipped(batchId)).toEqual([]);
    expect(await listed(batchId)).toMatchObject({count: 1, held: 0});
    // Nothing was calculated or paid by the resolution itself.
    expect((await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId))).map(s => s.employmentId)).toEqual([badrul]);

    // The normal add still works: the run's processing record still names Aina, so the held add admits her.
    const added = await reprocessSelectedEmployees(ctx, {batchId, employmentIds: [aina], idempotencyKey: randomUUID()});
    expect(added).toMatchObject({status: 'completed', added: 1});
    expect(await listed(batchId)).toMatchObject({count: 0, held: 0});
  }, 180000);
});
