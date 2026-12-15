/**
 * 7fbcc1e0 — A PAY ITEM PRICED AT THE EMPLOYEE'S OWN DAILY RATE IS REFUSED WHEN IT IS ASSIGNED, NOT ONLY WHEN PAYROLL RUNS.
 *
 * The item is a one-off Individual Transaction item: a recurring copy would pay the days the automatic daily basic
 * already pays. Every writer that creates or changes a recurring assignment refuses it by name before writing anything:
 * the Fixed Transaction writer (set / add / edit / lengthen / the screen / the import), a payroll run's item writer and
 * its CSV import, the attendance allowance transfer, a payroll policy's converted-overtime pay item, and the Pay Item
 * save that would switch an item still held as a recurring or run item (naming how many employees hold it). Ending such
 * a row earlier and removing it stay allowed, so a row written before this guard can be cleaned up. The payroll kernel's
 * refusal stays as the last line of defence; as built today it refuses the company's whole run, writing no payslip.
 *
 * Fictional data only. Every expected value is a literal: the item codes, the counts (2 recurring + 1 run item = 3
 * employees), the dates and the stored rows.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { redirect, scope } = vi.hoisted(() => ({
  redirect: vi.fn((_url: string) => undefined),
  scope: { s: null as unknown, scopeIds: [] as string[] },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('next/navigation', () => ({ redirect, notFound: vi.fn(() => undefined) }));
vi.mock('@/lib/scope', () => ({ scopedAdmin: vi.fn(async () => scope) }));

import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import {
  addFixedTransaction,
  archiveEmploymentPayComponent,
  editFixedTransaction,
  endEmploymentPayComponent,
  importBatchComponents,
  seedPayComponentCatalog,
  setEmploymentPayComponent,
  setPayrollBatchComponent,
  updateEmploymentPayComponent,
  updatePayComponent,
  upsertPayComponent,
  type PayComponentInput,
} from '../core/pay-components';
import { EmployeeDailyRateRecurringError, EmployeeDailyRateRuleInUseError, PayRuleOneOffOnlyError, type PayRule } from '../core/pay-rule';
import { createPolicy } from '../core/payroll-policy';
import { projectAttendanceAllowanceTx } from '../core/payroll-attendance-allowance';
import { createBatch, generatePayslips } from '../core/payroll';
import { txnImportReason, validateTxnImport } from '../core/payroll-txn-import';
import { createFixedTransactionAction } from '../app/payroll/transactions/fixed/actions';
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
  await setModule(base.tenantId, 'payroll', 'active');
  await setModule(base.tenantId, 'typed_pay_components', 'active');
  await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  ctx = await entitledCtx(base);
  scope.s = ctx;
  scope.scopeIds = [base.companyId];
  redirect.mockClear();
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

/** Hire one fictional employee; `daily` gives them a Daily salary record at RM100.00 (else a monthly one). */
async function hire(fullName: string, daily = false) {
  const email = `${randomUUID()}@fb7fbcc1e0.test`;
  const e = await hireEmployee(ctx, {
    person: { fullName, primaryEmail: email },
    companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2026-01-01',
  });
  icSerial += 1;
  await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `90020202${String(7000 + icSerial)}` });
  await setCompensation(ctx, {
    employmentId: e.employmentId, basicSalary: 2600, monthlyAllowance: 0, effectiveFrom: '2026-01-01',
    ...(daily ? { payMode: 'daily', rateAmount: 100 } : {}),
  });
  const [row] = await owner.db.select({ code: schema.employment.employeeCode }).from(schema.employment).where(eq(schema.employment.id, e.employmentId));
  return { id: e.employmentId, code: row.code!, email };
}

/** The live (non-superseded) recurring rows of one employee, straight from the table. */
const recurringRows = (employmentId: string) => owner.db
  .select({ componentId: schema.employmentPayComponent.componentId, validFrom: schema.employmentPayComponent.validFrom,
    validTo: schema.employmentPayComponent.validTo, supersededAt: schema.employmentPayComponent.supersededAt })
  .from(schema.employmentPayComponent).where(eq(schema.employmentPayComponent.employmentId, employmentId))
  .orderBy(asc(schema.employmentPayComponent.validFrom));

