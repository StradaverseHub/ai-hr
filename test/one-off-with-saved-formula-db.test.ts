/**
 * A one-off transaction for an employee who also has an ongoing pay item worked out by a saved formula.
 *
 * THE FAULT. The amount of a one-off on an hourly rate, daily rate or "Calculated by Formula" pay item was worked out from
 * a set holding EVERY ongoing item of the employee, without the formula source a saved formula needs. One ongoing
 * saved-formula item therefore stopped every such one-off for that employee, on every route, although the amount never
 * read that item.
 *
 * THE RULE NOW. Only the ongoing items the amount reads are in the set. An amount that does read a saved-formula item, by
 * name or through another item, is refused and the refusal names the item. It is never worked out with that item at zero.
 *
 * Fictional data only. EXPECTED FIGURES ARE WORKED OUT BY HAND. Basic Salary is 5,200, so 5,200 / 26 / 8 = 25.00 an hour:
 *   HOURLY 16.50 x 10 hours = 165.00            DAILY 100.00 x 2 days = 200.00
 *   OTF    25.00 x 1.5 x 10 hours = 375.00      OTFA  (5,200 + MEAL 260) / 26 / 8 = 26.25, x 1.5 x 10 = 393.75
 *   SKILL  a saved formula, Basic x 0.1 = 520.00 (ongoing); HALF is 50% of it
 *   READS and READS_HALF (5,200 + the item they name) / 26 / 8 x 10 hours: 250.00 without that item, 275.00 with SKILL.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { scope } = vi.hoisted(() => ({ scope: { s: null as unknown, scopeIds: [] as string[] } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('@/lib/scope', () => ({ scopedAdmin: vi.fn(async () => scope) }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect ${url}`); } }));
vi.mock('@/lib/session', () => ({ getSession: async () => scope.s }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return { getTranslations: async (namespace?: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never, onError: (e: Error) => { throw e; } }) };
});

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { previewPayRuleAction } from '../app/admin/pay-components/actions';
import { createIndividualTxnAction, previewTxnAmountAction } from '../app/payroll/transactions/individual/actions';
import { setCompensation } from '../core/comp';
import { confirmIndividualImport, validateIndividualImport } from '../core/individual-txn-import';
import { hireEmployee } from '../core/org';
import { previewPayRule, seedPayComponentCatalog, setEmploymentPayComponent, upsertPayComponent, type PayComponentInput } from '../core/pay-components';
import { savePayFormula } from '../core/pay-formula';
import type { PayRule } from '../core/pay-rule';
import { createBatch, generatePayslips, reprocessSelectedEmployees, type ReprocessJobResult } from '../core/payroll';
import { toCsv } from '../lib/csv';
import { INDIVIDUAL_IMPORT_HEADERS, type IndividualImportMethod } from '../lib/payroll-txn-import-schema';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const PERIOD = '2026-10', DATE = '2026-10-12', BASIC = 5200;
type Operand = Extract<PayRule, { kind: 'formula' }>['start'];
const number = (value: number): Operand => ({ ref: 'number', value });
/** (the first operand + the others) / 26 / 8, times `factor`, times the hours keyed. */
const hourly = (operands: Operand[], factor = 1): PayRule => ({
  kind: 'formula', start: operands[0],
  terms: [
    ...operands.slice(1).map((operand) => ({ op: '+' as const, operand })),
    { op: '/', operand: number(26) }, { op: '/', operand: number(8) }, { op: '*', operand: number(factor) }, { op: '*', operand: { ref: 'hours' } },
  ],
});
const basic: Operand = { ref: 'basic' };
const payItem = (code: string): Operand => ({ ref: 'component', code });
const RULES = {
  SKILL: { kind: 'formula_builder', formulaId: 'SKILL_RATE', dependencies: [] },
  MEAL: null,
  HALF: { kind: 'percent_of', base: 'component', componentCode: 'SKILL', pct: 50 },
  HOURLY: { kind: 'per_hour', rate: 16.5 },
  DAILY: { kind: 'per_day', rate: 100 },
  OTF: hourly([basic], 1.5),
  OTFA: hourly([basic, { ref: 'fixed_allowances' }], 1.5),
  OTO: hourly([{ ref: 'overtime_orp' }], 1.5),
  READS: hourly([basic, payItem('SKILL')]),
  READS_HALF: hourly([basic, payItem('HALF')]),
  READS_BOTH: hourly([{ ref: 'overtime_orp' }, payItem('SKILL')]),
  ORP_DAY: { kind: 'formula', start: { ref: 'overtime_orp' }, terms: [{ op: '/', operand: number(26) }] },
} satisfies Record<string, PayRule | null>;
type Code = keyof typeof RULES;

