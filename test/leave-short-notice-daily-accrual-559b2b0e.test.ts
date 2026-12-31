/**
 * Board 559b2b0e with dea9ee30 — AN APPLICATION SUBMITTED AS EMERGENCY LEAVE GETS THE DAILY ACCRUAL DAYS ITS EMERGENCY LEAVE CAN
 * USE, on the real services and a real database. Days earned since the last month end are added when an application needs them
 * (dea9ee30, D5); with too little notice the application is Emergency Leave's (559b2b0e), so they are asked for the leave type
 * Emergency Leave takes its days from and never for the leave type that was chosen: in the preview and the
 * approvers shown beforehand, which write nothing, in the submission, in a later edit, and where Emergency Leave is divided.
 * On 10 July 2026 an employee has 0.5 days of Annual Leave and 1.0 has been earned since 30 June. The minimum notice is five days
 * and Monday 13 July is three days away. All names are invented; no figure depends on the day the test runs.
 */
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  editLeaveRequest, InsufficientLeaveBalanceOnSubmitError, leaveSubmissionApprovalFlow, leaveTypeOfRefusal, previewLeaveDeduction, requestLeave,
  UnpaidConsentRequiredError,
} from '../core/leave';
import { leaveEntitlementBreakdown } from '../core/read';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { moment, scheduleWorld, type ScheduleWorld } from './helpers/leave-schedule-world';

const TODAY = '2026-07-10', MON = '2026-07-13', TUE = '2026-07-14', WED = '2026-07-15';
const GIVEN = ['18 on 2026-06-29 accrual', '0.1 on 2026-06-30 accrual'];
const ADDED = '1 on 2026-07-10 accrual';
const RULE = { minAdvanceDays: 5, overrideRules: [{ trigger: 'advance_notice_not_met' as const, action: 'convert_to_emergency' as const, enabled: true }] };
let b: Base;
let w: ScheduleWorld;
let aina: { employmentId: string; ctx: SessionContext };
let emergency: string;
beforeAll(migrateTestDb);
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

const adjust = (leaveTypeId: string, days: number) => owner.db.insert(schema.leaveLedger)
  .values({ tenantId: b.tenantId, employmentId: aina.employmentId, leaveTypeId, entryType: 'adjustment', days: days.toFixed(2), effectiveOn: '2026-07-01' });

beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = scheduleWorld(b);
  vi.setSystemTime(moment('2026-01-02T09:00'));
  await w.setType(w.annual, { accrualMethod: 'earned_daily', counting: 'working_days', allowNegativeBalance: false });
  await seedEntitlement(w.ctx, { leaveTypeId: w.annual, annualDays: 36.5, validFrom: '2020-01-01' });
  const employmentId = await w.hire('Fictional Aina');
  const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, employmentId));
  aina = { employmentId, ctx: { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, personId, 'employee'), personId, roles: ['employee'], entitlements: harnessSnapshot(b.tenantId) } };
  await w.schedule(w.annual, '2026-06-28T09:00');
  await w.look('2026-06-29T00:01');
  await w.look('2026-06-30T00:01');
  await adjust(w.annual, -17.6);
  emergency = await w.addType('EMERGENCY', 'Fictional Emergency Leave', { counting: 'working_days', allowNegativeBalance: false, balanceSourceTypeId: w.annual });
  await w.setType(w.annual, RULE);
});

type Asked = Partial<Parameters<typeof requestLeave>[1]>;
const wanted = (endDate: string, over: Asked = {}) => ({ employmentId: aina.employmentId, leaveTypeId: w.annual, startDate: MON, endDate, reason: 'Fictional reason', ...over });
const apply = (endDate: string, over: Asked = {}) => w.on(TODAY, () => requestLeave(aina.ctx, wanted(endDate, over)));
const preview = (endDate: string, over: Asked = {}) => w.on(TODAY, () => previewLeaveDeduction(aina.ctx, { ...wanted(endDate, over), includeAvailableBalance: true }));
const approvers = (endDate: string) => w.on(TODAY, () => leaveSubmissionApprovalFlow(aina.ctx, { employmentId: aina.employmentId, leaveTypeId: w.annual, startDate: MON, endDate, days: null, durationType: 'full_day' }));
const accruals = async () => (await w.rows(aina.employmentId)).filter((row) => row.endsWith('accrual'));
/** The balance of Annual Leave as it is explained to the employee on that day: what it is, what waits, and when days are added next. */
const explained = async () => {
  const seen = await w.on(TODAY, () => leaveEntitlementBreakdown(aina.ctx, aina.employmentId, w.annual, TODAY, 'en', { derivation: true }));
  const { nextChangeOn, waiting } = seen!.derivation!.earned.byRule!;
  return { balance: seen!.balance, next: nextChangeOn, waiting };
};
const requests = async () => (await owner.db.select().from(schema.leaveRequest).orderBy(schema.leaveRequest.startDate)).map((r) => [r.leaveTypeId, Number(r.days)]);
const everything = async () => ({ ...(await w.stored()), requests: await requests(), rows: await w.rows(aina.employmentId) });

