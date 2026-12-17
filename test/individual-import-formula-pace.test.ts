/**
 * Production 17 Dec 2026 — an Individual Transaction import of 500 Hours rows on a Formula Builder Pay Item (normal
 * overtime) wrote ONE row every 2 min 45 s: about 23 hours for the file, with every other worker job waiting behind
 * it. Each confirm round re-priced the next 250 rows in its fresh re-check, then priced a 32-row write group in full
 * before looking at the 1 s write ceiling, rolled it back, and retried with 16, 8, 4 and 2 rows before writing 1. The
 * round started again at 250 and 32 every time. Production prices one row in about 0.54 s (about 25 statements).
 *
 * Pins: with formula pricing slowed to a production-like 250 ms a row, every worker round stays bounded, each row is
 * priced twice in total (the re-check and the insert's own locked pricing, whose stored amount must equal the reviewed
 * preview), every write transaction stays near the ceiling, and every row lands with its formula figure. A file mixing
 * Amount and Hours rows imports whole. A row whose locked pricing differs from the preview is refused alone.
 *
 * Fictional data only. EXPECTED FIGURES ARE HAND-COMPUTED LITERALS: the saved formula is `{#Input} * 25`, so h hours
 * pay h × 25.00.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { seedPayComponentCatalog, upsertPayComponent, type PayComponentInput } from '../core/pay-components';
import type { PayRule } from '../core/pay-rule';
import { savePayFormula } from '../core/pay-formula';
import { queueIndividualImportConfirmation, readIndividualImportJob, submitIndividualImportJob } from '../core/individual-import-job';
import { confirmIndividualImport, validateIndividualImport } from '../core/individual-txn-import';
import { runIndividualImportTick } from '../core/individual-import-worker';
import { INDIVIDUAL_IMPORT_HEADERS } from '../lib/payroll-txn-import-schema';
import { INDIVIDUAL_IMPORT_STEP_CEILING_MS, INDIVIDUAL_IMPORT_TICK_MS } from '../lib/individual-import-job';
import { buildXlsx } from '../lib/spreadsheet';
import { toCsv } from '../lib/csv';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

/** The entry pricing owner, counted and slowed to production's cost while a test asks for it. It is replaced at the module
 *  that defines it, not at the packs/payroll/service barrel that the import code imports it through: a barrel mock counted
 *  no call at all on CI (focused run 50012182382), while this one counted every row the re-check and the writer priced. */
const pricing = vi.hoisted(() => ({ delayMs: 0, calls: 0, skewAfter: null as number | null }));
vi.mock('../packs/payroll/individual-calculation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../packs/payroll/individual-calculation')>();
  return {
    ...actual,
    priceIndividualTxnInputTx: async (...args: Parameters<typeof actual.priceIndividualTxnInputTx>) => {
      pricing.calls++;
      if (pricing.delayMs) await new Promise((resolve) => setTimeout(resolve, pricing.delayMs));
      const priced = await actual.priceIndividualTxnInputTx(...args);
      // A formula saved between the re-check and the write's locks: every pricing after `skewAfter` pays one sen more.
      return pricing.skewAfter != null && pricing.calls > pricing.skewAfter ? { ...priced, amount: priced.amount + 0.01 } : priced;
    },
  };
});

const PERIOD = '2026-05', PRICE_MS = 250;
const item = (code: string, rule: PayRule | null): PayComponentInput => ({
  code, name: `Fictional ${code}`, label: `Fictional ${code}`, kind: 'allowance', includedInEpf: false, includedInSocsoEis: false, includedInPcb: false,
  includedInHrdfBase: false, isNonPayable: false, prorates: false, roundingMethod: 'none', rule,
});

