/**
 * 0f4f9b77 — MINUTES AS AN INPUT TYPE, end to end against the database.
 *
 * Minutes is saved as minutes (90 stays 90), listed and exported as minutes, imported as minutes, and reaches the
 * processed payslip as minutes. A Formula Builder item's formula receives the minutes as its Input, as keyed; a Pay
 * Item with no rate keeps the typed amount with the minutes as the record; a Pay Item paid per hour, or by its own
 * formula, keeps its fixed unit and refuses Minutes with the existing messages.
 *
 * Fictional data only. EXPECTED FIGURES ARE HAND-COMPUTED LITERALS, not read back from the code under test:
 *   - MIN_FB's formula is `{#Input} / 60 * 10`: 90 minutes → 90 / 60 × 10 = 15.00; 120 minutes → 20.00; 30 → 5.00.
 *     (Had anything turned 90 minutes into 1.5 hours first, the formula would pay 0.25.)
 *   - MIN_TYPED has no rule: 30 minutes keyed with an amount of 40.00 pays 40.00.
 *   - OT_HOURLY is per hour at 12.00: 2 hours pay 24.00.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { seedPayComponentCatalog, upsertPayComponent, TxnQuantityRequiredError, type PayComponentInput } from '../core/pay-components';
import type { PayRule } from '../core/pay-rule';
import { savePayFormula } from '../core/pay-formula';
import { previewIndividualTxnInput } from '../packs/payroll/individual-calculation';
import { createIndividualTxnsBulk, updateIndividualTxn, getIndividualTxn, InvalidTxnUnitError } from '../core/payroll-individual-txn';
import { createBatch, generatePayslips } from '../core/payroll';
import { exportIndividualTxnsCsv, listIndividualTxnsAcross } from '../core/payroll-view';
import { storedComponentLines, payItemLinesForBuckets } from '../core/payslip-earning-lines';
import { validateIndividualImport, confirmIndividualImport, listIndividualImportFailures } from '../core/individual-txn-import';
import { INDIVIDUAL_IMPORT_HEADERS, type IndividualImportMethod } from '../lib/payroll-txn-import-schema';
import { parseCsv, toCsv } from '../lib/csv';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const PERIOD = '2026-05', DATE = '2026-05-10';
const item = (code: string, rule: PayRule | null): PayComponentInput => ({
  code, name: `Fictional ${code}`, label: `Fictional ${code}`, kind: 'allowance', includedInEpf: false, includedInSocsoEis: false, includedInPcb: false,
  includedInHrdfBase: false, isNonPayable: false, prorates: false, roundingMethod: 'none', rule,
});

let base: Base, ctx: SessionContext, employee: string, code: string, cycleId: string;
let fbId: string, typedId: string, hourlyId: string, inlineHoursId: string, inlineNoInputId: string;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb(); base = await seedBase();
  await setModule(base.tenantId, 'typed_pay_components', 'active'); await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  ctx = await entitledCtx(base);
  const hired = await hireEmployee(ctx, { person: { fullName: 'Fictional minutes employee', primaryEmail: `minutes-${randomUUID()}@example.invalid` }, companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2026-01-01' });
  employee = hired.employmentId;
  await setCompensation(ctx, { employmentId: employee, basicSalary: 5000, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
  await setStatutoryProfileMY(ctx, { personId: hired.personId, icNumber: '900101011234' });
  await seedPayComponentCatalog(ctx);
  const [emp] = await owner.db.select({ code: schema.employment.employeeCode }).from(schema.employment).where(eq(schema.employment.id, employee)); code = emp.code!;
  const [cycle] = await owner.db.insert(schema.payrollCycle).values({ tenantId: base.tenantId, companyId: base.companyId, name: 'Fictional monthly', code: 'MONTHLY', runType: 'regular' }).returning(); cycleId = cycle.id;
  await savePayFormula(ctx, { formulaId: 'MIN_FORMULA', description: '10 per hour, keyed in minutes', method: 'write', source: 'Return {#Input} / 60 * 10' });
  fbId = (await upsertPayComponent(ctx, item('MIN_FB', { kind: 'formula_builder', formulaId: 'MIN_FORMULA', dependencies: [] }))).id;
  typedId = (await upsertPayComponent(ctx, item('MIN_TYPED', null))).id;
  hourlyId = (await upsertPayComponent(ctx, item('OT_HOURLY', { kind: 'per_hour', rate: 12 }))).id;
  inlineHoursId = (await upsertPayComponent(ctx, item('OTIN', { kind: 'formula', start: { ref: 'basic' }, terms: [{ op: '/', operand: { ref: 'number', value: 100 } }, { op: '*', operand: { ref: 'hours' } }] }))).id;
  inlineNoInputId = (await upsertPayComponent(ctx, item('FLATF', { kind: 'formula', start: { ref: 'basic' }, terms: [{ op: '/', operand: { ref: 'number', value: 100 } }] }))).id;
});

type Row = { componentId: string; amount: number; quantity: number | null; unit: string; calculationMethod?: 'amount' | 'formula'; txnDate?: string };
const create = (rows: Row[]) => createIndividualTxnsBulk(ctx, {
  companyId: base.companyId, payPeriod: PERIOD, employmentIds: [employee], intendedCycleId: cycleId,
  rows: rows.map((r) => ({ ...r, kind: 'earning', txnDate: r.txnDate ?? DATE })),
});
const ledger = () => owner.db.select().from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.employmentId, employee));

describe('0f4f9b77 — a Minutes entry on a Formula Builder item', () => {
  it('previews, saves, lists, exports, edits and pays the minutes as keyed (90 stays 90; the formula reads 90)', async () => {
    const preview = await previewIndividualTxnInput(ctx, { componentId: fbId, employmentId: employee, companyId: base.companyId, payPeriod: PERIOD, txnDate: DATE, amount: 0, quantity: 90, unit: 'minutes', method: 'formula', cycleId });
    expect(preview.amount).toBe(15);

    const { ids } = await create([{ componentId: fbId, amount: 999, quantity: 90, unit: 'minutes', calculationMethod: 'formula' }]);
    expect(await getIndividualTxn(ctx, { id: ids[0] })).toMatchObject({ amount: '15.00', quantity: '90.00', unit: 'minutes', calculationMethod: 'formula' });

    // The list and its CSV export (one query) carry the minutes and the unit word as stored.
    const listed = await listIndividualTxnsAcross(ctx, { companyIds: [base.companyId] });
    expect(listed.filter((r) => r.id === ids[0]).map((r) => [r.quantity, r.unit, r.amount])).toEqual([['90.00', 'minutes', '15.00']]);
    const [header, ...body] = parseCsv((await exportIndividualTxnsCsv(ctx, { companyIds: [base.companyId] })).content.replace(/^﻿/, ''));
    expect(body.filter((cells) => cells.length > 1).map((cells) => [cells[header.indexOf('Amount')], cells[header.indexOf('Quantity')], cells[header.indexOf('Unit')]]))
      .toEqual([['15.00', '90.00', 'minutes']]);

    // Edit: 120 minutes → 20.00, still minutes.
    await updateIndividualTxn(ctx, { id: ids[0], amount: 999, quantity: 120, unit: 'minutes', calculationMethod: 'formula' });
    expect(await getIndividualTxn(ctx, { id: ids[0] })).toMatchObject({ amount: '20.00', quantity: '120.00', unit: 'minutes', calculationMethod: 'formula' });

    // Payroll: pays 20.00 and the payslip line carries "120 minutes", not hours.
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: PERIOD, payrollCycleId: cycleId });
    await generatePayslips(ctx, { batchId });
    const [slip] = await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId));
    expect(Number(slip.allowance)).toBe(20);
    const stored = storedComponentLines(slip.statutory).filter((l) => l.code === 'MIN_FB');
    expect(stored.map((l) => l.inputQuantity)).toEqual([{ qty: 120, unit: 'minutes' }]);
    const shown = payItemLinesForBuckets(storedComponentLines(slip.statutory), ['wage', 'ot', 'bonus', 'reimburse']).filter((l) => l.code === 'MIN_FB');
    expect(shown.map((l) => [l.amount, l.inputQuantity])).toEqual([[20, { qty: 120, unit: 'minutes' }]]);
  });

  it('an Amount entry on the same item is unchanged (Minutes is only another quantity)', async () => {
    const { ids } = await create([{ componentId: fbId, amount: 33.3, quantity: null, unit: 'amount', calculationMethod: 'amount' }]);
    expect(await getIndividualTxn(ctx, { id: ids[0] })).toMatchObject({ amount: '33.30', quantity: null, unit: 'amount', calculationMethod: 'amount' });
  });
});

describe('0f4f9b77 — a Minutes entry on a Pay Item with no rate', () => {
  it('keeps the typed amount and records the minutes, and payroll pays the typed amount', async () => {
    const { ids } = await create([{ componentId: typedId, amount: 40, quantity: 30, unit: 'minutes' }]);
    expect(await getIndividualTxn(ctx, { id: ids[0] })).toMatchObject({ amount: '40.00', quantity: '30.00', unit: 'minutes', calculationMethod: null });
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: PERIOD, payrollCycleId: cycleId });
    await generatePayslips(ctx, { batchId });
    const [slip] = await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId));
    expect(Number(slip.allowance)).toBe(40);
    expect(storedComponentLines(slip.statutory).filter((l) => l.code === 'MIN_TYPED').map((l) => l.inputQuantity)).toEqual([{ qty: 30, unit: 'minutes' }]);
  });
});

describe('0f4f9b77 — items whose own rule fixes the unit refuse Minutes', () => {
  it('per hour: Minutes is refused asking for Hours, nothing is written, and Hours still pays 2 × 12.00', async () => {
    const refused = create([{ componentId: hourlyId, amount: 24, quantity: 90, unit: 'minutes' }]);
    await expect(refused).rejects.toBeInstanceOf(TxnQuantityRequiredError);
    await expect(refused).rejects.toMatchObject({ unit: 'hours' });
    expect(await ledger()).toHaveLength(0);
    const { ids } = await create([{ componentId: hourlyId, amount: 24, quantity: 2, unit: 'hours' }]);
    expect(await getIndividualTxn(ctx, { id: ids[0] })).toMatchObject({ amount: '24.00', quantity: '2.00', unit: 'hours' });
  });

  it('per hour: an edit cannot move an Hours row to Minutes', async () => {
    const { ids } = await create([{ componentId: hourlyId, amount: 24, quantity: 2, unit: 'hours' }]);
    await expect(updateIndividualTxn(ctx, { id: ids[0], quantity: 90, unit: 'minutes' })).rejects.toBeInstanceOf(TxnQuantityRequiredError);
    expect(await getIndividualTxn(ctx, { id: ids[0] })).toMatchObject({ amount: '24.00', quantity: '2.00', unit: 'hours' });
  });

  it('a "Calculated by Formula" item refuses Minutes whether or not it reads a keyed quantity', async () => {
    await expect(create([{ componentId: inlineHoursId, amount: 100, quantity: 90, unit: 'minutes' }])).rejects.toMatchObject({ unit: 'hours' });
    await expect(create([{ componentId: inlineNoInputId, amount: 50, quantity: 90, unit: 'minutes' }])).rejects.toBeInstanceOf(InvalidTxnUnitError);
    expect(await ledger()).toHaveLength(0);
  });
});

const monthly = (payItem: string, type: string, quantity: string, amount: string, date = DATE) => [code, 'Fictional minutes employee', PERIOD, 'MONTHLY', payItem, date, type, quantity, amount, 'remark'];
const daily = (payItem: string, type: string, value: string) => [code, 'Fictional minutes employee', PERIOD, 'MONTHLY', payItem, DATE, type, value, 'daily'];
const validate = (method: IndividualImportMethod, rows: string[][]) => validateIndividualImport(ctx, {
  operationId: randomUUID(), sourceName: `${method}.xlsx`, csv: toCsv([[...INDIVIDUAL_IMPORT_HEADERS[method]], ...rows]), method, scopeIds: [base.companyId],
});
const confirm = (id: string) => confirmIndividualImport(ctx, { id, scopeIds: [base.companyId] });

describe('0f4f9b77 — the Excel import', () => {
  it('imports Minutes on a Formula Builder item, on a no-rate item, and day by day (one row per date), as minutes', async () => {
    const input = await validate('monthly', [
      monthly('MIN_FB', 'minutes', '90', ''),
      monthly('MIN_TYPED', ' Minutes ', '30', '40.00'),
      monthly('MIN_FB', 'minutes', '30', '', '2026-05-11'),
      monthly('MIN_FB', 'minutes', '30', '', '2026-05-12'),
    ]);
    expect(input.preview.rows.map((r) => [r.rowNum, r.ok, r.reason, r.amount])).toEqual([
      [2, true, '', '15.00'],
      [3, true, '', '40.00'],
      [4, true, '', '5.00'],
      [5, true, '', '5.00'],
    ]);
    // A Formula Builder row names its Input Type and the formula's Input (the minutes, as keyed). A typed-amount row
    // carries no input method, exactly as an Hours row on it always has; its result row shows the uploaded cell.
    expect([0, 2, 3].map((i) => [input.preview.rows[i].inputType, input.preview.rows[i].inputValue, input.preview.rows[i].calculationMethod]))
      .toEqual([['minutes', 90, 'formula'], ['minutes', 30, 'formula'], ['minutes', 30, 'formula']]);
    expect((await confirm(input.id)).written).toBe(4);
    const rows = (await ledger()).map((r) => [r.componentId === fbId ? 'MIN_FB' : 'MIN_TYPED', r.txnDate, r.quantity, r.unit, r.amount]);
    expect(rows.sort()).toEqual([
      ['MIN_FB', '2026-05-10', '90.00', 'minutes', '15.00'],
      ['MIN_FB', '2026-05-11', '30.00', 'minutes', '5.00'],
      ['MIN_FB', '2026-05-12', '30.00', 'minutes', '5.00'],
      ['MIN_TYPED', '2026-05-10', '30.00', 'minutes', '40.00'],
    ]);
  });

  it('refuses Minutes on items that fix their unit, refuses a word that is not an Input Type, and the error log keeps the typed unit', async () => {
    const input = await validate('monthly', [
      monthly('OT_HOURLY', 'minutes', '90', ''),
      monthly('OTIN', 'minutes', '90', ''),
      monthly('MIN_FB', 'mins', '90', ''),
      monthly('OT_HOURLY', 'hours', '2', ''),
    ]);
    expect(input.preview.rows.map((r) => [r.rowNum, r.ok, r.reason])).toEqual([
      [2, false, 'inputTypeInvalid'],
      [3, false, 'inputTypeNotAccepted'],
      [4, false, 'inputTypeInvalid'],
      [5, true, ''],
    ]);
    expect(input.preview.rows[1].detail).toEqual({ row: 3, code: 'OTIN', value: 'minutes' });
    // Hours on the per-hour item is unchanged: 2 × 12.00.
    expect(input.preview.rows[3]).toMatchObject({ ok: true, amount: '24.00' });
    const failures = await listIndividualImportFailures(ctx, input.id, [base.companyId]);
    // What the error log's Input Type column prints (the route reads row.inputType, else the uploaded cell).
    expect(failures.map(({ row, record }) => [row.rowNum, row.inputType ?? record?.__input_unit])).toEqual([[2, 'minutes'], [3, 'minutes'], [4, 'mins']]);
  });

  it('the withdrawn Day by Day layout is unchanged: Minutes is refused there with its existing messages', async () => {
    const input = await validate('daily', [daily('MIN_TYPED', 'minutes', '30'), daily('MIN_FB', 'minutes', '90')]);
    expect(input.preview.rows.map((r) => [r.rowNum, r.ok, r.reason])).toEqual([[2, false, 'dailyInputTypeMismatch'], [3, false, 'dailyItemUnsupported']]);
  });
});
