/**
 * Board 08baa4ba — a Replacement Credit whose days HR enters, on a day whose overtime a dated Overtime Setting works out.
 *
 * ⚠️ MONEY. Such a credit reserves no overtime: a reservation takes the calculation's own minutes, and HR's days are not those. The
 * credit alone has to keep the pay out, so this pins, on real settings, clockings and payslips:
 *  - the credited day is paid by nobody: not moved into a payroll (refused in words, and by the database), not on the payslip;
 *  - overtime already reserved for pay refuses the credit, and a reversed credit gives the pay back;
 *  - a day whose overtime cannot be worked out is said to be unknown, does not hold the payroll run once HR entered days for it (a
 *    credit worked out from times holds it as before), and is neither credited nor taken back after payroll started;
 *  - the reports say the day's overtime went to leave;
 *  - payroll does the same after the customer is taken off the server setting.
 * Everyone works 09:00 to 18:00 at RM 12 an hour × 1.5; 18:00 to 19:30 is RM 27.00. All names are invented.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { requestAttendanceCorrection } from '../core/attendance';
import { readAttendanceBreakdownFactsTx } from '../core/attendance-breakdown-read';
import { attendanceClockData } from '../core/attendance-clock-data';
import { grantDeclaredLeaveCredits, leaveCreditDates } from '../core/leave-credit-declared';
import { reverseLeaveCredit, setToilPolicy } from '../core/toil';
import { formulaOvertimeCashForRowsTx, readOvertimeCalculationTx, reserveOvertimeSettlementTx } from '../packs/attendance/service';
import { overtimePatternTransferOptions, transferOvertimePatternToPayroll } from '../packs/payroll/service';
import { closeAll, entitledCtx, migrateTestDb, owner, setModule, type Base } from './harness';
import type { Approver } from './helpers/auto-preplanned-fixture';
import { PAID, approveBy, journeyBase, journeySteps, markOf, payableWorker } from './helpers/auto-preplanned-journey';
import { dayFromToday, onDay } from './helpers/auto-preplanned-setting-fixture';

let b: Base;
let ctx: SessionContext;
let approver: Approver;
let shiftId = '';
let steps: ReturnType<typeof journeySteps>;
/** The day worked, and the day HR adds the credit: a setting only starts in the future, so the process clock moves on. */
const DATE = dayFromToday(2);
const TODAY = dayFromToday(4);

beforeAll(migrateTestDb);
afterAll(closeAll);
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
/** The server setting that lists the customers whose HR enters days. */
const daysByHr = (on: boolean) => vi.stubEnv('AIHR_REPLACEMENT_CREDIT_HR_DAYS_TENANTS', on ? b.tenantId : undefined);
beforeEach(async () => {
  const at = await journeyBase();
  ({ b, approver, shiftId } = at);
  daysByHr(true);
  await setModule(b.tenantId, 'toil', 'active');
  ctx = { ...(await entitledCtx(b)), grants: [{ role: 'hr_admin', companyId: null }] };
  steps = journeySteps({ ...at, ctx });
  await setToilPolicy(ctx, {
    companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false,
    autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true, extendedHoursEnabled: true, extendedHalfDayMinutes: 240,
    extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0,
  });
  await steps.intersect({ autoMethod: 'actual' });
});

const worker = (name: string) => payableWorker(b, ctx, shiftId, name);
const add = (employmentId: string, creditedDays: string) =>
  grantDeclaredLeaveCredits(ctx, { employmentId, rows: [{ workedDate: DATE, dayType: 'workday', creditedDays }], reason: 'Fictional stock take', today: TODAY });
const credits = (employmentId: string) => owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employmentId));
const hrGrant = async (accrualId: string) => {
  const [event] = await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId, accrualId), eq(schema.domainEvent.eventType, 'toil.accrued')));
  return (event.payload as { hrGrant: unknown }).hrGrant;
};
const reservations = () => owner.db.select().from(schema.overtimeSourceSettlement).where(isNull(schema.overtimeSourceSettlement.releasedAt));
const overtimePay = async (batchId: string, employmentId: string) => {
  const [slip] = await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId)));
  return slip?.overtimePay;
};
const calculationOf = async (employmentId: string) => (await withTenant(ctx, (tx) => readOvertimeCalculationTx(tx, ctx, { employmentId, date: DATE })))!;
const refusal = (work: Promise<unknown>) => work.then(() => { throw new Error('expected a refusal'); }, (error: unknown) => error as Error);
/** HR replaces the day's clock times, so the calculation, which reads captured clockings only, cannot use the day. */
async function correctClocks(employmentId: string) {
  const { baseline } = await attendanceClockData(ctx, employmentId, DATE);
  const { correctionId } = await requestAttendanceCorrection(ctx, {
    employmentId, date: DATE, reason: 'Fictional gate log',
    clockChanges: { version: 1, baseline, entries: [{ punchAt: '09:00', direction: 'in' }, { punchAt: '18:45', direction: 'out' }] },
  });
  await approveBy({ ...approver, ctx }, correctionId);
}

