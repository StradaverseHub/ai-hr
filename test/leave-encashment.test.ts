/**
 * Leave Encashment (ADR-0069) — leave-side freeze + calculate + expose. Covers: pure rounding; policy
 * on/off gating; the freeze itself (figures, event, idempotency, company scope); the DB trigger (post-freeze
 * writes blocked); the pre-check (requestLeave throws before the trigger); the four sweeps skipping a
 * frozen employment; pending-AL auto-reject at freeze time; unfreeze/adjust overrides + RLS; no-ANNUAL-type
 * failure isolation; the direct-termination bypass; and the payroll (leaverAdvisory) exposure.
 */
import { and, eq } from 'drizzle-orm';
import { lockLeaveDependenciesTx } from '../core/leave-dependency-lock';
import { todayInKualaLumpur } from '../lib/hr-date';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee, terminateEmployment } from '../core/org';
import { decideResignation, submitResignation } from '../core/offboarding';
import {
  adjustEncashment,
  computeEncashableDays,
  encashableDaysForEmployment,
  encashmentSnapshotForEmployment,
  LeaveBalanceFrozenError,
  setEncashmentPolicy,
  unfreezeEncashment,
} from '../core/leave-encashment';
import { accrueEarnedLeave, decideLeave, openLeaveYear, requestLeave } from '../core/leave';
import { createBatch, leaverAdvisory } from '../core/payroll';
import {
  adminCtx,
  closeAll,
  createAppUser,
  latestEventPayload,
  ledgerBalance,
  migrateTestDb,
  owner,
  resetDb,
  seedBase,
  seedEntitlement,
  type Base,
  harnessSnapshot,
} from './harness';

let b: Base;

