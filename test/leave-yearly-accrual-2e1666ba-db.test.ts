/**
 * 2e1666ba Part 2 — YEARLY ACCRUAL through the real engines and the ledger.
 *
 * The approved meaning: "the year's entitlement is credited once the employee completes each full year of
 * service, on their joining anniversary. Nothing is credited before the first anniversary." Annual Leave only;
 * the same rounding, carry-forward and Maximum Balance rules as Monthly and Daily Accrual; credited by the
 * existing Run Earned Accrual (`accrueEarnedLeave`) and kept right by the existing recalculation
 * (`projectExpectedEntitlement` behind the reproject kernels).
 *
 * No migration: `leave_type.accrual_method` is open text by contract (migration 0325 has no CHECK on it), and
 * 'earned_yearly' is stored by the ordinary leave-type rules writer. The arithmetic is pinned without a
 * database in test/leave-yearly-accrual-2e1666ba.test.ts; this file proves what lands on the ledger.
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
    person: { fullName: 'Yearly Emp', primaryEmail: `yearly_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn,
    grantLeaveTypes: [{ id: b.annualLeaveTypeId, code: 'ANNUAL' }],
  });

/** In force from 2019, so every hire and run date below reads the same table. */
const entitlement = (annualDays: number) =>
  seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays, validFrom: '2019-01-01' });

const yearlyAccrual = () =>
  setLeaveTypeRules(adminCtx(b), { id: b.annualLeaveTypeId, accrualMethod: 'earned_yearly' });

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
const project = async (hiredOn: string, asOf: string, companyCycle: string | null = 'calendar') => {
  const [t] = await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  return projectExpectedEntitlement(
    { hiredOn, leaveCycle: resolveLeaveYearCycle(t.yearCycleOverride, companyCycle) ?? null, gradeId: null, companyId: b.companyId, terminatedOn: null },
    'ANNUAL',
    () => 0,
    asOf,
    t.yearCycleOverride,
    t,
    () => ({ fromYears: 0, toYears: null, days: 16 }),
  )!;
};

describe('2e1666ba Part 2 · Yearly Accrual is stored and kept to Annual Leave by the ordinary writer', () => {
  it('saves earned_yearly on Annual Leave with no migration — the column is open text', async () => {
    await yearlyAccrual();
    const [t] = await owner.db.select({ m: schema.leaveType.accrualMethod }).from(schema.leaveType).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    expect(t.m).toBe('earned_yearly');
  });
});

