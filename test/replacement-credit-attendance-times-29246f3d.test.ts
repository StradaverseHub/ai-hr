/**
 * Board 29246f3d (revision 2, Point 2) — AN EMPLOYEE'S REPLACEMENT CREDIT TAKES ITS TIMES FROM ATTENDANCE.
 *
 * Owner decisions of 22 December 2026 (ADR-0033 §10). D4: a date with no clock-in or no clock-out cannot be claimed until
 * an attendance correction is approved. D5: HR's Add Replacement Credit still types its times. D6: on an ordinary working
 * day the window starts at the scheduled shift end. ⚠️ MONEY: a credit stops the day's overtime pay and can turn into pay
 * when it expires, so what is pinned is which hours are counted, by whom they can be changed, and until when.
 *
 * Dates sit in last calendar month, derived from the HR date owner, so they are always past and inside one month.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { sessionHolder } = vi.hoisted(() => ({ sessionHolder: { s: null as unknown } }));
vi.mock('next/navigation', () => ({
  // Throws like Next's, so an action cannot fall out of its own catch into a second redirect.
  redirect: (url: string): never => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${url}` }); },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/session', () => ({ getSession: vi.fn(async () => sessionHolder.s) }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key, getLocale: async () => 'en' }));

import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { seedAttendanceSubmissionBase } from './helpers/attendance-submission-fixture';
import { correctClocks, insertRequestSentBeforeAttendanceTimes, type TypedLine } from './helpers/replacement-credit-claims';
import { hireEmployee, setReportingLine } from '../core/org';
import { setCompensation } from '../core/comp';
import { checkIn, checkOut, decideAttendanceCorrection, requestAttendanceCorrection, setAttendancePolicy } from '../core/attendance';
import { assignDefaultShift, createShift, setRestDay } from '../core/roster';
import { grantLeaveCreditRows, setToilPolicy, ToilExtendedHoursBelowThresholdError } from '../core/toil';
import { submitLeaveCreditRequest, type LeaveCreditRowInput } from '../core/leave-credit-request';
import {
  decideReplacementLeaveRequest, extendedHoursDayForEmployment, listPendingReplacementLeaveRequests, submitReplacementLeaveRequest,
  ReplacementRequestInvalidError, ReplacementRequestNotPendingError,
} from '../core/replacement-request';
import { submitReplacementLeaveV2 } from '../core/mobile-attendance';
import { leaveCreditClaimReviewAction, leaveCreditDayFactsAction, submitLeaveCreditRequestAction } from '../app/leave/credit/actions';
import { addCalendarMonths, todayInKualaLumpur } from '../lib/hr-date';
import { formatDmy } from '../lib/date-display';
import { formatAttendanceTimesReport, reportReplacementCreditAttendanceTimes } from '../scripts/report-replacement-credit-attendance-times-29246f3d';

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
const [WORKDAY, WORKDAY_2] = [weekdayOf(3), weekdayOf(3, 2)];
/** Four Sundays, made rostered rest days, in date order. */
const REST = [weekdayOf(7), weekdayOf(7, 2), weekdayOf(7, 3), weekdayOf(7, 4)] as const;
const noClocking = (...dates: string[]) =>
  `No clock-in or clock-out is on record for ${dates.map((d) => formatDmy(d)).join(', ')}. Ask for an attendance correction first, then claim it.`;

let b: Base;
let hr: SessionContext;

