/**
 * Leave Encashment (ADR-0069, amended by a708233b) — accepting a resignation freezes nothing, whatever encashment policy is
 * still stored; and a balance that was frozen before still counts as it did: its figure wins in payroll (leaverAdvisory), the
 * DB trigger blocks ledger writes, requestLeave refuses before the trigger, the sweeps skip the employee, and HR can adjust or
 * unfreeze it (RLS). The frozen rows here are written straight into the table: no code creates one any more.
 */
import { eq } from 'drizzle-orm';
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
  encashableDaysForEmployment,
  encashmentSnapshotForEmployment,
  LeaveBalanceFrozenError,
  unfreezeEncashment,
} from '../core/leave-encashment';
import { accrueEarnedLeave, decideLeave, openLeaveYear, requestLeave } from '../core/leave';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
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

/** A company's encashment policy as Company Rules used to store it, with both boxes on. Nothing reads it any more. */
async function storePolicy(companyId = b.companyId) {
  await owner.db.insert(schema.leaveEncashmentPolicy).values({ tenantId: b.tenantId, companyId, enabled: true, autoFreeze: true });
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

type Frozen = { balance: number; days: number; leaveTypeId?: string };
/** The row an accepted resignation used to leave behind when the policy was on: the balance, and its whole days. */
async function freeze(employmentId: string, requestId: string, frozen: Frozen) {
  const [row] = await owner.db.insert(schema.leaveEncashmentSnapshot).values({
    tenantId: b.tenantId, employmentId, resignationRequestId: requestId, leaveTypeId: frozen.leaveTypeId ?? b.annualLeaveTypeId,
    balanceDays: frozen.balance.toFixed(2), encashableDays: frozen.days.toFixed(2), calculatedAsOf: '2026-07-03', status: 'frozen',
  }).returning({ id: schema.leaveEncashmentSnapshot.id });
  return row.id;
}
/** An employee whose resignation was accepted while balances were still frozen. */
async function resignedAndFrozen(employmentId: string, lastWorkingDay: string, frozen: Frozen) {
  const requestId = await resign(employmentId, lastWorkingDay);
  await approveResignation(requestId);
  return freeze(employmentId, requestId, frozen);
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

describe('a708233b — accepting a resignation freezes nothing', () => {
  it.each([['no policy', false], ['a policy still stored, both boxes on', true]] as const)('%s: the balance and the waiting Annual Leave stay as they are, and payroll reads the live balance', async (_name, stored) => {
    const emp = await hire();
    await grantAnnual(emp, '8.4');
    if (stored) await storePolicy();
    const policies = await owner.db.select().from(schema.leaveEncashmentPolicy);
    expect(policies).toHaveLength(stored ? 1 : 0);
    // Thursday and Friday, decided date by date (which needs a single approval level): the freeze used to turn down each
    // waiting date as well as the request.
    await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['hr_admin'] });
    await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    const waiting = await requestLeave(adminCtx(b), { employmentId: emp, leaveTypeId: b.annualLeaveTypeId, startDate: '2026-07-09', endDate: '2026-07-10' });
    const reqId = await resign(emp, '2026-07-15');
    await approveResignation(reqId);

    // The termination itself is as before.
    const [employee] = await owner.db.select().from(schema.employment).where(eq(schema.employment.id, emp));
    expect(employee.terminatedOn).toBe('2026-07-15');
    const [resignation] = await owner.db.select().from(schema.resignationRequest).where(eq(schema.resignationRequest.id, reqId));
    expect(resignation.status).toBe('accepted');

    // Nothing was frozen, and no request was turned down.
    expect(await owner.db.select().from(schema.leaveEncashmentSnapshot)).toHaveLength(0);
    expect(await encashmentSnapshotForEmployment(adminCtx(b), emp)).toBeNull();
    expect(await withTenant(adminCtx(b), (tx) => encashableDaysForEmployment(tx, emp))).toBeNull();
    expect(await ledgerBalance(emp, b.annualLeaveTypeId)).toBe(8.4);
    const [request] = await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, waiting.leaveRequestId));
    expect(request.status).toBe('pending');
    const dates = await owner.db.select().from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, waiting.leaveRequestId));
    expect(dates.map((d) => [d.leaveDate, d.status, d.rejectReason]).sort()).toEqual([['2026-07-09', 'pending', null], ['2026-07-10', 'pending', null]]);
    const events = await owner.db.select({ type: schema.domainEvent.eventType }).from(schema.domainEvent).where(eq(schema.domainEvent.tenantId, b.tenantId));
    expect(events.map((e) => e.type)).toContain('resignation.accepted');
    expect(events.map((e) => e.type).filter((type) => type.startsWith('leave-encashment.') || type === 'leave-request.rejected')).toEqual([]);

    // The leaver list: the live balance, with its decimals.
    await owner.db.insert(schema.compensation).values({ tenantId: b.tenantId, employmentId: emp, basicSalary: '2600.00', validFrom: '2020-01-01' });
    const batch = await createBatch(adminCtx(b), { companyId: b.companyId, payPeriod: '2026-07' });
    const row = (await leaverAdvisory(adminCtx(b), batch.batchId)).find((r) => r.employmentId === emp);
    expect(row).toMatchObject({ encashmentSource: 'live_balance', annualBalance: 8.4 });
    expect(row!.suggested).toBeCloseTo(840, 2);

    // The stored policy row is left alone.
    expect(await owner.db.select().from(schema.leaveEncashmentPolicy)).toEqual(policies);
  });

  it('with a policy stored, the approver still decides the waiting Annual Leave, and the balance follows', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10');
    await storePolicy();
    const waiting = await requestLeave(adminCtx(b), { employmentId: emp, leaveTypeId: b.annualLeaveTypeId, startDate: '2026-07-10', endDate: '2026-07-10' });
    await approveResignation(await resign(emp, '2026-08-01'));
    expect((await decideLeave(adminCtx(b), { leaveRequestId: waiting.leaveRequestId, decision: 'approved' })).status).toBe('approved');
    expect(await ledgerBalance(emp, b.annualLeaveTypeId)).toBe(9);
    // And another request, in the notice period, is taken as from anyone else.
    const later = await requestLeave(adminCtx(b), { employmentId: emp, leaveTypeId: b.annualLeaveTypeId, startDate: '2026-07-15', endDate: '2026-07-15' });
    expect(later.leaveRequestId).toBeTruthy();
  });
});

