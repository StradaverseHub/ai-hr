/**
 * Board dea9ee30, owner decision D5 of 30 December 2026: DAILY ACCRUAL IS EARNED EVERY DAY AND ADDED AT MONTH END, on the real
 * engines and a real database.
 *
 *  - However the days get there (month end only, a run by hand in between, an application in between, missed nights, a look every
 *    night), the total is the same: 16 days a year come to 7.93 on 30 June, 9.29 on 31 July and 16 on 31 December.
 *  - Another night writes nothing but its record, and the record says that the employee has their leave.
 *  - Missed month ends are made up, each on its own date. The first run after switching on adds everything on its own day.
 *  - Nobody is given days for a date after their last day of service, also when HR records that day late. Whoever had left before the
 *    schedule was turned on gets nothing from it.
 *  - What does not wait: a carry that is cut to its limit, and a first year that is given at once.
 * All names are invented; no figure depends on the day the test runs.
 */
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveGenerationRunResults } from '../core/leave-generation';
import { requestLeave } from '../core/leave';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { sumIn } from './helpers/leave-earning-world';
import { moment, scheduleWorld, type ScheduleWorld } from './helpers/leave-schedule-world';

let b: Base;
let w: ScheduleWorld;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = scheduleWorld(b);
  vi.setSystemTime(moment('2026-01-02T09:00'));
});
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

/** Annual Leave by the day. 36.5 days are a tenth of a day for every day of a 365-day year. */
async function dailyAnnual(annualDays = 36.5, values: Partial<typeof schema.leaveType.$inferInsert> = {}) {
  await w.setType(w.annual, { accrualMethod: 'earned_daily', counting: 'working_days', carryForwardMax: '50', ...values });
  await seedEntitlement(w.ctx, { leaveTypeId: w.annual, annualDays, validFrom: '2020-01-01' });
  return w.annual;
}
const accruals = async (employmentId: string) => (await w.rows(employmentId)).filter((r) => r.endsWith('accrual'));
const lastDay = (employmentId: string, terminatedOn: string) => owner.db.update(schema.employment).set({ terminatedOn }).where(eq(schema.employment.id, employmentId));

