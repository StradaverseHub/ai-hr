/**
 * Board 80728604 — one calculated amount gives one payable amount, whichever way it reaches the payroll.
 *
 * Fictional data only. EXPECTED FIGURES ARE HAND-COMPUTED LITERALS, never read back from the code under test. Every route works
 * out the same 12.3375: Basic Salary 2,467.50 x 0.5 %, or 1.5 hours x 8.225. Every method but Round down and Nearest RM gives
 * another amount for it. At the raised Basic Salary of 4,935.00 the same 0.5 % is 24.675, exactly halfway for Nearest cent and
 * Nearest 5 Cents. Overtime from attendance and attendance deductions pay the same 12.3375 in
 * payroll-overtime-formula-c6abbfa9-db.test.ts and attendance-deduction-pay-9f9e4adb-db.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { backPayRunDetail, calculateBackPay } from '../core/back-pay';
import { setCompensation } from '../core/comp';
import { confirmIndividualImport, validateIndividualImport } from '../core/individual-txn-import';
import { hireEmployee } from '../core/org';
import { deriveIndividualTxnAmount, previewPayRule, seedPayComponentCatalog, setEmploymentPayComponent, upsertPayComponent, type PayComponentInput } from '../core/pay-components';
import { savePayFormula } from '../core/pay-formula';
import type { PayRule } from '../core/pay-rule';
import { closeBatch, createBatch, generatePayslips, reprocessSelectedEmployees, type ReprocessJobResult } from '../core/payroll';
import { createIndividualTxnsBulk } from '../core/payroll-individual-txn';
import { storedComponentLines } from '../core/payslip-earning-lines';
import { toCsv } from '../lib/csv';
import type { RoundingMethod } from '../lib/pay-item-rounding';
import { runPayFormulaSample } from '../lib/pay-formula-sample';
import { INDIVIDUAL_IMPORT_HEADERS } from '../lib/payroll-txn-import-schema';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { previewIndividualTxnInput } from '../packs/payroll/individual-calculation';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const APRIL = '2026-04', MAY = '2026-05', JUNE = '2026-06';
const HALF_PERCENT = 'Return {#Basic} * 0.005', PER_HOUR = 'Return {#Input} * 8.225';

let base: Base, ctx: SessionContext, employee: string, employeeCode: string, cycleId: string;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  await setModule(base.tenantId, 'typed_pay_components', 'active');
  await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
  await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  ctx = await entitledCtx(base);
  employee = await hire('Fictional Rounding Worker', '900101018072');
  await seedPayComponentCatalog(ctx);
  employeeCode = (await owner.db.select({ code: schema.employment.employeeCode }).from(schema.employment).where(eq(schema.employment.id, employee)))[0].code!;
  cycleId = (await owner.db.insert(schema.payrollCycle).values({ tenantId: base.tenantId, companyId: base.companyId, name: 'Fictional monthly', code: 'MONTHLY', runType: 'regular' }).returning())[0].id;
  await savePayFormula(ctx, { formulaId: 'HALF_PERCENT', description: 'Half a percent of Basic Salary', method: 'write', source: HALF_PERCENT });
  await savePayFormula(ctx, { formulaId: 'PER_HOUR', description: 'RM 8.225 an hour', method: 'write', source: PER_HOUR });
});

async function hire(fullName: string, icNumber: string) {
  const hired = await hireEmployee(ctx, { person: { fullName, primaryEmail: `${randomUUID()}@rounding.test` },
    companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2026-01-01' });
  await setCompensation(ctx, { employmentId: hired.employmentId, basicSalary: 2467.5, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
  await setStatutoryProfileMY(ctx, { personId: hired.personId, icNumber });
  return hired.employmentId;
}
const saved = (formulaId: string): PayRule => ({ kind: 'formula_builder', formulaId, dependencies: [] });
const input = (code: string, rule: PayRule, roundingMethod: RoundingMethod): PayComponentInput => ({
  code, name: `Fictional ${code}`, label: `Fictional ${code}`, kind: 'allowance', includedInEpf: false, includedInSocsoEis: false, includedInPcb: false,
  includedInHrdfBase: false, isNonPayable: false, prorates: false, roundingMethod, rule,
});
const item = async (code: string, rule: PayRule, roundingMethod: RoundingMethod) => (await upsertPayComponent(ctx, input(code, rule, roundingMethod))).id;
const give = (componentId: string, employmentId = employee) => setEmploymentPayComponent(ctx, { employmentId, componentId, amount: 0, effectiveFrom: '2026-01-01', allowZeroAmount: true });
async function processed(period: string) {
  const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: period, payrollCycleId: cycleId });
  await generatePayslips(ctx, { batchId });
  return batchId;
}
const slip = async (batchId: string, employmentId = employee) => (await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId))))[0];
/** What the payslip pays for each item, one figure for each line, lowest first, with two decimals. */
async function paid(batchId: string, employmentId = employee) {
  const amounts: Record<string, string[]> = {};
  for (const line of storedComponentLines((await slip(batchId, employmentId)).statutory)) (amounts[line.code ?? ''] ??= []).push(Number(line.amount).toFixed(2));
  for (const figures of Object.values(amounts)) figures.sort((a, b) => Number(a) - Number(b));
  return amounts;
}
const ledger = async (period: string) => owner.db.select({
  id: schema.payrollIndividualTxn.id, code: schema.payComponent.code, date: schema.payrollIndividualTxn.txnDate, amount: schema.payrollIndividualTxn.amount,
  source: schema.payrollIndividualTxn.pricingSource, ref: schema.payrollIndividualTxn.pricingRef,
}).from(schema.payrollIndividualTxn).innerJoin(schema.payComponent, eq(schema.payComponent.id, schema.payrollIndividualTxn.componentId))
  .where(and(eq(schema.payrollIndividualTxn.employmentId, employee), eq(schema.payrollIndividualTxn.payPeriod, period)))
  .orderBy(schema.payComponent.code, schema.payrollIndividualTxn.txnDate);
