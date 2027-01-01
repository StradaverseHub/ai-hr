/**
 * Board 80728604 — a transaction saved BEFORE the Pay Item's Rounding was applied once is still found by the import.
 *
 * A row the Pay Item prices was saved to the nearest sen; the same row is cut (Exact) or rounded up (Round up) now. An open run
 * keeps the old amount until it is processed again, and the same file must not be written beside it: that would pay twice.
 *
 * Fictional data only, every amount worked out by hand. 3 hours x 55.5555 is 166.6665: saved as 166.67 before, 166.66 on Exact now and
 * 167.00 on Round up. 2 hours are 111.111: 111.11 both times on Exact. The saved rows are written by the product and then given
 * the amount they had before by the owner of the database, because no released screen can write it any more.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { setCompensation } from '../core/comp';
import { confirmIndividualImport, validateIndividualImport } from '../core/individual-txn-import';
import { hireEmployee } from '../core/org';
import { seedPayComponentCatalog, upsertPayComponent } from '../core/pay-components';
import type { PayRule } from '../core/pay-rule';
import { createBatch } from '../core/payroll';
import { createIndividualTxnsBulk } from '../core/payroll-individual-txn';
import { commitTxnImport, validateTxnImport, type TxnImportRecord } from '../core/payroll-txn-import';
import { toCsv } from '../lib/csv';
import type { RoundingMethod } from '../lib/pay-item-rounding';
import { INDIVIDUAL_IMPORT_HEADERS, type IndividualImportMethod } from '../lib/payroll-txn-import-schema';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const MONTH = '2026-11', on = (day: number) => `${MONTH}-${String(day).padStart(2, '0')}`;
let base: Base, employee: { id: string; code: string }, cycleId: string, batchId: string, items: Record<string, string>;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  const ctx = adminCtx(base);
  const hired = await hireEmployee(ctx, { person: { fullName: 'Fictional Import Worker', primaryEmail: `${randomUUID()}@saved-before.test` }, companyId: base.companyId,
    departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2026-01-01' });
  await setCompensation(ctx, { employmentId: hired.employmentId, basicSalary: 5000, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
  const [row] = await owner.db.select({ code: schema.employment.employeeCode }).from(schema.employment).where(eq(schema.employment.id, hired.employmentId));
  employee = { id: hired.employmentId, code: row.code! };
  await seedPayComponentCatalog(ctx);
  const item = async (code: string, rule: PayRule, roundingMethod: RoundingMethod) => (await upsertPayComponent(ctx, { code, name: `Fictional ${code}`, label: `Fictional ${code}`, kind: 'allowance',
    includedInEpf: false, includedInSocsoEis: false, includedInPcb: false, includedInHrdfBase: false, isNonPayable: false, prorates: false, roundingMethod, rule })).id;
  const hourly: PayRule = { kind: 'per_hour', rate: 55.5555 };
  items = { EXACT: await item('EXACT', hourly, 'none'), UP: await item('UP', hourly, 'up'), TYPED: await item('TYPED', { kind: 'fixed' }, 'none') };
  [{ id: cycleId }] = await owner.db.insert(schema.payrollCycle).values({ tenantId: base.tenantId, companyId: base.companyId, name: 'Fictional Regular', code: 'REG', runType: 'regular' }).returning();
  ({ batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: MONTH, payrollCycleId: cycleId }));
});

const line = (code: string, day: number, hours: number) => [employee.code, '', MONTH, 'REG', code, on(day), 'hours', String(hours), '', 'fictional'];
const typed = (code: string, day: number, amount: string) => [employee.code, '', MONTH, 'REG', code, on(day), 'amount', '', amount, 'fictional'];
const daily = (code: string, day: number, hours: number) => [employee.code, '', MONTH, 'REG', code, on(day), 'hours', String(hours), 'fictional'];
const validate = (rows: string[][], method: IndividualImportMethod = 'monthly') => validateIndividualImport(adminCtx(base), { operationId: randomUUID(), sourceName: 'november.xlsx', method, scopeIds: [base.companyId],
  csv: toCsv([[...INDIVIDUAL_IMPORT_HEADERS[method]], ...rows]) });
const confirm = async (id: string) => (await confirmIndividualImport(adminCtx(base), { id, scopeIds: [base.companyId] })).written;
type Preview = { rows: { ok: boolean; reason: string; amount: string; detail?: unknown; warnings?: { reason: string; detail?: unknown }[] }[] };
const verdicts = (preview: Preview) => preview.rows.map((r) => [r.ok, r.reason, r.amount, (r.warnings ?? []).map((w) => w.reason)]);
const ledger = () => owner.db.select({ item: schema.payComponent.code, date: schema.payrollIndividualTxn.txnDate, quantity: schema.payrollIndividualTxn.quantity, amount: schema.payrollIndividualTxn.amount, batch: schema.payrollIndividualTxn.batchId })
  .from(schema.payrollIndividualTxn).innerJoin(schema.payComponent, eq(schema.payComponent.id, schema.payrollIndividualTxn.componentId))
  .where(eq(schema.payrollIndividualTxn.employmentId, employee.id)).orderBy(asc(schema.payrollIndividualTxn.txnDate), asc(schema.payComponent.code), asc(schema.payrollIndividualTxn.amount));
/** The rows of an item in the run, as the version before this one saved them. */
async function savedBefore(code: string, amount: string) {
  const changed = await owner.db.update(schema.payrollIndividualTxn).set({ amount }).where(and(eq(schema.payrollIndividualTxn.employmentId, employee.id), eq(schema.payrollIndividualTxn.componentId, items[code]))).returning();
  expect(changed.length, code).toBeGreaterThan(0);
  expect(changed.every((row) => row.pricingSource === 'pay_item_rule'), 'priced by the item').toBe(true);
}
const enter = (code: string, day: number, hours: number) => createIndividualTxnsBulk(adminCtx(base), { companyId: base.companyId, payPeriod: MONTH, employmentIds: [employee.id], intendedCycleId: cycleId,
  rows: [{ kind: 'earning', componentId: items[code], txnDate: on(day), amount: 1, quantity: hours, unit: 'hours' }] });