let base: Base, ctx: SessionContext, employee: string, code: string;
const scopeIds = () => [base.companyId];
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  pricing.delayMs = 0; pricing.calls = 0; pricing.skewAfter = null;
  await resetDb(); base = await seedBase();
  await setModule(base.tenantId, 'typed_pay_components', 'active'); await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  ctx = await entitledCtx(base);
  const hired = await hireEmployee(ctx, { person: { fullName: 'Fictional overtime employee', primaryEmail: `formula-pace-${randomUUID()}@example.invalid` }, companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2026-01-01' });
  employee = hired.employmentId;
  await setCompensation(ctx, { employmentId: employee, basicSalary: 5000, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
  await setStatutoryProfileMY(ctx, { personId: hired.personId, icNumber: '900101011234' });
  await seedPayComponentCatalog(ctx);
  const [emp] = await owner.db.select({ code: schema.employment.employeeCode }).from(schema.employment).where(eq(schema.employment.id, employee)); code = emp.code!;
  await owner.db.insert(schema.payrollCycle).values({ tenantId: base.tenantId, companyId: base.companyId, name: 'Fictional monthly', code: 'MONTHLY', runType: 'regular' });
  await savePayFormula(ctx, { formulaId: 'ONOR_PACE', description: '25 per input', method: 'write', source: 'Return {#Input} * 25' });
  await upsertPayComponent(ctx, item('ONOR', { kind: 'formula_builder', formulaId: 'ONOR_PACE', dependencies: [] }));
  // A typed-amount Pay Item: no pricing rule, so its rows store exactly the file's amount and are never priced.
  await upsertPayComponent(ctx, item('TYPED', null));
}, 120_000);

/** Day `day` of the period: `hours` on the formula item (one row per date, so no row duplicates another). */
const hoursRow = (day: number, hours: number) =>
  [code, 'Fictional overtime employee', PERIOD, 'MONTHLY', 'ONOR', `${PERIOD}-${String(day).padStart(2, '0')}`, 'hours', String(hours), '', 'fictional overtime'];
const amountRow = (day: number, amount: string) =>
  [code, 'Fictional overtime employee', PERIOD, 'MONTHLY', 'TYPED', `${PERIOD}-${String(day).padStart(2, '0')}`, 'amount', '', amount, 'fictional typed amount'];
const tick = (timings?: number[]) =>
  runIndividualImportTick(owner.client, async (session) => ({ ...session, entitlements: ctx.entitlements }), { retryDelayMs: 1, timings });
const job = async (id: string) => (await readIndividualImportJob(ctx, id, scopeIds()))!;
const ledger = () => owner.db.select().from(schema.payrollIndividualTxn)
  .where(and(eq(schema.payrollIndividualTxn.employmentId, employee), eq(schema.payrollIndividualTxn.source, 'import')));

/** Uploads `rows`, validates them unslowed, confirms, then runs worker rounds at production's pricing cost. */
async function importAtProductionPace(rows: string[][]) {
  const id = randomUUID();
  await submitIndividualImportJob(ctx, { id, name: 'fictional-overtime.xlsx', content: Buffer.from(await buildXlsx([...INDIVIDUAL_IMPORT_HEADERS.monthly], rows)), scopeIds: scopeIds() });
  await tick();
  expect(await job(id)).toMatchObject({ state: 'ready', total: rows.length, failed_rows: 0 });
  expect(await queueIndividualImportConfirmation(ctx, id, scopeIds())).toBe(true);
  pricing.delayMs = PRICE_MS; pricing.calls = 0;
  const writes: number[] = [], rounds: number[] = [];
  let state = await job(id);
  while (state.state !== 'completed') {
    const started = performance.now();
    await tick(writes);
    rounds.push(performance.now() - started);
    // One worker round stays bounded: its budget, plus about one re-check window and one write transaction past it.
    // Before the fix a production round took about 2 min 45 s.
    expect(rounds.at(-1)).toBeLessThan(INDIVIDUAL_IMPORT_TICK_MS + 3 * INDIVIDUAL_IMPORT_STEP_CEILING_MS);
    state = await job(id);
    expect(['importing', 'completed']).toContain(state.state);
    expect(rounds.length).toBeLessThan(rows.length + 1);
  }
  const priced = pricing.calls;
  pricing.delayMs = 0;
  console.log('[formula pace]', JSON.stringify({ rows: rows.length, rounds: rounds.length, pricings: priced,
    maxRoundMs: Math.round(Math.max(...rounds)), maxWriteMs: Math.round(Math.max(...writes)), roundMs: rounds.map(Math.round), writeMs: writes }));
  // Every write transaction holding payroll period locks stays near the 1 s ceiling.
  expect(Math.max(...writes)).toBeLessThan(1_500);
  return { state, priced };
}

describe('Individual import of Hours rows on a formula Pay Item, at production pricing cost', () => {
  it('writes every row in bounded rounds, pricing each row twice in all', async () => {
    const rows = Array.from({ length: 24 }, (_, i) => hoursRow(i + 1, i + 1));
    const { state, priced } = await importAtProductionPace(rows);
    expect(state).toMatchObject({ state: 'completed', processed: 24, written: 24, failed_rows: 0 });
    // Twice a row and no more: the fresh re-check, and the insert's own pricing under the write's locks
    // (createIndividualTxnsBulkTx), whose stored amount is compared with the preview. The writer no longer prices the
    // row a third time before inserting it, and nothing is priced again by a second re-check or a rolled-back write.
    // Before PR 562 each round re-priced up to 250 rows and priced whole 32-row groups it then rolled back.
    expect(priced).toBeLessThanOrEqual(24 * 2);
    const saved = await ledger();
    expect(saved).toHaveLength(24);
    expect(saved.map((row) => [row.txnDate, row.quantity, row.unit, row.calculationMethod, row.amount]).sort())
      .toEqual(Array.from({ length: 24 }, (_, i) => [`${PERIOD}-${String(i + 1).padStart(2, '0')}`, `${i + 1}.00`, 'hours', 'formula', `${(i + 1) * 25}.00`]).sort());
  }, 120_000);

  it('imports a file mixing Amount and Hours rows whole, pricing only the Hours rows', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? hoursRow(i + 1, 2) : amountRow(i + 1, '12.34')));
    const { state, priced } = await importAtProductionPace(rows);
    expect(state).toMatchObject({ state: 'completed', processed: 20, written: 20, failed_rows: 0 });
    expect(priced).toBeLessThanOrEqual(10 * 2);
    const saved = await ledger();
    expect(saved.filter((row) => row.calculationMethod === 'formula').map((row) => row.amount)).toEqual(Array(10).fill('50.00'));
    expect(saved.filter((row) => row.calculationMethod !== 'formula').map((row) => row.amount)).toEqual(Array(10).fill('12.34'));
  }, 120_000);
});

