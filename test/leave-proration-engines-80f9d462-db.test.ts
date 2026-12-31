/**
 * Board 80f9d462, revision 5: THE TICKS NEW JOINERS AND RESIGNEES, on the real engines and a real database.
 *
 *  1. A joiner's part is one figure wherever it is worked out: at the hire, by Generate Entitlement, on the last day of the year,
 *     by a recalculation and on the screens.
 *  2. A leaver keeps the part up to the last day. It is corrected in the save that records, moves or takes back that day, for the
 *     years already opened too, and a balance may go below zero (owner decision D5).
 *  3. The nightly pass corrects what no save did, once.
 *  4. Nobody's days move by themselves: not when a tick changes, and not for whoever joined, or resigned, before the first rule.
 *  5. Leave Details says when the employee receives the leave, and a next date only where the scheduler will keep it (D8).
 *
 * Hand-worked: the year's days, divided by 365, times the days employed. 12 days: from 1 October 92 days, 3.02; up to 30 June 181
 * days, 5.95; up to 30 September 273 days, 8.98. The rule on its own is test/leave-proration-80f9d462.test.ts. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withExitDateAuthorityTx } from '../core/exit-date-authority';
import { openLeaveYear, reprojectEntitlementForEmployment } from '../core/leave';
import { sweepLeaveForLastDays } from '../core/leave-last-day';
import { hireEmployee, setEmploymentInfo, terminateEmployment } from '../core/org';
import { leaveEntitlementBreakdown } from '../core/read';
import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { FULL, earningWorld, sumIn, type EarningWorld } from './helpers/leave-earning-world';

let b: Base;
let w: EarningWorld;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = earningWorld(b);
  vi.setSystemTime(new Date('2026-01-01T12:00:00+08:00'));
});
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

const rules = schema.leaveTypeProrationRule;
type Rule = Partial<typeof rules.$inferInsert>;
/** One more row, as a change of a tick writes it. */
const change = async (leaveTypeId: string, day: string, over: Rule = {}) => {
  const [type] = await owner.db.select({ cycle: schema.leaveType.yearCycleOverride }).from(schema.leaveType).where(eq(schema.leaveType.id, leaveTypeId));
  await owner.db.insert(rules).values({ tenantId: b.tenantId, leaveTypeId, cycle: type!.cycle, prorateJoiners: true, prorateLeavers: true, keepsFullDays: false, effectiveFrom: day, savedAt: new Date(`${day}T00:00:00+08:00`), ...over });
};
/** The only row, dated long before the tests' year: the database dates the first one on the real day a leave type is created. */
const ruled = async (leaveTypeId: string, over: Rule = {}) => {
  await owner.db.delete(rules).where(eq(rules.leaveTypeId, leaveTypeId));
  await change(leaveTypeId, '2020-01-01', over);
};
/** Leave given up front, 12 days a year unless said otherwise. */
const upFront = async (code: string, over: Rule = {}, days = 12, values: Parameters<EarningWorld['upFrontType']>[2] = {}) => {
  const { id } = await w.upFrontType(code, days, values);
  await ruled(id, over);
  return id;
};
const total = async (employmentId: string, typeId: string, year = 2026) => sumIn(await w.rows(employmentId, typeId), year);
const recalculate = (day: string, employmentId: string) => w.on(day, () => reprojectEntitlementForEmployment(w.ctx, { employmentId, asOf: day, trigger: 'test profile change' }));
const shown = async (day: string, employmentId: string, typeId: string) => (await w.on(day, () => leaveEntitlementBreakdown(w.ctx, employmentId, typeId, day, undefined, { derivation: true })))!;
/** An accepted resignation writes the last day this way (core/movement.ts). Null takes it back. */
const resigns = (day: string, employmentId: string, resignationDate: string | null) =>
  w.on(day, () => withTenant(w.ctx, (tx) => withExitDateAuthorityTx(tx, employmentId, () => setEmploymentInfo(w.ctx, { employmentId, resignationDate }, tx))));
/** Annual Leave of the seeded company: 12 days a year from a table everybody has, given up front. */
const annualUpFront = async (over: Rule = {}) => {
  await w.setType(w.annual, { accrualMethod: FULL });
  await seedEntitlement(w.ctx, { leaveTypeId: w.annual, annualDays: 12, validFrom: '2020-01-01' });
  await ruled(w.annual, over);
};
const nightly = (day: string, pageSize?: number) => w.on(day, () => sweepLeaveForLastDays(w.ctx, { today: day, pageSize }));

