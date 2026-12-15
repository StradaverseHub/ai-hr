/**
 * 2e1666ba Part 3 — EVENT / LIFETIME QUOTA through the real services, the ledger and RLS (migration 9600).
 *
 * The approved meaning: "leave given per event (a marriage, a bereavement): days per event, optionally a maximum
 * number of events and a maximum number of days over the employee's service. The employee gives the event date
 * when applying. Maternity and Paternity keep their statutory rules." Proved on a Marriage Leave type (the
 * `marriage` role, so its own one-pending-application rule still runs) and a Compassionate Leave type.
 *
 * Every figure is worked by hand in the test, not read back from the kernel. Days are calendar days, so a span of
 * N dates is N days. The kernel's arithmetic is pinned without a database in 2e1666ba-event-quota-kernel.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { LeaveTypeRuleError, updateLeaveType } from '../core/admin';
import { listLeaveTypes } from '../core/read';
import { readOwnLeaveInputsTx } from '../core/own-leave-inputs';
import { todayInKualaLumpur } from '../lib/hr-date';
import {
  adminCancelLeave,
  cancelOwnLeave,
  decideLeave,
  editLeaveRequest,
  EventDateRequiredError,
  EventLeaveQuotaExceededError,
  eventQuotaConfig,
  EVENT_QUOTA_REASON,
  leaveTypeApplySummaries,
  leaveTypeApplySummary,
  openLeaveYear,
  previewLeaveDeduction,
  readEventQuotaTx,
  requestLeave,
} from '../core/leave';
import {
  adminCtx,
  closeAll,
  createAppUser,
  entitledCtx,
  migrateTestDb,
  owner,
  resetDb,
  seedBase,
  seedEntitlement,
  type Base,
} from './harness';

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

type Employee = { ctx: SessionContext; employmentId: string };

async function hire(base: Base = b): Promise<Employee> {
  const { employmentId, personId } = await hireEmployee(adminCtx(base), {
    person: { fullName: 'Event Emp', primaryEmail: `event_${randomUUID().slice(0, 8)}@t.local` },
    companyId: base.companyId,
    departmentId: base.deptA,
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
  const entitled = await entitledCtx(base, ['employee']);
  const userId = await createAppUser(base.tenantId, personId, 'employee');
  return { ctx: { tenantId: base.tenantId, userId, personId, roles: ['employee'], entitlements: entitled.entitlements }, employmentId };
}

/** A calendar-day leave type of the tenant, as HR creates it (no cycle yet). */
async function leaveType(base: Base, values: Partial<typeof schema.leaveType.$inferInsert>): Promise<string> {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId: base.tenantId, code: `T_${randomUUID().slice(0, 6).toUpperCase()}`, name: `Type ${randomUUID().slice(0, 6)}`, paid: true, counting: 'calendar_days', ...values })
    .returning({ id: schema.leaveType.id });
  return row.id;
}

/** HR picks Event / Lifetime Quota on the Leave Cycle sub-step: the ordinary leave-type settings writer. */
const setEventCycle = (base: Base, id: string, name: string, days: number, maxEvents: number | null = null, maxTotalDays: number | null = null) =>
  updateLeaveType(adminCtx(base), { id, name, yearCycleOverride: 'event', eventDaysPerEvent: days, eventMaxEvents: maxEvents, eventMaxTotalDays: maxTotalDays });

async function marriage(base: Base = b, days = 3, maxEvents: number | null = 1, maxTotalDays: number | null = null) {
  const id = await leaveType(base, { code: 'MARRIAGE', name: 'Marriage Leave', role: 'marriage' });
  await setEventCycle(base, id, 'Marriage Leave', days, maxEvents, maxTotalDays);
  return id;
}

async function compassionate(base: Base = b, days = 2, maxEvents: number | null = null, maxTotalDays: number | null = null) {
  const id = await leaveType(base, { code: 'COMPASSIONATE', name: 'Compassionate Leave' });
  await setEventCycle(base, id, 'Compassionate Leave', days, maxEvents, maxTotalDays);
  return id;
}