type Person = { employmentId: string; personId: string };
async function hire(name: string, base: Base = b): Promise<Person> {
  const e = await hireEmployee(adminCtx(base), {
    person: { fullName: name, primaryEmail: `rca_${randomUUID().slice(0, 8)}@t.local` },
    companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  await setCompensation(adminCtx(base), { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  return e;
}
async function signIn(p: Person, role: 'employee' | 'manager', base: Base = b): Promise<SessionContext> {
  const userId = await createAppUser(base.tenantId, p.personId, role);
  return { ...(await entitledCtx(base, [role])), userId, personId: p.personId, grants: [{ role, companyId: null }] };
}
type Hours = { start: string; end: string };
const EARLY: Hours = { start: '06:00', end: '14:00' }, EVENING: Hours = { start: '14:00', end: '23:30' }, NIGHT: Hours = { start: '22:00', end: '06:00' };
/** Monday to Friday 06:00–14:00 unless told otherwise, and the four Sundays as rest days. */
async function onEarlyShift(p: Person, base: Base = b, hours: Hours = EARLY) {
  const shift = await createShift(adminCtx(base), {
    companyId: base.companyId, name: `Early ${randomUUID().slice(0, 6)}`, code: `E_${randomUUID().slice(0, 6)}`, startTime: `${hours.start}:00`, endTime: `${hours.end}:00`,
    breakMinutes: 60, weeklyPattern: [1, 2, 3, 4, 5],
  });
  await assignDefaultShift(adminCtx(base), { employmentId: p.employmentId, shiftId: shift.id });
  for (const shiftDate of REST) await setRestDay(adminCtx(base), { employmentId: p.employmentId, shiftDate });
}
async function clock(p: Person, date: string, timeIn: string, timeOut: string | null, base: Base = b) {
  await checkIn(adminCtx(base), { employmentId: p.employmentId, date, time: `${timeIn}:00` });
  if (timeOut) await checkOut(adminCtx(base), { employmentId: p.employmentId, date, time: `${timeOut}:00` });
}
/** The real correction, asked for and approved. */
async function correct(p: Person, date: string, timeIn: string, timeOut: string) {
  const { correctionId } = await requestAttendanceCorrection(hr, {
    employmentId: p.employmentId, date, checkIn: `${timeIn}:00`, checkOut: `${timeOut}:00`, reason: 'Badge reader was down',
  });
  await decideAttendanceCorrection(hr, { expectedStageIndex: 0, correctionId, decision: 'approved' });
}
const row = (workedDate: string, dayType: LeaveCreditRowInput['dayType'] = 'rest_day', posted: Partial<LeaveCreditRowInput> = {}): LeaveCreditRowInput =>
  ({ workedDate, dayType, ...posted });
const send = (p: Person, rows: LeaveCreditRowInput[], ctx: SessionContext = hr) =>
  submitLeaveCreditRequest(ctx, { employmentId: p.employmentId, rows, reason: 'Covered the stock take', today: TODAY });
const approve = (requestId: string, ctx: SessionContext = hr) => decideReplacementLeaveRequest(ctx, { requestId, decision: 'approved' });

const T = schema.replacementLeaveRequestDate;
const lines = async (requestId: string) => (await owner.db.select({
  workedDate: T.workedDate, fromTime: T.fromTime, toTime: T.toTime, days: T.days, minutes: T.eligibleMinutes, accrualId: T.accrualId,
}).from(T).where(eq(T.requestId, requestId)).orderBy(T.workedDate)).map((l) => ({ ...l, days: Number(l.days) }));
const header = async (requestId: string) => (await owner.db.select().from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.id, requestId)))[0];
const banked = async (p: Person) => (await owner.db.select({ workedDate: schema.toilAccrual.workedDate, days: schema.toilAccrual.daysCredited, minutes: schema.toilAccrual.otMinutes, expiresOn: schema.toilAccrual.expiresOn })
  .from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, p.employmentId)).orderBy(schema.toilAccrual.workedDate)).map((a) => ({ ...a, days: Number(a.days) }));
const requestsOf = (p: Person) => owner.db.select().from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.employmentId, p.employmentId));
const ledgerDays = async (p: Person) => (await owner.db.select({ days: schema.leaveLedger.days }).from(schema.leaveLedger)
  .innerJoin(schema.leaveType, eq(schema.leaveType.id, schema.leaveLedger.leaveTypeId))
  .where(and(eq(schema.leaveLedger.employmentId, p.employmentId), eq(schema.leaveType.code, 'REPLACEMENT')))).reduce((sum, l) => sum + Number(l.days), 0);
const events = async (requestId: string) => (await owner.db.select({ type: schema.domainEvent.eventType, payload: schema.domainEvent.payload })
  .from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId, requestId)));
const queued = async (requestId: string, ctx: SessionContext = hr) => (await listPendingReplacementLeaveRequests(ctx)).find((r) => r.id === requestId);
const sentBefore = (p: Person, line: TypedLine, submittedOn = TODAY) =>
  insertRequestSentBeforeAttendanceTimes({ tenantId: b.tenantId, employmentId: p.employmentId, submittedOn, lines: [line] });

