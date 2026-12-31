/**
 * Board 08baa4ba — HR enters how many days a Replacement Credit is: the save, as the page posts it, on a real roster and as the
 * application role.
 *
 * ⚠️ MONEY. A credit takes the place of that date's overtime pay. What is pinned:
 *  (1) the days are HR's: no attendance, one clock time, attendance that cannot be read and a full day all give the days typed;
 *  (2) what is posted is taken as it is or refused, never rounded or filled in, and one save adds all of its dates or none;
 *  (3) every check that has nothing to do with attendance still refuses, whatever is posted;
 *  (4) payroll leaves the credited day's overtime out, an unused credit is paid by its days, and a reversal gives the day back;
 *  (5) no reader takes the stored minutes for time worked;
 *  (6) whether HR enters days or times is the server setting's to say: off unless it lists the customer, the save of the other kind is
 *      refused in words, and the credits HR added stay as they are when it is switched off.
 *
 * Calculated overtime and overtime reserved for pay are in declared-credit-overtime-08baa4ba.test.ts. Fictional people and dates.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, asc, eq, gt } from 'drizzle-orm';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';

const session = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()), getSession: session.get }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return { getLocale: async () => 'en', getTranslations: async (namespace: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never }) };
});

import { grantLeaveCreditRowsAction, readReplacementCreditDatesAction, readReplacementCreditDetailsAction } from '../app/admin/leave-config/leave-credit/actions';
import { createCompany } from '../core/admin';
import { checkIn, checkOut, requestAttendanceCorrection } from '../core/attendance';
import { setCompensation } from '../core/comp';
import { ClaimOverlapError } from '../core/credit-ot-overlap';
import { ModuleNotEnabledError } from '../core/entitlements';
import { grantDeclaredLeaveCredits, leaveCreditDates, replacementCreditDaysFrom, type DeclaredLeaveCreditsInput } from '../core/leave-credit-declared';
import { lockLeaveDependencyConfigurationTx } from '../core/leave-dependency-lock';
import { LeaveCreditDayTypeMismatchError, submitLeaveCreditRequest } from '../core/leave-credit-request';
import { hireEmployee } from '../core/org';
import { ownCreditScreenFacts } from '../core/own-leave-screens';
import { createBatch, prefillOvertimeFromAttendance } from '../core/payroll';
import { leaveBalances, replacementLeaveLedger } from '../core/read';
import { assignDefaultShift, createShift, setRestDay } from '../core/roster';
import {
  assertNoDependentAttendanceCreditTx,
  LeaveCreditError,
  reverseLeaveCredit,
  runToilExpiry,
  setToilPolicy,
  ToilDisabledError,
  ToilFirstScheduleConsentRequiredError,
  ToilNotEligibleError,
  ToilOrdinaryWorkingDayError,
  ToilSweepForbiddenError,
  type ToilPolicyInput,
} from '../core/toil';
import { todayInKualaLumpur } from '../lib/hr-date';
import en from '../messages/en.json';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, setModule, type Base } from './harness';
import { seedAttendanceSubmissionBase } from './helpers/attendance-submission-fixture';
import { holdLock } from './helpers/leave-settings-turn';
import { observeStatements } from './helpers/statement-observer';
import { breakAttendance, restoreAttendance } from './helpers/unreadable-attendance';

let b: Base;
let ctx: SessionContext;

const SETTING = 'AIHR_REPLACEMENT_CREDIT_HR_DAYS_TENANTS';
/** The three values the form with typed times posts for a date. */
const TIMES: [string, string][] = [['claimStart', '09:00'], ['claimEnd', '13:00'], ['shownDays', '0.5']];
const TODAY = todayInKualaLumpur();
/** Last month: every date below is past, and none is in a payroll until a test starts one. */
const PERIOD = (() => {
  const [y, m] = TODAY.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
})();
const weekdayIn = (isoWeekday: number, nth = 1) => {
  const first = new Date(`${PERIOD}-01T00:00:00Z`).getUTCDay() || 7;
  return `${PERIOD}-${String(1 + ((isoWeekday - first + 7) % 7) + (nth - 1) * 7).padStart(2, '0')}`;
};
/** Four rest days: worked 08:00 to 17:00, a clock-in only, no attendance, and one more worked day a test can make unreadable. */
const WORKED = weekdayIn(7, 1);
const NO_CLOCK_OUT = weekdayIn(7, 2);
const NO_RECORDS = weekdayIn(7, 3);
const UNREADABLE = weekdayIn(7, 4);
const RESTS = [WORKED, NO_CLOCK_OUT, NO_RECORDS, UNREADABLE];
/** Saturday, off by the shift, worked; and a Wednesday worked exactly its shift, so it has no hours after it. */
const OFF_DAY = weekdayIn(6);
const WORKDAY = weekdayIn(3);

const policy = (over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false,
  autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true, extendedHoursEnabled: true, extendedHalfDayMinutes: 240,
  extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0, ...over,
});

