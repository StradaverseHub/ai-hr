/**
 * cc6006e7 stage 2 (plan points 8 and 9) — the conversion tables against a real database.
 *
 *  - NOTHING CHANGES for an employee's request and HR's Add on a company's first version: every kind of day, on both sides of
 *    each limit, with and without break and grace, against the rule that was replaced.
 *  - CHANGED ON PURPOSE: a roster or automatic credit on a rest day or a holiday reads the same table, so 3 hours earn no credit and
 *    stay payable (they gave 0.38) and 10 hours earn 1.00 (they gave 1.25).
 *  - THE WORKED DATE CHOOSES THE VERSION, for the figure on the form, in the approver's list, at approval, in HR's Add and on the phone.
 *  - NO CREDIT THAT EXISTS CHANGES: not by the migration, not by new tables, not by an update of the credit.
 *  - THE WEB VERSION BEFORE THIS ONE is refused the credits it would get wrong and keeps the ones it gets right.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import * as schema from '../db/schema';
import { createHoliday } from '../core/admin';
import { checkIn, checkOut, decideAttendanceCorrection, requestAttendanceCorrection } from '../core/attendance';
import { setCompensation } from '../core/comp';
import { submitLeaveCreditRequest, type LeaveCreditRowInput } from '../core/leave-credit-request';
import { replacementLeaveOfferV2 } from '../core/mobile-attendance';
import { hireEmployee } from '../core/org';
import { createBatch, generatePayslips, prefillOvertimeFromAttendance } from '../core/payroll';
import { replacementLeaveLedger } from '../core/read';
import { replacementCreditDetails } from '../core/replacement-credit-details';
import { decideReplacementLeaveRequest, leaveCreditOfferForEmployment, listPendingReplacementLeaveRequests, submitReplacementLeaveRequest } from '../core/replacement-request';
import { assignDefaultShift, createShift, setRestDay } from '../core/roster';
import { accrueToil, grantLeaveCreditRows, replacementCreditRulesTx, setToilPolicy, ToilExtendedHoursBelowThresholdError, type ToilPolicyInput } from '../core/toil';
import { leaveCreditWindowCredit } from '../lib/extended-hours';
import { todayInKualaLumpur } from '../lib/hr-date';
import { CONVERSION_DAY_TYPES, firstConversionTables, type ConversionDayType, type ConversionTables } from '../lib/replacement-credit-conversion';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, setModule, type Base } from './harness';
import { seedAttendanceSubmissionBase } from './helpers/attendance-submission-fixture';
import { insertRequestSentBeforeAttendanceTimes } from './helpers/replacement-credit-claims';

const TODAY = todayInKualaLumpur();
const PERIOD = (() => {
  const [y, m] = TODAY.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
})();
const weekdayOf = (isoWeekday: number, nth = 1) => {
  let seen = 0;
  for (let d = 1; d <= 28; d++) {
    const date = `${PERIOD}-${String(d).padStart(2, '0')}`;
    if ((new Date(`${date}T00:00:00Z`).getUTCDay() || 7) === isoWeekday && ++seen === nth) return date;
  }
  throw new Error('unreachable');
};
/** A working Wednesday, a Saturday the shift leaves off, a rostered rest Sunday, and a Thursday that is a public holiday. */
const DATE: Record<ConversionDayType, string> = { workday: weekdayOf(3), off_day: weekdayOf(6), rest_day: weekdayOf(7), holiday: weekdayOf(4) };
/** Two rest days with a week between them, for work before and after a version starts. */
const [EARLIER, LATER] = [weekdayOf(7, 2), weekdayOf(7, 3)];
const BETWEEN = new Date(Date.parse(`${EARLIER}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
const APPROVED = new Date();
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

let b: Base;
let ctx: SessionContext;

const policy = (over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false,
  autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true, extendedHoursEnabled: true, ...over,
});
/** Tables no company had before: every kind of day on its own, more than two rows, and other lengths than 4 and 8 hours. */
const OWN: ConversionTables = {
  workday: [{ from: 60, days: 0.1 }, { from: 300, days: 0.6 }],
  off_day: [],
  rest_day: [{ from: 180, days: 0.3 }, { from: 300, days: 0.45 }, { from: 420, days: 0.8 }],
  holiday: [{ from: 30, days: 1 }],
};
/** From this worked date on, the company's own tables: saved on that day, as HR would. */
const changeFrom = (startsOn: string, tables = OWN) => setToilPolicy(ctx, policy({ today: startsOn, conversion: { startsOn, tables } }));

let shiftId: string;
/** Works Monday to Friday 05:00 to 11:00 with Saturday off. `onShift` false: no shift at all, so attendance takes the company's own hour
 *  of break from a day of 6 hours or more. */
async function hire(name: string, { basicSalary = 9000, onShift = true } = {}) {
  const e = await hireEmployee(ctx, {
    person: { fullName: name, primaryEmail: `${randomUUID()}@example.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01', grantLeaveTypes: [],
  });
  await setCompensation(ctx, { employmentId: e.employmentId, basicSalary, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  if (onShift) await assignDefaultShift(ctx, { employmentId: e.employmentId, shiftId });
  for (const shiftDate of [DATE.rest_day, EARLIER, LATER]) await setRestDay(ctx, { employmentId: e.employmentId, shiftDate });
  return e;
}
async function clocked(employmentId: string, date: string, from: number, minutes: number) {
  await checkIn(ctx, { employmentId, date, time: `${clock(from)}:00` });
  await checkOut(ctx, { employmentId, date, time: `${clock(from + minutes)}:00` });
}
/** Attendance and the claim it makes: after the 11:00 shift end on a working day, the whole time on any other. */
const START = { attendance: 5 * 60, workday: 11 * 60, other: 6 * 60 };
async function worked(employmentId: string, dayType: ConversionDayType, minutes: number, date = DATE[dayType]) {
  if (dayType === 'workday') await clocked(employmentId, date, START.attendance, START.workday - START.attendance + minutes);
  else await clocked(employmentId, date, START.other, minutes);
}
const claim = (dayType: ConversionDayType, minutes: number, workedDate = DATE[dayType]): LeaveCreditRowInput => {
  const from = dayType === 'workday' ? START.workday : START.other;
  return { workedDate, dayType, claimStart: clock(from), claimEnd: clock(from + minutes) };
};
const request = (employmentId: string, rows: LeaveCreditRowInput[]) => submitLeaveCreditRequest(ctx, { employmentId, rows, reason: 'Covered the stock take', today: TODAY });
const approve = (requestId: string) => decideReplacementLeaveRequest(ctx, { requestId, decision: 'approved', decidedAt: APPROVED });
const hrAdds = (employmentId: string, rows: LeaveCreditRowInput[]) => grantLeaveCreditRows(ctx, { employmentId, rows, reason: 'Covered the stock take', today: TODAY, approvedOn: APPROVED });
const credits = (employmentId: string) => owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employmentId)).orderBy(asc(schema.toilAccrual.workedDate));
const creditOn = async (employmentId: string, date: string) => (await credits(employmentId)).find((c) => c.workedDate === date);
const versionsOf = async (companyId = b.companyId) => (await withTenant(ctx, (tx) => replacementCreditRulesTx(tx, [companyId]))).get(companyId)!.versions;
/** Every credit as stored, down to the bytes of its evidence. */
const wholeCredits = async () => Array.from(await owner.db.execute<{ row: string }>(sql`select to_jsonb(t)::text as row from toil_accrual t order by t.id`)).map((r) => r.row);

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedAttendanceSubmissionBase();
  await setModule(b.tenantId, 'toil', 'active');
  ctx = await entitledCtx(b);
  const shift = await createShift(ctx, { companyId: b.companyId, name: 'Early', code: `E_${randomUUID().slice(0, 6)}`, startTime: '05:00:00', endTime: '11:00:00', breakMinutes: 0, weeklyPattern: [1, 2, 3, 4, 5], offPattern: [6] });
  shiftId = shift.id;
});

