/**
 * 7fbcc1e0 — INDIVIDUAL TRANSACTION FOR A DAILY-RATE EMPLOYEE, PRICED AT THE EMPLOYEE'S OWN DAILY RATE.
 *
 * A per-day Pay Item set to "Per day, at the employee's own daily rate" is priced as the daily rate saved on the
 * employee's salary record (pay mode Daily, ADR-0078) in force on the transaction's Effective Date × the days keyed.
 * The same owner prices the screen preview, the save, the day-by-day grid, both import layouts and an open run's
 * re-pricing; the monthly payroll's automatic daily basic is unchanged and the keyed days are paid on top of it.
 *
 * Fictional data only. EXPECTED FIGURES ARE HAND-COMPUTED LITERALS, never produced by the code under test:
 *   - Daily rate RM100.00: One total, 30 days = RM3,000.00; Day by day, 5 lines of 1 day = 5 × RM100.00 = RM500.00.
 *   - Rate changed to RM120.00 from 16 October: 15 Oct 1 day = 100.00, 16 Oct 1 day = 120.00, 20 Oct 2 days = 240.00.
 *   - October 2026 starts on a Thursday and this tenant has no public holidays, so its Monday-to-Friday working days
 *     are 1-2, 5-9, 12-16, 19-23 and 26-30 October: 2 + 5 + 5 + 5 + 5 = 22. Automatic daily basic = 22 × 100 = 2,200.00;
 *     with the 3,000.00 transaction the gross is 5,200.00. After a correction to RM120.00 before the run is processed:
 *     22 × 120 = 2,640.00 basic and 30 × 120 = 3,600.00 for the transaction, gross 6,240.00.
 *   - A fixed per-day item at RM50.00 × 3 days = RM150.00, for any employee, as before.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { scope } = vi.hoisted(() => ({ scope: { s: null as unknown, scopeIds: [] as string[] } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('@/lib/scope', () => ({ scopedAdmin: vi.fn(async () => scope) }));
// The zero-divisor sentence is localised in the action; there is no next-intl request context in a unit test, so the
// translator echoes its key. Every assertion below is on a figure, a refusal key or its values, never on wording.
vi.mock('next-intl/server', () => ({ getTranslations: vi.fn(async () => (key: string) => key) }));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation, updateCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { seedPayComponentCatalog, setEmploymentPayComponent, upsertPayComponent, type PayComponentInput } from '../core/pay-components';
import { PayRuleOneOffOnlyError, type PayRule } from '../core/pay-rule';
import { createPolicy } from '../core/payroll-policy';
import { createBatch, generatePayslips } from '../core/payroll';
import { confirmIndividualImport, validateIndividualImport } from '../core/individual-txn-import';
import { INDIVIDUAL_IMPORT_HEADERS } from '../lib/payroll-txn-import-schema';
import { toCsv } from '../lib/csv';
import {
  createIndividualTxnAction,
  createIndividualTxnDayGridAction,
  previewTxnAmountAction,
  previewTxnAmountsAction,
} from '../app/payroll/transactions/individual/actions';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const PERIOD = '2026-10';
const EMPLOYEE_RATE: PayRule = { kind: 'per_day', rateSource: 'employee_daily_rate' };
const FIXED_50: PayRule = { kind: 'per_day', rate: 50 };

let base: Base;
let ctx: SessionContext;
let dailyWages: string;
let siteDays: string;
let icSerial = 0;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  await setModule(base.tenantId, 'typed_pay_components', 'active');
  await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  ctx = await entitledCtx(base);
  scope.s = ctx;
  scope.scopeIds = [base.companyId];
  await seedPayComponentCatalog(ctx);
  dailyWages = (await upsertPayComponent(ctx, payItem('DAILY_WAGES', 'Daily Wages', EMPLOYEE_RATE))).id;
  siteDays = (await upsertPayComponent(ctx, payItem('SITE_DAYS', 'Site Days', FIXED_50))).id;
});

/** Days worked are ordinary wages: EPF, SOCSO/EIS and PCB all apply (a PCB-only earning is refused by payroll, ADR-0025 §5). */
function payItem(code: string, name: string, rule: PayRule): PayComponentInput {
  return {
    code, name, label: name, kind: 'allowance', includedInEpf: true, includedInSocsoEis: true, includedInPcb: true,
    includedInHrdfBase: false, isNonPayable: false, prorates: false, roundingMethod: 'none', rule,
  };
}

