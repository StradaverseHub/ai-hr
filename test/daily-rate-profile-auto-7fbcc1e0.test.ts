/**
 * 7fbcc1e0 (plan revision 2) — A DAILY-PAID EMPLOYEE'S DAYS ON AN ORDINARY PAY ITEM ARE PRICED AT THEIR PROFILE DAILY RATE.
 *
 * For an employee whose pay mode is Daily, a one-off Individual Transaction keyed in Days on a pay item with no
 * calculation of its own (no rule, or a `fixed` one) is priced by the one pricing owner as days × the daily rate saved
 * in the employee's profile (compensation, ADR-0078): Lump Sum reads the rate in force on the pay month's last day,
 * Day by day reads each line's own date. No pay item set-up is needed. Everyone else keeps today's typed amount, and
 * every pay item with its own calculation keeps it. The same owner prices the screen preview, the save, both import
 * layouts (preview and confirmation) and an open run's re-pricing.
 *
 * Fictional data only. EXPECTED FIGURES ARE HAND-COMPUTED LITERALS, never produced by the code under test:
 *   - Daily rate RM100.00: Lump Sum, 30 days = 30 × 100 = RM3,000.00; Day by day, 5 lines of 1 day = 5 × 100 = RM500.00.
 *   - Rate RM120.00 from 16 October: Day by day 15 Oct 1 day = 100.00, 16 Oct 1 day = 120.00, 20 Oct 2 days = 240.00;
 *     a Lump Sum reads 31 October, so 30 days = 30 × 120 = RM3,600.00.
 *   - Fixed-kind pay item, Lump Sum 2 days at RM100.00 = RM200.00.
 *   - Unchanged rules for the same daily-paid employee: per_day RM50.00 × 3 days = 150.00; per_hour RM20.00 × 4 hours =
 *     80.00; formula 40 × days, 3 days = 120.00.
 *   - October 2026 starts on a Thursday and this tenant has no public holidays, so its Monday-to-Friday working days
 *     are 1-2, 5-9, 12-16, 19-23 and 26-30 October: 2 + 5 + 5 + 5 + 5 = 22. Automatic daily basic = 22 × 100 = 2,200.00;
 *     with the 3,000.00 Lump Sum the gross is 5,200.00. After a correction to RM120.00 before October is processed:
 *     basic 22 × 120 = 2,640.00, Lump Sum 30 × 120 = 3,600.00, a Day by day line of 2 days 2 × 120 = 240.00, gross
 *     2,640 + 3,600 + 240 = 6,480.00.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { scope } = vi.hoisted(() => ({ scope: { s: null as unknown, scopeIds: [] as string[] } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('@/lib/scope', () => ({ scopedAdmin: vi.fn(async () => scope) }));
// No next-intl request context in a unit test: the translator echoes its key. Assertions are on figures and refusal
// keys with their values, never on wording.
vi.mock('next-intl/server', () => ({ getTranslations: vi.fn(async () => (key: string) => key) }));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation, updateCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { seedPayComponentCatalog, upsertPayComponent, type PayComponentInput } from '../core/pay-components';
import type { PayRule } from '../core/pay-rule';
import { closeBatch, createBatch, generatePayslips } from '../core/payroll';
import { getIndividualTxn } from '../core/payroll-individual-txn';
import { confirmIndividualImport, validateIndividualImport } from '../core/individual-txn-import';
import { detectIndividualImportMethod } from '../lib/individual-txn-import-contract';
import { INDIVIDUAL_IMPORT_HEADERS, INDIVIDUAL_IMPORT_SHEET } from '../lib/payroll-txn-import-schema';
import { toCsv } from '../lib/csv';
import {
  createIndividualTxnAction,
  createIndividualTxnDayGridAction,
  fetchEmployeeDailyRateBasisAction,
  previewTxnAmountAction,
  previewTxnAmountsAction,
  updateIndividualTxnAction,
} from '../app/payroll/transactions/individual/actions';
import { observeStatements } from './helpers/statement-observer';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const PERIOD = '2026-10';
const FORMULA_40: PayRule = { kind: 'formula', start: { ref: 'number', value: 40 }, terms: [{ op: '*', operand: { ref: 'days' } }] };

let base: Base;
let ctx: SessionContext;
let siteAllowance: string; // no rule at all
let mealFixed: string; //    a `fixed` rule: one stored figure, no calculation of its own
let siteDays: string; //     per_day at RM50.00
let overtime: string; //     per_hour at RM20.00
let formula40: string; //    formula 40 × days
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
  siteAllowance = (await upsertPayComponent(ctx, payItem('SITE_ALLOW', 'Site Allowance', null))).id;
  mealFixed = (await upsertPayComponent(ctx, payItem('MEAL_FIXED', 'Meal Allowance', { kind: 'fixed' }))).id;
  siteDays = (await upsertPayComponent(ctx, payItem('SITE_DAYS', 'Site Days', { kind: 'per_day', rate: 50 }))).id;
  overtime = (await upsertPayComponent(ctx, payItem('OT_HOURS', 'Overtime Hours', { kind: 'per_hour', rate: 20 }))).id;
  formula40 = (await upsertPayComponent(ctx, payItem('FORMULA_40', 'Formula Days', FORMULA_40))).id;
});

/** Ordinary wages: EPF, SOCSO/EIS and PCB all apply (a PCB-only earning is refused by payroll, ADR-0025 §5). */
function payItem(code: string, name: string, rule: PayRule | null): PayComponentInput {
  return {
    code, name, label: name, kind: 'allowance', includedInEpf: true, includedInSocsoEis: true, includedInPcb: true,
    includedInHrdfBase: false, isNonPayable: false, prorates: false, roundingMethod: 'none', rule,
  };
}

