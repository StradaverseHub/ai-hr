/**
 * 7ee0135e revision 3, stage 2 — THE NIGHT A BENEFIT EFFECTIVE DATE ARRIVES (core/leave-benefit-date-reached.ts), against a real
 * database and with the contexts scripts/review-sweep.ts gives it: nobody signed in, the list on the owner connection and every
 * correction on the application's own, under row security.
 *
 * Aina, on JG2 since 01-Jul-2026, saved on 15-Aug-2026 with the date 01-Oct-2026: 9.00 days of Annual Leave and 14.00 of Medical
 * Leave are left, and Medical Leave becomes 18.00 on the date. Pinned:
 *   · nothing the night before, one correction on the night of the date, and nothing the nights after;
 *   · a missed night is caught up, two runs at once and a second run post it once, and one failure stops nobody else and is due again;
 *   · who is out of reach: a new Job Grade, an employee who left before the date, a frozen balance, an ended date;
 *   · closed payroll, an ended leave year, one that was not opened and one opened ahead;
 *   · the correction is dated the day it runs, it is in the recalculation history, and Annual Leave is never touched.
 * Fictional people only.
 */
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const clock = vi.hoisted(() => ({ at: new Date('2026-08-15T12:00:00+08:00') }));
vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => real.todayInKualaLumpur(at ?? clock.at) };
});

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { editMovementEvent, movementHistory } from '../core/movement';
import { openLeaveYear, reprojectEntitlementForEmployment } from '../core/leave';
import { sweepReachedLeaveBenefitDates } from '../core/leave-benefit-date-reached';
import { sweepDueMovements } from '../core/movement-apply';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { BENEFIT_ON, aina, dateRows, dates, entries, events, grade, ledger, promote, promoted, recalculations, table, tick, type World } from './helpers/leave-benefit-date-fixture';
import { ONE_YEAR_IN_2027, SAVED_ON, balances, left, nightContext, reachedEvents, seedTwoTypes, waiting } from './helpers/leave-benefit-date-waiting';

const on = (day: string) => { clock.at = new Date(`${day}T03:00:00+08:00`); };
const NOTHING = { reached: 0, corrected: 0, failed: 0 };
let w: World;
let night: SessionContext;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); on(SAVED_ON); w = await seedTwoTypes(); night = await nightContext(w); });
afterAll(closeAll);

/** The night of `day`, as scripts/review-sweep.ts runs it. */
const sweep = (day: string, pageSize?: number) => { on(day); return sweepReachedLeaveBenefitDates(night, { today: day, pageSize }, owner.withTenant); };
const added = async (id: string, before: Awaited<ReturnType<typeof ledger>>) =>
  (await ledger(id)).filter((row) => !before.some((old) => old.id === row.id)).map((row) => [row.leaveTypeId === w.sick ? 'Medical Leave' : 'Annual Leave', row.entryType, row.days, row.effectiveOn]);
const update = (id: string, set: Partial<typeof schema.employment.$inferInsert>) => owner.db.update(schema.employment).set(set).where(eq(schema.employment.id, id));

