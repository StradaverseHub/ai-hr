/**
 * Board db45b286 — WHAT THE ORP TOTALS COST (docs/SCALE-AND-RELEASE-RULES.md: no loop per company or per row in a request).
 *  - one read of the totals sends the same statements for 1 employee and for 5,000, and every total is right;
 *  - processing a payroll whose overtime uses the Overtime ORP sends a fixed number of statements more than the same
 *    payroll with "Basic salary + All fixed allowances", however many employees there are;
 *  - a payroll in which no rule reads a total or names another pay item does not read the pay item list for the totals.
 * Times are printed as `ORP_TOTALS_DB45B286 {json}` with a ceiling against a regression. Fictional data only.
 *
 * Hand-worked: employee i has Basic Salary 3,000 + i, Travel 500 recurring and Telephone 100 this month, so the Overtime
 * ORP is 3,600 + i. Ten hours at 1.5 for Basic Salary 3,000: 3,600 × 15 / 208 = 259.61 with the total, 3,500 × 15 / 208 =
 * 252.40 with "All fixed allowances". Where payroll is processed, everybody's Basic Salary is 3,000, so one amount fits all.
 */
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { payCatalogNodesTx, seedPayComponentCatalog, upsertPayComponent, type PayComponentInput } from '../core/pay-components';
import type { PayRule } from '../core/pay-rule';
import { loadOrpTotalsTx } from '../core/payroll-orp-totals';
import { listPayrollCycles, seedPayrollCycleCatalog } from '../core/payroll-cycle';
import { createBatch, generatePayslips } from '../core/payroll';
import { createIndividualTxnsBulk } from '../core/payroll-individual-txn';
import { observeStatements } from './helpers/statement-observer';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const PERIOD = '2026-10';
const n = (value: number) => ({ ref: 'number' as const, value });
const perHour = [{ op: '/' as const, operand: n(26) }, { op: '/' as const, operand: n(8) }, { op: '*' as const, operand: n(1.5) }, { op: '*' as const, operand: { ref: 'hours' as const } }];
const WITH_TOTAL: PayRule = { kind: 'formula', start: { ref: 'overtime_orp' }, terms: perHour };
const AS_TODAY: PayRule = { kind: 'formula', start: { ref: 'basic' }, terms: [{ op: '+', operand: { ref: 'fixed_allowances' } }, ...perHour] };
const item = (code: string, extra: Partial<PayComponentInput> = {}): PayComponentInput => ({
  code, name: `Fictional ${code}`, label: `Fictional ${code}`, kind: 'allowance', includedInEpf: false, includedInSocsoEis: false, includedInPcb: false,
  includedInHrdfBase: false, isNonPayable: false, prorates: false, roundingMethod: 'none', rule: null, orpOvertime: false, orpUnpaidLeave: false, ...extra,
});

let base: Base, ctx: SessionContext, cycle: string, travel: string, telephone: string, overtime: string;
const chunk = <T>(rows: readonly T[], size: number) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, i * size + size));

beforeAll(migrateTestDb);
afterAll(closeAll);
async function setUp() {
  await resetDb();
  base = await seedBase();
  await setModule(base.tenantId, 'typed_pay_components', 'active');
  await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
  await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  ctx = await entitledCtx(base);
  await seedPayrollCycleCatalog(ctx, base.companyId);
  cycle = (await listPayrollCycles(ctx, base.companyId)).find((c) => c.runType === 'regular')!.id;
  await seedPayComponentCatalog(ctx);
  travel = (await upsertPayComponent(ctx, item('TRAVEL', { orpOvertime: true }))).id;
  telephone = (await upsertPayComponent(ctx, item('TELEPHONE', { orpOvertime: true }))).id;
  overtime = (await upsertPayComponent(ctx, item('OT15', { rule: WITH_TOTAL }))).id;
}
beforeEach(setUp, 120_000);

/** Employees written straight to the tables, in blocks: hiring thousands one at a time is not what is measured here. */
async function staff(count: number, step = 1): Promise<string[]> {
  const out: string[] = [];
  for (const part of chunk(Array.from({ length: count }, (_, i) => i), 500)) {
    const people = await owner.db.insert(schema.person).values(part.map((i) => ({ tenantId: base.tenantId, fullName: `Fictional Person ${i}`, primaryEmail: `orp-cost-${i}@fixture.test` }))).returning({ id: schema.person.id });
    const jobs = await owner.db.insert(schema.employment).values(people.map((p, k) => ({ tenantId: base.tenantId, personId: p.id, companyId: base.companyId, employeeCode: `OC-${part[k]}`, hiredOn: '2024-01-01' }))).returning({ id: schema.employment.id });
    await owner.db.insert(schema.employeeStatutoryMy).values(people.map((p, k) => ({ tenantId: base.tenantId, personId: p.id, icNumber: `900101${String(100_000 + part[k])}` })));
    // Payroll refuses anybody whose tax scheme HR has not confirmed.
    await owner.db.insert(schema.employmentTaxSelectionMy).values(jobs.map((j) => ({ tenantId: base.tenantId, employmentId: j.id, companyId: base.companyId,
      scheme: 'resident' as const, transitionState: 'resolved' as const, source: 'explicit' as const, provenance: { reason: 'fixture', declarationIds: [] }, updatedByUserId: base.adminUserId })));
    await owner.db.insert(schema.compensation).values(jobs.map((j, k) => ({ tenantId: base.tenantId, employmentId: j.id, basicSalary: String(3000 + step * part[k]), validFrom: '2024-01-01' })));
    await owner.db.insert(schema.employmentPayComponent).values(jobs.map((j) => ({ tenantId: base.tenantId, employmentId: j.id, componentId: travel, amount: '500', validFrom: '2024-01-01' })));
    await owner.db.insert(schema.payrollIndividualTxn).values(jobs.map((j) => ({ tenantId: base.tenantId, companyId: base.companyId, payPeriod: PERIOD, employmentId: j.id, kind: 'earning' as const, componentId: telephone, txnDate: `${PERIOD}-10`, amount: '100', intendedCycleId: cycle })));
    out.push(...jobs.map((j) => j.id));
  }
  await owner.db.execute(sql`analyze public.employment, public.compensation, public.employment_pay_component, public.payroll_individual_txn`);
  return out;
}