/** Hire one fictional employee; `pay` is their salary record (omitted ⇒ none at all). */
async function hire(fullName: string, pay?: { payMode?: string; rateAmount?: number; effectiveFrom?: string }) {
  const e = await hireEmployee(ctx, {
    person: { fullName, primaryEmail: `${randomUUID()}@fb7fbcc1e0r2.test` },
    companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2026-01-01',
  });
  icSerial += 1;
  await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `90020202${String(7000 + icSerial)}` });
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
const monthly = () => hire('Fictional Monthly Worker', {});
const hourly = () => hire('Fictional Hourly Worker', { payMode: 'hourly', rateAmount: 20 });
/** RM120.00 from 16 October: a new salary record mid-month (the earlier one keeps RM100.00 until 15 October). */
const raiseFrom16October = (employmentId: string) =>
  setCompensation(ctx, { employmentId, basicSalary: 2600, rateAmount: 120, effectiveFrom: '2026-10-16' });

/** The one-off rows on file for an employee, straight from the table: the stored amount is what payroll pays. */
const stored = (employmentId: string) => owner.db
  .select({
    txnDate: schema.payrollIndividualTxn.txnDate, quantity: schema.payrollIndividualTxn.quantity, unit: schema.payrollIndividualTxn.unit,
    amount: schema.payrollIndividualTxn.amount, calculationMethod: schema.payrollIndividualTxn.calculationMethod,
    pricingSource: schema.payrollIndividualTxn.pricingSource, pricingRef: schema.payrollIndividualTxn.pricingRef,
  })
  .from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.employmentId, employmentId))
  .orderBy(asc(schema.payrollIndividualTxn.txnDate), asc(schema.payrollIndividualTxn.amount));
const fullRows = (employmentId: string) => owner.db.select().from(schema.payrollIndividualTxn)
  .where(eq(schema.payrollIndividualTxn.employmentId, employmentId)).orderBy(asc(schema.payrollIndividualTxn.txnDate));

