/**
 * a4c7243d stage 3 — the Generate Entitlement results list's per-line figures, against a real database.
 *
 * The figures are the year-open engine's own values on a DRY RUN (the preview): the winning table, the service
 * years and tier it matched, the full-year days, the service days in the grant window, the carry allowance and
 * what carries, the maximum balance, the balance before, the calculated grant and the balance it leaves. A real
 * run never builds them, so the run items, the CSV and the event read exactly as before.
 *
 * Year 2025: a past year, so nothing depends on the day the suite runs.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { previewLeaveGeneration, runLeaveGeneration } from '../core/leave-generation';
import { previewResultRows } from '../lib/leave-generation-results';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';

let b: Base;

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});
afterAll(closeAll);

const YEAR = 2025;
const TABLE = 'AL tiers a4c7243d';

const hire = async (name: string, hiredOn: string) => {
  const { employmentId } = await hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `a4c_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn,
  });
  return employmentId;
};

const balanceOf = async (employmentId: string) => {
  const [r] = await owner.db
    .select({ n: sql<string>`coalesce(sum(${schema.leaveLedger.days}), 0)` })
    .from(schema.leaveLedger)
    .where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, b.annualLeaveTypeId)));
  return Number(r.n);
};

async function setUp() {
  await seedEntitlement(adminCtx(b), {
    leaveTypeId: b.annualLeaveTypeId,
    name: TABLE,
    validFrom: '2020-01-01',
    serviceBands: [
      { fromYears: 0, toYears: 2, days: 10 },
      { fromYears: 2, toYears: 5, days: 14 },
      { fromYears: 5, toYears: null, days: 18 },
    ],
  });
  // Carry forward on, capped at 5 days, on the leave type (the rule the engine reads today).
  await owner.db
    .update(schema.leaveType)
    .set({ carryForwardEnabled: true, carryForwardMax: '5' })
    .where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  const veteran = await hire('Mei Ling', '2021-03-15');
  // 8 days held going into 2025, so the 5-day allowance forfeits the rest.
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId,
    employmentId: veteran,
    leaveTypeId: b.annualLeaveTypeId,
    entryType: 'adjustment',
    days: '8.00',
    effectiveOn: '2024-06-01',
    reason: 'a4c7243d fixture',
  });
  const joiner = await hire('Farah', '2025-04-01');
  // The hire grant already opened the joiner's 2025; remove it so the year-open reaches them.
  await owner.db.delete(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, joiner));
  return { veteran, joiner };
}

const req = { year: YEAR, leaveTypeIds: [] as string[], targetMode: 'criteria' as const, criteria: {} };

describe('a4c7243d stage 3 · the preview carries the engine figures', () => {
  it('a 3-year employee: table, tier 2–5, 14 days, 365 service days, carry 5 of the balance, and the balance it leaves', async () => {
    const { veteran, joiner } = await setUp();
    const before = await balanceOf(veteran);
    expect(before).toBeGreaterThan(5);
    const res = await previewLeaveGeneration(adminCtx(b), { ...req, leaveTypeIds: [b.annualLeaveTypeId] });

    const line = res.lines.find((l) => l.employmentId === veteran)!;
    expect(line.outcome).toBe('granted');
    const f = line.figures!;
    expect(f).toMatchObject({
      entitlementTable: TABLE,
      serviceYears: 3,
      tier: { fromYears: 2, toYears: 5 },
      annualEntitlement: 14,
      eligibleServiceDays: 365,
      carryForwardDays: 5,
      carryForwardPercent: null,
      actualCarryForward: 5,
      maximumBalance: null,
      calculatedEntitlement: 14,
    });
    // The figures agree with the line's own stored numbers and with the ledger the engine read.
    expect(f.existingBalance).toBe(before);
    expect(f.actualCarryForward).toBe(line.carry);
    expect(line.forfeit).toBeCloseTo(before - 5, 2);
    expect(f.finalBalance).toBeCloseTo(before - line.forfeit + line.days, 2);
    expect(f.finalBalance).toBe(19);
    expect(f.warnings).toEqual(['carry_forfeited']);

    // The joiner: tier 0–2, 10 full-year days, service from 1 April (275 days), first-year proration warned.
    const j = res.lines.find((l) => l.employmentId === joiner)!;
    expect(j.figures).toMatchObject({ entitlementTable: TABLE, serviceYears: 0, tier: { fromYears: 0, toYears: 2 }, annualEntitlement: 10, eligibleServiceDays: 275, existingBalance: 0 });
    expect(j.figures!.calculatedEntitlement).toBe(j.days);
    expect(j.figures!.warnings).toContain('prorated_first_year');

    // The results list reads them per employee, one table row per leave type.
    const rows = previewResultRows(res);
    expect(rows.find((r) => r.employmentId === veteran)!.lines!.map((l) => [l.leaveTypeId, l.reason])).toEqual([[b.annualLeaveTypeId, null]]);
  });

  it('a maximum balance on the leave type caps the grant, and the line says so', async () => {
    const { veteran } = await setUp();
    await owner.db.update(schema.leaveType).set({ maxBalanceDays: '16' }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    const res = await previewLeaveGeneration(adminCtx(b), { ...req, leaveTypeIds: [b.annualLeaveTypeId] });
    const line = res.lines.find((l) => l.employmentId === veteran)!;
    // Carry 5 (under the cap), calculated 14, but only 11 fits under 16: the engine posts 11.
    expect(line.days).toBe(11);
    expect(line.figures).toMatchObject({ maximumBalance: 16, actualCarryForward: 5, calculatedEntitlement: 14, finalBalance: 16 });
    expect(line.figures!.warnings).toEqual(['carry_forfeited', 'max_balance_capped_grant']);
  });

  it('a real run builds no figures, and writes the same run items and balances as the preview said', async () => {
    const { veteran } = await setUp();
    const preview = await previewLeaveGeneration(adminCtx(b), { ...req, leaveTypeIds: [b.annualLeaveTypeId] });
    const run = await runLeaveGeneration(adminCtx(b), { ...req, leaveTypeIds: [b.annualLeaveTypeId] });
    expect(run.lines.every((l) => l.figures === undefined)).toBe(true);
    const items = await owner.db
      .select({ employmentId: schema.leaveGenerationRunItem.employmentId, outcome: schema.leaveGenerationRunItem.outcome, days: schema.leaveGenerationRunItem.days })
      .from(schema.leaveGenerationRunItem)
      .where(eq(schema.leaveGenerationRunItem.runId, run.runId!));
    const key = (x: { employmentId: string; outcome: string; days: number | string }) => `${x.employmentId}|${x.outcome}|${Number(x.days)}`;
    expect(items.map(key).sort()).toEqual(preview.lines.map(key).sort());
    // The balance the preview said the opening leaves is the balance the ledger holds after the run.
    expect(await balanceOf(veteran)).toBeCloseTo(preview.lines.find((l) => l.employmentId === veteran)!.figures!.finalBalance!, 2);
    // The event payload is unchanged in shape.
    const [ev] = await owner.db
      .select({ payload: schema.domainEvent.payload })
      .from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, run.runId!), eq(schema.domainEvent.eventType, 'leave-generation.run')));
    expect(JSON.stringify(ev.payload)).not.toContain('figures');
  });

  it('another tenant’s preview sees none of these figures', async () => {
    await setUp();
    const other = await seedBase();
    const res = await previewLeaveGeneration(adminCtx(other), { ...req, leaveTypeIds: [other.annualLeaveTypeId] });
    expect(res.lines.some((l) => l.figures?.entitlementTable === TABLE)).toBe(false);
  });
});