async function hire(name = 'Fictional Worker', basicSalary = 9000) {
  const a = adminCtx(b);
  const e = await hireEmployee(a, {
    person: { fullName: name, primaryEmail: `c08b_${Math.random().toString(36).slice(2)}@example.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  await setCompensation(a, { employmentId: e.employmentId, basicSalary, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  const shift = await createShift(a, {
    companyId: b.companyId, name: `Early ${Math.random().toString(36).slice(2, 7)}`, code: `E_${Math.random().toString(36).slice(2, 8)}`,
    startTime: '06:00:00', endTime: '14:00:00', breakMinutes: 60, weeklyPattern: [1, 2, 3, 4, 5], offPattern: [6],
  });
  await assignDefaultShift(a, { employmentId: e.employmentId, shiftId: shift.id });
  for (const shiftDate of RESTS) await setRestDay(a, { employmentId: e.employmentId, shiftDate });
  const clock = async (date: string, start: string, end: string | null) => {
    await checkIn(a, { employmentId: e.employmentId, date, time: start });
    if (end) await checkOut(a, { employmentId: e.employmentId, date, time: end });
  };
  await clock(WORKED, '08:00:00', '17:00:00');
  await clock(NO_CLOCK_OUT, '08:00:00', null);
  await clock(UNREADABLE, '08:00:00', '17:00:00');
  await clock(OFF_DAY, '08:00:00', '17:00:00');
  await clock(WORKDAY, '06:00:00', '14:00:00');
  return e;
}

type Entry = [date: string, days: string, dayType?: string];
/** What the page posts: one value per date in each list, the days as they were typed. */
function form(employmentId: string, entries: readonly Entry[], extra: [string, string][] = []) {
  const data = new FormData();
  data.set('employmentId', employmentId);
  data.set('reason', 'Fictional stock take');
  for (const [date, days, dayType = 'rest_day'] of entries) {
    data.append('workedDate', date);
    data.append('dayType', dayType);
    data.append('creditedDays', days);
  }
  for (const [name, value] of extra) data.append(name, value);
  return data;
}
const save = (employmentId: string, entries: readonly Entry[], extra?: [string, string][]) => grantLeaveCreditRowsAction(form(employmentId, entries, extra));
const errorOf = async (answer: Promise<unknown>) => ((await answer) as { error: string }).error;
const input = (employmentId: string, entries: readonly Entry[], over: Partial<DeclaredLeaveCreditsInput> = {}): DeclaredLeaveCreditsInput => ({
  employmentId, reason: 'x', today: TODAY,
  rows: entries.map(([workedDate, creditedDays, dayType = 'rest_day']) => ({ workedDate, creditedDays, dayType: dayType as DeclaredLeaveCreditsInput['rows'][number]['dayType'] })),
  ...over,
});

const credits = (employmentId: string) =>
  owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employmentId)).orderBy(asc(schema.toilAccrual.workedDate));
const events = (employmentId: string) =>
  owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.eventType, 'toil.accrued'), eq(schema.domainEvent.subjectEmploymentId, employmentId)));
const ledger = (employmentId: string) => owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, employmentId));
const written = async (employmentId: string) => [await credits(employmentId), await events(employmentId), await ledger(employmentId)].map((rows) => rows.length);
const selfOf = async (e: { personId: string }): Promise<SessionContext> =>
  ({ ...ctx, userId: await createAppUser(b.tenantId, e.personId, 'employee'), personId: e.personId, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] });
const refusal = (work: Promise<unknown>) => work.then(() => { throw new Error('expected a refusal'); }, (error: unknown) => error as Error);

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedAttendanceSubmissionBase();
  vi.stubEnv(SETTING, b.tenantId);
  await setModule(b.tenantId, 'toil', 'active');
  ctx = await entitledCtx(b);
  session.get.mockReset();
  session.get.mockResolvedValue(ctx);
  await setToilPolicy(ctx, policy());
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await restoreAttendance();
});

describe('the days are HR’s, whatever attendance holds', () => {
  it('no records, one clock time, a failed read and a full day: the same days typed, the same credit', async () => {
    const e = await hire();
    const shown = await readReplacementCreditDatesAction([NO_RECORDS, NO_CLOCK_OUT, WORKED], e.employmentId);
    // In the order asked.
    expect(shown).toEqual([
      { workedDate: NO_RECORDS, read: true, clockIn: null, clockOut: null, overtime: 'none', overtimeClaimed: false },
      { workedDate: NO_CLOCK_OUT, read: true, clockIn: '08:00:00', clockOut: null, overtime: 'none', overtimeClaimed: false },
      { workedDate: WORKED, read: true, clockIn: '08:00:00', clockOut: '17:00:00', overtime: 'recorded', overtimeClaimed: false },
    ]);

    const answer = await save(e.employmentId, [WORKED, NO_CLOCK_OUT, NO_RECORDS].map((date): Entry => [date, '1.5']));
    // The dates are one question, so one that cannot be read leaves them all unread; that is told apart from no attendance.
    await breakAttendance([UNREADABLE]);
    expect(await readReplacementCreditDatesAction([UNREADABLE, OFF_DAY], e.employmentId)).toEqual([{ workedDate: UNREADABLE, read: false }, { workedDate: OFF_DAY, read: false }]);
    const unread = await save(e.employmentId, [[UNREADABLE, '1.5']]);
    const found = await credits(e.employmentId);
    expect(found.map((c) => [c.workedDate, Number(c.daysCredited), c.workedDayKind, c.dayType, c.source, c.note])).toEqual(
      RESTS.map((date) => [date, 1.5, 'rest_day', null, 'hr_manual_grant', 'Fictional stock take']),
    );
    // The row must hold minutes: the days at 480 a day.
    expect(found.map((c) => c.otMinutes)).toEqual([720, 720, 720, 720]);
    expect((await ledger(e.employmentId)).map((row) => Number(row.days))).toEqual([1.5, 1.5, 1.5, 1.5]);

    const granted = new Map((await events(e.employmentId)).map((event) => [found.find((c) => c.id === event.aggregateId)!.workedDate, event]));
    const overtime = Number((granted.get(WORKED)!.payload as { hrGrant: { overtimeSuppressedMinutes: number } }).hrGrant.overtimeSuppressedMinutes);
    expect(overtime, 'the fixture has overtime to say').toBeGreaterThan(0);
    for (const [date, hrGrant] of [
      [WORKED, { declaredDays: 1.5, overtimeSuppressedMinutes: overtime }],
      [NO_CLOCK_OUT, { declaredDays: 1.5, overtimeSuppressedMinutes: 0 }],
      [NO_RECORDS, { declaredDays: 1.5, overtimeSuppressedMinutes: 0 }],
      // Nobody knows its overtime: never recorded as none.
      [UNREADABLE, { declaredDays: 1.5, overtimeSuppressedMinutes: null, attendanceChecked: false }],
    ] as const) {
      const event = granted.get(date)!;
      expect(event, date).toMatchObject({ actorType: 'user', actorId: b.adminUserId, payload: { source: 'hr_manual_grant', hrGrant, conversionRule: { days: 'declared' } } });
      expect((event.payload as { hrGrant: unknown }).hrGrant, date).toEqual(hrGrant);
    }
    const list = (query: Record<string, string>) => ({ navigate: `/admin/leave-config/leave-credit?${new URLSearchParams(query)}` });
    expect(answer).toEqual(list({ granted: '4.5', otDate: WORKED, otMinutes: String(overtime) }));
    expect(unread).toEqual(list({ granted: '1.5', unchecked: UNREADABLE }));
  });

  it('half a day, one, one and a half and 31 are taken as they are', async () => {
    const e = await hire();
    expect(await save(e.employmentId, [[WORKED, '0.5'], [NO_CLOCK_OUT, '1'], [NO_RECORDS, '1.5'], [UNREADABLE, '31']])).toHaveProperty('navigate');
    expect((await credits(e.employmentId)).map((c) => Number(c.daysCredited))).toEqual([0.5, 1, 1.5, 31]);
  });

  it('a working day the company allows needs no hours after the shift', async () => {
    const e = await hire();
    expect(await save(e.employmentId, [[WORKDAY, '1', 'workday']])).toHaveProperty('navigate');
    expect((await credits(e.employmentId)).map((c) => [c.workedDate, Number(c.daysCredited), c.workedDayKind])).toEqual([[WORKDAY, 1, 'workday']]);
  });

  it('figures posted beside the days change nothing', async () => {
    const e = await hire();
    expect(await save(e.employmentId, [[WORKED, '2']], [['otMinutes', '60'], ['daysCredited', '0.5']])).toHaveProperty('navigate');
    expect((await credits(e.employmentId)).map((c) => Number(c.daysCredited))).toEqual([2]);
  });
});

describe('what cannot be used is refused, and the whole save with it', () => {
  it.each(['0', '0.0', '-1', '0.3', '0.25', '1.75', '31.5', '32', '100', '1e1', '0x1', '1,5', 'one', '', 'NaN', 'Infinity', '٢'])('%j days', async (days) => {
    const e = await hire();
    // A good date first: it is not added either.
    expect(await errorOf(save(e.employmentId, [[WORKED, '1'], [NO_RECORDS, days]]))).toBe(`Enter the credited days for ${NO_RECORDS} in half days, from 0.5 to 31.`);
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
  });

  it('days without a date, a date twice, no reason, no date at all, and no day type', async () => {
    const e = await hire();
    expect(await errorOf(save(e.employmentId, [[WORKED, '1'], ['', '1']]))).toBe('Enter the date worked for every row.');
    expect(await errorOf(save(e.employmentId, [[WORKED, '1'], [WORKED, '1']]))).toBe(`Each date can be entered only once: ${WORKED}.`);
    expect(await errorOf(save(e.employmentId, []))).toBe('Add at least one date worked.');
    expect(await errorOf(save(e.employmentId, [[WORKED, '1', 'any']]))).toBe(`The day type for ${WORKED} is missing. Choose the date again.`);
    const unexplained = form(e.employmentId, [[WORKED, '1']]);
    unexplained.set('reason', '  ');
    expect(await errorOf(grantLeaveCreditRowsAction(unexplained))).toMatch(/reason is required/);
    // A list one value short is read by position, so the second date is the one without days.
    const short = form(e.employmentId, [[WORKED, '1']]);
    short.append('workedDate', NO_RECORDS);
    short.append('dayType', 'rest_day');
    expect(await errorOf(grantLeaveCreditRowsAction(short))).toContain(NO_RECORDS);
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
  });
});

describe('while the leave settings are in use', () => {
  it('the save says so and what to do, and writes nothing', async () => {
    const e = await hire();
    const held = await holdLock(ctx, (tx) => lockLeaveDependencyConfigurationTx(tx, b.tenantId));
    try {
      expect(await errorOf(save(e.employmentId, [[WORKED, '1']]))).toBe(en.admin.leaveSettingsBusy.refused.replace('{work}', en.admin.leaveSettingsBusy.other));
    } finally {
      await held.release();
    }
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
    expect(await save(e.employmentId, [[WORKED, '1']])).toHaveProperty('navigate');
  });
});

describe('whether HR enters days or times is the server setting’s to say', () => {
  it('times, unless the setting lists this customer and every entry is an id', () => {
    const [ours, another] = [b.tenantId, randomUUID()];
    for (const [value, expected] of [
      [undefined, 'times'], ['', 'times'], ['  ', 'times'], [',', 'times'],
      ['on', 'times'], [`${ours},on`, 'times'], [`${ours},`, 'times'], [`${ours};${another}`, 'times'],
      [Array.from({ length: 201 }, () => ours).join(), 'times'],
      [another, 'times'],
      [ours, 'hr'], [`${another},${ours}`, 'hr'], [` ${another} ,  ${ours.toUpperCase()} `, 'hr'],
    ] as const) {
      vi.stubEnv(SETTING, value);
      expect(replacementCreditDaysFrom(ctx), JSON.stringify(value)).toBe(expected);
    }
    // Capitals on the other side as well.
    vi.stubEnv(SETTING, ours);
    expect(replacementCreditDaysFrom({ tenantId: ours.toUpperCase() })).toBe('hr');
  });

  it('a page that was open while this was switched is refused in words, both ways, and nothing is written', async () => {
    const e = await hire();
    const changed = { error: en.admin.leaveCredit.page.formChanged };
    expect(changed.error).toMatch(/Open the page again/);
    const timed = () => grantLeaveCreditRowsAction(form(e.employmentId, [], [['workedDate', WORKED], ['dayType', 'rest_day'], ...TIMES]));
    // On: the form with times, and any one of its values beside days.
    expect(await timed()).toEqual(changed);
    for (const value of TIMES) expect(await save(e.employmentId, [[WORKED, '1']], [value]), value[0]).toEqual(changed);
    // Off, or on for another customer only: the form with days, and days beside times. The service behind it refuses as well.
    for (const listed of [undefined, randomUUID()]) {
      vi.stubEnv(SETTING, listed);
      expect(await save(e.employmentId, [[WORKED, '1']])).toEqual(changed);
      expect(await save(e.employmentId, [[WORKED, '1']], TIMES)).toEqual(changed);
      const refused = await refusal(grantDeclaredLeaveCredits(ctx, input(e.employmentId, [[WORKED, '1']])));
      expect(refused).toBeInstanceOf(LeaveCreditError);
      expect(refused.message).toMatch(/cannot be entered here/);
    }
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
    // Off is the form as it was: the credit comes from its times.
    expect(await timed()).toHaveProperty('navigate');
    expect((await credits(e.employmentId)).map((c) => [Number(c.daysCredited), c.otMinutes])).toEqual([[0.5, 240]]);
  });

  it('switched off again, the credits HR added count, read and keep that overtime out of payroll as before', async () => {
    await setToilPolicy(ctx, policy({ allowFirstScheduleEligible: true }));
    const [credited, paid] = [await hire('Credited Worker', 3000), await hire('Paid Worker', 3000)];
    // Every day either of them worked outside the shift is credited, and one without attendance.
    const entered: Entry[] = [[WORKED, '0.5'], [NO_RECORDS, '1.5'], [UNREADABLE, '1'], [OFF_DAY, '1', 'off_day']];
    expect(await save(credited.employmentId, entered, [['firstScheduleConsent', 'on']])).toHaveProperty('navigate');
    const ids = (await credits(credited.employmentId)).map((c) => c.id);
    const self = await selfOf(credited);
    const { batchId } = await createBatch(ctx, { companyId: b.companyId, payPeriod: PERIOD });
    const everything = async () => {
      await prefillOvertimeFromAttendance(ctx, { batchId });
      return {
        balances: await leaveBalances(self, credited.employmentId, 'en'),
        card: await replacementLeaveLedger(self, credited.employmentId),
        list: await ownCreditScreenFacts(self),
        details: await Promise.all(ids.map((accrualId) => readReplacementCreditDetailsAction({ accrualId }))),
        payroll: await owner.db.select({ employmentId: schema.payrollInput.employmentId, overtime: schema.payrollInput.overtimeAmount }).from(schema.payrollInput)
          .where(eq(schema.payrollInput.batchId, batchId)).orderBy(asc(schema.payrollInput.employmentId)),
      };
    };
    const on = await everything();
    // There is something to compare: four days, said to be HR's, and overtime that is cash only where no credit was added.
    expect(on.card).toMatchObject({ active: entered.length, rows: entered.map(() => ({ enteredByHr: true })) });
    expect(on.balances.length).toBeGreaterThan(0);
    expect(on.details).toMatchObject(ids.map(() => ({ ok: true, value: { countedMinutes: null, rule: { kind: 'entered' } } })));
    const cash = (id: string) => Number(on.payroll.find((row) => row.employmentId === id)?.overtime ?? 0);
    expect([cash(credited.employmentId), cash(paid.employmentId) > 0]).toEqual([0, true]);
    // HR of this company alone opens the same card in Request on Behalf, under their own rights: it says the same.
    const [someone] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional Company HR', primaryEmail: 'company-hr@example.test' }).returning({ id: schema.person.id });
    const userId = await createAppUser(b.tenantId, someone.id, 'hr_admin');
    await owner.db.update(schema.roleAssignment).set({ companyId: b.companyId }).where(eq(schema.roleAssignment.appUserId, userId));
    const companyHr: SessionContext = { ...ctx, userId, personId: someone.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: b.companyId }] };
    expect(await replacementLeaveLedger(companyHr, credited.employmentId)).toEqual(on.card);

    vi.stubEnv(SETTING, undefined);
    expect(replacementCreditDaysFrom(ctx)).toBe('times');
    expect(await everything()).toEqual(on);
  });

  it('payroll, date by date: a credited date pays nothing, and the one left out pays exactly its own overtime', async () => {
    await setToilPolicy(ctx, policy({ allowFirstScheduleEligible: true }));
    // RM 3,000 a month: a day's pay is a 26th of it, RM 115.38, and an hour's an eighth of that, RM 14.42. Each of the three days worked
    // was 08:00 to 17:00 with an hour's break, so 8 hours: a rest day pays one day's pay, and the off day 8 hours at 1.5, RM 173.04.
    const SALARY = 3000;
    const HOURS = 17 - 8 - 1;
    const sen = (amount: number) => Number(amount.toFixed(2));
    const REST = sen(SALARY / 26);
    const OFF = sen(HOURS * 1.5 * sen(REST / 8));
    expect([REST, OFF]).toEqual([115.38, 173.04]);
    const entered: Entry[] = [[WORKED, '0.5'], [NO_RECORDS, '1.5'], [UNREADABLE, '1'], [OFF_DAY, '1', 'off_day']];
    const dates = entered.map(([date]) => date);
    // Everybody worked the same days. One has a credit for every date, four for all but one, and one has none.
    const people: { employmentId: string; left: string[] }[] = [];
    for (const left of [[], ...dates.map((date) => [date]), dates]) {
      const { employmentId } = await hire(`Fictional Worker ${people.length}`, SALARY);
      const rows = entered.filter(([date]) => !left.includes(date));
      if (rows.length > 0) expect(await save(employmentId, rows, [['firstScheduleConsent', 'on']])).toHaveProperty('navigate');
      people.push({ employmentId, left });
    }
    const recorded = await owner.db.select().from(schema.attendance).where(gt(schema.attendance.otMinutes, 0));
    for (const { employmentId } of people)
      expect(recorded.filter((day) => day.employmentId === employmentId).map((day) => [day.attendanceDate, day.dayType, day.otMinutes]).sort())
        .toEqual([[WORKED, 'rest_day', HOURS * 60], [UNREADABLE, 'rest_day', HOURS * 60], [OFF_DAY, 'workday', HOURS * 60]].sort());

    const expected = people.map(({ left }) => {
      const [rests, off] = [left.filter((date) => date === WORKED || date === UNREADABLE).length, left.includes(OFF_DAY)];
      return {
        left, overtime: sen(rests * REST + (off ? OFF : 0)),
        paidFor: [...(off ? [['workday', HOURS, OFF]] : []), ...(rests > 0 ? [['rest_day', rests, sen(rests * REST)]] : [])],
      };
    });
    const { batchId } = await createBatch(ctx, { companyId: b.companyId, payPeriod: PERIOD });
    for (const listed of [b.tenantId, undefined]) {
      vi.stubEnv(SETTING, listed);
      await prefillOvertimeFromAttendance(ctx, { batchId });
      const inputs = await owner.db.select().from(schema.payrollInput).where(eq(schema.payrollInput.batchId, batchId));
      expect(people.map(({ employmentId, left }) => {
        const input = inputs.find((row) => row.employmentId === employmentId);
        return { left, overtime: Number(input?.overtimeAmount ?? 0), paidFor: (input?.otDerivation?.lines ?? []).map((line) => [line.kind, line.qty, line.amount]) };
      }), listed ? 'setting on' : 'setting off').toEqual(expected);
    }
  });
});

describe('every check that is not about attendance still refuses', () => {
  it('own record, a non-administrator, another company’s administrator; and none of the last two is shown attendance', async () => {
    const e = await hire();
    const other = await createCompany(ctx, { legalName: 'Fictional Other Sdn Bhd', country: 'MY', currency: 'MYR' });
    const [someone] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional Other HR', primaryEmail: 'other-hr@example.test' }).returning({ id: schema.person.id });
    const userId = await createAppUser(b.tenantId, someone.id, 'hr_admin');
    await owner.db.update(schema.roleAssignment).set({ companyId: other.id }).where(eq(schema.roleAssignment.appUserId, userId));
    const outsiders: SessionContext[] = [
      { ...ctx, userId, personId: someone.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: other.id }] },
      { ...ctx, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] },
    ];
    for (const who of [...outsiders, { ...ctx, personId: e.personId }])
      expect(await refusal(grantDeclaredLeaveCredits(who, input(e.employmentId, [[WORKED, '1']])))).toBeInstanceOf(ToilSweepForbiddenError);
    for (const who of outsiders) expect(await refusal(leaveCreditDates(who, { employmentId: e.employmentId, dates: [WORKED] }))).toBeInstanceOf(ToilSweepForbiddenError);
    // The same through the page’s own post.
    session.get.mockResolvedValue(outsiders[0]);
    expect(await save(e.employmentId, [[WORKED, '1']])).toHaveProperty('error');
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
  });

  it('the module, the company’s own switch, service dates, a future date and another day type', async () => {
    const e = await hire();
    const refused = async (entries: Entry[], who = ctx) => refusal(grantDeclaredLeaveCredits(who, input(e.employmentId, entries)));
    expect((await refused([[WORKED, '1'], ['2023-12-31', '1']])).message).toMatch(/within this employee's service.*2023-12-31/);
    expect((await refused([['2999-01-06', '1']])).message).toMatch(/future/);
    expect((await refused([['2026-02-30', '1']])).message).toBe('Enter the date worked for every row.');
    const mismatch = await refused([[OFF_DAY, '1', 'rest_day']]);
    expect(mismatch).toBeInstanceOf(LeaveCreditDayTypeMismatchError);
    expect(mismatch.message).toMatch(/roster has Off day/);
    await setToilPolicy(ctx, policy({ extendedHoursEnabled: false }));
    expect(await refused([[OFF_DAY, '1', 'off_day'], [WORKDAY, '1', 'workday']])).toBeInstanceOf(ToilOrdinaryWorkingDayError);
    await setToilPolicy(ctx, policy({ enabled: false }));
    expect(await refused([[WORKED, '1']])).toBeInstanceOf(ToilDisabledError);
    await setToilPolicy(ctx, policy());
    await setModule(b.tenantId, 'toil', 'disabled');
    const off = await entitledCtx(b);
    expect(await refused([[WORKED, '1']], off)).toBeInstanceOf(ModuleNotEnabledError);
    expect(await refusal(leaveCreditDates(off, { employmentId: e.employmentId, dates: [WORKED] }))).toBeInstanceOf(ModuleNotEnabledError);
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
  });

  it('a date already credited, and a pending claim or request on it', async () => {
    const e = await hire();
    const self: SessionContext = { ...ctx, personId: e.personId };
    await requestAttendanceCorrection(self, { employmentId: e.employmentId, date: OFF_DAY, requestedOtMinutes: 120, reason: 'Stayed late' });
    expect(await refusal(grantDeclaredLeaveCredits(ctx, input(e.employmentId, [[OFF_DAY, '1', 'off_day']])))).toBeInstanceOf(ClaimOverlapError);
    await submitLeaveCreditRequest(ctx, { employmentId: e.employmentId, rows: [{ workedDate: WORKED, dayType: 'rest_day', claimStart: '08:00', claimEnd: '17:00' }], reason: 'Mine', today: TODAY });
    expect(await refusal(grantDeclaredLeaveCredits(ctx, input(e.employmentId, [[WORKED, '1']])))).toBeInstanceOf(ClaimOverlapError);
    expect(await credits(e.employmentId)).toEqual([]);
    // CONTROL — a date with neither goes through, once.
    await grantDeclaredLeaveCredits(ctx, input(e.employmentId, [[NO_RECORDS, '1']]));
    const again = await refusal(grantDeclaredLeaveCredits(ctx, input(e.employmentId, [[NO_CLOCK_OUT, '1'], [NO_RECORDS, '1']])));
    expect(again).toBeInstanceOf(LeaveCreditError);
    expect(again.message).toBe(`This employee already has a Replacement Credit for ${NO_RECORDS}.`);
    expect((await credits(e.employmentId)).map((c) => c.workedDate)).toEqual([NO_RECORDS]);
    // And overtime can no longer be claimed for a credited date.
    expect(await refusal(requestAttendanceCorrection(self, { employmentId: e.employmentId, date: NO_RECORDS, requestedOtMinutes: 120, reason: 'Stayed late' }))).toBeInstanceOf(ClaimOverlapError);
  });

  it('the First Schedule agreement, and a salary nobody recorded', async () => {
    const e = await hire('Protected Worker', 3000);
    const entry: Entry[] = [[WORKED, '1']];
    expect(await refusal(grantDeclaredLeaveCredits(ctx, input(e.employmentId, entry, { firstScheduleConsent: true })))).toBeInstanceOf(ToilNotEligibleError);
    await setToilPolicy(ctx, policy({ allowFirstScheduleEligible: true }));
    expect(await refusal(grantDeclaredLeaveCredits(ctx, input(e.employmentId, entry)))).toBeInstanceOf(ToilFirstScheduleConsentRequiredError);
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
    expect(await save(e.employmentId, entry, [['firstScheduleConsent', 'on']])).toHaveProperty('navigate');
    const unpaid = await hire('Worker Without Salary');
    await owner.db.delete(schema.compensation).where(eq(schema.compensation.employmentId, unpaid.employmentId));
    expect(await refusal(grantDeclaredLeaveCredits(ctx, input(unpaid.employmentId, entry, { firstScheduleConsent: true })))).toBeInstanceOf(ToilNotEligibleError);
    expect(await written(unpaid.employmentId)).toEqual([0, 0, 0]);
  });
});

describe('⚠️ a day is never paid twice', () => {
  it('payroll started: a date with overtime, or whose overtime cannot be read, is refused; a date with none is not', async () => {
    const e = await hire();
    await createBatch(ctx, { companyId: b.companyId, payPeriod: PERIOD });
    const recorded = await errorOf(save(e.employmentId, [[NO_RECORDS, '1'], [WORKED, '1']]));
    expect(recorded).toMatch(new RegExp(`^${WORKED} has overtime recorded, and payroll for that month has already been started`));
    await breakAttendance([UNREADABLE]);
    const unknown = await errorOf(save(e.employmentId, [[UNREADABLE, '1']], [['attendanceChecked', 'true'], ['overtimeSuppressedMinutes', '0']]));
    expect(unknown).toMatch(new RegExp(`^The overtime for ${UNREADABLE} is not known.*payroll for that month has already been started`));
    expect(await written(e.employmentId)).toEqual([0, 0, 0]);
    await restoreAttendance();
    expect(await save(e.employmentId, [[NO_RECORDS, '1']])).toHaveProperty('navigate');
  });

  it('payroll started afterwards leaves the credited day out, and pays it where there is no credit', async () => {
    await setToilPolicy(ctx, policy({ allowFirstScheduleEligible: true }));
    const [credited, paid] = [await hire('Credited Worker', 3000), await hire('Paid Worker', 3000)];
    const consent: [string, string][] = [['firstScheduleConsent', 'on']];
    // Half a day for a whole day's overtime takes its place all the same.
    expect(await save(credited.employmentId, [[WORKED, '0.5'], [UNREADABLE, '0.5'], [OFF_DAY, '0.5', 'off_day']], consent)).toHaveProperty('navigate');
    const { batchId } = await createBatch(ctx, { companyId: b.companyId, payPeriod: PERIOD });
    await prefillOvertimeFromAttendance(ctx, { batchId });
    const inputs = await owner.db.select({ employmentId: schema.payrollInput.employmentId, overtime: schema.payrollInput.overtimeAmount }).from(schema.payrollInput).where(eq(schema.payrollInput.batchId, batchId));
    const cash = (id: string) => Number(inputs.find((i) => i.employmentId === id)?.overtime ?? 0);
    expect(cash(paid.employmentId), 'the same days are worth cash where no credit was added').toBeGreaterThan(0);
    expect(cash(credited.employmentId)).toBe(0);
    // The overtime was left out of a payroll that has started, so the credit cannot be taken back now.
    const [credit] = await credits(credited.employmentId);
    expect((await refusal(reverseLeaveCredit(ctx, { accrualId: credit.id, reason: 'Too late', today: TODAY }))).message).toMatch(/payroll for that month has already been started/);
  });

  it('a credited day’s attendance cannot be corrected until the credit is reversed, and then the date is free again', async () => {
    const e = await hire();
    await save(e.employmentId, [[WORKED, '2.5']]);
    const [credit] = await credits(e.employmentId);
    const correct = () => withTenant(ctx, (tx) => assertNoDependentAttendanceCreditTx(tx, e.employmentId, WORKED));
    await expect(correct()).rejects.toThrow(/dependent Replacement Credit/);
    await reverseLeaveCredit(ctx, { accrualId: credit.id, reason: 'Entered by mistake', today: TODAY });
    expect((await credits(e.employmentId)).map((c) => c.status)).toEqual(['reversed']);
    expect((await ledger(e.employmentId)).reduce((sum, row) => sum + Number(row.days), 0)).toBe(0);
    await expect(correct()).resolves.toBeUndefined();
    expect(await save(e.employmentId, [[WORKED, '1']])).toHaveProperty('navigate');
  });

  it('an unused credit is paid by its days, not by the minutes it holds', async () => {
    await setToilPolicy(ctx, policy({ allowFirstScheduleEligible: true, expiryBasis: 'worked_date', expiryDays: 1 }));
    const e = await hire('Expiring Worker', 3000);
    await save(e.employmentId, [[NO_RECORDS, '1.5']], [['firstScheduleConsent', 'on']]);
    const [credit] = await credits(e.employmentId);
    expect((await runToilExpiry(ctx, { today: TODAY })).converted).toBe(1);
    const [converted] = await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId, credit.id), eq(schema.domainEvent.eventType, 'toil.converted')));
    // One day and a half of RM 3,000 over 26 days.
    expect((converted.payload as { amountOwed: number }).amountOwed).toBeCloseTo(173.08, 1);
  });
});

describe('nobody is told these minutes were worked', () => {
  it('the details, the leave record in hours and the employee’s own list; a credit from times reads as it did', async () => {
    const e = await hire();
    await save(e.employmentId, [[WORKED, '1.5']]);
    vi.stubEnv(SETTING, undefined);
    expect(await grantLeaveCreditRowsAction(form(e.employmentId, [], [['workedDate', OFF_DAY], ['dayType', 'off_day'], ...TIMES]))).toHaveProperty('navigate');
    const found = await credits(e.employmentId);
    const idOf = (date: string) => found.find((c) => c.workedDate === date)!.id;

    const details = (date: string) => readReplacementCreditDetailsAction({ accrualId: idOf(date) });
    expect(await details(WORKED)).toMatchObject({ ok: true, value: { countedMinutes: null, daysCredited: 1.5, rule: { kind: 'entered', declared: true }, source: 'hr_manual_grant', attendanceChecked: true } });
    expect(await details(OFF_DAY)).toMatchObject({ ok: true, value: { countedMinutes: 240, daysCredited: 0.5, rule: { kind: 'steps' } } });

    const rows = (await replacementLeaveLedger(ctx, e.employmentId)).rows;
    expect(rows.find((r) => r.workedDate === WORKED)).toMatchObject({ daysCredited: 1.5, enteredByHr: true });
    expect(rows.find((r) => r.workedDate === OFF_DAY)).not.toHaveProperty('enteredByHr');

    const own = (await ownCreditScreenFacts(await selfOf(e))).grants;
    expect(own.find((g) => g.workedDate === WORKED)).toMatchObject({ hours: null, approvedDays: 1.5 });
    expect(own.find((g) => g.workedDate === OFF_DAY)).toMatchObject({ hours: 4, approvedDays: 0.5 });
  });
});

describe('the overtime beside the dates is one question', () => {
  it('forty dates cost what one costs, and a date that is no date is refused', async () => {
    const e = await hire();
    const days = Array.from({ length: 40 }, (_, i) => new Date(Date.parse(`${WORKED}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10));
    const one = await observeStatements(() => leaveCreditDates(ctx, { employmentId: e.employmentId, dates: [WORKED] }));
    const forty = await observeStatements(() => leaveCreditDates(ctx, { employmentId: e.employmentId, dates: days }));
    expect(forty.result.map((day) => day.workedDate)).toEqual(days);
    expect(one.statements.length).toBeGreaterThan(0);
    expect(forty.statements.length).toBe(one.statements.length);
    for (const dates of [[], ['09-08-2026'], ['2026-02-30'], Array.from({ length: 367 }, (_, i) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10))])
      await expect(leaveCreditDates(ctx, { employmentId: e.employmentId, dates })).rejects.toThrow(/valid date/);
  });

  it('a damaged record is not looked for date by date: the question is asked once and none of its dates is read', async () => {
    const e = await hire();
    await breakAttendance([WORKED], 'XX001', 'invalid page in block 0');
    const asked = await observeStatements(() => leaveCreditDates(ctx, { employmentId: e.employmentId, dates: [WORKED, NO_RECORDS, OFF_DAY] }));
    expect(asked.result).toEqual([WORKED, NO_RECORDS, OFF_DAY].map((workedDate) => ({ workedDate, read: false })));
    expect(asked.statements.filter((s) => /left join attendance day/.test(s.sql))).toHaveLength(1);
  });

  it('a slow attendance table answers "not read" for every date, and the page goes on', async () => {
    const e = await hire();
    await breakAttendance([WORKED], '57014', 'canceling statement due to statement timeout');
    expect(await leaveCreditDates(ctx, { employmentId: e.employmentId, dates: [WORKED, NO_RECORDS] })).toEqual([{ workedDate: WORKED, read: false }, { workedDate: NO_RECORDS, read: false }]);
    // No permission is a refusal, not a failed read.
    await breakAttendance([WORKED], '42501');
    await expect(leaveCreditDates(ctx, { employmentId: e.employmentId, dates: [WORKED] })).rejects.toThrow();
  });
});