describe('16 days a year: the same total, whoever adds and whenever', () => {
  const june = 7.93, july = 9.29;
  const upTo = async (employmentId: string, day: string) => sumIn((await accruals(employmentId)).filter((r) => r.split(' ')[2] <= day), 2026);

  it('month ends only, a run by hand in between, and an application in between', async () => {
    const id = await dailyAnnual(16, { allowNegativeBalance: false });
    const quiet = await w.hire('Fictional Quiet'), byHand = await w.hire('Fictional By Hand'), credited = await w.hire('Fictional Credited'), applies = await w.hire('Fictional Applies');
    await w.schedule(id, '2026-05-29T09:00');
    await w.look('2026-05-30T00:01');
    await w.look('2026-06-30T00:01');
    for (const one of [quiet, byHand, credited, applies]) expect(await accruals(one)).toEqual(['6.58 on 2026-05-30 accrual', '0.04 on 2026-05-31 accrual', '1.31 on 2026-06-30 accrual']);

    await w.generate('2026-07-10', { targetMode: 'individual', criteria: undefined, employmentIds: [byHand] });
    await w.credit('2026-07-10', { employmentIds: [credited] });
    // 0.93 days are left of the 7.93, and 0.44 have been earned since: together they cover the day.
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: applies, leaveTypeId: id, entryType: 'adjustment', days: '-7.00', effectiveOn: '2026-07-01' });
    const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, applies));
    const ctx: SessionContext = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, personId, 'employee'), personId, roles: ['employee'], entitlements: harnessSnapshot(b.tenantId) };
    await w.on('2026-07-10', () => requestLeave(ctx, { employmentId: applies, leaveTypeId: id, startDate: '2026-07-13', endDate: '2026-07-13', reason: 'Fictional reason' }));
    for (const one of [byHand, credited, applies]) expect((await accruals(one)).slice(3)).toEqual(['0.44 on 2026-07-10 accrual']);
    expect((await accruals(quiet)).slice(3)).toEqual([]);

    await w.look('2026-07-31T00:01');
    expect((await accruals(quiet)).slice(3)).toEqual(['1.36 on 2026-07-31 accrual']);
    for (const one of [byHand, credited, applies]) expect((await accruals(one)).slice(4)).toEqual(['0.92 on 2026-07-31 accrual']);
    for (const one of [quiet, byHand, credited, applies]) expect([await upTo(one, '2026-06-30'), await upTo(one, '2026-07-31')]).toEqual([june, july]);

    await w.look('2026-12-31T00:01');
    for (const one of [quiet, byHand, credited, applies]) expect(await upTo(one, '2026-12-31')).toBe(16);
    expect((await accruals(quiet)).slice(4).map((r) => r.split(' ')[2]), 'every month end that was missed, on its own date')
      .toEqual(['2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30', '2026-12-31']);
  }, 240_000);

  it('missed nights: a month end is made up on its own date, and nothing is added for the day of the run', async () => {
    const id = await dailyAnnual(16);
    const aina = await w.hire('Fictional Aina'), joiner = await w.hire('Fictional Joiner', '2026-06-15'), sooner = await w.hire('Fictional Sooner');
    await w.schedule(id, '2026-05-29T09:00');
    await w.look('2026-05-30T00:01');
    await w.credit('2026-07-01', { employmentIds: [sooner] });
    await w.look('2026-07-02T00:01');
    await w.look('2026-08-02T14:20');
    expect(await accruals(aina)).toEqual(['6.58 on 2026-05-30 accrual', '0.04 on 2026-05-31 accrual', '1.31 on 2026-06-30 accrual', '1.36 on 2026-07-31 accrual']);
    expect(await accruals(sooner), 'days added since hold those of the month end that was missed').toEqual(['6.58 on 2026-05-30 accrual', '1.4 on 2026-07-01 accrual', '1.31 on 2026-07-31 accrual']);
    // The New Joiners' own run did not add anything on 30 May; from then on it is a run like the others. 16 of 365 days from 15 June.
    expect(await accruals(joiner)).toEqual(['0.7 on 2026-06-30 accrual', '1.36 on 2026-07-31 accrual']);
    expect((await w.runs()).map((r) => r.status)).toEqual(Array(6).fill('completed'));
  }, 180_000);

  it('a look every night: only the last one of the month writes, and the others say that the leave is there', async () => {
    const id = await dailyAnnual(16);
    const aina = await w.hire('Fictional Aina');
    await w.schedule(id, '2026-06-29T09:00', { newJoiners: false });
    await w.look('2026-06-30T00:01');
    for (let day = 25; day <= 30; day += 1) {
      const before = await w.ledger();
      expect((await w.look(`2026-07-${day}T00:01`)).runs.map((r) => [r.status, r.added, r.failed])).toEqual([['completed', 0, 0]]);
      expect(await w.ledger()).toEqual(before);
    }
    const [run] = (await w.runs()).slice(-1);
    expect(await leaveGenerationRunResults(w.ctx, { runId: run.id })).toMatchObject({ status: 'completed', employeesSelected: 1, employeesPassed: 1, employeesFailed: 0, employeesErrored: 0 });
    await w.look('2026-07-31T00:01');
    expect(await accruals(aina)).toEqual(['7.93 on 2026-06-30 accrual', '1.36 on 2026-07-31 accrual']);
  }, 180_000);
});

describe('the first run after switching on', () => {
  it('adds everything on its own day, also when nights were missed before it; off and on again starts so once more', async () => {
    const id = await dailyAnnual();
    const aina = await w.hire('Fictional Aina');
    await w.schedule(id, '2026-05-20T09:00', { newJoiners: false });
    // The scheduler was not there in June: 30 June had no run, and nothing is lost by that.
    await w.look('2026-07-10T00:01');
    expect(await accruals(aina)).toEqual(['19.1 on 2026-07-10 accrual']);
    await w.look('2026-07-11T00:01');
    await w.schedule(id, '2026-07-11T09:00', { enabled: false, newJoiners: false });
    await w.schedule(id, '2026-07-14T09:00', { newJoiners: false });
    await w.look('2026-07-15T00:01');
    await w.look('2026-07-16T00:01');
    expect(await accruals(aina)).toEqual(['19.1 on 2026-07-10 accrual', '0.5 on 2026-07-15 accrual']);
  }, 120_000);

  it('of each employee group by itself', async () => {
    const id = await dailyAnnual();
    const aina = await w.hire('Fictional Aina'), joiner = await w.hire('Fictional Joiner', '2026-07-01');
    await w.schedule(id, '2026-07-06T09:00', { newJoiners: false });
    await w.look('2026-07-07T00:01');
    await w.schedule(id, '2026-07-09T09:00');
    await w.look('2026-07-10T00:01');
    expect(await accruals(aina)).toEqual(['18.8 on 2026-07-07 accrual']);
    expect(await accruals(joiner)).toEqual(['1 on 2026-07-10 accrual']);
  }, 120_000);
});