describe('ADR-0069 — a balance frozen before stays closed', () => {
  it('post-freeze: a new AL requestLeave throws LeaveBalanceFrozenError; SICK still works', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10');
    await resignedAndFrozen(emp, '2026-08-01', { balance: 10, days: 10 });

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
    await resignedAndFrozen(emp, '2026-08-01', { balance: 10, days: 10 });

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
    await resignedAndFrozen(frozenEmp, '2026-07-31', { balance: 10, days: 10 });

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
    await resignedAndFrozen(frozenEmp, '2026-07-31', { balance: 3, days: 3 });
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
    await resignedAndFrozen(emp, '2026-08-01', { balance: 10, days: 10 });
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
    await resignedAndFrozen(emp, '2026-08-01', { balance: 10, days: 10 });
    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    await expect(unfreezeEncashment(adminCtx(b), { snapshotId: snap!.id, reason: '  ' })).rejects.toThrow();
    await expect(adjustEncashment(adminCtx(b), { snapshotId: snap!.id, overrideDays: 5, reason: '' })).rejects.toThrow();
  });

  it('an employee cannot adjust or unfreeze their own frozen balance (RLS)', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10');
    const snapshotId = await resignedAndFrozen(emp, '2026-08-01', { balance: 10, days: 10 });
    const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, emp)).limit(1);
    const empCtx: SessionContext = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, personId, 'employee'), roles: ['employee'], personId, entitlements: harnessSnapshot(b.tenantId) };
    await expect(adjustEncashment(empCtx, { snapshotId, overrideDays: 30, reason: 'Fictional own change' })).rejects.toThrow();
    await expect(unfreezeEncashment(empCtx, { snapshotId, reason: 'Fictional own change' })).rejects.toThrow();
    expect(await encashmentSnapshotForEmployment(adminCtx(b), emp)).toMatchObject({ id: snapshotId, status: 'frozen', overrideDays: null, days: 10 });
  });
});

describe('ADR-0069 — direct termination bypass', () => {
  it('a directly-typed termination creates no snapshot; leaverAdvisory shows live_balance', async () => {
    const emp = await hire();
    await grantAnnual(emp, '7');
    await storePolicy();
    await terminateEmployment(adminCtx(b), { employmentId: emp, terminationDate: '2026-07-03', terminationType: 'voluntary' });
    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    expect(snap).toBeNull();
    const forPayroll = await withTenant(adminCtx(b), (tx) => encashableDaysForEmployment(tx, emp));
    expect(forPayroll).toBeNull();
  });
});

