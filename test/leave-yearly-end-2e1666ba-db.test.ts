/**
 * 2e1666ba rev 4 — YEARLY ACCRUAL ON THE LAST DAY OF THE YEAR ('earned_yearly_end') through the real engines and the
 * ledger.
 *
 * The approved meaning (plan rev 4): "Last day of the year: the full year's leave once the leave year is completed."
 * The year follows the Leave Cycle; a joiner's first year is "their share for the part of the year they are employed,
 * as today", credited on the last day of that year. Annual Leave only; the same rounding (the Earned to Date rule,
 * `rounding_*`), carry-forward and Maximum Balance rules as the other earned methods; credited by the existing Run
 * Earned Accrual (`accrueEarnedLeave`) and kept right by the existing recalculation (`projectExpectedEntitlement`
 * behind the reproject kernels).
 *
 * No migration for the method: `leave_type.accrual_method` is open text by contract (0325 has no CHECK on it). The
 * arithmetic is pinned without a database in test/leave-yearly-end-2e1666ba.test.ts; this file proves what lands on
 * the ledger. Every expected figure is worked by hand in the comment beside it.
 */
import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant } from '../db/client';
import { hireEmployee } from '../core/org';
import { setLeaveTypeRules } from '../core/admin';
import {
  accrueEarnedLeave,
  openLeaveYear,
  projectExpectedEntitlement,
  reprojectA2cEntitlement,
  reprojectEntitlementForEmployment,
  resolveLeaveYearCycle,
} from '../core/leave';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';

let b: Base;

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