/** 1.5 hours on the item, worked out and written the way Add new transaction does it. */
async function enterHours(componentId: string, period: string, day: string) {
  const at = { componentId, employmentId: employee, companyId: base.companyId, payPeriod: period };
  const shown = await deriveIndividualTxnAmount(ctx, { ...at, quantity: 1.5, unit: 'hours', effectiveDate: `${period}-${day}` });
  if (!shown.derived) throw new Error('The item must work out its own amount.');
  await createIndividualTxnsBulk(ctx, { companyId: base.companyId, payPeriod: period, employmentIds: [employee], intendedCycleId: cycleId,
    rows: [{ kind: 'earning', componentId, txnDate: `${period}-${day}`, amount: shown.amount, quantity: 1.5, unit: 'hours' }] });
  return shown.amount;
}
async function enterByFormula(componentId: string, period: string, day: string) {
  const shown = await previewIndividualTxnInput(ctx, { componentId, employmentId: employee, companyId: base.companyId, payPeriod: period, txnDate: `${period}-${day}`, amount: 0, quantity: 1.5, unit: 'hours', method: 'formula', cycleId });
  await createIndividualTxnsBulk(ctx, { companyId: base.companyId, payPeriod: period, employmentIds: [employee], intendedCycleId: cycleId,
    rows: [{ kind: 'earning', componentId, txnDate: `${period}-${day}`, amount: 1, quantity: 1.5, unit: 'hours', calculationMethod: 'formula' }] });
  return shown.amount;
}