describe('overtime that is worked out', () => {
  it('the credit reserves nothing, and the day’s overtime is paid to nobody', async () => {
    const [who, control] = [await worker('Fictional Credited'), await worker('Fictional Paid')];
    for (const one of [who, control]) await steps.clocked(one.employmentId, DATE);
    onDay(4);
    expect(await markOf(who.employmentId, DATE)).toBe('recorded');
    expect(await leaveCreditDates(ctx, { employmentId: who.employmentId, dates: [DATE] })).toMatchObject([{ read: true, overtime: 'recorded', overtimeClaimed: false }]);
    // Far more than the ninety minutes the calculation holds: the days are HR's.
    const added = await add(who.employmentId, '3');
    expect(added).toMatchObject({ totalDays: 3, overtimeSuppressedMinutes: 90, overtimeDates: [DATE], attendanceUncheckedDates: [] });
    expect(await hrGrant(added.rows[0].accrualId)).toEqual({ declaredDays: 3, overtimeSuppressedMinutes: 90 });
    expect(await reservations()).toEqual([]);

    const batch = await steps.runOf(DATE);
    const { source, calculation } = await calculationOf(who.employmentId);
    const options = await overtimePatternTransferOptions(ctx, { employmentId: who.employmentId, date: DATE });
    expect(options.runs.map((run) => [run.id, run.transferable, run.refusal])).toEqual([[batch, false, 'conflict']]);
    const transfer = { employmentId: who.employmentId, date: DATE, expectedCalculationId: calculation!.id, expectedSourceRevision: source.revision, batchId: batch, reason: 'Fictional transfer' };
    await expect(transferOvertimePatternToPayroll(ctx, transfer)).rejects.toMatchObject({ code: 'conflict' });
    // Past the service too: the database refuses to reserve a credited day's overtime for pay.
    await expect(withTenant(ctx, (tx) => reserveOvertimeSettlementTx(tx, ctx, { employmentId: who.employmentId, date: DATE, mode: 'cash', calculationId: calculation!.id, payrollBatchId: batch }))).rejects.toThrow();
    expect(await reservations()).toEqual([]);

    // The same day is worth RM 27.00 where no credit was added; also when the run is processed after the setting was taken away.
    for (const on of [true, false]) {
      daysByHr(on);
      expect(await steps.paid(control, DATE, batch)).toBe(PAID);
      expect(await overtimePay(batch, who.employmentId)).toBe('0.00');
    }
    // Payroll went past the day because of the credit, so the credit cannot be taken back now.
    expect((await refusal(reverseLeaveCredit(ctx, { accrualId: added.rows[0].accrualId, reason: 'Too late', today: TODAY }))).message).toMatch(/payroll for that month has already been started/);
  }, 300_000);

  it('reversed before payroll starts, the day’s overtime is paid', async () => {
    const who = await worker('Fictional Reversed');
    await steps.clocked(who.employmentId, DATE);
    onDay(4);
    const added = await add(who.employmentId, '1');
    await reverseLeaveCredit(ctx, { accrualId: added.rows[0].accrualId, reason: 'Entered by mistake', today: TODAY });
    expect(await steps.paid(who, DATE, await steps.runOf(DATE))).toBe(PAID);
  }, 300_000);

  it('reserved for pay: the page is told, and the credit is refused', async () => {
    const who = await worker('Fictional Reserved');
    await steps.clocked(who.employmentId, DATE);
    onDay(4);
    const batch = await steps.runOf(DATE);
    // Payroll started, not yet moved there: refused already.
    expect((await refusal(add(who.employmentId, '0.5'))).message).toMatch(/has overtime recorded, and payroll for that month has already been started/);
    expect(await steps.paid(who, DATE, batch)).toBe(PAID);
    expect(await leaveCreditDates(ctx, { employmentId: who.employmentId, dates: [DATE] })).toMatchObject([{ overtime: 'recorded', overtimeClaimed: true }]);
    expect((await refusal(add(who.employmentId, '0.5'))).message).toBe(
      `The overtime for ${DATE} is already reserved for pay in Payroll, so a Replacement Credit cannot be added for that date. Release it from the unfinalized Payroll run first.`,
    );
    expect(await credits(who.employmentId)).toEqual([]);
  }, 300_000);

  it('the overtime reports say it went to leave', async () => {
    const [who, other] = [await worker('Fictional Credited'), await worker('Fictional Open')];
    for (const one of [who, other]) await steps.clocked(one.employmentId, DATE);
    onDay(4);
    await add(who.employmentId, '1');
    const [cash, facts] = await withTenant(ctx, async (tx) => [
      await formulaOvertimeCashForRowsTx(tx, ctx, [who, other].map(({ employmentId }) => ({ employmentId, date: DATE }))),
      await readAttendanceBreakdownFactsTx(tx, new Map([[who.employmentId, []], [other.employmentId, []]]), DATE, DATE),
    ] as const);
    expect([cash.get(`${who.employmentId}|${DATE}`)?.settlement, cash.get(`${other.employmentId}|${DATE}`)?.settlement]).toEqual(['toil', 'unsettled']);
    const mode = (id: string) => facts.patterns.find((day) => day.employmentId === id)!.settlementMode;
    expect([mode(who.employmentId), mode(other.employmentId)]).toEqual(['toil', null]);
  }, 300_000);
});

