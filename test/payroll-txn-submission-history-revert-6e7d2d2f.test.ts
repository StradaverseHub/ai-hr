/** Board 6e7d2d2f with migration 10400 — a submission that was transferred, and a payroll history import over the same
 * month that is reverted afterwards. 10400 gives the employee back to the AIHR payroll run: the run's own payslip counts
 * again and the run asks for the employee to be processed. Through the real services, against the migrated database:
 *
 *  - transferred before the import: after the revert the run's payslip still holds the amount, processing it again counts it
 *    once, the submission still names the same transaction and cannot be transferred again;
 *  - transferred while the import is active: the row waits on the run, the revert asks for the employee to be processed, and
 *    that pays it once;
 *  - the run closed while the import was active: the row is treated exactly as one keyed in Individual Transaction.
 * Every name, code and amount is invented. */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import {
  closeBatch, confirmPayrollHistoryUpload, createBatch, createIndividualTxnsBulk, createPayComponent, generatePayslips, getSubmission, previewPayrollHistoryRevert,
  previewPayrollHistoryUpload, refreshRunOutstandingTx, reprocessRequiredPage, reprocessSelectedEmployees, revertPayrollHistoryUpload, startSubmissionTransfer,
} from '../packs/payroll/service';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { seedPayrollCycleCatalog } from '../core/payroll-cycle';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { MY_STATUTORY_VERSION } from '../localization/my/statutory-tables';
import { toCsv } from '../lib/csv';
import { parsePageQuery } from '../lib/pagination';
import { PAYROLL_HISTORY_HEADERS } from '../lib/payroll-history-import-schema';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, setModule } from './harness';
import { codeOf, giveSubmissionAccess, lineOf, statusOf, submissionWorld, transfer, versionOf, type SubmissionWorld } from './helpers/payroll-submission-config';

// A month of the bundled income tax year, so a run may be calculated next to imported history.
const year = Number(MY_STATUTORY_VERSION.slice(0, 4)), month = `${year}-01`;
let w: SubmissionWorld;
let ctx: SessionContext, clerk: SessionContext, hr: SessionContext;
let monthly: string, comm: string, batchId: string;
let ids: Record<'0201' | '0202' | '0203', string>;
type Code = keyof typeof ids;

const importRows = (code: Code, amount: string) => ([['BASIC', amount], ['EEEPF', '0.00'], ['EESOCSO', '0.00'], ['EEEIS', '0.00'], ['PCB', '0.00']] as const)
  .map(([item, value]) => [code, month, 'ME', item, '000AC', value]);
async function importOver(...rows: string[][][]): Promise<string> {
  const reviewed = await previewPayrollHistoryUpload(ctx, { name: 'fictional-month.csv', operationKey: randomUUID(), content: Buffer.from(toCsv([Array.from(PAYROLL_HISTORY_HEADERS), ...rows.flat()])),
    maintenance: { version: 1, mode: 'replace', reason: 'Fictional correction of an open month' } });
  expect(reviewed.plan.counts.invalid, JSON.stringify(reviewed.plan.rows.map((row) => row.reasons))).toBe(0);
  await confirmPayrollHistoryUpload(ctx, { attemptId: reviewed.attemptId, previewHash: reviewed.plan.previewHash, confirmReplacement: true, acknowledgeWarnings: true });
  return reviewed.attemptId;
}
async function revertAll(attemptId: string): Promise<void> {
  const review = await previewPayrollHistoryRevert(ctx, attemptId);
  await revertPayrollHistoryUpload(ctx, attemptId, review.previewHash, { acknowledgeWarnings: true });
}
/** The payslips that count for the month, as the application reads them. */
const counting = (code: Code) => withTenant(ctx, (tx) => tx.select({ batchId: schema.payslip.batchId, gross: schema.payslip.grossPay }).from(schema.payslip)
  .innerJoin(schema.payrollBatch, eq(schema.payrollBatch.id, schema.payslip.batchId)).where(and(eq(schema.payrollBatch.payPeriod, month), eq(schema.payslip.employmentId, ids[code]))));
/** What is written in Individual Transaction for the employee, and the run that paid it. */
const written = (code: Code) => owner.client<{ id: string; amount: string; batch_id: string | null; paid_by: string | null }[]>`
  select id, amount::text as amount, batch_id, consumed_batch_id as paid_by from payroll_individual_txn where employment_id = ${ids[code]}::uuid order by created_at, id`;