const hire = (hiredOn: string) =>
  hireEmployee(adminCtx(b), {
    person: { fullName: 'Year End Emp', primaryEmail: `yearend_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn,
    grantLeaveTypes: [{ id: b.annualLeaveTypeId, code: 'ANNUAL' }],
  });

/** In force from 2019, so every hire and run date below reads the same table. */
const entitlement = (annualDays: number) =>
  seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays, validFrom: '2019-01-01' });

/** Yearly Accrual credited on the last day of the year, saved by the ordinary leave-type rules writer. */
const yearEndAccrual = () => setLeaveTypeRules(adminCtx(b), { id: b.annualLeaveTypeId, accrualMethod: 'earned_yearly_end' });

const setTypeColumns = (patch: Partial<typeof schema.leaveType.$inferInsert>) =>
  owner.db.update(schema.leaveType).set(patch).where(eq(schema.leaveType.id, b.annualLeaveTypeId));

const ledger = (employmentId: string) =>
  owner.db
    .select({ entryType: schema.leaveLedger.entryType, days: schema.leaveLedger.days, effectiveOn: schema.leaveLedger.effectiveOn, reason: schema.leaveLedger.reason })
    .from(schema.leaveLedger)
    .where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, b.annualLeaveTypeId)))
    .orderBy(schema.leaveLedger.effectiveOn, schema.leaveLedger.createdAt);

const balanceOf = async (employmentId: string) => {
  const [r] = await owner.db
    .select({ bal: sql<string>`coalesce(sum(${schema.leaveLedger.days}), 0)` })
    .from(schema.leaveLedger)
    .where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, b.annualLeaveTypeId)));
  return Number(r.bal);
};

/** Run Earned Accrual for Annual Leave, as the screen and the timer call it. */
const run = (asOf: string) => accrueEarnedLeave(adminCtx(b), { asOf, leaveTypeIds: [b.annualLeaveTypeId] });

/** The recalc kernel on the stored type, for the engine/kernel agreement checks. */
const project = async (hiredOn: string, asOf: string, days = 16, companyCycle: string | null = 'calendar') => {
  const [t] = await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  return projectExpectedEntitlement(
    { hiredOn, leaveCycle: resolveLeaveYearCycle(t.yearCycleOverride, companyCycle) ?? null, gradeId: null, companyId: b.companyId, terminatedOn: null },
    'ANNUAL',
    () => 0,
    asOf,
    t.yearCycleOverride,
    t,
    () => ({ fromYears: 0, toYears: null, days }),
  )!;
};

describe('earned_yearly_end is stored by the ordinary writer', () => {
  it('saves on Annual Leave with no migration — the column is open text', async () => {
    await yearEndAccrual();
    const [t] = await owner.db.select({ m: schema.leaveType.accrualMethod }).from(schema.leaveType).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    expect(t.m).toBe('earned_yearly_end');
  });
});

describe('Calendar Year — Run Earned Accrual credits the year on 31 December', () => {
  it('a 15 June joiner: nothing on any day before 31 December, 9.33 on it, and reruns add nothing', async () => {
    await entitlement(16);
    await yearEndAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c' });
    const emp = await hire('2025-06-15');
    // The hire writes nothing for an earned type.
    expect(await ledger(emp.employmentId)).toEqual([]);

    for (const asOf of ['2025-06-15', '2025-09-30', '2025-12-01', '2025-12-30']) {
      const r = await run(asOf);
      expect(r.granted, asOf).toBe(0);
      expect(await balanceOf(emp.employmentId), asOf).toBe(0);
    }

    // June to December is 7 months (the hire month counts): 16 × 7 ÷ 12 = 9.333… → 9.33.
    await run('2025-12-31');
    expect(await balanceOf(emp.employmentId)).toBe(9.33);
    expect(await ledger(emp.employmentId)).toEqual([{ entryType: 'accrual', days: '9.33', effectiveOn: '2025-12-31', reason: null }]);

    // IDEMPOTENT: the same day again writes no row.
    const again = await run('2025-12-31');
    expect(again.granted).toBe(0);
    expect((await ledger(emp.employmentId)).length).toBe(1);
    expect(await balanceOf(emp.employmentId)).toBe(9.33);

    // The engine and the recalculation kernel agree to the hundredth on both sides of 31 December.
    expect((await project('2025-06-15', '2025-12-30')).expected).toBe(0);
    expect((await project('2025-06-15', '2025-12-31')).expected).toBe(9.33);
  });

  it('the second year is whole, after the carry-forward cap is applied at 1 January', async () => {
    await entitlement(16);
    await yearEndAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c', carryForwardEnabled: true, carryForwardMax: '5' });
    const emp = await hire('2025-06-15');
    await run('2025-12-31');
    expect(await balanceOf(emp.employmentId)).toBe(9.33);

    // 2026 opens: nothing is earned before 31 December, and the 9.33 held carries only 5 (−4.33 on 1 January).
    await run('2026-03-01');
    expect(await balanceOf(emp.employmentId)).toBe(5);
    const forfeit = (await ledger(emp.employmentId)).find((r) => r.entryType === 'adjustment');
    expect(forfeit).toMatchObject({ days: '-4.33', effectiveOn: '2026-01-01' });
    await run('2026-12-30');
    expect(await balanceOf(emp.employmentId)).toBe(5);

    await run('2026-12-31');
    expect(await balanceOf(emp.employmentId)).toBe(21); // 5 carried + 16 for the whole second year
    await run('2026-12-31');
    expect(await balanceOf(emp.employmentId)).toBe(21);
    expect((await ledger(emp.employmentId)).filter((r) => r.entryType === 'accrual').map((r) => [r.days, r.effectiveOn])).toEqual([
      ['9.33', '2025-12-31'],
      ['16.00', '2026-12-31'],
    ]);
  });

  it('Maximum Balance caps the credit (carry included), the same room rule as the other earned methods', async () => {
    await entitlement(16);
    await yearEndAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c', maxBalanceDays: '10' });
    const emp = await hire('2024-01-10');
    // A whole year (hired before it opened) is 16, held to the 10-day cap.
    await run('2025-12-31');
    expect(await balanceOf(emp.employmentId)).toBe(10);
    expect((await project('2024-01-10', '2025-12-31')).expected).toBe(10);

    await setTypeColumns({ carryForwardEnabled: true, carryForwardMax: '4', maxBalanceDays: '12' });
    await run('2026-12-31');
    // 10 held → 4 carried (−6 on 1 January 2026), then the credit is held to the 12-day room: 4 + 8.
    expect(await balanceOf(emp.employmentId)).toBe(12);
  });

  it('the Earned to Date rounding rule rounds the credited figure', async () => {
    await entitlement(14.5);
    await yearEndAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c', roundingMethod: 'up' });
    const emp = await hire('2025-04-01');
    // April to December is 9 months: 14.5 × 9 ÷ 12 = 10.875 → 10.88, rounded up to 11.
    await run('2025-12-31');
    expect(await balanceOf(emp.employmentId)).toBe(11);
    expect((await project('2025-04-01', '2025-12-31', 14.5)).expected).toBe(11);
  });

  it('a 29 February joiner in a leap year: February to December is 11 months, 16 × 11 ÷ 12 = 14.67', async () => {
    await entitlement(16);
    await yearEndAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c' });
    const emp = await hire('2024-02-29');
    await run('2024-12-30');
    expect(await balanceOf(emp.employmentId)).toBe(0);
    await run('2024-12-31');
    expect(await balanceOf(emp.employmentId)).toBe(14.67);
    expect((await project('2024-02-29', '2024-12-31')).expected).toBe(14.67);
  });

  it('the year-open grants nothing for it, like every earned method', async () => {
    await entitlement(16);
    await yearEndAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c' });
    const emp = await hire('2025-06-15');
    await openLeaveYear(adminCtx(b), { year: 2026 });
    expect(await balanceOf(emp.employmentId)).toBe(0);
  });
});

describe('Anniversary Year — the cycle opens on the 1st of the hire month and is credited on its last day', () => {
  it('hired 15 June 2025: the cycle 1 June 2025 – 31 May 2026 is credited in full on 31 May', async () => {
    await entitlement(16);
    await yearEndAccrual();
    await setTypeColumns({ yearCycleOverride: 'a2a' });
    const emp = await hire('2025-06-15');
    await run('2025-12-31');
    await run('2026-05-30');
    expect(await balanceOf(emp.employmentId)).toBe(0);
    await run('2026-05-31');
    expect(await balanceOf(emp.employmentId)).toBe(16);
    await run('2026-05-31');
    expect(await balanceOf(emp.employmentId)).toBe(16);
    const p = await project('2025-06-15', '2026-05-31');
    expect(p.expected).toBe(16);
    expect(p.windowStart).toBe('2025-06-01');
  });

  it('hired 29 February 2024: the first cycle ends on 31 January 2025', async () => {
    await entitlement(16);
    await yearEndAccrual();
    await setTypeColumns({ yearCycleOverride: 'a2a' });
    const emp = await hire('2024-02-29');
    await run('2025-01-30');
    expect(await balanceOf(emp.employmentId)).toBe(0);
    await run('2025-01-31');
    expect(await balanceOf(emp.employmentId)).toBe(16);
  });
});

describe('Anniversary to Calendar — the hire year’s part-year is credited on 31 December, not up front', () => {
  it('hired 15 March 2026: nothing before 31 December, 12.80 on it, and the a2c correction posts nothing either side', async () => {
    await entitlement(16);
    await yearEndAccrual();
    await setTypeColumns({ yearCycleOverride: 'a2c' });
    const emp = await hire('2026-03-15');
    const a2c = (asOf: string) =>
      withTenant(adminCtx(b), (tx) => reprojectA2cEntitlement(tx, adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, asOf, trigger: 'test_a2c' }));

    await run('2026-12-15');
    expect(await balanceOf(emp.employmentId)).toBe(0);
    expect((await a2c('2026-12-15')).totalDelta).toBe(0);
    expect(await balanceOf(emp.employmentId)).toBe(0);

    // 15 March to 31 December inclusive is 292 days: 16 ÷ 365 × 292 = 12.80.
    await run('2026-12-31');
    expect(await balanceOf(emp.employmentId)).toBe(12.8);
    expect((await a2c('2026-12-31')).totalDelta).toBe(0);
    expect(await balanceOf(emp.employmentId)).toBe(12.8);
  });
});

describe('the existing recalculation agrees with a credited year', () => {
  it('a profile recalc before and after 31 December posts nothing', async () => {
    await entitlement(16);
    await yearEndAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c' });
    const emp = await hire('2025-06-15');
    const before = await reprojectEntitlementForEmployment(adminCtx(b), { employmentId: emp.employmentId, asOf: '2025-12-30', trigger: 'test_profile_edit' });
    expect(before.totalDelta).toBe(0);
    expect(await balanceOf(emp.employmentId)).toBe(0);
    await run('2025-12-31');
    expect(await balanceOf(emp.employmentId)).toBe(9.33);

    const same = await reprojectEntitlementForEmployment(adminCtx(b), { employmentId: emp.employmentId, asOf: '2025-12-31', trigger: 'test_profile_edit' });
    expect(same.totalDelta).toBe(0);
    expect(await balanceOf(emp.employmentId)).toBe(9.33);
  });
});
