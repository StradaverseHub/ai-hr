/**
 * Board 3f49a779, stage 1 — what the save does, on a real roster and as the application role.
 *
 * ⚠️ MONEY. A credit takes the worked day's overtime out of payroll. What is pinned:
 *  (1) the page's own post gives the credits, ledger rows, event and banner the popup gave;
 *  (2) attendance that cannot be READ no longer stops a credit: the roster gives the day type, the entered times the credit, and
 *      the credit says its overtime is unknown (null, never 0). Payroll then leaves that day's overtime out;
 *  (3) everything that is not a failed read still refuses, on the same dates: no permission, the module, another company, own
 *      record, payroll started (D8). Calculated or cash-reserved overtime (D9) is in leave-credit-day-facts-actions-db.test.ts;
 *  (4) nothing in the post can say "unreadable", and the credit saved is the credit HR saw or none.
 *
 * Fictional people, places and dates.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, asc, eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';

const session = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()), getSession: session.get }));

import {
  grantLeaveCreditRowsAction,
  leaveCreditGrantClaimReviewAction,
  leaveCreditGrantDayFactsAction,
  readReplacementCreditAttendanceAction,
  readReplacementCreditDayAction,
} from '../app/admin/leave-config/leave-credit/actions';
import { createCompany } from '../core/admin';
import { checkIn, checkOut } from '../core/attendance';
import { setCompensation } from '../core/comp';
import { ModuleNotEnabledError } from '../core/entitlements';
import { hireEmployee } from '../core/org';
import { createBatch, prefillOvertimeFromAttendance } from '../core/payroll';
import { replacementCreditDetails } from '../core/replacement-credit-details';
import { assignDefaultShift, createShift, setRestDay } from '../core/roster';
import { grantLeaveCreditRows, grantLeaveCreditRowsTx, leaveCreditAttendanceRecords, leaveCreditGrantDay, setToilPolicy, ToilSweepForbiddenError, type ToilPolicyInput } from '../core/toil';
import { pgSqlState } from '../lib/db-error';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { breakAttendance, restoreAttendance } from './helpers/unreadable-attendance';
import { creditedBeforeTheOneRule } from './helpers/first-schedule-before-one-rule';

let b: Base;
let ctx: SessionContext;

const TODAY = todayInKualaLumpur();
const PERIOD = (() => {
  const [y, m] = TODAY.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
})();
const weekdayIn = (isoWeekday: number, nth = 1) => {
  const first = new Date(`${PERIOD}-01T00:00:00Z`).getUTCDay() || 7;
  return `${PERIOD}-${String(1 + ((isoWeekday - first + 7) % 7) + (nth - 1) * 7).padStart(2, '0')}`;
};
const REST_DAY = weekdayIn(7);
const OFF_DAY = weekdayIn(6);
const HOLIDAY = weekdayIn(4);
const WORKDAY = weekdayIn(3);
/** Every kind of day, worked 08:00 to 17:00, the working day 06:00 to 22:00 on a shift that ends at 14:00. */
const DAYS = [
  { name: 'rest day', date: REST_DAY, dayType: 'rest_day', start: '09:00', end: '13:00', minutes: 240, days: 0.5 },
  { name: 'off day', date: OFF_DAY, dayType: 'off_day', start: '09:00', end: '17:00', minutes: 480, days: 1 },
  { name: 'public holiday', date: HOLIDAY, dayType: 'holiday', start: '08:00', end: '17:00', minutes: 540, days: 1 },
  { name: 'working day', date: WORKDAY, dayType: 'workday', start: '12:00', end: '18:00', minutes: 240, days: 0.5 },
] as const;
type Day = (typeof DAYS)[number];

const policy = (over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false,
  autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true, extendedHoursEnabled: true, extendedHalfDayMinutes: 240,
  extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0, ...over,
});