let base: Base, ctx: SessionContext, cycleId: string, ids: Record<Code, string>, serial = 0;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  await setModule(base.tenantId, 'typed_pay_components', 'active');
  await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
  await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  ctx = await entitledCtx(base);
  scope.s = ctx;
  scope.scopeIds = [base.companyId];
  await seedPayComponentCatalog(ctx);
  cycleId = (await owner.db.insert(schema.payrollCycle).values({ tenantId: base.tenantId, companyId: base.companyId, name: 'Fictional monthly', code: 'MONTHLY', runType: 'regular' }).returning())[0].id;
  await savePayFormula(ctx, { formulaId: 'SKILL_RATE', description: 'Fictional skill rate', method: 'write', source: 'Return {#Basic} * 0.1' });
  ids = {} as Record<Code, string>;
  for (const code of Object.keys(RULES) as Code[]) ids[code] = await saveItem(code, RULES[code]);
}, 60_000);

/** A pay item outside every statutory base, never prorated, on Exact. Only MEAL counts in the two overtime bases. */
const saveItem = async (code: string, rule: PayRule | null) => (await upsertPayComponent(ctx, {
  code, name: `Fictional ${code}`, label: `Fictional ${code}`, kind: 'allowance', includedInEpf: false, includedInSocsoEis: false, includedInPcb: false,
  includedInHrdfBase: false, isNonPayable: false, prorates: false, roundingMethod: 'none', orpOvertime: code === 'MEAL', orpUnpaidLeave: false, rule,
} satisfies PayComponentInput)).id;
async function hire(fullName: string, ongoing: Partial<Record<Code, number>> = {}, pay: { payMode?: 'daily'; rateAmount?: number } = {}) {
  const e = await hireEmployee(ctx, {
    person: { fullName, primaryEmail: `${randomUUID()}@one-off-formula.test` },
    companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: BASIC, monthlyAllowance: 0, effectiveFrom: '2024-01-01', ...pay });
  await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `90010101${String(6000 + ++serial)}` });
  for (const [code, amount] of Object.entries(ongoing)) await give(e.employmentId, code as Code, amount);
  return e.employmentId;
}
/** An ongoing (Fixed Transaction) pay item. A calculated one is saved with the amount 0. */
const give = (employmentId: string, code: Code, amount = 0) =>
  setEmploymentPayComponent(ctx, { employmentId, componentId: ids[code], amount, effectiveFrom: `${PERIOD}-01`, allowZeroAmount: true });

type Keyed = { quantity: number; unit: 'hours' | 'days' };
const HOURS: Keyed = { quantity: 10, unit: 'hours' }, DAYS: Keyed = { quantity: 2, unit: 'days' };
const preview = (employmentId: string, code: Code, keyed: Keyed = HOURS) =>
  previewTxnAmountAction({ componentId: ids[code], employmentId, companyId: base.companyId, payPeriod: PERIOD, cycleId, txnDate: DATE, ...keyed });
const save = (employmentId: string, code: Code, keyed: Keyed | { quantity: null; unit: 'amount'; amount: number; calculationMethod: 'amount' } = HOURS) =>
  createIndividualTxnAction({
    employmentId, companyId: base.companyId, payPeriod: PERIOD, batchId: '', intendedCycleId: cycleId, kind: 'earning', componentId: ids[code], txnDate: DATE, amount: 0, notes: null, ...keyed,
  });
