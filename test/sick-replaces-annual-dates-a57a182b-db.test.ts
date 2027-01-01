/** Board a57a182b — the last approval of Sick Leave takes its dates out of approved Annual Leave: which rows are left, and what both
 * balances say afterwards. Every expected row and balance is written down by hand: Annual Leave starts at 10 days, Medical Leave at
 * 14, both count calendar days, and D(0) is a Monday. Real database and row security, fictional people. */
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import { withTenant } from '../db/client';
import { adminCancelLeave, cancelOwnLeave, decideLeave, decideLeaveCancellation, decideLeaveDates, leaveCalendarPresenceByEmploymentTx, requestLeaveCancellation } from '../core/leave';
import { setAttendancePolicy } from '../core/attendance';
import { AnnualLeaveDateTakenError } from '../core/leave-annual-replacement';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { plannedAbsences } from '../core/read';
import { holdLock } from './helpers/leave-settings-turn';
import { APPLY_ON, D, sickReplacesAnnualFixture, type Part, type SickReplacesAnnualFixture } from './helpers/sick-replaces-annual-fixture';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';

let f: SickReplacesAnnualFixture;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); f = await sickReplacesAnnualFixture(); });
afterAll(closeAll);

/** Every approved Annual Leave row of the employee, whichever application or group it belongs to. */
const approvedAnnual = async (): Promise<Part[]> => (await owner.db.select().from(schema.leaveRequest).where(and(eq(schema.leaveRequest.employmentId, f.employee.employmentId),
  eq(schema.leaveRequest.leaveTypeId, f.b.annualLeaveTypeId), eq(schema.leaveRequest.status, 'approved'))).orderBy(schema.leaveRequest.startDate)).map((row) => [row.startDate, row.endDate, Number(row.days), row.status]);
const counted = (type: 'working_days' | 'calendar_days', id: string) => owner.db.update(schema.leaveType).set({ counting: type }).where(eq(schema.leaveType.id, id));