describe('Annual Leave with too little notice, submitted as Emergency Leave that takes its days from Annual Leave', () => {
  it('the preview counts the days earned since and writes nothing; the submission adds them, once', async () => {
    const before = await everything();
    expect(await preview(MON)).toMatchObject({ days: 1, balanceAvailable: 1.5, balanceAfter: 0.5, availableBalance: 1.5, availableAfter: 0.5, overrides: [{ action: 'convert_to_emergency', toTypeName: 'Fictional Emergency Leave' }] });
    expect(await approvers(MON)).toMatchObject({ state: 'flow', parts: [{ leaveTypeName: 'Fictional Emergency Leave', days: 1 }] });
    expect(await explained()).toEqual({ balance: 0.5, next: '2026-07-31', waiting: { days: 1, addedOn: '2026-07-31' } });
    expect(await everything()).toEqual(before);
    await apply(MON);
    expect(await requests()).toEqual([[emergency, 1]]);
    expect(await accruals()).toEqual([...GIVEN, ADDED]);
    expect(await explained(), 'nothing waits any more; the next days still come at month end').toEqual({ balance: 1.5, next: '2026-07-31', waiting: undefined });
    expect(await w.rows(aina.employmentId, emergency), 'nothing under Emergency Leave itself').toEqual([]);
  }, 60_000);

  it('days beyond what was earned: refused as Emergency Leave, and no row is left', async () => {
    const before = await everything();
    const refused = await apply(TUE).then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(InsufficientLeaveBalanceOnSubmitError);
    expect(leaveTypeOfRefusal(refused)).toMatchObject({ id: emergency });
    expect(await everything()).toEqual(before);
  }, 60_000);

  it('an employee group the schedule does not cover: no days are added, and it is refused as Emergency Leave', async () => {
    await w.schedule(w.annual, '2026-07-01T09:00', { existing: false });
    expect(await preview(MON)).toMatchObject({ days: 1, balanceAvailable: 0.5 });
    const refused = await apply(MON).then(() => null, (error: unknown) => error);
    expect([refused instanceof InsufficientLeaveBalanceOnSubmitError, leaveTypeOfRefusal(refused)?.id]).toEqual([true, emergency]);
    expect(await accruals()).toEqual(GIVEN);
  }, 60_000);

  it('a longer one, edited while it waits, gets what was earned meanwhile', async () => {
    const { leaveRequestId } = await apply(MON);
    // Another half a day has been earned by 15 July: with the half day left and the day this application holds, two days are covered.
    await w.on('2026-07-15', () => editLeaveRequest(aina.ctx, { leaveRequestId, leaveTypeId: emergency, startDate: MON, endDate: TUE, reason: 'Fictional reason' }));
    expect(await requests()).toEqual([[emergency, 2]]);
    expect(await accruals()).toEqual([...GIVEN, ADDED, '0.5 on 2026-07-15 accrual']);
  }, 60_000);
});

describe('the leave type asked is the one that is used, never the one that was chosen', () => {
  it('another leave type with days of its own becomes Emergency Leave: the days are added to Annual Leave', async () => {
    const planned = await w.addType('FIC_PLANNED', 'Fictional Planned Leave', { counting: 'working_days', allowNegativeBalance: false, ...RULE });
    await adjust(planned, 10);
    expect(await preview(MON, { leaveTypeId: planned })).toMatchObject({ days: 1, balanceAvailable: 1.5 });
    await apply(MON, { leaveTypeId: planned });
    expect(await requests()).toEqual([[emergency, 1]]);
    expect(await accruals()).toEqual([...GIVEN, ADDED]);
    expect(await w.rows(aina.employmentId, planned)).toEqual(['10 on 2026-07-01 adjustment']);
  }, 60_000);

  it('Annual Leave becomes Emergency Leave with days from another leave type: nothing is added to Annual Leave', async () => {
    const reserve = await w.addType('FIC_RESERVE', 'Fictional Reserve Leave', { counting: 'working_days', allowNegativeBalance: false });
    await w.setType(emergency, { balanceSourceTypeId: reserve });
    const before = await everything();
    expect(await preview(MON)).toMatchObject({ days: 1, balanceAvailable: 0 });
    await expect(apply(MON)).rejects.toThrow(InsufficientLeaveBalanceOnSubmitError);
    expect(await everything()).toEqual(before);
    await adjust(reserve, 1);
    await apply(MON);
    expect(await requests()).toEqual([[emergency, 1]]);
    expect(await accruals()).toEqual(GIVEN);
  }, 60_000);
});

describe('Emergency Leave that is divided into paid and unpaid days', () => {
  it('takes them before a day goes to unpaid leave', async () => {
    const unpaid = await w.addType('UNPAID', 'Fictional Unpaid Leave', { paid: false, counting: 'calendar_days' });
    await w.setType(emergency, { balanceSourceTypeId: null });
    await adjust(w.annual, 0.5);
    const before = await everything();
    expect(await preview(TUE)).toMatchObject({ isEmergencySplit: true });
    // The parts have the same approvers and are shown once, as the first of them: two paid days, not the one of the balance.
    expect(await approvers(WED)).toMatchObject({ state: 'flow', parts: [{ days: 2 }] });
    // Two days are covered with what was earned. The third would be unpaid, which nobody has agreed to.
    await expect(apply(WED)).rejects.toThrow(UnpaidConsentRequiredError);
    expect(await everything()).toEqual(before);
    await apply(WED, { unpaidConsent: true });
    expect(await requests()).toEqual([[w.annual, 2], [unpaid, 1]]);
    expect(await accruals()).toEqual([...GIVEN, ADDED]);
  }, 60_000);
});