describe('on its first version a company’s requests and HR’s Add give what they gave', () => {
  /** 0:00, 3:59, 4:00, 7:59, 8:00 and 12:00, and what each earned, written out from the rule before the tables. */
  const LENGTHS = [0, 239, 240, 479, 480, 720];
  it.each([
    { name: 'without break and grace', off: 0, breakMinutes: 0, grace: 0, days: [0, 0, 0.5, 0.5, 1, 1] },
    { name: 'with 30 minutes of break and 15 of grace', off: 45, breakMinutes: 30, grace: 15, days: [0, 0, 0, 0.5, 0.5, 1] },
  ])('$name: every kind of day, by the employee and by HR', async ({ off, breakMinutes, grace, days }) => {
    await setToilPolicy(ctx, policy({ extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: breakMinutes, extendedGraceMinutes: grace }));
    await createHoliday(ctx, { country: 'MY', companyId: b.companyId, holidayDate: DATE.holiday, name: 'Fictional Holiday' });
    const [first] = await versionsOf();
    let compared = 0;
    for (const [i, minutes] of LENGTHS.entries()) {
      const [asks, given] = [await hire(`Asks ${minutes}`), await hire(`Given ${minutes}`)];
      for (const dayType of CONVERSION_DAY_TYPES) {
        const label = `${dayType} ${clock(minutes)}`;
        // Nothing worked on a day off is no attendance at all; on a working day it is leaving at the end of the shift.
        if (minutes > 0 || dayType === 'workday') await worked(asks.employmentId, dayType, minutes);
        const ask = async () => approve((await request(asks.employmentId, [claim(dayType, minutes)])).requestId);
        const add = () => hrAdds(given.employmentId, [claim(dayType, minutes)]);
        if (days[i] === 0) {
          const threshold = minutes > 0 ? ToilExtendedHoursBelowThresholdError : Error;
          await expect(ask(), `${label}, asked`).rejects.toBeInstanceOf(threshold);
          await expect(add(), `${label}, added`).rejects.toBeInstanceOf(threshold);
          expect([await creditOn(asks.employmentId, DATE[dayType]), await creditOn(given.employmentId, DATE[dayType])], label).toEqual([undefined, undefined]);
        } else {
          await ask();
          await add();
          for (const [way, e] of [['asked', asks], ['added', given]] as const)
            expect(await creditOn(e.employmentId, DATE[dayType]), `${label}, ${way}`).toMatchObject({
              daysCredited: days[i].toFixed(2), otMinutes: minutes - off, dayType: null, workedDayKind: dayType,
              conversionBasis: 'table', conversionVersionId: first.id, conversionFromMinutes: days[i] === 1 ? 480 : 240, conversionMinutes: minutes - off,
            });
        }
        compared++;
      }
    }
    expect(compared).toBe(24);
  }, 240_000);
});