const policyFor = (base: Base) => ({
  companyId: base.companyId, enabled: true, accrualBasis: 'hours_worked' as const, expiryDays: 90, onExpiry: 'convert_to_pay' as const,
  allowFirstScheduleEligible: false, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true,
  extendedHoursEnabled: true, extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0,
});
/** The subject, their line manager, and the person the manager has delegated decisions to. */
async function withApprovers(hours: Hours = EARLY) {
  const worker = await hire('Attendance Times Worker'), manager = await hire('Attendance Times Manager'), stand = await hire('Attendance Times Stand-in');
  await onEarlyShift(worker, b, hours);
  await setReportingLine(adminCtx(b), { subordinateEmploymentId: worker.employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
  // A stand-in must hold the delegator's own approval level, so they manage somebody too.
  const other = await hire('Attendance Times Other Team');
  await setReportingLine(adminCtx(b), { subordinateEmploymentId: other.employmentId, managerEmploymentId: stand.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
  await setReportingLine(adminCtx(b), { subordinateEmploymentId: manager.employmentId, managerEmploymentId: stand.employmentId, lineType: 'delegate', validFrom: '2024-01-01' });
  const approvers = { manager: await signIn(manager, 'manager'), delegate: await signIn(stand, 'manager') };
  return { worker, me: await signIn(worker, 'employee'), approvers };
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  sessionHolder.s = null;
  await resetDb();
  b = await seedAttendanceSubmissionBase();
  await setModule(b.tenantId, 'toil', 'active');
  hr = await entitledCtx(b);
  await setToilPolicy(hr, policyFor(b));
});

describe('the window a request is stored with', () => {
  it('is clock-in to clock-out on a rest day, shift end to clock-out on a working day, and past midnight is the next day', async () => {
    const p = await hire('Window Reader');
    await onEarlyShift(p);
    await clock(p, WORKDAY, '06:00', '18:30');
    await clock(p, REST[0], '08:10', '17:20');
    await clock(p, REST[1], '20:00', '23:00');
    await correctClocks(p.employmentId, REST[1], { out: '02:30:00' });
    await clock(p, WORKDAY_2, '06:00', '23:00');
    await correctClocks(p.employmentId, WORKDAY_2, { out: '01:30:00' });

    const sent = await send(p, [row(WORKDAY, 'workday'), row(REST[0]), row(REST[1]), row(WORKDAY_2, 'workday')]);
    const expected = [
      { workedDate: WORKDAY, fromTime: '14:00:00', toTime: '18:30:00', days: 0.5, minutes: 270 },
      { workedDate: REST[0], fromTime: '08:10:00', toTime: '17:20:00', days: 1, minutes: 550 },
      { workedDate: REST[1], fromTime: '20:00:00', toTime: '02:30:00', days: 0.5, minutes: 390 },
      { workedDate: WORKDAY_2, fromTime: '14:00:00', toTime: '01:30:00', days: 1, minutes: 690 },
    ].sort((x, y) => x.workedDate.localeCompare(y.workedDate));
    expect(await lines(sent.requestId)).toEqual(expected.map((l) => ({ ...l, accrualId: null })));
    expect(sent.totalDays).toBe(3);
    // Approved on the same attendance, it banks exactly what it was stored with.
    expect(await approve(sent.requestId)).toMatchObject({ granted: 4, daysCredited: 3 });
    expect((await banked(p)).map(({ workedDate, days, minutes }) => ({ workedDate, days, minutes })))
      .toEqual(expected.map(({ workedDate, days, minutes }) => ({ workedDate, days, minutes })));
  });

  it('⚠️ is empty for someone who left BEFORE the shift ended: an end before the start is not read as the next day', async () => {
    const p = await hire('Early Leaver');
    await onEarlyShift(p);
    await clock(p, WORKDAY, '06:00', '13:00');
    await expect(send(p, [row(WORKDAY, 'workday')])).rejects.toBeInstanceOf(ToilExtendedHoursBelowThresholdError);
    expect(await requestsOf(p)).toEqual([]);
  });

  it('starts at the clock-in for someone who only arrived after the shift had ended', async () => {
    const p = await hire('Late Arrival');
    await onEarlyShift(p);
    await clock(p, WORKDAY, '06:00', '18:00');
    await correctClocks(p.employmentId, WORKDAY, { in: '15:00:00', out: '19:30:00' });
    const sent = await send(p, [row(WORKDAY, 'workday')]);
    expect(await lines(sent.requestId)).toMatchObject([{ fromTime: '15:00:00', toTime: '19:30:00', minutes: 270, days: 0.5 }]);
  });

  it('starts at the company’s standard end of work for an employee with no assigned shift', async () => {
    await setAttendancePolicy(adminCtx(b), { companyId: b.companyId, workStart: '09:00', workEnd: '17:00', breakMinutes: 60, lateAfter: '09:00', halfDayBefore: '13:00', workingDays: [1, 2, 3, 4, 5] });
    const p = await hire('Policy Hours');
    await clock(p, WORKDAY, '09:00', '21:30');
    const sent = await send(p, [row(WORKDAY, 'workday')]);
    expect(await lines(sent.requestId)).toMatchObject([{ fromTime: '17:00:00', toTime: '21:30:00', minutes: 270, days: 0.5 }]);
    expect(await approve(sent.requestId)).toMatchObject({ granted: 1, daysCredited: 0.5 });
  });

  it('does not exist on a working day whose shift has no end: the request is refused and points to HR', async () => {
    const p = await hire('Full Flexi');
    const flexi = await createShift(adminCtx(b), {
      companyId: b.companyId, name: 'Flexi', code: 'RCA_FLEXI', type: 'full_flexi', startTime: null, endTime: null,
      normalMinutesOverride: 480, breakMinutes: 0, weeklyPattern: [1, 2, 3, 4, 5],
    });
    await assignDefaultShift(adminCtx(b), { employmentId: p.employmentId, shiftId: flexi.id });
    await clock(p, WORKDAY, '08:00', '21:00');
    await expect(send(p, [row(WORKDAY, 'workday')])).rejects.toThrow(`No shift end is on record for ${formatDmy(WORKDAY)}`);
    expect(await requestsOf(p)).toEqual([]);
  });
});

describe('D4 · correct attendance first', () => {
  it('refuses the whole request, naming every date without both clocks, and writes nothing', async () => {
    const p = await hire('Missing Clocks');
    await onEarlyShift(p);
    // REST[0] has no record at all, REST[1] no clock-out, REST[2] no clock-in, and REST[3] is complete.
    await clock(p, REST[1], '08:00', null);
    await clock(p, REST[2], '08:00', '17:00');
    await correctClocks(p.employmentId, REST[2], { in: null });
    await clock(p, REST[3], '08:00', '17:00');
    const refused = await send(p, REST.map((date) => row(date, 'rest_day', { claimStart: '08:00', claimEnd: '17:00' }))).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ReplacementRequestInvalidError);
    expect((refused as Error).message).toBe(noClocking(REST[0], REST[1], REST[2]));
    expect(await requestsOf(p)).toEqual([]);
    // What the form is told for each date, from the same rule.
    const claims = await Promise.all(REST.map(async (date) => (await extendedHoursDayForEmployment(hr, p.employmentId, date)).claim));
    expect(claims).toEqual([{ state: 'noClocking' }, { state: 'noClocking' }, { state: 'noClocking' }, { state: 'ready', claimStart: '08:00', claimEnd: '17:00', startFrom: 'clockIn' }]);
  });

  it('accepts the date once the correction is approved', async () => {
    const p = await hire('Corrected First');
    await onEarlyShift(p);
    await clock(p, REST[0], '08:00', null);
    await expect(send(p, [row(REST[0])])).rejects.toThrow(noClocking(REST[0]));
    await correct(p, REST[0], '08:00', '16:30');
    const sent = await send(p, [row(REST[0])]);
    expect(await lines(sent.requestId)).toMatchObject([{ fromTime: '08:00:00', toTime: '16:30:00', minutes: 510, days: 1 }]);
  });
});

describe('what the browser or the phone sends is not the claim', () => {
  it('a tampered web form changes neither the times, the credit nor the employee', async () => {
    const p = await hire('Form Sender'), other = await hire('Another Employee');
    await onEarlyShift(p);
    await onEarlyShift(other);
    await clock(p, REST[0], '08:00', '12:30');
    await clock(other, REST[0], '07:00', '19:00');
    sessionHolder.s = await signIn(p, 'employee');

    // The two reads take a date. An employment id sent with it is not a parameter, so the answer is the caller's own.
    const forged = (action: unknown, ...args: string[]) => (action as (...a: string[]) => Promise<unknown>)(...args);
    expect(await forged(leaveCreditDayFactsAction, REST[0], other.employmentId))
      .toMatchObject({ actualClockIn: '08:00:00', actualClockOut: '12:30:00', claim: { claimStart: '08:00', claimEnd: '12:30' } });
    expect(await forged(leaveCreditClaimReviewAction, REST[0], '00:00', '23:59', other.employmentId)).toEqual({ basis: 'legacy' });

    const form = new FormData();
    for (const [name, value] of Object.entries({ workedDate: REST[0], dayType: 'rest_day', claimStart: '00:00', claimEnd: '23:59', fromTime: '00:00', toTime: '23:59', days: '1', hours: '24', employmentId: other.employmentId }))
      form.append(name, value);
    form.set('reason', 'Covered the stock take');
    // Sent, and told so. Which of the two screens the employee returns to is c507f512's rule, tested with it.
    await expect(submitLeaveCreditRequestAction(form)).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_REDIRECT;replace;\/leave(\/credit)?\?toast=/) });
    expect(await requestsOf(other)).toEqual([]);
    const [request] = await requestsOf(p);
    expect(request).toMatchObject({ status: 'pending', totalDays: '0.50', totalHours: '4.50' });
    expect(await lines(request.id)).toMatchObject([{ fromTime: '08:00:00', toTime: '12:30:00', minutes: 270, days: 0.5 }]);
  });

  it('neither do times or days handed straight to the service', async () => {
    const p = await hire('Service Caller');
    await onEarlyShift(p);
    await clock(p, REST[0], '08:00', '12:30');
    const sent = await submitReplacementLeaveRequest(hr, {
      employmentId: p.employmentId, unit: 'day', reason: 'Covered the stock take', today: TODAY,
      lines: [{ workedDate: REST[0], sourceType: 'non_working_day', days: 1, fromTime: '00:00', toTime: '23:59' }],
    });
    expect(sent).toMatchObject({ totalDays: 0.5, totalHours: 4.5 });
    expect(await lines(sent.requestId)).toMatchObject([{ fromTime: '08:00:00', toTime: '12:30:00', minutes: 270, days: 0.5 }]);
  });

  it('the phone’s request stores attendance’s times too, and is told when there are none', async () => {
    const p = await hire('Phone Sender');
    await onEarlyShift(p);
    await clock(p, REST[0], '08:00', '12:30');
    const me = await signIn(p, 'employee');
    const fromPhone = (workedDate: string) => submitReplacementLeaveV2(me, p.employmentId, {
      requestId: randomUUID(), rows: [{ workedDate, dayType: 'rest_day', claimStart: '00:00', claimEnd: '23:59' }], reason: 'Covered the stock take', firstScheduleConsent: false,
    }, 'en');
    const done = await fromPhone(REST[0]);
    expect(done).toMatchObject({ outcome: 'submitted', totalDays: 0.5 });
    expect(await lines((done as { id: string }).id)).toMatchObject([{ fromTime: '08:00:00', toTime: '12:30:00', minutes: 270 }]);
    expect(await fromPhone(REST[1])).toEqual({ outcome: 'refused', code: 'invalid', message: noClocking(REST[1]) });
  });

  it('an employee can read or claim nobody else’s attendance, in their company or another customer’s', async () => {
    const p = await hire('Curious Employee'), colleague = await hire('Colleague');
    await onEarlyShift(colleague);
    await clock(colleague, REST[0], '08:00', '17:00');
    const elsewhere = await seedBase();
    await setModule(elsewhere.tenantId, 'toil', 'active');
    await setToilPolicy(await entitledCtx(elsewhere), policyFor(elsewhere));
    const stranger = await hire('Other Customer', elsewhere);
    await onEarlyShift(stranger, elsewhere);
    await clock(stranger, REST[0], '08:00', '17:00', elsewhere);

    const me = await signIn(p, 'employee');
    for (const target of [colleague, stranger]) {
      const seen = await extendedHoursDayForEmployment(me, target.employmentId, REST[0]).catch(() => null);
      expect(seen?.actualClockIn ?? null).toBeNull();
      expect(seen?.claim.state).not.toBe('ready');
      await expect(send(target, [row(REST[0])], me)).rejects.toThrow();
      expect(await requestsOf(target)).toEqual([]);
    }
    // Each is claimable by its own owner, so the refusals above are about who asked.
    expect((await send(colleague, [row(REST[0])], await signIn(colleague, 'employee'))).totalDays).toBe(1);
    expect((await send(stranger, [row(REST[0])], await signIn(stranger, 'employee', elsewhere))).totalDays).toBe(1);
  });
});