describe('80728604 · a file row whose amount the system works out finds the entry saved before', () => {
  it('a dated row, Exact and Round up: refused on the same date, warned about on another, and a different quantity is new', async () => {
    expect(await confirm((await validate([line('EXACT', 5, 3), line('UP', 5, 3)])).id)).toBe(2);
    expect((await ledger()).map((r) => [r.item, r.amount, r.batch])).toEqual([['EXACT', '166.66', batchId], ['UP', '167.00', batchId]]);
    await savedBefore('EXACT', '166.67');
    await savedBefore('UP', '166.67');

    const again = await validate([line('EXACT', 5, 3), line('UP', 5, 3), line('EXACT', 12, 3), line('EXACT', 5, 2)]);
    expect(verdicts(again.preview)).toEqual([
      [false, 'duplicateInRunDated', '166.66', []], [false, 'duplicateInRunDated', '167.00', []], [true, '', '166.66', ['sameValueOtherDate']], [true, '', '111.11', []]]);
    expect(again.preview.rows[0].detail).toEqual({ code: 'EXACT', type: 'hours', value: '3.00', date: on(5) });
    expect(again.preview.rows[2].warnings).toEqual([{ reason: 'sameValueOtherDate', detail: { code: 'EXACT', type: 'hours', value: '3.00', date: on(5) } }]);
    // Only the two new rows are written, at today's amount, and the saved ones keep theirs.
    expect(await confirm(again.id)).toBe(2);
    expect((await ledger()).map((r) => [r.date, r.item, r.quantity, r.amount])).toEqual([
      [on(5), 'EXACT', '2.00', '111.11'], [on(5), 'EXACT', '3.00', '166.67'], [on(5), 'UP', '3.00', '166.67'], [on(12), 'EXACT', '3.00', '166.66']]);
    // Each is found again, by the amount it holds.
    expect(verdicts((await validate([line('EXACT', 5, 3), line('EXACT', 12, 3)])).preview).map((v) => v[1])).toEqual(['duplicateInRunDated', 'duplicateInRunDated']);
  }, 120_000);

  it('a day-by-day row', async () => {
    await enter('EXACT', 5, 3); await enter('UP', 5, 3);
    await savedBefore('EXACT', '166.67');
    await savedBefore('UP', '166.67');
    const again = await validate([daily('EXACT', 5, 3), daily('UP', 5, 3), daily('EXACT', 6, 3), daily('EXACT', 5, 2)], 'daily');
    expect(verdicts(again.preview)).toEqual([[false, 'duplicateInRun', '166.66', []], [false, 'duplicateInRun', '167.00', []], [true, '', '166.66', []], [true, '', '111.11', []]]);
    // The refusal names the amount that is in the run.
    expect(again.preview.rows.slice(0, 2).map((r) => r.detail)).toEqual([{ code: 'EXACT', amount: '166.67' }, { code: 'UP', amount: '166.67' }]);
  }, 120_000);

  it('a row of the older template, which names no date: the same quantity is refused, another quantity that only meets the old amount is not', async () => {
    // Each file has its own remark: the very same file is refused by its own reference, whatever the rows hold.
    const file = (notes: string): { kind: 'individual'; scopeIds: string[]; records: TxnImportRecord[] } => ({ kind: 'individual', scopeIds: [base.companyId],
      records: [{ employee_id: employee.code, employee_name: '', pay_item_code: 'EXACT', pay_item: '', kind: 'earning', quantity: '3', amount: '', transaction_date: on(5), notes }] });
    expect((await commitTxnImport(adminCtx(base), file('first'))).written).toBe(1);
    await savedBefore('EXACT', '166.67');
    const again = await validateTxnImport(adminCtx(base), file('second'));
    expect(again.rows.map((r) => [r.ok, r.reason, r.detail])).toEqual([[false, 'duplicateInRun', { code: 'EXACT', amount: '166.67' }]]);
    expect((await commitTxnImport(adminCtx(base), file('second'))).written).toBe(0);
    // The saved 166.67 said to be for 4 hours is not this row: a second amount never refuses another quantity.
    await owner.db.update(schema.payrollIndividualTxn).set({ quantity: '4.00' }).where(eq(schema.payrollIndividualTxn.employmentId, employee.id));
    expect((await validateTxnImport(adminCtx(base), file('second'))).rows.map((r) => [r.ok, r.reason])).toEqual([[true, '']]);
  }, 120_000);

  it('two typed amounts one sen apart are two entries, whichever was saved first', async () => {
    expect(await confirm((await validate([typed('TYPED', 5, '166.67')])).id)).toBe(1);
    const second = await validate([typed('TYPED', 5, '166.66'), typed('TYPED', 5, '166.67')]);
    expect(verdicts(second.preview)).toEqual([[true, '', '166.66', []], [false, 'duplicateInRunDated', '166.67', []]]);
    expect(await confirm(second.id)).toBe(1);
    expect((await ledger()).map((r) => r.amount)).toEqual(['166.66', '166.67']);
  }, 120_000);
});
