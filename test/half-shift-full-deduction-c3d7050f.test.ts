/**
 * Board c3d7050f: "Allow Full-Day Deduction for Half-Day Shifts" per leave type. WHAT IS DEDUCTED (core/leave.ts).
 *
 * The reported case: Friday 31 July 2026 is a full working day and Saturday 1 August a half-day shift. A full day of leave on
 * both deducts 1.50 days while the box is not ticked and 2.00 once it is, and the same figure stands in the preview, its
 * day-by-day rows, the stored application, its per-date rows and the balance. Each application keeps the rule it was charged
 * under (leave_request.half_shift_full_deduction), so a cancellation gives back exactly what was charged.
 * 54667f1a: the box covers every company. What a company still has stored in company.leave_half_day_full_deduction decides only for
 * applications from before the rule was kept with them; no screen writes it any more, so these tests write it as the database owner.
 * The setting itself (who may save it, its audit entry, the card) is in test/half-shift-setting-c3d7050f.test.ts.
 *
 * Fixed dates; "today" is passed in, except in the rotation case, whose cycle must start after the real today. All fictional.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { updateLeaveType } from '../core/admin';
import { setAttendancePolicy } from '../core/attendance';
import { createAttendanceRule } from '../core/attendance-rule';
import { getScheduleRotation, saveScheduleRotation } from '../core/attendance-rotation';
import { saveScheduleGroupControl } from '../core/schedule-group-controls';
import { assignDefaultShift, createShift } from '../core/roster';
import {
  countedDateWeightsForSpans,
  decideLeave,
  decideLeaveCancellation,
  editLeaveRequest,
  myTeamLeaveProjection,
  previewLeaveDeduction,
  requestLeave,
  requestLeaveCancellation,
  UnpaidConsentRequiredError,
} from '../core/leave';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { leaveInquirySnapshot } from '../core/leave-inquiry';
import { leaveManagementTakenTx } from '../core/leave-management';
import { hireEmployee } from '../core/org';
import { todayInKualaLumpur } from '../lib/hr-date';
import { parseInquiryQuery } from '../lib/leave-inquiry-query';
import { adminCtx, closeAll, createAppUser, latestEventPayload, ledgerBalance, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';

const TODAY = '2026-07-20';
const THU = '2026-07-30';
const FRI = '2026-07-31';
const SAT = '2026-08-01';
const SUN = '2026-08-02';
const MON = '2026-08-03';

let b: Base;
let emp: { personId: string; employmentId: string };
let self: SessionContext;

type TypeValues = Partial<typeof schema.leaveType.$inferInsert>;
/** A working-day leave type with a balance of `balance` days, not ticked. */
async function leaveTypeOf(name: string, values: TypeValues = {}, balance: number | null = 10) {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: `F${randomUUID().slice(0, 7).toUpperCase()}`, name, paid: true, counting: 'working_days', employeeCancelApproved: true, ...values })
    .returning({ id: schema.leaveType.id });
  if (balance != null) await grant(row.id, balance);
  return row.id;
}
const grant = (leaveTypeId: string, days: number) =>
  owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: emp.employmentId, leaveTypeId, entryType: 'accrual', days: days.toFixed(2), effectiveOn: '2026-01-01' });
/** Ticks or unticks the box as HR does, through the leave type's own writer. */
async function tick(id: string, on = true) {
  const [row] = await owner.db.select({ name: schema.leaveType.name }).from(schema.leaveType).where(eq(schema.leaveType.id, id));
  await updateLeaveType(adminCtx(b), { id, name: row.name, halfShiftFullDeduction: on });
}
/** What the company had stored before 54667f1a. */
const company = (enabled: boolean) => owner.db.update(schema.company).set({ leaveHalfDayFullDeduction: enabled }).where(eq(schema.company.id, b.companyId));
/** Makes an application one from before 10850, which kept no rule of its own. */
const withoutRule = (leaveRequestId: string) => owner.db.update(schema.leaveRequest).set({ halfShiftFullDeduction: null }).where(eq(schema.leaveRequest.id, leaveRequestId));

type Dates = { startDate: string; endDate: string };
const preview = (leaveTypeId: string, dates: Dates, more: Partial<Parameters<typeof previewLeaveDeduction>[1]> = {}) =>
  previewLeaveDeduction(adminCtx(b), { employmentId: emp.employmentId, leaveTypeId, ...dates, durationType: 'full_day', includeDayRows: true, today: TODAY, ...more });