describe('attendance corrected while the request waits', () => {
  it.each(['manager', 'delegate'] as const)('changes the credit banked, the stored line and what the %s is shown', async (who) => {
    const { worker, me, approvers } = await withApprovers();
    await clock(worker, REST[0], '08:00', '17:00');
    await clock(worker, REST[1], '08:00', '16:00');
    const { requestId, totalDays } = await send(worker, [row(REST[0]), row(REST[1])], me);
    expect(totalDays).toBe(2);
    await correct(worker, REST[0], '08:00', '12:30');

    const shown = await queued(requestId, approvers[who]);
    expect(shown).toMatchObject({ totalDays: 1.5, totalHours: 12.5 });
    expect(shown?.dates.find((d) => d.workedDate === REST[0])).toMatchObject({ days: 0.5, eligibleMinutes: 270, fromTime: '08:00', toTime: '12:30' });
    expect(await header(requestId)).toMatchObject({ totalDays: '2.00', status: 'pending' }); // reading the queue changes nothing

    expect(await approve(requestId, approvers[who])).toMatchObject({ granted: 2, daysCredited: 1.5 });
    expect(await banked(worker)).toMatchObject([{ workedDate: REST[0], days: 0.5, minutes: 270 }, { workedDate: REST[1], days: 1, minutes: 480 }]);
    expect(await lines(requestId)).toMatchObject([
      { workedDate: REST[0], fromTime: '08:00:00', toTime: '12:30:00', days: 0.5, minutes: 270 },
      { workedDate: REST[1], fromTime: '08:00:00', toTime: '16:00:00', days: 1, minutes: 480 },
    ]);
    expect(await header(requestId)).toMatchObject({ status: 'approved', totalDays: '1.50', totalHours: '12.50' });
    expect(await ledgerDays(worker)).toBe(1.5);
  });

  it('refuses the approval, and says so in the queue, when a clock has gone or too little time is left', async () => {
    const p = await hire('Cleared Clock');
    await onEarlyShift(p);
    for (const date of [REST[0], REST[1]]) await clock(p, date, '08:00', '17:00');
    const cleared = await send(p, [row(REST[0])]), shortened = await send(p, [row(REST[1])]);
    await correctClocks(p.employmentId, REST[0], { out: null });
    await correctClocks(p.employmentId, REST[1], { out: '10:00:00' });
    await expect(approve(cleared.requestId)).rejects.toThrow(noClocking(REST[0]));
    await expect(approve(shortened.requestId)).rejects.toBeInstanceOf(ToilExtendedHoursBelowThresholdError);
    for (const { requestId } of [cleared, shortened]) {
      expect((await queued(requestId))?.dates[0].claimReview).toEqual({ basis: 'unavailable', reason: 'stale' });
      expect((await header(requestId)).status).toBe('pending');
    }
    expect(await banked(p)).toEqual([]);
    // The approver can still clear it from the list.
    expect(await decideReplacementLeaveRequest(hr, { requestId: cleared.requestId, decision: 'rejected' })).toMatchObject({ status: 'rejected' });
  });
});