type One = { componentId?: string; quantity?: number | null; unit?: string | null; txnDate?: string; payPeriod?: string; amount?: number };
/** Lump Sum: the form's preview… */
const preview = (employmentId: string, o: One = {}) => previewTxnAmountAction({
  employmentId, companyId: base.companyId, payPeriod: o.payPeriod ?? PERIOD, componentId: o.componentId ?? siteAllowance,
  quantity: o.quantity === undefined ? 30 : o.quantity, unit: o.unit === undefined ? 'days' : o.unit, txnDate: o.txnDate ?? '2026-10-15',
});
/** …and its save, with a typed amount the server must replace whenever it prices the row. */
const save = (employmentId: string, o: One = {}) => createIndividualTxnAction({
  employmentId, companyId: base.companyId, payPeriod: o.payPeriod ?? PERIOD, batchId: '', intendedCycleId: null, kind: 'earning',
  componentId: o.componentId ?? siteAllowance, txnDate: o.txnDate ?? '2026-10-15', amount: o.amount ?? 1,
  quantity: o.quantity === undefined ? 30 : o.quantity, unit: o.unit === undefined ? 'days' : o.unit, notes: null,
});
/** Day by day: one line per date, each a quantity of days (the screen sends `days` for a daily-paid employee). */
const grid = (employmentId: string, lines: [string, number, number?][], o: { componentId?: string; unit?: string | null } = {}) =>
  createIndividualTxnDayGridAction({
    employmentId, companyId: base.companyId, payPeriod: PERIOD, batchId: '', kind: 'earning', componentId: o.componentId ?? siteAllowance,
    unit: o.unit === undefined ? 'days' : o.unit, intendedCycleId: null,
    lines: lines.map(([txnDate, quantity, amount]) => ({ txnDate, quantity, amount: amount ?? 0, notes: null })),
  });
const gridPreview = (employmentId: string, lines: [string, string][]) => previewTxnAmountsAction({
  employmentId, companyId: base.companyId, payPeriod: PERIOD, componentId: siteAllowance, unit: 'days',
  entries: lines.map(([txnDate, quantity]) => ({ txnDate, quantity })),
});
async function process(period = PERIOD) {
  const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: period });
  await generatePayslips(ctx, { batchId });
  return batchId;
}
const slipOf = async (batchId: string, employmentId: string) => (await owner.db.select().from(schema.payslip)
  .where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId))))[0];
const LUMP = 'profile_daily_rate:lump';
const DAILY = 'profile_daily_rate:daily';