describe('§1 a new joiner', () => {
  it('gets one figure at the hire and from Generate Entitlement, and a recalculation and the screens agree with it', async () => {
    const study = await upFront('STUDY'), family = await upFront('FAMILY', {}, 3), fullYear = await upFront('FULLYEAR', { prorateJoiners: false }), legal = await upFront('LEGAL', { keepsFullDays: true }, 14);
    const expected = [[study, 3.02], [family, 0.76], [fullYear, 12], [legal, 14]] as const;
    const types = await owner.db.select({ id: schema.leaveType.id, code: schema.leaveType.code, yearCycleOverride: schema.leaveType.yearCycleOverride }).from(schema.leaveType);
    const atHire = await w.on('2026-10-01', () => hireEmployee(w.ctx, {
      person: { fullName: 'Fictional Aina', primaryEmail: `p_${randomUUID().slice(0, 8)}@t.local` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time',
      hiredOn: '2026-10-01', gradeId: null, grantLeaveTypes: types.filter((t) => expected.some(([id]) => id === t.id)),
    }));
    const later = await w.hire('Fictional Badrul', '2026-10-01');
    for (const [id, days] of expected) expect(await w.rows(atHire.employmentId, id)).toEqual([`${days} on 2026-10-01 accrual`]);
    await w.generate('2026-10-05');
    await w.generate('2026-10-06');
    for (const who of [atHire.employmentId, later]) {
      for (const [id, days] of expected) expect(await total(who, id), `${who === later ? 'generated' : 'at the hire'} ${days}`).toBe(days);
      expect(await recalculate('2026-10-07', who)).toMatchObject({ affected: 0 });
    }
    expect((await shown('2026-10-07', later, study)).entitlement).toMatchObject({ annualEntitlementDays: 12, prorated: true, eligibleCalendarDays: 92, displayEntitlementDays: 3.02 });
    expect((await shown('2026-10-07', later, legal)).entitlement).toMatchObject({ displayEntitlementDays: 14 });
    // The next leave year is a whole one.
    await w.generate('2027-01-02');
    expect((await w.rows(later, study)).filter((r) => r.endsWith('accrual'))).toEqual(['3.02 on 2026-10-01 accrual', '12 on 2027-01-01 accrual']);
  });

  it('Anniversary to Calendar and Calendar Year are prorated; Anniversary Year is not', async () => {
    const own = { a2c: await upFront('A2C', {}, 12, { yearCycleOverride: 'a2c' }), c2c: await upFront('C2C', {}, 12, { yearCycleOverride: 'c2c' }), a2a: await upFront('A2A', {}, 12, { yearCycleOverride: 'a2a' }) };
    const aina = await w.hire('Fictional Aina', '2026-10-01');
    await w.generate('2026-10-05');
    expect([await total(aina, own.a2c), await total(aina, own.c2c), await total(aina, own.a2a)]).toEqual([3.02, 3.02, 12]);
  });

  it('Annual Leave follows the same calculation: by days, no longer by months', async () => {
    await annualUpFront();
    const aina = await w.hire('Fictional Aina', '2026-10-20');
    await w.generate('2026-10-21');
    // 73 days from 20 October: 12 ÷ 365 × 73 = 2.40.
    expect(await total(aina, w.annual)).toBe(2.4);
  });

  it('Yearly Accrual on the last day of the year: a joiner receives the part with the tick, the whole year without it', async () => {
    const part = await upFront('PART'), whole = await upFront('WHOLE', { prorateJoiners: false });
    const aina = await w.hire('Fictional Aina', '2026-10-01');
    for (const id of [part, whole]) await w.choose('2026-01-05', id, 'earned_yearly_end');
    for (const id of [part, whole]) expect(await w.rows(aina, id)).toEqual([]);
    await w.credit('2026-12-31');
    await w.credit('2026-12-31');
    expect(await w.rows(aina, part)).toEqual(['3.02 on 2026-12-31 accrual']);
    expect(await w.rows(aina, whole)).toEqual(['12 on 2026-12-31 accrual']);
  });
});

describe('§2 an employee who leaves', () => {
  it('keeps the part up to the last day, when it is recorded, moved and taken back', async () => {
    const study = await upFront('STUDY'), whole = await upFront('WHOLE', { prorateLeavers: false }), legal = await upFront('LEGAL', { keepsFullDays: true }, 14), a2a = await upFront('A2A', {}, 12, { yearCycleOverride: 'a2a' });
    const june = await w.hire('Fictional June'), stays = await w.hire('Fictional Stays');
    await w.generate('2026-01-01');
    const others = async () => Promise.all([[june, whole], [june, legal], [june, a2a], [stays, study]].map(([who, id]) => total(who, id)));
    expect([await total(june, study), ...(await others())]).toEqual([12, 12, 14, 12, 12]);

    await resigns('2026-05-10', june, '2026-06-30');
    expect(await total(june, study)).toBe(5.95);
    await resigns('2026-05-20', june, '2026-09-30');
    expect(await total(june, study), 'the notice was made longer').toBe(8.98);
    expect((await shown('2026-05-21', june, study)).entitlement).toMatchObject({ annualEntitlementDays: 12, eligibleCalendarDays: 273, displayEntitlementDays: 8.98 });
    await resigns('2026-06-01', june, null);
    expect(await total(june, study), 'the resignation was withdrawn').toBe(12);
    expect(await others(), 'nothing else moved').toEqual([12, 14, 12, 12]);
    // Whatever runs next finds nothing to do.
    await w.generate('2026-06-02');
    expect(await recalculate('2026-06-03', june)).toMatchObject({ affected: 0 });
    expect(await total(june, study)).toBe(12);
  });

  it('a termination does the same, also for somebody who joined this year', async () => {
    const study = await upFront('STUDY'), joinersOnly = await upFront('JOINERS', { prorateLeavers: false }), leaversOnly = await upFront('LEAVERS', { prorateJoiners: false });
    const april = await w.hire('Fictional April', '2026-04-01');
    await w.generate('2026-04-02');
    // From 1 April 275 days: 9.04.
    expect([await total(april, study), await total(april, joinersOnly), await total(april, leaversOnly)]).toEqual([9.04, 9.04, 12]);
    await w.on('2026-09-01', () => terminateEmployment(w.ctx, { employmentId: april, terminationDate: '2026-09-30', terminationType: 'voluntary', terminationReason: 'Fictional exit' }));
    // 1 April to 30 September, 183 days: 6.02. 1 January to 30 September, 273 days: 8.98.
    expect([await total(april, study), await total(april, joinersOnly), await total(april, leaversOnly)]).toEqual([6.02, 9.04, 8.98]);
  });

  it('days taken stay taken: the balance goes below zero and nothing else is written', async () => {
    const study = await upFront('STUDY');
    const june = await w.hire('Fictional June');
    await w.generate('2026-01-01');
    await w.on('2026-03-02', () => owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: june, leaveTypeId: study, entryType: 'debit', days: '-8', effectiveOn: '2026-03-02' }));
    await resigns('2026-05-10', june, '2026-06-30');
    expect(await total(june, study)).toBe(-2.05);
    expect((await w.rows(june, study)).filter((r) => r.endsWith(' debit'))).toEqual(['-8 on 2026-03-02 debit']);
    expect(await owner.db.select({ id: schema.payrollIndividualTxn.id }).from(schema.payrollIndividualTxn), 'no pay deduction makes itself').toEqual([]);
  });

  it('the next leave year, opened already, is corrected with this one', async () => {
    const study = await upFront('STUDY');
    const march = await w.hire('Fictional March'), june = await w.hire('Fictional June');
    await w.generate('2026-01-01');
    await w.on('2026-12-15', () => openLeaveYear(w.ctx, { year: 2027 }));
    const given = async (who: string) => (await w.rows(who, study)).filter((r) => r.includes(' on 2027-') && r.endsWith(' accrual'));
    expect([await given(march), await given(june)]).toEqual([['12 on 2027-01-01 accrual'], ['12 on 2027-01-01 accrual']]);
    const before = [await total(march, study, 2027), await total(march, study, 2026)];
    await resigns('2026-12-20', march, '2027-03-31');
    // 90 days of 2027: 2.96, so 9.04 of the 12 go back. This year is a whole one.
    expect(Math.round((before[0] - (await total(march, study, 2027))) * 100) / 100).toBe(9.04);
    expect(await total(march, study, 2026)).toBe(before[1]);
  });
});

