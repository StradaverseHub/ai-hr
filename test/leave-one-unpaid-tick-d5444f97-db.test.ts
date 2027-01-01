/**
 * Board d5444f97 revision 5 — ONE TICK, "Allow Unpaid Leave", followed through a real database from the application to the payslip.
 *
 *  §1 a No Balance leave type, ticked (every day unpaid) and not ticked (every day paid): the preview, the application, the edit,
 *     the approval (whole and date by date), the cancellation (whole and in part), Taken, and what payroll deducts;
 *  §2 owner decision D1: an application keeps what the employee was told when it was sent, whatever HR ticks afterwards;
 *  §3 an application across a change of the Entitlement Type, a closed payroll, and payroll in weekly cycles;
 *  §4 the leave type Emergency Leave takes its unpaid days as, a copy, and a new organisation (D4);
 *  §5 the two forms of the recorded-days questions, TypeScript and SQL, agree.
 *
 * The screens and the save are test/leave-pay-items-d5444f97*. All names are invented. Judged on fixed days of July 2026.
 */
import { randomUUID } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { duplicateLeaveType, updateLeaveType } from '../core/admin';
import { setCompensation } from '../core/comp';
import { adminCancelLeave, decideLeave, decideLeaveDates, editLeaveRequest, previewLeaveDeduction, requestLeave, requestLeaveCancellation } from '../core/leave';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { approvedDaysSql, daysFromBalanceSql, daysOutsideBalanceSql, paidWithoutBalanceSql, unpaidLeaveDaysSql } from '../core/leave-recorded-days';
import { hireEmployee } from '../core/org';
import { closeBatch, createBatch, generatePayslips, unpaidDaysByEmployment } from '../core/payroll';
import { createPolicy } from '../core/payroll-policy';
import { leaveBalances } from '../core/read';
import { leaveApplicationUnpaid, leaveDaysFromBalance, leaveRecordedPaidWithoutBalance } from '../lib/leave-recorded-days';
import { MY_LEAVE_TYPES } from '../localization/my/leave';
import { seedReferenceDataMY } from '../localization/my/provision';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const TODAY = '2026-06-15';
const MON = '2026-07-06', TUE = '2026-07-07', WED = '2026-07-08', THU = '2026-07-09';
const NEXT_MON = '2026-07-13', NEXT_WED = '2026-07-15';
type TypeRow = typeof schema.leaveType.$inferInsert;
type Person = { personId: string; employmentId: string; ctx: SessionContext };
let b: Base, hr: SessionContext, who: Person;

const addType = async (over: Partial<TypeRow> = {}) => (await owner.db.insert(schema.leaveType).values({
  tenantId: b.tenantId, code: `FIC_${randomUUID().slice(0, 8).toUpperCase()}`, name: `Fictional ${randomUUID().slice(0, 6)}`, paid: true, counting: 'working_days', ...over,
}).returning({ id: schema.leaveType.id }))[0]!.id;
/** A No Balance leave type as the screen saves one: both columns say the tick. */
const noBalance = (ticked: boolean, over: Partial<TypeRow> = {}) => addType({ entitlementType: 'none', paid: !ticked, allowUnpaidLeave: ticked, ...over });
const type = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!;
const tick = async (id: string, ticked: boolean) =>
  updateLeaveType(hr, { id, name: (await type(id)).name, allowUnpaid: { ticked, under: (await type(id)).entitlementType as 'balance' | 'none' } });
const entitlementType = async (id: string, to: 'balance' | 'none') => updateLeaveType(hr, { id, name: (await type(id)).name, entitlementType: to });
const give = (leaveTypeId: string, days: number) => owner.db.insert(schema.leaveLedger).values({
  tenantId: b.tenantId, employmentId: who.employmentId, leaveTypeId, entryType: 'accrual', days: days.toFixed(2), effectiveOn: '2026-01-01' });

const apply = async (leaveTypeId: string, over: Partial<Parameters<typeof requestLeave>[1]> = {}) =>
  (await requestLeave(who.ctx, { employmentId: who.employmentId, leaveTypeId, startDate: MON, endDate: WED, reason: 'Fictional reason', today: TODAY, ...over })).leaveRequestId;