const apply = (leaveTypeId: string, dates: Dates, more: Partial<Parameters<typeof requestLeave>[1]> = {}) =>
  requestLeave(self, { employmentId: emp.employmentId, leaveTypeId, ...dates, today: TODAY, ...more });
const approve = (leaveRequestId: string) => decideLeave(adminCtx(b), { leaveRequestId, decision: 'approved' });
async function stored(id: string) {
  const [row] = await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id));
  return { days: Number(row.days), rule: row.halfShiftFullDeduction, unpaidDays: row.unpaidDays == null ? null : Number(row.unpaidDays), group: row.parentGroupId, status: row.status };
}
/** The parts of a split application or of an Emergency Leave, in date order. */
async function parts(group: string) {
  const rows = await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.parentGroupId, group)).orderBy(asc(schema.leaveRequest.startDate));
  return rows.map((r) => ({ id: r.id, type: r.leaveTypeId, start: r.startDate, end: r.endDate, days: Number(r.days), status: r.status, rule: r.halfShiftFullDeduction }));
}
const perDate = async (id: string) =>
  (await owner.db.select().from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, id)).orderBy(asc(schema.leaveRequestDate.leaveDate)))
    .map((r) => [r.leaveDate, Number(r.days)]);
const balance = (leaveTypeId: string) => ledgerBalance(emp.employmentId, leaveTypeId);
/** Cancels dates of an approved leave and approves the cancellation: what was asked for, and what came back. */
async function giveBack(leaveRequestId: string, leaveTypeId: string, dates: string[]) {
  const before = await balance(leaveTypeId);
  const { cancellationRequestId, requestedDays } = await requestLeaveCancellation(self, { leaveRequestId, cancelDates: dates, today: TODAY });
  await decideLeaveCancellation(adminCtx(b), { cancellationRequestId, decision: 'approved' });
  return { requestedDays, restored: Math.round((await balance(leaveTypeId) - before) * 100) / 100 };
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager'] });
  await setAttendancePolicy(adminCtx(b), {
    companyId: b.companyId, workStart: '09:00', workEnd: '18:00', breakMinutes: 60, lateAfter: '09:15', halfDayBefore: '13:00',
    workingDays: [1, 2, 3, 4, 5], halfWorkingDays: [6],
  });
  emp = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Fictional Nadia', primaryEmail: `${randomUUID().slice(0, 8)}@half-shift.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  self = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, emp.personId, 'employee'), personId: emp.personId, roles: ['employee'] };
});