const apply = (e: Employee, leaveTypeId: string, startDate: string, endDate: string, eventDate?: string) =>
  requestLeave(e.ctx, { employmentId: e.employmentId, leaveTypeId, startDate, endDate, today: startDate, ...(eventDate ? { eventDate } : {}) });

const approve = (leaveRequestId: string, base: Base = b) => decideLeave(adminCtx(base), { leaveRequestId, decision: 'approved' });

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (error: unknown) => error,
  );
}

async function quotaRefusal(promise: Promise<unknown>) {
  const error = await refusal(promise);
  expect(error).toBeInstanceOf(EventLeaveQuotaExceededError);
  return error as EventLeaveQuotaExceededError;
}

/** The type's ledger for the employment: what the type's balance column would read. */
async function ledgerNet(employmentId: string, leaveTypeId: string): Promise<number> {
  const [row] = await owner.db
    .select({ net: sql<string>`coalesce(sum(${schema.leaveLedger.days}), 0)` })
    .from(schema.leaveLedger)
    .where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, leaveTypeId)));
  return Number(row.net);
}

async function ledgerRows(employmentId: string, leaveTypeId: string) {
  const rows = await owner.db
    .select({ entryType: schema.leaveLedger.entryType, days: schema.leaveLedger.days, reason: schema.leaveLedger.reason })
    .from(schema.leaveLedger)
    .where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, leaveTypeId)));
  // Rows of one transaction share created_at, so they are ordered here by kind (as text) and amount.
  return rows
    .map((r) => ({ entryType: String(r.entryType), days: Number(r.days), reason: r.reason }))
    .sort((x, y) => (x.entryType === y.entryType ? x.days - y.days : x.entryType < y.entryType ? -1 : 1));
}

async function storedType(id: string) {
  const [row] = await owner.db
    .select({
      name: schema.leaveType.name,
      cycle: schema.leaveType.yearCycleOverride,
      perEvent: schema.leaveType.eventDaysPerEvent,
      maxEvents: schema.leaveType.eventMaxEvents,
      maxTotal: schema.leaveType.eventMaxTotalDays,
    })
    .from(schema.leaveType)
    .where(eq(schema.leaveType.id, id));
  return row;
}

async function storedEventDate(leaveRequestId: string) {
  const [row] = await owner.db.select({ eventDate: schema.leaveRequest.eventDate }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, leaveRequestId));
  return row.eventDate;
}

function pgText(e: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let cur: unknown = e;
  while (cur && typeof cur === 'object' && !seen.has(cur)) {
    seen.add(cur);
    const rec = cur as Record<string, unknown>;
    for (const k of ['message', 'detail', 'constraint_name']) if (typeof rec[k] === 'string') parts.push(rec[k] as string);
    cur = rec.cause;
  }
  return parts.join(' | ');
}