describe('The write keeps a Hours row only at its reviewed amount', () => {
  it('refuses a Hours row whose locked pricing differs from the preview, and still writes the Amount row beside it', async () => {
    const input = await validateIndividualImport(ctx, { operationId: randomUUID(), sourceName: 'fictional-skew.xlsx', method: 'monthly', scopeIds: scopeIds(),
      csv: toCsv([[...INDIVIDUAL_IMPORT_HEADERS.monthly], hoursRow(1, 2), amountRow(2, '12.34')]) });
    expect(input.preview.rows.map((row) => [row.rowNum, row.ok, row.amount])).toEqual([[2, true, '50.00'], [3, true, '12.34']]);
    // The fresh re-check prices the Hours row once, unskewed, and agrees with the preview; every pricing after it (under
    // the write's locks) pays 50.01, as if the formula were saved in between.
    pricing.calls = 0; pricing.skewAfter = 1;
    const saved = await confirmIndividualImport(ctx, { id: input.id, scopeIds: scopeIds() });
    expect(pricing.calls).toBeGreaterThan(1);
    expect(saved.written).toBe(1);
    expect(saved.outcomes.map((o) => [o.row.rowNum, o.state, o.state === 'failed' ? o.row.reason : o.row.amount]))
      .toEqual([[2, 'failed', 'previewChanged'], [3, 'imported', '12.34']]);
    const rows = await ledger();
    expect(rows.map((row) => [row.txnDate, row.amount])).toEqual([[`${PERIOD}-02`, '12.34']]);
    expect(rows[0].calculationMethod).not.toBe('formula');
  }, 120_000);
});
