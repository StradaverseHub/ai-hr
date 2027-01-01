/** Board faec69d3 — Leave Management › Leave Entitlement Overview, against the database.
 *
 *  - Same employee and date: every figure is Employee Balances' figure for that type (its own screen reader,
 *    `inquiryBalancePage`), and the ledger-derived ones equal the values worked out by hand from the fixture.
 *  - Which types get a row: eligible types (including one hidden from self-service and one archived with days);
 *    a type the employee is not eligible for gets no row, and is counted for the notice only when it holds days.
 *  - The year: current year as of today; a past year as at its year end, and an anniversary type at the end of its
 *    own cycle, as My Leave maps it; no future year offered; an invalid, future or unoffered year is the current year.
 *  - Refusal: the overview reads only the employee its snapshot admitted.
 * All names are invented; the HR date is fixed so the expected values are literal. */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { leaveInquirySnapshot } from '../core/leave-inquiry';
import { inquiryBalancePage } from '../app/leave/balance-rows/inquiry-data';
import { leaveEntitlementOverviewTx, type LeaveEntitlementOverview } from '../app/admin/leave-config/leave-management/overview-data';
import { parseInquiryQuery, InquiryQueryError } from '../lib/leave-inquiry-query';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const TODAY = '2026-06-15';
let b: Base, emp: string, other: string;
let annual: string, anniversary: string, hidden: string, archived: string, ineligible: string, ineligibleEmpty: string;

async function leaveType(name: string, extra: Partial<typeof schema.leaveType.$inferInsert> = {}) {
  const [row] = await owner.db.insert(schema.leaveType).values({
    tenantId: b.tenantId, code: `F${randomUUID().slice(0, 6).toUpperCase()}`, name, paid: true, counting: 'calendar_days',
    visibleToEmployee: true, employeeCanApply: true, ...extra,
  }).returning({ id: schema.leaveType.id });
  return row.id;
}
const ledger = (leaveTypeId: string, entryType: 'accrual' | 'debit' | 'adjustment', days: string, effectiveOn: string, employmentId = emp) =>
  owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId, leaveTypeId, entryType, days, effectiveOn });