/**
 * On a working day the window starts at the shift end, or at the clock-in for someone who clocked in after it, so a
 * corrected CLOCK-IN can move the credit while the clock-out stays as it was. The request below is sent on the first pair
 * of clocks; only the clock-in is corrected.
 */
describe('only the clock-in of a working day is corrected while the request waits', () => {
  async function sentThenClockInCorrected(shift: Hours, clocks: { in: string; out: string }, corrected: string | null) {
    const { worker, me, approvers } = await withApprovers(shift);
    await clock(worker, WORKDAY, shift.start, '23:50');
    await correctClocks(worker.employmentId, WORKDAY, { in: `${clocks.in}:00`, out: `${clocks.out}:00` });
    const { requestId, totalDays } = await send(worker, [row(WORKDAY, 'workday')], me);
    await correctClocks(worker.employmentId, WORKDAY, { in: corrected && `${corrected}:00` });
    const readers = [['the manager', approvers.manager], ['the delegate', approvers.delegate], ['HR', hr]] as const;
    return { worker, requestId, sentDays: totalDays, manager: approvers.manager, readers };
  }

  it.each([
    ['from after the shift end to its start', EARLY, { in: '15:00', out: '22:15' }, '06:00', 0.5, { days: 1, minutes: 495, fromTime: '14:00', toTime: '22:15' }],
    ['from the shift start to after its end', EARLY, { in: '06:00', out: '22:00' }, '15:00', 1, { days: 0.5, minutes: 420, fromTime: '15:00', toTime: '22:00' }],
    ['on a night shift, from after its end to its start', NIGHT, { in: '07:00', out: '14:05' }, '22:00', 0.5, { days: 1, minutes: 485, fromTime: '06:00', toTime: '14:05' }],
    ['on a night shift, from its start to after its end', NIGHT, { in: '21:55', out: '14:05' }, '07:00', 1, { days: 0.5, minutes: 425, fromTime: '07:00', toTime: '14:05' }],
  ])('%s: every approver is shown the credit the approval grants', async (_name, shift, clocks, corrected, sentAs, now) => {
    const { worker, requestId, sentDays, manager, readers } = await sentThenClockInCorrected(shift, clocks, corrected);
    expect(sentDays).toBe(sentAs);
    const shown: number[] = [];
    for (const [who, ctx] of readers) {
      const listed = await queued(requestId, ctx);
      expect(listed, `the list ${who} sees`).toMatchObject({ totalDays: now.days, dates: [{ days: now.days, eligibleMinutes: now.minutes, fromTime: now.fromTime, toTime: now.toTime }] });
      shown.push(listed!.totalDays);
    }
    const granted = await approve(requestId, manager);
    expect(shown).toEqual(readers.map(() => granted.daysCredited));
    expect(await banked(worker)).toMatchObject([{ workedDate: WORKDAY, days: now.days, minutes: now.minutes }]);
  });

  it.each([
    ['is cleared and the clock-out kept', EARLY, { in: '06:00', out: '22:00' }, null, ReplacementRequestInvalidError],
    ['moves past midnight on an evening shift', EVENING, { in: '14:00', out: '07:45' }, '00:15', ToilExtendedHoursBelowThresholdError],
    ['shows that the clock-out was on the same day, before the shift ended', EVENING, { in: '14:00', out: '13:00' }, '12:00', ToilExtendedHoursBelowThresholdError],
  ])('when it %s, every approver is told it cannot be approved, and it is not', async (_name, shift, clocks, corrected, refusal) => {
    const { worker, requestId, sentDays, manager, readers } = await sentThenClockInCorrected(shift, clocks, corrected);
    expect(sentDays).toBe(1);
    for (const [who, ctx] of readers)
      expect((await queued(requestId, ctx))?.dates[0].claimReview, `the list ${who} sees`).toEqual({ basis: 'unavailable', reason: 'stale' });
    await expect(approve(requestId, manager)).rejects.toBeInstanceOf(refusal);
    expect(await banked(worker)).toEqual([]);
    expect((await header(requestId)).status).toBe('pending');
  });
});

