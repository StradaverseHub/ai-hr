/**
 * b19e17cd stage 1 — a half day on the first date (afternoon off) or the last date (morning off) of a multi-day
 * full-day leave, stored as leave_request.half_day_edge and counted 0.5 on that date (owner decisions D1–D3,
 * 21 Dec 2026).
 *
 * Fixture: Wed 13 Jan 2027 .. Wed 20 Jan 2027 on a Monday–Friday schedule with no holidays. Its working dates are
 * 13, 14, 15, 18, 19 and 20 Jan — six days — so a half day on either end charges 5.5 (expected values below are
 * written out by hand, never derived from the code under test). Applications are judged on 4 Jan 2027.
 */
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { withTenant } from '../db/client';
import { hireEmployee, setReportingLine } from '../core/org';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { setLeaveHalfDayFullDeduction } from '../core/admin';
import { setAttendancePolicy } from '../core/attendance';
import {
  approvedLeaveMeasurementsTx,
  decideLeave,
  decideLeaveCancellation,
  decideLeaveDate,
  editLeaveRequest,
  LeaveDurationNotAllowedError,
  LeaveHalfDayEdgeNotWorkingDayError,
  myTeamLeaveProjection,
  previewLeaveDeduction,
  requestLeave,
  requestLeaveCancellation,
} from '../core/leave';
import { unpaidDaysByEmployment } from '../core/payroll';
import { adminCtx, closeAll, createAppUser, ledgerBalance, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const TODAY = '2027-01-04';
const START = '2027-01-13'; // Wednesday
const END = '2027-01-20'; // Wednesday, a week later

let b: Base;
let annualId: string;
let subject: { personId: string; employmentId: string };
let subjectCtx: SessionContext;
let mgrCtx: SessionContext;

const hire = (name: string) =>
  hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `hde_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });

async function grant(leaveTypeId: string, days: string) {
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId,
    employmentId: subject.employmentId,
    leaveTypeId,
    entryType: 'accrual',
    days,
    effectiveOn: '2027-01-01',
  });
}

async function setSchedule(halfWorkingDays: number[] = []) {
  await setAttendancePolicy(adminCtx(b), {
    companyId: b.companyId,
    workStart: '09:00',
    workEnd: '18:00',
    breakMinutes: 60,
    lateAfter: '09:15',
    halfDayBefore: '13:00',
    workingDays: [1, 2, 3, 4, 5],
    halfWorkingDays,
  });
}

async function setAnnual(values: Partial<typeof schema.leaveType.$inferInsert>) {
  await owner.db.update(schema.leaveType).set(values).where(eq(schema.leaveType.id, annualId));
}

const apply = (p: { startDate?: string; endDate?: string; halfDayEdge?: 'first' | 'last' | null; durationType?: 'full_day' | 'half_day_am' | 'half_day_pm'; leaveTypeId?: string }, ctx: SessionContext = adminCtx(b)) =>
  requestLeave(ctx, {
    employmentId: subject.employmentId,
    leaveTypeId: p.leaveTypeId ?? annualId,
    startDate: p.startDate ?? START,
    endDate: p.endDate ?? END,
    durationType: p.durationType,
    halfDayEdge: p.halfDayEdge,
    today: TODAY,
  });

async function requestRow(id: string) {
  const [row] = await owner.db
    .select({
      days: schema.leaveRequest.days,
      durationType: schema.leaveRequest.durationType,
      halfDayEdge: schema.leaveRequest.halfDayEdge,
      status: schema.leaveRequest.status,
      parentGroupId: schema.leaveRequest.parentGroupId,
    })
    .from(schema.leaveRequest)
    .where(eq(schema.leaveRequest.id, id));
  return row;
}

async function dateRows(id: string) {
  return owner.db
    .select({ date: schema.leaveRequestDate.leaveDate, days: schema.leaveRequestDate.days, status: schema.leaveRequestDate.status })
    .from(schema.leaveRequestDate)
    .where(eq(schema.leaveRequestDate.leaveRequestId, id))
    .orderBy(schema.leaveRequestDate.leaveDate);
}

async function debitTotal(id: string) {
  const rows = await owner.db
    .select({ days: schema.leaveLedger.days })
    .from(schema.leaveLedger)
    .where(and(eq(schema.leaveLedger.sourceRequestId, id), eq(schema.leaveLedger.entryType, 'debit')));
  return rows.reduce((sum, r) => sum + Number(r.days), 0);
}

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  annualId = b.annualLeaveTypeId;
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager'] });
  await setSchedule();
  // First Half and Second Half ticked: both sides are offered.
  await setAnnual({ counting: 'working_days', durations: ['full_day', 'half_day_am', 'half_day_pm'] });
  subject = await hire('Edge Subject');
  const u = await createAppUser(b.tenantId, subject.personId, 'employee');
  subjectCtx = { tenantId: b.tenantId, userId: u, personId: subject.personId, roles: ['employee'] };
  const manager = await hire('Edge Manager');
  const uM = await createAppUser(b.tenantId, manager.personId, 'manager');
  await setReportingLine(adminCtx(b), {
    subordinateEmploymentId: subject.employmentId,
    managerEmploymentId: manager.employmentId,
    lineType: 'administrative',
    validFrom: '2024-01-01',
  });
  mgrCtx = { tenantId: b.tenantId, userId: uM, personId: manager.personId, roles: ['manager'] };
  await grant(annualId, '20.00');
});
afterAll(async () => {
  await closeAll();
});

describe('counting (D1)', () => {
  it('13–20 Jan, Mon–Fri: no half day 6, first-day half 5.5, last-day half 5.5', async () => {
    const none = await apply({});
    expect(none.days).toBe(6);
    expect((await requestRow(none.leaveRequestId)).halfDayEdge).toBeNull();

    // The same shape a few weeks on (Wed 3 – Wed 10 Feb, Wed 3 – Wed 10 Mar 2027), so the spans never overlap.
    const first = await apply({ startDate: '2027-02-03', endDate: '2027-02-10', halfDayEdge: 'first' });
    expect(first.days).toBe(5.5);
    const row = await requestRow(first.leaveRequestId);
    expect(row).toMatchObject({ days: '5.50', durationType: 'full_day', halfDayEdge: 'first' });

    const last = await apply({ startDate: '2027-03-03', endDate: '2027-03-10', halfDayEdge: 'last' });
    expect(last.days).toBe(5.5);
    expect((await requestRow(last.leaveRequestId)).halfDayEdge).toBe('last');
  });

  it('a calendar-days type over six dates (13–18 Jan) with a last-day half charges 5.5', async () => {
    await setAnnual({ counting: 'calendar_days' });
    const r = await apply({ endDate: '2027-01-18', halfDayEdge: 'last' });
    expect(r.days).toBe(5.5);
  });

  it('the preview, its day rows, the submission, the approval debit and the balance all say 5.5', async () => {
    const preview = await previewLeaveDeduction(adminCtx(b), {
      employmentId: subject.employmentId,
      leaveTypeId: annualId,
      startDate: START,
      endDate: END,
      halfDayEdge: 'first',
      includeDayRows: true,
      today: TODAY,
    });
    expect(preview.days).toBe(5.5);
    expect(preview.halfDayEdgeNotWorkingDay).toBeUndefined();
    const rows = preview.dayRows ?? [];
    expect(rows.length).toBe(8);
    expect(rows.find((r) => r.date === START)?.days).toBe(0.5);
    expect(rows.find((r) => r.date === END)?.days).toBe(1);
    expect(rows.reduce((sum, r) => sum + r.days, 0)).toBe(5.5);

    const r = await apply({ halfDayEdge: 'first' });
    expect(r.days).toBe(5.5);
    await decideLeave(adminCtx(b), { leaveRequestId: r.leaveRequestId, decision: 'approved' });
    expect(await debitTotal(r.leaveRequestId)).toBe(-5.5);
    expect(await ledgerBalance(subject.employmentId, annualId)).toBe(14.5);
  });

  it('a half working day on the edge weighs 0.5 with the full-deduction toggle off and on', async () => {
    await setSchedule([6]); // Saturday is a half working day
    // Sat 16 (half) .. Mon 18: Sat 0.5, Sun 0, Mon 1.
    expect((await apply({ startDate: '2027-01-16', endDate: '2027-01-18', halfDayEdge: 'first' })).days).toBe(1.5);
    await setLeaveHalfDayFullDeduction(adminCtx(b), { companyId: b.companyId, enabled: true });
    // Toggle on: Saturday weighs 1 without a half day (Sat 23 – Mon 25 Jan: 2 in all), and the half day takes it to
    // 0.5 (Sat 30 Jan – Mon 1 Feb: 1.5 in all).
    expect((await apply({ startDate: '2027-01-23', endDate: '2027-01-25' })).days).toBe(2);
    expect((await apply({ startDate: '2027-01-30', endDate: '2027-02-01', halfDayEdge: 'first' })).days).toBe(1.5);
  });

  it('golden counts without a half day are unchanged: full day 6, First Half 0.5, Second Half 0.5', async () => {
    expect((await apply({})).days).toBe(6);
    expect((await apply({ startDate: '2027-01-21', endDate: '2027-01-21', durationType: 'half_day_am' })).days).toBe(0.5);
    expect((await apply({ startDate: '2027-01-22', endDate: '2027-01-22', durationType: 'half_day_pm' })).days).toBe(0.5);
  });
});

describe('refusals (D2 and the allow-list)', () => {
  it('a first-day half on a public holiday is refused with the date; nothing is recorded', async () => {
    await owner.db
      .insert(schema.holiday)
      .values({ tenantId: b.tenantId, country: 'MY', state: null, holidayDate: START, name: 'Fictional Holiday' });
    const refusal = await apply({ halfDayEdge: 'first' }).catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(LeaveHalfDayEdgeNotWorkingDayError);
    expect(refusal).toMatchObject({ date: START, edge: 'first' });
    const preview = await previewLeaveDeduction(adminCtx(b), {
      employmentId: subject.employmentId, leaveTypeId: annualId, startDate: START, endDate: END, halfDayEdge: 'first', today: TODAY,
    });
    expect(preview.halfDayEdgeNotWorkingDay).toEqual({ date: START, edge: 'first' });
    expect(await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, subject.employmentId))).toHaveLength(0);
  });

  it('a first-day half on a rest day (Sunday 17 Jan) and a last-day half on Saturday 16 Jan are refused', async () => {
    await expect(apply({ startDate: '2027-01-17', halfDayEdge: 'first' })).rejects.toMatchObject({ date: '2027-01-17', edge: 'first' });
    await expect(apply({ endDate: '2027-01-16', halfDayEdge: 'last' })).rejects.toMatchObject({ date: '2027-01-16', edge: 'last' });
    // Without a half day the same spans are accepted as before.
    expect((await apply({ startDate: '2027-01-17' })).days).toBe(3);
  });

  it('first needs Second Half ticked, last needs First Half ticked', async () => {
    await setAnnual({ durations: ['full_day', 'half_day_am'] });
    await expect(apply({ halfDayEdge: 'first' })).rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
    expect((await apply({ halfDayEdge: 'last' })).days).toBe(5.5);
    await setAnnual({ durations: ['full_day', 'half_day_pm'] });
    await expect(apply({ startDate: '2027-01-25', endDate: '2027-01-27', halfDayEdge: 'last' })).rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
    await setAnnual({ durations: null });
    await expect(apply({ startDate: '2027-01-25', endDate: '2027-01-27', halfDayEdge: 'first' })).rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
  });

  it('a single-date application, a half-day application and the Emergency decomposition cannot take one', async () => {
    await expect(apply({ endDate: START, halfDayEdge: 'first' })).rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
    await expect(apply({ endDate: START, durationType: 'half_day_am', halfDayEdge: 'last' })).rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
    const [el] = await owner.db
      .insert(schema.leaveType)
      .values({ allowNegativeBalance: true, tenantId: b.tenantId, code: 'EMERGENCY', name: 'Emergency', paid: true, counting: 'calendar_days', durations: ['full_day', 'half_day_am', 'half_day_pm'] })
      .returning({ id: schema.leaveType.id });
    await expect(apply({ leaveTypeId: el.id, halfDayEdge: 'last' })).rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
    expect(await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, subject.employmentId))).toHaveLength(0);
  });

  it('the database refuses an edge on a half-day row and an unknown edge value', async () => {
    const r = await apply({ endDate: START, durationType: 'half_day_am' });
    await expect(
      owner.db.update(schema.leaveRequest).set({ halfDayEdge: 'first' }).where(eq(schema.leaveRequest.id, r.leaveRequestId)),
    ).rejects.toThrow();
    const full = await apply({ startDate: '2027-01-25', endDate: '2027-01-27' });
    await expect(
      owner.db.update(schema.leaveRequest).set({ halfDayEdge: 'middle' }).where(eq(schema.leaveRequest.id, full.leaveRequestId)),
    ).rejects.toThrow();
  });
});

describe('approval by date', () => {
  it('the edge date is its own 0.50 row; rejecting it leaves 5.0 approved and debited', async () => {
    await setAnnual({ perDateApproval: true });
    const r = await apply({ halfDayEdge: 'last' });
    const rows = await dateRows(r.leaveRequestId);
    expect(rows.map((x) => [x.date, x.days])).toEqual([
      ['2027-01-13', '1.00'],
      ['2027-01-14', '1.00'],
      ['2027-01-15', '1.00'],
      ['2027-01-18', '1.00'],
      ['2027-01-19', '1.00'],
      ['2027-01-20', '0.50'],
    ]);
    for (const row of rows) {
      await decideLeaveDate(mgrCtx, {
        leaveRequestId: r.leaveRequestId,
        leaveDate: row.date,
        decision: row.date === END ? 'rejected' : 'approved',
        ...(row.date === END ? { rejectReason: 'Needed that morning' } : {}),
      });
    }
    expect((await requestRow(r.leaveRequestId)).status).toBe('approved');
    expect(await debitTotal(r.leaveRequestId)).toBe(-5);
  });
});

describe('partial cancellation', () => {
  it('giving back the edge date returns 0.5; the surviving 14–20 Jan carries no half day', async () => {
    const r = await apply({ halfDayEdge: 'first' }, subjectCtx);
    await decideLeave(adminCtx(b), { leaveRequestId: r.leaveRequestId, decision: 'approved' });
    const { cancellationRequestId } = await requestLeaveCancellation(subjectCtx, { leaveRequestId: r.leaveRequestId, cancelDates: [START], today: TODAY });
    const dec = await decideLeaveCancellation(mgrCtx, { cancellationRequestId, decision: 'approved' });
    expect(dec.restoredDays).toBe(0.5);
    const parent = (await requestRow(r.leaveRequestId)).parentGroupId!;
    const rows = await owner.db
      .select({ start: schema.leaveRequest.startDate, end: schema.leaveRequest.endDate, days: schema.leaveRequest.days, status: schema.leaveRequest.status, edge: schema.leaveRequest.halfDayEdge })
      .from(schema.leaveRequest)
      .where(eq(schema.leaveRequest.parentGroupId, parent))
      .orderBy(schema.leaveRequest.startDate);
    const surviving = rows.filter((x) => x.status === 'approved');
    expect(surviving.map((x) => [x.start, x.end, x.days, x.edge])).toEqual([['2027-01-14', '2027-01-20', '5.00', null]]);
    expect(await ledgerBalance(subject.employmentId, annualId)).toBe(15); // 20 − 5.5 + 0.5
  });

  it('giving back a middle date keeps the half day on the surviving first segment', async () => {
    const r = await apply({ halfDayEdge: 'first' }, subjectCtx);
    await decideLeave(adminCtx(b), { leaveRequestId: r.leaveRequestId, decision: 'approved' });
    const { cancellationRequestId } = await requestLeaveCancellation(subjectCtx, { leaveRequestId: r.leaveRequestId, cancelDates: ['2027-01-15'], today: TODAY });
    const dec = await decideLeaveCancellation(mgrCtx, { cancellationRequestId, decision: 'approved' });
    expect(dec.restoredDays).toBe(1);
    const parent = (await requestRow(r.leaveRequestId)).parentGroupId!;
    const rows = await owner.db
      .select({ start: schema.leaveRequest.startDate, end: schema.leaveRequest.endDate, days: schema.leaveRequest.days, status: schema.leaveRequest.status, edge: schema.leaveRequest.halfDayEdge })
      .from(schema.leaveRequest)
      .where(eq(schema.leaveRequest.parentGroupId, parent))
      .orderBy(schema.leaveRequest.startDate);
    expect(rows.filter((x) => x.status === 'approved').map((x) => [x.start, x.end, x.days, x.edge])).toEqual([
      ['2027-01-13', '2027-01-14', '1.50', 'first'],
      ['2027-01-18', '2027-01-20', '3.00', null],
    ]);
    expect(await ledgerBalance(subject.employmentId, annualId)).toBe(15.5); // 20 − 5.5 + 1
  });
});

describe('same-date half-day clash', () => {
  it('a last-day half (morning off) leaves the afternoon free: Second Half is accepted, First Half is refused', async () => {
    await apply({ halfDayEdge: 'last' });
    expect((await apply({ startDate: END, endDate: END, durationType: 'half_day_pm' })).days).toBe(0.5);
    await expect(apply({ startDate: END, endDate: END, durationType: 'half_day_am' })).rejects.toThrow(/conflicting leave/);
  });

  it('an existing First Half on 20 Jan refuses a later application whose last-day half is that morning', async () => {
    await apply({ startDate: END, endDate: END, durationType: 'half_day_am' });
    await expect(apply({ halfDayEdge: 'last' })).rejects.toThrow(/conflicting leave/);
    // A first-day half on 13 Jan does not touch the 20 Jan morning.
    expect((await apply({ endDate: '2027-01-19', halfDayEdge: 'first' })).days).toBe(4.5);
  });
});

describe('payroll (D3) and the leave projection', () => {
  it('an unpaid 13–20 Jan application with a first-day half deducts 5.5 days at the day rate, none as unpaid time off', async () => {
    const [unpaid] = await owner.db
      .insert(schema.leaveType)
      .values({ allowNegativeBalance: true, tenantId: b.tenantId, code: 'UNPAID', name: 'Unpaid', paid: false, counting: 'working_days', durations: ['full_day', 'half_day_am', 'half_day_pm'] })
      .returning({ id: schema.leaveType.id });
    await grant(unpaid.id, '20.00'); // approval still checks the type's own ledger
    const r = await apply({ leaveTypeId: unpaid.id, halfDayEdge: 'first' });
    expect(r.days).toBe(5.5);
    await decideLeave(adminCtx(b), { leaveRequestId: r.leaveRequestId, decision: 'approved' });
    const all = await withTenant(adminCtx(b), (tx) => unpaidDaysByEmployment(tx, '2027-01-01', '2027-01-31', [subject.employmentId]));
    expect(all.get(subject.employmentId)).toBe(5.5);
    const timeOff = await withTenant(adminCtx(b), (tx) => unpaidDaysByEmployment(tx, '2027-01-01', '2027-01-31', [subject.employmentId], true));
    expect(timeOff.get(subject.employmentId) ?? 0).toBe(0);
  });

  it('the projection weighs the edge date 0.5 with its session; attendance measurements agree', async () => {
    const r = await apply({ halfDayEdge: 'first' });
    await decideLeave(adminCtx(b), { leaveRequestId: r.leaveRequestId, decision: 'approved' });
    const projected = await myTeamLeaveProjection(adminCtx(b), { employmentIds: [subject.employmentId], from: START, to: END, today: TODAY });
    const req = projected.find((x) => x.requestId === r.leaveRequestId)!;
    expect(req.dates.map((d) => [d.date, d.days, 'session' in d ? d.session : undefined])).toEqual([
      ['2027-01-13', 0.5, 'PM'],
      ['2027-01-14', 1, undefined],
      ['2027-01-15', 1, undefined],
      ['2027-01-18', 1, undefined],
      ['2027-01-19', 1, undefined],
      ['2027-01-20', 1, undefined],
    ]);
    // Attendance allowance measurements: a Mon 1 – Wed 3 Feb application with a last-day half (2.5 days, one
    // per calendar date less the half) gives Wed 3 Feb as a 0.5 morning and the other dates as whole days.
    const feb = await apply({ startDate: '2027-02-01', endDate: '2027-02-03', halfDayEdge: 'last' });
    expect(feb.days).toBe(2.5);
    await decideLeave(adminCtx(b), { leaveRequestId: feb.leaveRequestId, decision: 'approved' });
    const measured = await withTenant(adminCtx(b), (tx) =>
      approvedLeaveMeasurementsTx(tx, { employmentIds: [subject.employmentId], from: '2027-02-01', to: '2027-02-03', today: '2027-02-28' }),
    );
    expect(measured.get(`${subject.employmentId}:2027-02-03`)?.leave).toEqual([
      expect.objectContaining({ typeId: annualId, days: 0.5, session: 'AM' }),
    ]);
    expect(measured.get(`${subject.employmentId}:2027-02-01`)?.leave).toEqual([
      expect.objectContaining({ typeId: annualId, days: 1, session: 'full_day' }),
    ]);
  });
});

describe('editing a pending application', () => {
  it('adds, changes, keeps and removes the half day', async () => {
    const r = await apply({}, subjectCtx);
    const edit = (halfDayEdge?: 'first' | 'last' | null, endDate = END) =>
      editLeaveRequest(subjectCtx, { leaveRequestId: r.leaveRequestId, leaveTypeId: annualId, startDate: START, endDate, halfDayEdge, today: TODAY });
    expect((await edit('last')).days).toBe(5.5);
    expect((await requestRow(r.leaveRequestId)).halfDayEdge).toBe('last');
    expect((await edit('first')).days).toBe(5.5);
    expect((await requestRow(r.leaveRequestId)).halfDayEdge).toBe('first');
    // Absent keeps the request's own half day.
    expect((await edit(undefined)).days).toBe(5.5);
    expect((await requestRow(r.leaveRequestId)).halfDayEdge).toBe('first');
    // Shortened to one date: an absent value drops it, as a single date cannot carry one.
    expect((await edit(undefined, START)).days).toBe(1);
    expect((await requestRow(r.leaveRequestId)).halfDayEdge).toBeNull();
    expect((await edit('last')).days).toBe(5.5);
    expect((await edit(null)).days).toBe(6);
    expect((await requestRow(r.leaveRequestId)).halfDayEdge).toBeNull();
  });

  it('an edit is held to the same rules', async () => {
    const r = await apply({}, subjectCtx);
    await expect(
      editLeaveRequest(subjectCtx, { leaveRequestId: r.leaveRequestId, leaveTypeId: annualId, startDate: '2027-01-17', endDate: END, halfDayEdge: 'first', today: TODAY }),
    ).rejects.toBeInstanceOf(LeaveHalfDayEdgeNotWorkingDayError);
    await setAnnual({ durations: ['full_day'] });
    await expect(
      editLeaveRequest(subjectCtx, { leaveRequestId: r.leaveRequestId, leaveTypeId: annualId, startDate: START, endDate: END, halfDayEdge: 'last', today: TODAY }),
    ).rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
    expect((await requestRow(r.leaveRequestId))).toMatchObject({ days: '6.00', halfDayEdge: null });
  });
});