async function hire(name: string, hiredOn: string) {
  const e = await hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `${randomUUID().slice(0, 8)}@overview.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn,
  });
  await owner.db.update(schema.person).set({ gender: 'male' }).where(eq(schema.person.id, e.personId));
  return e.employmentId;
}
/** The overview as the page reads it: inside the Leave Inquiry snapshot, after it admitted `?emp=`. */
const read = (rawYear?: string, employmentId = emp) => {
  // One session object: the snapshot admits the scope for THIS actor, and a read under another object is refused.
  const ctx = adminCtx(b);
  const q = parseInquiryQuery({ emp: employmentId, asOf: TODAY }, 'balances');
  return leaveInquirySnapshot(ctx, [b.companyId], q, (tx, scope) =>
    leaveEntitlementOverviewTx(tx, ctx, scope, q, { today: TODAY, rawYear, locale: 'en' }));
};
const byType = (o: LeaveEntitlementOverview) => new Map(o.rows.map((r) => [r.leaveTypeId, r]));

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  annual = b.annualLeaveTypeId;
  anniversary = await leaveType('Fictional Anniversary Leave', { yearCycleOverride: 'a2a' });
  hidden = await leaveType('Fictional Hidden Leave', { visibleToEmployee: false });
  archived = await leaveType('Fictional Retired Leave');
  ineligible = await leaveType('Fictional Female-only Leave', { eligibility: { gender: ['female'] } as never });
  ineligibleEmpty = await leaveType('Fictional Female-only Empty Leave', { eligibility: { gender: ['female'] } as never });
  emp = await hire('Fictional Hafiz', '2024-04-10');
  other = await hire('Fictional Other', '2024-04-10');
  // Annual (calendar): 2025 → +12 −3 (9.00 at 31 Dec 2025); 2026 → +14 −2 +1.50 (22.50 at 15 Jun 2026).
  await ledger(annual, 'accrual', '12', '2025-03-01');
  await ledger(annual, 'debit', '-3', '2025-07-01');
  await ledger(annual, 'accrual', '14', '2026-01-01');
  await ledger(annual, 'debit', '-2', '2026-02-10');
  await ledger(annual, 'adjustment', '1.5', '2026-03-01');
  // Anniversary (hire month April): +5 in the cycle 2025-04-01..2026-03-31, +6 in the current cycle.
  await ledger(anniversary, 'accrual', '5', '2025-05-01');
  await ledger(anniversary, 'accrual', '6', '2026-04-01');
  await ledger(hidden, 'accrual', '2', '2026-02-01');
  await ledger(archived, 'accrual', '4', '2026-02-01');
  await owner.db.update(schema.leaveType).set({ archivedAt: new Date('2026-03-01T00:00:00Z') }).where(eq(schema.leaveType.id, archived));
  await ledger(ineligible, 'accrual', '3', '2026-02-01');
  await ledger(annual, 'accrual', '30', '2026-01-01', other);
});

describe('faec69d3 Leave Entitlement Overview', () => {
  it('lists the types that apply, with Employee Balances\' figures for the same employee and date', async () => {
    const o = await read();
    expect(o).toMatchObject({ employmentId: emp, currentYear: 2026, selectedYear: 2026, asOf: TODAY });
    const rows = byType(o);
    for (const id of [annual, anniversary, hidden, archived]) expect(rows.has(id), id).toBe(true);
    expect(rows.has(ineligible)).toBe(false);
    expect(rows.has(ineligibleEmpty)).toBe(false);
    // Only the ineligible type that holds days is counted; the empty one is not.
    expect(o.ineligibleWithDays).toBe(1);
    // 6da9ffc4: the line under the table names it, with its days (0c66303a), from the same read.
    expect(o.ineligibleTypes).toEqual([{ name: 'Fictional Female-only Leave', balance: 3 }]);
    // Hand-worked from the ledger above (no pending requests, so Available = the ledger balance at the date).
    expect(rows.get(annual)!.available).toBe(22.5);
    expect(rows.get(annual)!.balance).toBe(22.5);
    expect(rows.get(hidden)!.available).toBe(2);
    expect(rows.get(archived)!.available).toBe(4);
    expect(rows.get(anniversary)!.available).toBe(11);
    // Employee Balances' own screen reader, same employee and date: identical figures, column by column.
    const q = parseInquiryQuery({ emp, asOf: TODAY, type: [annual, anniversary, hidden, archived] }, 'balances');
    const ctx = adminCtx(b);
    const screen = await leaveInquirySnapshot(ctx, [b.companyId], q, (tx, scope) => inquiryBalancePage(ctx, scope, q, 'en', q.pq, tx));
    expect(screen.rows).toHaveLength(4);
    const cols = ['fullEntitlement', 'ytdEntitled', 'broughtForward', 'forfeitedBf', 'adjustment', 'taken', 'pending', 'available', 'overutilized', 'balance', 'share', 'cycleStart', 'cycleEnd'] as const;
    for (const r of screen.rows) {
      const mine = rows.get(r.leaveTypeId)!;
      for (const c of cols) expect(mine[c], `${r.leaveType} ${c}`).toEqual(r[c]);
    }
  });

  it('offers the current year and earlier years with records, never a future year, and reads a past year at its end', async () => {
    const o = await read('2025');
    expect(o.years).toEqual([2026, 2025]);
    expect(o.selectedYear).toBe(2025);
    expect(o.asOf).toBe('2025-12-31');
    const rows = byType(o);
    // Calendar type: as at 31 December 2025 (12 − 3).
    expect(rows.get(annual)!.asOf).toBe('2025-12-31');
    expect(rows.get(annual)!.available).toBe(9);
    expect(rows.get(annual)!.taken).toBe(3);
    // Anniversary type: one cycle back from today's (2026-04-01..) is 2025-04-01..2026-03-31, read at its end.
    expect(rows.get(anniversary)!.asOf).toBe('2026-03-31');
    expect(rows.get(anniversary)!.available).toBe(5);
    expect(rows.has(ineligible)).toBe(false);
    for (const raw of ['2027', '2024', 'abc', '']) {
      const fallback = await read(raw);
      expect(fallback.selectedYear, raw).toBe(2026);
      expect(fallback.asOf, raw).toBe(TODAY);
    }
  });

  it('gives an employee with no earlier records the current year only', async () => {
    const o = await read(undefined, other);
    expect(o.years).toEqual([2026]);
    expect(byType(o).get(annual)!.available).toBe(30);
  });

  it('reads only the employee its snapshot admitted', async () => {
    const q = parseInquiryQuery({ emp, asOf: TODAY }, 'balances');
    const otherQuery = parseInquiryQuery({ emp: other, asOf: TODAY }, 'balances');
    const ctx = adminCtx(b);
    // The same actor and query reads (the control), another employee's query under that admission is refused.
    await expect(leaveInquirySnapshot(ctx, [b.companyId], q, (tx, scope) =>
      leaveEntitlementOverviewTx(tx, ctx, scope, q, { today: TODAY, rawYear: undefined, locale: 'en' }))).resolves.toMatchObject({ employmentId: emp });
    await expect(leaveInquirySnapshot(ctx, [b.companyId], q, (tx, scope) =>
      leaveEntitlementOverviewTx(tx, ctx, scope, otherQuery, { today: TODAY, rawYear: undefined, locale: 'en' }))).rejects.toBeInstanceOf(InquiryQueryError);
    // And not at all outside the administrator's companies: the snapshot refuses the selection itself.
    await expect(leaveInquirySnapshot(ctx, [], q, (tx, scope) =>
      leaveEntitlementOverviewTx(tx, ctx, scope, q, { today: TODAY, rawYear: undefined, locale: 'en' }))).rejects.toThrow();
  });
});