describe('the night of the date', () => {
  it('nothing the night before; on the date one correction, its history and its record; nothing afterwards', async () => {
    const id = await waiting(w);
    const before = await ledger(id);
    expect(await sweep('2026-09-30')).toEqual(NOTHING);
    expect(await ledger(id)).toEqual(before);

    const audits = (await recalculations(id)).length;
    expect(await sweep(BENEFIT_ON)).toEqual({ reached: 1, corrected: 1, failed: 0 });
    expect(await balances(w, id)).toEqual([9, 18]);
    expect(await added(id, before)).toEqual([['Medical Leave', 'adjustment', '4.00', BENEFIT_ON]]);
    expect((await recalculations(id)).slice(audits).map((row) => [row.leaveTypeId, row.reason, row.previousEntitlement, row.newEntitlement, row.delta, row.effectiveOn, row.changeEffectiveOn]))
      .toEqual([[w.sick, 'benefit_date_reached', '14.00', '18.00', '4.00', BENEFIT_ON, BENEFIT_ON]]);
    const [row] = await dateRows(id);
    expect(await reachedEvents(id)).toEqual([{ leaveBenefitDateId: row.id, benefitOn: BENEFIT_ON, today: BENEFIT_ON, corrected: 1, days: 4 }]);
    // The date stays in use: it still says how this leave year is split.
    expect(await dates(id)).toEqual([[BENEFIT_ON, null]]);

    const after = [await ledger(id), await events(id)];
    for (const day of [BENEFIT_ON, '2026-10-02', '2026-12-31']) expect(await sweep(day)).toEqual(NOTHING);
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'employment_changed' });
    expect(await ledger(id)).toEqual(after[0]);
    expect((await events(id)).filter((event) => event.eventType !== 'leave.entitlement.recalculated')).toEqual((after[1] as Awaited<ReturnType<typeof events>>).filter((event) => event.eventType !== 'leave.entitlement.recalculated'));
  });

  it('a missed night is caught up on the next one, dated the night it runs', async () => {
    const id = await waiting(w);
    const before = await ledger(id);
    expect(await sweep('2026-10-04')).toEqual({ reached: 1, corrected: 1, failed: 0 });
    expect(await added(id, before)).toEqual([['Medical Leave', 'adjustment', '4.00', '2026-10-04']]);
    expect(await reachedEvents(id)).toMatchObject([{ benefitOn: BENEFIT_ON, today: '2026-10-04', corrected: 1 }]);
    expect(await sweep('2026-10-05')).toEqual(NOTHING);
  });

  it('two runs at the same time post it once', async () => {
    const ids = [await waiting(w, 'ONE'), await waiting(w, 'TWO'), await waiting(w, 'THREE')];
    on(BENEFIT_ON);
    const run = () => sweepReachedLeaveBenefitDates(night, { today: BENEFIT_ON }, owner.withTenant);
    const both = await Promise.all([run(), run()]);
    expect(both.reduce((n, one) => n + one.reached, 0)).toBe(3);
    expect(both.map((one) => one.failed)).toEqual([0, 0]);
    for (const id of ids) {
      expect(await balances(w, id)).toEqual([9, 18]);
      expect(await reachedEvents(id)).toHaveLength(1);
    }
  });

  it('one that fails is rolled back whole, stops nobody else, says nobody\'s name, and is done the next night', async () => {
    const ids = [await waiting(w, 'ONE'), await waiting(w, 'TWO'), await waiting(w, 'THREE')].sort();
    const failing = ids[1];
    // The database itself refuses this one employee's correction: after the lock and the look, in the middle of the work.
    await owner.client.unsafe(`create or replace function public.test_refuse_medical() returns trigger language plpgsql as $$ begin
      if new.employment_id = '${failing}'::uuid then raise exception 'Fictional refusal'; end if; return new; end $$;
      create trigger test_refuse_medical before insert on public.leave_ledger for each row execute function public.test_refuse_medical();`);
    const before = await ledger(failing);
    const said: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((...line) => { said.push(line.join(' ')); });
    try {
      // One employee to a page, so the failure also stands between two pages.
      expect(await sweep(BENEFIT_ON, 1)).toEqual({ reached: 2, corrected: 2, failed: 1 });
    } finally {
      warn.mockRestore();
      await owner.client.unsafe('drop trigger test_refuse_medical on public.leave_ledger; drop function public.test_refuse_medical();');
    }
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(failing);
    expect(said[0]).not.toMatch(/ONE|TWO|THREE|Aina/);
    expect([await ledger(failing), await reachedEvents(failing)]).toEqual([before, []]);
    expect(await sweep('2026-10-02', 1)).toEqual({ reached: 1, corrected: 1, failed: 0 });
    for (const id of ids) expect([await balances(w, id), (await reachedEvents(id)).length]).toEqual([[9, 18], 1]);
  });

  it('several pages in one night: everybody once', async () => {
    const ids: string[] = [];
    for (const code of ['A', 'B', 'C', 'D', 'E']) ids.push(await waiting(w, `PAGE-${code}`, { taken: 0 }));
    expect(await sweep(BENEFIT_ON, 2)).toEqual({ reached: 5, corrected: 5, failed: 0 });
    for (const id of ids) expect((await reachedEvents(id)).length).toBe(1);
  });

  it('a date that had come when HR saved it, and two tables with the same days: looked at once, and nothing is posted', async () => {
    on('2026-12-01');
    const id = await waiting(w, 'PAST');
    const before = await ledger(id);
    expect(await sweep('2026-12-02')).toEqual({ reached: 1, corrected: 0, failed: 0 });
    expect(await ledger(id)).toEqual(before);
    expect(await sweep('2026-12-03')).toEqual(NOTHING);
  });
});