describe('7fbcc1e0 r2 — Lump Sum, daily-paid employee, pay item with no calculation of its own', () => {
  it('prices 30 days × RM100.00 = RM3,000.00 on the preview and stores it, replacing a typed amount', async () => {
    const worker = await daily();
    expect(await preview(worker.id)).toEqual({
      ok: true, derived: true, amount: '3000.00', code: 'SITE_ALLOW', inputUnit: 'days', zeroDivisor: null,
      dailyRate: { rate: '100.00', automaticWorkingDays: 22 }, profileDailyRate: true,
    });
    expect(await save(worker.id, { amount: 1234.56 })).toMatchObject({ ok: true });
    expect(await stored(worker.id)).toEqual([{
      txnDate: '2026-10-15', quantity: '30.00', unit: 'days', amount: '3000.00', calculationMethod: null, pricingSource: 'pay_item_rule', pricingRef: LUMP,
    }]);
  });

  it('prices a fixed-kind pay item the same way: 2 days × RM100.00 = RM200.00', async () => {
    const worker = await daily();
    expect(await preview(worker.id, { componentId: mealFixed, quantity: 2 })).toMatchObject({ ok: true, derived: true, amount: '200.00', code: 'MEAL_FIXED', profileDailyRate: true });
    expect(await save(worker.id, { componentId: mealFixed, quantity: 2, amount: 9 })).toMatchObject({ ok: true });
    expect((await stored(worker.id)).map(r => [r.amount, r.pricingRef])).toEqual([['200.00', LUMP]]);
  });

  it('reads the rate in force on the pay month\'s last day: RM120.00 from 16 October ⇒ 30 × 120 = RM3,600.00', async () => {
    const worker = await daily();
    await raiseFrom16October(worker.id);
    expect(await preview(worker.id, { txnDate: '2026-10-05' })).toMatchObject({ ok: true, derived: true, amount: '3600.00', dailyRate: { rate: '120.00' } });
    expect(await save(worker.id, { txnDate: '2026-10-05' })).toMatchObject({ ok: true });
    expect((await stored(worker.id)).map(r => r.amount)).toEqual(['3600.00']);
  });

  it('keeps the typed figure when the Input type is Amount, Hours or Qty', async () => {
    const worker = await daily();
    expect(await preview(worker.id, { unit: 'amount', quantity: null })).toEqual({ ok: true, derived: false });
    expect(await save(worker.id, { unit: 'amount', quantity: null, amount: 250, txnDate: '2026-10-05' })).toMatchObject({ ok: true });
    expect(await save(worker.id, { unit: 'hours', quantity: 8, amount: 64.5, txnDate: '2026-10-06' })).toMatchObject({ ok: true });
    expect(await save(worker.id, { unit: 'qty', quantity: 3, amount: 33.33, txnDate: '2026-10-07' })).toMatchObject({ ok: true });
    expect((await stored(worker.id)).map(r => [r.txnDate, r.unit, r.amount, r.pricingSource])).toEqual([
      ['2026-10-05', 'amount', '250.00', null], ['2026-10-06', 'hours', '64.50', null], ['2026-10-07', 'qty', '33.33', null],
    ]);
  });

  it('refuses a daily-paid employee with no daily rate saved, naming the employee, before anything is saved', async () => {
    const zero = await daily('Fictional Zero Rate');
    // The write path refuses a daily record without a positive rate, so a legacy row is simulated in place.
    await owner.db.update(schema.compensation).set({ rateAmount: '0.00' })
      .where(and(eq(schema.compensation.employmentId, zero.id), isNull(schema.compensation.validTo)));
    const refusal = { ok: false, error: 'dailyRateMissing', errorValues: { employee: 'Fictional Zero Rate', date: '2026-10-31' } };
    expect(await preview(zero.id)).toEqual(refusal);
    expect(await save(zero.id)).toMatchObject(refusal);
    expect(await grid(zero.id, [['2026-10-15', 1]])).toMatchObject({ ok: false, error: 'dailyRateMissing', errorValues: { employee: 'Fictional Zero Rate', date: '2026-10-15' } });
    expect(await stored(zero.id)).toEqual([]);
  });
});