describe('c3d7050f · one figure everywhere', () => {
  it.each([
    { companyOn: false, ticked: false, saturday: 0.5 },
    { companyOn: false, ticked: true, saturday: 1 },
    { companyOn: true, ticked: false, saturday: 0.5 },
    { companyOn: true, ticked: true, saturday: 1 },
  ])('box $ticked: Saturday deducts $saturday, whatever the company has stored ($companyOn)', async ({ companyOn, ticked, saturday }) => {
    const total = 1 + saturday;
    const type = await leaveTypeOf('Fictional Study Leave');
    if (ticked) await tick(type);
    if (companyOn) await company(true);

    const shown = await preview(type, { startDate: FRI, endDate: SAT });
    expect(shown.days).toBe(total);
    expect(shown.dayRows).toEqual([{ date: FRI, status: 'working_day', days: 1 }, { date: SAT, status: 'half_working_day', days: saturday }]);
    expect(shown.balanceAfter).toBe(10 - total);

    const filed = await apply(type, { startDate: FRI, endDate: SAT });
    expect(filed.days).toBe(total);
    expect(await stored(filed.leaveRequestId)).toMatchObject({ days: total, rule: ticked });
    await approve(filed.leaveRequestId);
    expect(await balance(type)).toBe(10 - total);
  });

  it.each([[false, 0.5], [true, 1]] as const)('a leave type approved date by date, box %s: the Saturday row holds %d', async (ticked, saturday) => {
    const type = await leaveTypeOf('Fictional Dated Leave', { perDateApproval: true });
    if (ticked) await tick(type);
    const filed = await apply(type, { startDate: FRI, endDate: SAT });
    expect(filed.days).toBe(1 + saturday);
    expect(await perDate(filed.leaveRequestId)).toEqual([[FRI, 1], [SAT, saturday]]);
  });

  it('two leave types of one employee, one ticked: each keeps its own figure, also in one list read', async () => {
    const ticked = await leaveTypeOf('Fictional Study Leave');
    const plain = await leaveTypeOf('Fictional Sports Leave');
    await tick(ticked);
    expect((await preview(ticked, { startDate: FRI, endDate: SAT })).days).toBe(2);
    expect((await preview(plain, { startDate: FRI, endDate: SAT })).days).toBe(1.5);
    const one = await apply(ticked, { startDate: FRI, endDate: SAT });
    const two = await apply(plain, { startDate: '2026-08-07', endDate: '2026-08-08' });
    // Waiting, then approved: the team calendar's read of both at once.
    const projected = async () => Object.fromEntries((await myTeamLeaveProjection(adminCtx(b), { employmentIds: [emp.employmentId], from: '2026-07-01', to: '2026-08-31', today: TODAY }))
      .map((r) => [r.requestId, r.dates.map((d) => d.days)]));
    expect(await projected()).toEqual({ [one.leaveRequestId]: [1, 1], [two.leaveRequestId]: [1, 0.5] });
    await approve(one.leaveRequestId);
    await approve(two.leaveRequestId);
    expect(await projected()).toEqual({ [one.leaveRequestId]: [1, 1], [two.leaveRequestId]: [1, 0.5] });
    // Leave Management, Leave Taken: both applications are split by date, not placed whole on their first date.
    const query = parseInquiryQuery({ emp: emp.employmentId }, 'balances');
    const hr = adminCtx(b);
    const taken = await leaveInquirySnapshot(hr, [b.companyId], query, (tx, scope) =>
      leaveManagementTakenTx(tx, hr, scope, query, { from: '2026-07-01', to: '2026-08-31' }));
    expect(Object.fromEntries(taken.sources.map((s) => [s.requestId, s.dates.map((d) => d.weight)]))).toEqual({ [one.leaveRequestId]: [1, 1], [two.leaveRequestId]: [1, 0.5] });
    // The order the spans are asked in makes no difference: the shared schedule is never changed by one of them.
    const spans = [true, false, null].map((halfShiftFullDeduction, i) => ({ key: String(i), start: FRI, end: SAT, counting: 'working_days', halfShiftFullDeduction }));
    for (const asked of [spans, [...spans].reverse()]) {
      const weights = await withTenant(adminCtx(b), (tx) => countedDateWeightsForSpans(tx, emp.employmentId, asked));
      expect(['0', '1', '2'].map((key) => weights.get(key)!.map((d) => d.weight))).toEqual([[1, 1], [1, 0.5], [1, 0.5]]);
    }
  });
});

