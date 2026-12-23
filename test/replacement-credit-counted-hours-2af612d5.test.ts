/**
 * 2af612d5 with cc6006e7 stage 2 — THE HOURS OF A CREDIT ARE THE SAME TO THE EMPLOYEE AND TO HR.
 *
 * Since the conversion tables, a roster or automatic credit for one rest day or holiday keeps the day's WHOLE overtime in
 * `ot_minutes` (a statutory payment on expiry is worked out from it) and the minutes its days came from in
 * `conversion_minutes`. HR's details show the second. So must Replacement Credit Request, for every way a credit is made.
 *
 * Every credit below is made by the service that makes it, except the one granted before the tables, which is a stored row.
 * The minutes expected are written out by hand from the times and the deductions.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { checkIn, checkOut, decideAttendanceCorrection, requestAttendanceCorrection } from '../core/attendance';
import { setCompensation } from '../core/comp';
import { listOwnLeaveCreditHistory } from '../core/leave-credit-history';
import { submitLeaveCreditRequest, type LeaveCreditRowInput } from '../core/leave-credit-request';
import { hireEmployee } from '../core/org';
import { ownCreditScreenFacts } from '../core/own-leave-screens';
import { replacementCreditDetails } from '../core/replacement-credit-details';
import { decideReplacementLeaveRequest, submitReplacementLeaveRequest } from '../core/replacement-request';
import { setRestDay } from '../core/roster';
import { accrueToil, grantLeaveCredit, grantLeaveCreditRows, setToilPolicy } from '../core/toil';
import { todayInKualaLumpur } from '../lib/hr-date';
import { creditRequestRows } from '../lib/leave-credit-history';
import { createAttendancePolicyStorageFixtures } from './attendance-policy-storage-fixture';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { seedAttendanceSubmissionBase } from './helpers/attendance-submission-fixture';
import { createPinnedHrDay } from './helpers/pinned-hr-day';

const TODAY = todayInKualaLumpur();
const APPROVED = new Date();
/** A day of last month, rostered below as a rest day. */
const day = (n: number) => {
  const [y, m] = TODAY.split('-').map(Number);
  return `${new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7)}-${String(n).padStart(2, '0')}`;
};
const DAY = { roster: day(3), attendance: day(5), asked: day(7), askedInHours: day(9), added: day(11), typed: day(13), older: day(15) };

let b: Base;
let hr: SessionContext;
const hrDay = createPinnedHrDay();
beforeAll(migrateTestDb);
afterAll(closeAll);
afterEach(() => hrDay.release());
beforeEach(resetDb);

/** The employee, as signed in: their own record and nothing else. */
const signedIn = async (personId: string): Promise<SessionContext> =>
  ({ tenantId: b.tenantId, userId: await createAppUser(b.tenantId, personId, 'employee'), personId, roles: ['employee'], entitlements: hr.entitlements });
/** What Replacement Credit Request reads and lists for that employee: the page's own two reads and its own join. */
const onScreen = async (employee: SessionContext) => {
  const facts = await ownCreditScreenFacts(employee);
  return { grants: facts.grants, rows: creditRequestRows(await listOwnLeaveCreditHistory(employee), facts) };
};