const ledger = (employmentId: string) => owner.db.select({ id: schema.payrollIndividualTxn.id, componentId: schema.payrollIndividualTxn.componentId, amount: schema.payrollIndividualTxn.amount, quantity: schema.payrollIndividualTxn.quantity })
  .from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.employmentId, employmentId)).orderBy(asc(schema.payrollIndividualTxn.createdAt), asc(schema.payrollIndividualTxn.id));
const savedAmount = async (employmentId: string, code: Code) => (await ledger(employmentId)).filter((row) => row.componentId === ids[code]).map((row) => row.amount);
/** What both screens answer: the previewed amount, then the saved one. */
async function entered(employmentId: string, code: Code, keyed: Keyed = HOURS) {
  const shown = await preview(employmentId, code, keyed), saved = await save(employmentId, code, keyed);
  return [shown.ok && shown.derived ? shown.amount : shown, saved.ok ? (await savedAmount(employmentId, code))[0] : saved];
}
async function processed() {
  const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: PERIOD, payrollCycleId: cycleId });
  await generatePayslips(ctx, { batchId });
  return batchId;
}
async function reprocess(batchId: string, employmentId: string) {
  const key = randomUUID();
  await reprocessSelectedEmployees(ctx, { batchId, employmentIds: [employmentId], idempotencyKey: key });
  const [job] = await owner.db.select().from(schema.payrollReprocessJob).where(eq(schema.payrollReprocessJob.idempotencyKey, key));
  return (job.result as ReprocessJobResult).outcomes[0];
}
const slipOf = async (batchId: string, employmentId: string) => (await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId))))[0];
const paid = async (batchId: string, employmentId: string) => Object.fromEntries(((await slipOf(batchId, employmentId)).statutory as { componentLines: { code: string; amount: number }[] }).componentLines
  .filter((line) => line.code in RULES).map((line) => [line.code, line.amount]));
const refused = (items = 'SKILL') => ({ ok: false, error: 'readsSavedFormula', errorValues: { items } });

describe('the entry form', () => {
  it('works out an hourly, a daily and a formula item the same with and without an ongoing saved-formula item', async () => {
    const withFormula = await hire('Fictional With Formula', { MEAL: 260, SKILL: 0 }), plain = await hire('Fictional Without Formula', { MEAL: 260 });
    for (const employee of [plain, withFormula]) {
      expect(await entered(employee, 'HOURLY')).toEqual(['165.00', '165.00']);
      expect(await entered(employee, 'DAILY', DAYS)).toEqual(['200.00', '200.00']);
      expect(await entered(employee, 'OTF')).toEqual(['375.00', '375.00']);
      // The fixed-allowance figure still adds the ongoing meal allowance, and the saved-formula item was never part of it.
      expect(await entered(employee, 'OTFA')).toEqual(['393.75', '393.75']);
      expect(await entered(employee, 'OTO')).toEqual(['393.75', '393.75']);
    }
  }, 60_000);

  it('pays the one-off and the ongoing saved-formula item on one payslip', async () => {
    const employee = await hire('Fictional With Formula', { SKILL: 0 });
    expect(await save(employee, 'HOURLY')).toMatchObject({ ok: true });
    const batchId = await processed();
    expect(await paid(batchId, employee)).toEqual({ HOURLY: 165, SKILL: 520 });
    expect((await slipOf(batchId, employee)).grossPay).toBe('5885.00');
  }, 60_000);

  it('is not stopped by an ongoing item that reads an ORP total either', async () => {
    const employee = await hire('Fictional With Total', { MEAL: 260, ORP_DAY: 0 });
    expect(await entered(employee, 'HOURLY')).toEqual(['165.00', '165.00']);
    expect(await entered(employee, 'OTFA')).toEqual(['393.75', '393.75']);
  }, 60_000);
});