describe('who is out of reach', () => {
  it('a Job Grade that changes before the date, or on the same morning, has ended it', async () => {
    const jg3 = await grade(w, 'JG3');
    await table(w, 'Fictional JG3 Medical', w.sick, 22, { gradeIds: [jg3] });
    const earlier = await waiting(w, 'EARLIER');
    const sameMorning = await waiting(w, 'SAME-MORNING');
    on('2026-09-01');
    await promote(w, earlier, { on: '2026-09-01', gradeId: jg3 });
    // Recorded ahead, for the morning of the date itself.
    await promote(w, sameMorning, { on: BENEFIT_ON, gradeId: jg3 });
    expect(await dates(sameMorning)).toEqual([[BENEFIT_ON, null]]);
    on(BENEFIT_ON);
    expect(await sweepDueMovements(night, { today: BENEFIT_ON }, owner.withTenant)).toMatchObject({ applied: 1, failed: 0 });
    expect(await sweep(BENEFIT_ON)).toEqual(NOTHING);
    for (const id of [earlier, sameMorning]) {
      expect(await dates(id)).toEqual([[BENEFIT_ON, 'grade_changed']]);
      expect(await reachedEvents(id)).toEqual([]);
      await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'employment_changed' });
      expect(await left(id, w.sick)).toBe(22);
    }
  });

  it('an employee who leaves before the date is not reached, and is when the leaving is withdrawn; one who leaves on it or later is', async () => {
    const [before, onTheDay, after] = [await waiting(w, 'LEFT-BEFORE'), await waiting(w, 'LEFT-ON'), await waiting(w, 'LEFT-AFTER')];
    await update(before, { terminatedOn: '2026-09-30' });
    await update(onTheDay, { terminatedOn: BENEFIT_ON });
    await update(after, { terminatedOn: '2026-10-31' });
    const untouched = await ledger(before);
    expect(await sweep(BENEFIT_ON)).toMatchObject({ reached: 2, failed: 0 });
    expect([await ledger(before), await reachedEvents(before)]).toEqual([untouched, []]);
    expect([(await reachedEvents(onTheDay)).length, (await reachedEvents(after)).length]).toEqual([1, 1]);
    await update(before, { terminatedOn: null });
    expect(await sweep('2026-10-10')).toEqual({ reached: 1, corrected: 1, failed: 0 });
    expect(await balances(w, before)).toEqual([9, 18]);
  });

  it('a hire that was voided, a date that ended and one of a Job Grade they are no longer in', async () => {
    const [voided, unticked, stray] = [await waiting(w, 'VOIDED'), await waiting(w, 'UNTICKED'), await waiting(w, 'STRAY')];
    await owner.client.begin(async (tx) => {
      // As the removal of an import leaves a hire that never happened; who removed it and the import itself are not in this fixture.
      await tx`set local session_replication_role = replica`;
      await tx`update employment set voided_at = now(), voided_by = gen_random_uuid(), void_reason = 'Fictional import', voided_import_attempt_id = gen_random_uuid(), employee_code = null where id = ${voided}::uuid`;
    });
    await owner.db.update(schema.employmentLeaveBenefitDate).set({ endedAt: new Date('2026-09-15T00:00:00Z'), endedKind: 'unticked' }).where(eq(schema.employmentLeaveBenefitDate.employmentId, unticked));
    // A writer nobody thought of.
    await update(stray, { gradeId: w.jg1 });
    expect(await sweep(BENEFIT_ON)).toEqual(NOTHING);
    for (const id of [voided, unticked, stray]) expect(await reachedEvents(id)).toEqual([]);
  });

  it('another customer\'s people are never in the list', async () => {
    const id = await waiting(w);
    const other = await seedTwoTypes();
    expect(await sweepReachedLeaveBenefitDates(await nightContext(other), { today: BENEFIT_ON }, owner.withTenant)).toEqual(NOTHING);
    expect(await reachedEvents(id)).toEqual([]);
  });
});