describe('changed on purpose (plan point 8): the roster and automatic credits read the same tables', () => {
  /** What payroll pays for the month: the figure prepared from attendance, and the payslip's own. */
  async function overtimePaid(...employmentIds: string[]) {
    const { batchId } = await createBatch(ctx, { companyId: b.companyId, payPeriod: PERIOD });
    await prefillOvertimeFromAttendance(ctx, { batchId });
    await generatePayslips(ctx, { batchId });
    const out: number[] = [];
    for (const id of employmentIds) {
      const [slip] = await owner.db.select({ ot: schema.payslip.overtimePay }).from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, id)));
      out.push(Number(slip?.ot ?? 0));
    }
    return out;
  }
  const measured = async (employmentId: string, date: string) =>
    (await owner.db.select({ minutes: schema.attendance.otMinutes, dayType: schema.attendance.dayType }).from(schema.attendance).where(and(eq(schema.attendance.employmentId, employmentId), eq(schema.attendance.attendanceDate, date))))[0];

  it.each(['rest_day', 'holiday'] as const)('on a %s 3 hours give no credit and stay paid, and 10 hours give 1.00', async (dayType) => {
    // RM3,000: only at or below the statutory ceiling is overtime paid at all, so only there can "stays paid" be seen.
    const PAID = { basicSalary: 3000, onShift: false };
    await setToilPolicy(ctx, policy({ allowFirstScheduleEligible: true }));
    await createHoliday(ctx, { country: 'MY', companyId: b.companyId, holidayDate: DATE.holiday, name: 'Fictional Holiday' });
    const [short, shortControl, long, longControl] = [await hire('Three Hours', PAID), await hire('Three Hours Paid', PAID), await hire('Ten Hours', PAID), await hire('Ten Hours Paid', PAID)];
    const date = DATE[dayType];
    for (const e of [short, shortControl]) await clocked(e.employmentId, date, 8 * 60, 180);
    // 11 hours on the clock are 10 worked: attendance takes its own hour of break from a day of 6 hours or more.
    for (const e of [long, longControl]) await clocked(e.employmentId, date, 8 * 60, 660);
    expect([await measured(short.employmentId, date), await measured(long.employmentId, date)]).toEqual([{ minutes: 180, dayType }, { minutes: 600, dayType }]);

    const elect = (employmentId: string) => accrueToil(ctx, { employmentId, workedDate: date, firstScheduleConsent: true, approvedOn: APPROVED });
    await expect(elect(short.employmentId), 'it was 180 / 480 = 0.38').rejects.toBeInstanceOf(ToilExtendedHoursBelowThresholdError);
    expect(await credits(short.employmentId)).toEqual([]);
    expect((await elect(long.employmentId)).daysCredited, 'it was 600 / 480 = 1.25').toBe(1);
    // The minutes a statutory payment on expiry is worked out from stay the whole recorded ones.
    expect(await creditOn(long.employmentId, date)).toMatchObject({ daysCredited: '1.00', otMinutes: 600, dayType, workedDayKind: dayType, source: 'roster', conversionBasis: 'table', conversionFromMinutes: 480, conversionMinutes: 600 });

    const [refused, refusedControl, credited, creditedControl] = await overtimePaid(short.employmentId, shortControl.employmentId, long.employmentId, longControl.employmentId);
    expect(refusedControl).toBeGreaterThan(0);
    expect(refused, 'the 3 hours are paid as if nothing had been asked').toBe(refusedControl);
    expect(creditedControl).toBeGreaterThan(0);
    expect(credited, 'and the credited day is not paid as well').toBe(0);
  }, 120_000);

  it.each(['rest_day', 'holiday'] as const)('an approved correction on a %s banks the same, and a day too short for a credit is approved without one', async (dayType) => {
    await setToilPolicy(ctx, policy({ autoAccrueOnApproval: true }));
    await createHoliday(ctx, { country: 'MY', companyId: b.companyId, holidayDate: DATE.holiday, name: 'Fictional Holiday' });
    const [short, long] = [await hire('Three Hours', { onShift: false }), await hire('Ten Hours', { onShift: false })];
    const date = DATE[dayType];
    for (const [e, checkOutAt] of [[short, '11:00'], [long, '19:00']] as const) {
      const { correctionId } = await requestAttendanceCorrection(ctx, { employmentId: e.employmentId, date, checkIn: '08:00', checkOut: checkOutAt, reason: 'Badge reader was down' });
      await decideAttendanceCorrection(ctx, { expectedStageIndex: 0, correctionId, decision: 'approved', today: TODAY });
    }
    expect([await measured(short.employmentId, date), await measured(long.employmentId, date)]).toEqual([{ minutes: 180, dayType }, { minutes: 600, dayType }]);
    expect(await credits(short.employmentId)).toEqual([]);
    expect((await credits(long.employmentId)).map((c) => [c.daysCredited, c.otMinutes, c.source, c.conversionFromMinutes, c.conversionMinutes])).toEqual([['1.00', 600, 'auto_approval', 480, 600]]);
  }, 120_000);

  it.each(['rest_day', 'holiday'] as const)('the Leave Request card shows the hours a %s credit was read from, and the credit keeps the whole overtime for a payment', async (dayType) => {
    await setToilPolicy(ctx, policy({ extendedBreakMinutes: 30, extendedGraceMinutes: 15 }));
    await createHoliday(ctx, { country: 'MY', companyId: b.companyId, holidayDate: DATE.holiday, name: 'Fictional Holiday' });
    const e = await hire('Ten Hours', { onShift: false });
    await clocked(e.employmentId, DATE[dayType], 8 * 60, 660);
    await accrueToil(ctx, { employmentId: e.employmentId, workedDate: DATE[dayType], approvedOn: APPROVED });
    // 10 hours worked, less 30 minutes of break and 15 of grace, are 9 h 15 min on the table.
    expect(await creditOn(e.employmentId, DATE[dayType])).toMatchObject({ source: 'roster', otMinutes: 600, conversionMinutes: 555 });
    expect((await replacementLeaveLedger(ctx, e.employmentId)).rows.map((r) => [r.workedDate, r.otMinutes])).toEqual([[DATE[dayType], 555]]);
  }, 120_000);
});