describe('2e1666ba Part 3 · HR saves the cycle under the leave-type settings writer', () => {
  it('stores the value and its three numbers, lists them, and any other cycle clears them', async () => {
    const id = await compassionate(b, 2.5, 4, 10);
    expect(await storedType(id)).toEqual({ name: 'Compassionate Leave', cycle: 'event', perEvent: '2.50', maxEvents: 4, maxTotal: '10.00' });
    const listed = (await listLeaveTypes(adminCtx(b))).find((t) => t.id === id)!;
    expect([listed.yearCycleOverride, listed.eventDaysPerEvent, listed.eventMaxEvents, listed.eventMaxTotalDays]).toEqual(['event', '2.50', 4, '10.00']);

    // An unrelated save (no cycle key) keeps them.
    await updateLeaveType(adminCtx(b), { id, name: 'Compassionate Leave' });
    expect((await storedType(id)).perEvent).toBe('2.50');

    await updateLeaveType(adminCtx(b), { id, name: 'Compassionate Leave', yearCycleOverride: 'c2c' });
    expect(await storedType(id)).toEqual({ name: 'Compassionate Leave', cycle: 'c2c', perEvent: null, maxEvents: null, maxTotal: null });
  });

  it.each([
    [null, null, null, /Days per event/],
    [0, null, null, /Days per event/],
    [1.25, null, null, /half days/],
    [400, null, null, /at most 366/],
    [2, 0, null, /Maximum events/],
    [2, 1.5, null, /Maximum events/],
    [2, null, 0, /Maximum days over service/],
  ])('refuses days per event %s, maximum events %s, maximum days %s', async (days, maxEvents, maxTotal, message) => {
    const id = await leaveType(b, { name: 'Compassionate Leave' });
    const error = await refusal(
      updateLeaveType(adminCtx(b), { id, name: 'Compassionate Leave', yearCycleOverride: 'event', eventDaysPerEvent: days, eventMaxEvents: maxEvents, eventMaxTotalDays: maxTotal }),
    );
    expect(error).toBeInstanceOf(LeaveTypeRuleError);
    expect(String((error as Error).message)).toMatch(message);
    expect((await storedType(id)).cycle).toBeNull();
  });

  it('refuses a balance shared either way with an event-cycle type', async () => {
    const event = await compassionate();
    const borrower = await leaveType(b, { name: 'Borrower' });
    expect(String(await refusal(updateLeaveType(adminCtx(b), { id: borrower, name: 'Borrower', balanceSourceTypeId: event })))).toMatch(/given per event/);

    const lender = await leaveType(b, { name: 'Lender' });
    await updateLeaveType(adminCtx(b), { id: borrower, name: 'Borrower', balanceSourceTypeId: lender });
    const error = await refusal(setEventCycle(b, lender, 'Lender', 2));
    expect(error).toBeInstanceOf(LeaveTypeRuleError);
    expect(String((error as Error).message)).toMatch(/Borrower deducts from Lender/);
    expect((await storedType(lender)).cycle).toBeNull();
  });
});

describe('2e1666ba Part 3 · Annual, Maternity and Paternity keep their statutory rules', () => {
  it.each([
    ['Annual Leave by its seeded code', async () => ({ id: b.annualLeaveTypeId, name: 'Annual Leave' })],
    ['Maternity Leave by its role', async () => ({ id: await leaveType(b, { code: 'MTL', name: 'Maternity Leave', role: 'maternity' }), name: 'Maternity Leave' })],
    ['Paternity Leave by its role', async () => ({ id: await leaveType(b, { code: 'PTL', name: 'Paternity Leave', role: 'paternity' }), name: 'Paternity Leave' })],
    ['Maternity Leave by its seeded code', async () => ({ id: await leaveType(b, { code: 'MATERNITY', name: 'Maternity (unclassified)' }), name: 'Maternity (unclassified)' })],
  ])('%s: the service refuses the cycle with the reason, and nothing is stored', async (_label, make) => {
    const { id, name } = await make();
    const error = await refusal(setEventCycle(b, id, name, 3));
    expect(error).toBeInstanceOf(LeaveTypeRuleError);
    expect(String((error as Error).message)).toMatch(/not available for Annual Leave, Maternity Leave or Paternity Leave/);
    expect(await storedType(id)).toMatchObject({ cycle: null, perEvent: null });
  });

  it('the database refuses it too, and refuses an event row without days per event', async () => {
    const statutory = await refusal(
      owner.db.update(schema.leaveType).set({ yearCycleOverride: 'event', eventDaysPerEvent: '3' }).where(eq(schema.leaveType.id, b.annualLeaveTypeId)),
    );
    expect(pgText(statutory)).toMatch(/leave_type_event_quota_statutory_check/);
    const other = await leaveType(b, { name: 'Other' });
    const missing = await refusal(owner.db.update(schema.leaveType).set({ yearCycleOverride: 'event' }).where(eq(schema.leaveType.id, other)));
    expect(pgText(missing)).toMatch(/leave_type_event_quota_check/);
  });

  it('an event date sent with an Annual Leave application is ignored: the request stores none and no quota row is written', async () => {
    const e = await hire();
    const { leaveRequestId } = await apply(e, b.annualLeaveTypeId, '2026-06-02', '2026-06-03', '2026-05-30');
    expect(await storedEventDate(leaveRequestId)).toBeNull();
    expect((await ledgerRows(e.employmentId, b.annualLeaveTypeId)).filter((r) => r.reason?.startsWith(EVENT_QUOTA_REASON))).toEqual([]);
  });
});