describe('attendance corrected after the approval', () => {
  it('changes nothing already credited', async () => {
    const p = await hire('Already Credited');
    await onEarlyShift(p);
    await clock(p, REST[0], '08:00', '17:00');
    const { requestId } = await send(p, [row(REST[0])]);
    await approve(requestId);
    const read = async () => ({ banked: await banked(p), lines: await lines(requestId), header: await header(requestId), days: await ledgerDays(p) });
    const before = await read();
    expect(before.banked).toMatchObject([{ days: 1, minutes: 540 }]);
    for (const out of ['10:00:00', '23:30:00', null]) {
      await correctClocks(p.employmentId, REST[0], { out });
      expect(await read()).toEqual(before);
      await expect(approve(requestId)).rejects.toBeInstanceOf(ReplacementRequestNotPendingError);
    }
  });
});

describe('a request sent before the change keeps the times its employee typed', () => {
  const typedEvening = { workedDate: WORKDAY, sourceType: 'extended_hours', workedDayKind: 'workday', fromTime: '14:00', toTime: '19:51', days: 0.5, minutes: 351, shiftEnd: '14:00' } satisfies TypedLine;
  const typedRestDay = { workedDate: REST[0], sourceType: 'non_working_day', workedDayKind: 'rest_day', fromTime: '09:00', toTime: '17:00', days: 1, minutes: 480 } satisfies TypedLine;

  // The two cases owner round r353 was decided on: clocked out at the shift end, and no attendance at all.
  it.each([['clocked out at the shift end', true], ['with no attendance record', false]] as const)('351 typed minutes %s still earn half a day', async (_name, clocked) => {
    const p = await hire('Typed Evening');
    await onEarlyShift(p);
    if (clocked) await clock(p, WORKDAY, '06:00', '14:00');
    const requestId = await sentBefore(p, { ...typedEvening, actualClockOut: clocked ? '14:00' : null });
    expect((await queued(requestId))).toMatchObject({ totalDays: 0.5, dates: [{ fromTime: '14:00:00', toTime: '19:51:00', eligibleMinutes: 351 }] });
    expect(await approve(requestId)).toMatchObject({ granted: 1, daysCredited: 0.5 });
    expect(await lines(requestId)).toMatchObject([{ fromTime: '14:00:00', toTime: '19:51:00', minutes: 351, days: 0.5 }]);
  });

  it.each(['manager', 'delegate'] as const)('through the %s’s approval, whatever attendance says', async (who) => {
    const { worker, approvers } = await withApprovers();
    await clock(worker, REST[0], '08:00', '12:00');
    const requestId = await sentBefore(worker, typedRestDay);
    expect(await queued(requestId, approvers[who])).toMatchObject({ totalDays: 1, dates: [{ fromTime: '09:00:00', toTime: '17:00:00', days: 1 }] });
    expect(await approve(requestId, approvers[who])).toMatchObject({ granted: 1, daysCredited: 1 });
    expect(await lines(requestId)).toMatchObject([{ fromTime: '09:00:00', toTime: '17:00:00', days: 1, minutes: 480 }]);
  });

  it('is told apart by what was recorded with the request, not by its date', async () => {
    const p = await hire('Same Day');
    await onEarlyShift(p);
    for (const date of [REST[0], REST[1]]) await clock(p, date, '08:00', '17:00');
    // The same submission date, the same attendance, and one was sent each way.
    const before = await sentBefore(p, typedRestDay), { requestId: after } = await send(p, [row(REST[1])]);
    expect((await header(before)).submittedOn).toBe((await header(after)).submittedOn);
    for (const date of [REST[0], REST[1]]) await correctClocks(p.employmentId, date, { out: '12:30:00' });
    expect((await approve(before)).daysCredited).toBe(1);
    expect((await approve(after)).daysCredited).toBe(0.5);

    const MARKER = 'replacement-leave-request.times-from-attendance';
    expect((await events(before)).filter((e) => e.type === MARKER)).toEqual([]);
    expect((await events(after)).filter((e) => e.type === MARKER).map((e) => e.payload)).toEqual([{ dates: [{ workedDate: REST[1], claimStart: '08:00', claimEnd: '17:00' }] }]);
    // The submitted event itself is unchanged: migration 0622 fixes its keys.
    const [submitted] = (await events(after)).filter((e) => e.type === 'replacement-leave-request.submitted');
    expect(Object.keys(submitted.payload as object).sort()).toEqual(['dates', 'extendedHoursDates', 'nonWorkingDayDates', 'submittedOn', 'totalDays', 'totalHours', 'unit']);
  });
});