/** A recurring row as it could exist from before this guard: written straight to the table, past every writer. */
async function preGuardRow(employmentId: string, validTo: string | null = '2026-12-31') {
  const [row] = await owner.db.insert(schema.employmentPayComponent).values({
    tenantId: base.tenantId, employmentId, componentId: dailyWages, amount: '100.00', validFrom: '2026-01-01', validTo, currency: 'MYR',
  }).returning({ id: schema.employmentPayComponent.id });
  return row.id;
}

/** The refusal every assignment writer raises, with the pay item it names. */
const refusedFor = (code: string) => expect.objectContaining({ name: 'EmployeeDailyRateRecurringError', code });

describe('7fbcc1e0 — recurring (Fixed Transaction) writers', () => {
  it('refuses set and add before writing anything, naming the pay item', async () => {
    const worker = await hire('Fictional Daily Worker', true);
    await expect(setEmploymentPayComponent(ctx, { employmentId: worker.id, componentId: dailyWages, amount: 100, effectiveFrom: '2026-10-01' }))
      .rejects.toEqual(refusedFor('DAILY_WAGES'));
    await expect(addFixedTransaction(ctx, { employmentId: worker.id, componentId: dailyWages, amount: 100, effectiveFrom: '2026-10-01' }))
      .rejects.toBeInstanceOf(EmployeeDailyRateRecurringError);
    // A fixed per-day item is still a recurring item, as before.
    await setEmploymentPayComponent(ctx, { employmentId: worker.id, componentId: siteDays, amount: 50, effectiveFrom: '2026-10-01' });
    expect(await recurringRows(worker.id)).toEqual([{ componentId: siteDays, validFrom: '2026-10-01', validTo: null, supersededAt: null }]);
  });

  it('the Fixed Transaction screen names the pay item with its own message key', async () => {
    const worker = await hire('Fictional Daily Worker', true);
    const fd = new FormData();
    for (const [k, v] of Object.entries({ employmentId: worker.id, componentId: dailyWages, effectiveFrom: '2026-10-01', payrollCycleId: randomUUID(), amount: '100' })) fd.set(k, v);
    await createFixedTransactionAction(fd);
    expect(redirect).toHaveBeenCalledTimes(1);
    const url = new URL(String(redirect.mock.calls[0][0]), 'http://fictional.test');
    expect([url.pathname, url.searchParams.get('error'), url.searchParams.get('clashCode')])
      .toEqual(['/payroll/transactions/fixed', 'employeeDailyRateRecurring', 'DAILY_WAGES']);
    expect(await recurringRows(worker.id)).toEqual([]);
  });

  it('a row from before the guard: editing or lengthening it is refused; ending it earlier and removing it stay allowed', async () => {
    const worker = await hire('Fictional Daily Worker', true);
    const id = await preGuardRow(worker.id);
    // Re-versioning (a new amount) goes through the writer and is refused.
    await expect(updateEmploymentPayComponent(ctx, { id, employmentId: worker.id, amount: 120, effectiveFrom: '2026-01-01', effectiveTo: '2026-12-31' }))
      .rejects.toEqual(refusedFor('DAILY_WAGES'));
    // Lengthening, through the pop-up's in-place end-date change and through End, is refused.
    await expect(editFixedTransaction(ctx, { id, employmentId: worker.id, amount: 100, effectiveFrom: '2026-01-01', effectiveTo: '2027-06-30', remarks: null }))
      .rejects.toEqual(refusedFor('DAILY_WAGES'));
    await expect(editFixedTransaction(ctx, { id, employmentId: worker.id, amount: 100, effectiveFrom: '2026-01-01', effectiveTo: null, remarks: null }))
      .rejects.toEqual(refusedFor('DAILY_WAGES'));
    await expect(endEmploymentPayComponent(ctx, { id, employmentId: worker.id, effectiveTo: '2027-03-31' }))
      .rejects.toEqual(refusedFor('DAILY_WAGES'));
    expect(await recurringRows(worker.id)).toEqual([{ componentId: dailyWages, validFrom: '2026-01-01', validTo: '2026-12-31', supersededAt: null }]);
    // Ending it earlier is allowed, both ways.
    await endEmploymentPayComponent(ctx, { id, employmentId: worker.id, effectiveTo: '2026-11-30' });
    expect((await editFixedTransaction(ctx, { id, employmentId: worker.id, amount: 100, effectiveFrom: '2026-01-01', effectiveTo: '2026-09-30', remarks: null })).changed).toBe(true);
    expect(await recurringRows(worker.id)).toEqual([{ componentId: dailyWages, validFrom: '2026-01-01', validTo: '2026-09-30', supersededAt: null }]);
    // And removing it is allowed.
    await archiveEmploymentPayComponent(ctx, { id, employmentId: worker.id });
    const [removed] = await recurringRows(worker.id);
    expect(removed.supersededAt).not.toBeNull();
  });

  it('the Fixed Transaction import refuses the row at preview, and words a write-time refusal the same way', async () => {
    const worker = await hire('Fictional Daily Worker', true);
    const records = [
      { employee_id: worker.code, employee_name: '', pay_item_code: 'DAILY_WAGES', start_date: '2026-10-01', amount: '100.00' },
      { employee_id: worker.code, employee_name: '', pay_item_code: 'SITE_DAYS', start_date: '2026-10-01', amount: '50.00' },
    ];
    const preview = await validateTxnImport(ctx, { kind: 'fixed', scopeIds: [base.companyId], records });
    expect(preview.rows[0]).toMatchObject({ rowNum: 2, ok: false, reason: 'employeeDailyRateRecurring', detail: { code: 'DAILY_WAGES' } });
    expect(preview.rows[1].reason).not.toBe('employeeDailyRateRecurring');
    expect(txnImportReason(new EmployeeDailyRateRecurringError('DAILY_WAGES'))).toEqual({ reason: 'employeeDailyRateRecurring', detail: { code: 'DAILY_WAGES' } });
  });
});