describe('80728604 · one result for one calculated amount', () => {
  it.each([
    ['none', '12.33', '24.67'], ['nearest_cent', '12.34', '24.68'], ['nearest_5_cents', '12.35', '24.70'], ['nearest', '12.00', '25.00'], ['up', '13.00', '25.00'], ['down', '12.00', '24.00'],
  ] as const)('%s: 12.3375 pays %s and 24.675 pays %s, from the pay item, a formula, an entry, an import and back pay', async (method, expected, raised) => {
    const half: PayRule = { kind: 'percent_of', base: 'basic', pct: 0.5 };
    const own = await item('RULE', half, method), formula = await item('FORMULA', saved('HALF_PERCENT'), method);
    const hours = await item('HOURS', { kind: 'per_hour', rate: 8.225 }, method), byFormula = await item('HOURS_F', saved('PER_HOUR'), method);
    await give(own);
    // The saved formula is the ongoing item of a colleague with the same Basic Salary.
    const colleague = await hire('Fictional Formula Colleague', '900202025074');
    await give(formula, colleague);

    // Entered on the screen, and brought in by a file the day after.
    const shown = [await enterHours(hours, MAY, '11'), await enterByFormula(byFormula, MAY, '11')];
    expect(shown.map((amount) => amount.toFixed(2))).toEqual([expected, expected]);
    const line = (code: string) => [employeeCode, 'Fictional Rounding Worker', MAY, 'MONTHLY', code, `${MAY}-12`, 'hours', '1.5', '', 'remark'];
    const file = await validateIndividualImport(ctx, { operationId: randomUUID(), sourceName: 'monthly.xlsx', method: 'monthly', scopeIds: [base.companyId],
      csv: toCsv([[...INDIVIDUAL_IMPORT_HEADERS.monthly], line('HOURS'), line('HOURS_F')]) });
    expect(file.preview.rows.map((row) => [row.ok, row.amount])).toEqual([[true, expected], [true, expected]]);
    expect((await confirmIndividualImport(ctx, { id: file.id, scopeIds: [base.companyId] })).written).toBe(2);
    const rows = await ledger(MAY);
    expect(rows.map((row) => [row.code, row.date, row.amount])).toEqual([
      ['HOURS', `${MAY}-11`, expected], ['HOURS', `${MAY}-12`, expected], ['HOURS_F', `${MAY}-11`, expected], ['HOURS_F', `${MAY}-12`, expected]]);

    // The preview on the pay item, and the payroll. Nothing is rounded again: the payslip pays what the transactions say.
    const preview = await previewPayRule(ctx, { code: 'RULE', rule: half, kind: 'allowance', prorates: false, employmentId: employee, roundingMethod: method, periodStart: `${MAY}-01`, periodEnd: `${MAY}-31` });
    expect(preview).toMatchObject({ ok: true, amount: expect.closeTo(12.3375, 8), payable: Number(expected) });
    const batchId = await processed(MAY);
    expect(await paid(batchId)).toMatchObject({ RULE: [expected], HOURS: [expected, expected], HOURS_F: [expected, expected] });
    expect(await paid(batchId, colleague)).toMatchObject({ FORMULA: [expected] });
    expect(await ledger(MAY)).toEqual(rows);
    expect(Math.round(Number((await slip(batchId)).grossPay) * 100)).toBe(246_750 + 5 * Math.round(Number(expected) * 100));

    // Back pay works the paid month out again at the old and the new Basic Salary.
    await closeBatch(ctx, { batchId });
    for (const employmentId of [employee, colleague]) await setCompensation(ctx, { employmentId, basicSalary: 4935, effectiveFrom: `${MAY}-01` });
    const { runId } = await calculateBackPay(ctx, { companyId: base.companyId, targetPayPeriod: JUNE });
    const detail = (await backPayRunDetail(ctx, runId))!;
    for (const code of ['RULE', 'FORMULA']) {
      expect(detail.rows.find((row) => row.payCode === code)?.byPeriod[MAY], code).toMatchObject({ old: Number(expected), new: Number(raised) });
    }
  }, 180_000);

  it('the formula test on the settings page cuts as an Exact item does', () => {
    expect(runPayFormulaSample(HALF_PERCENT, { Basic: '2467.5' })).toMatchObject({ passed: true, amount: '12.3375', payable: '12.33' });
    expect(runPayFormulaSample(PER_HOUR, { Input: '1.5' })).toMatchObject({ passed: true, amount: '12.3375', payable: '12.33' });
  });
});

