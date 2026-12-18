/**
 * Leave Type Employee Visibility (feedback 7b11f1c1) — RETIRED by bcf3c0ce (owner-approved plan).
 *
 * The two NULLABLE columns of migration 0190 (visible_to_employee, employee_can_apply) are KEPT in the database,
 * so the change can be reversed, but nothing reads or writes them any more. Eligibility alone decides who sees
 * and applies for a leave type. This file pins the new contract on real fixtures:
 *   - the columns still exist and keep their stored values through any save (no writer);
 *   - POSITIVE: a type stored as hidden or closed, that the employee IS eligible for, appears in their
 *     balances and in Request Leave, and requestLeave accepts it from an ordinary employee;
 *   - NEGATIVE: a type the employee is NOT eligible for is still absent from both and still refused by
 *     requestLeave — for the employee and for HR alike — whatever was stored;
 *   - HR's own read (listLeaveTypes, includeHidden) is unchanged: it shows every type.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { updateLeaveType } from '../core/admin';
import { LeaveIneligibleError, requestLeave } from '../core/leave';
import { listLeaveTypes, listEligibleLeaveTypesFor, leaveBalances } from '../core/read';
import type { SessionContext } from '../db/client';
import {
  adminCtx,
  closeAll,
  createAppUser,
  migrateTestDb,
  owner,
  resetDb,
  seedBase,
  type Base,
} from './harness';

let b: Base;

function uniqCode(prefix = 'VIS'): string {
  return `${prefix}_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`;
}

/** Insert an active, unrestricted (everyone-eligible), calendar-counted leave type. */
async function leaveType(
  code: string,
  opts: { visibleToEmployee?: boolean | null; employeeCanApply?: boolean | null; eligibility?: Record<string, unknown> | null } = {},
): Promise<string> {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({
      allowNegativeBalance: true, // 0ef0defd: test type opts out of the submit-time balance gate (test not about balance)
      tenantId: b.tenantId,
      code,
      name: code,
      paid: true,
      counting: 'calendar_days',
      visibleToEmployee: opts.visibleToEmployee ?? null,
      employeeCanApply: opts.employeeCanApply ?? null,
      eligibility: opts.eligibility ?? null,
    })
    .returning({ id: schema.leaveType.id });
  return row.id;
}

/** Hire an ordinary employee and return both a NON-admin ESS ctx and the employmentId. */
async function hireEmployeeCtx(): Promise<{ ctx: SessionContext; employmentId: string }> {
  const { employmentId, personId } = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Vis', primaryEmail: `vis_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
  const userId = await createAppUser(b.tenantId, personId, 'employee');
  return { ctx: { tenantId: b.tenantId, userId, roles: ['employee'], personId }, employmentId };
}

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(async () => {
  await closeAll();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});

async function storedFlags(id: string) {
  const [row] = await owner.db
    .select({ v: schema.leaveType.visibleToEmployee, a: schema.leaveType.employeeCanApply })
    .from(schema.leaveType)
    .where(eq(schema.leaveType.id, id));
  return row;
}

/** Hired 2020-01-01: a 600-month minimum service is a rule they cannot meet. */
const NOT_ELIGIBLE = { minServiceMonths: 600 };

describe('migration 0190 columns are kept, with no writer (bcf3c0ce)', () => {
  it('still exist and round-trip a boolean', async () => {
    const id = await leaveType(uniqCode(), { visibleToEmployee: false, employeeCanApply: false });
    expect(await storedFlags(id)).toEqual({ v: false, a: false });
  });

  it('an ordinary save leaves both stored values exactly as they were', async () => {
    const id = await leaveType(uniqCode(), { visibleToEmployee: false, employeeCanApply: false });
    await updateLeaveType(adminCtx(b), { id, name: 'Renamed (fictional)' });
    expect(await storedFlags(id)).toEqual({ v: false, a: false });
  });

  it('a stale caller passing the retired keys changes nothing', async () => {
    const id = await leaveType(uniqCode());
    const stale = { id, name: 'X', visibleToEmployee: false, employeeCanApply: false };
    await updateLeaveType(adminCtx(b), stale as unknown as Parameters<typeof updateLeaveType>[1]);
    expect(await storedFlags(id)).toEqual({ v: null, a: null });
  });
});

describe('POSITIVE — an eligible type that was hidden or closed now appears and is accepted', () => {
  it('appears in the employee\'s own balances', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    const hidden = await leaveType(uniqCode('HID'), { visibleToEmployee: false });
    const closed = await leaveType(uniqCode('CLS'), { employeeCanApply: false });
    const ids = new Set((await leaveBalances(ctx, employmentId)).map((r) => r.leaveTypeId));
    expect(ids.has(hidden)).toBe(true);
    expect(ids.has(closed)).toBe(true);
  });

  it('appears in Request Leave', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    const hidden = await leaveType(uniqCode('HID'), { visibleToEmployee: false });
    const closed = await leaveType(uniqCode('CLS'), { employeeCanApply: false });
    const ids = new Set((await listEligibleLeaveTypesFor(ctx, employmentId)).map((r) => r.id));
    expect(ids.has(hidden)).toBe(true);
    expect(ids.has(closed)).toBe(true);
  });

  it('requestLeave accepts a closed type from an ordinary employee (no LeaveApplyNotAllowedError)', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    const closed = await leaveType(uniqCode('CLS'), { employeeCanApply: false, visibleToEmployee: false });
    await expect(
      requestLeave(ctx, { employmentId, leaveTypeId: closed, startDate: '2026-07-01', endDate: '2026-07-01' }),
    ).resolves.toMatchObject({ days: 1 });
  });
});

describe('NEGATIVE — eligibility still decides, whatever was stored', () => {
  it('an ineligible type stored as visible and open is absent from balances and Request Leave', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    const eligible = await leaveType(uniqCode('OK'));
    const ineligible = await leaveType(uniqCode('NO'), { eligibility: NOT_ELIGIBLE, visibleToEmployee: true, employeeCanApply: true });
    const menu = new Set((await listEligibleLeaveTypesFor(ctx, employmentId)).map((r) => r.id));
    expect(menu.has(eligible)).toBe(true);
    expect(menu.has(ineligible)).toBe(false);
  });

  it('requestLeave refuses an ineligible type for the employee AND for HR', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    const ineligible = await leaveType(uniqCode('NO'), { eligibility: NOT_ELIGIBLE, employeeCanApply: true });
    await expect(
      requestLeave(ctx, { employmentId, leaveTypeId: ineligible, startDate: '2026-07-01', endDate: '2026-07-01' }),
    ).rejects.toBeInstanceOf(LeaveIneligibleError);
    await expect(
      requestLeave(adminCtx(b), { employmentId, leaveTypeId: ineligible, startDate: '2026-07-01', endDate: '2026-07-01' }),
    ).rejects.toBeInstanceOf(LeaveIneligibleError);
  });

  it('HR\'s own list is unchanged: it shows every type, stored hidden or not', async () => {
    const hidden = await leaveType(uniqCode('HID'), { visibleToEmployee: false });
    const types = await listLeaveTypes(adminCtx(b), { includeArchived: false });
    expect(types.some((t) => t.id === hidden)).toBe(true);
  });
});
