/**
 * Board 0a9934e0 stage 1 (owner-approved plan) — Minimum days per application and the Leave Duration Calculation
 * choice, against a real database (migration 10170).
 *
 *   §1  The column: NULL on a row nobody described (no minimum, nothing refused); the CHECK refuses anything that is not a positive
 *       multiple of 0.5, even from the owner role that skips the service.
 *   §2  The writer: updateLeaveType stores the minimum on its own marker, refuses a figure off the half-day grid, and
 *       refuses a maximum below the minimum whichever of the two the save changes. The audit diff names the minimum.
 *   §3  Submission and edit: an application counting fewer days than the minimum is refused by class AND payload, with
 *       HR's own wording when set; at the minimum it passes; an edit is held to the same rule.
 *   §4  The counting choice: HR may change it while the type has no application, and is refused once one exists.
 *
 * 54667f1a — the minimum also decides which durations the type allows, so saving it writes them (§2), and a half day under a
 * minimum above 0.5 is refused as a duration the type does not allow, before its days are counted (§3).
 *
 * Harness notes follow test/leave-max-consecutive.test.ts: requests run as adminCtx (the minimum is a data rule with no
 * admin bypass) and the types allow a negative balance, so the balance gate never stands in for the rule under test.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import {
  requestLeave,
  editLeaveRequest,
  LeaveDurationNotAllowedError,
  LeaveMinDaysPerApplicationError,
  LeaveTypeApplicationTooLongError,
} from '../core/leave';
import { updateLeaveType } from '../core/admin';
import { listLeaveTypeApplicationRules } from '../core/read';
import { adminCtx, closeAll, createAppUser, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import type { SessionContext } from '../db/client';

let b: Base;

/** The CHECK's name from a database error or its causes (drizzle wraps the driver error in "Failed query: …"). */
function constraintOf(e: unknown): string | null {
  let cur = e as { constraint_name?: unknown; cause?: unknown } | null | undefined;
  for (let i = 0; cur && typeof cur === 'object' && i < 4; i++, cur = cur.cause as typeof cur) {
    if (typeof cur.constraint_name === 'string') return cur.constraint_name;
  }
  return null;
}

const uniq = (prefix: string) => `${prefix}_${randomUUID().slice(0, 8).toUpperCase()}`;

async function leaveTypeOf(counting: 'calendar_days' | 'working_days' = 'calendar_days'): Promise<{ id: string; name: string }> {
  const name = `Fictional Minimum ${randomUUID().slice(0, 6)}`;
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({
      tenantId: b.tenantId,
      code: uniq('MIN'),
      name,
      paid: true,
      counting,
      allowNegativeBalance: true,
      durations: ['half_day_am', 'half_day_pm'],
    })
    .returning({ id: schema.leaveType.id });
  return { id: row.id, name };
}

async function stored(leaveTypeId: string) {
  const [row] = await owner.db
    .select({
      min: schema.leaveType.minDaysPerApplication,
      max: schema.leaveType.maxConsecutiveDays,
      counting: schema.leaveType.counting,
      durations: schema.leaveType.durations,
      customMessages: schema.leaveType.customMessages,
    })
    .from(schema.leaveType)
    .where(eq(schema.leaveType.id, leaveTypeId))
    .limit(1);
  return row!;
}