describe('80728604 · changing the Rounding of an item in an open payroll', () => {
  const reprocess = async (batchId: string) => {
    const key = randomUUID();
    await reprocessSelectedEmployees(ctx, { batchId, employmentIds: [employee], idempotencyKey: key });
    const [job] = await owner.db.select().from(schema.payrollReprocessJob).where(eq(schema.payrollReprocessJob.idempotencyKey, key));
    return (job.result as ReprocessJobResult).outcomes[0];
  };

  it('re-prices the rows the system priced for that item, and nothing else; typed amounts, other items and closed months stay', async () => {
    const hourly: PayRule = { kind: 'per_hour', rate: 8.225 };
    const first = await item('FIRST', hourly, 'none'), second = await item('SECOND', hourly, 'nearest_cent'), third = await item('THIRD', saved('PER_HOUR'), 'none');
    for (const period of [APRIL, MAY]) { await enterHours(first, period, '05'); await enterHours(second, period, '05'); await enterByFormula(third, period, '05'); }
    // A person typed 40.41 for one hour. It is not what the item works out, so it is theirs.
    await createIndividualTxnsBulk(ctx, { companyId: base.companyId, payPeriod: MAY, employmentIds: [employee], intendedCycleId: cycleId,
      rows: [{ kind: 'earning', componentId: first, txnDate: `${MAY}-06`, amount: 40.41, quantity: 1, unit: 'hours' }] });
    const closedId = await processed(APRIL);
    await closeBatch(ctx, { batchId: closedId });
    const closed = { slip: await slip(closedId), rows: await ledger(APRIL) };

    // Two items with different methods in one payroll.
    const openId = await processed(MAY);
    const before = await ledger(MAY);
    expect(before.map((row) => [row.code, row.date, row.amount, row.source])).toEqual([
      ['FIRST', `${MAY}-05`, '12.33', 'pay_item_rule'], ['FIRST', `${MAY}-06`, '40.41', null], ['SECOND', `${MAY}-05`, '12.34', 'pay_item_rule'], ['THIRD', `${MAY}-05`, '12.33', 'saved_formula']]);
    expect(await paid(openId)).toMatchObject({ FIRST: ['12.33', '40.41'], SECOND: ['12.34'], THIRD: ['12.33'] });

    // Processed again without a change, no transaction is written.
    expect((await reprocess(openId)).repricedItems).toBeUndefined();
    expect(await ledger(MAY)).toEqual(before);

    await upsertPayComponent(ctx, input('FIRST', hourly, 'up'));
    await upsertPayComponent(ctx, input('THIRD', saved('PER_HOUR'), 'nearest_5_cents'));
    const outcome = await reprocess(openId);
    expect(outcome).toMatchObject({ status: 'reprocessed', resultRetained: false });
    expect(outcome.repricedItems?.map((row) => [row.code, row.count, row.before, row.after]).sort()).toEqual([['FIRST', 1, 12.33, 13], ['THIRD', 1, 12.33, 12.35]]);
    const after = await ledger(MAY);
    const moved: Record<string, string> = { [`FIRST ${MAY}-05`]: '13.00', [`THIRD ${MAY}-05`]: '12.35' };
    expect(after.map((row) => [row.id, row.amount])).toEqual(before.map((row) => [row.id, moved[`${row.code} ${row.date}`] ?? row.amount]));
    // 40.41 is paid as typed, though the item now rounds up to the ringgit.
    expect(await paid(openId)).toMatchObject({ FIRST: ['13.00', '40.41'], SECOND: ['12.34'], THIRD: ['12.35'] });
    expect(Number((await slip(openId)).grossPay)).toBe(2545.6); // 2,467.50 + 13.00 + 40.41 + 12.34 + 12.35

    expect({ slip: await slip(closedId), rows: await ledger(APRIL) }).toEqual(closed);
    expect(closed.rows.map((row) => row.amount)).toEqual(['12.33', '12.34', '12.33']);
  }, 180_000);

  it('a recurring amount still follows the item when the open payroll is processed again', async () => {
    const fixed = await item('FIXED', { kind: 'fixed' }, 'none');
    await setEmploymentPayComponent(ctx, { employmentId: employee, componentId: fixed, amount: 100.43, effectiveFrom: '2026-01-01' });
    const openId = await processed(MAY);
    expect(await paid(openId)).toMatchObject({ FIXED: ['100.43'] });
    await upsertPayComponent(ctx, input('FIXED', { kind: 'fixed' }, 'nearest_5_cents'));
    expect((await reprocess(openId)).status).toBe('reprocessed');
    expect(await paid(openId)).toMatchObject({ FIXED: ['100.45'] });
  }, 120_000);
});