describe('the worked date chooses the version, in every place that shows or gives a credit', () => {
  /** 5 h 30 min on each rest day: half a day on the first tables, 0.45 on the company's own. */
  const MINUTES = 330;
  const rows = [claim('rest_day', MINUTES, EARLIER), claim('rest_day', MINUTES, LATER)];
  async function onForm(employmentId: string) {
    const { tiers } = (await leaveCreditOfferForEmployment(ctx, employmentId))!;
    return rows.map((r) => leaveCreditWindowCredit({ ...r, claimStart: r.claimStart!, claimEnd: r.claimEnd!, shiftEnd: null, actualClockOut: null, tiers: tiers! }).days);
  }
  const queued = async (requestId: string) => (await listPendingReplacementLeaveRequests(ctx)).find((r) => r.id === requestId)!;
  const byDate = (r: Awaited<ReturnType<typeof queued>>) => r.dates.map((d) => [d.workedDate, d.days]);
  const banked = async (employmentId: string) => (await credits(employmentId)).map((c) => [c.workedDate, Number(c.daysCredited), c.conversionVersionId, c.conversionFromMinutes, c.conversionMinutes]);

  it('a request, HR’s Add and the roster over two dates read one version each, and the form, the list and the approval agree', async () => {
    await setToilPolicy(ctx, policy());
    await changeFrom(BETWEEN);
    const [first, own] = await versionsOf();
    expect([first.startsOn, own.startsOn]).toEqual([null, BETWEEN]);
    const [asks, given, rostered] = [await hire('Asks For It'), await hire('Given By HR'), await hire('On The Roster')];
    for (const date of [EARLIER, LATER]) {
      await worked(asks.employmentId, 'rest_day', MINUTES, date);
      await worked(rostered.employmentId, 'rest_day', MINUTES, date);
    }
    const expected = [[EARLIER, 0.5, first.id, 240, MINUTES], [LATER, 0.45, own.id, 300, MINUTES]];
    expect(await onForm(asks.employmentId)).toEqual([0.5, 0.45]);
    const { requestId, totalDays } = await request(asks.employmentId, rows);
    expect(totalDays).toBe(0.95);
    expect(byDate(await queued(requestId))).toEqual([[EARLIER, 0.5], [LATER, 0.45]]);
    expect(await approve(requestId)).toMatchObject({ granted: 2, daysCredited: 0.95 });
    expect(await banked(asks.employmentId)).toEqual(expected);
    await hrAdds(given.employmentId, rows);
    expect(await banked(given.employmentId)).toEqual(expected);
    for (const workedDate of [EARLIER, LATER]) await accrueToil(ctx, { employmentId: rostered.employmentId, workedDate, approvedOn: APPROVED });
    expect(await banked(rostered.employmentId)).toEqual(expected);
    // And the credit says which table it came from.
    const [, later] = await credits(asks.employmentId);
    expect((await replacementCreditDetails(ctx, { accrualId: later.id }))!.rule).toEqual({ kind: 'table', breakMinutes: 0, graceMinutes: 0, dayType: 'rest_day', startsOn: BETWEEN, fromMinutes: 300, countedMinutes: MINUTES, days: 0.45 });
  }, 120_000);

  it('a request sent before new tables were saved is shown and approved on the version of each worked date', async () => {
    await setToilPolicy(ctx, policy());
    const e = await hire('Sent It Before');
    for (const date of [EARLIER, LATER]) await worked(e.employmentId, 'rest_day', MINUTES, date);
    const { requestId, totalDays } = await request(e.employmentId, rows);
    expect(totalDays, 'what the form showed on the day it was sent').toBe(1);
    await changeFrom(BETWEEN);
    const [first, own] = await versionsOf();
    const waiting = await queued(requestId);
    expect(byDate(waiting), 'the approver sees what approving gives, not what was sent').toEqual([[EARLIER, 0.5], [LATER, 0.45]]);
    expect(waiting.totalDays).toBe(0.95);
    expect(await approve(requestId)).toMatchObject({ granted: 2, daysCredited: 0.95 });
    expect(await banked(e.employmentId)).toEqual([[EARLIER, 0.5, first.id, 240, MINUTES], [LATER, 0.45, own.id, 300, MINUTES]]);
  }, 120_000);

  it('approving after the tables changed gives nothing where the new table gives nothing, and says so', async () => {
    await setToilPolicy(ctx, policy());
    const e = await hire('Short Now');
    await worked(e.employmentId, 'rest_day', 240, LATER);
    const { requestId } = await request(e.employmentId, [claim('rest_day', 240, LATER)]);
    await changeFrom(BETWEEN, { ...OWN, rest_day: [{ from: 420, days: 0.8 }] });
    await expect(approve(requestId)).rejects.toBeInstanceOf(ToilExtendedHoursBelowThresholdError);
    expect(await credits(e.employmentId)).toEqual([]);
  }, 60_000);

  it('with the module switched off after the tables changed, the list still opens, and says of both kinds of request that they cannot be reviewed', async () => {
    await setToilPolicy(ctx, policy());
    const [timed, typed] = [await hire('Times From The Clocks'), await hire('Times Typed Before')];
    for (const e of [timed, typed]) await worked(e.employmentId, 'rest_day', MINUTES, LATER);
    const { requestId } = await request(timed.employmentId, [claim('rest_day', MINUTES, LATER)]);
    const [from, to] = [clock(START.other), clock(START.other + MINUTES)];
    const typedId = await insertRequestSentBeforeAttendanceTimes({
      tenantId: b.tenantId, employmentId: typed.employmentId, submittedOn: TODAY,
      lines: [{ workedDate: LATER, sourceType: 'non_working_day', workedDayKind: 'rest_day', fromTime: from, toTime: to, days: 0.5, minutes: MINUTES, actualClockOut: to }],
    });
    await changeFrom(BETWEEN);
    // While the module is on, both are shown on the version of the date.
    for (const id of [requestId, typedId]) expect(byDate(await queued(id)), id).toEqual([[LATER, 0.45]]);
    await setModule(b.tenantId, 'toil', 'disabled');
    const listed = await listPendingReplacementLeaveRequests(await entitledCtx(b));
    for (const id of [requestId, typedId]) {
      const waiting = listed.find((r) => r.id === id)!;
      expect([byDate(waiting), waiting.totalDays, waiting.dates[0].claimReview], id).toEqual([[[LATER, 0.5]], 0.5, { basis: 'unavailable', reason: 'unavailable' }]);
    }
  }, 60_000);

  it('a day type with no rows earns no credit at any length, and the refusal says so', async () => {
    await setToilPolicy(ctx, policy());
    await changeFrom(`${PERIOD}-01`);
    const e = await hire('Off Day Worker');
    await worked(e.employmentId, 'off_day', 600);
    await expect(request(e.employmentId, [claim('off_day', 600)])).rejects.toBeInstanceOf(ToilExtendedHoursBelowThresholdError);
    await expect(hrAdds(e.employmentId, [claim('off_day', 600)])).rejects.toBeInstanceOf(ToilExtendedHoursBelowThresholdError);
    expect(await credits(e.employmentId)).toEqual([]);
  }, 60_000);

  it('the phone gets one half-day and one full-day figure only while that is the whole rule, and the tables always', async () => {
    await setToilPolicy(ctx, policy({ extendedHalfDayMinutes: 200, extendedFullDayMinutes: 420 }));
    const e = await hire('Phone Worker');
    const steps = [{ fromMinutes: 200, days: 0.5 }, { fromMinutes: 420, days: 1 }];
    const first = { startsOn: null, workday: steps, off_day: steps, rest_day: steps, holiday: steps };
    const own: SessionContext = { ...ctx, personId: e.personId };
    expect(await replacementLeaveOfferV2(own, e.employmentId, 'en')).toMatchObject({ allowed: true, tiers: { halfDayMinutes: 200, fullDayMinutes: 420 }, tables: [first] });
    await changeFrom(BETWEEN);
    const offered = await replacementLeaveOfferV2(own, e.employmentId, 'en');
    expect(offered, 'an installed app that knows two figures shows no rule instead of a wrong one').toMatchObject({ allowed: true, tiers: null });
    expect(offered.tables?.map((t) => t.startsOn)).toEqual([BETWEEN, null]);
    expect(offered.tables?.[0]).toMatchObject({ off_day: [], holiday: [{ fromMinutes: 30, days: 1 }] });
    expect(offered.tables?.[1]).toEqual(first);
  }, 60_000);
});