describe('7fbcc1e0 — payroll run items, allowance transfer and policy', () => {
  it("refuses a payroll run's item and names the row in the run's CSV import, writing nothing", async () => {
    const worker = await hire('Fictional Daily Worker', true);
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: PERIOD });
    await expect(setPayrollBatchComponent(ctx, { batchId, employmentId: worker.id, componentId: dailyWages, amount: 100 }))
      .rejects.toEqual(refusedFor('DAILY_WAGES'));
    const csvText = `email,component,amount\n${worker.email},DAILY_WAGES,100\n${worker.email},SITE_DAYS,50\n`;
    const dry = await importBatchComponents(ctx, { batchId, csvText, dryRun: true });
    expect(dry.rows.map(r => [r.line, r.ok, r.employeeDailyRateItem ?? false])).toEqual([[2, false, true], [3, true, false]]);
    expect(dry.rows[0].error).toMatch(/DAILY_WAGES/);
    const done = await importBatchComponents(ctx, { batchId, csvText, dryRun: false });
    expect(done.imported).toBe(1);
    const items = await owner.db.select({ componentId: schema.payrollBatchComponent.componentId, amount: schema.payrollBatchComponent.amount })
      .from(schema.payrollBatchComponent).where(eq(schema.payrollBatchComponent.batchId, batchId));
    expect(items).toEqual([{ componentId: siteDays, amount: '50.00' }]);
  });

  it('refuses an attendance allowance transfer onto the item', async () => {
    const worker = await hire('Fictional Daily Worker', true);
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: PERIOD });
    await expect(withTenant(ctx, tx => projectAttendanceAllowanceTx(tx, ctx, {
      batchId, companyId: base.companyId, payMonth: PERIOD, policyId: randomUUID(),
      contributions: [{ resultId: randomUUID(), employmentId: worker.id, componentId: dailyWages, periodKey: PERIOD, amount: '10.00' }],
    }))).rejects.toEqual(refusedFor('DAILY_WAGES'));
    expect(await owner.db.select().from(schema.payrollBatchComponent).where(eq(schema.payrollBatchComponent.batchId, batchId))).toEqual([]);
  });

  it("refuses the item as a payroll policy's converted-overtime pay item; a fixed per-day item is still accepted", async () => {
    const convertTo = (componentId: string) => ({ overtime: { maxAmount: 200, exceedHandling: { action: 'convert' as const, componentId } } });
    await expect(createPolicy(ctx, { companyId: base.companyId, name: 'Fictional OT Policy', policyType: 'monthly', config: convertTo(dailyWages) }))
      .rejects.toEqual(refusedFor('DAILY_WAGES'));
    await expect(createPolicy(ctx, { companyId: base.companyId, name: 'Fictional OT Policy', policyType: 'monthly', config: convertTo(siteDays) }))
      .resolves.toMatchObject({ id: expect.any(String) });
  });
});

