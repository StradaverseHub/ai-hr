/** Board 2bea4d8e, change 2 (owner decisions D2 and D4) — Maternity and Paternity Leave on the Event / Lifetime Quota, against a real
 * database with its row security. Every figure is written down by hand; days are calendar days.
 *  §1 HR may choose it for both, by role and by seeded code; the figures are HR's, and a lower one than the law's is accepted. Nobody
 *     else may, and the database itself refuses it for Annual Leave only;
 *  §2 98 days for each maternity and 7 days for each of at most five paternities: what the last day, the day after it, the next event
 *     and the sixth event are answered;
 *  §3 the change itself moves nothing: the balance, the leave taken and the application that waits stay as they are, the days given
 *     earlier are not used for a new application, and leave taken earlier does not count towards the new limit;
 *  §4 together with board a57a182b: Maternity Leave given per event, over approved Annual Leave, approved and then cancelled.
 *  §5 the Assistant prepares no card that must be refused: it sends the person to the Leave page, where the event date is asked.
 * What the screen shows is test/leave-event-maternity-2bea4d8e.dom.test.tsx. Fictional people only. */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { LeaveTypeRuleError, updateLeaveType } from '../core/admin';
import { adminCancelLeave, EventLeaveQuotaExceededError, leaveTypeApplySummary, previewLeaveDeduction } from '../core/leave';
import { listLeaveTypes } from '../core/read';
import { followsReplacementCredit } from '../core/replacement-leave-link';
import { withTenant } from '../db/client';
import { todayInKualaLumpur } from '../lib/hr-date';
import { APPLY_STEPS } from '../packs/leave/changes';
import { bookableWeekdays } from './helpers/leave-year-days';
import { APPLY_ON, D, addDays, sickReplacesAnnualFixture, type SickReplacesAnnualFixture } from './helpers/sick-replaces-annual-fixture';
import { adminCtx, closeAll, ledgerBalance, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';

let f: SickReplacesAnnualFixture;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); f = await sickReplacesAnnualFixture(); });
afterAll(closeAll);