describe('§3 the nightly pass', () => {
  it('corrects a last day no save corrected, page after page, and the next night finds nothing', async () => {
    const study = await upFront('STUDY');
    const people = [];
    for (const name of ['Fictional One', 'Fictional Two', 'Fictional Three']) people.push(await w.hire(name));
    const stays = await w.hire('Fictional Stays');
    await w.generate('2026-01-01');
    expect(await nightly('2026-05-01')).toEqual({ looked: 0, corrected: 0, waiting: 0, failed: 0 });
    // A movement the nightly job applies on the owner's connection: the row is written, the leave is not.
    for (const id of people) await owner.db.update(schema.employment).set({ terminatedOn: '2026-06-30' }).where(eq(schema.employment.id, id));
    for (const id of people) expect(await total(id, study)).toBe(12);
    expect(await nightly('2026-05-11', 2)).toEqual({ looked: 3, corrected: 3, waiting: 0, failed: 0 });
    for (const id of people) expect(await total(id, study)).toBe(5.95);
    expect(await total(stays, study)).toBe(12);
    const before = await w.stored();
    expect(await nightly('2026-05-12', 2)).toEqual({ looked: 3, corrected: 0, waiting: 0, failed: 0 });
    expect(await w.stored()).toEqual(before);
  });
});