describe('7fbcc1e0 — the Pay Item save', () => {
  it('refuses switching an item to the employee rate while 3 employees hold it as a recurring or run item, naming 3', async () => {
    const [a, b, c] = [await hire('Fictional Worker A'), await hire('Fictional Worker B'), await hire('Fictional Worker C', true)];
    await setEmploymentPayComponent(ctx, { employmentId: a.id, componentId: siteDays, amount: 50, effectiveFrom: '2026-01-01' });
    await setEmploymentPayComponent(ctx, { employmentId: b.id, componentId: siteDays, amount: 50, effectiveFrom: '2026-01-01', effectiveTo: '2026-06-30' });
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: PERIOD });
    await setPayrollBatchComponent(ctx, { batchId, employmentId: c.id, componentId: siteDays, amount: 50 });
    const save = updatePayComponent(ctx, payItem('SITE_DAYS', 'Site Days', EMPLOYEE_RATE));
    await expect(save).rejects.toBeInstanceOf(EmployeeDailyRateRuleInUseError);
    await expect(save).rejects.toMatchObject({ code: 'SITE_DAYS', employees: 3 });
    await expect(save).rejects.toThrow(/for 3 employees/);
    const [item] = await owner.db.select({ rule: schema.payComponent.rule }).from(schema.payComponent).where(eq(schema.payComponent.id, siteDays));
    expect(item.rule).toEqual(FIXED_50);
  });

  it('lets an item no employee holds as a recurring or run item switch to the employee rate', async () => {
    const tripDays = (await upsertPayComponent(ctx, payItem('TRIP_DAYS', 'Trip Days', FIXED_50))).id;
    await updatePayComponent(ctx, payItem('TRIP_DAYS', 'Trip Days', EMPLOYEE_RATE));
    const [item] = await owner.db.select({ rule: schema.payComponent.rule }).from(schema.payComponent).where(eq(schema.payComponent.id, tripDays));
    expect(item.rule).toEqual(EMPLOYEE_RATE);
  });
});

describe('7fbcc1e0 — the payroll kernel, the last line of defence', () => {
  it('refuses a row from before the guard by name; as built it stops the whole company run and writes no payslip', async () => {
    const worker = await hire('Fictional Daily Worker', true);
    const colleague = await hire('Fictional Monthly Colleague');
    await preGuardRow(worker.id, null);
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: PERIOD });
    const run = generatePayslips(ctx, { batchId });
    await expect(run).rejects.toBeInstanceOf(PayRuleOneOffOnlyError);
    await expect(run).rejects.toThrow(/DAILY_WAGES/);
    // Nobody is paid: not the employee holding the item, and not the colleague who does not hold it.
    const slips = await owner.db.select({ employmentId: schema.payslip.employmentId }).from(schema.payslip)
      .where(and(eq(schema.payslip.batchId, batchId), inArray(schema.payslip.employmentId, [worker.id, colleague.id])));
    expect(slips).toEqual([]);
  });
});
