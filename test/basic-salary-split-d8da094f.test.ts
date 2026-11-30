/**
 * d8da094f — Basic Salary split by rate is the standard for every monthly-rated employee.
 *
 * The reporter's case (fictional names): joined 04-May-2026 at RM22,000, raised to RM24,150 from
 * 04-Nov-2026, November paid on the 30-day calendar month. Expected Basic: 2,200.00 + 21,735.00 =
 * 23,935.00, never 24,150.00. Also pinned: no payroll policy is needed, reprocessing after a further
 * change replaces the slip rather than adding to it, and a leaver's split stops on the last payable date.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee, terminateEmployment } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { createBatch, generatePayslips } from '../core/payroll';
import { runBasicSplitRecalcMark } from '../scripts/mark-basic-split-recalc-d8da094f';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
let icSeq = 0;
const nextIc = () => `900101${String(150000 + icSeq++).padStart(6, '0')}`;
const PERIOD = '2026-11'; // 30 calendar days

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});
afterAll(async () => {
  await closeAll();
});

async function employee(name: string, hiredOn: string, rates: [number, string][]) {
  const a = adminCtx(b);
  const e = await hireEmployee(a, {
    person: { fullName: name, primaryEmail: `split_${randomUUID().slice(0, 8)}@example.invalid` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn,
  });
  for (const [basicSalary, effectiveFrom] of rates) {
    await setCompensation(a, { employmentId: e.employmentId, basicSalary, monthlyAllowance: 0, effectiveFrom });
  }
  await setStatutoryProfileMY(a, { personId: e.personId, icNumber: nextIc() });
  return e;
}

const slipsOf = async (batchId: string, employmentId: string) =>
  (await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId))).filter(
    (r) => r.employmentId === employmentId,
  );
const segmentsOf = (slip: { statutory: unknown }) => (slip.statutory as { basicSegments?: unknown }).basicSegments;

describe('d8da094f Basic Salary split by rate', () => {
  it("pays the reporter's November at each rate for its own days, without any payroll policy", async () => {
    const a = adminCtx(b);
    const e = await employee('Fictional Split Employee', '2026-05-04', [[22000, '2026-05-04'], [24150, '2026-11-04']]);
    const { batchId } = await createBatch(a, { companyId: b.companyId, payPeriod: PERIOD, scope: { employmentIds: [e.employmentId] } });
    await generatePayslips(a, { batchId });

    const [slip] = await slipsOf(batchId, e.employmentId);
    expect(slip.basicSalary).toBe('23935.00');
    expect(segmentsOf(slip)).toEqual([
      { from: '2026-11-01', to: '2026-11-03', rate: 22000, days: 3, divisor: 30, amount: 2200 },
      { from: '2026-11-04', to: '2026-11-30', rate: 24150, days: 27, divisor: 30, amount: 21735 },
    ]);

    // A further raise inside the same open month, then reprocess: one slip, three parts, no doubling.
    await setCompensation(a, { employmentId: e.employmentId, basicSalary: 25000, monthlyAllowance: 0, effectiveFrom: '2026-11-21' });
    await generatePayslips(a, { batchId, reprocessSubset: { employmentIds: [e.employmentId] } });
    const after = await slipsOf(batchId, e.employmentId);
    expect(after).toHaveLength(1);
    // 22,000 × 3/30 + 24,150 × 17/30 + 25,000 × 10/30 = 2,200.00 + 13,685.00 + 8,333.33
    expect(after[0].basicSalary).toBe('24218.33');
    expect((segmentsOf(after[0]) as { days: number }[]).map((s) => s.days)).toEqual([3, 17, 10]);
  });

  it('stops on the last payable date for a leaver with a change in the same month', async () => {
    const a = adminCtx(b);
    const e = await employee('Fictional Split Leaver', '2024-01-01', [[4000, '2024-01-01'], [6000, '2026-11-16']]);
    await terminateEmployment(a, { employmentId: e.employmentId, terminationDate: '2026-11-20' });
    const { batchId } = await createBatch(a, { companyId: b.companyId, payPeriod: PERIOD, scope: { employmentIds: [e.employmentId] } });
    await generatePayslips(a, { batchId });
    const [slip] = await slipsOf(batchId, e.employmentId);
    // 4,000 × 15/30 + 6,000 × 5/30 — the old blend ignored the leaving date and paid 5,000.00.
    expect(slip.basicSalary).toBe('3000.00');
    expect((segmentsOf(slip) as { to: string }[]).map((s) => s.to)).toEqual(['2026-11-15', '2026-11-20']);
  });

  it('leaves a single-rate month exactly as before, with no breakdown stamp', async () => {
    const a = adminCtx(b);
    const e = await employee('Fictional Single Rate', '2024-01-01', [[4000, '2024-01-01'], [4500, '2026-11-01']]);
    const { batchId } = await createBatch(a, { companyId: b.companyId, payPeriod: PERIOD, scope: { employmentIds: [e.employmentId] } });
    await generatePayslips(a, { batchId });
    const [slip] = await slipsOf(batchId, e.employmentId);
    expect(slip.basicSalary).toBe('4500.00');
    expect(segmentsOf(slip)).toBeUndefined();
  });

  it('the one-off release mark selects only open runs still paid the old way, and is idempotent', async () => {
    const a = adminCtx(b);
    const changed = await employee('Fictional Old Way', '2024-01-01', [[4000, '2024-01-01'], [6000, '2026-11-16']]);
    const steady = await employee('Fictional Steady', '2024-01-01', [[4000, '2024-01-01']]);
    const { batchId } = await createBatch(a, { companyId: b.companyId, payPeriod: PERIOD, scope: { employmentIds: [changed.employmentId, steady.employmentId] } });
    await generatePayslips(a, { batchId });
    // Simulate a slip calculated before this release: same run, no breakdown stamp.
    await owner.db.execute(sql`update payslip set statutory = statutory - 'basicSegments' where batch_id = ${batchId}::uuid`);

    const count = await runBasicSplitRecalcMark(owner.db);
    expect(count).toMatchObject({ apply: false, count: 1, marked: 0 });
    expect(count.targets.map((t) => t.employmentIds)).toEqual([[changed.employmentId]]);
    const [unmarked] = await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batchId));
    expect(unmarked.recalcEmploymentIds ?? []).not.toContain(changed.employmentId);

    expect(await runBasicSplitRecalcMark(owner.db, { apply: true })).toMatchObject({ count: 1, marked: 1 });
    const [marked] = await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batchId));
    expect(marked.recalcEmploymentIds).toEqual([changed.employmentId]);
    expect(await runBasicSplitRecalcMark(owner.db, { apply: true })).toMatchObject({ count: 0, marked: 0 });
  });
});