describe('db45b286 — what the ORP totals cost', () => {
  it('one read of the totals sends the same statements for one employee and for 5,000', async () => {
    const people = await staff(5000);
    const read = (ids: string[]) => observeStatements(() => withTenant(ctx, async (tx) => {
      const totals = await loadOrpTotalsTx(tx, ctx, { companyId: base.companyId, payPeriod: PERIOD, cycleId: cycle, refs: ['overtime_orp'], nodes: await payCatalogNodesTx(tx, ctx.tenantId), subjects: ids.map((employmentId) => ({ employmentId })) });
      return ids.map((employmentId) => totals.get({ employmentId }).overtime_orp!.total);
    }));
    const one = await read(people.slice(0, 1));
    await read(people);
    const all = await read(people);
    expect(one.result).toEqual([3600]);
    expect(all.result).toEqual(people.map((_, i) => 3600 + i));
    expect(all.statements.length).toBe(one.statements.length);
    console.info(`ORP_TOTALS_DB45B286 ${JSON.stringify({ read: { employees: people.length, statements: all.statements.length, ms: Math.round(all.ms), oneEmployeeMs: Math.round(one.ms) } })}`);
    // A ceiling against a regression, far above what the CI runner takes.
    expect(all.ms).toBeLessThan(15_000);
  }, 300_000);

  it('processing sends a fixed number of statements more than today, for 5 employees and for 50', async () => {
    const run = async (count: number, rule: PayRule, expected: number) => {
      const people = await staff(count, 0);
      await upsertPayComponent(ctx, item('OT15', { rule }));
      for (const employmentIds of chunk(people, 100))
        await createIndividualTxnsBulk(ctx, { companyId: base.companyId, payPeriod: PERIOD, employmentIds, intendedCycleId: cycle, rows: [{ kind: 'earning', componentId: overtime, txnDate: `${PERIOD}-15`, amount: expected, quantity: 10, unit: 'hours' }] });
      const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: PERIOD, payrollCycleId: cycle });
      const seen = await observeStatements(() => generatePayslips(ctx, { batchId }));
      const slips = await owner.db.select({ employmentId: schema.payslip.employmentId, statutory: schema.payslip.statutory }).from(schema.payslip).where(eq(schema.payslip.batchId, batchId));
      expect(slips).toHaveLength(count);
      const lines = (slips.find((s) => s.employmentId === people[0])!.statutory as { componentLines: { code: string; amount: number }[] }).componentLines;
      expect(lines.filter((l) => l.code === 'OT15').map((l) => l.amount)).toEqual([expected]);
      // The list with its ticks, asked of the whole tenant (core/pay-components.ts payCatalogNodesTx). Pricing an entry by its
      // own formula reads it once for each entry, as it did before the totals; what is counted here is the rest.
      const lists = seen.statements.filter((s) => /^select "code", "rule", "kind", "archived_at", "pending_input_kind", "orp_overtime", "orp_unpaid_leave", "is_non_payable" from "pay_component"/.test(s.sql)).length - count;
      return { statements: seen.statements.length, lists, ms: Math.round(seen.ms) };
    };
    const seen: Record<string, { statements: number; lists: number; ms: number }> = {};
    for (const count of [5, 50])
      for (const [name, rule, expected] of [['today', AS_TODAY, 252.4], ['total', WITH_TOTAL, 259.61]] as const) {
        await setUp();
        seen[`${name}${count}`] = await run(count, rule, expected);
      }
    console.info(`ORP_TOTALS_DB45B286 ${JSON.stringify({ process: seen })}`);
    expect(seen.total50.statements - seen.today50.statements).toBe(seen.total5.statements - seen.today5.statements);
    expect([seen.today5.lists, seen.today50.lists], 'no rule needs a total').toEqual([0, 0]);
    expect(seen.total5.lists, 'the pattern above still finds the read').toBeGreaterThan(0);
    expect(seen.total50.lists).toBe(seen.total5.lists);
  }, 600_000);
});