async function hire(name = 'Employee') {
  const e = await hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `${name.toLowerCase()}_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
  return e.employmentId;
}

async function grantAnnual(employmentId: string, days: string, effectiveOn = '2026-01-01') {
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId,
    employmentId,
    leaveTypeId: b.annualLeaveTypeId,
    entryType: 'accrual',
    days,
    effectiveOn,
  });
}

async function enablePolicy(autoFreeze = true) {
  await setEncashmentPolicy(adminCtx(b), { companyId: b.companyId, enabled: true, autoFreeze });
}

async function resign(employmentId: string, lastWorkingDay: string) {
  // submitResignation requires ctx.personId + a real app_user id (RLS reads app.current_user_id()).
  const [emp] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, employmentId)).limit(1);
  const uE = await createAppUser(b.tenantId, emp!.personId, 'employee');
  const asEmployee: SessionContext = { tenantId: b.tenantId, userId: uE, roles: ['employee'], personId: emp!.personId, entitlements: harnessSnapshot(b.tenantId) };
  const res = await submitResignation(asEmployee, { employmentId, lastWorkingDay, today: '2026-07-03' });
  return res.requestId;
}

async function approveResignation(requestId: string) {
  return decideResignation(adminCtx(b), { requestId, decision: 'accepted' });
}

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

describe('ADR-0069 — pure rounding (computeEncashableDays)', () => {
  it('rounds half-up to whole days, clamped at 0', () => {
    expect(computeEncashableDays(-3)).toBe(0);
    expect(computeEncashableDays(0)).toBe(0);
    expect(computeEncashableDays(0.4)).toBe(0);
    expect(computeEncashableDays(0.5)).toBe(1);
    expect(computeEncashableDays(8.4)).toBe(8);
    expect(computeEncashableDays(8.5)).toBe(9);
    expect(computeEncashableDays(8.87)).toBe(9);
  });
});

describe('ADR-0069 — policy gating', () => {
  it('policy OFF (default): resignation approval does not freeze, ledger untouched', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10');
    const reqId = await resign(emp, '2026-08-01');
    await approveResignation(reqId);
    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    expect(snap).toBeNull();
    expect(await ledgerBalance(emp, b.annualLeaveTypeId)).toBe(10);
  });

  it('policy ON: freeze produces correct figures + event + one committed tx', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10.4');
    await enablePolicy();
    const reqId = await resign(emp, '2026-08-01');
    await approveResignation(reqId);

    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    expect(snap).not.toBeNull();
    expect(snap!.balanceDays).toBe(10.4);
    expect(snap!.encashableDays).toBe(10); // 10.4 -> floor(10.4+0.5)=10
    expect(snap!.status).toBe('frozen');
    expect(snap!.days).toBe(10);

    const payload = await latestEventPayload(b.tenantId, snap!.id, 'leave-encashment.frozen');
    expect(payload).toMatchObject({ balanceDays: 10.4, encashableDays: 10, resignationRequestId: reqId });
  });

  it('company scope: an employee of a non-enabled company is not frozen', async () => {
    // Second company, policy left off.
    const [c2] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Other Sdn Bhd' }).returning({ id: schema.company.id });
    const [d2] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c2.id, name: 'Ops2' }).returning({ id: schema.department.id });
    await enablePolicy(); // enabled only for b.companyId
    const e2 = await hireEmployee(adminCtx(b), {
      person: { fullName: 'Other', primaryEmail: `other_${randomUUID().slice(0, 8)}@t.local` },
      companyId: c2.id,
      departmentId: d2.id,
      employmentType: 'full_time',
      hiredOn: '2020-01-01',
    });
    await grantAnnual(e2.employmentId, '5');
    const reqId = await resign(e2.employmentId, '2026-08-01');
    await approveResignation(reqId);
    const snap = await encashmentSnapshotForEmployment(adminCtx(b), e2.employmentId);
    expect(snap).toBeNull();
  });

  it('once-only: freezing twice for the same resignation returns the same snapshot, no duplicate', async () => {
    const emp = await hire();
    await grantAnnual(emp, '6');
    await enablePolicy();
    const reqId = await resign(emp, '2026-08-01');
    await approveResignation(reqId);
    const snap1 = await encashmentSnapshotForEmployment(adminCtx(b), emp);

    // Directly re-invoke the freeze path via the same resignation — simulate a retry.
    const { freezeOnResignationApprovalTx } = await import('../core/leave-encashment');
    const [emprow] = await owner.db.select({ companyId: schema.employment.companyId }).from(schema.employment).where(eq(schema.employment.id, emp)).limit(1);
    await withTenant(adminCtx(b), (tx) =>
      freezeOnResignationApprovalTx(tx, adminCtx(b), { employmentId: emp, companyId: emprow!.companyId, resignationRequestId: reqId, asOf: '2026-07-03' }),
    );
    const rows = await owner.db.select().from(schema.leaveEncashmentSnapshot).where(eq(schema.leaveEncashmentSnapshot.resignationRequestId, reqId));
    expect(rows.length).toBe(1);
    expect(rows[0].id).toBe(snap1!.id);
  });

  it('negative balance clamps to 0', async () => {
    const emp = await hire();
    await grantAnnual(emp, '-2');
    await enablePolicy();
    const reqId = await resign(emp, '2026-08-01');
    await approveResignation(reqId);
    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    expect(snap!.balanceDays).toBe(-2);
    expect(snap!.encashableDays).toBe(0);
  });

  it('no ANNUAL type in tenant: resignation approval still succeeds, no snapshot (failure isolation)', async () => {
    // Archive the seeded ANNUAL type so annualLeaveTypeIdTx() finds no active one.
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date() }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    // An archived Annual Leave still answers when no active one does (annualLeaveTypeOf) — so the code goes too, to truly
    // have no Annual Leave type and exercise the no-op path.
    await owner.db.update(schema.leaveType).set({ code: 'NOT_ANNUAL' }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    const emp = await hire();
    await enablePolicy();
    const reqId = await resign(emp, '2026-08-01');
    await expect(approveResignation(reqId)).resolves.toBeTruthy();
    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    expect(snap).toBeNull();
  });
});

describe('ADR-0069 — pending AL + freeze enforcement', () => {
  it('pending AL at freeze time is auto-rejected with a system note + event; inbox not jammed', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10');
    await enablePolicy();
    // Submit a pending Annual Leave request BEFORE the resignation is approved.
    const leaveReq = await requestLeave(adminCtx(b), {
      employmentId: emp,
      leaveTypeId: b.annualLeaveTypeId,
      startDate: '2026-07-10',
      endDate: '2026-07-10',
    });
    const reqId = await resign(emp, '2026-08-01');
    await approveResignation(reqId);

    const [lr] = await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, leaveReq.leaveRequestId)).limit(1);
    expect(lr.status).toBe('rejected');
    const payload = await latestEventPayload(b.tenantId, leaveReq.leaveRequestId, 'leave-request.rejected');
    expect(payload).toMatchObject({ decision: 'rejected', auto: true });
  });

  it('post-freeze: a new AL requestLeave throws LeaveBalanceFrozenError; SICK still works', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10');
    await enablePolicy();
    const reqId = await resign(emp, '2026-08-01');
    await approveResignation(reqId);

    await expect(
      requestLeave(adminCtx(b), { employmentId: emp, leaveTypeId: b.annualLeaveTypeId, startDate: '2026-07-15', endDate: '2026-07-15' }),
    ).rejects.toThrow(LeaveBalanceFrozenError);

    // A non-ANNUAL type still works normally.
    const [sick] = await owner.db
      .insert(schema.leaveType)
      .values({ allowNegativeBalance: true, tenantId: b.tenantId, code: 'SICK', name: 'Sick Leave', paid: true, counting: 'calendar_days' })
      .returning({ id: schema.leaveType.id });
    await owner.db.insert(schema.leaveLedger).values({
      tenantId: b.tenantId, employmentId: emp, leaveTypeId: sick.id, entryType: 'accrual', days: '5', effectiveOn: '2026-01-01',
    });
    const sickReq = await requestLeave(adminCtx(b), { employmentId: emp, leaveTypeId: sick.id, startDate: '2026-07-16', endDate: '2026-07-16' });
    const decided = await decideLeave(adminCtx(b), { leaveRequestId: sickReq.leaveRequestId, decision: 'approved' });
    expect(decided.status).toBe('approved');
  });

  it('an admin-attempted ledger write for the frozen type is blocked by the DB trigger', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10');
    await enablePolicy();
    const reqId = await resign(emp, '2026-08-01');
    await approveResignation(reqId);

    let caught: unknown;
    try {
      await owner.db.insert(schema.leaveLedger).values({
        tenantId: b.tenantId, employmentId: emp, leaveTypeId: b.annualLeaveTypeId, entryType: 'adjustment', days: '1', effectiveOn: '2026-07-05',
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeTruthy();
    const causeMessage = (caught as { cause?: { message?: string } })?.cause?.message ?? (caught as Error).message;
    expect(causeMessage).toMatch(/LEAVE_BALANCE_FROZEN/);
  });
});

describe('ADR-0069 — sweeps skip a frozen employment', () => {
  it('accrueEarnedLeave skips a frozen employment, still runs for others', async () => {
    // Configure ANNUAL as an earned-method type so accrueEarnedLeave has something to do.
    // 6e9a126e RELEASE THREE — the two halves of the old `leave_policy.accrual` go to their two new homes:
    // the 12 days to an entitlement template's band (fa3f4ccb made the statutory floor advisory, so the
    // entitlement still has to be STATED — a missing figure now resolves to "no opinion", not to 8), and
    // the earning method to the leave TYPE, which is the only place `applyLeaveTypeRules` reads it from.
    await seedEntitlement(adminCtx(b), {
      leaveTypeId: b.annualLeaveTypeId,
      annualDays: 12,
      validFrom: '2020-01-01',
    });
    await owner.db
      .update(schema.leaveType)
      .set({ accrualMethod: 'earned_monthly' })
      .where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    const frozenEmp = await hire('Frozen');
    const otherEmp = await hire('Other');
    await grantAnnual(frozenEmp, '10');
    await enablePolicy();
    const reqId = await resign(frozenEmp, '2026-07-31');
    await approveResignation(reqId);

    const before = await ledgerBalance(frozenEmp, b.annualLeaveTypeId);
    await accrueEarnedLeave(adminCtx(b), { asOf: '2026-07-03' });
    const after = await ledgerBalance(frozenEmp, b.annualLeaveTypeId);
    expect(after).toBe(before); // frozen employment untouched

    // Other (unfrozen) employee should have accrued something.
    const otherBalance = await ledgerBalance(otherEmp, b.annualLeaveTypeId);
    expect(otherBalance).toBeGreaterThan(0);
  });

  it('openLeaveYear skips a frozen employment', async () => {
    const frozenEmp = await hire('FrozenOY');
    await grantAnnual(frozenEmp, '3', '2025-06-01');
    await enablePolicy();
    const reqId = await resign(frozenEmp, '2026-07-31');
    await approveResignation(reqId);
    const before = await ledgerBalance(frozenEmp, b.annualLeaveTypeId);
    // year 2026: hiredOn (2020-01-01) < yearStart and terminatedOn (2026-07-31) >= yearStart (2026-01-01),
    // so the frozen employment is still in scope for this sweep (and thus exercises the skip).
    const result = await openLeaveYear(adminCtx(b), { year: 2026 });
    expect(result.skipped).toBeGreaterThanOrEqual(1);
    const after = await ledgerBalance(frozenEmp, b.annualLeaveTypeId);
    expect(after).toBe(before);
  });
});

describe('ADR-0069 — overrides (unfreeze / adjust)', () => {
  it('unfreeze re-opens the ledger; adjust sets override + re-locks; events carry before/after', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10');
    await enablePolicy();
    const reqId = await resign(emp, '2026-08-01');
    await approveResignation(reqId);
    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);

    // Cannot write while frozen.
    await expect(
      owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: emp, leaveTypeId: b.annualLeaveTypeId, entryType: 'adjustment', days: '1', effectiveOn: '2026-07-05' }),
    ).rejects.toThrow();

    await unfreezeEncashment(adminCtx(b), { snapshotId: snap!.id, reason: 'Correcting a booked cancellation' });
    const unfrozenPayload = await latestEventPayload(b.tenantId, snap!.id, 'leave-encashment.unfrozen');
    expect(unfrozenPayload).toMatchObject({ reason: 'Correcting a booked cancellation' });

    // Now the ledger write succeeds.
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: emp, leaveTypeId: b.annualLeaveTypeId, entryType: 'adjustment', days: '2', effectiveOn: '2026-07-05' });

    const adjusted = await adjustEncashment(adminCtx(b), { snapshotId: snap!.id, overrideDays: 8.5, reason: 'HR correction after cancellation' });
    expect(adjusted.status).toBe('frozen');
    expect(adjusted.overrideDays).toBe(8.5);
    const adjustedPayload = await latestEventPayload(b.tenantId, snap!.id, 'leave-encashment.adjusted');
    expect(adjustedPayload).toMatchObject({ reason: 'HR correction after cancellation', after: { overrideDays: 8.5, status: 'frozen' } });

    // Re-locked: a further ledger write is blocked again.
    await expect(
      owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: emp, leaveTypeId: b.annualLeaveTypeId, entryType: 'adjustment', days: '1', effectiveOn: '2026-07-06' }),
    ).rejects.toThrow();

    const finalSnap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    expect(finalSnap!.days).toBe(8.5); // effective = override
  });

  it('unfreeze/adjust require a mandatory reason', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10');
    await enablePolicy();
    const reqId = await resign(emp, '2026-08-01');
    await approveResignation(reqId);
    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    await expect(unfreezeEncashment(adminCtx(b), { snapshotId: snap!.id, reason: '  ' })).rejects.toThrow();
    await expect(adjustEncashment(adminCtx(b), { snapshotId: snap!.id, overrideDays: 5, reason: '' })).rejects.toThrow();
  });

  it('non-admin ctx cannot write the policy (RLS)', async () => {
    const emp = await hire();
    const uE = await createAppUser(b.tenantId, (await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, emp)).limit(1))[0].personId, 'employee');
    const empCtx: SessionContext = { tenantId: b.tenantId, userId: uE, roles: ['employee'], entitlements: harnessSnapshot(b.tenantId) };
    await expect(setEncashmentPolicy(empCtx, { companyId: b.companyId, enabled: true, autoFreeze: true })).rejects.toThrow();
  });
});

describe('ADR-0069 — direct termination bypass', () => {
  it('a directly-typed termination creates no snapshot; leaverAdvisory shows live_balance', async () => {
    const emp = await hire();
    await grantAnnual(emp, '7');
    await enablePolicy();
    await terminateEmployment(adminCtx(b), { employmentId: emp, terminationDate: '2026-07-03', terminationType: 'voluntary' });
    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    expect(snap).toBeNull();
    const forPayroll = await withTenant(adminCtx(b), (tx) => encashableDaysForEmployment(tx, emp));
    expect(forPayroll).toBeNull();
  });
});

describe('ADR-0069 — payroll exposure (leaverAdvisory)', () => {
  it('a frozen snapshot wins over the live balance in leaverAdvisory suggested figure', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10');
    await enablePolicy();
    const reqId = await resign(emp, '2026-07-15');
    await approveResignation(reqId);

    await owner.db.insert(schema.compensation).values({
      tenantId: b.tenantId, employmentId: emp, basicSalary: '2600.00', validFrom: '2020-01-01',
    });
    const batch = await createBatch(adminCtx(b), { companyId: b.companyId, payPeriod: '2026-07' });

    const rows = await leaverAdvisory(adminCtx(b), batch.batchId);
    const row = rows.find((r) => r.employmentId === emp);
    expect(row).toBeTruthy();
    expect(row!.encashmentSource).toBe('frozen_snapshot');
    expect(row!.annualBalance).toBe(10); // the frozen/effective day-count
    expect(row!.suggested).toBeCloseTo((2600 / 26) * 10, 2);
  });

  it('no snapshot: leaverAdvisory falls back to the live balance unchanged', async () => {
    const emp = await hire();
    await grantAnnual(emp, '4');
    // policy left OFF
    const reqId = await resign(emp, '2026-07-15');
    await approveResignation(reqId);
    await owner.db.insert(schema.compensation).values({ tenantId: b.tenantId, employmentId: emp, basicSalary: '2600.00', validFrom: '2020-01-01' });
    const batch = await createBatch(adminCtx(b), { companyId: b.companyId, payPeriod: '2026-07' });
    const rows = await leaverAdvisory(adminCtx(b), batch.batchId);
    const row = rows.find((r) => r.employmentId === emp);
    expect(row!.encashmentSource).toBe('live_balance');
    expect(row!.annualBalance).toBe(4);
  });
});

describe('d5444f97 — Annual Leave is found by its role, not by the code ANNUAL', () => {
  const OLD_DAYS = 12;
  const LIVE_DAYS = 7;
  /** The tenant's shape after it recoded its Annual Leave: the seeded ANNUAL archived with an old balance on it, and the
   *  active type under another code, with the annual role. */
  async function recode(role: 'annual' | null) {
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date('2026-06-15T00:00:00Z'), role }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    const [al] = await owner.db.insert(schema.leaveType)
      .values({ tenantId: b.tenantId, code: 'AL', name: 'Annual Leave', role: 'annual', paid: true, allowNegativeBalance: true })
      .returning({ id: schema.leaveType.id });
    return al.id;
  }
  async function grant(employmentId: string, leaveTypeId: string, days: number) {
    await owner.db.insert(schema.leaveLedger).values({
      tenantId: b.tenantId, employmentId, leaveTypeId, entryType: 'accrual', days: String(days), effectiveOn: '2026-01-01',
    });
  }
  async function leaverRow(employmentId: string) {
    await owner.db.insert(schema.compensation).values({ tenantId: b.tenantId, employmentId, basicSalary: '2600.00', validFrom: '2020-01-01' });
    const batch = await createBatch(adminCtx(b), { companyId: b.companyId, payPeriod: '2026-07' });
    const rows = await leaverAdvisory(adminCtx(b), batch.batchId);
    expect(rows).toHaveLength(1);
    expect(rows[0].employmentId).toBe(employmentId);
    return rows[0];
  }

  // The archived row may carry the role too (migration 0387 classified the seeded code) or no role at all.
  it.each(['annual', null] as const)('ANNUAL archived (role %s), active Annual Leave coded AL: the list reads AL', async (oldRole) => {
    const emp = await hire();
    const alId = await recode(oldRole);
    await grant(emp, b.annualLeaveTypeId, OLD_DAYS);
    await grant(emp, alId, LIVE_DAYS);
    await approveResignation(await resign(emp, '2026-07-15'));
    expect(await leaverRow(emp)).toMatchObject({ encashmentSource: 'live_balance', annualBalance: LIVE_DAYS, basic: 2600, suggested: 700 });
  });

  it('the resignation freeze takes the same leave type, and closes that type for new and pending applications', async () => {
    const emp = await hire();
    const alId = await recode('annual');
    await grant(emp, b.annualLeaveTypeId, OLD_DAYS);
    await grant(emp, alId, LIVE_DAYS);
    await enablePolicy();
    const pending = await requestLeave(adminCtx(b), { employmentId: emp, leaveTypeId: alId, startDate: '2026-07-10', endDate: '2026-07-10' });
    await approveResignation(await resign(emp, '2026-07-15'));

    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    expect(snap).toMatchObject({ leaveTypeId: alId, balanceDays: LIVE_DAYS, days: LIVE_DAYS, status: 'frozen' });
    const [request] = await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, pending.leaveRequestId));
    expect(request.status).toBe('rejected');
    await expect(requestLeave(adminCtx(b), { employmentId: emp, leaveTypeId: alId, startDate: '2026-07-13', endDate: '2026-07-13' }))
      .rejects.toThrow(LeaveBalanceFrozenError);
    expect(await leaverRow(emp)).toMatchObject({ encashmentSource: 'frozen_snapshot', annualBalance: LIVE_DAYS, suggested: 700 });
  });

  it('a figure frozen earlier on the archived type stays locked until HR unfreezes it; then the active type answers', async () => {
    const emp = await hire();
    await grant(emp, b.annualLeaveTypeId, OLD_DAYS);
    await enablePolicy();
    await approveResignation(await resign(emp, '2026-07-15')); // frozen while ANNUAL was still the active type
    const alId = await recode('annual');
    await grant(emp, alId, LIVE_DAYS);
    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    expect(await leaverRow(emp)).toMatchObject({ encashmentSource: 'frozen_snapshot', annualBalance: OLD_DAYS, suggested: 1200 });

    await unfreezeEncashment(adminCtx(b), { snapshotId: snap!.id, reason: 'Frozen on the old leave type' });
    const [batch] = await owner.db.select({ id: schema.payrollBatch.id }).from(schema.payrollBatch).where(eq(schema.payrollBatch.tenantId, b.tenantId));
    expect((await leaverAdvisory(adminCtx(b), batch.id))[0]).toMatchObject({ encashmentSource: 'live_balance', annualBalance: LIVE_DAYS, suggested: 700 });
  });

  it('two frozen leave types for one employee: the latest frozen figure answers, as on the profile card', async () => {
    const emp = await hire();
    const alId = await recode('annual');
    await approveResignation(await resign(emp, '2026-07-15'));
    const [resignation] = await owner.db.select({ id: schema.resignationRequest.id }).from(schema.resignationRequest).where(eq(schema.resignationRequest.employmentId, emp));
    const frozen = (leaveTypeId: string, days: string, createdAt: string) => ({
      tenantId: b.tenantId, employmentId: emp, resignationRequestId: resignation.id, leaveTypeId,
      balanceDays: days, encashableDays: days, calculatedAsOf: '2026-07-03', status: 'frozen' as const, createdAt: new Date(createdAt),
    });
    // The later row is written first, so the answer cannot come from the order the rows were stored in.
    await owner.db.insert(schema.leaveEncashmentSnapshot).values(frozen(alId, '7.00', '2026-07-03T02:00:00Z'));
    await owner.db.insert(schema.leaveEncashmentSnapshot).values(frozen(b.annualLeaveTypeId, '12.00', '2026-07-03T01:00:00Z'));
    const payroll = await withTenant(adminCtx(b), (tx) => encashableDaysForEmployment(tx, emp));
    expect(payroll).toMatchObject({ leaveTypeId: alId, days: 7 });
    expect((await encashmentSnapshotForEmployment(adminCtx(b), emp))!.leaveTypeId).toBe(alId);
  });

  it('no active Annual Leave: the archived one still answers, as before', async () => {
    const emp = await hire();
    await grant(emp, b.annualLeaveTypeId, OLD_DAYS);
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date('2026-06-15T00:00:00Z') }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    await approveResignation(await resign(emp, '2026-07-15'));
    expect(await leaverRow(emp)).toMatchObject({ annualBalance: OLD_DAYS, suggested: 1200 });
  });

  it('a type coded ANNUAL that is recorded as another kind of leave is not Annual Leave', async () => {
    const emp = await hire();
    await owner.db.update(schema.leaveType).set({ role: 'sick' }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    await grant(emp, b.annualLeaveTypeId, OLD_DAYS);
    await approveResignation(await resign(emp, '2026-07-15'));
    expect(await leaverRow(emp)).toMatchObject({ annualBalance: 0, suggested: 0 });
  });
});

describe('ADR-0069 — RLS smoke', () => {
  it('employee session CAN read own snapshot, CANNOT write it', async () => {
    const emp = await hire();
    await grantAnnual(emp, '6');
    await enablePolicy();
    const reqId = await resign(emp, '2026-08-01');
    await approveResignation(reqId);
    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);

    const [empRow] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, emp)).limit(1);
    const uE = await createAppUser(b.tenantId, empRow!.personId, 'employee');
    const empCtx: SessionContext = { tenantId: b.tenantId, userId: uE, roles: ['employee'], personId: empRow!.personId, entitlements: harnessSnapshot(b.tenantId) };

    const seen = await withTenant(empCtx, (tx) => tx.select().from(schema.leaveEncashmentSnapshot).where(eq(schema.leaveEncashmentSnapshot.id, snap!.id)));
    expect(seen.length).toBe(1);

    await expect(
      withTenant(empCtx, (tx) =>
        tx.update(schema.leaveEncashmentSnapshot).set({ overrideReason: 'self-edit attempt' }).where(eq(schema.leaveEncashmentSnapshot.id, snap!.id)),
      ),
    ).rejects.toThrow();
  });
});


describe('participating encashment override ownership — authored, unrun acceptance', () => {
  it.each(['unfreeze-employment', 'unfreeze-row', 'adjust-employment', 'adjust-row', 'policy-employment'] as const)('%s refuses contention without snapshot/event effects, then succeeds', async mode => {
    const ctx = adminCtx(b), employeeId = await hire('FictionalEncashmentOwnership');
    const today = todayInKualaLumpur(), lastDay = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
    await grantAnnual(employeeId, '5', `${today.slice(0, 4)}-01-01`); await enablePolicy();
    const [employee] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment)
      .where(eq(schema.employment.id, employeeId));
    const userId = await createAppUser(b.tenantId, employee.personId, 'employee');
    const asEmployee: SessionContext = { tenantId: b.tenantId, userId, roles: ['employee'],
      personId: employee.personId, entitlements: harnessSnapshot(b.tenantId) };
    const requested = await submitResignation(asEmployee, { employmentId: employeeId, lastWorkingDay: lastDay });
    await approveResignation(requested.requestId);
    const snap = await encashmentSnapshotForEmployment(ctx, employeeId);
    expect(snap).not.toBeNull();
    const snapshotId = snap!.id;
    const mutate = () => mode.startsWith('policy')
      ? setEncashmentPolicy(ctx, { companyId: b.companyId, enabled: false, autoFreeze: false })
      : mode.startsWith('unfreeze')
      ? unfreezeEncashment(ctx, { snapshotId, reason: 'Fictional source correction' })
      : adjustEncashment(ctx, { snapshotId, overrideDays: 3.5, reason: 'Fictional source correction' });
    const state = async () => ({
      policies: await owner.db.select().from(schema.leaveEncashmentPolicy)
        .where(eq(schema.leaveEncashmentPolicy.companyId, b.companyId)),
      snapshots: await owner.db.select().from(schema.leaveEncashmentSnapshot)
        .where(eq(schema.leaveEncashmentSnapshot.id, snapshotId)),
      events: await owner.db.select({ id: schema.domainEvent.id }).from(schema.domainEvent)
        .where(eq(schema.domainEvent.tenantId, b.tenantId))
        .orderBy(schema.domainEvent.id),
    });
    const before = await state();
    let ready!: () => void, failed!: (error: unknown) => void, release!: () => void;
    const started = new Promise<void>((yes, no) => { ready = yes; failed = no; });
    const finish = new Promise<void>(yes => { release = yes; });
    const watchdog = setTimeout(() => { failed(new Error('owned encashment handshake timed out')); release(); }, 10_000);
    const holder = withTenant(ctx, async tx => {
      if (mode.endsWith('employment')) await lockLeaveDependenciesTx(tx, b.tenantId, [employeeId]);
      else {
        const held = await tx.select({ id: schema.leaveEncashmentSnapshot.id }).from(schema.leaveEncashmentSnapshot)
          .where(eq(schema.leaveEncashmentSnapshot.id, snapshotId)).for('update');
        expect(held).toHaveLength(1);
      }
      ready(); await finish;
    });
    void holder.catch(failed);
    try {
      await started;
      await expect(mutate()).rejects.toThrow(mode.endsWith('employment') ? 'Leave source is unavailable' : 'That encashment snapshot is busy');
      expect(await state()).toEqual(before);
    } finally { release(); clearTimeout(watchdog); await holder; }
    await mutate();
    const after = await state();
    expect(after.snapshots).toHaveLength(1);
    expect(after.snapshots[0].status).toBe(mode.startsWith('unfreeze') ? 'unfrozen' : 'frozen');
    if (mode.startsWith('adjust')) expect(Number(after.snapshots[0].overrideDays)).toBe(3.5);
    if (mode.startsWith('policy')) {
      expect(after.policies).toHaveLength(1); expect(after.policies[0].enabled).toBe(false); expect(after.policies[0].autoFreeze).toBe(false);
    }
    expect(after.events).toHaveLength(before.events.length + 1);
  });
});


describe('participating resignation acceptance and freeze — authored, unrun acceptance', () => {
  it.each(['employee-interval', 'request-row'] as const)('refuses a held %s without termination/freeze effects, then accepts once', async heldKind => {
    const ctx = adminCtx(b), employeeId = await hire('FictionalResignationOwnership');
    const today = todayInKualaLumpur(), lastDay = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
    await grantAnnual(employeeId, '5', `${today.slice(0, 4)}-01-01`); await enablePolicy();
    const [employee] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment)
      .where(eq(schema.employment.id, employeeId));
    const userId = await createAppUser(b.tenantId, employee.personId, 'employee');
    const asEmployee: SessionContext = { tenantId: b.tenantId, userId, roles: ['employee'],
      personId: employee.personId, entitlements: harnessSnapshot(b.tenantId) };
    const requested = await submitResignation(asEmployee, { employmentId: employeeId, lastWorkingDay: lastDay });
    const state = async () => ({
      employment: await owner.db.select().from(schema.employment).where(eq(schema.employment.id, employeeId)),
      assignments: await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId, employeeId)).orderBy(schema.assignment.id),
      requests: await owner.db.select().from(schema.resignationRequest).where(eq(schema.resignationRequest.id, requested.requestId)),
      snapshots: await owner.db.select().from(schema.leaveEncashmentSnapshot).where(eq(schema.leaveEncashmentSnapshot.employmentId, employeeId)).orderBy(schema.leaveEncashmentSnapshot.id),
      events: await owner.db.select({ id: schema.domainEvent.id }).from(schema.domainEvent).where(eq(schema.domainEvent.tenantId, b.tenantId)).orderBy(schema.domainEvent.id),
    });
    const before = await state();
    expect(before.requests[0].status).toBe('pending'); expect(before.employment[0].terminatedOn).toBeNull();
    expect(before.snapshots).toHaveLength(0);
    let ready!: () => void, failed!: (error: unknown) => void, release!: () => void;
    const started = new Promise<void>((yes, no) => { ready = yes; failed = no; });
    const finish = new Promise<void>(yes => { release = yes; });
    const watchdog = setTimeout(() => { failed(new Error('owned resignation handshake timed out')); release(); }, 10_000);
    const holder = withTenant(ctx, async tx => {
      if (heldKind === 'employee-interval') await lockLeaveDependenciesTx(tx, b.tenantId, [employeeId]);
      else {
        const held = await tx.select({ id: schema.resignationRequest.id }).from(schema.resignationRequest)
          .where(eq(schema.resignationRequest.id, requested.requestId)).for('update');
        expect(held).toHaveLength(1);
      }
      ready(); await finish;
    });
    void holder.catch(failed);
    try {
      await started;
      await expect(approveResignation(requested.requestId)).rejects.toThrow(heldKind === 'employee-interval'
        ? 'Leave source is unavailable' : 'That resignation is busy');
      expect(await state()).toEqual(before);
    } finally { release(); clearTimeout(watchdog); await holder; }
    await approveResignation(requested.requestId);
    const accepted = await state();
    expect(accepted.requests[0].status).toBe('accepted'); expect(accepted.employment[0].terminatedOn).toBe(lastDay);
    expect(accepted.snapshots).toHaveLength(1); expect(Number(accepted.snapshots[0].balanceDays)).toBe(5);
    expect(accepted.snapshots[0].status).toBe('frozen');
    await expect(approveResignation(requested.requestId)).rejects.toThrow('already accepted');
    expect(await state()).toEqual(accepted);
  });
});