describe('no credit that exists changes', () => {
  it('new tables, another break and an update of the credit leave it byte for byte as it was granted', async () => {
    await setToilPolicy(ctx, policy());
    const e = await hire('Credit Holder');
    await hrAdds(e.employmentId, [claim('rest_day', 330, EARLIER), claim('rest_day', 480, LATER)]);
    await worked(e.employmentId, 'rest_day', 480);
    await accrueToil(ctx, { employmentId: e.employmentId, workedDate: DATE.rest_day, approvedOn: APPROVED });
    const before = await wholeCredits();
    expect(before).toHaveLength(3);
    await changeFrom(`${PERIOD}-01`);
    await setToilPolicy(ctx, policy({ extendedBreakMinutes: 60, extendedGraceMinutes: 30 }));
    expect(await wholeCredits()).toEqual(before);
    const declared = { conversionBasis: 'declared' as const, conversionVersionId: null, conversionFromMinutes: null, conversionMinutes: null };
    for (const values of [declared, { conversionFromMinutes: 1 }, { conversionMinutes: 999 }, { conversionVersionId: (await versionsOf())[1].id }])
      await expect(owner.db.update(schema.toilAccrual).set(values), JSON.stringify(values)).rejects.toMatchObject({ cause: { message: 'The conversion recorded on a credit cannot be changed' } });
    expect(await wholeCredits()).toEqual(before);
  }, 60_000);

  const FILE = 'db/migrations/10610_replacement_credit_conversion.sql';
  /** The state before the migration, as its header says to go back to. */
  const BACK = [
    'drop trigger toil_accrual_conversion_kept on public.toil_accrual', 'drop trigger toil_accrual_version_guard on public.toil_accrual', 'drop trigger toil_accrual_conversion_guard on public.toil_accrual',
    'drop trigger toil_policy_conversion_frozen on public.toil_policy', 'drop trigger toil_policy_first_conversion on public.toil_policy',
    'alter table public.toil_accrual drop column conversion_basis, drop column conversion_version_id, drop column conversion_from_minutes, drop column conversion_minutes',
    'drop table public.toil_conversion_version',
    ...['guard_toil_accrual_version', 'guard_toil_accrual_conversion', 'guard_toil_policy_conversion', 'seed_toil_conversion_version', 'guard_toil_conversion_version'].map((f) => `drop function app.${f}()`),
  ];
  class NeverCommitted extends Error {}

  it('the migration gives every company its first version and writes nothing on a credit', async () => {
    await setToilPolicy(ctx, policy({ extendedHalfDayMinutes: 200, extendedFullDayMinutes: 420 }));
    const e = await hire('Credit Holder');
    await hrAdds(e.employmentId, [claim('rest_day', 480, LATER)]);
    const companies: string[] = [b.companyId];
    for (const name of ['Equal Lengths', 'Odd Lengths']) {
      const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: `Fictional ${name}` }).returning({ id: schema.company.id });
      companies.push(c.id);
      await setToilPolicy(ctx, policy({ companyId: c.id }));
    }
    const statements = readFileSync(resolve(__dirname, '..', FILE), 'utf8').split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
    expect(statements.length).toBeGreaterThan(20);
    const whole = async (tx: Tx, table: string) => Array.from(await tx.execute<{ row: Record<string, unknown> }>(sql.raw(`select to_jsonb(t) as row from public.${table} t order by t.id`))).map((r) => r.row);
    await expect(owner.db.transaction(async (transaction) => {
      const tx = transaction as unknown as Tx;
      for (const s of BACK) await tx.execute(sql.raw(s));
      // Lengths only a script could have stored, and a rest day credit as the roster gave them: 300 minutes over eight hours.
      await tx.execute(sql`update toil_policy set extended_half_day_minutes = 480, extended_full_day_minutes = 480 where company_id = ${companies[1]}::uuid`);
      await tx.execute(sql`update toil_policy set extended_half_day_minutes = 0, extended_full_day_minutes = 1500 where company_id = ${companies[2]}::uuid`);
      await tx.execute(sql`insert into toil_accrual (tenant_id, employment_id, worked_date, ot_minutes, days_credited, accrual_basis, expires_on, day_type, worked_day_kind, source, policy_id)
        select ${b.tenantId}::uuid, ${e.employmentId}::uuid, ${EARLIER}::date, 300, 0.63, 'hours_worked', ${TODAY}::date, 'rest_day', 'rest_day', 'roster', id from toil_policy where company_id = ${b.companyId}::uuid`);
      const before = { policies: await whole(tx, 'toil_policy'), credits: await whole(tx, 'toil_accrual'), ledger: await whole(tx, 'leave_ledger') };
      expect(before.credits.map((c) => Number(c.days_credited)).sort()).toEqual([0.63, 1]);
      await tx.execute(sql`set constraints all immediate`);
      for (const s of statements) await tx.execute(sql.raw(s));
      const none = { conversion_basis: null, conversion_version_id: null, conversion_from_minutes: null, conversion_minutes: null };
      expect(await whole(tx, 'toil_accrual')).toEqual(before.credits.map((c) => ({ ...c, ...none })));
      expect([await whole(tx, 'toil_policy'), await whole(tx, 'leave_ledger')]).toEqual([before.policies, before.ledger]);
      const versions = await whole(tx, 'toil_conversion_version');
      const stepsOf = (companyId: string) => {
        const policyId = before.policies.find((p) => p.company_id === companyId)!.id;
        const mine = versions.filter((v) => v.policy_id === policyId);
        expect(mine).toHaveLength(1);
        expect([mine[0].valid_from, mine[0].withdrawn_at, mine[0].tenant_id]).toEqual([null, null, b.tenantId]);
        for (const table of ['off_day', 'rest_day', 'holiday']) expect(mine[0][table]).toEqual(mine[0].workday);
        return mine[0].workday;
      };
      expect(stepsOf(companies[0])).toEqual([{ from: 200, days: 0.5 }, { from: 420, days: 1 }]);
      expect(stepsOf(companies[1]), 'the full day wins where the two are equal, as it did').toEqual([{ from: 480, days: 1 }]);
      expect(stepsOf(companies[2]), 'and a length no day can reach is no row').toEqual([{ from: 1, days: 0.5 }]);
      throw new NeverCommitted('rehearsal only');
    })).rejects.toBeInstanceOf(NeverCommitted);
  }, 120_000);
});