describe('an item whose amount does read a saved-formula item', () => {
  it('is refused by name, directly, through another item and beside an ORP total, and nothing is saved', async () => {
    const employee = await hire('Fictional With Formula', { MEAL: 260, SKILL: 0, HALF: 0 });
    for (const code of ['READS', 'READS_HALF', 'READS_BOTH'] as const) {
      expect(await preview(employee, code), code).toEqual(refused());
      expect(await save(employee, code), code).toMatchObject(refused());
    }
    expect(await ledger(employee)).toEqual([]);
    // HR can still pay it: the amount is typed instead of calculated.
    expect(await save(employee, 'READS', { quantity: null, unit: 'amount', amount: 275, calculationMethod: 'amount' })).toMatchObject({ ok: true });
    expect(await savedAmount(employee, 'READS')).toEqual(['275.00']);
  }, 60_000);

  it('keeps its amount for an employee who does not have that item: it adds 0, as before', async () => {
    const plain = await hire('Fictional Without Formula', { MEAL: 260 });
    expect(await entered(plain, 'READS')).toEqual(['250.00', '250.00']);
    expect(await entered(plain, 'READS_HALF')).toEqual(['250.00', '250.00']);
    // (5,200 + 260) / 26 / 8 x 10.
    expect(await entered(plain, 'READS_BOTH')).toEqual(['262.50', '262.50']);
    // The item in between is the one that is missing here, so the saved formula is not read.
    const without = await hire('Fictional Without The Link', { SKILL: 0 });
    expect(await entered(without, 'READS_HALF')).toEqual(['250.00', '250.00']);
  }, 60_000);
});

describe('the import', () => {
  const importRow = async (employmentId: string, method: IndividualImportMethod, code: Code, keyed: Keyed = HOURS) => {
    const [row] = await owner.db.select({ code: schema.employment.employeeCode }).from(schema.employment).where(eq(schema.employment.id, employmentId));
    return [row.code!, '', PERIOD, 'MONTHLY', code, DATE, keyed.unit, String(keyed.quantity), ...(method === 'monthly' ? [''] : []), 'remark'];
  };
  for (const method of ['monthly', 'daily'] as const) {
    it(`checks and writes the rows of both employees, and refuses only the row that reads the saved formula (${method})`, async () => {
      const withFormula = await hire('Fictional With Formula', { MEAL: 260, SKILL: 0 }), plain = await hire('Fictional Without Formula', { MEAL: 260 });
      const rows: string[][] = [];
      for (const employee of [withFormula, plain]) {
        rows.push(await importRow(employee, method, 'HOURLY'), await importRow(employee, method, 'DAILY', DAYS), await importRow(employee, method, 'OTFA'), await importRow(employee, method, 'READS'));
      }
      const input = await validateIndividualImport(ctx, {
        operationId: randomUUID(), sourceName: `${method}.xlsx`, csv: toCsv([[...INDIVIDUAL_IMPORT_HEADERS[method]], ...rows]), method, scopeIds: [base.companyId],
      });
      expect(input.preview.rows.map((row) => (row.ok ? row.amount : [row.reason, row.detail]))).toEqual([
        '165.00', '200.00', '393.75', ['readsSavedFormula', { code: 'READS', items: 'SKILL' }],
        '165.00', '200.00', '393.75', '250.00',
      ]);
      expect((await confirmIndividualImport(ctx, { id: input.id, scopeIds: [base.companyId] })).written).toBe(7);
      const written = async (employee: string) => Object.fromEntries((await ledger(employee)).map((row) => [(Object.keys(ids) as Code[]).find((code) => ids[code] === row.componentId), row.amount]));
      expect(await written(withFormula)).toEqual({ HOURLY: '165.00', DAILY: '200.00', OTFA: '393.75' });
      expect(await written(plain)).toEqual({ HOURLY: '165.00', DAILY: '200.00', OTFA: '393.75', READS: '250.00' });
    }, 90_000);
  }
});

