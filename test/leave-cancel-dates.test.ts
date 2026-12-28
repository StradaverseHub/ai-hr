/**
 * A leave cancelled WHOLE leaves no date behind.
 *
 * A request decided date by date (ADR-0068) keeps one leave_request_date row per working date, and those rows — not the
 * request's own status — answer "is this person on leave on this day" (app.leave_calendar_presence says why). The two
 * whole-request cancellations, HR's (adminCancelLeave) and the employee's withdrawal of a pending request
 * (cancelOwnLeave), used to change the request alone, so every calendar, the manager's summary and the on-leave checks
 * kept reporting the cancelled leave as approved or pending. The one-date-at-a-time cancellation always moved its dates.
 *
 * Each case asserts what the employee, their manager and the manager's Home team calendar read before AND after, and
 * that the balance comes back exactly once, as it did before.
 *
 * Dates derive from todayInKualaLumpur() (three weeks out, a Monday..Friday) — never hard-coded.
 */
import { asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee, setReportingLine } from '../core/org';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { updateLeaveType } from '../core/admin';
import {
  adminCancelLeave,
  approvedLeaveDates,
  cancelOwnLeave,
  decideLeaveDates,
  LeaveCancellationNotAllowedError,
  leaveCalendarPresenceByEmploymentTx,
  nextApprovedLeavePresenceTx,
  requestLeave,
  requestLeaveCancellation,
} from '../core/leave';
import { subordinateLeaveSummary } from '../core/read';
import { readHomeTeamCalendar } from '../core/employee-home-sharing';
import { saveEmployeeHomeConfiguration } from '../core/employee-home-configuration';
import { defaultEmployeeHomeConfiguration } from '../lib/employee-home-defaults';
import { addDays, leaveBookingFrame } from './helpers/leave-booking-frame';
import { adminCtx, closeAll, createAppUser, eventTypesFor, ledgerBalance, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const { today: TODAY, applyOn: APPLY_ON, monday: MON } = leaveBookingFrame({ leadDays: 21, lastOffset: 4 });
const TUE = addDays(MON, 1);
const WED = addDays(MON, 2);
const THU = addDays(MON, 3);
const FRI = addDays(MON, 4);
const WEEK = [MON, TUE, WED, THU, FRI];
const OPENING = 30;

let b: Base;
let subject: { personId: string; employmentId: string };
let manager: { personId: string; employmentId: string };
let subjectCtx: SessionContext;
let mgrCtx: SessionContext;
let hrCtx: SessionContext;

const hire = (name: string) =>
  hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `lcd_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
const ctxOf = async (emp: { personId: string }, role: 'employee' | 'manager' | 'hr_admin'): Promise<SessionContext> => ({
  tenantId: b.tenantId,
  userId: await createAppUser(b.tenantId, emp.personId, role),
  personId: emp.personId,
  roles: [role],
});

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager'] });
  await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  subject = await hire('Subject');
  subjectCtx = await ctxOf(subject, 'employee');
  manager = await hire('Manager');
  mgrCtx = await ctxOf(manager, 'manager');
  hrCtx = await ctxOf(await hire('HR Person'), 'hr_admin');
  await setReportingLine(adminCtx(b), {
    subordinateEmploymentId: subject.employmentId,
    managerEmploymentId: manager.employmentId,
    lineType: 'administrative',
    validFrom: '2024-01-01',
  });
  await saveEmployeeHomeConfiguration(adminCtx(b), {
    companyId: b.companyId,
    audienceRole: 'manager',
    expectedOrdinal: 0,
    configuration: { ...defaultEmployeeHomeConfiguration(), teamVisibility: 'direct' },
    reason: 'Fictional team calendar',
  });
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId,
    employmentId: subject.employmentId,
    leaveTypeId: b.annualLeaveTypeId,
    entryType: 'accrual',
    days: OPENING.toFixed(2),
    effectiveOn: TODAY,
  });
});

const book = async (from = MON, to = FRI) =>
  (await requestLeave(subjectCtx, { employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: from, endDate: to, today: APPLY_ON })).leaveRequestId;
const decide = (leaveRequestId: string, dates: string[], decision: 'approved' | 'rejected') =>
  decideLeaveDates(mgrCtx, {
    leaveRequestId,
    deciderEmploymentId: manager.employmentId,
    decisions: dates.map((leaveDate) => ({ leaveDate, decision, ...(decision === 'rejected' ? { rejectReason: 'cover' } : {}) })),
  });
const header = async (id: string) => (await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)))[0];
const dateRows = (id: string) =>
  owner.db.select().from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, id)).orderBy(asc(schema.leaveRequestDate.leaveDate));
const statuses = async (id: string) => (await dateRows(id)).map((r) => [r.leaveDate, r.status]);
const ledger = () =>
  owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, subject.employmentId)).orderBy(asc(schema.leaveLedger.id));
const balance = () => ledgerBalance(subject.employmentId, b.annualLeaveTypeId);
/** What the ledger holds for one request: every row sourced to it, as signed days. */
const entriesFor = async (id: string) => (await ledger()).filter((r) => r.sourceRequestId === id).map((r) => Number(r.days)).sort((x, y) => x - y);

/** Everything a person can read about this employee's week: the calendar presence as the employee and as the manager,
 *  the manager's Home team calendar, their next approved leave, the manager's leave summary, and absence relief. */
async function seen() {
  const presence = async (ctx: SessionContext) => {
    const p = await withTenant(ctx, (tx) => leaveCalendarPresenceByEmploymentTx(tx, [subject.employmentId], MON, FRI));
    const dates = (m: Map<string, Map<string, unknown>>) => [...(m.get(subject.employmentId)?.keys() ?? [])].sort();
    return { approved: dates(p.approved), pending: dates(p.pending) };
  };
  const team = await readHomeTeamCalendar(mgrCtx, manager.employmentId, MON, FRI);
  const summary = await subordinateLeaveSummary(mgrCtx, subject.employmentId, TODAY);
  const annual = summary?.find((r) => r.leaveTypeId === b.annualLeaveTypeId);
  if (!annual) throw new Error('the manager must read the subject’s Annual Leave summary');
  return {
    employee: await presence(subjectCtx),
    manager: await presence(mgrCtx),
    team: team.days.filter((d) => d.items.some((i) => i.employmentId === subject.employmentId)).map((d) => d.date),
    next: (await withTenant(subjectCtx, (tx) => nextApprovedLeavePresenceTx(tx, subject.employmentId, TODAY)))?.date ?? null,
    upcoming: annual.upcomingFrom === null ? null : [annual.upcomingFrom, annual.upcomingTo],
    relieved: [...((await withTenant(adminCtx(b), (tx) => approvedLeaveDates(tx, [subject.employmentId], MON, FRI))).get(subject.employmentId) ?? [])].sort(),
  };
}
const onLeave = (approved: string[], pending: string[] = []) => ({
  employee: { approved, pending },
  manager: { approved, pending },
  team: approved,
  next: approved[0] ?? null,
  upcoming: approved.length ? [approved[0], approved[approved.length - 1]] : null,
  relieved: approved,
});
const NOTHING = onLeave([]);

describe('a leave cancelled whole takes its dates with it', () => {
  it('HR cancels an approved multi-date leave: nobody reads it as leave any more, and the days come back once', async () => {
    const id = await book();
    await decide(id, WEEK, 'approved');
    expect((await header(id)).status).toBe('approved');
    expect(await seen()).toEqual(onLeave(WEEK));
    expect(await balance()).toBe(OPENING - 5);
    const decided = await dateRows(id);
    const debits = await entriesFor(id);
    expect(debits.reduce((sum, d) => sum + d, 0)).toBe(-5);

    expect(await adminCancelLeave(hrCtx, { leaveRequestId: id, reason: 'Fictional change of plan' })).toEqual({ previousStatus: 'approved', restoredDays: 5 });

    expect((await header(id)).status).toBe('cancelled');
    expect(await statuses(id)).toEqual(WEEK.map((d) => [d, 'cancelled']));
    expect(await seen()).toEqual(NOTHING);
    // The balance is what it was before the leave, from ONE reversal row — unchanged from before this fix.
    expect(await balance()).toBe(OPENING);
    expect(await entriesFor(id)).toEqual([...debits, 5]);
    // Who approved each date, and when, stays on the row: only the status moved.
    expect((await dateRows(id)).map((r) => ({ ...r, status: 'approved' }))).toEqual(decided);
    expect(decided.every((r) => r.decidedByEmploymentId === manager.employmentId && r.decidedAt !== null)).toBe(true);
    // One cancellation in the audit trail, as before; the dates add no event of their own.
    expect((await eventTypesFor(b.tenantId, id)).filter((t) => t.includes('cancelled'))).toEqual(['leave-request.admin-cancelled']);

    // A second cancellation is refused and gives nothing back again.
    await expect(adminCancelLeave(hrCtx, { leaveRequestId: id })).rejects.toBeInstanceOf(LeaveCancellationNotAllowedError);
    expect(await balance()).toBe(OPENING);
  });

  it.each(['employee', 'hr'] as const)('a pending request withdrawn by the %s stops showing as waiting', async (who) => {
    const id = await book();
    expect(await seen()).toEqual(onLeave([], WEEK));
    const before = await ledger();

    if (who === 'employee') expect(await cancelOwnLeave(subjectCtx, { leaveRequestId: id })).toEqual({ previousStatus: 'pending', restoredDays: 0 });
    else expect(await adminCancelLeave(hrCtx, { leaveRequestId: id })).toEqual({ previousStatus: 'pending', restoredDays: 0 });

    expect((await header(id)).status).toBe('cancelled');
    expect(await statuses(id)).toEqual(WEEK.map((d) => [d, 'cancelled']));
    expect(await seen()).toEqual(NOTHING);
    // Nothing had been taken, so nothing is given back: no ledger row at all.
    expect(await ledger()).toEqual(before);
    expect((await eventTypesFor(b.tenantId, id)).filter((t) => t.includes('cancelled')))
      .toEqual([who === 'employee' ? 'leave-request.self-cancelled' : 'leave-request.admin-cancelled']);
  });

  it.each(['employee', 'hr'] as const)('a request decided only in part, then withdrawn by the %s, keeps its rejection and nothing else', async (who) => {
    const id = await book();
    await decide(id, [MON], 'approved');
    await decide(id, [TUE], 'rejected');
    expect((await header(id)).status).toBe('pending');
    expect(await seen()).toEqual(onLeave([MON], [WED, THU, FRI]));
    // The balance is only charged when the last date is decided, so there is nothing to give back.
    const before = await ledger();

    if (who === 'employee') await cancelOwnLeave(subjectCtx, { leaveRequestId: id });
    else await adminCancelLeave(hrCtx, { leaveRequestId: id });

    expect(await statuses(id)).toEqual([[MON, 'cancelled'], [TUE, 'rejected'], [WED, 'cancelled'], [THU, 'cancelled'], [FRI, 'cancelled']]);
    expect((await dateRows(id))[1].rejectReason).toBe('cover');
    expect(await seen()).toEqual(NOTHING);
    expect(await ledger()).toEqual(before);
  });

  it('an approved leave with a rejected date gives back only the approved days and keeps the rejection', async () => {
    const id = await book();
    await decide(id, [MON, WED, THU, FRI], 'approved');
    await decide(id, [TUE], 'rejected');
    expect((await header(id)).status).toBe('approved');
    expect(await balance()).toBe(OPENING - 4);

    expect(await adminCancelLeave(hrCtx, { leaveRequestId: id })).toEqual({ previousStatus: 'approved', restoredDays: 4 });

    expect(await statuses(id)).toEqual([[MON, 'cancelled'], [TUE, 'rejected'], [WED, 'cancelled'], [THU, 'cancelled'], [FRI, 'cancelled']]);
    expect(await seen()).toEqual(NOTHING);
    expect(await balance()).toBe(OPENING);
  });

  it('after some dates were cancelled one by one, cancelling what is left clears only that part and gives each day back once', async () => {
    const id = await book();
    await decide(id, WEEK, 'approved');
    await updateLeaveType(adminCtx(b), { id: b.annualLeaveTypeId, name: 'Annual Leave', employeeCancelApproved: true, cancelAutoApprove: true });
    // Thursday goes first, on its own: Monday–Wednesday and Friday survive as two approved leaves.
    expect(await requestLeaveCancellation(subjectCtx, { leaveRequestId: id, cancelDates: [THU], today: APPLY_ON })).toMatchObject({ status: 'approved', restoredDays: 1 });
    expect(await seen()).toEqual({ ...onLeave([MON, TUE, WED, FRI]), upcoming: [MON, WED] });
    expect(await balance()).toBe(OPENING - 4);
    const approved = (await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, subject.employmentId)))
      .filter((r) => r.status === 'approved');
    const early = approved.find((r) => r.startDate === MON);
    const late = approved.find((r) => r.startDate === FRI);
    if (!early || !late || approved.length !== 2) throw new Error('two approved parts must survive the first cancellation');

    expect(await adminCancelLeave(hrCtx, { leaveRequestId: early.id })).toEqual({ previousStatus: 'approved', restoredDays: 3 });
    expect(await statuses(early.id)).toEqual([[MON, 'cancelled'], [TUE, 'cancelled'], [WED, 'cancelled']]);
    // Friday is another leave now and is still on.
    expect(await statuses(late.id)).toEqual([[FRI, 'approved']]);
    expect(await seen()).toEqual(onLeave([FRI]));
    expect(await balance()).toBe(OPENING - 1);

    expect(await adminCancelLeave(hrCtx, { leaveRequestId: late.id })).toEqual({ previousStatus: 'approved', restoredDays: 1 });
    expect(await seen()).toEqual(NOTHING);
    expect(await balance()).toBe(OPENING);
    const left = await owner.db.select().from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.subjectEmploymentId, subject.employmentId)).orderBy(asc(schema.leaveRequestDate.leaveDate));
    expect(left.map((r) => [r.leaveDate, r.status])).toEqual(WEEK.map((d) => [d, 'cancelled']));
  });

  it('leaves the employee’s other leave alone', async () => {
    const cancelled = await book(MON, TUE);
    const kept = await book(THU, FRI);
    await decide(cancelled, [MON, TUE], 'approved');
    await decide(kept, [THU, FRI], 'approved');
    await adminCancelLeave(hrCtx, { leaveRequestId: cancelled });
    expect(await statuses(cancelled)).toEqual([[MON, 'cancelled'], [TUE, 'cancelled']]);
    expect(await statuses(kept)).toEqual([[THU, 'approved'], [FRI, 'approved']]);
    expect(await seen()).toEqual(onLeave([THU, FRI]));
    expect(await balance()).toBe(OPENING - 2);
  });
});