async function hire(name = 'Fictional Worker', basicSalary = 9000) {
  const a = adminCtx(b);
  const e = await hireEmployee(a, {
    person: { fullName: name, primaryEmail: `c3f49_${Math.random().toString(36).slice(2)}@example.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  await setCompensation(a, { employmentId: e.employmentId, basicSalary, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  const shift = await createShift(a, {
    companyId: b.companyId, name: `Early ${Math.random().toString(36).slice(2, 7)}`, code: `E_${Math.random().toString(36).slice(2, 8)}`,
    startTime: '06:00:00', endTime: '14:00:00', breakMinutes: 60, weeklyPattern: [1, 2, 3, 4, 5], offPattern: [6],
  });
  await assignDefaultShift(a, { employmentId: e.employmentId, shiftId: shift.id });
  await setRestDay(a, { employmentId: e.employmentId, shiftDate: REST_DAY });
  for (const { date, dayType } of DAYS) {
    await checkIn(a, { employmentId: e.employmentId, date, time: dayType === 'workday' ? '06:00:00' : '08:00:00' });
    await checkOut(a, { employmentId: e.employmentId, date, time: dayType === 'workday' ? '22:00:00' : '17:00:00' });
  }
  return e;
}

/** What the page posts: one value per date in each list, and the figure it showed. */
function form(employmentId: string, days: readonly Day[], over: { shown?: (string | null)[]; extra?: [string, string][] } = {}) {
  const data = new FormData();
  data.set('employmentId', employmentId);
  data.set('leaveTypeId', '');
  data.set('reason', 'Fictional stock take');
  days.forEach((day, i) => {
    data.append('workedDate', day.date);
    data.append('dayType', day.dayType);
    data.append('claimStart', day.start);
    data.append('claimEnd', day.end);
    const shown = over.shown ? over.shown[i] : String(day.days);
    if (shown !== null) data.append('shownDays', shown);
  });
  for (const [name, value] of over.extra ?? []) data.append(name, value);
  return data;
}

const credits = (employmentId: string) =>
  owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employmentId)).orderBy(asc(schema.toilAccrual.workedDate));
const events = (employmentId: string) =>
  owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.eventType, 'toil.accrued'), eq(schema.domainEvent.subjectEmploymentId, employmentId)));
const ledger = (employmentId: string) =>
  owner.db.select({ days: schema.leaveLedger.days }).from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, employmentId));
const written = async (employmentId: string) => [await credits(employmentId), await events(employmentId), await ledger(employmentId)].map((rows) => rows.length);
const grantOf = async (employmentId: string, date: string) => {
  const credit = (await credits(employmentId)).find((c) => c.workedDate === date)!;
  return (await events(employmentId)).find((e) => e.aggregateId === credit.id)!.payload as { hrGrant: Record<string, unknown>; source: string; note: string };
};
const refusal = (work: Promise<unknown>) => work.then(() => { throw new Error('expected a refusal'); }, (error: unknown) => error);

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  await owner.db.insert(schema.holiday).values({ tenantId: b.tenantId, companyId: b.companyId, country: 'MY', holidayDate: HOLIDAY, name: 'Fictional Holiday' });
  ctx = await entitledCtx(b);
  session.get.mockReset();
  session.get.mockResolvedValue(ctx);
  await setToilPolicy(ctx, policy());
});
afterEach(restoreAttendance);

describe('attendance reads: the page adds what the popup added', () => {
  it('one credit, one ledger row and one event per date, and the banner’s figures', async () => {
    const e = await hire();
    const overtime = new Map(await Promise.all(DAYS.map(async ({ date }) => [date, (await leaveCreditGrantDayFactsAction(date, e.employmentId) as { overtimeMinutes: number }).overtimeMinutes] as const)));
    const answer = await grantLeaveCreditRowsAction(form(e.employmentId, DAYS));
    const found = await credits(e.employmentId);
    expect(found.map((c) => [c.workedDate, Number(c.daysCredited), c.otMinutes, c.workedDayKind, c.source, c.note])).toEqual(
      [...DAYS].sort((x, y) => x.date.localeCompare(y.date)).map((d) => [d.date, d.days, d.minutes, d.dayType, 'hr_manual_grant', 'Fictional stock take']),
    );
    expect((await ledger(e.employmentId)).map((row) => Number(row.days)).sort()).toEqual([0.5, 0.5, 1, 1]);
    // As before: exactly these four keys, and nothing about a check that was made.
    for (const d of DAYS)
      expect((await grantOf(e.employmentId, d.date)).hrGrant).toEqual({ claimStart: d.start, claimEnd: d.end, eligibleMinutes: d.minutes, overtimeSuppressedMinutes: overtime.get(d.date) });
    const total = [...overtime.values()].reduce((sum, m) => sum + m, 0);
    expect(total, 'the fixture has overtime to say').toBeGreaterThan(0);
    const suppressed = [...overtime].filter(([, m]) => m > 0).map(([date]) => date).sort();
    expect(answer).toEqual({ navigate: `/admin/leave-config/leave-credit?${new URLSearchParams({ granted: '3', otDate: suppressed.join(','), otMinutes: String(total) })}` });
    expect((await replacementCreditDetails(ctx, { accrualId: found[0].id }))?.attendanceChecked).toBe(true);
  });
});

describe('attendance cannot be read', () => {
  it.each(DAYS)('$name: the day type still shows, the credit is the same, and it says it could not be checked', async (day) => {
    const e = await hire();
    const readable = await readReplacementCreditDayAction(day.date, e.employmentId);
    await breakAttendance([day.date]);
    // The page: the day is read without attendance; the attendance, its review and its records are failed calls, not refusals.
    expect(readable.kind).toBe(day.dayType);
    expect(await readReplacementCreditDayAction(day.date, e.employmentId)).toEqual(readable);
    for (const read of [
      () => leaveCreditGrantDayFactsAction(day.date, e.employmentId),
      () => leaveCreditGrantClaimReviewAction(day.date, '', '', e.employmentId),
      () => readReplacementCreditAttendanceAction(day.date, e.employmentId),
    ]) expect(pgSqlState(await refusal(read()))).toBe('58030');
    // The save.
    expect(await grantLeaveCreditRowsAction(form(e.employmentId, [day]))).toEqual({
      navigate: `/admin/leave-config/leave-credit?${new URLSearchParams({ granted: String(day.days), unchecked: day.date })}`,
    });
    const [credit] = await credits(e.employmentId);
    expect([credit.workedDate, Number(credit.daysCredited), credit.otMinutes, credit.workedDayKind, credit.source]).toEqual([day.date, day.days, day.minutes, day.dayType, 'hr_manual_grant']);
    expect((await ledger(e.employmentId)).map((row) => Number(row.days))).toEqual([day.days]);
    expect((await grantOf(e.employmentId, day.date)).hrGrant).toEqual({ claimStart: day.start, claimEnd: day.end, eligibleMinutes: day.minutes, overtimeSuppressedMinutes: null, attendanceChecked: false });
    expect((await replacementCreditDetails(ctx, { accrualId: credit.id }))?.attendanceChecked).toBe(false);
  });

  it('only that date is unchecked: the others keep their overtime, in the same save', async () => {
    const e = await hire();
    await breakAttendance([REST_DAY]);
    const out = await grantLeaveCreditRows(ctx, { employmentId: e.employmentId, reason: 'x', today: TODAY, rows: [DAYS[0], DAYS[1]].map((d) => ({ workedDate: d.date, dayType: d.dayType, claimStart: d.start, claimEnd: d.end })) });
    expect(out.attendanceUncheckedDates).toEqual([REST_DAY]);
    expect(out.overtimeDates).toEqual([OFF_DAY]);
    expect(out.overtimeSuppressedMinutes).toBeGreaterThan(0);
    expect((await grantOf(e.employmentId, OFF_DAY)).hrGrant).not.toHaveProperty('attendanceChecked');
    expect((await grantOf(e.employmentId, REST_DAY)).hrGrant).toMatchObject({ overtimeSuppressedMinutes: null });
  });

  it.each([
    ['damaged data', 'XX001', 'invalid page in block 0'],
    ['a value that does not decode', '22P02', 'invalid input syntax'],
    ['out of memory', '53200', 'out of memory'],
    ['the read ran out of time', '57014', 'canceling statement due to statement timeout'],
  ])('%s is a failed read too', async (_name, state, message) => {
    const e = await hire();
    await breakAttendance([REST_DAY], state, message);
    expect(await grantLeaveCreditRowsAction(form(e.employmentId, [DAYS[0]]))).toMatchObject({ navigate: expect.stringContaining(`unchecked=${REST_DAY}`) });
  });

  it('leaves the save one transaction: a reviewed credit accepts only an event written by its own', async () => {
    const e = await hire();
    await breakAttendance([REST_DAY]);
    const own = await withTenant(ctx, async (tx) => {
      await grantLeaveCreditRowsTx(tx, ctx, { employmentId: e.employmentId, reason: 'x', today: TODAY, rows: [DAYS[0], DAYS[1]].map((d) => ({ workedDate: d.date, dayType: d.dayType, claimStart: d.start, claimEnd: d.end })) });
      return tx.execute<{ own: boolean }>(sql`select xmin = pg_current_xact_id()::xid as own from public.domain_event where subject_employment_id = ${e.employmentId}::uuid and event_type = 'toil.accrued'`);
    });
    expect([...own].map((row) => row.own)).toEqual([true, true]);
  });

  it('⚠️ payroll not started: the credit is added, and payroll then leaves that day’s overtime out', async () => {
    // Paid overtime by law (RM 3,000), so a day that is not credited is paid in cash. The credit is one added while the
    // company allowed it (29246f3d point 4): nobody can add a new one to such an employee.
    const [credited, paid] = [await hire('Credited Worker', 3000), await hire('Paid Worker', 3000)];
    await breakAttendance(DAYS.map((d) => d.date));
    expect(await creditedBeforeTheOneRule(credited.employmentId, () => grantLeaveCreditRowsAction(form(credited.employmentId, DAYS)))).toHaveProperty('navigate');
    await restoreAttendance();
    const { batchId } = await createBatch(ctx, { companyId: b.companyId, payPeriod: PERIOD });
    await prefillOvertimeFromAttendance(ctx, { batchId });
    const inputs = await owner.db.select({ employmentId: schema.payrollInput.employmentId, overtime: schema.payrollInput.overtimeAmount }).from(schema.payrollInput).where(eq(schema.payrollInput.batchId, batchId));
    const cash = (id: string) => Number(inputs.find((i) => i.employmentId === id)?.overtime ?? 0);
    expect(cash(paid.employmentId), 'the same days are worth cash where no credit was added').toBeGreaterThan(0);
    expect(cash(credited.employmentId)).toBe(0);
  });

  it('⚠️ payroll started: refused, because overtime nobody can read may already have been paid (D8)', async () => {
    const e = await hire();
    await createBatch(ctx, { companyId: b.companyId, payPeriod: PERIOD });
    await breakAttendance([REST_DAY]);
    const answer = await grantLeaveCreditRowsAction(form(e.employmentId, [DAYS[0]]));
    expect(answer).toHaveProperty('error');
    expect((answer as { error: string }).error).toMatch(new RegExp(`${REST_DAY} could not be read.*payroll for that month has already been started`));
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
  });
});

describe('still refused, and nothing is written', () => {
  it.each([
    ['no permission', '42501'],
    ['a rule of the database', 'P0001'],
    ['a missing table', '42P01'],
    ['a cancelled request', '57014'],
  ])('%s is not a failed read', async (_name, state) => {
    const e = await hire();
    await breakAttendance([REST_DAY], state);
    const answer = await grantLeaveCreditRowsAction(form(e.employmentId, [DAYS[0]]));
    expect(answer).toHaveProperty('error');
    // Never the database's own words.
    expect((answer as { error: string }).error).not.toMatch(/Fictional attendance fault|select |attendance_date/i);
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
    // On the page, no permission is an answer that blocks, not a read that failed.
    if (state === '42501') {
      expect(await leaveCreditGrantDayFactsAction(REST_DAY, e.employmentId)).toEqual({ state: 'unavailable', reason: 'unavailable' });
      expect(await leaveCreditGrantClaimReviewAction(REST_DAY, '', '', e.employmentId)).toEqual({ basis: 'unavailable', reason: 'unavailable' });
    }
  });

  it.each([false, true])('another company’s administrator, a non-administrator and one’s own record (attendance unreadable: %s)', async (unreadable) => {
    const e = await hire();
    const other = await createCompany(ctx, { legalName: 'Fictional Other Sdn Bhd', country: 'MY', currency: 'MYR' });
    if (unreadable) await breakAttendance([REST_DAY]);
    const [someone] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional Other HR', primaryEmail: 'other-hr@example.test' }).returning({ id: schema.person.id });
    const userId = await createAppUser(b.tenantId, someone.id, 'hr_admin');
    await owner.db.update(schema.roleAssignment).set({ companyId: other.id }).where(eq(schema.roleAssignment.appUserId, userId));
    const outsiders: SessionContext[] = [
      { ...ctx, userId, personId: someone.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: other.id }] },
      { ...ctx, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] },
      { ...ctx, personId: e.personId },
    ];
    const row = { workedDate: REST_DAY, dayType: 'rest_day' as const, claimStart: '09:00', claimEnd: '13:00', shownDays: 0.5 };
    for (const who of outsiders) expect(await refusal(grantLeaveCreditRows(who, { employmentId: e.employmentId, rows: [row], reason: 'x', today: TODAY }))).toBeInstanceOf(ToilSweepForbiddenError);
    // Neither read shows them the day either; one's own day is not a secret.
    for (const who of outsiders.slice(0, 2)) {
      expect(await refusal(leaveCreditGrantDay(who, { employmentId: e.employmentId, workedDate: REST_DAY }))).toBeInstanceOf(ToilSweepForbiddenError);
      expect(await refusal(leaveCreditAttendanceRecords(who, { employmentId: e.employmentId, workedDate: REST_DAY }))).toBeInstanceOf(ToilSweepForbiddenError);
    }
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
  });

  it.each([false, true])('the module switched off (attendance unreadable: %s)', async (unreadable) => {
    const e = await hire();
    if (unreadable) await breakAttendance([REST_DAY]);
    await setModule(b.tenantId, 'toil', 'disabled');
    const off = await entitledCtx(b);
    session.get.mockResolvedValue(off);
    expect(await grantLeaveCreditRowsAction(form(e.employmentId, [DAYS[0]]))).toHaveProperty('error');
    expect(await refusal(leaveCreditGrantDay(off, { employmentId: e.employmentId, workedDate: REST_DAY }))).toBeInstanceOf(ModuleNotEnabledError);
    expect(await refusal(leaveCreditAttendanceRecords(off, { employmentId: e.employmentId, workedDate: REST_DAY }))).toBeInstanceOf(ModuleNotEnabledError);
    expect(await leaveCreditGrantDayFactsAction(REST_DAY, e.employmentId)).toEqual({ state: 'unavailable', reason: 'unavailable' });
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
  });

  it('⚠️ a post cannot say "unreadable": with attendance readable, overtime and payroll started still refuse', async () => {
    const e = await hire();
    await createBatch(ctx, { companyId: b.companyId, payPeriod: PERIOD });
    const answer = await grantLeaveCreditRowsAction(form(e.employmentId, [DAYS[0]], { extra: [['attendanceUnreadable', 'true'], ['unreadable', REST_DAY], ['attendanceChecked', 'false'], ['overtimeSuppressedMinutes', '0']] }));
    expect((answer as { error: string }).error).toMatch(/has overtime recorded, and payroll for that month has already been started/);
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
  });
});

describe('the credit saved is the credit shown', () => {
  const figure = { workedDate: REST_DAY, claimStart: '09:00', claimEnd: '13:00', minutes: 240, days: 0.5 };

  it.each([
    ['another figure', '1'],
    ['no figure', ''],
    ['the field left out', null],
    ['something that is not a figure', '0.5; drop'],
  ])('%s: nothing is saved and the figure worked out comes back', async (_name, shown) => {
    const e = await hire();
    expect(await grantLeaveCreditRowsAction(form(e.employmentId, [DAYS[0], DAYS[1]], { shown: [shown, '1'] }))).toEqual(
      shown === null
        // A list one value short is read by position, so the second date is the one without a figure.
        ? { figures: [figure, { workedDate: OFF_DAY, claimStart: '09:00', claimEnd: '17:00', minutes: 480, days: 1 }] }
        : { figures: [figure] },
    );
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
    // Shown the new figure, the same rows go through.
    expect(await grantLeaveCreditRowsAction(form(e.employmentId, [DAYS[0], DAYS[1]]))).toHaveProperty('navigate');
    expect((await credits(e.employmentId)).map((c) => Number(c.daysCredited)).sort()).toEqual([0.5, 1]);
  });

  it('a company that changed its rule while the page was open', async () => {
    const e = await hire();
    await setToilPolicy(ctx, policy({ extendedFullDayMinutes: 600 }));
    expect(await grantLeaveCreditRowsAction(form(e.employmentId, [DAYS[1]]))).toEqual({ figures: [{ workedDate: OFF_DAY, claimStart: '09:00', claimEnd: '17:00', minutes: 480, days: 0.5 }] });
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
  });

  it('a refusal comes before a figure: a date that is already credited says so', async () => {
    const e = await hire();
    await grantLeaveCreditRowsAction(form(e.employmentId, [DAYS[0]]));
    expect(await grantLeaveCreditRowsAction(form(e.employmentId, [DAYS[0]], { shown: ['1'] }))).toMatchObject({ error: expect.stringContaining(REST_DAY) });
    expect(await credits(e.employmentId)).toHaveLength(1);
  });
});

describe('View Attendance Records', () => {
  it('every live record in order with its place by name, no coordinates, and never a voided one', async () => {
    const e = await hire();
    const [site] = await owner.db.insert(schema.clockingLocation).values({ tenantId: b.tenantId, name: 'Fictional Branch', lat: 3.123456, lng: 101.654321, radiusM: 100 }).returning({ id: schema.clockingLocation.id });
    const [day] = await owner.db.select({ id: schema.attendance.id }).from(schema.attendance).where(and(eq(schema.attendance.employmentId, e.employmentId), eq(schema.attendance.attendanceDate, REST_DAY)));
    const punch = (at: string, direction: 'in' | 'out', over: Partial<typeof schema.attendancePunch.$inferInsert> = {}) => ({ tenantId: b.tenantId, attendanceId: day.id, employmentId: e.employmentId, attendanceDate: REST_DAY, punchAt: at, direction, ...over });
    await owner.db.delete(schema.attendancePunch).where(eq(schema.attendancePunch.attendanceId, day.id));
    await owner.db.insert(schema.attendancePunch).values([
      punch('17:00:00', 'out'),
      punch('13:00:00', 'in', { clockingLocationId: site.id, lat: 3.123456, lng: 101.654321 }),
      punch('08:00:00', 'in', { clockingLocationId: site.id, lat: 3.123456, lng: 101.654321 }),
      punch('12:00:00', 'out'),
      punch('19:30:00', 'out', { voidedAt: new Date(), voidedBy: 'fictional', voidReason: 'Clocked by mistake' }),
    ]);
    const shown = await readReplacementCreditAttendanceAction(REST_DAY, e.employmentId);
    expect(shown).toMatchObject({ employee: { name: 'Fictional Worker', code: expect.any(String) }, recordPresent: true, clockIn: '08:00:00', clockOut: '17:00:00', kind: 'rest_day', approvedOtPlan: null });
    expect(shown.employee.companyName.length).toBeGreaterThan(0);
    expect(shown.records).toEqual([
      { at: '08:00:00', direction: 'in', place: 'Fictional Branch', nextDay: false },
      { at: '12:00:00', direction: 'out', place: null, nextDay: false },
      { at: '13:00:00', direction: 'in', place: 'Fictional Branch', nextDay: false },
      { at: '17:00:00', direction: 'out', place: null, nextDay: false },
    ]);
    expect(JSON.stringify(shown)).not.toMatch(/3\.1234|101\.654/);
  });

  it('a date without attendance is an answer, not a failure; a date that is no date is refused', async () => {
    const e = await hire();
    expect(await readReplacementCreditAttendanceAction(weekdayIn(2), e.employmentId)).toMatchObject({ recordPresent: false, clockIn: null, clockOut: null, records: [], kind: 'workday', shiftStart: '06:00:00', shiftEnd: '14:00:00' });
    await expect(readReplacementCreditAttendanceAction('09-08-2026', e.employmentId)).rejects.toThrow(/valid date/);
    await expect(readReplacementCreditAttendanceAction(REST_DAY, '')).rejects.toThrow();
  });
});