/** Hire one fictional employee; `pay` is their salary record (omitted ⇒ none at all). */
async function hire(fullName: string, pay?: { payMode?: string; rateAmount?: number; effectiveFrom?: string }) {
  const e = await hireEmployee(ctx, {
    person: { fullName, primaryEmail: `${randomUUID()}@fb7fbcc1e0.test` },
    companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2026-01-01',
  });
  icSerial += 1;
  await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `90010101${String(7000 + icSerial)}` });
  if (pay) {
    await setCompensation(ctx, {
      employmentId: e.employmentId, basicSalary: 2600, monthlyAllowance: 0, effectiveFrom: pay.effectiveFrom ?? '2026-01-01',
      ...(pay.payMode ? { payMode: pay.payMode } : {}), ...(pay.rateAmount != null ? { rateAmount: pay.rateAmount } : {}),
    });
  }
  const [row] = await owner.db.select({ code: schema.employment.employeeCode }).from(schema.employment).where(eq(schema.employment.id, e.employmentId));
  return { id: e.employmentId, code: row.code! };
}
const daily = (name = 'Fictional Daily Worker') => hire(name, { payMode: 'daily', rateAmount: 100 });

/** The one-off rows on file for an employee, straight from the table: the stored amount is what payroll pays. */
const stored = (employmentId: string) => owner.db
  .select({ txnDate: schema.payrollIndividualTxn.txnDate, quantity: schema.payrollIndividualTxn.quantity, unit: schema.payrollIndividualTxn.unit,
    amount: schema.payrollIndividualTxn.amount, pricingSource: schema.payrollIndividualTxn.pricingSource })
  .from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.employmentId, employmentId))
  .orderBy(asc(schema.payrollIndividualTxn.txnDate));

/** "One total for the month": the form's preview and save, with a typed amount the server must ignore. */
const oneTotal = { employmentId: '', companyId: '', payPeriod: PERIOD, componentId: '', quantity: 30, unit: 'days', txnDate: '2026-10-15' };
const preview = (employmentId: string, over: Partial<typeof oneTotal> = {}) =>
  previewTxnAmountAction({ ...oneTotal, employmentId, companyId: base.companyId, componentId: dailyWages, ...over });
const save = (employmentId: string, over: Partial<Parameters<typeof createIndividualTxnAction>[0]> = {}) => createIndividualTxnAction({
  employmentId, companyId: base.companyId, payPeriod: PERIOD, batchId: '', intendedCycleId: null, kind: 'earning',
  componentId: dailyWages, txnDate: '2026-10-15', amount: 1, quantity: 30, unit: 'days', notes: null, ...over,
});
/** "Day by day": one line per date, each a quantity of days. */
const grid = (employmentId: string, lines: [string, number][]) => createIndividualTxnDayGridAction({
  employmentId, companyId: base.companyId, payPeriod: PERIOD, batchId: '', kind: 'earning', componentId: dailyWages, unit: 'days',
  intendedCycleId: null, lines: lines.map(([txnDate, quantity]) => ({ txnDate, quantity, amount: 0, notes: null })),
});
const gridPreview = (employmentId: string, lines: [string, string][]) => previewTxnAmountsAction({
  employmentId, companyId: base.companyId, payPeriod: PERIOD, componentId: dailyWages, unit: 'days',
  entries: lines.map(([txnDate, quantity]) => ({ txnDate, quantity })),
});
async function process() {
  const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: PERIOD });
  await generatePayslips(ctx, { batchId });
  return batchId;
}
const slipOf = async (batchId: string, employmentId: string) => (await owner.db.select().from(schema.payslip)
  .where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId))))[0];

describe('7fbcc1e0 — One total for the month', () => {
  it('prices RM100.00 × 30 days = RM3,000.00 on the preview and stores the same figure, ignoring a typed amount', async () => {
    const worker = await daily();
    expect(await preview(worker.id)).toEqual({
      ok: true, derived: true, amount: '3000.00', code: 'DAILY_WAGES', inputUnit: 'days', zeroDivisor: null,
      dailyRate: { rate: '100.00', automaticWorkingDays: 22 },
    });
    expect(await save(worker.id, { amount: 1 })).toMatchObject({ ok: true });
    expect(await stored(worker.id)).toEqual([{ txnDate: '2026-10-15', quantity: '30.00', unit: 'days', amount: '3000.00', pricingSource: 'pay_item_rule' }]);
  });

  it('leaves a fixed per-day item as it was: RM50.00 × 3 days = RM150.00, whatever the employee is paid', async () => {
    const worker = await daily();
    const monthly = await hire('Fictional Monthly Worker', {});
    for (const who of [worker, monthly]) {
      const r = await preview(who.id, { componentId: siteDays, quantity: 3 });
      expect(r).toEqual({ ok: true, derived: true, amount: '150.00', code: 'SITE_DAYS', inputUnit: 'days', zeroDivisor: null });
      expect(await save(who.id, { componentId: siteDays, quantity: 3 })).toMatchObject({ ok: true });
      expect((await stored(who.id)).map(r => r.amount)).toEqual(['150.00']);
    }
  });
});