describe('7fbcc1e0 r2 — Day by day, daily-paid employee, pay item with no calculation of its own', () => {
  it('prices each line at the daily rate × its days: 5 lines of 1 day = RM500.00', async () => {
    const worker = await daily();
    const dates = ['2026-10-04', '2026-10-11', '2026-10-17', '2026-10-18', '2026-10-25'];
    const shown = await gridPreview(worker.id, dates.map(d => [d, '1']));
    expect(shown).toMatchObject({ ok: true, derived: true, profileDailyRate: true, dailyRate: { rate: '100.00', automaticWorkingDays: 22 } });
    expect(shown.ok && shown.derived ? shown.amounts.map(a => [a.amount, a.rate]) : null).toEqual(dates.map(() => ['100.00', '100.00']));
    expect(await grid(worker.id, dates.map(d => [d, 1, 7]))).toMatchObject({ ok: true, count: 5 });
    const rows = await stored(worker.id);
    expect(rows.map(r => [r.txnDate, r.quantity, r.amount, r.pricingRef])).toEqual(dates.map(d => [d, '1.00', '100.00', DAILY]));
    expect(rows.reduce((sum, r) => sum + Number(r.amount), 0)).toBe(500);
  });

  it('prices each line at its own date\'s rate when the rate changes mid-month', async () => {
    const worker = await daily();
    await raiseFrom16October(worker.id);
    const lines: [string, number][] = [['2026-10-15', 1], ['2026-10-16', 1], ['2026-10-20', 2]];
    const shown = await gridPreview(worker.id, lines.map(([d, q]) => [d, String(q)]));
    expect(shown.ok && shown.derived ? shown.amounts.map(a => [a.txnDate, a.rate, a.amount]) : null)
      .toEqual([['2026-10-15', '100.00', '100.00'], ['2026-10-16', '120.00', '120.00'], ['2026-10-20', '120.00', '240.00']]);
    expect(await grid(worker.id, lines)).toMatchObject({ ok: true, count: 3 });
    expect((await stored(worker.id)).map(r => [r.txnDate, r.amount])).toEqual([['2026-10-15', '100.00'], ['2026-10-16', '120.00'], ['2026-10-20', '240.00']]);
  });

  it('an edit re-prices a row as it was keyed: a Day by day line on its own date, a Lump Sum on the month end', async () => {
    const worker = await daily();
    await raiseFrom16October(worker.id);
    expect(await grid(worker.id, [['2026-10-15', 1]])).toMatchObject({ ok: true, count: 1 });
    const lump = await save(worker.id, { txnDate: '2026-10-14', quantity: 30 });
    const [line] = (await fullRows(worker.id)).filter(r => r.txnDate === '2026-10-15');
    expect((await getIndividualTxn(ctx, { id: line.id }))?.entry).toBe('daily');
    expect(lump.ok && (await getIndividualTxn(ctx, { id: lump.id! }))?.entry).toBe('lump');
    const edit = (id: string, txnDate: string, quantity: number) => updateIndividualTxnAction({
      id, companyId: base.companyId, kind: 'earning', componentId: siteAllowance, txnDate, amount: 1, quantity, unit: 'days', notes: null,
    });
    // 2 days at the 15 October rate (RM100.00) = 200.00, not the month-end RM120.00.
    expect(await edit(line.id, '2026-10-15', 2)).toMatchObject({ ok: true });
    // 10 days at the month-end rate (RM120.00) = 1,200.00.
    expect(await edit(lump.ok ? lump.id! : '', '2026-10-14', 10)).toMatchObject({ ok: true });
    expect((await stored(worker.id)).map(r => [r.txnDate, r.amount, r.pricingRef])).toEqual([['2026-10-14', '1200.00', LUMP], ['2026-10-15', '200.00', DAILY]]);
  });

  it('reads daily rates once per save, however many lines: 2 rate reads for 2 lines and for 5 lines', async () => {
    const a = await daily('Fictional Daily Worker A');
    const b = await daily('Fictional Daily Worker B');
    const rateReads = (statements: readonly { sql: string }[]) => statements.filter(s => s.sql.includes('rate_amount::text as rate_amount')).length;
    const two = await observeStatements(() => grid(a.id, [['2026-10-05', 1], ['2026-10-06', 1]]));
    const five = await observeStatements(() => grid(b.id, [['2026-10-05', 1], ['2026-10-06', 1], ['2026-10-07', 1], ['2026-10-08', 1], ['2026-10-09', 1]]));
    expect(two.result).toMatchObject({ ok: true, count: 2 });
    expect(five.result).toMatchObject({ ok: true, count: 5 });
    console.log('GRID_RATE_READS ' + JSON.stringify({ two: rateReads(two.statements), five: rateReads(five.statements) }));
    // One for the action's pricing, one for the ledger writer's marker: never one per line.
    expect(rateReads(two.statements)).toBe(2);
    expect(rateReads(five.statements)).toBe(2);
    expect((await stored(b.id)).map(r => r.amount)).toEqual(['100.00', '100.00', '100.00', '100.00', '100.00']);
  });
});

