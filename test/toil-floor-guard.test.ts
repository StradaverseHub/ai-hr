/**
 * Phase-B #14 (audit #14) — TOIL OT-floor guard + safer First-Schedule default (ADR-0033 addendum, 2026-06-28).
 *
 * Three statutory-floor invariants for First-Schedule (≤ RM4,000) employees:
 *  1. Accrual is BLOCKED without an explicit per-election consent flag, even when the company toggle is ON
 *     (the toggle alone must not be a blanket default). > RM4,000 employees are unaffected.
 *  2. Convert-to-pay reconciles to the EXACT s.60(3)/s.60D(3) cash for the worked day-type (reusing the
 *     localization overtimePay math), NOT a generic daysCredited × ORP — so a full rest day converts to exactly
 *     1 day's ORP per s.60(3)(b) whatever the conversion table credited for it.
 *  3. (until cc6006e7) premium_equivalent banking for a First-Schedule employee surfaced a warning (the banked credit may
 *     not reproduce the exact statutory cash) without hard-blocking the consent-gated election.
 *
 * ADR-0077 slice 3: the whole-module gate is the per-tenant `toil` ENTITLEMENT ROW, not the TOIL_ENABLED
 * deployment flag. Nothing in this file TESTS that gate — every invariant above is a statutory-floor rule
 * that lives BEHIND it — so the module is simply granted for the tenant in `beforeEach`, which is exactly
 * what the old `TOIL_ENABLED = 'true'` env write meant here. The gate itself (a missing row ⇒
 * ToilDisabledError) is covered by test/toil.test.ts.
 *
 * The gated entry points (`accrueToil`, `runToilExpiry`) are driven through `entitledCtx` — a REAL
 * snapshot resolved from this tenant's rows. `adminCtx` derives its snapshot from
 * `legacyEnabledModulesIn(process.env)`, and `toil` is not in that parity set, so an adminCtx can never
 * see the grant no matter what is written to the database. Un-gated setup calls (hire, compensation,
 * roster, attendance, `setToilPolicy`) are unaffected either way.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import {
  adminCtx,
  closeAll,
  entitledCtx,
  latestEventPayload,
  migrateTestDb,
  owner,
  resetDb,
  seedBase,
  setModule,
  type Base,
} from './harness';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { checkIn, checkOut } from '../core/attendance';
import { setRestDay } from '../core/roster';
import { accrueToil, runToilExpiry, setToilPolicy, ToilNotEligibleError, type ToilPolicyInput } from '../core/toil';

let b: Base;
const REST_DAY = '2026-07-04';
// 00307068 — EXPIRY IS ANCHORED ON THE APPROVAL DATE NOW, not the worked date (core/toil.ts:441,
// addDays(approvedOnDate, policy.expiryDays)). A constant derived from REST_DAY therefore stops being
// "after expiry" the moment the accrual is approved on any other day, which is what broke these two tests
// when the anchor moved. Derived from the row instead, so the test states the RULE (expiry has passed)
// rather than an arithmetic that only held under the old anchor.
const AFTER_EXPIRY = '2026-10-15'; // still used by tests that never run the expiry sweep

/** The day after this accrual actually expires, read from the row — anchor-agnostic by construction. */
async function dayAfterExpiry(accrualId: string): Promise<string> {
  const [row] = await owner.db
    .select({ expiresOn: schema.toilAccrual.expiresOn })
    .from(schema.toilAccrual)
    .where(eq(schema.toilAccrual.id, accrualId));
  expect(row?.expiresOn, 'the accrual carries an expiry date').toBeTruthy();
  const d = new Date(`${row.expiresOn}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const uniqEmail = () => `tfg_${Math.random().toString(36).slice(2)}@t.local`;

const policy = (companyId: string, over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId,
  enabled: true,
  accrualBasis: 'hours_worked',
  expiryDays: 90,
  onExpiry: 'convert_to_pay',
  allowFirstScheduleEligible: false,
  autoAccrueOnApproval: false,
  carryForwardAtYearEnd: false,
  ...over,
});

/**
 * Hire at a basic wage and work a full rostered rest day ⇒ dayType rest_day, otMinutes 480.
 *
 * Returns an `entitledCtx` (slice 3): every caller goes on to call `accrueToil`, which is module-gated,
 * and the `toil` row granted in `beforeEach` is only visible through a real snapshot. Resolving it here
 * is safe because the grant happened before the test body ran — the snapshot is a point-in-time read.
 */
async function hireWithWorkedRestDay(basic: number) {
  const a = await entitledCtx(b);
  const e = await hireEmployee(a, {
    person: { fullName: 'Floor Guard', primaryEmail: uniqEmail() },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
  await setCompensation(a, { employmentId: e.employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  await setRestDay(a, { employmentId: e.employmentId, shiftDate: REST_DAY });
  await checkIn(a, { employmentId: e.employmentId, date: REST_DAY, time: '08:00:00' });
  await checkOut(a, { employmentId: e.employmentId, date: REST_DAY, time: '17:00:00' }); // 540 span − 60 break = 480 OT
  return { a, employmentId: e.employmentId };
}

async function replacementBalance(employmentId: string): Promise<number> {
  const [row] = await owner.db
    .select({ bal: sql<string>`coalesce(sum(${schema.leaveLedger.days}), 0)` })
    .from(schema.leaveLedger)
    .innerJoin(schema.leaveType, eq(schema.leaveType.id, schema.leaveLedger.leaveTypeId))
    .where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveType.code, 'REPLACEMENT')));
  return Number(row?.bal ?? 0);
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
  // ADR-0077 slice 3: TOIL is a per-tenant MODULE ENTITLEMENT, not a deployment flag. `toil` is absent
  // from LEGACY_ENABLED_MODULE_CODES, so seedBase seeds NO row for it and a missing row is DISABLED
  // (C7) — granting it here is precisely what the old `TOIL_ENABLED = 'true'` env write meant. No
  // afterEach counterpart is needed: resetDb() truncates tenant_module before every test, so OFF is the
  // baseline by construction rather than by teardown.
  await setModule(b.tenantId, 'toil', 'active');
});

describe('TOIL OT-floor guard — safer First-Schedule default (consent)', () => {
  it('blocks a First-Schedule accrual when the toggle is ON but no per-election consent is given', async () => {
    const { a, employmentId } = await hireWithWorkedRestDay(3000); // ≤ RM4,000 ⇒ First Schedule
    await setToilPolicy(a, policy(b.companyId, { allowFirstScheduleEligible: true }));
    // Toggle ON but NO firstScheduleConsent ⇒ still refused (the toggle alone is not a blanket default).
    await expect(accrueToil(a, { employmentId, workedDate: REST_DAY })).rejects.toBeInstanceOf(ToilNotEligibleError);
    expect(await replacementBalance(employmentId)).toBe(0);
  });

  it('allows a First-Schedule accrual when the toggle is ON AND per-election consent is given', async () => {
    const { a, employmentId } = await hireWithWorkedRestDay(3000);
    await setToilPolicy(a, policy(b.companyId, { allowFirstScheduleEligible: true }));
    const r = await accrueToil(a, { employmentId, workedDate: REST_DAY, firstScheduleConsent: true });
    expect(r.daysCredited).toBe(1);
    expect(r.forcedConvertOnExpiry).toBe(true);
    expect(await replacementBalance(employmentId)).toBe(1);
  });

  it('consent flag is ignored for a non-First-Schedule (> RM4,000) employee — path unchanged, no consent needed', async () => {
    const { a, employmentId } = await hireWithWorkedRestDay(5000); // > RM4,000 ⇒ not First Schedule
    await setToilPolicy(a, policy(b.companyId));
    const r = await accrueToil(a, { employmentId, workedDate: REST_DAY }); // no consent param
    expect(r.daysCredited).toBe(1);
    expect(r.forcedConvertOnExpiry).toBe(false);
    expect(r.complianceWarning).toBeUndefined();
    expect(await replacementBalance(employmentId)).toBe(1);
  });
});

describe('TOIL OT-floor guard — exact-quantum convert-to-pay (s.60(3))', () => {
  it('a First-Schedule rest day banked under the premium basis converts to exactly 1 day ORP per s.60(3)(b)', async () => {
    // cc6006e7 plan point 8: the basis multiplies nothing any more, so this banks 1 day (it was 2). The statutory cash was never
    // read from the credit and is what it was: 1 day's ORP.
    const { a, employmentId } = await hireWithWorkedRestDay(3000);
    await setToilPolicy(a, policy(b.companyId, { allowFirstScheduleEligible: true, accrualBasis: 'premium_equivalent' }));
    const acc = await accrueToil(a, { employmentId, workedDate: REST_DAY, firstScheduleConsent: true });
    expect(acc.daysCredited).toBe(1);
    expect(await replacementBalance(employmentId)).toBe(1);

    // `runToilExpiry` is module-gated: entitledCtx, not adminCtx, is what carries this tenant's `toil` row.
    const r = await runToilExpiry(await entitledCtx(b), { today: await dayAfterExpiry(acc.accrualId) });
    expect(r.converted).toBe(1);
    // Exact s.60(3)(b): a full normal-hours rest day = 1 day's ORP = 3000/26 = 115.38.
    expect(r.convertedAmount).toBe(115.38);

    const payload = await latestEventPayload(b.tenantId, acc.accrualId, 'toil.converted');
    expect(payload?.amountOwed).toBe(115.38);
    expect(payload?.valuationBasis).toBe('statutory_exact'); // reconciled to s.60(3)/s.60D(3), not generic ORP×days
  });

  it('…and it is worked out from the full overtime, not from the shorter time the table was read at', async () => {
    // Break and grace come off before the table is read (cc6006e7), and must not come off statutory pay.
    const { a, employmentId } = await hireWithWorkedRestDay(3000);
    await setToilPolicy(a, policy(b.companyId, { allowFirstScheduleEligible: true, extendedBreakMinutes: 60, extendedGraceMinutes: 60 }));
    const acc = await accrueToil(a, { employmentId, workedDate: REST_DAY, firstScheduleConsent: true });
    expect(acc.daysCredited, '480 less 120 is past half a day and short of a whole one').toBe(0.5);
    const [credit] = await owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.id, acc.accrualId));
    expect(credit).toMatchObject({ otMinutes: 480, conversionMinutes: 360, conversionFromMinutes: 240 });
    const r = await runToilExpiry(await entitledCtx(b), { today: await dayAfterExpiry(acc.accrualId) });
    expect(r).toMatchObject({ converted: 1, convertedDays: 0.5, convertedAmount: 115.38 });
  });

  it('a > RM4,000 employee still converts at the generic ORP × banked-days basis (path unchanged)', async () => {
    const { a, employmentId } = await hireWithWorkedRestDay(5000); // not First Schedule
    await setToilPolicy(a, policy(b.companyId, { accrualBasis: 'premium_equivalent', onExpiry: 'convert_to_pay' }));
    const acc = await accrueToil(a, { employmentId, workedDate: REST_DAY });
    expect(acc.daysCredited).toBe(1); // cc6006e7: the table gives 1.00, whatever the basis (it was 2.0)

    const r = await runToilExpiry(await entitledCtx(b), { today: await dayAfterExpiry(acc.accrualId) });
    expect(r.converted).toBe(1);
    // Generic basis: 1 banked day × (5000/26) = 192.31 (contractual, no statutory floor applies).
    expect(r.convertedAmount).toBe(192.31);

    const payload = await latestEventPayload(b.tenantId, acc.accrualId, 'toil.converted');
    expect(payload?.valuationBasis).toBe('generic_orp');
  });
});

describe('TOIL OT-floor guard — the premium basis is evidence only (cc6006e7 plan point 8)', () => {
  // It used to multiply the credit and to warn that the result may not match the statutory amount. Nothing is multiplied, so
  // there is nothing to warn about; the basis is still recorded on the credit and its event.
  it('banks the same credit on both bases, records the basis, and says nothing about a premium', async () => {
    for (const accrualBasis of ['hours_worked', 'premium_equivalent'] as const) {
      const { a, employmentId } = await hireWithWorkedRestDay(3000);
      const saved = await setToilPolicy(a, policy(b.companyId, { allowFirstScheduleEligible: true, accrualBasis }));
      const r = await accrueToil(a, { employmentId, workedDate: REST_DAY, firstScheduleConsent: true });
      expect(r.daysCredited, accrualBasis).toBe(1);
      const payload = await latestEventPayload(b.tenantId, r.accrualId, 'toil.accrued');
      expect(payload).toMatchObject({ accrualBasis, daysCredited: 1 });
      for (const answer of [saved, r, payload]) expect(answer).not.toHaveProperty('premiumEquivalentWarning');
    }
  });
});
