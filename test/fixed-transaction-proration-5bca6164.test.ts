/**
 * 5bca6164 — Fixed Transaction proration by its own Start Date and End Date, only for pay items with Prorates on.
 * Real payslips through the native kernel (generatePayslips), fictional employees and amounts.
 *
 * The paid days run from the later of the Join Date and the transaction Start Date to the earlier of the employment end
 * date (decision 7da649d3: the earlier of termination and Resignation Date) and the transaction End Date, counted by the
 * existing proration formula (lib/payroll-proration.ts). Pinned here:
 *   1. the reporter's worked example (RM 300, November 2026) to the cent, on the payslip and its ALLOWANCE line;
 *   2. Prorates off pays in full, exactly as before; a month the window does not cut pays in full;
 *   3. no paid day inside the window pays 0 and prints no ALLOWANCE line; a window outside the month pays nothing;
 *   4. the working-day basis of the employee's policy;
 *   5. a salary cut-off window [26 Oct … 25 Nov]: days after the cut-off are paid in the next month, not lost;
 *   6. a Formula Builder item is prorated by the row's own days, and the formula test reads the same figure;
 *   7. an End Date changed after processing flags Reprocess Required, and reprocessing pays the new figure;
 *   8. an End Date change that would alter a CLOSED month is refused for a prorated item, and still allowed at month end;
 *   9. the release count script and the Reprocess Required operator script find the same affected employee-run.
 * Resignation Dates are written straight onto the fixture employment (payroll reads employment.resignation_date through
 * payrollEmploymentEnd); the Personnel resignation journey is covered by its own suites.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { closeBatch, createBatch, generatePayslips, reprocessSelectedEmployees } from '../core/payroll';
import { assignPolicy, createPolicy } from '../core/payroll-policy';
import { savePayFormula, setPayFormulaActive, testPayFormula } from '../core/pay-formula';
import {
  FixedTransactionEndClosedMonthError,
  editFixedTransaction,
  listPayComponents,
  seedPayComponentCatalog,
  setEmploymentPayComponent,
  upsertPayComponent,
} from '../packs/payroll/service';
import {
  applyFixedProrationMarks,
  fixedProrationCandidateCtes,
  operatorContext,
  planFixedProrationMarks,
} from '../scripts/mark-fixed-transaction-proration-5bca6164';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

const NOV = '2026-11';
const JOINED = '2025-01-01';

describe('5bca6164 — a Fixed Transaction prorates by its own Start Date and End Date', () => {
  let base: Base;
  let ctx: SessionContext;
  let ic = 610000;
  beforeAll(migrateTestDb);
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    await setModule(base.tenantId, 'typed_pay_components', 'active');
    // Selective reprocess (case 7) runs only with this module on, as in test/change-detect-124a979e.test.ts.
    await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
    ctx = await entitledCtx(base);
    await seedPayComponentCatalog(ctx);
    ic = 610000;
  });
  afterAll(closeAll);

  const codeId = async (code: string) => (await listPayComponents(ctx)).find((c) => c.code === code)!.id;
  async function hire(name: string, hiredOn = JOINED, resignationDate: string | null = null) {
    const e = await hireEmployee(ctx, {
      person: { fullName: name, primaryEmail: `${randomUUID()}@fixed-proration.test` },
      companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn,
    });
    await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `900101${++ic}` });
    await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: 3000, monthlyAllowance: 0, effectiveFrom: hiredOn });
    await setEmploymentPayComponent(ctx, { employmentId: e.employmentId, componentId: await codeId('BASIC'), amount: 3000, effectiveFrom: hiredOn });
    if (resignationDate) await owner.db.update(schema.employment).set({ resignationDate }).where(eq(schema.employment.id, e.employmentId));
    return e;
  }
  /** RM 300 on ALLOWANCE (catalogue Prorates ticked) unless an override is given. */
  async function allowance(employmentId: string, validFrom: string, validTo: string | null, prorateOverride: boolean | null = null, amount = 300) {
    return setEmploymentPayComponent(ctx, { employmentId, componentId: await codeId('ALLOWANCE'), amount, effectiveFrom: validFrom, effectiveTo: validTo, prorateOverride });
  }
  async function processed(period = NOV, payrollCycleId?: string) {
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: period, ...(payrollCycleId ? { payrollCycleId } : {}) });
    await generatePayslips(ctx, { batchId });
    return batchId;
  }
  const slip = async (batchId: string, employmentId: string) =>
    (await owner.db.select().from(schema.payslip)
      .where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId))))[0];
  const line = async (batchId: string, employmentId: string, code = 'ALLOWANCE') =>
    ((await slip(batchId, employmentId)).statutory as { componentLines: { code: string; amount: number }[] }).componentLines.filter((l) => l.code === code);
  const batchRow = async (batchId: string) => (await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batchId)))[0];
  /** The pop-up input that changes nothing but the End Date. */
  const endOnly = (id: string, employmentId: string, effectiveTo: string | null) =>
    ({ id, employmentId, amount: 300, effectiveFrom: JOINED, effectiveTo, remarks: null });

  it('the worked example: each row pays the amount the plan worked by hand, never above RM 300', async () => {
    const rows: { name: string; hired: string; resign: string | null; from: string; to: string | null; expected: number }[] = [
      { name: 'Fictional Resign First', hired: JOINED, resign: '2026-11-01', from: JOINED, to: '2026-11-30', expected: 10.0 },
      { name: 'Fictional End First', hired: JOINED, resign: '2026-11-10', from: JOINED, to: '2026-11-05', expected: 50.0 },
      { name: 'Fictional End Only', hired: JOINED, resign: null, from: JOINED, to: '2026-11-15', expected: 150.0 },
      { name: 'Fictional Resign Only', hired: JOINED, resign: '2026-11-20', from: JOINED, to: null, expected: 200.0 },
      { name: 'Fictional Neither', hired: JOINED, resign: null, from: JOINED, to: null, expected: 300.0 },
      { name: 'Fictional Starts Sixteenth', hired: JOINED, resign: null, from: '2026-11-16', to: null, expected: 150.0 },
      { name: 'Fictional Joins Later', hired: '2026-11-20', resign: null, from: '2026-11-16', to: null, expected: 110.0 },
    ];
    const hired = [];
    for (const r of rows) {
      const e = await hire(r.name, r.hired, r.resign);
      await allowance(e.employmentId, r.from, r.to);
      hired.push({ ...r, employmentId: e.employmentId });
    }
    const batchId = await processed();
    const paid = [];
    for (const r of hired) {
      const s = await slip(batchId, r.employmentId);
      expect(s, `${r.name} has a November payslip`).toBeDefined();
      paid.push([r.name, Number(s.allowance), (await line(batchId, r.employmentId)).map((l) => l.amount)]);
    }
    expect(paid).toEqual(hired.map((r) => [r.name, r.expected, [r.expected]]));
  });

  it('Prorates off pays the whole month as before; a window that does not cut the month pays in full', async () => {
    const off = await hire('Fictional Prorates Off');
    await allowance(off.employmentId, JOINED, '2026-11-15', false);
    const monthEnd = await hire('Fictional Ends Month End');
    await allowance(monthEnd.employmentId, JOINED, '2026-11-30');
    const firstOfMonth = await hire('Fictional Starts First');
    await allowance(firstOfMonth.employmentId, '2026-11-01', null);
    const batchId = await processed();
    expect(Number((await slip(batchId, off.employmentId)).allowance)).toBe(300);
    expect(Number((await slip(batchId, monthEnd.employmentId)).allowance)).toBe(300);
    expect(Number((await slip(batchId, firstOfMonth.employmentId)).allowance)).toBe(300);
  });

  it('no paid day inside the window pays 0 with no line; a window outside the month pays nothing', async () => {
    const afterLeaving = await hire('Fictional Starts After Leaving', JOINED, '2026-11-10');
    await allowance(afterLeaving.employmentId, '2026-11-20', null);
    const ended = await hire('Fictional Ended October');
    await allowance(ended.employmentId, JOINED, '2026-10-31');
    const batchId = await processed();
    const s = await slip(batchId, afterLeaving.employmentId);
    expect(Number(s.basicSalary)).toBe(1000); // still paid 1–10 November basic: 3000 × 10/30
    expect(Number(s.allowance)).toBe(0);
    expect(await line(batchId, afterLeaving.employmentId)).toEqual([]);
    expect(Number((await slip(batchId, ended.employmentId)).allowance)).toBe(0);
    expect(await line(batchId, ended.employmentId)).toEqual([]);
  });

  it('working-day basis (Mon–Fri, holidays worked): 1–15 November holds 10 of 21 working days ⇒ 142.857…, cut to 142.85', async () => {
    const policy = await createPolicy(ctx, { companyId: base.companyId, name: 'Fictional working-day proration', policyType: 'monthly',
      config: { proration: { includeSaturday: false, includeSunday: false, includeHoliday: true } } });
    const e = await hire('Fictional Working Days');
    await assignPolicy(ctx, { employmentId: e.employmentId, policyId: policy.id });
    await allowance(e.employmentId, JOINED, '2026-11-15');
    const batchId = await processed();
    expect(Number((await slip(batchId, e.employmentId)).allowance)).toBe(142.85);
  });

  it('salary cut-off window [26 Oct … 25 Nov]: days after the October cut-off are paid in November, not lost', async () => {
    const policy = await createPolicy(ctx, { companyId: base.companyId, name: 'Fictional 26th cut-off', policyType: 'monthly',
      config: { cutOff: { mode: 'custom', anchorDay: 26 } } });
    const cases: [string, string, boolean | null, number][] = [
      ['Fictional Ended 28 Oct', '2026-10-28', null, 29.03], //   26–28 Oct = 3/31
      ['Fictional Ended 15 Nov', '2026-11-15', null, 203.22], //  26 Oct – 15 Nov = 21/31, 203.225… cut
      ['Fictional Ended 28 Nov', '2026-11-28', null, 300], //     after the window closes: no cut
      ['Fictional Off Ended 28 Oct', '2026-10-28', false, 0], //  Prorates off: selection unchanged, not paid in November
    ];
    const ids: string[] = [];
    for (const [name, to, override] of cases) {
      const e = await hire(name);
      await assignPolicy(ctx, { employmentId: e.employmentId, policyId: policy.id });
      await allowance(e.employmentId, JOINED, to, override);
      ids.push(e.employmentId);
    }
    const batchId = await processed();
    const paid = [];
    for (const id of ids) paid.push(Number((await slip(batchId, id)).allowance));
    expect(paid).toEqual(cases.map((c) => c[3]));
    expect((await line(batchId, ids[0])).map((l) => l.amount)).toEqual([29.03]);
  });

  it('a Formula Builder item is prorated by the row’s own days, and the formula test reads a prorated item the same way', async () => {
    const e = await hire('Fictional Formula', '2026-01-01');
    const [cycle] = await owner.db.insert(schema.payrollCycle).values({ tenantId: base.tenantId, companyId: base.companyId, name: 'Fictional proration cycle', code: 'FT_PRORATION', runType: 'regular' }).returning();
    const fbItem = { code: 'FT_FLAT', name: 'Fictional formula allowance', label: 'Fictional formula allowance', kind: 'allowance' as const,
      includedInEpf: false, includedInSocsoEis: false, includedInPcb: false, includedInHrdfBase: false, isNonPayable: false, prorates: true };
    await upsertPayComponent(ctx, { ...fbItem, rule: null });
    const context = { companyId: base.companyId, employmentId: e.employmentId, cycleId: cycle.id, period: '2026-05', asOf: '2026-05-31', currentCode: fbItem.code, input: '300' };
    const saved = await savePayFormula(ctx, { formulaId: 'FT_FLAT', description: 'Fictional flat 300', method: 'write', source: 'Return 300' });
    const test = await testPayFormula(ctx, { ...saved, context });
    expect(test.passed, test.error ?? 'successful test').toBe(true);
    await setPayFormulaActive(ctx, { ...saved, testId: test.id, active: true });
    const component = await upsertPayComponent(ctx, { ...fbItem, rule: { kind: 'formula_builder', formulaId: 'FT_FLAT', dependencies: [] } });
    await setEmploymentPayComponent(ctx, { employmentId: e.employmentId, componentId: component.id, amount: 300, effectiveFrom: '2026-05-01', effectiveTo: '2026-05-15' });
    const batchId = await processed('2026-05', cycle.id);
    // 1–15 May of 31 days: 300 × 15/31 = 145.16.
    expect((await line(batchId, e.employmentId, 'FT_FLAT')).map((l) => l.amount)).toEqual([145.16]);

    // The formula test (simulation) reads another prorated row's paid figure through its own window: 310 × 15/31 = 150.
    const site = await upsertPayComponent(ctx, { ...fbItem, code: 'FT_SITE', name: 'Fictional site allowance', label: 'Fictional site allowance', rule: { kind: 'fixed' } });
    await setEmploymentPayComponent(ctx, { employmentId: e.employmentId, componentId: site.id, amount: 310, effectiveFrom: '2026-05-01', effectiveTo: '2026-05-15' });
    await upsertPayComponent(ctx, { ...fbItem, code: 'FT_READER', name: 'Fictional reader', label: 'Fictional reader', prorates: false, rule: null });
    const reader = await savePayFormula(ctx, { formulaId: 'FT_READER', description: 'Reads the prorated site allowance', method: 'write', source: 'Return {#PayItem}("FT_SITE")' });
    expect(await testPayFormula(ctx, { ...reader, context: { ...context, currentCode: 'FT_READER', input: '1' } })).toMatchObject({ passed: true, amount: '150' });
    const unprorated = await savePayFormula(ctx, { formulaId: 'FT_READER_RAW', description: 'Reads the whole site allowance', method: 'write', source: 'Return {#PayItemNoProrate}("FT_SITE")' });
    expect(await testPayFormula(ctx, { ...unprorated, context: { ...context, currentCode: 'FT_READER', input: '1' } })).toMatchObject({ passed: true, amount: '310' });
  });

  it('an End Date changed after processing flags Reprocess Required, and reprocessing pays the new figure', async () => {
    const e = await hire('Fictional Late End');
    const other = await hire('Fictional Untouched');
    const { id } = await allowance(e.employmentId, JOINED, null);
    await allowance(other.employmentId, JOINED, null);
    const batchId = await processed();
    expect(Number((await slip(batchId, e.employmentId)).allowance)).toBe(300);
    expect((await batchRow(batchId)).needsRecalcAt).toBeNull();

    await expect(editFixedTransaction(ctx, endOnly(id, e.employmentId, '2026-11-15'))).resolves.toEqual({ id, changed: true });
    expect((await batchRow(batchId)).recalcEmploymentIds).toEqual([e.employmentId]);

    const key = randomUUID();
    await reprocessSelectedEmployees(ctx, { batchId, employmentIds: [e.employmentId], idempotencyKey: key });
    const [job] = await owner.db.select().from(schema.payrollReprocessJob).where(eq(schema.payrollReprocessJob.idempotencyKey, key));
    expect(job.status).toBe('completed');
    expect(Number((await slip(batchId, e.employmentId)).allowance)).toBe(150);
    expect(Number((await slip(batchId, other.employmentId)).allowance)).toBe(300);
  });

  it('a prorated item: an End Date that would change a CLOSED month is refused; the month end still saves', async () => {
    const e = await hire('Fictional Closed November');
    const { id } = await allowance(e.employmentId, JOINED, null);
    const off = await hire('Fictional Closed Prorates Off');
    const { id: offId } = await allowance(off.employmentId, JOINED, null, false);
    const batchId = await processed();
    await closeBatch(ctx, { batchId });

    for (const to of ['2026-11-15', '2026-11-29']) {
      const err = await editFixedTransaction(ctx, endOnly(id, e.employmentId, to)).catch((x) => x);
      expect(err).toBeInstanceOf(FixedTransactionEndClosedMonthError);
      expect(err).toMatchObject({ code: 'ALLOWANCE', payPeriod: NOV });
    }
    const [row] = await owner.db.select().from(schema.employmentPayComponent).where(eq(schema.employmentPayComponent.id, id));
    expect(row.validTo).toBeNull();
    // The last day of the closed month leaves it paid in full.
    await expect(editFixedTransaction(ctx, endOnly(id, e.employmentId, '2026-11-30'))).resolves.toEqual({ id, changed: true });
    // Prorates off: ending part-way through the closed month keeps it paid in full, as before.
    await expect(editFixedTransaction(ctx, { ...endOnly(offId, off.employmentId, '2026-11-15') })).resolves.toEqual({ id: offId, changed: true });
  });

  it('the release count script and the Reprocess Required operator script find the same employee-run', async () => {
    const affected = await hire('Fictional Affected');
    await allowance(affected.employmentId, JOINED, '2026-11-15');
    const fullMonth = await hire('Fictional Full Month');
    await allowance(fullMonth.employmentId, JOINED, null);
    const joiner = await hire('Fictional Joiner', '2026-11-12');
    await allowance(joiner.employmentId, '2026-11-12', null); // starts on the hire date: no change
    const closedOctober = await hire('Fictional Closed October');
    await allowance(closedOctober.employmentId, JOINED, '2026-10-15');
    const october = await processed('2026-10');
    await closeBatch(ctx, { batchId: october });
    const november = await processed();

    // The count script's own statement, run read-only against the fixture tenant.
    const text = readFileSync(new URL('../scripts/count-fixed-transaction-proration-5bca6164.sql', import.meta.url), 'utf8');
    const statement = text.slice(text.indexOf('-- BEGIN candidate CTEs'), text.indexOf('LIMIT 2000;') + 'LIMIT 2000'.length)
      .replaceAll(":'tenant'", `'${base.tenantId}'`);
    expect(fixedProrationCandidateCtes(base.tenantId)).toContain('affected AS (');
    const counted = await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set transaction read only`);
      return tx.execute<{ section: string; pay_period: string; batch_id: string | null; fixed_transactions: string; employees: string; ends_inside: string }>(sql.raw(statement));
    });
    expect(counted.map((r) => [r.section, r.pay_period, r.batch_id, Number(r.fixed_transactions), Number(r.employees), Number(r.ends_inside)])).toEqual([
      ['rows', NOV, null, 1, 1, 1],
      ['open_processed_run', NOV, november, 1, 1, 1],
    ]);

    const plan = await planFixedProrationMarks(owner, base.tenantId);
    expect(plan.months).toEqual([{ payPeriod: NOV, employmentIds: [affected.employmentId] }]);
    expect(plan.runs.map((r) => [r.batchId, r.employmentIds])).toEqual([[november, [affected.employmentId]]]);
    expect((await batchRow(november)).needsRecalcAt).toBeNull(); // the plan wrote nothing

    const marked = await applyFixedProrationMarks(owner, await operatorContext(owner, base.tenantId, base.adminUserId), plan);
    expect(marked).toEqual([{ batchId: november, employmentIds: [affected.employmentId] }]);
    expect((await batchRow(november)).recalcEmploymentIds).toEqual([affected.employmentId]);
    expect((await batchRow(october)).recalcEmploymentIds ?? []).toEqual([]);
  });
});