const failure = (work: Promise<unknown>) => work.then(() => null, (e: unknown) => e as Error);
const quotaRefusal = async (work: Promise<unknown>) => {
  const error = await failure(work);
  expect(error).toBeInstanceOf(EventLeaveQuotaExceededError);
  return error as EventLeaveQuotaExceededError;
};
const nameOf = async (id: string) => (await owner.db.select({ name: schema.leaveType.name }).from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!.name;
/** HR picks the cycle and enters the figures, through the one writer of the leave type's settings. */
const setEvent = async (id: string, days: number, most: number | null = null, by = f.hr) =>
  updateLeaveType(by, { id, name: await nameOf(id), yearCycleOverride: 'event', eventDaysPerEvent: days, eventMaxEvents: most, eventMaxTotalDays: null });
const stored = async (id: string) => (await owner.db.select({ cycle: schema.leaveType.yearCycleOverride, days: schema.leaveType.eventDaysPerEvent, most: schema.leaveType.eventMaxEvents })
  .from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!;
const MATERNITY = { code: 'ML', name: 'Maternity Leave', role: 'maternity' } as const;
const PATERNITY = { code: 'PL', name: 'Paternity Leave', role: 'paternity' } as const;
/** The employee's balance rows of one leave type, in one fixed order (rows of one approval have the same time). */
const ledger = async (leaveTypeId: string) => (await owner.db.select({ entryType: schema.leaveLedger.entryType, days: schema.leaveLedger.days, reason: schema.leaveLedger.reason })
  .from(schema.leaveLedger).where(and(eq(schema.leaveLedger.employmentId, f.employee.employmentId), eq(schema.leaveLedger.leaveTypeId, leaveTypeId))))
  .map((row) => [String(row.entryType), Number(row.days), row.reason] as const).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
/** The constraint that refused a write, or 'ok'. */
const refusedBy = (work: Promise<unknown>) => work.then(() => 'ok', (e: { constraint_name?: string; cause?: { constraint_name?: string } }) => String(e.cause?.constraint_name ?? e.constraint_name));
const quotaOf = async (leaveTypeId: string, eventDate: string) => (await leaveTypeApplySummary(f.employee.ctx, { employmentId: f.employee.employmentId, leaveTypeId, eventDate })).eventQuota;

describe('§1 who may choose it, and for which leave types', () => {
  it.each([
    ['Maternity Leave by its role', MATERNITY, 98, null],
    ['Paternity Leave by its role', PATERNITY, 7, 5],
    ['Maternity Leave by its seeded code', { code: 'MATERNITY', name: 'Maternity Leave' }, 98, null],
    ['Paternity Leave by its seeded code', { code: 'PATERNITY', name: 'Paternity Leave' }, 7, 5],
  ] as const)('%s is saved and read again with its figures', async (_label, type, days, most) => {
    const id = await f.addType(type);
    await setEvent(id, days, most);
    const read = (await listLeaveTypes(f.hr)).find((row) => row.id === id)!;
    expect([read.yearCycleOverride, Number(read.eventDaysPerEvent), read.eventMaxEvents, read.eventMaxTotalDays]).toEqual(['event', days, most, null]);
    // Any other save keeps it, and another cycle takes the figures away.
    await updateLeaveType(f.hr, { id, name: type.name, allowNegativeBalance: false, maxNegativeBalance: null });
    expect(await stored(id)).toEqual({ cycle: 'event', days: `${days}.00`, most });
    await updateLeaveType(f.hr, { id, name: type.name, yearCycleOverride: 'c2c' });
    expect(await stored(id)).toEqual({ cycle: 'c2c', days: null, most: null });
  });

  it('a lower figure than the law gives is HR\'s to enter, and is accepted', async () => {
    const id = await f.addType(MATERNITY);
    await setEvent(id, 60, 2);
    expect(await stored(id)).toEqual({ cycle: 'event', days: '60.00', most: 2 });
  });

  it('it is still refused where the leave type shares its balance, and without days per event', async () => {
    const id = await f.addType(MATERNITY);
    const borrower = await f.addType({ code: 'BORROW', name: 'Fictional Borrower', balanceSourceTypeId: id });
    expect(String(await failure(setEvent(id, 98)))).toMatch(/Fictional Borrower deducts from Maternity Leave/);
    await owner.db.update(schema.leaveType).set({ balanceSourceTypeId: null }).where(eq(schema.leaveType.id, borrower));
    const empty = await failure(updateLeaveType(f.hr, { id, name: 'Maternity Leave', yearCycleOverride: 'event', eventDaysPerEvent: null, eventMaxEvents: null, eventMaxTotalDays: null }));
    expect(empty).toBeInstanceOf(LeaveTypeRuleError);
    expect(String(empty)).toMatch(/Days per event/);
    expect(await stored(id)).toEqual({ cycle: null, days: null, most: null });
  });

  // The page greys the choice by `followsReplacementCredit` (leave-type-settings.tsx): what it offers is not refused here, and the reverse.
  it('Replacement Leave that follows its credit: refused where the organisation has Replacement Credit, inactive or not, and open where it has not', async () => {
    const id = await f.addType({ code: 'RL', name: 'Replacement Leave', role: 'replacement', followReplacementCredit: true, yearCycleOverride: 'c2c' });
    const on = { followReplacementCredit: true };
    await setModule(f.b.tenantId, 'toil', 'active');
    const has = adminCtx(f.b);
    expect(followsReplacementCredit(on, has)).toBe(true);
    for (const archivedAt of [new Date(), null]) {
      await owner.db.update(schema.leaveType).set({ archivedAt }).where(eq(schema.leaveType.id, id));
      expect(await failure(setEvent(id, 5, null, has)), archivedAt ? 'inactive' : 'active').toMatchObject({ reason: 'leave_cycle' });
      expect(await stored(id)).toEqual({ cycle: 'c2c', days: null, most: null });
    }
    await setModule(f.b.tenantId, 'toil', null);
    const without = adminCtx(f.b);
    expect(followsReplacementCredit(on, without)).toBe(false);
    await setEvent(id, 5, null, without);
    expect(await stored(id)).toEqual({ cycle: 'event', days: '5.00', most: null });
  });

  it('an employee and another group\'s HR cannot', async () => {
    const id = await f.addType(MATERNITY), other = adminCtx(await seedBase());
    expect(await failure(setEvent(id, 98, null, f.employee.ctx))).not.toBeNull();
    await failure(setEvent(id, 98, null, other));
    expect(await stored(id)).toEqual({ cycle: null, days: null, most: null });
  });

  it('the database refuses it for Annual Leave alone, whoever writes', async () => {
    const write = async (id: string) => refusedBy(owner.db.update(schema.leaveType).set({ yearCycleOverride: 'event', eventDaysPerEvent: '3' }).where(eq(schema.leaveType.id, id)).returning({ id: schema.leaveType.id }));
    const CHECK = 'leave_type_event_quota_statutory_check';
    expect(await write(f.b.annualLeaveTypeId)).toBe(CHECK);
    const added = (type: { code: string; name: string; role?: string }) => refusedBy(f.addType({ ...type, archivedAt: new Date(), yearCycleOverride: 'event', eventDaysPerEvent: '3' } as Parameters<typeof f.addType>[0]));
    expect(await added({ code: 'AL9', name: 'Fictional Yearly Leave', role: 'annual' })).toBe(CHECK);
    expect(await added({ code: 'ANNUAL', name: 'Fictional Yearly Leave by code' })).toBe(CHECK);
    expect(await write(await f.addType(MATERNITY))).toBe('ok');
    expect(await write(await f.addType(PATERNITY))).toBe('ok');
  });
});

describe('§2 the figures, application by application', () => {
  it('98 days for one maternity: the 98th is given, a 99th is refused, and the next maternity has its own', async () => {
    const id = await f.addType(MATERNITY);
    await setEvent(id, 98);
    const born = D(1);
    expect(await quotaRefusal(f.apply(0, 98, { type: id, eventDate: born })), '99 days at once').toMatchObject({ limit: 'per_event', status: { available: 98 } });
    await f.approved(0, 97, { type: id, eventDate: born });
    expect(await quotaOf(id, born)).toMatchObject({ usedThisEvent: 98, available: 0 });
    expect(await quotaRefusal(f.apply(-1, -1, { type: id, eventDate: born })), 'one more day, before it').toMatchObject({ limit: 'per_event', status: { usedThisEvent: 98, available: 0 } });
    expect(await quotaOf(id, addDays(born, 700))).toMatchObject({ usedThisEvent: 0, available: 98, eventsUsed: 1 });
    // The balance says nothing of it, and never goes below zero.
    expect(await ledgerBalance(f.employee.employmentId, id)).toBe(0);
  });

  it('7 days for each of five paternities; the sixth is refused, whatever its date', async () => {
    const id = await f.addType(PATERNITY);
    await setEvent(id, 7, 5);
    for (const n of [0, 1, 2, 3, 4]) {
      expect(await quotaRefusal(f.apply(n * 7, n * 7 + 7, { type: id, eventDate: D(n * 7) })), `the eighth day of event ${n + 1}`).toMatchObject({ limit: 'per_event' });
      await f.approved(n * 7, n * 7 + 6, { type: id, eventDate: D(n * 7) });
    }
    expect(await quotaRefusal(f.apply(35, 35, { type: id, eventDate: D(35) }))).toMatchObject({ limit: 'max_events', status: { eventsUsed: 5, available: 0 } });
    expect(await ledgerBalance(f.employee.employmentId, id)).toBe(0);
  });
});

describe('§3 the change itself', () => {
  it('moves no balance and no application; the days given earlier are not used for new leave, and earlier leave is not counted', async () => {
    const id = await f.addType({ ...MATERNITY, yearCycleOverride: 'c2c' });
    await f.grant(f.employee, id, 98);
    await f.approved(0, 9, { type: id });
    const waiting = await f.apply(14, 18, { type: id });
    const before = await f.rowsOf();
    expect([before.requests.length, before.ledger.filter((row) => row.leave_type_id === id).length]).toEqual([2, 2]);

    await setEvent(id, 98);
    expect(await f.rowsOf(), 'not one row of the employee').toEqual(before);
    expect(await ledgerBalance(f.employee.employmentId, id)).toBe(88);
    expect(await quotaOf(id, D(20))).toMatchObject({ usedThisEvent: 0, eventsUsed: 0, daysUsed: 0, available: 98 });

    // A new application uses the event's days and leaves the 88 where they are.
    await f.approved(20, 29, { type: id, eventDate: D(20) });
    expect(await ledgerBalance(f.employee.employmentId, id)).toBe(88);
    expect(await quotaOf(id, D(20))).toMatchObject({ usedThisEvent: 10, eventsUsed: 1, available: 88 });
    // The one that waited was sent before it, names no event, and is taken from the balance as it was told.
    await f.approve(waiting);
    expect(await ledgerBalance(f.employee.employmentId, id)).toBe(83);
    expect(await quotaOf(id, D(20))).toMatchObject({ usedThisEvent: 10, eventsUsed: 1, daysUsed: 10 });

    // Back to a yearly cycle: what was there is there again.
    await updateLeaveType(f.hr, { id, name: MATERNITY.name, yearCycleOverride: 'c2c' });
    expect(await ledgerBalance(f.employee.employmentId, id)).toBe(83);
  });

  it('saving another setting of a Maternity type on a yearly cycle does not put it on the event cycle', async () => {
    const id = await f.addType({ ...MATERNITY, yearCycleOverride: 'c2c' });
    await updateLeaveType(f.hr, { id, name: 'Maternity Leave (renamed)' });
    expect(await stored(id)).toEqual({ cycle: 'c2c', days: null, most: null });
  });
});

describe('§4 over approved Annual Leave (board a57a182b)', () => {
  const maternity = async (days = 98) => {
    const id = await f.addType({ ...MATERNITY, replacesAnnualLeave: true });
    await setEvent(id, days);
    return id;
  };

  it('approved, it takes its dates out of the Annual Leave; cancelled later, its own days go back to the event and no Annual Leave comes back', async () => {
    const id = await maternity(), born = D(2);
    const leave = await f.annual(0, 3);
    expect((await f.balance()).annual).toBe(6);

    // The form says both before anything is sent: what the event has left, and which Annual Leave goes.
    const seen = await previewLeaveDeduction(f.employee.ctx, { employmentId: f.employee.employmentId, leaveTypeId: id, startDate: D(2), endDate: D(6), today: APPLY_ON, eventDate: born });
    expect(seen.eventQuota).toMatchObject({ usedThisEvent: 0, available: 98 });
    expect(seen.annualReplacement?.overlaps).toMatchObject([{ annualStart: D(0), annualEnd: D(3), dates: [D(2), D(3)], days: 2, block: null }]);

    const birth = await f.apply(2, 6, { type: id, eventDate: born });
    expect(await f.parts(leave), 'nothing moves before the approval').toEqual([[D(0), D(3), 4, 'approved']]);
    await f.approve(birth);
    const left = [[D(0), D(1), 2, 'approved'], [D(2), D(3), 2, 'cancelled']];
    expect(await f.parts(leave)).toEqual(left);
    expect((await f.balance()).annual).toBe(8);
    expect(await quotaOf(id, born)).toMatchObject({ usedThisEvent: 5, available: 93, eventsUsed: 1 });
    const reason = `sys:event_quota:${born}`;
    expect(await ledger(id)).toEqual([['adjustment', 5, reason], ['debit', -5, null]]);
    expect(await f.chargedOnce()).toBe(true);
    expect((await f.events(leave)).find((event) => event.type === 'leave-request.replaced')!.payload).toMatchObject({ replacedByRequestId: birth, reasonCode: 'maternity_leave_approved', dates: [D(2), D(3)], returnedDays: 2 });

    const annualRows = await ledger(f.b.annualLeaveTypeId);
    await adminCancelLeave(f.hr, { leaveRequestId: birth, reason: 'Fictional correction' });
    expect((await f.request(birth)).status).toBe('cancelled');
    // Owner decision D3 of a57a182b: the Annual Leave stays as it was after the approval.
    expect(await f.parts(leave)).toEqual(left);
    expect(await ledger(f.b.annualLeaveTypeId)).toEqual(annualRows);
    expect((await f.balance()).annual).toBe(8);
    // Its own five days go back to the event, and to no balance.
    expect(await quotaOf(id, born)).toMatchObject({ usedThisEvent: 0, available: 98, eventsUsed: 0 });
    expect(await ledgerBalance(f.employee.employmentId, id)).toBe(0);
    expect(await f.chargedOnce()).toBe(true);

    // The event can be used again in full, and the Annual Leave applied for again.
    await f.approved(7, 104, { type: id, eventDate: born });
    await f.annual(2, 3);
    expect((await f.balance()).annual).toBe(6);
  });

  it('refused at the approval because HR lowered the quota meanwhile: the Annual Leave is untouched', async () => {
    const id = await maternity();
    await f.annual(0, 3);
    const birth = await f.apply(2, 6, { type: id, eventDate: D(2) });
    const before = await f.rowsOf();
    await setEvent(id, 4);
    expect(await quotaRefusal(f.approve(birth))).toMatchObject({ limit: 'per_event', requestedDays: 5 });
    expect(await f.rowsOf()).toEqual(before);
    expect((await f.balance()).annual).toBe(6);
  });
});

describe('§5 the Assistant', () => {
  it('sends leave given per event to the Leave page, and still draws a card for the same leave on a yearly cycle', async () => {
    const id = await f.addType({ ...MATERNITY, yearCycleOverride: 'c2c' });
    // The Assistant applies on the HR day itself, so its date is one of today's leave year.
    const [day] = bookableWeekdays(1);
    await f.grant(f.employee, id, 98, `${todayInKualaLumpur().slice(0, 4)}-01-01`);
    const asked = { employmentId: f.employee.employmentId, leaveTypeId: id, startDate: day!, endDate: day! };
    const card = () => withTenant(f.employee.ctx, (tx) => APPLY_STEPS.preview(tx, f.employee.ctx, asked));
    expect(await card()).toMatchObject({ allowed: true, review: { leaveTypeName: 'Maternity Leave', days: 1 } });
    await setEvent(id, 98);
    const before = await f.rowsOf();
    expect(await card()).toMatchObject({ allowed: false, code: 'use_leave_page' });
    expect(await f.rowsOf()).toEqual(before);
  });
});