describe('7fbcc1e0 r2 — unchanged for everyone and everything else', () => {
  it('keeps a monthly- or hourly-paid employee\'s typed amount on Days, with no pricing marker, on the form and the grid', async () => {
    for (const who of [await monthly(), await hourly()]) {
      expect(await preview(who.id)).toEqual({ ok: true, derived: false });
      expect(await save(who.id, { amount: 456.78 })).toMatchObject({ ok: true });
      expect(await grid(who.id, [['2026-10-20', 1, 80], ['2026-10-21', 2, 160]])).toMatchObject({ ok: true, count: 2 });
      expect(await stored(who.id)).toEqual([
        { txnDate: '2026-10-15', quantity: '30.00', unit: 'days', amount: '456.78', calculationMethod: null, pricingSource: null, pricingRef: null },
        { txnDate: '2026-10-20', quantity: '1.00', unit: 'days', amount: '80.00', calculationMethod: null, pricingSource: null, pricingRef: null },
        { txnDate: '2026-10-21', quantity: '2.00', unit: 'days', amount: '160.00', calculationMethod: null, pricingSource: null, pricingRef: null },
      ]);
    }
  });

  it('prices formula, per_hour and fixed per_day items for a daily-paid employee by their own rule, as before', async () => {
    const worker = await daily();
    const cases: [string, string, string, number, string][] = [
      [siteDays, 'SITE_DAYS', 'days', 3, '150.00'], [overtime, 'OT_HOURS', 'hours', 4, '80.00'], [formula40, 'FORMULA_40', 'days', 3, '120.00'],
    ];
    for (const [componentId, code, unit, quantity, amount] of cases) {
      expect(await preview(worker.id, { componentId, unit, quantity })).toEqual({ ok: true, derived: true, amount, code, inputUnit: unit, zeroDivisor: null });
    }
    for (const [i, [componentId, , unit, quantity]] of cases.entries()) {
      expect(await save(worker.id, { componentId, unit, quantity, txnDate: `2026-10-0${i + 5}` })).toMatchObject({ ok: true });
    }
    const rows = await stored(worker.id);
    expect(rows.map(r => r.amount)).toEqual(['150.00', '80.00', '120.00']);
    expect(rows.every(r => r.pricingSource === 'pay_item_rule' && /^rule:/.test(r.pricingRef ?? ''))).toBe(true);
  });

  it('tells the screen whether the employee is paid by the day this month, in one transaction within its read budget', async () => {
    const worker = await daily();
    const other = await monthly();
    const hour = await hourly();
    const BUDGET = { transactions: 1, statements: 12 };
    const observed = await observeStatements(() => fetchEmployeeDailyRateBasisAction({ employmentId: worker.id, companyId: base.companyId, payPeriod: PERIOD }));
    console.log('ACTION_BUDGET ' + JSON.stringify({ action: 'fetchEmployeeDailyRateBasisAction', transactions: observed.transactions, statements: observed.statements.length }));
    expect(observed.result).toEqual({ rate: '100.00', automaticWorkingDays: 22 });
    expect(observed.transactions).toBe(BUDGET.transactions);
    expect(observed.statements.length).toBeLessThanOrEqual(BUDGET.statements);
    expect(await fetchEmployeeDailyRateBasisAction({ employmentId: other.id, companyId: base.companyId, payPeriod: PERIOD })).toBeNull();
    expect(await fetchEmployeeDailyRateBasisAction({ employmentId: hour.id, companyId: base.companyId, payPeriod: PERIOD })).toBeNull();
    // Outside the caller's companies: nothing is read and nothing is said.
    const outside = await observeStatements(() => fetchEmployeeDailyRateBasisAction({ employmentId: worker.id, companyId: randomUUID(), payPeriod: PERIOD }));
    expect(outside.result).toBeNull();
    expect(outside.statements).toEqual([]);
  });
});