describe('2e1666ba Part 3 · the quota, application by application', () => {
  it('per event: one event shares its days across applications; the ledger records the leave and nets to 0', async () => {
    const e = await hire();
    const type = await marriage(b, 3, 1);
    const first = await apply(e, type, '2026-06-01', '2026-06-02', '2026-05-30');
    expect(await storedEventDate(first.leaveRequestId)).toBe('2026-05-30');
    await approve(first.leaveRequestId);
    expect(await ledgerRows(e.employmentId, type)).toEqual([
      { entryType: 'adjustment', days: 2, reason: 'sys:event_quota:2026-05-30' },
      { entryType: 'debit', days: -2, reason: null },
    ]);
    expect(await ledgerNet(e.employmentId, type)).toBe(0);

    // 3 per event, 2 used: two more days for the same event are refused, naming the rule…
    const over = await quotaRefusal(apply(e, type, '2026-06-08', '2026-06-09', '2026-05-30'));
    expect(over.limit).toBe('per_event');
    expect(over.status).toMatchObject({ usedThisEvent: 2, available: 1 });
    // …and the one day left is not.
    const second = await apply(e, type, '2026-06-08', '2026-06-08', '2026-05-30');
    await approve(second.leaveRequestId);
    expect(await ledgerNet(e.employmentId, type)).toBe(0);

    const summary = await leaveTypeApplySummary(e.ctx, { employmentId: e.employmentId, leaveTypeId: type, eventDate: '2026-05-30' });
    expect(summary.eventQuota).toMatchObject({ usedThisEvent: 3, eventsUsed: 1, daysUsed: 3, available: 0 });
    expect(summary.available).toBe(0);
  });

  it('the event date is required for an event-cycle type', async () => {
    const e = await hire();
    const type = await compassionate();
    const error = await refusal(apply(e, type, '2026-06-01', '2026-06-01'));
    expect(error).toBeInstanceOf(EventDateRequiredError);
    expect(String(await refusal(apply(e, type, '2026-06-01', '2026-06-01', '2026-02-30')))).toMatch(/event/i);
  });

  it('maximum events: a second event is refused once the one allowed event is used', async () => {
    const e = await hire();
    const type = await marriage(b, 3, 1);
    await approve((await apply(e, type, '2026-06-01', '2026-06-01', '2026-05-30')).leaveRequestId);
    const error = await quotaRefusal(apply(e, type, '2027-03-01', '2027-03-01', '2027-02-27'));
    expect(error.limit).toBe('max_events');
    expect(error.status).toMatchObject({ eventsUsed: 1, isNewEvent: true, available: 0 });
  });

  it('maximum days over service: 3 over service, 2 per event — the second event gets 1', async () => {
    const e = await hire();
    const type = await compassionate(b, 2, null, 3);
    await approve((await apply(e, type, '2026-03-02', '2026-03-03', '2026-03-01')).leaveRequestId);
    const error = await quotaRefusal(apply(e, type, '2026-08-17', '2026-08-18', '2026-08-15'));
    expect(error.limit).toBe('max_total_days');
    expect(error.status).toMatchObject({ daysUsed: 2, available: 1 });
    await approve((await apply(e, type, '2026-08-17', '2026-08-17', '2026-08-15')).leaveRequestId);
    expect(await ledgerNet(e.employmentId, type)).toBe(0);
    // Every allowance spent: nothing more for either event, nor for a new one.
    expect((await quotaRefusal(apply(e, type, '2026-09-01', '2026-09-01', '2026-08-31'))).limit).toBe('max_total_days');
  });

  it('a pending application holds its days, and its own cancellation or rejection gives them back', async () => {
    const e = await hire();
    const type = await compassionate(b, 2);
    const pending = await apply(e, type, '2026-06-01', '2026-06-02', '2026-05-31');
    expect((await quotaRefusal(apply(e, type, '2026-06-03', '2026-06-03', '2026-05-31'))).status).toMatchObject({ usedThisEvent: 2, available: 0 });

    await cancelOwnLeave(e.ctx, { leaveRequestId: pending.leaveRequestId });
    const again = await apply(e, type, '2026-06-01', '2026-06-02', '2026-05-31');
    await decideLeave(adminCtx(b), { leaveRequestId: again.leaveRequestId, decision: 'rejected', rejectReason: 'dates clash' });
    const third = await apply(e, type, '2026-06-01', '2026-06-02', '2026-05-31');
    await approve(third.leaveRequestId);
    expect(await ledgerNet(e.employmentId, type)).toBe(0);
  });

  it('cancelling approved leave restores the quota and leaves the ledger where it stood', async () => {
    const e = await hire();
    const type = await marriage(b, 3, 1);
    const taken = await apply(e, type, '2026-06-01', '2026-06-03', '2026-05-30');
    await approve(taken.leaveRequestId);
    expect((await quotaRefusal(apply(e, type, '2027-03-01', '2027-03-01', '2027-02-27'))).limit).toBe('max_events');

    const { restoredDays } = await adminCancelLeave(adminCtx(b), { leaveRequestId: taken.leaveRequestId, reason: 'wedding postponed' });
    expect(restoredDays).toBe(3);
    expect(await ledgerNet(e.employmentId, type)).toBe(0);
    const reasons = (await ledgerRows(e.employmentId, type)).filter((r) => r.entryType === 'adjustment');
    expect(reasons).toEqual([
      { entryType: 'adjustment', days: -3, reason: 'sys:event_quota:2026-05-30' },
      { entryType: 'adjustment', days: 3, reason: 'sys:event_quota:2026-05-30' },
    ]);

    // The one allowed event is free again, with its full 3 days.
    const rebooked = await apply(e, type, '2027-03-01', '2027-03-03', '2027-02-27');
    await approve(rebooked.leaveRequestId);
    expect(await ledgerNet(e.employmentId, type)).toBe(0);
  });

  it('approval re-checks the quota: a pending application HR has since out-limited is refused at approval', async () => {
    const e = await hire();
    const type = await compassionate(b, 2);
    const pending = await apply(e, type, '2026-06-01', '2026-06-02', '2026-05-31');
    await setEventCycle(b, type, 'Compassionate Leave', 1);
    const error = await quotaRefusal(approve(pending.leaveRequestId));
    expect(error.limit).toBe('per_event');
    expect(await ledgerRows(e.employmentId, type)).toEqual([]);
  });

  it('an edit is held to the same quota, its own days excluded', async () => {
    const e = await hire();
    const type = await compassionate(b, 2);
    const pending = await apply(e, type, '2026-06-01', '2026-06-01', '2026-05-31');
    await editLeaveRequest(e.ctx, { leaveRequestId: pending.leaveRequestId, leaveTypeId: type, startDate: '2026-06-01', endDate: '2026-06-02', today: '2026-06-01' });
    const error = await quotaRefusal(
      editLeaveRequest(e.ctx, { leaveRequestId: pending.leaveRequestId, leaveTypeId: type, startDate: '2026-06-01', endDate: '2026-06-03', today: '2026-06-01' }),
    );
    expect(error.status).toMatchObject({ usedThisEvent: 0, available: 2 });
    expect(await storedEventDate(pending.leaveRequestId)).toBe('2026-05-31');
  });

  it('the deduction preview reads the quota in place of the balance', async () => {
    const e = await hire();
    const type = await compassionate(b, 2, null, 3);
    await approve((await apply(e, type, '2026-03-02', '2026-03-03', '2026-03-01')).leaveRequestId);
    const preview = await previewLeaveDeduction(e.ctx, {
      employmentId: e.employmentId,
      leaveTypeId: type,
      startDate: '2026-08-17',
      endDate: '2026-08-17',
      eventDate: '2026-08-15',
    });
    expect(preview.eventQuota).toMatchObject({ isNewEvent: true, daysUsed: 2, available: 1, limitedBy: 'max_total_days' });
    expect(preview.balanceAvailable).toBe(1);
  });
});