const marked = async (): Promise<string[] | null> => {
  const [row] = await owner.client<{ at: Date | null; ids: string[] | null }[]>`select needs_recalc_at as at, recalc_employment_ids as ids from payroll_batch where id = ${batchId}::uuid`;
  return row.at === null ? null : [...(row.ids ?? [])].sort();
};
const owed = async () => (await reprocessRequiredPage(ctx, { batchId, page: parsePageQuery() })).rows.filter((row) => row.owed).map((row) => row.employmentId);
const processAgain = (code: Code) => reprocessSelectedEmployees(ctx, { batchId, employmentIds: [ids[code]], reason: 'Fictional processing', idempotencyKey: randomUUID() });
/** One confirmed submission row of 100.00 for the employee in this month's Monthly payroll, transferred by HR. */
async function transferred(code: Code): Promise<{ id: string; txnId: string }> {
  const { id } = await w.send(clerk, { period: month, payrollCycleId: monthly, lines: [lineOf(ids[code], comm, '100.00', { txnDate: `${month}-10` })] });
  await w.confirm(hr, id);
  expect(await transfer(hr, id)).toMatchObject({ state: 'completed' });
  expect(await statusOf(id)).toBe('transferred');
  const [line] = (await getSubmission(hr, id))!.lines;
  expect(line.transferError).toBeNull();
  return { id, txnId: line.txnId! };
}
/** The submission still says what happened: transferred, to the same transaction, which nobody removed. */
async function stillTransferred(sent: { id: string; txnId: string }): Promise<void> {
  expect(await statusOf(sent.id)).toBe('transferred');
  expect((await getSubmission(clerk, sent.id))!.lines.map((l) => [l.txnId, l.txnRemoved])).toEqual([[sent.txnId, false]]);
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  w = await submissionWorld();
  await setModule(w.base.tenantId, 'typed_pay_components', 'active');
  await setModule(w.base.tenantId, 'multi_cycle_payroll', 'active');
  ctx = await entitledCtx(w.base);
  await owner.db.update(schema.company).set({ companyLabel: '000AC' }).where(eq(schema.company.id, w.companyA));
  await seedPayrollCycleCatalog(ctx, w.companyA);
  monthly = (await owner.db.select({ id: schema.payrollCycle.id }).from(schema.payrollCycle).where(and(eq(schema.payrollCycle.companyId, w.companyA), eq(schema.payrollCycle.code, 'ME'))))[0].id;
  await owner.db.insert(schema.payComponent).values({ tenantId: w.base.tenantId, code: 'BASIC', name: 'Basic salary', kind: 'allowance', displayCategory: 'basic', includedInPcb: true,
    pcbRemunerationType: 'normal', pcbExemptionCode: 'PCB_TAXABLE' });
  comm = (await createPayComponent(ctx, { code: 'FX_COMM', name: 'Fictional commission', label: 'Fictional commission', kind: 'allowance', includedInEpf: true, includedInSocsoEis: true,
    includedInPcb: true, pcbRemunerationType: 'normal', pcbExemptionCode: 'PCB_TAXABLE', includedInHrdfBase: false, isNonPayable: false, prorates: false })).id;
  ids = {} as typeof ids;
  for (const [i, [code, basic]] of ([['0201', 4000], ['0202', 4200], ['0203', 4400]] as const).entries()) {
    const hired = await hireEmployee(ctx, { person: { fullName: `Fictional Return ${code}`, primaryEmail: `return-${code}@fixture.test` }, companyId: w.companyA, departmentId: w.base.deptA,
      employmentType: 'full_time', employeeCode: code, hiredOn: `${year - 1}-01-01` });
    await setCompensation(ctx, { employmentId: hired.employmentId, basicSalary: basic, effectiveFrom: `${year - 1}-01-01` });
    await setStatutoryProfileMY(ctx, { personId: hired.personId, icNumber: `8504040${String(30000 + i).slice(-5)}`, taxCategory: 1, numChildren: 0 });
    ids[code] = hired.employmentId;
  }
  // The submitter and the reviewer work for another company of the group, so this month's payroll is the three employees only.
  const elsewhere = await w.company('Fictional Shared Services');
  const sender = await w.login('Fictional Clerk', 'employee', { companyId: elsewhere });
  clerk = { ...sender, entitlements: ctx.entitlements };
  hr = { ...await w.login('Fictional Payroll Administrator', 'hr_admin', { companyId: elsewhere }), entitlements: ctx.entitlements };
  await giveSubmissionAccess(w.admin, { appUserId: sender.userId, companyIds: [w.companyA], componentIds: [comm] });
  batchId = (await createBatch(ctx, { companyId: w.companyA, payPeriod: month, payrollCycleId: monthly })).batchId;
  await generatePayslips(ctx, { batchId });
  expect([await counting('0201'), await counting('0202')]).toEqual([[{ batchId, gross: '4000.00' }], [{ batchId, gross: '4200.00' }]]);
});