const approve = (leaveRequestId: string) => decideLeave(hr, { leaveRequestId, decision: 'approved' });
const request = async (id: string) => (await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)))[0]!;
const recorded = async (id: string) => { const r = await request(id); return [r.status, r.days, r.unpaidDays]; };
const moved = async () => (await owner.db.select().from(schema.leaveLedger))
  .filter((row) => row.sourceRequestId).reduce((n, row) => n + Number(row.days), 0);
/** Payroll's unpaid days of July. */
const unpaid = async () => (await withTenant(hr, (tx) => unpaidDaysByEmployment(tx, '2026-07-01', '2026-07-31'))).get(who.employmentId) ?? 0;
const shown = async (leaveTypeId: string) => {
  const row = (await leaveBalances(hr, who.employmentId)).find((r) => r.leaveTypeId === leaveTypeId);
  return [Number(row?.taken ?? 0), Number(row?.available ?? 0)];
};
const submitted = async (id: string) => (await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId, id)))
  .find((event) => event.eventType === 'leave-request.submitted')!.payload as Record<string, unknown>;

async function payroll() {
  await setCompensation(hr, { employmentId: who.employmentId, basicSalary: 3100, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  await setStatutoryProfileMY(hr, { personId: who.personId, icNumber: '900101015201' });
  const { batchId } = await createBatch(hr, { companyId: b.companyId, payPeriod: '2026-07', scope: { employmentIds: [who.employmentId] } });
  await generatePayslips(hr, { batchId });
  const slip = async () => (await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId)))[0]!;
  const rerun = () => generatePayslips(hr, { batchId, reprocessSubset: { employmentIds: [who.employmentId], reason: 'Fictional rerun' } });
  return { batchId, slip, rerun };
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  hr = adminCtx(b);
  // One level, so an application may be decided date by date.
  await setLeaveApprovalPolicy(hr, { companyId: b.companyId, levels: ['hr_admin'] });
  const e = await hireEmployee(hr, { person: { fullName: 'Aina Fictional', primaryEmail: `fic_${randomUUID().slice(0, 8)}@fixture.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' });
  who = { ...e, ctx: { tenantId: b.tenantId, personId: e.personId, roles: ['employee'], userId: await createAppUser(b.tenantId, e.personId, 'employee'), entitlements: harnessSnapshot(b.tenantId) } };
});

describe('§1 · a No Balance leave type, ticked and not ticked', () => {
  it.each([[true, 3, '3.00'], [false, 0, '0.00']] as const)('Allow Unpaid Leave %s: the preview, the application, the approval, Taken, payroll and the cancellation say the same', async (ticked, days, text) => {
    const id = await noBalance(ticked);
    const preview = await previewLeaveDeduction(who.ctx, { employmentId: who.employmentId, leaveTypeId: id, startDate: MON, endDate: WED, today: TODAY, includeAvailableBalance: true });
    expect(preview).toMatchObject({ days: 3, balanceAvailable: 0, balanceAfter: 0, availableBalance: 0, availableAfter: 0 });
    expect(preview.unpaidDays ?? 0, 'the employee is told before sending').toBe(days);
    expect(preview.overrides, 'no balance is asked, so nothing is short').toBeUndefined();

    const sent = await apply(id);
    expect(await recorded(sent)).toEqual(['pending', '3.00', text]);
    expect(await submitted(sent)).toMatchObject(ticked ? { unpaidDays: 3, paidDays: 0 } : { paidWithoutBalance: true });
    await approve(sent);
    expect(await recorded(sent)).toEqual(['approved', '3.00', text]);
    expect(await moved(), 'nothing leaves a balance').toBe(0);
    expect(await shown(id), 'Taken counts them, and there is no balance').toEqual([3, 0]);
    expect(await unpaid()).toBe(days);

    expect((await adminCancelLeave(hr, { leaveRequestId: sent, reason: 'Fictional' })).restoredDays).toBe(0);
    expect(await shown(id)).toEqual([0, 0]);
    expect([await unpaid(), await moved()]).toEqual([0, 0]);
  });

  it.each([[true, '2.00', 2], [false, '0.00', 0]] as const)('Allow Unpaid Leave %s, approved date by date: only the approved dates count, paid or unpaid', async (ticked, text, days) => {
    const id = await noBalance(ticked, { perDateApproval: true });
    const sent = await apply(id);
    // A request with unpaid days is decided as a whole, as before (a7fab30b); a paid one date by date.
    const dates = await owner.db.select().from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, sent));
    expect(dates).toHaveLength(ticked ? 0 : 3);
    if (ticked) {
      await decideLeave(hr, { leaveRequestId: sent, decision: 'rejected', rejectReason: 'Fictional' });
      expect(await recorded(sent)).toEqual(['rejected', '3.00', '3.00']);
      await approve(await apply(id, { endDate: TUE }));
    } else {
      await decideLeaveDates(hr, { leaveRequestId: sent, decisions: [
        { leaveDate: MON, decision: 'approved' }, { leaveDate: TUE, decision: 'rejected', rejectReason: 'Fictional' }, { leaveDate: WED, decision: 'approved' }] });
      expect(await recorded(sent)).toEqual(['approved', '3.00', text]);
    }
    expect(await shown(id)).toEqual([2, 0]);
    expect([await unpaid(), await moved()]).toEqual([days, 0]);
  });

  it('a paid one can be given back in part, and every part stays paid; an unpaid one only as a whole, as before', async () => {
    const paidType = await noBalance(false, { employeeCancelApproved: true, cancelAutoApprove: true, cancelNoticeDays: 0 });
    const sent = await apply(paidType, { endDate: THU });
    await approve(sent);
    await requestLeaveCancellation(who.ctx, { leaveRequestId: sent, cancelDates: [TUE], today: TODAY });
    const parts = (await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.leaveTypeId, paidType)).orderBy(asc(schema.leaveRequest.startDate)))
      .map((r) => [r.startDate, r.endDate, r.status, r.days, r.unpaidDays]);
    expect(parts).toEqual([[MON, MON, 'approved', '1.00', '0.00'], [TUE, TUE, 'cancelled', '1.00', '0.00'], [WED, THU, 'approved', '2.00', '0.00']]);
    expect(await shown(paidType)).toEqual([3, 0]);
    expect([await unpaid(), await moved()], 'no balance gets a day it never gave').toEqual([0, 0]);

    const unpaidType = await noBalance(true, { employeeCancelApproved: true, cancelAutoApprove: true, cancelNoticeDays: 0 });
    const other = await apply(unpaidType, { startDate: NEXT_MON, endDate: NEXT_WED });
    await approve(other);
    await expect(requestLeaveCancellation(who.ctx, { leaveRequestId: other, cancelDates: [NEXT_MON], today: TODAY })).rejects.toMatchObject({ refusal: 'unpaid_days' });
    expect(await recorded(other)).toEqual(['approved', '3.00', '3.00']);
  });

  it('an edit follows the leave type it is moved to: paid without a balance, unpaid, and out of a balance', async () => {
    const [paidType, unpaidType, balanced] = [await noBalance(false), await noBalance(true), await addType()];
    await give(balanced, 5);
    const sent = await apply(balanced);
    expect(await recorded(sent)).toEqual(['pending', '3.00', null]);
    expect((await shown(balanced))[1], 'its days are held back').toBe(2);
    const edit = (leaveTypeId: string, endDate = WED) => editLeaveRequest(who.ctx, { leaveRequestId: sent, leaveTypeId, startDate: MON, endDate, reason: 'Fictional reason', today: TODAY });
    await edit(paidType, THU);
    expect(await recorded(sent)).toEqual(['pending', '4.00', '0.00']);
    expect((await shown(balanced))[1], 'and given back').toBe(5);
    await edit(unpaidType);
    expect(await recorded(sent)).toEqual(['pending', '3.00', '3.00']);
    await edit(balanced);
    expect(await recorded(sent), 'nothing of the two is left behind').toEqual(['pending', '3.00', null]);
    await approve(sent);
    expect([await unpaid(), await moved()]).toEqual([0, -3]);
  });

  it.each([true, false])('Allow Unpaid Leave %s: the yearly limit still holds, and so does the longest application', async (ticked) => {
    const id = await noBalance(ticked, { maxDaysPerLeaveYear: '4' });
    await approve(await apply(id));
    await expect(apply(id, { startDate: NEXT_MON, endDate: '2026-07-14' })).rejects.toMatchObject({ usedDays: 3 });
    await apply(id, { startDate: NEXT_MON, endDate: NEXT_MON });
  });

  it('the payslip: a paid one leaves every amount as it was, an unpaid one is deducted as unpaid leave always was', async () => {
    const run = await payroll();
    const amounts = async () => { const s = await run.slip(); return [s.basicSalary, s.grossPay, s.otherDeductions, s.totalDeductions, s.netPay, s.employerCost].map(Number); };
    const without = await amounts();
    expect(without[4], 'non-vacuous').toBeGreaterThan(0);
    await approve(await apply(await noBalance(false)));
    await run.rerun();
    expect(await amounts(), 'three paid days').toEqual(without);

    const old = await apply(await addType({ paid: false, allowNegativeBalance: true, maxNegativeBalance: '30' }), { startDate: NEXT_MON, endDate: NEXT_WED });
    await approve(old);
    await run.rerun();
    const asBefore = await amounts();
    // RM3,100 over the 31 days of July: RM100 a day.
    expect(asBefore[2] - without[2]).toBe(300);
    await adminCancelLeave(hr, { leaveRequestId: old, reason: 'Fictional' });
    await approve(await apply(await noBalance(true), { startDate: NEXT_MON, endDate: NEXT_WED }));
    await run.rerun();
    expect(await amounts(), 'the same three days, by the tick').toEqual(asBefore);
  });
});

describe('§2 · what was sent keeps what it was told (D1)', () => {
  it.each([[true, '3.00', 3], [false, '0.00', 0]] as const)('sent with Allow Unpaid Leave %s, and changed before and after the approval', async (sentAs, text, days) => {
    const id = await noBalance(sentAs);
    const waiting = await apply(id), taken = await apply(id, { startDate: NEXT_MON, endDate: NEXT_WED });
    await approve(taken);
    expect(await unpaid()).toBe(days);
    await tick(id, !sentAs);
    expect(await type(id)).toMatchObject({ paid: sentAs, allowUnpaidLeave: !sentAs });
    expect(await unpaid(), 'the approved one does not move').toBe(days);
    await approve(waiting);
    expect(await recorded(waiting), 'nor does the one that was waiting').toEqual(['approved', '3.00', text]);
    expect(await unpaid()).toBe(2 * days);
    // Only what is sent from now on follows the tick.
    const next = await apply(id, { startDate: '2026-07-20', endDate: '2026-07-22' });
    expect(await recorded(next)).toEqual(['pending', '3.00', sentAs ? '0.00' : '3.00']);
    await approve(next);
    expect(await unpaid()).toBe(2 * days + (sentAs ? 0 : 3));
    expect(await shown(id)).toEqual([9, 0]);
  });

  it('a closed payroll does not hold the tick back: no figure in it can move', async () => {
    const id = await noBalance(false);
    await approve(await apply(id));
    const run = await payroll();
    await closeBatch(hr, { batchId: run.batchId });
    const closed = await run.slip();
    await tick(id, true);
    expect(await type(id)).toMatchObject({ paid: false, allowUnpaidLeave: true });
    await tick(id, false);
    expect(await run.slip()).toEqual(closed);
    expect(await unpaid()).toBe(0);
  });
});

describe('§3 · across a change of the Entitlement Type, and in weekly cycles', () => {
  it('sent as paid without a balance, approved once the type keeps one: still paid, and no day leaves the balance', async () => {
    const id = await noBalance(false);
    const sent = await apply(id);
    await entitlementType(id, 'balance');
    await approve(sent);
    expect(await recorded(sent)).toEqual(['approved', '3.00', '0.00']);
    expect([await unpaid(), await moved()]).toEqual([0, 0]);
  });

  it('partly paid from a balance, and No Balance afterwards: payroll still deducts the days the employee was told are unpaid', async () => {
    const id = await addType({ allowUnpaidLeave: true });
    await give(id, 1);
    const sent = await apply(id);
    await approve(sent);
    expect(await recorded(sent)).toEqual(['approved', '3.00', '2.00']);
    expect(await unpaid()).toBe(2);
    await entitlementType(id, 'none');
    expect(await type(id), 'ticked, so every day from now on is unpaid').toMatchObject({ paid: false, allowUnpaidLeave: true, entitlementType: 'none' });
    expect(await unpaid(), 'and this one keeps its two').toBe(2);
    await approve(await apply(id, { startDate: NEXT_MON, endDate: NEXT_WED }));
    expect(await unpaid()).toBe(5);
  });

  it('weekly payments: unpaid leave stays in the share of its own week after the tick is cleared, and paid leave is in none', async () => {
    const policy = await createPolicy(hr, { companyId: b.companyId, name: 'Fictional weekly', policyType: 'monthly', config: { frequency: 'weekly' } });
    await owner.db.insert(schema.companyPayrollConfig).values({ tenantId: b.tenantId, companyId: b.companyId, defaultPayrollPolicyId: policy.id });
    const run = await payroll();
    const shares = async () => ((await run.slip()).statutory as { paymentSchedule: { cycles: { from: string; to: string; amount: number }[] } }).paymentSchedule.cycles;
    const without = await shares();
    expect(without.length, 'non-vacuous').toBeGreaterThan(2);
    const paidType = await noBalance(false), unpaidType = await noBalance(true);
    await approve(await apply(paidType));
    await run.rerun();
    expect(await shares()).toEqual(without);
    await approve(await apply(unpaidType, { startDate: NEXT_MON, endDate: NEXT_WED }));
    await run.rerun();
    const withUnpaid = await shares();
    const week = (cycles: typeof without) => cycles.find((c) => c.from <= NEXT_MON && c.to >= NEXT_MON)!.amount;
    expect(week(withUnpaid)).toBeLessThan(week(without));
    await tick(unpaidType, false);
    await run.rerun();
    expect(await shares(), 'D1 in the shares too').toEqual(withUnpaid);
  });
});

describe('§4 · Emergency Leave, a copy, a new organisation', () => {
  it('the leave type Emergency Leave takes its unpaid days as must stay unpaid while there is one without a source of its own', async () => {
    const id = await noBalance(true, { code: 'UNPAID', name: 'Fictional Unpaid Leave' });
    const emergency = await addType({ code: 'EMERGENCY', name: 'Fictional Emergency Leave' });
    const before = await type(id);
    await expect(tick(id, false)).rejects.toMatchObject({ name: 'LeaveTypeNoBalanceError', reason: 'emergency_unpaid' });
    await expect(updateLeaveType(hr, { id, name: before.name, paid: true }), 'whoever asks').rejects.toMatchObject({ reason: 'emergency_unpaid' });
    expect(await type(id)).toEqual(before);
    // Another leave type, or Emergency Leave with a balance of its own to take from, holds nobody back.
    const other = await noBalance(true);
    await tick(other, false);
    expect(await type(other)).toMatchObject({ paid: true });
    await owner.db.update(schema.leaveType).set({ balanceSourceTypeId: b.annualLeaveTypeId }).where(eq(schema.leaveType.id, emergency));
    await tick(id, false);
    expect(await type(id)).toMatchObject({ paid: true, allowUnpaidLeave: false });
  });

  it.each([true, false])('a copy keeps the tick (%s)', async (ticked) => {
    const copy = await duplicateLeaveType(hr, { sourceId: await noBalance(ticked), code: 'FIC_COPY', name: 'Fictional Copy' });
    expect(await type(copy.id)).toMatchObject({ entitlementType: 'none', paid: !ticked, allowUnpaidLeave: ticked });
  });

  it("a new organisation's Unpaid Leave has no balance and is ticked; every other leave type starts as before", async () => {
    const [tenant] = await owner.db.insert(schema.tenant).values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional New Organisation' }).returning({ id: schema.tenant.id });
    const ids = await owner.db.transaction((tx) => seedReferenceDataMY(tx as never, tenant!.id));
    const rows = await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.tenantId, tenant!.id));
    expect(rows).toHaveLength(MY_LEAVE_TYPES.length);
    expect(rows.find((r) => r.id === ids.UNPAID)).toMatchObject({ entitlementType: 'none', paid: false, allowUnpaidLeave: true, unpaidPayItemId: null });
    const others = rows.filter((r) => r.id !== ids.UNPAID);
    expect(others.length, 'non-vacuous').toBeGreaterThan(3);
    for (const r of others) expect([r.entitlementType, r.allowUnpaidLeave], r.code).toEqual(['balance', false]);
  });
});

describe('§5 · the two forms of the same questions', () => {
  it('agree on every kind of record, and payroll reads what the plan says', async () => {
    const cases: { days: string; unpaidDays: string | null; allowance: boolean | null; paid: boolean; entitlement: 'balance' | 'none'; payroll: number }[] = [
      { days: '3', unpaidDays: null, allowance: null, paid: true, entitlement: 'balance', payroll: 0 },
      { days: '3', unpaidDays: '2', allowance: null, paid: true, entitlement: 'balance', payroll: 2 },
      { days: '3', unpaidDays: null, allowance: null, paid: false, entitlement: 'balance', payroll: 3 },
      { days: '3', unpaidDays: '1', allowance: null, paid: false, entitlement: 'balance', payroll: 3 },
      { days: '3', unpaidDays: null, allowance: false, paid: true, entitlement: 'balance', payroll: 3 },
      { days: '3', unpaidDays: '3', allowance: null, paid: false, entitlement: 'none', payroll: 3 },
      { days: '3', unpaidDays: null, allowance: null, paid: false, entitlement: 'none', payroll: 3 },
      { days: '3', unpaidDays: '2', allowance: null, paid: false, entitlement: 'none', payroll: 2 },
      { days: '3', unpaidDays: '3', allowance: null, paid: true, entitlement: 'none', payroll: 3 },
      { days: '3', unpaidDays: '0', allowance: null, paid: true, entitlement: 'none', payroll: 0 },
      { days: '3', unpaidDays: '0.00', allowance: null, paid: false, entitlement: 'none', payroll: 0 },
      { days: '3', unpaidDays: '0.00', allowance: null, paid: false, entitlement: 'balance', payroll: 0 },
    ];
    for (const c of cases) {
      const nobody = sql`${randomUUID()}::uuid`, days = sql`${c.days}::numeric`, recordedDays = sql`${c.unpaidDays}::numeric`;
      const [row] = await owner.db.execute<{ paid_without: boolean; from_balance: string; outside: string; approved: string; unpaid: string }>(sql`select
        ${paidWithoutBalanceSql(recordedDays)} as paid_without, ${daysFromBalanceSql(days, recordedDays)} as from_balance,
        ${daysOutsideBalanceSql(nobody, days, recordedDays)} as outside, ${approvedDaysSql(nobody, days)} as approved,
        ${unpaidLeaveDaysSql({ requestId: nobody, days, unpaidDays: recordedDays, allowanceEligible: sql`${c.allowance}::boolean`, typePaid: sql`${c.paid}::boolean`, entitlementType: sql`${c.entitlement}::text` })} as unpaid`);
      const name = JSON.stringify(c);
      expect(row!.paid_without, name).toBe(leaveRecordedPaidWithoutBalance(c.unpaidDays));
      expect(Number(row!.from_balance), name).toBe(leaveDaysFromBalance(c.days, c.unpaidDays));
      expect(Number(row!.outside) + Number(row!.from_balance), `${name}: every day is in one of the two`).toBe(Number(row!.approved));
      expect(Number(row!.unpaid), name).toBe(c.payroll);
      if (c.allowance !== false && c.unpaidDays !== '2') expect(leaveApplicationUnpaid({ days: c.days, unpaidDays: c.unpaidDays, typePaid: c.paid }), name).toBe(c.payroll === 3);
    }
  });
});
