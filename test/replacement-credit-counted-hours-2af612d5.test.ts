/**
 * 2af612d5 with cc6006e7 stage 2 — THE HOURS OF A CREDIT ARE THE SAME TO THE EMPLOYEE AND TO HR.
 *
 * Since the conversion tables, a roster or automatic credit for one rest day or holiday keeps the day's WHOLE overtime in
 * `ot_minutes` (a statutory payment on expiry is worked out from it) and the minutes its days came from in
 * `conversion_minutes`. HR's details show the second. So must Replacement Credit Request, for every way a credit is made.
 *
 * Every credit below is made by the service that makes it, except the two that need a row as it is stored: one over several
 * dates, and one granted before the tables. The minutes expected are written out by hand from the times and the deductions.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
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
import type { DatedToilCreditEvidence } from '../lib/toil-dated-credit';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, setModule } from './harness';
import { seedAttendanceSubmissionBase } from './helpers/attendance-submission-fixture';

const TODAY = todayInKualaLumpur();
const APPROVED = new Date();
/** A day of last month, rostered below as a rest day. */
const day = (n: number) => {
  const [y, m] = TODAY.split('-').map(Number);
  return `${new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7)}-${String(n).padStart(2, '0')}`;
};
const DAY = { roster: day(3), attendance: day(5), asked: day(7), askedInHours: day(9), added: day(11), typed: day(13), dated: day(15), older: day(17) };

beforeAll(migrateTestDb);
afterAll(closeAll);

it('shows the minutes the days came from, never the day’s whole overtime, for every way a credit is made', async () => {
  await resetDb();
  const b = await seedAttendanceSubmissionBase();
  await setModule(b.tenantId, 'toil', 'active');
  const hr = await entitledCtx(b);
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
  const employee: SessionContext = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, e.personId, 'employee'), personId: e.personId, roles: ['employee'], entitlements: hr.entitlements };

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
  // As stored: work past midnight counted date by date, and a credit from before the tables, which has one figure only.
  const datedCredit: DatedToilCreditEvidence = {
    v: 1, sourceDate: DAY.dated, calculationId: randomUUID(), sourceRevision: 1, durationDigest: 'a'.repeat(64), path: 'roster', consumptionOrder: 'earliestDateFirst', sourceMinutes: 300, countedMinutes: 270, days: 0.5, parts: [],
  };
  const stored = { tenantId: b.tenantId, employmentId, accrualBasis: 'hours_worked' as const, source: 'roster' as const, approvedOn: APPROVED, expiresOn: TODAY };
  await owner.db.insert(schema.toilAccrual).values([
    { ...stored, workedDate: DAY.dated, otMinutes: 270, daysCredited: '0.50', datedCredit, conversionBasis: 'dated' },
    { ...stored, workedDate: DAY.older, otMinutes: 450, daysCredited: '0.94', dayType: 'rest_day', workedDayKind: 'rest_day' },
  ]);

  const lots = await owner.db.select().from(schema.toilAccrual).where(and(eq(schema.toilAccrual.tenantId, b.tenantId), eq(schema.toilAccrual.employmentId, employmentId)));
  const lotOn = (date: string) => lots.find((l) => l.workedDate === date)!;
  const facts = await ownCreditScreenFacts(employee);
  const rows = creditRequestRows(await listOwnLeaveCreditHistory(employee), facts);
  expect([lots.length, facts.grants.length, rows.length]).toEqual([8, 8, 8]);

  /** Per day: how the days were found, days, the day's overtime as stored, and the minutes counted. */
  const EXPECTED: Record<keyof typeof DAY, [string | null, number, number, number]> = {
    roster: ['table', 0.5, 480, 360],
    attendance: ['table', 1, 600, 480],
    asked: ['table', 0.5, 360, 360],
    askedInHours: ['declared', 1.25, 600, 600],
    added: ['table', 0.5, 360, 360],
    typed: ['declared', 0.5, 240, 240],
    dated: ['dated', 0.5, 270, 270],
    older: [null, 0.94, 450, 450],
  };
  for (const [way, [basis, days, whole, counted]] of Object.entries(EXPECTED) as [keyof typeof DAY, (typeof EXPECTED)[keyof typeof DAY]][]) {
    const lot = lotOn(DAY[way]);
    expect([lot.conversionBasis, Number(lot.daysCredited), lot.otMinutes], way).toEqual([basis, days, whole]);
    const forHr = (await replacementCreditDetails(hr, { accrualId: lot.id }))!;
    expect([forHr.countedMinutes, forHr.daysCredited], `${way}, to HR`).toEqual([counted, days]);
    const grant = facts.grants.find((g) => g.accrualId === lot.id)!;
    expect.soft([grant.hours, grant.approvedDays], `${way}, the credit as the employee's screens read it`).toEqual([counted / 60, days]);
    const row = rows.find((r) => r.workedDate === DAY[way])!;
    expect.soft([row.kind, row.hours, row.creditedDays], `${way}, on the list and in View`).toEqual([way === 'asked' || way === 'askedInHours' ? 'request' : 'credit', counted / 60, days]);
  }
}, 120_000);