it('shows the minutes the days came from, never the day’s whole overtime, for every way a credit is made', async () => {
  b = await seedAttendanceSubmissionBase();
  await setModule(b.tenantId, 'toil', 'active');
  hr = await entitledCtx(b);
  // An hour of break and an hour of grace come off before a table is read: half a day from 4 hours, a whole one from 8.
  await setToilPolicy(hr, {
    companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'lapse', allowFirstScheduleEligible: false, autoAccrueOnApproval: true,
    carryForwardAtYearEnd: false, employeeRequestEnabled: true, extendedHoursEnabled: true, extendedBreakMinutes: 60, extendedGraceMinutes: 60,
  });
  const e = await hireEmployee(hr, {
    person: { fullName: 'Fictional Holder', primaryEmail: `${randomUUID()}@example.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01', grantLeaveTypes: [],
  });
  const { employmentId } = e;
  await setCompensation(hr, { employmentId, basicSalary: 9000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  for (const shiftDate of Object.values(DAY)) await setRestDay(hr, { employmentId, shiftDate });
  const employee = await signedIn(e.personId);

  const clocked = async (date: string, from: string, to: string) => {
    await checkIn(hr, { employmentId, date, time: `${from}:00` });
    await checkOut(hr, { employmentId, date, time: `${to}:00` });
  };
  const window = (workedDate: string): LeaveCreditRowInput => ({ workedDate, dayType: 'rest_day', claimStart: '06:00', claimEnd: '14:00' });
  const approve = (requestId: string) => decideReplacementLeaveRequest(hr, { requestId, decision: 'approved', decidedAt: APPROVED });

  // Elected from the roster: 9 hours on the clock are 8 worked, and 6 are counted.
  await clocked(DAY.roster, '08:00', '17:00');
  await accrueToil(hr, { employmentId, workedDate: DAY.roster, approvedOn: APPROVED });
  // Automatic, on an approved correction: 11 hours on the clock are 10 worked, and 8 are counted.
  const { correctionId } = await requestAttendanceCorrection(hr, { employmentId, date: DAY.attendance, checkIn: '08:00', checkOut: '19:00', reason: 'Badge reader was down' });
  await decideAttendanceCorrection(hr, { expectedStageIndex: 0, correctionId, decision: 'approved', today: TODAY });
  // Asked for, and read from the table: 8 hours claimed, 6 counted.
  await clocked(DAY.asked, '06:00', '14:00');
  await approve((await submitLeaveCreditRequest(hr, { employmentId, rows: [window(DAY.asked)], reason: 'Stock take', today: TODAY })).requestId);
  // Asked for in hours: declared, 10 hours over an 8-hour day, so more than one day.
  await clocked(DAY.askedInHours, '06:00', '16:00');
  await approve((await submitReplacementLeaveRequest(hr, { employmentId, unit: 'hour', lines: [{ workedDate: DAY.askedInHours, fromTime: '06:00', toTime: '16:00' }], today: TODAY })).requestId);
  // Added by HR: from a window, and with the days typed.
  await grantLeaveCreditRows(hr, { employmentId, rows: [window(DAY.added)], reason: 'Stock take', today: TODAY, approvedOn: APPROVED });
  await grantLeaveCredit(hr, { employmentId, workedDate: DAY.typed, days: 0.5, reason: 'Stock take', today: TODAY });
  // As stored: a credit from before the tables has one figure only.
  await owner.db.insert(schema.toilAccrual).values({
    tenantId: b.tenantId, employmentId, workedDate: DAY.older, otMinutes: 450, daysCredited: '0.94', dayType: 'rest_day', workedDayKind: 'rest_day', accrualBasis: 'hours_worked', source: 'roster', approvedOn: APPROVED, expiresOn: TODAY,
  });

  const lots = await owner.db.select().from(schema.toilAccrual).where(and(eq(schema.toilAccrual.tenantId, b.tenantId), eq(schema.toilAccrual.employmentId, employmentId)));
  const lotOn = (date: string) => lots.find((l) => l.workedDate === date)!;
  const { grants, rows } = await onScreen(employee);
  expect([lots.length, grants.length, rows.length]).toEqual([7, 7, 7]);

  /** Per day: how the days were found, days, the day's overtime as stored, and the minutes counted. */
  const EXPECTED: Record<keyof typeof DAY, [string | null, number, number, number]> = {
    roster: ['table', 0.5, 480, 360],
    attendance: ['table', 1, 600, 480],
    asked: ['table', 0.5, 360, 360],
    askedInHours: ['declared', 1.25, 600, 600],
    added: ['table', 0.5, 360, 360],
    typed: ['declared', 0.5, 240, 240],
    older: [null, 0.94, 450, 450],
  };
  for (const [way, [basis, days, whole, counted]] of Object.entries(EXPECTED) as [keyof typeof DAY, (typeof EXPECTED)[keyof typeof DAY]][]) {
    const lot = lotOn(DAY[way]);
    expect([lot.conversionBasis, Number(lot.daysCredited), lot.otMinutes], way).toEqual([basis, days, whole]);
    const forHr = (await replacementCreditDetails(hr, { accrualId: lot.id }))!;
    expect([forHr.countedMinutes, forHr.daysCredited], `${way}, to HR`).toEqual([counted, days]);
    const grant = grants.find((g) => g.accrualId === lot.id)!;
    expect.soft([grant.hours, grant.approvedDays], `${way}, the credit as the employee's screens read it`).toEqual([counted / 60, days]);
    const row = rows.find((r) => r.workedDate === DAY[way])!;
    expect.soft([row.kind, row.hours, row.creditedDays], `${way}, in View`).toEqual([way === 'asked' || way === 'askedInHours' ? 'request' : 'credit', counted / 60, days]);
  }
}, 120_000);

it('and for work past midnight, whose minutes are counted date by date and kept as one figure', async () => {
  hrDay.pin();
  b = await seedBase();
  await setModule(b.tenantId, 'attendance', 'active');
  await setModule(b.tenantId, 'toil', 'active');
  hr = adminCtx(b);
  const { fixture } = createAttendancePolicyStorageFixtures({ get b() { return b; }, get ctx() { return hr; }, day: hrDay.day });
  hr = await entitledCtx(b);
  // A working day that runs into a rest day: 23:00 to 01:00, an hour on each date.
  const f = await fixture('auto', '12', 'actual', false, undefined, 555, true, { mode: 'none', step: null }, 120, 'earliest', true);
  await setToilPolicy(hr, {
    companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false, autoAccrueOnApproval: false,
    carryForwardAtYearEnd: false, employeeRequestEnabled: true, extendedHoursEnabled: true, extendedHalfDayMinutes: 60, extendedFullDayMinutes: 120,
  });
  const { rows: [{ accrualId }] } = await grantLeaveCreditRows(hr, { employmentId: f.employmentId, reason: 'Stock take', today: f.sourceDate, rows: [{ workedDate: f.sourceDate, dayType: 'workday', claimStart: '23:00', claimEnd: '01:00' }] });
  const [lot] = await owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.id, accrualId));
  expect([lot.conversionBasis, lot.conversionMinutes, lot.otMinutes, lot.datedCredit!.parts.map((p) => p.countedMinutes)]).toEqual(['dated', null, 120, [60, 60]]);
  expect(await replacementCreditDetails(hr, { accrualId })).toMatchObject({ countedMinutes: 120, daysCredited: 1 });
  const { grants, rows } = await onScreen(await signedIn(f.personId));
  expect(grants.map((g) => [g.accrualId, g.hours])).toEqual([[accrualId, 2]]);
  expect(rows.map((r) => [r.rowId, r.hours, r.creditedDays])).toEqual([[accrualId, 2, 1]]);
}, 60_000);