describe('c3d7050f · only a full day on a half-day shift changes', () => {
  it('First Half and Second Half on the Saturday, and a half day at the end of a leave on the Saturday, stay 0.5', async () => {
    const type = await leaveTypeOf('Fictional Study Leave', { durations: ['full_day', 'half_day_am', 'half_day_pm'] });
    await tick(type);
    for (const durationType of ['half_day_am', 'half_day_pm'] as const) {
      expect((await preview(type, { startDate: SAT, endDate: SAT }, { durationType })).days).toBe(0.5);
    }
    expect((await apply(type, { startDate: SAT, endDate: SAT }, { durationType: 'half_day_am' })).days).toBe(0.5);
    const shown = await preview(type, { startDate: '2026-08-07', endDate: '2026-08-08' }, { halfDayEdge: 'last' });
    expect(shown.days).toBe(1.5);
    expect(shown.dayRows!.map((r) => r.days)).toEqual([1, 0.5]);
    expect((await apply(type, { startDate: '2026-08-07', endDate: '2026-08-08' }, { halfDayEdge: 'last' })).days).toBe(1.5);
  });

  it('a leave type that counts calendar days deducts 1 per date whatever is stored, and records no rule', async () => {
    const type = await leaveTypeOf('Fictional Medical Leave', { counting: 'calendar_days', halfShiftFullDeduction: true });
    for (const companyOn of [false, true]) {
      await company(companyOn);
      const shown = await preview(type, { startDate: FRI, endDate: SAT });
      expect(shown.days).toBe(2);
      expect(shown.dayRows!.map((r) => r.days)).toEqual([1, 1]);
    }
    const filed = await apply(type, { startDate: FRI, endDate: SAT });
    expect(await stored(filed.leaveRequestId)).toMatchObject({ days: 2, rule: null });
  });

  it('a public holiday on the Saturday, a rest day, and the day types the leave type includes are counted as before', async () => {
    const plain = await leaveTypeOf('Fictional Study Leave');
    const included = await leaveTypeOf('Fictional Long Leave', { dayTypeInclusion: { restDay: true, publicHoliday: true } });
    const days = async (type: string) => (await preview(type, { startDate: FRI, endDate: MON })).dayRows!.map((r) => r.days);
    expect(await days(plain)).toEqual([1, 0.5, 0, 1]);
    expect(await days(included)).toEqual([1, 0.5, 1, 1]);
    await tick(plain);
    await tick(included);
    expect(await days(plain)).toEqual([1, 1, 0, 1]);
    expect(await days(included)).toEqual([1, 1, 1, 1]);
    await owner.db.insert(schema.holiday).values({ tenantId: b.tenantId, country: 'MY', companyId: b.companyId, holidayDate: SAT, name: 'Fictional Holiday' });
    expect(await days(plain)).toEqual([1, 0, 0, 1]);
    await tick(plain, false);
    expect(await days(plain)).toEqual([1, 0, 0, 1]);
    expect(await days(included)).toEqual([1, 1, 1, 1]);
  });

  it('a rotating schedule: only its half day changes', async () => {
    const a = adminCtx(b);
    const rule = await createAttendanceRule(a, {
      name: 'Fictional Rotation', lateGracePeriodMinutes: 0, lateAfterMinutes: 0, lateDeductMinutes: 0, includeGraceInLateness: false,
      earlyGracePeriodMinutes: 0, earlyAfterMinutes: 0, earlyDeductMinutes: 0, includeGraceInEarlyOut: false, applyToEarlyOt: false, otRows: [], weeklyPattern: [1, 2, 3, 4, 5],
    });
    await saveScheduleGroupControl(a, { ruleId: rule.id, kind: 'duty', enabled: true });
    const shift = await createShift(a, { name: 'Fictional Morning', code: 'FAM', startTime: '08:00', endTime: '17:00', breakMinutes: 60, weeklyPattern: [1, 2, 3, 4, 5], ruleId: rule.id });
    await assignDefaultShift(a, { employmentId: emp.employmentId, shiftId: shift.id });
    await owner.db.update(schema.employment).set({ attendanceRuleId: rule.id }).where(eq(schema.employment.id, emp.employmentId));
    const after = (n: number) => new Date(Date.parse(`${todayInKualaLumpur()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    // The cycle starts ahead of the real today, on four dates of one calendar year (an application stays within its leave year).
    const first = after(8).slice(0, 4) === after(11).slice(0, 4) ? 8 : 12;
    const state = await getScheduleRotation(a, rule.id);
    await saveScheduleRotation(a, {
      ruleId: rule.id, expectedRevision: state.revision, allowedShiftIds: [shift.id],
      cycle: { unit: 'day', length: 4, effectiveFrom: after(first), anchorDate: after(first), days: [{ kind: 'full', shiftId: shift.id }, { kind: 'half', shiftId: shift.id }, { kind: 'off', shiftId: null }, { kind: 'rest', shiftId: null }] },
    });
    const type = await leaveTypeOf('Fictional Study Leave');
    const cycle = { startDate: after(first), endDate: after(first + 3) };
    const rows = async () => (await preview(type, cycle)).dayRows!.map((r) => [r.status, r.days]);
    expect(await rows()).toEqual([['working_day', 1], ['half_working_day', 0.5], ['rest_day', 0], ['rest_day', 0]]);
    await tick(type);
    expect(await rows()).toEqual([['working_day', 1], ['half_working_day', 1], ['rest_day', 0], ['rest_day', 0]]);
    expect((await apply(type, cycle, { today: cycle.startDate })).days).toBe(2);
  });
});

describe('c3d7050f · an application keeps the rule it was charged under', () => {
  it.each([
    ['ticked when applied, unticked afterwards', true, 1],
    ['not ticked when applied, ticked afterwards', false, 0.5],
  ] as const)('%s: cancelling the Saturday gives back what it cost', async (_, ticked, saturday) => {
    const type = await leaveTypeOf('Fictional Study Leave');
    if (ticked) await tick(type);
    const filed = await apply(type, { startDate: FRI, endDate: SAT });
    await approve(filed.leaveRequestId);
    expect(await balance(type)).toBe(10 - 1 - saturday);
    await tick(type, !ticked);
    expect(await giveBack(filed.leaveRequestId, type, [SAT])).toEqual({ requestedDays: saturday, restored: saturday });
    expect(await balance(type)).toBe(9);
    const group = (await stored(filed.leaveRequestId)).group!;
    expect((await parts(group)).map((p) => [p.start, p.days, p.status, p.rule])).toEqual([[FRI, 1, 'approved', ticked], [SAT, saturday, 'cancelled', ticked]]);
  });

  it('what the company has stored never reaches an application that keeps its own rule: 0.5 charged, 0.5 given back', async () => {
    const type = await leaveTypeOf('Fictional Study Leave');
    await company(true);
    const filed = await apply(type, { startDate: FRI, endDate: SAT });
    expect(await stored(filed.leaveRequestId)).toMatchObject({ days: 1.5, rule: false });
    await approve(filed.leaveRequestId);
    expect(await giveBack(filed.leaveRequestId, type, [SAT])).toEqual({ requestedDays: 0.5, restored: 0.5 });
  });

  it('the parts left by a cancellation keep the rule: cancelling again gives back what remains charged', async () => {
    const type = await leaveTypeOf('Fictional Study Leave');
    await tick(type);
    const filed = await apply(type, { startDate: THU, endDate: MON });
    expect(filed.days).toBe(4);
    await approve(filed.leaveRequestId);
    await tick(type, false);
    // Friday goes; Thursday stays, and Saturday to Monday stays as a part of its own at 1 + 1.
    expect(await giveBack(filed.leaveRequestId, type, [FRI])).toEqual({ requestedDays: 1, restored: 1 });
    const group = (await stored(filed.leaveRequestId)).group!;
    const left = await parts(group);
    expect(left.map((p) => [p.start, p.end, p.days, p.status, p.rule])).toEqual([[THU, THU, 1, 'approved', true], [FRI, FRI, 1, 'cancelled', true], [SAT, MON, 2, 'approved', true]]);
    expect(await giveBack(left[2].id, type, [SAT])).toEqual({ requestedDays: 1, restored: 1 });
    expect(await balance(type)).toBe(8);
    // What is still approved, whichever part it stands in, is what is still charged: Thursday and Monday.
    const standing = await owner.db.select().from(schema.leaveRequest).where(and(eq(schema.leaveRequest.employmentId, emp.employmentId), eq(schema.leaveRequest.status, 'approved')));
    expect(standing.map((r) => r.halfShiftFullDeduction)).toEqual(standing.map(() => true));
    expect(standing.reduce((n, r) => n + Number(r.days), 0)).toBe(2);
  });

  it.each([[false, 0.5], [true, 1]] as const)('an application with no stored rule (made before 10850) was charged under the company, %s, and still is: %d', async (companyOn, saturday) => {
    const type = await leaveTypeOf('Fictional Study Leave');
    await company(companyOn);
    await tick(type, companyOn);
    const filed = await apply(type, { startDate: FRI, endDate: SAT });
    await withoutRule(filed.leaveRequestId);
    await tick(type, !companyOn); // the leave type's box never reaches back to it
    // It was waiting when the rule changed: approving it charges what was asked for.
    await approve(filed.leaveRequestId);
    expect(await balance(type)).toBe(10 - 1 - saturday);
    const [row] = await myTeamLeaveProjection(adminCtx(b), { employmentIds: [emp.employmentId], from: FRI, to: SUN, today: TODAY });
    expect(row.dates.map((d) => d.days)).toEqual([1, saturday]);
    expect(await giveBack(filed.leaveRequestId, type, [SAT])).toEqual({ requestedDays: saturday, restored: saturday });
  });

  it('an application with no stored rule, charged 1 under the company: a part of it cancelled, then another, gives back 1 each', async () => {
    const type = await leaveTypeOf('Fictional Study Leave');
    await company(true);
    await tick(type);
    const filed = await apply(type, { startDate: THU, endDate: MON });
    await approve(filed.leaveRequestId);
    await withoutRule(filed.leaveRequestId);
    await tick(type, false);
    expect(await giveBack(filed.leaveRequestId, type, [FRI])).toEqual({ requestedDays: 1, restored: 1 });
    const left = await parts((await stored(filed.leaveRequestId)).group!);
    expect(left.map((p) => [p.start, p.days, p.status])).toEqual([[THU, 1, 'approved'], [FRI, 1, 'cancelled'], [SAT, 2, 'approved']]);
    expect(await giveBack(left[2].id, type, [SAT])).toEqual({ requestedDays: 1, restored: 1 });
    expect(await balance(type)).toBe(8);
  });

  it('editing one with no stored rule, charged 1 under the company, counts it by the box now and records the change', async () => {
    const type = await leaveTypeOf('Fictional Study Leave');
    await company(true);
    await tick(type);
    const filed = await apply(type, { startDate: FRI, endDate: SAT });
    await withoutRule(filed.leaveRequestId);
    await tick(type, false);
    const edited = await editLeaveRequest(self, { leaveRequestId: filed.leaveRequestId, leaveTypeId: type, startDate: FRI, endDate: SAT, today: TODAY });
    expect(edited.days).toBe(1.5);
    expect(await stored(filed.leaveRequestId)).toMatchObject({ days: 1.5, rule: false });
    const event = await latestEventPayload(b.tenantId, filed.leaveRequestId, 'leave-request.edited') as { diff: Record<string, unknown> };
    expect(event.diff).toEqual({ days: { before: 2, after: 1.5 }, halfShiftFullDeduction: { before: true, after: false } });
  });

  it('editing a waiting application after the box is ticked counts the days again and stores the new rule', async () => {
    const type = await leaveTypeOf('Fictional Study Leave');
    const filed = await apply(type, { startDate: FRI, endDate: SAT });
    await tick(type);
    // Nothing happens to it by itself.
    expect(await stored(filed.leaveRequestId)).toMatchObject({ days: 1.5, rule: false, status: 'pending' });
    const edited = await editLeaveRequest(self, { leaveRequestId: filed.leaveRequestId, leaveTypeId: type, startDate: FRI, endDate: SAT, today: TODAY });
    expect(edited.days).toBe(2);
    expect(await stored(filed.leaveRequestId)).toMatchObject({ days: 2, rule: true, status: 'pending' });
    const event = await latestEventPayload(b.tenantId, filed.leaveRequestId, 'leave-request.edited') as { diff: Record<string, unknown> };
    expect(event.diff).toEqual({ days: { before: 1.5, after: 2 }, halfShiftFullDeduction: { before: false, after: true } });
    // Moved to a calendar-day type: the days are that type's, and no rule stays behind.
    const calendar = await leaveTypeOf('Fictional Medical Leave', { counting: 'calendar_days' });
    await editLeaveRequest(self, { leaveRequestId: filed.leaveRequestId, leaveTypeId: calendar, startDate: FRI, endDate: SAT, today: TODAY });
    expect(await stored(filed.leaveRequestId)).toMatchObject({ days: 2, rule: null });
  });
});

describe('c3d7050f · Emergency Leave follows the leave type each part is taken from (D4)', () => {
  let annual: string;
  let sick: string;
  let unpaid: string;
  let emergency: string;
  beforeEach(async () => {
    annual = b.annualLeaveTypeId;
    await owner.db.update(schema.leaveType).set({ counting: 'working_days' }).where(eq(schema.leaveType.id, annual));
    sick = await leaveTypeOf('Fictional Sick Leave', { code: 'SICK' }, null);
    unpaid = await leaveTypeOf('Fictional Unpaid Leave', { code: 'UNPAID', paid: false, counting: 'calendar_days', allowNegativeBalance: true }, null);
    emergency = await leaveTypeOf('Fictional Emergency Leave', { code: 'EMERGENCY' }, null);
  });
  /** Applies, and answers the parts the application became, by leave type. */
  async function emergencyParts(more: Partial<Parameters<typeof requestLeave>[1]> = {}, dates: Dates = { startDate: FRI, endDate: SAT }) {
    const filed = await apply(emergency, dates, more);
    const names = { [annual]: 'annual', [sick]: 'sick', [unpaid]: 'unpaid' };
    return { days: filed.days, parts: (await parts(filed.parentGroupId!)).map((p) => [names[p.type], p.start, p.end, p.days, p.rule]) };
  }

  it('without illness, Annual Leave ticked: 2 days of Annual Leave, and the preview says so', async () => {
    await grant(annual, 5);
    expect((await preview(emergency, { startDate: FRI, endDate: SAT })).days).toBe(1.5);
    await tick(annual);
    const shown = await preview(emergency, { startDate: FRI, endDate: SAT });
    expect(shown).toMatchObject({ days: 2, isEmergencySplit: true });
    expect(shown.dayRows!.map((r) => r.days)).toEqual([1, 1]);
    expect(await emergencyParts()).toEqual({ days: 2, parts: [['annual', FRI, SAT, 2, true]] });
  });

  it('nothing ticked: 1.5 days of Annual Leave, as before', async () => {
    await grant(annual, 1.5);
    expect(await emergencyParts()).toEqual({ days: 1.5, parts: [['annual', FRI, SAT, 1.5, false]] });
  });

  it('a balance that runs out on the Saturday: the Saturday is unpaid, and the consent message says 1 day', async () => {
    await grant(annual, 1.5);
    await tick(annual);
    const refused = await apply(emergency, { startDate: FRI, endDate: SAT }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(UnpaidConsentRequiredError);
    expect((refused as UnpaidConsentRequiredError).unpaidDays).toBe(1);
    expect((refused as Error).message).toContain('1 day(s) as unpaid leave');
    expect(await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, emp.employmentId)), 'nothing stored').toEqual([]);
    expect((await emergencyParts({ unpaidConsent: true })).parts).toEqual([['annual', FRI, FRI, 1, true], ['unpaid', SAT, SAT, 1, null]]);
  });

  it('with illness, only Annual Leave ticked: the Saturday costs 0.5 of Sick Leave, or 1 of Annual Leave when Sick Leave has run out', async () => {
    await grant(annual, 5);
    await tick(annual);
    await grant(sick, 1);
    expect(await emergencyParts({ reasonCategory: 'illness' }, { startDate: FRI, endDate: MON }))
      .toEqual({ days: 3, parts: [['sick', FRI, FRI, 1, false], ['annual', SAT, MON, 2, true]] });
    await grant(sick, 0.5);
    expect(await emergencyParts({ reasonCategory: 'illness' }, { startDate: '2026-08-07', endDate: '2026-08-10' }))
      .toEqual({ days: 2.5, parts: [['sick', '2026-08-07', '2026-08-08', 1.5, false], ['annual', '2026-08-09', '2026-08-10', 1, true]] });
  });
});

describe('c3d7050f · a leave type that takes the shortfall as unpaid leave', () => {
  it.each([[false, 1.5, 0.5], [true, 2, 1]] as const)('one day of balance, box %s: %d days, of which %d unpaid', async (ticked, days, unpaidDays) => {
    const type = await leaveTypeOf('Fictional Study Leave', { allowUnpaidLeave: true }, 1);
    if (ticked) await tick(type);
    expect(await preview(type, { startDate: FRI, endDate: SAT })).toMatchObject({ days, unpaidDays });
    const filed = await apply(type, { startDate: FRI, endDate: SAT });
    expect(await stored(filed.leaveRequestId)).toMatchObject({ days, unpaidDays });
    await approve(filed.leaveRequestId);
    expect(await balance(type)).toBe(0);
  });
});

describe('c3d7050f · statement counts', () => {
  it('the preview and the team calendar ask the database no more often, ticked or not, for one application or several', async () => {
    const type = await leaveTypeOf('Fictional Study Leave');
    const other = await leaveTypeOf('Fictional Sports Leave');
    const count = async (work: () => Promise<unknown>) => (await observeStatements(work)).statements.length;
    const previewCost = () => count(() => preview(type, { startDate: FRI, endDate: SAT }));
    const calendarCost = () => count(() => myTeamLeaveProjection(adminCtx(b), { employmentIds: [emp.employmentId], from: FRI, to: '2026-09-30', today: TODAY }));
    await previewCost(); // a first call may open a connection
    const before = await previewCost();
    expect(before).toBeGreaterThan(1);
    await apply(type, { startDate: FRI, endDate: SAT });
    await calendarCost();
    const one = await calendarCost();
    await tick(type);
    expect(await previewCost()).toBe(before);
    for (const [id, startDate, endDate] of [[type, '2026-08-07', '2026-08-08'], [other, '2026-08-14', '2026-08-15'], [type, '2026-08-21', '2026-08-22']]) await apply(id, { startDate, endDate });
    expect(await calendarCost()).toBe(one);
  });
});