describe('2e1666ba Part 2 · Run Earned Accrual credits the year on the joining anniversary', () => {
  it('Calendar Year: nothing in the hire year or before the anniversary, 16 days on it, and reruns add nothing', async () => {
    await entitlement(16);
    await yearlyAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c' });
    const emp = await hire('2025-06-15');
    // The hire writes nothing for an earned type.
    expect(await ledger(emp.employmentId)).toEqual([]);

    for (const asOf of ['2025-06-15', '2025-12-31', '2026-01-01', '2026-06-14']) {
      const r = await run(asOf);
      expect(r.granted, asOf).toBe(0);
      expect(await balanceOf(emp.employmentId), asOf).toBe(0);
    }

    await run('2026-06-15');
    expect(await balanceOf(emp.employmentId)).toBe(16);
    expect(await ledger(emp.employmentId)).toEqual([{ entryType: 'accrual', days: '16.00', effectiveOn: '2026-06-15', reason: null }]);

    // IDEMPOTENT: the same day again, and every later day of the cycle, adds nothing and writes no row.
    for (const asOf of ['2026-06-15', '2026-09-30', '2026-12-31']) {
      const r = await run(asOf);
      expect(r.granted, asOf).toBe(0);
    }
    expect((await ledger(emp.employmentId)).length).toBe(1);
    expect(await balanceOf(emp.employmentId)).toBe(16);

    // The engine and the recalculation kernel agree to the hundredth on both sides of the anniversary.
    expect((await project('2025-06-15', '2026-06-14')).expected).toBe(0);
    expect((await project('2025-06-15', '2026-06-15')).expected).toBe(16);
  });

  it('Anniversary Year: the cycle opens on the hire month and the anniversary credits the year', async () => {
    await entitlement(16);
    await yearlyAccrual();
    await setTypeColumns({ yearCycleOverride: 'a2a' });
    const emp = await hire('2025-06-15');
    await run('2026-05-31');
    await run('2026-06-14');
    expect(await balanceOf(emp.employmentId)).toBe(0);
    await run('2026-06-15');
    expect(await balanceOf(emp.employmentId)).toBe(16);
    await run('2026-06-15');
    expect(await balanceOf(emp.employmentId)).toBe(16);
    expect((await project('2025-06-15', '2026-06-15', 'calendar')).windowStart).toBe('2026-06-01');
  });

  it('the second anniversary credits a full year again, after the cycle\'s carry-forward cap is applied', async () => {
    await entitlement(16);
    await yearlyAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c', carryForwardEnabled: true, carryForwardMax: '5' });
    const emp = await hire('2025-06-15');
    await run('2026-06-15');
    expect(await balanceOf(emp.employmentId)).toBe(16);

    // 2027 opens: nothing is earned before the anniversary, but the 16 held carries only 5.
    await run('2027-03-01');
    expect(await balanceOf(emp.employmentId)).toBe(5);
    const forfeit = (await ledger(emp.employmentId)).find((r) => r.entryType === 'adjustment');
    expect(forfeit).toMatchObject({ days: '-11.00', effectiveOn: '2027-01-01' });

    await run('2027-06-15');
    expect(await balanceOf(emp.employmentId)).toBe(21); // 5 carried + 16 for the second year
    await run('2027-06-15');
    expect(await balanceOf(emp.employmentId)).toBe(21);
  });

  it('Maximum Balance caps the credit (carry included), the same room rule as Monthly and Daily', async () => {
    await entitlement(16);
    await yearlyAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c', maxBalanceDays: '10' });
    const emp = await hire('2025-06-15');
    await run('2026-06-15');
    expect(await balanceOf(emp.employmentId)).toBe(10);
    expect((await project('2025-06-15', '2026-06-15')).expected).toBe(10);

    await setTypeColumns({ carryForwardEnabled: true, carryForwardMax: '4', maxBalanceDays: '12' });
    await run('2027-06-15');
    // 10 held → 4 carried (−6 at 1 January), then the credit is held to the 12-day room: 4 + 8.
    expect(await balanceOf(emp.employmentId)).toBe(12);
  });

  it('the type\'s rounding rule is applied to the credited year', async () => {
    await entitlement(14.5);
    await yearlyAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c', roundingMethod: 'up' });
    const emp = await hire('2025-06-15');
    await run('2026-06-15');
    expect(await balanceOf(emp.employmentId)).toBe(15);
  });

  it('Anniversary to Calendar: the hire year\'s up-front part-year is NOT granted — nothing before the first anniversary', async () => {
    await entitlement(16);
    await yearlyAccrual();
    await setTypeColumns({ yearCycleOverride: 'a2c' });
    const emp = await hire('2026-03-01');
    await run('2026-12-15');
    expect(await balanceOf(emp.employmentId)).toBe(0);
    // The a2c correction kernel projects the same 0 and therefore posts nothing.
    const a2c = await withTenant(adminCtx(b), (tx) =>
      reprojectA2cEntitlement(tx, adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, asOf: '2026-12-15', trigger: 'test_a2c' }),
    );
    expect(a2c.totalDelta).toBe(0);
    expect(await balanceOf(emp.employmentId)).toBe(0);
    // From year two it is an ordinary calendar type: the first anniversary credits the year.
    await run('2027-03-01');
    expect(await balanceOf(emp.employmentId)).toBe(16);
  });

  it('the year-open grants nothing for it, like every earned method', async () => {
    await entitlement(16);
    await yearlyAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c' });
    const emp = await hire('2025-06-15');
    await openLeaveYear(adminCtx(b), { year: 2026 });
    expect(await balanceOf(emp.employmentId)).toBe(0);
  });
});

describe('2e1666ba Part 2 · the existing recalculation agrees with a credited year', () => {
  it('a profile recalc before and after the anniversary posts nothing — the engine and the kernel give the same figure', async () => {
    await entitlement(16);
    await yearlyAccrual();
    await setTypeColumns({ yearCycleOverride: 'c2c' });
    const emp = await hire('2025-06-15');
    const before = await reprojectEntitlementForEmployment(adminCtx(b), { employmentId: emp.employmentId, asOf: '2026-06-14', trigger: 'test_profile_edit' });
    expect(before.totalDelta).toBe(0);
    expect(await balanceOf(emp.employmentId)).toBe(0);
    await run('2026-06-15');
    expect(await balanceOf(emp.employmentId)).toBe(16);

    const same = await reprojectEntitlementForEmployment(adminCtx(b), { employmentId: emp.employmentId, asOf: '2026-06-30', trigger: 'test_profile_edit' });
    expect(same.totalDelta).toBe(0);
    expect(await balanceOf(emp.employmentId)).toBe(16);
  });
});