describe('ADR-0069 — payroll exposure (leaverAdvisory)', () => {
  it('a frozen snapshot wins over the live balance in leaverAdvisory, until HR adjusts or unfreezes it', async () => {
    const emp = await hire();
    await grantAnnual(emp, '10.4');
    const snapshotId = await resignedAndFrozen(emp, '2026-07-15', { balance: 10.4, days: 10 });

    await owner.db.insert(schema.compensation).values({
      tenantId: b.tenantId, employmentId: emp, basicSalary: '2600.00', validFrom: '2020-01-01',
    });
    const batch = await createBatch(adminCtx(b), { companyId: b.companyId, payPeriod: '2026-07' });
    const leaver = async () => (await leaverAdvisory(adminCtx(b), batch.batchId)).find((r) => r.employmentId === emp);

    const row = await leaver();
    expect(row).toBeTruthy();
    expect(row!.encashmentSource).toBe('frozen_snapshot');
    expect(row!.annualBalance).toBe(10); // the frozen whole days, not the live 10.4
    expect(row!.suggested).toBeCloseTo((2600 / 26) * 10, 2);

    await adjustEncashment(adminCtx(b), { snapshotId, overrideDays: 6, reason: 'Fictional correction' });
    expect(await leaver()).toMatchObject({ encashmentSource: 'frozen_snapshot', annualBalance: 6, suggested: 600 });
    await unfreezeEncashment(adminCtx(b), { snapshotId, reason: 'Fictional correction' });
    expect(await leaver()).toMatchObject({ encashmentSource: 'live_balance', annualBalance: 10.4 });
  });

  it('no snapshot: leaverAdvisory falls back to the live balance unchanged', async () => {
    const emp = await hire();
    await grantAnnual(emp, '4');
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

  it('a figure frozen on the active type answers, and that type is closed for new applications', async () => {
    const emp = await hire();
    const alId = await recode('annual');
    await grant(emp, b.annualLeaveTypeId, OLD_DAYS);
    await grant(emp, alId, LIVE_DAYS);
    await resignedAndFrozen(emp, '2026-07-15', { balance: LIVE_DAYS, days: LIVE_DAYS, leaveTypeId: alId });

    const snap = await encashmentSnapshotForEmployment(adminCtx(b), emp);
    expect(snap).toMatchObject({ leaveTypeId: alId, balanceDays: LIVE_DAYS, days: LIVE_DAYS, status: 'frozen' });
    await expect(requestLeave(adminCtx(b), { employmentId: emp, leaveTypeId: alId, startDate: '2026-07-13', endDate: '2026-07-13' }))
      .rejects.toThrow(LeaveBalanceFrozenError);
    expect(await leaverRow(emp)).toMatchObject({ encashmentSource: 'frozen_snapshot', annualBalance: LIVE_DAYS, suggested: 700 });
  });

  it('a figure frozen earlier on the archived type stays locked until HR unfreezes it; then the active type answers', async () => {
    const emp = await hire();
    await grant(emp, b.annualLeaveTypeId, OLD_DAYS);
    await resignedAndFrozen(emp, '2026-07-15', { balance: OLD_DAYS, days: OLD_DAYS }); // frozen while ANNUAL was still the active type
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
    await resignedAndFrozen(emp, '2026-08-01', { balance: 6, days: 6 });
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
  it.each(['unfreeze-employment', 'unfreeze-row', 'adjust-employment', 'adjust-row'] as const)('%s refuses contention without snapshot/event effects, then succeeds', async mode => {
    const ctx = adminCtx(b), employeeId = await hire('FictionalEncashmentOwnership');
    const today = todayInKualaLumpur(), lastDay = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
    await grantAnnual(employeeId, '5', `${today.slice(0, 4)}-01-01`);
    const [employee] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment)
      .where(eq(schema.employment.id, employeeId));
    const userId = await createAppUser(b.tenantId, employee.personId, 'employee');
    const asEmployee: SessionContext = { tenantId: b.tenantId, userId, roles: ['employee'],
      personId: employee.personId, entitlements: harnessSnapshot(b.tenantId) };
    const requested = await submitResignation(asEmployee, { employmentId: employeeId, lastWorkingDay: lastDay });
    await approveResignation(requested.requestId);
    await freeze(employeeId, requested.requestId, { balance: 5, days: 5 });
    const snap = await encashmentSnapshotForEmployment(ctx, employeeId);
    expect(snap).not.toBeNull();
    const snapshotId = snap!.id;
    const mutate = () => mode.startsWith('unfreeze')
      ? unfreezeEncashment(ctx, { snapshotId, reason: 'Fictional source correction' })
      : adjustEncashment(ctx, { snapshotId, overrideDays: 3.5, reason: 'Fictional source correction' });
    const state = async () => ({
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
    expect(after.events).toHaveLength(before.events.length + 1);
  });
});


describe('participating resignation acceptance — authored, unrun acceptance', () => {
  it.each(['employee-interval', 'request-row'] as const)('refuses a held %s without termination effects, then accepts once and freezes nothing', async heldKind => {
    const ctx = adminCtx(b), employeeId = await hire('FictionalResignationOwnership');
    const today = todayInKualaLumpur(), lastDay = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
    await grantAnnual(employeeId, '5', `${today.slice(0, 4)}-01-01`); await storePolicy();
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
    expect(accepted.snapshots).toHaveLength(0);
    await expect(approveResignation(requested.requestId)).rejects.toThrow('already accepted');
    expect(await state()).toEqual(accepted);
  });
});