describe('2e1666ba Part 3 · nothing grants an event-cycle type by the year', () => {
  it('the hire grant and Open Leave Year skip it, while the same table grants an ordinary type', async () => {
    const ordinary = await leaveType(b, { name: 'Ordinary Leave' });
    const event = await leaveType(b, { code: 'EVENTX', name: 'Event Leave' });
    await seedEntitlement(adminCtx(b), { leaveTypeId: ordinary, annualDays: 3, validFrom: '2020-01-01' });
    await seedEntitlement(adminCtx(b), { leaveTypeId: event, annualDays: 3, validFrom: '2020-01-01' });
    await setEventCycle(b, event, 'Event Leave', 3);

    const { employmentId } = await hireEmployee(adminCtx(b), {
      person: { fullName: 'Hire Grant', primaryEmail: `grant_${randomUUID().slice(0, 8)}@t.local` },
      companyId: b.companyId,
      departmentId: b.deptA,
      employmentType: 'full_time',
      hiredOn: '2025-01-01',
      grantLeaveTypes: [{ id: event, code: 'EVENTX' }],
    });
    expect(await ledgerRows(employmentId, event)).toEqual([]);

    await openLeaveYear(adminCtx(b), { year: 2026, leaveTypeIds: [ordinary, event] });
    expect(await ledgerNet(employmentId, ordinary)).toBeGreaterThan(0);
    expect(await ledgerRows(employmentId, event)).toEqual([]);
  });
});