describe('an open run priced again', () => {
  it('uses the new rate after a saved-formula item was given to the employee', async () => {
    const employee = await hire('Fictional Later Formula');
    expect(await save(employee, 'HOURLY')).toMatchObject({ ok: true });
    const batchId = await processed();
    expect(await paid(batchId, employee)).toEqual({ HOURLY: 165 });
    await give(employee, 'SKILL');
    await saveItem('HOURLY', { kind: 'per_hour', rate: 18 });
    const outcome = await reprocess(batchId, employee);
    expect(outcome).toMatchObject({ status: 'reprocessed', reasonCode: null });
    expect(outcome.repricedItems).toEqual([expect.objectContaining({ code: 'HOURLY', count: 1, before: 165, after: 180 })]);
    expect(await savedAmount(employee, 'HOURLY')).toEqual(['180.00']);
    expect(await paid(batchId, employee)).toEqual({ HOURLY: 180, SKILL: 520 });
  }, 60_000);

  it('stops for an item that now reads the saved formula, names it, and keeps the saved amount and the payslip', async () => {
    const employee = await hire('Fictional Later Formula');
    expect(await entered(employee, 'READS')).toEqual(['250.00', '250.00']);
    const batchId = await processed(), before = await slipOf(batchId, employee);
    await give(employee, 'SKILL');
    const outcome = await reprocess(batchId, employee);
    expect(outcome).toMatchObject({ status: 'validation_failed', reasonCode: 'PAY_ITEM_FORMULA_FAILED', resultRetained: true, formulaFailure: { code: 'READS', reason: 'formula_failed', dates: [DATE] } });
    expect(outcome.formulaFailure?.detail).toContain('SKILL');
    expect(await savedAmount(employee, 'READS')).toEqual(['250.00']);
    expect(await slipOf(batchId, employee)).toEqual(before);
  }, 60_000);
});

describe('Check against an employee, on the pay item screen', () => {
  const check = (employmentId: string, rule: PayRule) => previewPayRule(ctx, { code: 'NEW_ITEM', rule, kind: 'allowance', prorates: false, employmentId, periodStart: `${PERIOD}-01`, periodEnd: `${PERIOD}-31` });

  it('shows the result for an employee with a saved-formula item, and names the item when the rule reads it', async () => {
    const withFormula = await hire('Fictional With Formula', { MEAL: 260, SKILL: 0, HALF: 0 }), plain = await hire('Fictional Without Formula', { MEAL: 260 });
    const dayOf = (start: Operand): PayRule => ({ kind: 'formula', start, terms: [{ op: '/', operand: number(26) }] });
    for (const employee of [plain, withFormula]) {
      expect(await check(employee, { kind: 'per_day', rate: 100 })).toMatchObject({ ok: true, amount: 3100 });
      expect(await check(employee, dayOf(basic))).toMatchObject({ ok: true, amount: 200, inputs: [] });
      expect(await check(employee, dayOf({ ref: 'fixed_allowances' }))).toMatchObject({ ok: true, amount: 10 });
      // The items the rule names are still listed beside the result.
      expect(await check(employee, dayOf(payItem('MEAL')))).toMatchObject({ ok: true, amount: 10, inputs: [{ code: 'MEAL', amount: 260 }] });
    }
    for (const rule of [dayOf(payItem('SKILL')), dayOf(payItem('HALF')), RULES.HALF]) {
      expect(await check(withFormula, rule)).toEqual({ ok: false, code: 'READS_SAVED_FORMULA', path: ['SKILL'] });
      expect(await check(plain, rule)).toMatchObject({ ok: true, amount: 0 });
    }
    // The sentence the screen shows.
    expect(await previewPayRuleAction({ code: 'NEW_ITEM', kind: 'allowance', prorates: false, rule: RULES.HALF, employmentId: withFormula }))
      .toEqual({ ok: false, message: expect.stringContaining('This rule depends on SKILL, which is worked out by a saved formula') });
  }, 60_000);

  it('shows the daily rate of a daily-paid employee who has a saved-formula item', async () => {
    const daily = await hire('Fictional Daily Paid', { SKILL: 0 }, { payMode: 'daily', rateAmount: 200 });
    expect(await check(daily, { kind: 'per_day', rateSource: 'employee_daily_rate' })).toMatchObject({ ok: true, amount: 6200 });
  }, 60_000);
});