describe('7fbcc1e0 r2 — Excel import, both layouts', () => {
  const validate = (headers: readonly string[], rows: string[][]) => validateIndividualImport(ctx, {
    operationId: randomUUID(), sourceName: 'october.xlsx', csv: toCsv([[...headers], ...rows]), scopeIds: [base.companyId],
  });
  const cycle = () => owner.db.insert(schema.payrollCycle).values({ tenantId: base.tenantId, companyId: base.companyId, name: 'Fictional Regular', code: 'REG', runType: 'regular' });

  it('Lump Sum layout: prices a daily-paid employee\'s Days row (typed Amount replaced) and leaves the others as typed', async () => {
    await cycle();
    const worker = await daily();
    const other = await monthly();
    const total = await validate(INDIVIDUAL_IMPORT_HEADERS.monthly, [
      [worker.code, '', PERIOD, 'REG', 'SITE_ALLOW', '2026-10-15', 'days', '30', '999', 'fictional'],
      [worker.code, '', PERIOD, 'REG', 'SITE_ALLOW', '2026-10-16', 'amount', '', '250', 'fictional'],
      [other.code, '', PERIOD, 'REG', 'SITE_ALLOW', '2026-10-15', 'days', '30', '456.78', 'fictional'],
    ]);
    expect(total.method).toBe('monthly');
    expect(total.preview.rows.map(r => [r.ok, r.reason, r.amount])).toEqual([[true, '', '3000.00'], [true, '', '250.00'], [true, '', '456.78']]);
    expect((await confirmIndividualImport(ctx, { id: total.id, scopeIds: [base.companyId] })).written).toBe(3);
    expect((await stored(worker.id)).map(r => [r.txnDate, r.amount, r.pricingRef])).toEqual([['2026-10-15', '3000.00', LUMP], ['2026-10-16', '250.00', null]]);
    expect((await stored(other.id)).map(r => [r.amount, r.pricingSource])).toEqual([['456.78', null]]);
  });

  it('withdrawn Day by Day layout: prices a daily-paid employee\'s Days rows; a monthly-paid employee\'s rows are as before', async () => {
    await cycle();
    const worker = await daily();
    const other = await monthly();
    const byDay = await validate(INDIVIDUAL_IMPORT_HEADERS.daily, [
      [worker.code, '', PERIOD, 'REG', 'SITE_ALLOW', '2026-10-04', 'days', '1', 'fictional'],
      [worker.code, '', PERIOD, 'REG', 'SITE_ALLOW', '2026-10-11', 'days', '2', 'fictional'],
      [other.code, '', PERIOD, 'REG', 'SITE_ALLOW', '2026-10-04', 'amount', '75', 'fictional'],
      [other.code, '', PERIOD, 'REG', 'SITE_ALLOW', '2026-10-11', 'days', '1', 'fictional'],
    ]);
    expect(byDay.method).toBe('daily');
    expect(byDay.preview.rows.map(r => [r.ok, r.reason, r.ok ? r.amount : ''])).toEqual([
      [true, '', '100.00'], [true, '', '200.00'], [true, '', '75.00'], [false, 'dailyInputTypeMismatch', ''],
    ]);
    expect((await confirmIndividualImport(ctx, { id: byDay.id, scopeIds: [base.companyId] })).written).toBe(3);
    expect((await stored(worker.id)).map(r => [r.txnDate, r.amount, r.pricingRef])).toEqual([['2026-10-04', '100.00', DAILY], ['2026-10-11', '200.00', DAILY]]);
    expect((await stored(other.id)).map(r => [r.amount, r.pricingSource])).toEqual([['75.00', null]]);
  });

  it('accepts a file made with the template before the rename: same headings, same sheet name', async () => {
    await cycle();
    const worker = await daily();
    // The heading row of the "One Total for the Month" template as it was downloaded before this change.
    const before = ['Employee ID', 'Employee Name (Optional)', 'Month with Year', 'Pay Cycle', 'Pay Item', 'Effective Date', 'Input Type', 'Quantity', 'Amount', 'Remark'];
    expect(INDIVIDUAL_IMPORT_SHEET.monthly).toBe('Monthly Transactions');
    expect(detectIndividualImportMethod(toCsv([before]))).toBe('monthly');
    const old = await validate(before, [[worker.code, '', PERIOD, 'REG', 'SITE_ALLOW', '2026-10-15', 'days', '30', '', 'fictional']]);
    expect(old.preview.rows.map(r => [r.ok, r.amount])).toEqual([[true, '3000.00']]);
    expect((await confirmIndividualImport(ctx, { id: old.id, scopeIds: [base.companyId] })).written).toBe(1);
  });
});