describe('what a correction never touches', () => {
  it('a balance frozen for leave encashment, closed payroll, payslips and leave already taken', async () => {
    const [frozen, paid] = [await waiting(w, 'FROZEN'), await waiting(w, 'PAID')];
    const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, frozen));
    const [resignation] = await owner.db.insert(schema.resignationRequest).values({ tenantId: w.b.tenantId, employmentId: frozen, personId, lastWorkingDay: '2026-10-31', status: 'accepted' }).returning({ id: schema.resignationRequest.id });
    await owner.db.insert(schema.leaveEncashmentSnapshot).values({
      tenantId: w.b.tenantId, employmentId: frozen, resignationRequestId: resignation.id, leaveTypeId: w.sick, balanceDays: '14.00', encashableDays: '14.00', calculatedAsOf: '2026-09-15', status: 'frozen',
    });
    const [month] = await owner.db.insert(schema.payPeriod).values({ tenantId: w.b.tenantId, companyId: w.b.companyId, period: '2026-10', status: 'closed' }).returning({ id: schema.payPeriod.id });
    const [batch] = await owner.db.insert(schema.payrollBatch).values({ tenantId: w.b.tenantId, companyId: w.b.companyId, payPeriodId: month.id, payPeriod: '2026-10', batchDate: '2026-10-01', status: 'closed' }).returning({ id: schema.payrollBatch.id });
    await owner.db.insert(schema.payslip).values({ tenantId: w.b.tenantId, batchId: batch.id, employmentId: paid, basicSalary: '3000.00', grossPay: '3000.00', statutory: {}, totalDeductions: '0.00', netPay: '3000.00', employerCost: '3000.00' });
    const closed = async () => ({
      periods: await owner.db.select().from(schema.payPeriod).orderBy(asc(schema.payPeriod.id)),
      batches: await owner.db.select().from(schema.payrollBatch).orderBy(asc(schema.payrollBatch.id)),
      slips: await owner.db.select().from(schema.payslip).orderBy(asc(schema.payslip.id)),
      requests: await owner.db.select().from(schema.leaveRequest).orderBy(asc(schema.leaveRequest.id)),
    });
    const before = { closed: await closed(), frozen: await ledger(frozen), paid: await ledger(paid) };
    expect(await sweep(BENEFIT_ON)).toEqual({ reached: 2, corrected: 1, failed: 0 });
    expect(await closed()).toEqual(before.closed);
    expect(await ledger(frozen)).toEqual(before.frozen);
    // The entries that were there are as they were; the new one is a leave balance entry and nothing of payroll.
    expect((await ledger(paid)).filter((row) => before.paid.some((old) => old.id === row.id))).toEqual(before.paid);
    expect(await added(paid, before.paid)).toEqual([['Medical Leave', 'adjustment', '4.00', BENEFIT_ON]]);
  });

  it('a leave year that was not opened: nothing is posted, and opening it later gives today\'s table', async () => {
    const id = await promoted(w, 'NOT-OPENED');
    await tick(w, id);
    expect(await sweep(BENEFIT_ON)).toEqual({ reached: 1, corrected: 0, failed: 0 });
    expect(await ledger(id)).toEqual([]);
    await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
    expect(await balances(w, id)).toEqual([15, 18]);
  });

  it('a date in the next leave year, opened ahead: corrected in that year on its day, and this year never', async () => {
    on('2026-12-01');
    const id = await waiting(w, 'APRIL', { benefitOn: '2027-04-01', hiredOn: ONE_YEAR_IN_2027 });
    await openLeaveYear(w.ctx, { year: 2027, employmentIds: [id] });
    const before = await ledger(id);
    expect(await sweep('2027-03-31')).toEqual(NOTHING);
    expect(await sweep('2027-04-01')).toEqual({ reached: 1, corrected: 1, failed: 0 });
    expect(await added(id, before)).toEqual([['Medical Leave', 'adjustment', '4.00', '2027-04-01']]);
    expect(await left(id, w.sick, 2026)).toBe(sumOf(before, w.sick, '2026'));
  });

  it('nights missed across the turn of the year: the year that ended stays as it was, and the new one is right', async () => {
    on('2026-12-01');
    const id = await waiting(w, 'TURN', { benefitOn: '2026-12-30', hiredOn: ONE_YEAR_IN_2027 });
    on('2027-01-02');
    await openLeaveYear(w.ctx, { year: 2027, employmentIds: [id] });
    const before = await ledger(id);
    expect(await sweep('2027-01-02')).toEqual({ reached: 1, corrected: 0, failed: 0 });
    expect(await ledger(id)).toEqual(before);
    expect((await entries(id, w.sick)).filter(([kind, , day]) => kind === 'accrual' && day === '2027-01-01')).toEqual([['accrual', 18, '2027-01-01']]);
  });

  it('a move to a lower table: the days come off on the date, below zero if they were taken', async () => {
    const id = await aina(w, 'LOWER', 0);
    on('2026-08-20');
    await promote(w, id, { on: '2026-08-20', gradeId: w.jg1, kind: 'demotion' });
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'movement_recorded', changeEffectiveOn: '2026-08-20' });
    expect(await balances(w, id)).toEqual([14, 14]);
    await tick(w, id);
    expect((await balances(w, id))[1]).toBe(18);
    await owner.db.insert(schema.leaveLedger).values({ tenantId: w.b.tenantId, employmentId: id, leaveTypeId: w.sick, entryType: 'debit', days: '-17.00', effectiveOn: '2026-09-10' });
    expect(await sweep(BENEFIT_ON)).toEqual({ reached: 1, corrected: 1, failed: 0 });
    expect(await left(id, w.sick)).toBe(-3);
  });
});

describe('the start date of the Job Grade is corrected while the date is waiting', () => {
  it('the date is carried on and arrives once', async () => {
    const id = await waiting(w);
    const move = (await movementHistory(w.ctx, id)).find((row) => row.kind === 'promotion' && row.status === 'applied')!;
    await editMovementEvent(w.ctx, { employmentId: id, movementId: move.id, kind: 'promotion', effectiveDate: '2026-07-15', gradeId: w.jg2, reason: 'Fictional: signed letter' });
    expect(await dates(id)).toEqual([[BENEFIT_ON, 'grade_corrected'], [BENEFIT_ON, null]]);
    expect(await sweep(BENEFIT_ON)).toEqual({ reached: 1, corrected: 1, failed: 0 });
    expect(await balances(w, id)).toEqual([9, 18]);
    expect(await sweep('2026-10-02')).toEqual(NOTHING);
  });
});

const sumOf = (rows: Awaited<ReturnType<typeof ledger>>, leaveTypeId: string, year: string) =>
  rows.filter((row) => row.leaveTypeId === leaveTypeId && row.effectiveOn.startsWith(year)).reduce((total, row) => total + Number(row.days), 0);