describe('which dates move', () => {
  const cases: { name: string; annual: [number, number]; sick: [number, number]; parts: Part[]; annualLeft: number; medicalLeft: number }[] = [
    { name: 'the first date', annual: [0, 3], sick: [0, 0], parts: [[D(0), D(0), 1, 'cancelled'], [D(1), D(3), 3, 'approved']], annualLeft: 7, medicalLeft: 13 },
    { name: 'two dates in the middle', annual: [0, 3], sick: [1, 2], parts: [[D(0), D(0), 1, 'approved'], [D(1), D(2), 2, 'cancelled'], [D(3), D(3), 1, 'approved']], annualLeft: 8, medicalLeft: 12 },
    { name: 'the last date', annual: [0, 3], sick: [3, 3], parts: [[D(0), D(2), 3, 'approved'], [D(3), D(3), 1, 'cancelled']], annualLeft: 7, medicalLeft: 13 },
    { name: 'all dates', annual: [0, 3], sick: [0, 3], parts: [[D(0), D(3), 4, 'cancelled']], annualLeft: 10, medicalLeft: 10 },
    { name: 'sick leave that starts inside and ends after it', annual: [0, 3], sick: [2, 6], parts: [[D(0), D(1), 2, 'approved'], [D(2), D(3), 2, 'cancelled']], annualLeft: 8, medicalLeft: 9 },
    { name: 'sick leave around one day of Annual Leave', annual: [2, 2], sick: [0, 4], parts: [[D(2), D(2), 1, 'cancelled']], annualLeft: 10, medicalLeft: 9 },
  ];
  it.each(cases)('$name', async ({ annual, sick, parts, annualLeft, medicalLeft }) => {
    const leave = await f.annual(...annual), before = await f.request(leave), illness = await f.apply(...sick);
    expect(await f.balance()).toEqual({ annual: 10 - (annual[1] - annual[0] + 1), medical: 14 });
    expect(await f.approve(illness)).toMatchObject({ status: 'approved' });
    expect(await f.parts(leave)).toEqual(parts);
    expect(await f.balance()).toEqual({ annual: annualLeft, medical: medicalLeft });
    expect(await f.chargedOnce()).toBe(true);
    // The application keeps its number: the first part is the row the employee applied with.
    expect((await f.request(leave)).createdAt).toEqual(before.createdAt);
    // Only the part that went carries the link, and it leads to this Sick Leave.
    const linked = await owner.db.select({ start: schema.leaveRequest.startDate, status: schema.leaveRequest.status }).from(schema.leaveRequest).where(eq(schema.leaveRequest.replacedByRequestId, illness));
    expect(linked).toEqual(parts.filter((part) => part[3] === 'cancelled').map((part) => ({ start: part[0], status: 'cancelled' })));
  });

  it('two Annual Leave applications at once', async () => {
    const first = await f.annual(0, 1), second = await f.annual(3, 4);
    await f.approved(1, 3);
    expect(await f.parts(first)).toEqual([[D(0), D(0), 1, 'approved'], [D(1), D(1), 1, 'cancelled']]);
    expect(await f.parts(second)).toEqual([[D(3), D(3), 1, 'cancelled'], [D(4), D(4), 1, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 8, medical: 11 });
    expect(await f.chargedOnce()).toBe(true);
  });

  it('a second illness inside the same Annual Leave takes its dates out of the part that was left', async () => {
    const leave = await f.annual(0, 4);
    await f.approved(1, 1);
    expect(await f.balance()).toEqual({ annual: 6, medical: 13 });
    await f.approved(3, 3);
    expect(await f.parts(leave)).toEqual([[D(0), D(0), 1, 'approved'], [D(1), D(1), 1, 'cancelled'], [D(2), D(2), 1, 'approved'], [D(3), D(3), 1, 'cancelled'], [D(4), D(4), 1, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 7, medical: 12 });
    expect(await f.chargedOnce()).toBe(true);
  });

  it('working days on both sides: the weekend is nobody\'s', async () => {
    await counted('working_days', f.b.annualLeaveTypeId); await counted('working_days', f.medical);
    // Thursday to Tuesday is 4 working days; Friday to Monday is 2 of them.
    const leave = await f.annual(3, 8);
    expect(await f.balance()).toEqual({ annual: 6, medical: 14 });
    await f.approved(4, 7);
    expect(await f.parts(leave)).toEqual([[D(3), D(3), 1, 'approved'], [D(4), D(7), 2, 'cancelled'], [D(8), D(8), 1, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
    expect(await f.chargedOnce()).toBe(true);
  });

  it('Annual Leave counts calendar days and Sick Leave working days: a weekend that Sick Leave does not charge stays Annual Leave', async () => {
    await counted('working_days', f.medical);
    const leave = await f.annual(4, 7); // Friday to Monday, 4 calendar days.
    await f.approved(4, 7); // 2 working days.
    expect(await f.parts(leave)).toEqual([[D(4), D(4), 1, 'cancelled'], [D(5), D(6), 2, 'approved'], [D(7), D(7), 1, 'cancelled']]);
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
    expect(await f.chargedOnce()).toBe(true);
  });

  it('a half-day shift on Saturday: each leave type keeps its own rule for it', async () => {
    await setAttendancePolicy(f.hr, { companyId: f.b.companyId, workStart: '09:00', workEnd: '18:00', breakMinutes: 60, lateAfter: '09:15', halfDayBefore: '13:00', workingDays: [1, 2, 3, 4, 5], halfWorkingDays: [6] });
    await counted('working_days', f.b.annualLeaveTypeId); await counted('working_days', f.medical);
    await owner.db.update(schema.leaveType).set({ halfShiftFullDeduction: true }).where(eq(schema.leaveType.id, f.medical));
    const leave = await f.annual(4, 7); // Friday 1, Saturday 0.5, Monday 1.
    expect(await f.balance()).toEqual({ annual: 7.5, medical: 14 });
    await f.approved(5, 5); // Medical Leave takes a whole day for it; Annual Leave gets back the half it had taken.
    expect(await f.parts(leave)).toEqual([[D(4), D(4), 1, 'approved'], [D(5), D(5), 0.5, 'cancelled'], [D(7), D(7), 1, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 8, medical: 13 });
    expect(await f.chargedOnce()).toBe(true);
  });

  it('a half day at the start of the Annual Leave gives half a day back', async () => {
    const leave = await f.annual(0, 2, { halfDayEdge: 'first' });
    expect(await f.balance()).toEqual({ annual: 7.5, medical: 14 });
    await f.approved(0, 0);
    expect(await f.parts(leave)).toEqual([[D(0), D(0), 0.5, 'cancelled'], [D(1), D(2), 2, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 8, medical: 13 });
    expect(await f.chargedOnce()).toBe(true);
  });

  it('half a day and some hours of Annual Leave go whole under a full day of Sick Leave', async () => {
    const morning = await f.annual(0, 0, { durationType: 'half_day_am' }), hours = await f.annual(1, 1, { durationType: 'hourly', fromTime: '09:00', toTime: '11:00' });
    expect(await f.balance()).toEqual({ annual: 9.25, medical: 14 }); // Half a day, and 2 of 8 hours.
    await f.approved(0, 1);
    expect([(await f.request(morning)).status, (await f.request(hours)).status]).toEqual(['cancelled', 'cancelled']);
    expect(await f.balance()).toEqual({ annual: 10, medical: 12 });
  });

  it('nobody else\'s Annual Leave, and no other kind of leave', async () => {
    const study = await f.addType({ code: 'STUDY', name: 'Study Leave' });
    await f.grant(f.employee, study, 5);
    const other = await f.annual(1, 2, {}, f.colleague), studies = await f.approved(1, 1, { type: study }), leave = await f.annual(2, 3);
    const before = await f.rowsOf([f.colleague]), studyBefore = await f.request(studies);
    await f.approved(1, 2);
    expect(await f.parts(leave)).toEqual([[D(2), D(2), 1, 'cancelled'], [D(3), D(3), 1, 'approved']]);
    expect(await f.request(studies)).toEqual(studyBefore);
    expect(await f.rowsOf([f.colleague])).toEqual(before);
    expect(await f.parts(other)).toEqual([[D(1), D(2), 2, 'approved']]);
  });

  it('a leave type without the tick replaces nothing, and both are charged as before', async () => {
    await owner.db.update(schema.leaveType).set({ replacesAnnualLeave: false }).where(eq(schema.leaveType.id, f.medical));
    const leave = await f.annual(0, 3);
    await f.approved(1, 2);
    expect(await f.parts(leave)).toEqual([[D(0), D(3), 4, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 6, medical: 12 });
  });

  it('the calendar shows Medical Leave on the dates that moved, at once', async () => {
    await f.annual(0, 3);
    await f.approved(1, 2);
    const shown = (await plannedAbsences(f.hr, [f.b.companyId], { from: D(0), to: D(3) })).flatMap((person) => person.leaves).map((leave) => [leave.startDate, leave.endDate]).sort();
    expect(shown).toEqual([[D(0), D(0)], [D(1), D(2)], [D(3), D(3)]]);
    const presence = await withTenant(f.hr, (tx) => leaveCalendarPresenceByEmploymentTx(tx, [f.employee.employmentId], D(0), D(4)));
    expect([...(presence.approved.get(f.employee.employmentId)?.keys() ?? [])].sort()).toEqual([D(0), D(1), D(2), D(3)]);
  });
});

describe('nothing happens before the last approval', () => {
  it('not while it waits, not after the first of two levels, and not when it is rejected', async () => {
    await setLeaveApprovalPolicy(f.hr, { companyId: f.b.companyId, levels: ['direct_manager', 'hr_admin'] });
    const leave = await f.apply(0, 3, { type: f.b.annualLeaveTypeId });
    await f.approve(leave); await f.approve(leave, f.hr);
    const illness = await f.apply(1, 2), before = await f.rowsOf([f.employee], [illness]);
    expect(await f.approve(illness)).toMatchObject({ status: 'pending' });
    expect(await f.rowsOf([f.employee], [illness])).toEqual(before);
    await decideLeave(f.hr, { leaveRequestId: illness, decision: 'rejected', rejectReason: 'Fictional reason' });
    expect(await f.rowsOf([f.employee], [illness])).toEqual(before);
    expect((await f.events(leave)).map((event) => event.type)).not.toContain('leave-request.replaced');
  });
  it('not when the employee withdraws it', async () => {
    await f.annual(0, 3);
    const illness = await f.apply(1, 2), before = await f.rowsOf([f.employee], [illness]);
    await cancelOwnLeave(f.employee.ctx, { leaveRequestId: illness });
    expect((await f.request(illness)).status).toBe('cancelled');
    expect(await f.rowsOf([f.employee], [illness])).toEqual(before);
  });
});

describe('together or not at all, and once', () => {
  it('too little Sick Leave: refused, and the Annual Leave is as it was', async () => {
    await f.annual(0, 3);
    const illness = await f.apply(1, 3);
    await f.grant(f.employee, f.medical, -12); // 2 days left for 3.
    const before = await f.rowsOf();
    await expect(f.approve(illness)).rejects.toThrow(/balance/i);
    expect(await f.rowsOf()).toEqual(before);
    expect((await f.request(illness)).status).toBe('pending');
  });
  it('a failure after the dates moved takes everything back', async () => {
    const leave = await f.annual(0, 3), illness = await f.apply(1, 2), before = await f.rowsOf();
    // The event of the Sick Leave's own approval is the last thing the decision writes about it.
    await owner.client.unsafe(`create function public.a57_stop() returns trigger language plpgsql as $f$ begin if new.event_type='leave-request.approved' and new.aggregate_id='${illness}' then raise exception 'fictional failure'; end if; return new; end $f$`);
    await owner.client.unsafe('create trigger a57_stop before insert on public.domain_event for each row execute function public.a57_stop()');
    try {
      await expect(f.approve(illness)).rejects.toThrow();
      expect(await f.rowsOf()).toEqual(before);
      expect((await f.events(leave)).map((event) => event.type)).not.toContain('leave-request.replaced');
    } finally {
      await owner.client.unsafe('drop trigger a57_stop on public.domain_event');
      await owner.client.unsafe('drop function public.a57_stop()');
    }
    await f.approve(illness);
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
  });
  it('approved twice at the same time: once', async () => {
    const leave = await f.annual(0, 3), illness = await f.apply(1, 2);
    const both = await Promise.allSettled([f.approve(illness), f.approve(illness, f.hr)]);
    expect(both.filter((one) => one.status === 'fulfilled')).toHaveLength(1);
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
    const after = await f.rowsOf();
    await expect(f.approve(illness)).rejects.toThrow();
    expect(await f.rowsOf()).toEqual(after);
    expect((await f.events(leave)).filter((event) => event.type === 'leave-request.replaced')).toHaveLength(1);
  });
  it('two illnesses that share a date, approved at the same time: the shared date moves once', async () => {
    const leave = await f.annual(0, 3), first = await f.apply(1, 2), second = await f.apply(2, 3);
    const both = await Promise.allSettled([f.approve(first), f.approve(second, f.hr)]);
    expect(both.map((one) => one.status)).toEqual(['fulfilled', 'fulfilled']);
    const rows = await f.parts(leave);
    expect(rows.filter((row) => row[3] === 'approved')).toEqual([[D(0), D(0), 1, 'approved']]);
    expect(rows.filter((row) => row[3] === 'cancelled').reduce((sum, row) => sum + row[2], 0)).toBe(3);
    expect(await f.balance()).toEqual({ annual: 9, medical: 10 });
    expect(await f.chargedOnce()).toBe(true);
  });
  it('an approval and the cancellation of the same date at the same time: the date comes back once', async () => {
    const leave = await f.annual(0, 3), illness = await f.apply(1, 2);
    const { cancellationRequestId } = await requestLeaveCancellation(f.employee.ctx, { leaveRequestId: leave, cancelDates: [D(2)], today: APPLY_ON });
    const both = await Promise.allSettled([f.approve(illness), decideLeaveCancellation(f.hr, { cancellationRequestId: cancellationRequestId as string, decision: 'approved' })]);
    expect(both[0].status).toBe('fulfilled');
    // Whichever came first. After the cancellation the last date is a leave of its own, so it is not read through the first one.
    expect(await approvedAnnual()).toEqual([[D(0), D(0), 1, 'approved'], [D(3), D(3), 1, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
    expect(await f.chargedOnce()).toBe(true);
  });
  it('a date that was cancelled before is not given back again: only the other one is replaced', async () => {
    const leave = await f.annual(0, 3), illness = await f.apply(1, 2);
    const { cancellationRequestId } = await requestLeaveCancellation(f.employee.ctx, { leaveRequestId: leave, cancelDates: [D(2)], today: APPLY_ON });
    await decideLeaveCancellation(f.hr, { cancellationRequestId: cancellationRequestId as string, decision: 'approved' });
    expect(await f.balance()).toEqual({ annual: 7, medical: 14 });
    await f.approve(illness);
    expect(await approvedAnnual()).toEqual([[D(0), D(0), 1, 'approved'], [D(3), D(3), 1, 'approved']]);
    expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
    expect(await f.chargedOnce()).toBe(true);
  });
});

describe('Annual Leave and Medical Leave that both wait, approved at the same time by two people: no date is charged twice', () => {
  type Kind = 'annual' | 'medical';
  /** Decisions of this database that wait for somebody else's. */
  const waiting = async () => (await owner.db.execute<{ n: number }>(sql`select count(distinct l.pid)::int as n from pg_locks l join pg_stat_activity a on a.pid=l.pid
    where a.datname=current_database() and not l.granted`))[0]!.n;
  /** Both decisions together. With `first`, that one is inside, holding the employee's leave and waiting for its own row, before the
   *  other one asks for the employee; then both go on. Without, as they come. */
  const together = async (first: Kind | null, ids: Record<Kind, string>, decide: Record<Kind, () => Promise<unknown>>) => {
    if (first === null) { const [annual, medical] = await Promise.allSettled([decide.annual(), decide.medical()]); return { annual, medical }; }
    const second = first === 'annual' ? 'medical' : 'annual';
    const row = await holdLock(f.hr, (tx) => tx.execute(sql`select id from leave_request where id=${ids[first]}::uuid for update`));
    let leading: Promise<PromiseSettledResult<unknown>[]>, following: Promise<PromiseSettledResult<unknown>[]>;
    try {
      leading = Promise.allSettled([decide[first]()]);
      await vi.waitFor(async () => expect(await waiting(), 'the first decision is inside').toBe(1), { timeout: 5_000, interval: 20 });
      following = Promise.allSettled([decide[second]()]);
      await vi.waitFor(async () => expect(await waiting(), 'the second one waits for it').toBe(2), { timeout: 5_000, interval: 20 });
    } finally { await row.release(); }
    const [one] = await leading, [two] = await following;
    return first === 'annual' ? { annual: one!, medical: two! } : { annual: two!, medical: one! };
  };

  describe.each([{ how: 'whole', byDate: false }, { how: 'Annual Leave decided date by date', byDate: true }])('$how', ({ byDate }) => {
    it.each<{ name: string; first: Kind | null }>([
      { name: 'the Annual Leave comes first: it is approved, and then replaced', first: 'annual' },
      { name: 'the Medical Leave comes first: the Annual Leave is refused', first: 'medical' },
      { name: 'as they come', first: null },
    ])('$name', async ({ first }) => {
      if (byDate) await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true }).where(eq(schema.leaveType.id, f.b.annualLeaveTypeId));
      const leave = await f.apply(0, 3, { type: f.b.annualLeaveTypeId }), illness = await f.apply(1, 2), asked = await f.rowsOf([f.employee], [illness]);
      expect(asked.dates).toHaveLength(byDate ? 4 : 0);
      const { annual, medical } = await together(first, { annual: leave, medical: illness }, {
        annual: () => (byDate ? decideLeaveDates(f.manager.ctx, { leaveRequestId: leave, decisions: [0, 1, 2, 3].map((n) => ({ leaveDate: D(n), decision: 'approved' as const })) }) : f.approve(leave)),
        medical: () => f.approve(illness, f.hr),
      });
      expect(medical).toMatchObject({ status: 'fulfilled', value: { status: 'approved' } });
      if (first !== null) expect(annual.status).toBe(first === 'annual' ? 'fulfilled' : 'rejected');
      if (annual.status === 'fulfilled') {
        expect(await f.parts(leave)).toEqual([[D(0), D(0), 1, 'approved'], [D(1), D(2), 2, 'cancelled'], [D(3), D(3), 1, 'approved']]);
        expect(await f.balance()).toEqual({ annual: 8, medical: 12 });
      } else {
        // Nothing of the refused decision stays: the application and each of its dates wait as they did.
        expect(annual.reason).toBeInstanceOf(AnnualLeaveDateTakenError);
        expect(await f.rowsOf([f.employee], [illness])).toEqual(asked);
        expect(await f.balance()).toEqual({ annual: 10, medical: 12 });
      }
      expect(await f.chargedOnce()).toBe(true);
    });
  });
});

describe('afterwards', () => {
  it('owner decision D3: Sick Leave cancelled later gives its own days back and brings no Annual Leave back', async () => {
    const leave = await f.annual(0, 3), illness = await f.approved(1, 2), before = await f.rowsOf([f.employee], [illness]);
    await adminCancelLeave(f.hr, { leaveRequestId: illness, reason: 'Fictional correction' });
    expect((await f.request(illness)).status).toBe('cancelled');
    expect(await f.rowsOf([f.employee], [illness])).toEqual(before);
    expect(await f.balance()).toEqual({ annual: 8, medical: 14 });
    expect(await f.parts(leave)).toEqual([[D(0), D(0), 1, 'approved'], [D(1), D(2), 2, 'cancelled'], [D(3), D(3), 1, 'approved']]);
  });
  it('the part that stays is ordinary approved leave: it can be cancelled, and gives its days back once', async () => {
    const leave = await f.annual(0, 3);
    await f.approved(1, 2);
    const [last] = await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(and(eq(schema.leaveRequest.startDate, D(3)), eq(schema.leaveRequest.leaveTypeId, f.b.annualLeaveTypeId)));
    await adminCancelLeave(f.hr, { leaveRequestId: last!.id, reason: 'Fictional correction' });
    expect(await f.parts(leave)).toEqual([[D(0), D(0), 1, 'approved'], [D(1), D(2), 2, 'cancelled'], [D(3), D(3), 1, 'cancelled']]);
    expect(await f.balance()).toEqual({ annual: 9, medical: 12 });
  });
  it('both histories: who replaced what, by the system, with the approver named', async () => {
    const leave = await f.annual(0, 3), illness = await f.approved(1, 2);
    const replaced = (await f.events(leave)).filter((event) => event.type === 'leave-request.replaced');
    expect(replaced).toHaveLength(1);
    expect(replaced[0]!.actor).toBe('system');
    expect(replaced[0]!.payload).toMatchObject({ replacedByRequestId: illness, reasonCode: 'sick_leave_approved', dates: [D(1), D(2)], returnedDays: 2, unpaidDays: 0, startDate: D(0), endDate: D(3),
      replacedByTypeName: 'Medical Leave', deciderEmploymentId: f.manager.employmentId });
    const approval = (await f.events(illness)).find((event) => event.type === 'leave-request.approved')!;
    expect(approval.payload.replacedAnnualLeave).toEqual([expect.objectContaining({ requestId: leave, dates: [D(1), D(2)], returnedDays: 2 })]);
  });
});