describe('2e1666ba Part 3 · tenant isolation', () => {
  it("another tenant can neither change the type nor see the use, and its own employee's quota is its own", async () => {
    const e = await hire();
    const type = await marriage(b, 3, 1);
    await approve((await apply(e, type, '2026-06-01', '2026-06-02', '2026-05-30')).leaveRequestId);

    const b2 = await seedBase();
    await refusal(updateLeaveType(adminCtx(b2), { id: type, name: 'Hijacked', yearCycleOverride: 'event', eventDaysPerEvent: 99 }));
    expect(await storedType(type)).toEqual({ name: 'Marriage Leave', cycle: 'event', perEvent: '3.00', maxEvents: 1, maxTotal: null });
    expect((await listLeaveTypes(adminCtx(b2))).some((t) => t.id === type)).toBe(false);

    const config = eventQuotaConfig({ yearCycleOverride: 'event', eventDaysPerEvent: '3', eventMaxEvents: 1 })!;
    const ask = { employmentId: e.employmentId, leaveTypeId: type, eventDate: '2026-05-30' };
    expect(await withTenant(adminCtx(b), (tx) => readEventQuotaTx(tx, ask, config))).toMatchObject({ usedThisEvent: 2, eventsUsed: 1 });
    expect(await withTenant(adminCtx(b2), (tx) => readEventQuotaTx(tx, ask, config))).toMatchObject({ usedThisEvent: 0, eventsUsed: 0, daysUsed: 0 });

    // Tenant B's own Marriage Leave, same event date, starts with its full quota, and tenant A's use is untouched.
    const other = await hire(b2);
    const own = await marriage(b2, 3, 1);
    const ownRequest = await apply(other, own, '2026-06-01', '2026-06-03', '2026-05-30');
    await approve(ownRequest.leaveRequestId, b2);
    expect(await ledgerNet(other.employmentId, own)).toBe(0);
    expect(await withTenant(adminCtx(b), (tx) => readEventQuotaTx(tx, ask, config))).toMatchObject({ usedThisEvent: 2, eventsUsed: 1, daysUsed: 2 });
    const ownAsk = { employmentId: other.employmentId, leaveTypeId: own, eventDate: '2026-05-30' };
    expect(await withTenant(adminCtx(b2), (tx) => readEventQuotaTx(tx, ownAsk, config))).toMatchObject({ usedThisEvent: 3, eventsUsed: 1 });
    expect(await withTenant(adminCtx(b), (tx) => readEventQuotaTx(tx, ownAsk, config))).toMatchObject({ usedThisEvent: 0, eventsUsed: 0 });
  });
});