describe('6e7d2d2f: a transferred submission after a payroll history import is reverted (10400)', () => {
  it('transferred before the import: the amount is paid once and the row is never written again', async () => {
    const sent = await transferred('0201');
    await processAgain('0201');
    expect(await counting('0201')).toEqual([{ batchId, gross: '4100.00' }]);
    const paid = [{ id: sent.txnId, amount: '100.00', batch_id: batchId, paid_by: batchId }];
    expect(await written('0201')).toEqual(paid);

    const attempt = await importOver(importRows('0201', '5000.00'));
    expect(await counting('0201')).toMatchObject([{ gross: '5000.00' }]);
    expect(await written('0201')).toEqual(paid);
    await stillTransferred(sent);

    await revertAll(attempt);
    // The run's own payslip, which already holds the transferred amount, is the month's figure again.
    expect(await counting('0201')).toEqual([{ batchId, gross: '4100.00' }]);
    expect([await marked(), await owed()]).toEqual([[ids['0201']], [ids['0201']]]);
    await processAgain('0201');
    expect(await counting('0201')).toEqual([{ batchId, gross: '4100.00' }]);
    expect([await marked(), await owed()]).toEqual([null, []]);
    expect(await written('0201')).toEqual(paid);
    await stillTransferred(sent);
    expect(await codeOf(startSubmissionTransfer(hr, { id: sent.id, expectedVersion: await versionOf(sent.id) }))).toBe('notEditable');
    await closeBatch(ctx, { batchId });
    expect(await counting('0201')).toEqual([{ batchId, gross: '4100.00' }]);
  }, 300_000);

  it('transferred while the import is active: the revert asks for the employee, and processing pays the row once', async () => {
    const attempt = await importOver(importRows('0201', '5000.00'));
    expect(await marked()).toBeNull();
    const sent = await transferred('0201');
    expect(await written('0201')).toEqual([{ id: sent.txnId, amount: '100.00', batch_id: batchId, paid_by: null }]);
    // The import holds the employee's month, so the run is not asked to process them and the imported figure stands.
    await withTenant(ctx, (tx) => refreshRunOutstandingTx(tx, ctx, batchId));
    expect([await marked(), await owed()]).toEqual([null, []]);
    expect(await counting('0201')).toMatchObject([{ gross: '5000.00' }]);

    await revertAll(attempt);
    expect(await counting('0201')).toEqual([{ batchId, gross: '4000.00' }]);
    expect([await marked(), await owed()]).toEqual([[ids['0201']], [ids['0201']]]);
    await processAgain('0201');
    expect(await counting('0201')).toEqual([{ batchId, gross: '4100.00' }]);
    expect(await written('0201')).toEqual([{ id: sent.txnId, amount: '100.00', batch_id: batchId, paid_by: batchId }]);
    expect([await marked(), await owed()]).toEqual([null, []]);
    await stillTransferred(sent);
    await closeBatch(ctx, { batchId });
  }, 300_000);

  it('the run closed while the import was active: a transferred row and one keyed in Individual Transaction are treated the same', async () => {
    const attempt = await importOver(importRows('0201', '5000.00'), importRows('0202', '5200.00'));
    const sent = await transferred('0201');
    const { ids: [keyed] } = await createIndividualTxnsBulk(ctx, { companyId: w.companyA, payPeriod: month, employmentIds: [ids['0202']], intendedCycleId: monthly,
      rows: [{ kind: 'earning', txnDate: `${month}-10`, amount: 100, componentId: comm, notes: null }] });
    await closeBatch(ctx, { batchId });
    const waiting = async () => [await written('0201'), await written('0202')];
    const both = [[{ id: sent.txnId, amount: '100.00', batch_id: batchId, paid_by: null }], [{ id: keyed, amount: '100.00', batch_id: batchId, paid_by: null }]];
    expect(await waiting()).toEqual(both);

    await revertAll(attempt);
    // The payslips as the run closed them count, for both; neither row was in them and neither is lost.
    expect([await counting('0201'), await counting('0202')]).toEqual([[{ batchId, gross: '4000.00' }], [{ batchId, gross: '4200.00' }]]);
    expect(await waiting()).toEqual(both);
    await stillTransferred(sent);
  }, 300_000);
});