describe('overtime that cannot be worked out', () => {
  it('is said to be unknown; a day HR entered days for no longer holds the run, any other credited day still does; nothing changes once payroll started', async () => {
    const [who, control, timed] = [await worker('Fictional A Credited'), await worker('Fictional B Held'), await worker('Fictional C From Times')];
    for (const one of [who, control, timed]) await steps.clocked(one.employmentId, DATE);
    onDay(4);
    for (const one of [who, control, timed]) await correctClocks(one.employmentId);
    expect(await markOf(who.employmentId, DATE)).toBe('refused');
    // Its clock times are there; only its overtime is not known.
    expect(await leaveCreditDates(ctx, { employmentId: who.employmentId, dates: [DATE] })).toMatchObject([{ read: true, clockIn: '09:00:00', clockOut: '18:45:00', overtime: 'unknown', overtimeClaimed: false }]);
    const added = await add(who.employmentId, '1');
    expect(await hrGrant(added.rows[0].accrualId)).toEqual({ declaredDays: 1, overtimeSuppressedMinutes: null });

    // The same credit, worked out from times: it does not say HR entered the days.
    const { id: _, ...credit } = (await credits(who.employmentId))[0];
    const [other] = await owner.db.insert(schema.toilAccrual).values({ ...credit, employmentId: timed.employmentId }).returning({ id: schema.toilAccrual.id });
    await owner.db.insert(schema.domainEvent).values({
      tenantId: b.tenantId, aggregateType: 'toil-accrual', aggregateId: other.id, eventType: 'toil.accrued', actorType: 'user', actorId: ctx.userId, subjectEmploymentId: timed.employmentId,
      payload: { conversionRule: { v: 1, days: 'given' } },
    });

    const batch = await steps.runOf(DATE);
    const held = await steps.heldBy(batch);
    expect(held?.map(([name]) => name)).toEqual(['Fictional B Held', 'Fictional C From Times']);
    expect(held?.[0]).toEqual(['Fictional B Held', DATE, ['clock']]);
    daysByHr(false);
    expect(await steps.heldBy(batch)).toEqual(held);
    daysByHr(true);
    expect((await refusal(reverseLeaveCredit(ctx, { accrualId: added.rows[0].accrualId, reason: 'Too late', today: TODAY }))).message).toMatch(/is not worked out yet, and payroll for that month has already been started/);
    expect((await refusal(add(control.employmentId, '1'))).message).toMatch(new RegExp(`^The overtime for ${DATE} is not known.*payroll for that month has already been started`));
    expect(await credits(control.employmentId)).toEqual([]);
  }, 300_000);
});