describe('D5 · HR’s Add Replacement Credit', () => {
  it('still credits the times HR typed, over a different attendance record or none', async () => {
    const p = await hire('HR Exception');
    await onEarlyShift(p);
    await clock(p, REST[0], '08:00', '12:00');
    const granted = await grantLeaveCreditRows(hr, {
      employmentId: p.employmentId, reason: 'Badge reader was down', today: TODAY,
      rows: [row(REST[0], 'rest_day', { claimStart: '09:00', claimEnd: '17:00' }), row(REST[1], 'rest_day', { claimStart: '09:00', claimEnd: '13:00' })],
    });
    expect(granted).toBeTruthy();
    expect(await banked(p)).toMatchObject([{ workedDate: REST[0], days: 1, minutes: 480 }, { workedDate: REST[1], days: 0.5, minutes: 240 }]);
  });
});

describe('the before/after report HR signs off before release', () => {
  it('sets typed times beside attendance’s for the last 90 days, and writes nothing', async () => {
    const p = await hire('Attendance Times Compared');
    await onEarlyShift(p);
    await clock(p, REST[0], '09:00', '13:00');
    await clock(p, WORKDAY, '06:00', '22:00');
    await clock(p, REST[2], '08:00', '16:00');
    const typedDay = (workedDate: string, fromTime: string, toTime: string, days: number, minutes: number): TypedLine =>
      ({ workedDate, sourceType: 'non_working_day', workedDayKind: 'rest_day', fromTime, toTime, days, minutes });
    await sentBefore(p, typedDay(REST[0], '08:00', '20:00', 1, 720));
    await sentBefore(p, typedDay(REST[1], '08:00', '16:00', 1, 480));
    await sentBefore(p, { workedDate: WORKDAY, sourceType: 'extended_hours', workedDayKind: 'workday', fromTime: '14:00', toTime: '22:00', days: 1, minutes: 480, shiftEnd: '14:00', actualClockOut: '22:00' });
    await sentBefore(p, typedDay(REST[3], '08:00', '16:00', 1, 480), addCalendarMonths(TODAY, -6));
    await send(p, [row(REST[2])]);
    const operator = await createAppUser(b.tenantId, null, 'hr_admin');
    const stored = async () => ({ requests: await requestsOf(p), lines: await owner.db.select().from(T).where(eq(T.subjectEmploymentId, p.employmentId)).orderBy(T.id), banked: await banked(p) });
    const before = await stored();

    const report = await reportReplacementCreditAttendanceTimes(owner, { tenantId: b.tenantId, actorUserId: operator, today: TODAY });

    // The request that already took its times from attendance is counted, not compared; the six-month-old one is outside.
    expect(report.alreadyFromAttendance).toBe(1);
    const byDate = new Map(report.rows.map((r) => [r.workedDate, r]));
    expect([...byDate.keys()].sort()).toEqual([REST[0], REST[1], WORKDAY].sort());
    expect(byDate.get(REST[0])).toMatchObject({ typed: { start: '08:00', end: '20:00' }, attendance: { start: '09:00', end: '13:00' }, before: 1, after: 0.5, refused: null, timesDiffer: true });
    expect(byDate.get(REST[1])).toMatchObject({ typed: { start: '08:00', end: '16:00' }, attendance: null, before: 1, after: 0, refused: 'noClocking', timesDiffer: true });
    expect(byDate.get(WORKDAY)).toMatchObject({ typed: { start: '14:00', end: '22:00' }, attendance: { start: '14:00', end: '22:00' }, before: 1, after: 1, refused: null, timesDiffer: false });
    expect(report.companies).toEqual([{ companyId: b.companyId, dates: 3, timesDiffer: 2, less: 1, more: 0, refused: 1, before: 3, after: 1.5 }]);
    expect(await stored()).toEqual(before);

    const printed = formatAttendanceTimesReport(report).join('\n');
    expect(printed).toContain('READ ONLY. Nothing was written.');
    expect(printed).toContain('refused: no clock-in or clock-out');
    expect(printed).not.toContain('Attendance Times Compared');
  });

  it('refuses an operator who would be shown only part of it', async () => {
    const p = await hire('Attendance Times Narrow');
    const employee = await createAppUser(b.tenantId, p.personId, 'employee');
    await expect(reportReplacementCreditAttendanceTimes(owner, { tenantId: b.tenantId, actorUserId: employee, today: TODAY }))
      .rejects.toThrow('must be an HR administrator of every company');
  });
});