describe('a last day of service', () => {
  beforeEach(async () => {
    await w.schedule(await dailyAnnual(), '2026-06-29T09:00');
  });

  it('gets its days that night, and nothing after it', async () => {
    const devi = await w.hire('Fictional Devi', '2023-01-02', '2026-07-20');
    for (const day of ['06-30', '07-19', '07-20', '07-21', '07-31', '08-31']) await w.look(`2026-${day}T00:01`);
    expect(await accruals(devi)).toEqual(['18.1 on 2026-06-30 accrual', '2 on 2026-07-20 accrual']);
  }, 120_000);

  it('recorded late, or on a missed night: made up as of that day, once', async () => {
    const late = await w.hire('Fictional Late'), missed = await w.hire('Fictional Missed', '2023-01-02', '2026-08-12'), joiner = await w.hire('Fictional Joiner', '2026-07-01');
    for (const day of ['06-30', '07-31', '08-13']) await w.look(`2026-${day}T00:01`);
    expect((await accruals(missed)).slice(-1)).toEqual(['1.2 on 2026-08-12 accrual']);
    for (const one of [late, joiner]) await lastDay(one, '2026-08-10');
    for (const day of ['08-20', '08-21', '08-31']) await w.look(`2026-${day}T00:01`);
    expect(await accruals(late)).toEqual(['18.1 on 2026-06-30 accrual', '3.1 on 2026-07-31 accrual', '1 on 2026-08-10 accrual']);
    expect(await accruals(missed)).toEqual(['18.1 on 2026-06-30 accrual', '3.1 on 2026-07-31 accrual', '1.2 on 2026-08-12 accrual']);
    expect(await accruals(joiner)).toEqual(['3.1 on 2026-07-31 accrual', '1 on 2026-08-10 accrual']);
    expect((await w.runs()).map((r) => r.status)).toEqual(Array(12).fill('completed'));
  }, 180_000);

  it('before the schedule was turned on: nothing, as Generate Entitlement gives nothing', async () => {
    const devi = await w.hire('Fictional Devi', '2023-01-02', '2026-06-28'), onTheDay = await w.hire('Fictional On The Day', '2023-01-02', '2026-06-29');
    await w.generate('2026-06-30', { targetMode: 'individual', criteria: undefined, employmentIds: [devi] });
    for (const day of ['06-30', '07-01', '07-31']) await w.look(`2026-${day}T00:01`);
    expect(await w.rows(devi)).toEqual([]);
    expect(await accruals(onTheDay)).toEqual(['18 on 2026-06-29 accrual']);
  }, 120_000);

  it('recorded after a month end was added: nothing more, and what was given stays', async () => {
    const devi = await w.hire('Fictional Devi');
    for (const day of ['06-30', '07-31']) await w.look(`2026-${day}T00:01`);
    await lastDay(devi, '2026-07-20');
    for (const day of ['08-01', '08-31']) await w.look(`2026-${day}T00:01`);
    expect(await w.rows(devi)).toEqual(['18.1 on 2026-06-30 accrual', '3.1 on 2026-07-31 accrual']);
  }, 120_000);
});

describe('what does not wait for the month end', () => {
  it('a carry over its limit is cut on the first night of the leave year, as Generate Entitlement cuts it', async () => {
    const id = await dailyAnnual(36.5, { carryForwardMax: '2' });
    const aina = await w.hire('Fictional Aina'), within = await w.hire('Fictional Within Limit');
    await w.schedule(id, '2026-12-29T09:00', { newJoiners: false });
    await w.look('2026-12-30T00:01');
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: within, leaveTypeId: id, entryType: 'adjustment', days: '-35.00', effectiveOn: '2026-12-30' });
    for (const day of ['2026-12-31', '2027-01-01', '2027-01-02']) await w.look(`${day}T00:01`);
    expect((await w.rows(aina)).sort()).toEqual(['-34.5 on 2027-01-01 adjustment', '0.1 on 2026-12-31 accrual', '0.1 on 2027-01-01 accrual', '36.4 on 2026-12-30 accrual']);
    expect((await accruals(within)).filter((r) => r.includes(' on 2027-'))).toEqual([]);
    await w.look('2027-01-31T00:01');
    for (const one of [aina, within]) expect(sumIn(await accruals(one), 2027)).toBe(3.1);
  }, 180_000);

  it('a first year that is given at once comes with the first night of the joiner', async () => {
    const id = await dailyAnnual(12, { yearCycleOverride: 'a2c' });
    await w.hire('Fictional Aina');
    await w.schedule(id, '2026-06-29T09:00');
    await w.look('2026-06-30T00:01');
    const joiner = await w.hire('Fictional Joiner', '2026-07-06');
    await w.look('2026-07-06T00:01');
    const [first, ...more] = await accruals(joiner);
    expect([first.endsWith(' on 2026-07-06 accrual'), Number(first.split(' ')[0]) > 1, more]).toEqual([true, true, []]);
    await w.look('2026-07-07T00:01');
    expect(await accruals(joiner)).toEqual([first]);
  }, 120_000);
});
