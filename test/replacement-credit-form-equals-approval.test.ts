/**
 * Board 29246f3d (revision 2, Point 3) — the credit on the request form IS the credit the approval banks.
 * The form works its figure out in the browser from the tiers it is handed; the approval works its own out from the
 * database. This compares the two for the same dates and attendance, on thresholds no default would reproduce.
 * Dates sit in last calendar month, derived from the HR date owner.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { adminCtx, closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { checkIn, checkOut } from '../core/attendance';
import { assignDefaultShift, createShift, setRestDay } from '../core/roster';
import { todayInKualaLumpur } from '../lib/hr-date';
import { leaveCreditWindowCredit } from '../lib/extended-hours';
import { extendedHoursPolicyForCompanyTx, setToilPolicy } from '../core/toil';
import { withTenant } from '../db/client';
import { twoStepRules } from './helpers/credit-rules';
import { submitLeaveCreditRequest } from '../core/leave-credit-request';
import { decideReplacementLeaveRequest, extendedHoursDayForEmployment, leaveCreditOfferForEmployment } from '../core/replacement-request';

let b: Base;
let ctx: SessionContext;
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
const WORKDAY = weekdayOf(3), OFF_DAY = weekdayOf(6), REST_DAY = weekdayOf(7);
/** Half from 3 h 20 min, full from 7 h, after a 30 minute break and 10 minutes of grace. */
const TIERS = { extendedHalfDayMinutes: 200, extendedFullDayMinutes: 420, extendedBreakMinutes: 30, extendedGraceMinutes: 10 };
/** cc6006e7 stage 2: those two lengths are the company's first conversion tables, with the id the database gave the version. */
const RULES = { ...twoStepRules(200, 420, 30, 10), versions: [{ ...twoStepRules(200, 420).versions[0], id: expect.any(String) }] };

beforeAll(async () => { await migrateTestDb(); });
afterAll(async () => { await closeAll(); });
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  ctx = await entitledCtx(b);
  await setToilPolicy(ctx, {
    companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay',
    allowFirstScheduleEligible: false, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true,
    extendedHoursEnabled: true, ...TIERS,
  });
});

describe('the figure on the form and the figure banked', () => {
  it('agree for each date and in total, on every day type', async () => {
    const a = adminCtx(b);
    const { employmentId } = await hireEmployee(a, {
      person: { fullName: 'Form Equals Approval', primaryEmail: `rcf_${Math.random().toString(36).slice(2)}@t.local` },
      companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
    });
    await setCompensation(a, { employmentId, basicSalary: 9000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
    const shift = await createShift(a, {
      companyId: b.companyId, name: 'Early', code: 'RCF_EARLY', startTime: '06:00:00', endTime: '14:00:00', breakMinutes: 60,
      weeklyPattern: [1, 2, 3, 4, 5], offPattern: [6],
    });
    await assignDefaultShift(a, { employmentId, shiftId: shift.id });
    await setRestDay(a, { employmentId, shiftDate: REST_DAY });
    const worked = [
      { workedDate: REST_DAY, dayType: 'rest_day' as const, in: '08:00', out: '17:00', claimStart: '08:00', claimEnd: '17:00', days: 1 },
      // Exactly 240 minutes: 200 counted, so the half-day threshold itself is met.
      { workedDate: OFF_DAY, dayType: 'off_day' as const, in: '08:00', out: '12:00', claimStart: '08:00', claimEnd: '12:00', days: 0.5 },
      // From the 14:00 shift end: 460 minutes, 420 counted, so the full-day threshold itself is met.
      { workedDate: WORKDAY, dayType: 'workday' as const, in: '06:00', out: '21:40', claimStart: '14:00', claimEnd: '21:40', days: 1 },
    ];
    for (const day of worked) {
      await checkIn(a, { employmentId, date: day.workedDate, time: `${day.in}:00` });
      await checkOut(a, { employmentId, date: day.workedDate, time: `${day.out}:00` });
    }

    // What the form is handed, and the one function it derives each row with.
    const offer = (await leaveCreditOfferForEmployment(ctx, employmentId))!;
    expect(offer.tiers).toEqual(RULES);
    expect(await withTenant(ctx, (tx) => extendedHoursPolicyForCompanyTx(tx, b.companyId))).toMatchObject(RULES);
    const onForm = new Map<string, number>();
    for (const day of worked) {
      const facts = await extendedHoursDayForEmployment(ctx, employmentId, day.workedDate);
      expect(facts.kind).toBe(day.dayType);
      onForm.set(day.workedDate, leaveCreditWindowCredit({
        workedDate: day.workedDate, dayType: facts.kind, claimStart: day.claimStart, claimEnd: day.claimEnd,
        shiftEnd: facts.shiftEnd, actualClockOut: facts.actualClockOut, tiers: offer.tiers,
      }).days);
    }
    // Written out by hand, so the comparison below is not two copies of one mistake.
    expect(worked.map((day) => onForm.get(day.workedDate))).toEqual(worked.map((day) => day.days));

    const submitted = await submitLeaveCreditRequest(ctx, {
      employmentId, reason: 'Covered the stock take', today: TODAY,
      rows: worked.map(({ workedDate, dayType, claimStart, claimEnd }) => ({ workedDate, dayType, claimStart, claimEnd })),
    });
    expect(submitted.totalDays).toBe(2.5);
    const decided = await decideReplacementLeaveRequest(ctx, { requestId: submitted.requestId, decision: 'approved' });
    expect(decided).toMatchObject({ granted: 3, daysCredited: 2.5 });
    const banked = await owner.db.select({ workedDate: schema.toilAccrual.workedDate, days: schema.toilAccrual.daysCredited })
      .from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employmentId));
    expect(new Map(banked.map((row) => [row.workedDate, Number(row.days)]))).toEqual(new Map(worked.map((d) => [d.workedDate, onForm.get(d.workedDate)!])));
  });
});