describe('2e1666ba Part 3 · read equivalence (SCALE rule 3)', () => {
  it('the batched summary equals the single summary per type, and the bundled own inputs equal the live reads', async () => {
    const e = await hire();
    const married = await marriage(b, 3, 1);
    const bereaved = await compassionate(b, 2, null, 3);
    await approve((await apply(e, married, '2026-06-01', '2026-06-02', '2026-05-30')).leaveRequestId);
    await apply(e, bereaved, '2026-07-01', '2026-07-01', '2026-06-30');
    const ordinary = await leaveType(b, { name: 'Ordinary Leave' });
    await owner.db.insert(schema.leaveLedger).values({
      tenantId: b.tenantId,
      employmentId: e.employmentId,
      leaveTypeId: ordinary,
      entryType: 'accrual',
      days: '10.00',
      effectiveOn: '2026-01-01',
    });
    await apply(e, ordinary, '2026-08-03', '2026-08-04');
    const ids = [married, bereaved, ordinary];

    const batch = await leaveTypeApplySummaries(e.ctx, e.employmentId, ids);
    for (const id of ids) {
      expect(batch.get(id), id).toEqual(await leaveTypeApplySummary(e.ctx, { employmentId: e.employmentId, leaveTypeId: id }));
    }
    // Hand-worked: Marriage — its one event used (2 of 3 days), a new event refused by the one-event limit;
    // Compassionate — 1 day pending of 3 over service; an ordinary type — 10 granted, 2 pending, unchanged arithmetic.
    expect(batch.get(married)).toMatchObject({ available: 0, eventQuota: { eventsUsed: 1, daysUsed: 2, limitedBy: 'max_events' } });
    expect(batch.get(bereaved)).toMatchObject({ available: 2, eventQuota: { eventsUsed: 1, daysUsed: 1, limitedBy: null } });
    expect(batch.get(ordinary)).toMatchObject({ balance: 10, pending: 2, available: 8 });
    expect(batch.get(ordinary)).not.toHaveProperty('eventQuota');

    const TODAY = todayInKualaLumpur();
    const [bundled, live] = await withTenant(
      e.ctx,
      async (tx) => {
        const inputs = await readOwnLeaveInputsTx(tx, e.employmentId, TODAY);
        return [await leaveTypeApplySummaries(e.ctx, e.employmentId, ids, tx, inputs), await leaveTypeApplySummaries(e.ctx, e.employmentId, ids, tx)];
      },
      { readOnlySnapshot: true },
    );
    expect(JSON.stringify([...bundled])).toBe(JSON.stringify([...live]));
    expect([...bundled]).toStrictEqual([...live]);
    expect([...live]).toEqual([...batch]);
  });
});