describe('beside the web version before this one', () => {
  /** A credit as that version writes it: it names no conversion. */
  const earlier = async (employmentId: string, workedDate: string, over: Partial<typeof schema.toilAccrual.$inferInsert> = {}) => {
    const [{ id: policyId }] = await owner.db.select({ id: schema.toilPolicy.id }).from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, b.companyId));
    return owner.db.insert(schema.toilAccrual).values({ tenantId: b.tenantId, employmentId, workedDate, otMinutes: 330, daysCredited: '0.50', accrualBasis: 'hours_worked', expiresOn: TODAY, workedDayKind: 'rest_day', source: 'hr_manual_grant', policyId, ...over });
  };
  const REFUSED = { cause: { message: 'A credit must name the conversion table it came from' } };

  it('its requests and HR Adds on the first version are accepted, and every credit it would get wrong is refused', async () => {
    await setToilPolicy(ctx, policy());
    const e = await hire('Beside It');
    await earlier(e.employmentId, EARLIER);
    // A rest day or a holiday from the roster or an attendance approval: minutes over eight hours, which this stage ends.
    for (const dayType of ['rest_day', 'holiday'] as const) await expect(earlier(e.employmentId, LATER, { dayType, daysCredited: '0.69', source: 'roster' }), dayType).rejects.toMatchObject(REFUSED);
    // The same inside work over several dates.
    const dated = (rule: string) => ({ v: 1, parts: [{ sequence: 0, date: LATER, dayClass: 'normal', rule: 'extendedHours' }, { sequence: 1, date: LATER, dayClass: 'rest', rule }] }) as never;
    for (const rule of ['measuredRestDay', 'measuredHoliday']) await expect(earlier(e.employmentId, LATER, { workedDayKind: null, datedCredit: dated(rule) }), rule).rejects.toMatchObject(REFUSED);

    await changeFrom(BETWEEN);
    await expect(earlier(e.employmentId, LATER), 'it cannot know the tables of that date').rejects.toMatchObject(REFUSED);
    await expect(earlier(e.employmentId, BETWEEN), 'from the very day they start').rejects.toMatchObject(REFUSED);
    await earlier(e.employmentId, DATE.rest_day);
    expect((await credits(e.employmentId)).map((c) => [c.workedDate, c.conversionBasis])).toEqual([DATE.rest_day, EARLIER].sort().map((d) => [d, null]));
  }, 60_000);

  it('its settings page saves everything but the two lengths, and a company it starts gets its first version', async () => {
    await setToilPolicy(ctx, policy());
    const mine = eq(schema.toilPolicy.companyId, b.companyId);
    await owner.db.update(schema.toilPolicy).set({ expiryDays: 45, extendedBreakMinutes: 10, extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480 }).where(mine);
    for (const changed of [{ extendedHalfDayMinutes: 200 }, { extendedFullDayMinutes: 500 }])
      await expect(owner.db.update(schema.toilPolicy).set(changed).where(mine)).rejects.toMatchObject({ cause: { message: expect.stringContaining('conversion tables') } });
    const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Started Later' }).returning({ id: schema.company.id });
    await owner.db.insert(schema.toilPolicy).values({ tenantId: b.tenantId, companyId: c.id, enabled: true, extendedHalfDayMinutes: 180, extendedFullDayMinutes: 360 });
    expect(await versionsOf(c.id)).toEqual([{ id: expect.any(String), startsOn: null, tables: firstConversionTables(180, 360) }]);
  });

  it('this version’s own save refuses the two lengths too, in words that say where they went', async () => {
    await setToilPolicy(ctx, policy());
    await expect(setToilPolicy(ctx, policy({ extendedHalfDayMinutes: 200 }))).rejects.toThrow('now the conversion tables');
    await expect(setToilPolicy(ctx, policy({ extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, expiryDays: 30 }))).resolves.toMatchObject({ id: expect.any(String) });
  });
});