describe('7fbcc1e0 r2 — the payroll run', () => {
  it('pays the unchanged automatic daily basic plus the transaction: 22 × 100 + 3,000 = 5,200', async () => {
    const worker = await daily();
    expect(await save(worker.id)).toMatchObject({ ok: true });
    const slip = await slipOf(await process(), worker.id);
    expect([slip.basicSalary, slip.daysWorked, slip.grossPay]).toEqual(['2200.00', '22.00', '5200.00']);
  });

  it('re-prices open-run rows after the rate is corrected (22 × 120 + 30 × 120 + 2 × 120 = 6,480); a closed run is untouched', async () => {
    const worker = await daily();
    const other = await monthly();
    // September: keyed, processed and closed at RM100.00.
    expect(await save(worker.id, { payPeriod: '2026-09', txnDate: '2026-09-15' })).toMatchObject({ ok: true });
    const september = await process('2026-09');
    await closeBatch(ctx, { batchId: september });
    // The figures the closed run paid (a later rate correction may flag runs, but never re-figures a closed one).
    const paid = async () => { const s = await slipOf(september, worker.id); return [s.basicSalary, s.daysWorked, s.grossPay, s.netPay]; };
    const closedSlip = await paid();
    const [closedRow] = (await fullRows(worker.id)).filter(r => r.payPeriod === '2026-09');
    expect([closedRow.amount, closedRow.pricingRef]).toEqual(['3000.00', LUMP]);

    // October: a Lump Sum and a Day by day line at RM100.00, and a monthly-paid employee's typed Days row.
    expect(await save(worker.id)).toMatchObject({ ok: true });
    expect(await grid(worker.id, [['2026-10-20', 2]])).toMatchObject({ ok: true, count: 1 });
    expect(await save(other.id, { amount: 456.78 })).toMatchObject({ ok: true });
    expect((await stored(worker.id)).filter(r => r.txnDate >= '2026-10-01').map(r => r.amount)).toEqual(['3000.00', '200.00']);

    // The daily rate is corrected to RM120.00 before October is processed.
    const [open] = await owner.db.select({ id: schema.compensation.id }).from(schema.compensation)
      .where(and(eq(schema.compensation.employmentId, worker.id), isNull(schema.compensation.validTo), isNull(schema.compensation.supersededAt)));
    await updateCompensation(ctx, { compensationId: open.id, employmentId: worker.id, rateAmount: 120 });
    const october = await process();

    expect((await stored(worker.id)).filter(r => r.txnDate >= '2026-10-01').map(r => [r.txnDate, r.amount, r.pricingRef]))
      .toEqual([['2026-10-15', '3600.00', LUMP], ['2026-10-20', '240.00', DAILY]]);
    const slip = await slipOf(october, worker.id);
    expect([slip.basicSalary, slip.grossPay]).toEqual(['2640.00', '6480.00']);
    expect((await stored(other.id)).map(r => [r.amount, r.pricingSource])).toEqual([['456.78', null]]);

    // The closed September run and its row are exactly as they were.
    expect((await fullRows(worker.id)).filter(r => r.payPeriod === '2026-09')).toEqual([closedRow]);
    expect(await paid()).toEqual(closedSlip);
  });
});