async function fixture(counting: 'calendar_days' | 'working_days' = 'calendar_days') {
  const ctx = adminCtx(b);
  const type = await leaveTypeOf(counting);
  const emp = await hireEmployee(ctx, {
    person: { fullName: 'Fictional Minimum Applicant', primaryEmail: `min_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
  return { ctx, type, employmentId: emp.employmentId, personId: emp.personId };
}

// 2026-06-01 is a Monday.
const TODAY = '2026-06-01';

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

describe('§1 the column', () => {
  it('a row inserted without one has no minimum, and a one-day application passes', async () => {
    const { ctx, type, employmentId } = await fixture();
    expect((await stored(type.id)).min).toBeNull();
    await expect(
      requestLeave(ctx, { employmentId, leaveTypeId: type.id, startDate: '2026-06-02', endDate: '2026-06-02', today: TODAY }),
    ).resolves.toBeTruthy();
  });

  it('the CHECK refuses a figure off the half-day grid and below 0.5, even from the owner role', async () => {
    const { type } = await fixture();
    for (const bad of ['0.25', '0.00', '1.30', '-1.00']) {
      const err = await owner.db
        .update(schema.leaveType)
        .set({ minDaysPerApplication: bad })
        .where(eq(schema.leaveType.id, type.id))
        .then(() => null, (e: unknown) => e);
      expect(constraintOf(err), bad).toBe('leave_type_min_days_per_application_check');
    }
    await owner.db.update(schema.leaveType).set({ minDaysPerApplication: '1.50' }).where(eq(schema.leaveType.id, type.id));
    expect((await stored(type.id)).min).toBe('1.50');
  });
});

describe('§2 the writer', () => {
  it('stores the minimum on its own marker, clears it with null, and records it in the audit diff', async () => {
    const { ctx, type } = await fixture();
    await updateLeaveType(ctx, { id: type.id, name: type.name, minDaysPerApplication: 2 });
    expect((await stored(type.id)).min).toBe('2.00');
    // A save of another setting leaves it alone (tri-state).
    await updateLeaveType(ctx, { id: type.id, name: type.name, backdatingLimitDays: 3 });
    expect((await stored(type.id)).min).toBe('2.00');
    await updateLeaveType(ctx, { id: type.id, name: type.name, minDaysPerApplication: null });
    expect((await stored(type.id)).min).toBeNull();
    const events = await owner.db
      .select({ payload: schema.domainEvent.payload })
      .from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, type.id), eq(schema.domainEvent.aggregateType, 'leave-type')));
    expect(events.some((e) => JSON.stringify(e.payload).includes('minDaysPerApplication'))).toBe(true);
  });

  it('54667f1a · each save writes the durations the minimum stands for, and records them; a save of something else does not', async () => {
    const { ctx, type } = await fixture();
    for (const [minimum, durations] of [[1, null], [0.5, ['half_day_am', 'half_day_pm']], [null, ['half_day_am', 'half_day_pm', 'hourly']], [2.5, null]] as const) {
      await updateLeaveType(ctx, { id: type.id, name: type.name, minDaysPerApplication: minimum });
      expect((await stored(type.id)).durations, String(minimum)).toEqual(durations);
      expect((await latestEventPayload(b.tenantId, type.id, 'leave-type.updated'))?.after, String(minimum)).toMatchObject({ minDaysPerApplication: minimum, durations });
    }
    await updateLeaveType(ctx, { id: type.id, name: type.name, backdatingLimitDays: 3 });
    expect((await stored(type.id)).durations).toBeNull();
  });

  it('refuses a figure off the half-day grid, below 0.5 or not a number', async () => {
    const { ctx, type } = await fixture();
    for (const bad of [0.25, 0, 1.3, -1, Number.NaN]) {
      await expect(updateLeaveType(ctx, { id: type.id, name: type.name, minDaysPerApplication: bad }), String(bad)).rejects.toThrow(
        /Minimum days per application/,
      );
    }
    expect((await stored(type.id)).min).toBeNull();
  });

  it('refuses a maximum below the minimum, whichever of the two the save changes', async () => {
    const { ctx, type } = await fixture();
    await updateLeaveType(ctx, { id: type.id, name: type.name, minDaysPerApplication: 3 });
    await expect(
      updateLeaveType(ctx, { id: type.id, name: type.name, maxConsecutiveDays: 2, maxConsecutiveUnit: 'calendar_days' }),
    ).rejects.toThrow(/cannot be less than/);
    await updateLeaveType(ctx, { id: type.id, name: type.name, maxConsecutiveDays: 3, maxConsecutiveUnit: 'calendar_days' });
    expect(Number((await stored(type.id)).max)).toBe(3);
    await expect(updateLeaveType(ctx, { id: type.id, name: type.name, minDaysPerApplication: 3.5 })).rejects.toThrow(
      /cannot be less than/,
    );
    expect((await stored(type.id)).min).toBe('3.00');
  });
});

describe('§3 submission and edit', () => {
  it('fewer days than the minimum is refused by class and payload; at the minimum it passes', async () => {
    const { ctx, type, employmentId } = await fixture();
    await updateLeaveType(ctx, { id: type.id, name: type.name, minDaysPerApplication: 2 });
    const refusal = await requestLeave(ctx, {
      employmentId,
      leaveTypeId: type.id,
      startDate: '2026-06-02',
      endDate: '2026-06-02',
      today: TODAY,
    }).catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(LeaveMinDaysPerApplicationError);
    expect(refusal).not.toBeInstanceOf(LeaveTypeApplicationTooLongError);
    expect(refusal).toMatchObject({ leaveTypeName: type.name, minDays: 2, requestedDays: 1 });
    await expect(
      requestLeave(ctx, { employmentId, leaveTypeId: type.id, startDate: '2026-06-02', endDate: '2026-06-03', today: TODAY }),
    ).resolves.toBeTruthy();
  });

  it('a half day is refused when the minimum is above 0.5: the leave type does not allow one', async () => {
    const { ctx, type, employmentId } = await fixture();
    const halfDay = { employmentId, leaveTypeId: type.id, startDate: '2026-06-04', endDate: '2026-06-04', durationType: 'half_day_am' as const, today: TODAY };
    await updateLeaveType(ctx, { id: type.id, name: type.name, minDaysPerApplication: 1 });
    await expect(requestLeave(ctx, halfDay)).rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
    await updateLeaveType(ctx, { id: type.id, name: type.name, minDaysPerApplication: 0.5 });
    await expect(requestLeave(ctx, halfDay)).resolves.toBeTruthy();
  });

  it('HR wording is used verbatim', async () => {
    const { ctx, type, employmentId } = await fixture();
    await updateLeaveType(ctx, {
      id: type.id,
      name: type.name,
      minDaysPerApplication: 2,
      customMessages: { minDaysPerApplication: 'Fictional: apply for two full days at least.' },
    });
    expect((await stored(type.id)).customMessages).toMatchObject({
      minDaysPerApplication: 'Fictional: apply for two full days at least.',
    });
    const refusal = await requestLeave(ctx, {
      employmentId,
      leaveTypeId: type.id,
      startDate: '2026-06-04',
      endDate: '2026-06-04',
      today: TODAY,
    }).catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(LeaveMinDaysPerApplicationError);
    expect((refusal as LeaveMinDaysPerApplicationError).message).toBe('Fictional: apply for two full days at least.');
    expect(refusal).toMatchObject({ minDays: 2, requestedDays: 1 });
  });

  it('an edit is held to the same minimum', async () => {
    const { ctx, type, employmentId, personId } = await fixture();
    // Only the employee who applied may edit (core/leave.ts editLeaveRequest), so the application is the employee's own.
    const userId = await createAppUser(b.tenantId, personId, 'employee');
    const self: SessionContext = { tenantId: b.tenantId, userId, personId, roles: ['employee'] };
    const filed = await requestLeave(self, {
      employmentId,
      leaveTypeId: type.id,
      startDate: '2026-06-02',
      endDate: '2026-06-04',
      today: TODAY,
    });
    await updateLeaveType(ctx, { id: type.id, name: type.name, minDaysPerApplication: 2 });
    await expect(
      editLeaveRequest(self, {
        leaveRequestId: filed.leaveRequestId,
        leaveTypeId: type.id,
        startDate: '2026-06-02',
        endDate: '2026-06-02',
        today: TODAY,
      }),
    ).rejects.toBeInstanceOf(LeaveMinDaysPerApplicationError);
    await expect(
      editLeaveRequest(self, {
        leaveRequestId: filed.leaveRequestId,
        leaveTypeId: type.id,
        startDate: '2026-06-02',
        endDate: '2026-06-03',
        today: TODAY,
      }),
    ).resolves.toBeTruthy();
  });
});

describe('§4 the Leave Duration Calculation choice', () => {
  it('changes while the type has no application, and is refused once one exists', async () => {
    const { ctx, type, employmentId } = await fixture('calendar_days');
    expect((await listLeaveTypeApplicationRules(ctx)).find((r) => r.id === type.id)).toMatchObject({ hasApplications: false });
    await updateLeaveType(ctx, { id: type.id, name: type.name, counting: 'working_days' });
    expect((await stored(type.id)).counting).toBe('working_days');
    await updateLeaveType(ctx, { id: type.id, name: type.name, counting: 'calendar_days' });
    expect((await stored(type.id)).counting).toBe('calendar_days');

    await requestLeave(ctx, { employmentId, leaveTypeId: type.id, startDate: '2026-06-02', endDate: '2026-06-02', today: TODAY });
    expect((await listLeaveTypeApplicationRules(ctx)).find((r) => r.id === type.id)).toMatchObject({ hasApplications: true });
    await expect(updateLeaveType(ctx, { id: type.id, name: type.name, counting: 'working_days' })).rejects.toThrow(
      /cannot change once this leave type has applications/,
    );
    expect((await stored(type.id)).counting).toBe('calendar_days');
    // Posting the stored choice again is not a change, so a Step 1 save of an unchanged form still goes through.
    await updateLeaveType(ctx, { id: type.id, name: type.name, counting: 'calendar_days' });
    expect((await stored(type.id)).counting).toBe('calendar_days');
  });
});