describe('§4 whose days do not move', () => {
  it('a changed tick is for whoever joins, or resigns, after it', async () => {
    const study = await upFront('STUDY');
    const march = await w.hire('Fictional March', '2026-03-02'), june = await w.hire('Fictional June');
    await w.generate('2026-03-03');
    // From 2 March 305 days: 10.03.
    expect(await total(march, study)).toBe(10.03);
    await resigns('2026-04-10', june, '2026-06-30');
    expect(await total(june, study)).toBe(5.95);

    // HR clears both ticks. The database recorded June's last day with its own clock, so the change is dated after that.
    await change(study, '2026-06-01', { prorateJoiners: false, prorateLeavers: false, savedAt: new Date(Date.now() + 100 * 365 * 86_400_000) });
    const july = await w.hire('Fictional July', '2026-07-01');
    await w.generate('2026-07-02');
    for (const who of [march, june, july]) await recalculate('2026-07-03', who);
    expect([await total(march, study), await total(june, study), await total(july, study)], 'only the one who joined after the change').toEqual([10.03, 5.95, 12]);
  });

  it('joined before the first rule: the first year is worked out as it always was', async () => {
    const study = await upFront('STUDY', { effectiveFrom: '2026-11-01' });
    await annualUpFront({ effectiveFrom: '2026-11-01' });
    const october = await w.hire('Fictional October', '2026-10-20'), november = await w.hire('Fictional November', '2026-11-01');
    await w.generate('2026-11-02');
    // Study Leave was given in full and Annual Leave by months (12 ÷ 12 × 3). From 1 November 61 days: 2.01.
    expect([await total(october, study), await total(october, w.annual)]).toEqual([12, 3]);
    expect([await total(november, study), await total(november, w.annual)]).toEqual([2.01, 2.01]);
    for (const who of [october, november]) expect(await recalculate('2026-11-03', who)).toMatchObject({ affected: 0 });
  });

  it('a last day recorded before the release cuts nothing, until it is changed', async () => {
    const study = await upFront('STUDY');
    const june = await w.hire('Fictional June', '2023-01-02', '2026-06-30');
    await owner.db.update(schema.employment).set({ endRecordedAt: null }).where(eq(schema.employment.id, june));
    await w.generate('2026-01-01');
    expect(await total(june, study)).toBe(12);
    expect(await recalculate('2026-05-10', june)).toMatchObject({ affected: 0 });
    expect(await nightly('2026-05-11')).toEqual({ looked: 0, corrected: 0, waiting: 0, failed: 0 });
    await owner.db.update(schema.employment).set({ terminatedOn: '2026-09-30' }).where(eq(schema.employment.id, june));
    expect(await nightly('2026-05-12')).toEqual({ looked: 1, corrected: 1, waiting: 0, failed: 0 });
    expect(await total(june, study)).toBe(8.98);
  });

  it('a leave type without any rule works as before the release, for a joiner and a leaver', async () => {
    const study = await upFront('STUDY');
    await owner.db.delete(rules).where(eq(rules.leaveTypeId, study));
    const october = await w.hire('Fictional October', '2026-10-01'), june = await w.hire('Fictional June');
    await w.generate('2026-01-01');
    await resigns('2026-05-10', june, '2026-06-30');
    await w.generate('2026-10-02');
    expect([await total(october, study), await total(june, study)]).toEqual([12, 12]);
  });
});