describe('a version is kept as it was used', () => {
  it('a credit names a version of its own company that had started, and a version it names cannot be taken back or edited', async () => {
    await setToilPolicy(ctx, policy());
    await changeFrom(BETWEEN);
    const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Second Fictional Company' }).returning({ id: schema.company.id });
    await setToilPolicy(ctx, policy({ companyId: c.id }));
    const [first, own] = await versionsOf();
    const [elsewhere] = await versionsOf(c.id);
    const e = await hire('Credit Holder');
    const [{ id: policyId }] = await owner.db.select({ id: schema.toilPolicy.id }).from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, b.companyId));
    const naming = (conversionVersionId: string, workedDate: string) => owner.db.insert(schema.toilAccrual).values({
      tenantId: b.tenantId, employmentId: e.employmentId, workedDate, otMinutes: 330, daysCredited: '0.45', accrualBasis: 'hours_worked', expiresOn: TODAY, workedDayKind: 'rest_day', source: 'hr_manual_grant', policyId,
      conversionBasis: 'table', conversionVersionId, conversionFromMinutes: 300, conversionMinutes: 330,
    });
    const refused = { cause: { message: expect.stringContaining('its own company') } };
    await expect(naming(elsewhere.id!, LATER), 'another company’s').rejects.toMatchObject(refused);
    await expect(naming(own.id!, EARLIER), 'one that had not started').rejects.toMatchObject(refused);
    await expect(naming(randomUUID(), LATER), 'none at all').rejects.toMatchObject(refused);
    await naming(own.id!, LATER);

    const version = (id: string) => eq(schema.toilConversionVersion.id, id);
    await expect(owner.db.update(schema.toilConversionVersion).set({ withdrawnAt: new Date() }).where(version(own.id!))).rejects.toMatchObject({ cause: { message: expect.stringContaining('a credit was granted under') } });
    for (const values of [{ restDay: [] }, { validFrom: LATER }]) await expect(owner.db.update(schema.toilConversionVersion).set(values).where(version(own.id!))).rejects.toMatchObject({ cause: { message: expect.stringContaining('cannot be changed') } });
    await expect(owner.db.update(schema.toilConversionVersion).set({ withdrawnAt: new Date() }).where(version(first.id!)), 'the first is never taken back').rejects.toThrow();

    // One that no credit names can be taken back, once, and is then named by none.
    await changeFrom(LATER, firstConversionTables(100, 200));
    const newest = (await versionsOf()).at(-1)!;
    await owner.db.update(schema.toilConversionVersion).set({ withdrawnAt: new Date() }).where(version(newest.id!));
    await owner.db.delete(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, e.employmentId));
    await expect(naming(newest.id!, LATER), 'one that was taken back').rejects.toMatchObject(refused);
    expect((await versionsOf()).map((v) => v.id)).toEqual([first.id, own.id]);
  }, 60_000);

  it('a credit HR or an employee declares, with no window to read, says so and names no table', async () => {
    await setToilPolicy(ctx, policy());
    const e = await hire('Asks In Hours');
    await worked(e.employmentId, 'rest_day', 330, EARLIER);
    const sent = await submitReplacementLeaveRequest(ctx, { employmentId: e.employmentId, unit: 'hour', lines: [{ workedDate: EARLIER, fromTime: '06:00', toTime: '11:30' }], today: TODAY });
    await approve(sent.requestId);
    expect((await credits(e.employmentId)).map((c) => [c.conversionBasis, c.conversionVersionId, c.conversionMinutes])).toEqual([['declared', null, null]]);
    expect((await replacementLeaveLedger(ctx, e.employmentId)).rows.map((r) => r.otMinutes), 'the Leave Request card shows the hours asked for').toEqual([330]);
  }, 60_000);
});