describe('7fbcc1e0 — Day by day', () => {
  it('prices each line at the daily rate × its quantity: 5 lines of 1 day = RM500.00', async () => {
    const worker = await daily();
    const dates = ['2026-10-04', '2026-10-11', '2026-10-17', '2026-10-18', '2026-10-25'];
    const shown = await gridPreview(worker.id, dates.map(d => [d, '1']));
    expect(shown).toMatchObject({ ok: true, derived: true, dailyRate: { rate: '100.00', automaticWorkingDays: 22 } });
    expect(shown.ok && shown.derived ? shown.amounts.map(a => a.amount) : null).toEqual(['100.00', '100.00', '100.00', '100.00', '100.00']);
    expect(await grid(worker.id, dates.map(d => [d, 1]))).toMatchObject({ ok: true, count: 5 });
    const rows = await stored(worker.id);
    expect(rows.map(r => [r.txnDate, r.quantity, r.amount])).toEqual(dates.map(d => [d, '1.00', '100.00']));
    expect(rows.reduce((sum, r) => sum + Number(r.amount), 0)).toBe(500);
  });

  it('uses the rate in force on each line date when the daily rate changes mid-month', async () => {
    const worker = await daily();
    await setCompensation(ctx, { employmentId: worker.id, basicSalary: 2600, rateAmount: 120, effectiveFrom: '2026-10-16' });
    const lines: [string, number][] = [['2026-10-15', 1], ['2026-10-16', 1], ['2026-10-20', 2]];
    const shown = await gridPreview(worker.id, lines.map(([d, q]) => [d, String(q)]));
    expect(shown.ok && shown.derived ? shown.amounts.map(a => [a.txnDate, a.amount]) : null)
      .toEqual([['2026-10-15', '100.00'], ['2026-10-16', '120.00'], ['2026-10-20', '240.00']]);
    expect(await grid(worker.id, lines)).toMatchObject({ ok: true, count: 3 });
    expect((await stored(worker.id)).map(r => [r.txnDate, r.amount])).toEqual([['2026-10-15', '100.00'], ['2026-10-16', '120.00'], ['2026-10-20', '240.00']]);
  });
});

describe('7fbcc1e0 — refused by name before anything is saved', () => {
  it('refuses a monthly-paid and an hourly-paid employee as not paid by the day', async () => {
    const monthly = await hire('Fictional Monthly Worker', {});
    const hourly = await hire('Fictional Hourly Worker', { payMode: 'hourly', rateAmount: 20 });
    for (const [who, name] of [[monthly, 'Fictional Monthly Worker'], [hourly, 'Fictional Hourly Worker']] as const) {
      const refusal = { ok: false, error: 'dailyRateNotDaily', errorValues: { employee: name, date: '2026-10-15' } };
      expect(await preview(who.id)).toEqual(refusal);
      expect(await save(who.id)).toMatchObject(refusal);
      expect(await grid(who.id, [['2026-10-15', 1]])).toMatchObject(refusal);
      expect(await stored(who.id)).toEqual([]);
    }
  });

  it('refuses a daily-rate employee with no daily rate saved: a zero rate, or no salary record on the date', async () => {
    const zero = await daily('Fictional Zero Rate');
    // The write path refuses a daily record without a positive rate, so a legacy row is simulated in place.
    await owner.db.update(schema.compensation).set({ rateAmount: '0.00' })
      .where(and(eq(schema.compensation.employmentId, zero.id), isNull(schema.compensation.validTo)));
    const later = await hire('Fictional Starts November', { payMode: 'daily', rateAmount: 100, effectiveFrom: '2026-11-01' });
    for (const [who, name] of [[zero, 'Fictional Zero Rate'], [later, 'Fictional Starts November']] as const) {
      const refusal = { ok: false, error: 'dailyRateMissing', errorValues: { employee: name, date: '2026-10-15' } };
      expect(await preview(who.id)).toEqual(refusal);
      expect(await save(who.id)).toMatchObject(refusal);
      expect(await stored(who.id)).toEqual([]);
    }
  });
});