describe('§5 when the employee receives it', () => {
  /** HR turned the scheduler on, and it was heard from at noon of `day`. */
  const scheduled = async (leaveTypeId: string, day: string, over: Partial<typeof schema.leaveTypeSchedule.$inferInsert> = {}) => {
    const since = new Date('2026-01-01T00:00:00+08:00');
    await owner.db.insert(schema.leaveTypeSchedule).values({ leaveTypeId, tenantId: b.tenantId, enabled: true, runHour: 0, includeExisting: true, includeNewJoiners: true, existingSince: since, newJoinersSince: since, savedAt: since, checkedAt: new Date(`${day}T12:00:00+08:00`), ...over });
  };
  const received = async (day: string, employmentId: string, typeId: string) => (await shown(day, employmentId, typeId)).derivation!.earned.received;

  it('says it for each earning method, without a date while no scheduler is on', async () => {
    const study = await upFront('STUDY'), monthly = await upFront('MONTHLY'), monthEnd = await upFront('MONTHEND'), daily = await upFront('DAILY'), yearEnd = await upFront('YEAREND');
    const aina = await w.hire('Fictional Aina');
    await w.choose('2026-01-05', monthly, 'earned_monthly');
    await w.choose('2026-01-05', monthEnd, 'earned_monthly', { accrualDay: 31 });
    await w.choose('2026-01-05', daily, 'earned_daily');
    await w.choose('2026-01-05', yearEnd, 'earned_yearly_end');
    await w.generate('2026-01-06');
    const words = [];
    for (const id of [study, monthly, monthEnd, daily, yearEnd]) words.push(await received('2026-03-10', aina, id));
    expect(words).toEqual(['year_start', 'month_start', 'month_end', 'day', 'year_end'].map((on) => ({ on, day: null, next: null })));
  });

  it('names the next date while the scheduler reaches this employee, and not after their last day, for another group, or when nobody heard from it', async () => {
    const study = await upFront('STUDY');
    const aina = await w.hire('Fictional Aina'), joiner = await w.hire('Fictional Joiner', '2026-02-02');
    await w.generate('2026-02-03');
    await scheduled(study, '2026-03-10');
    const next = async (who: string) => (await received('2026-03-10', who, study))!.next;
    expect([await next(aina), await next(joiner)]).toEqual(['2027-01-01', '2027-01-01']);
    // On 1 January this year's joiner is an Existing Employee, so that group decides for both.
    const set = (values: Partial<typeof schema.leaveTypeSchedule.$inferInsert>) => owner.db.update(schema.leaveTypeSchedule).set(values).where(eq(schema.leaveTypeSchedule.leaveTypeId, study));
    await set({ includeExisting: false, existingSince: null });
    expect([await next(aina), await next(joiner)]).toEqual([null, null]);
    await set({ includeExisting: true, existingSince: new Date('2026-01-01T00:00:00+08:00'), checkedAt: new Date('2026-03-08T12:00:00+08:00') });
    expect(await next(aina), 'not heard from for two days').toBeNull();
    await set({ checkedAt: new Date('2026-03-10T12:00:00+08:00') });
    await resigns('2026-03-10', aina, '2026-06-30');
    expect(await next(aina), 'they have left by then').toBeNull();
    expect((await shown('2026-07-01', aina, study)).derivation!.earned.received, 'and nothing at all after the last day').toBeNull();
  });

  it('explains the part of the year of somebody who leaves, and of somebody who joined and leaves', async () => {
    const study = await upFront('STUDY');
    const june = await w.hire('Fictional June'), april = await w.hire('Fictional April', '2026-04-01');
    await w.generate('2026-04-02');
    await resigns('2026-05-10', june, '2026-06-30');
    await resigns('2026-05-10', april, '2026-09-30');
    const part = async (who: string) => (await shown('2026-05-11', who, study)).derivation!.entitlement.yearPart;
    expect([await part(june), await part(april)]).toEqual([{ from: '2026-01-01', to: '2026-06-30', joined: false }, { from: '2026-04-01', to: '2026-09-30', joined: true }]);
    expect((await shown('2026-05-11', april, study)).entitlement).toMatchObject({ displayEntitlementDays: 6.02 });
  });

  it('shows no part of the year where the tick Resignees is grey: with Yearly Accrual on the last day of the year they receive nothing', async () => {
    const yearEnd = await upFront('YEAREND');
    const june = await w.hire('Fictional June'), stays = await w.hire('Fictional Stays');
    await w.choose('2026-01-05', yearEnd, 'earned_yearly_end');
    await resigns('2026-05-10', june, '2026-06-30');
    const seen = await shown('2026-05-11', june, yearEnd);
    expect(seen.entitlement).toMatchObject({ annualEntitlementDays: 12, displayEntitlementDays: 12, prorated: false });
    expect(seen.derivation!.entitlement.yearPart).toBeUndefined();
    await w.credit('2026-12-31');
    expect([await w.rows(june, yearEnd), await w.rows(stays, yearEnd)]).toEqual([[], ['12 on 2026-12-31 accrual']]);
  });
});