describe('one read, however many companies', () => {
  it('reads the settings and the versions of 30 companies in one statement', async () => {
    const created = await owner.db.insert(schema.company).values(Array.from({ length: 30 }, (_, i) => ({ tenantId: b.tenantId, legalName: `Fictional Company ${i}` }))).returning({ id: schema.company.id });
    const ids = created.map((c) => c.id);
    await owner.db.insert(schema.toilPolicy).values(ids.slice(0, 29).map((companyId) => ({ tenantId: b.tenantId, companyId, enabled: true })));
    await withTenant(ctx, async (tx) => {
      const select = vi.spyOn(tx, 'select');
      const execute = vi.spyOn(tx, 'execute');
      const rules = await replacementCreditRulesTx(tx, [...ids, ...ids]);
      expect([select.mock.calls.length, execute.mock.calls.length]).toEqual([1, 0]);
      expect([...rules.keys()].sort()).toEqual([...ids].sort());
      expect([...rules.values()].every((r) => r.versions.length === 1 && r.versions[0].tables.workday.length === 2)).toBe(true);
      expect(rules.get(ids[29]), 'a company without settings can show a figure and cannot give one').toMatchObject({ row: null, versions: [{ id: null, startsOn: null, tables: firstConversionTables() }] });
    });
  });
});