describe('7fbcc1e0 — Excel import, both layouts', () => {
  const validate = (headers: readonly string[], rows: string[][]) => validateIndividualImport(ctx, {
    operationId: randomUUID(), sourceName: 'october.xlsx', csv: toCsv([[...headers], ...rows]), scopeIds: [base.companyId],
  });

  it('prices the One total layout and the withdrawn Day by Day layout at the employee daily rate, and names a refused employee', async () => {
    await owner.db.insert(schema.payrollCycle).values({ tenantId: base.tenantId, companyId: base.companyId, name: 'Fictional Regular', code: 'REG', runType: 'regular' });
    const worker = await daily();
    const monthly = await hire('Fictional Monthly Worker', {});

    const total = await validate(INDIVIDUAL_IMPORT_HEADERS.monthly, [
      [worker.code, '', PERIOD, 'REG', 'DAILY_WAGES', '2026-10-31', 'days', '30', '', 'fictional'],
      [monthly.code, '', PERIOD, 'REG', 'DAILY_WAGES', '2026-10-31', 'days', '30', '', 'fictional'],
    ]);
    expect(total.method).toBe('monthly');
    expect(total.preview.rows.map(r => [r.ok, r.reason])).toEqual([[true, ''], [false, 'dailyRateNotDaily']]);
    expect(total.preview.rows[0].amount).toBe('3000.00');
    expect(total.preview.rows[1].detail).toEqual({ employee: 'Fictional Monthly Worker', date: '2026-10-31' });
    expect((await confirmIndividualImport(ctx, { id: total.id, scopeIds: [base.companyId] })).written).toBe(1);

    const dates = ['2026-10-04', '2026-10-11', '2026-10-17', '2026-10-18', '2026-10-25'];
    const byDay = await validate(INDIVIDUAL_IMPORT_HEADERS.daily, dates.map(d => [worker.code, '', PERIOD, 'REG', 'DAILY_WAGES', d, 'days', '1', 'fictional']));
    expect(byDay.method).toBe('daily');
    expect(byDay.preview.rows.map(r => [r.ok, r.reason, r.amount])).toEqual(dates.map(() => [true, '', '100.00']));
    expect((await confirmIndividualImport(ctx, { id: byDay.id, scopeIds: [base.companyId] })).written).toBe(5);

    expect((await stored(worker.id)).map(r => [r.txnDate, r.quantity, r.amount])).toEqual([
      ['2026-10-04', '1.00', '100.00'], ['2026-10-11', '1.00', '100.00'], ['2026-10-17', '1.00', '100.00'],
      ['2026-10-18', '1.00', '100.00'], ['2026-10-25', '1.00', '100.00'], ['2026-10-31', '30.00', '3000.00'],
    ]);
    expect(await stored(monthly.id)).toEqual([]);
  });
});

describe('7fbcc1e0 — the payroll run', () => {
  it('pays the unchanged automatic daily basic plus the transaction: 22 × 100 + 3,000 = 5,200', async () => {
    const worker = await daily();
    expect(await save(worker.id)).toMatchObject({ ok: true });
    const slip = await slipOf(await process(), worker.id);
    expect([slip.basicSalary, slip.daysWorked, slip.grossPay]).toEqual(['2200.00', '22.00', '5200.00']);
  });

  it('re-prices an open-run row after the daily rate is corrected: 22 × 120 + 30 × 120 = 6,240', async () => {
    const worker = await daily();
    expect(await save(worker.id)).toMatchObject({ ok: true });
    expect((await stored(worker.id)).map(r => r.amount)).toEqual(['3000.00']);
    const [open] = await owner.db.select({ id: schema.compensation.id }).from(schema.compensation)
      .where(and(eq(schema.compensation.employmentId, worker.id), isNull(schema.compensation.validTo), isNull(schema.compensation.supersededAt)));
    await updateCompensation(ctx, { compensationId: open.id, employmentId: worker.id, rateAmount: 120 });
    const slip = await slipOf(await process(), worker.id);
    expect((await stored(worker.id)).map(r => [r.amount, r.pricingSource])).toEqual([['3600.00', 'pay_item_rule']]);
    expect([slip.basicSalary, slip.grossPay]).toEqual(['2640.00', '6240.00']);
  });

  it('refuses the item as a recurring pay item, naming it, so the automatic daily basic cannot be paid twice', async () => {
    const worker = await daily();
    await setEmploymentPayComponent(ctx, { employmentId: worker.id, componentId: dailyWages, amount: 0, effectiveFrom: '2026-01-01', allowZeroAmount: true });
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: PERIOD });
    const run = generatePayslips(ctx, { batchId });
    await expect(run).rejects.toBeInstanceOf(PayRuleOneOffOnlyError);
    await expect(run).rejects.toThrow(/DAILY_WAGES/);
  });

  it('refuses the employee rate on a daily payroll policy, which keeps its own rate', async () => {
    await expect(createPolicy(ctx, { companyId: base.companyId, name: 'Fictional Daily Policy', policyType: 'daily', payRule: EMPLOYEE_RATE }))
      .rejects.toThrow(/Individual Transactions only/);
    await expect(createPolicy(ctx, { companyId: base.companyId, name: 'Fictional Fixed Daily Policy', policyType: 'daily', payRule: FIXED_50 }))
      .resolves.toMatchObject({ id: expect.any(String) });
  });
});
