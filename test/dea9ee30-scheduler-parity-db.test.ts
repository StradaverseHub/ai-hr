/**
 * Board dea9ee30: THE SCHEDULER GIVES WHAT GENERATE ENTITLEMENT GIVES, on the real engines and a real database.
 *
 *  - The same employees, leave types and date, once through Generate Entitlement and once through the scheduler, in two databases
 *    built the same way: the same ledger rows, for every earning method, with a carry forward limit, a first-year share, a joiner
 *    in the middle of a month, one who joined today, a leaver, a rehire and a joining-anniversary leave year.
 *  - A missed year end is what two runs by hand, on 31 December and on 1 January, would have given.
 *  - Days are given once: twice in a row, by hand before it, by hand after it, and at the same moment.
 *  - A leave type on a joining-anniversary year that is given up front is opened on 1 January, as Generate Entitlement opens it.
 *  - One row differs on purpose: the Daily Accrual of somebody who left. The scheduler adds it up to their last day of service, a run
 *    by hand up to its own day (as before this item).
 * All names are invented; no figure depends on the day the test runs.
 */
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runDueLeaveSchedules } from '../core/leave-entitlement-scheduler';
import { hireEmployee } from '../core/org';
import * as schema from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { moment, scheduleWorld, type ScheduleWorld } from './helpers/leave-schedule-world';

let b: Base;
let w: ScheduleWorld;
beforeAll(migrateTestDb);
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

/** Every way a leave type can earn, and everybody a run can meet, in a new database. The same each time. */
async function scene(): Promise<{ types: string[] }> {
  await resetDb();
  b = await seedBase();
  w = scheduleWorld(b);
  vi.setSystemTime(moment('2026-01-02T09:00'));
  const upFront = await w.upFrontType('UPFRONT', 14, { carryForwardMax: '5' });
  const upFrontAnniversary = await w.upFrontType('UPANNIV', 8, { yearCycleOverride: 'a2a' });
  await w.monthlyAnnual(12, { carryForwardMax: '5' });
  const annual = async (code: string, method: string, values = {}) => {
    const id = await w.addType(code, `Fictional ${code} Leave`, { role: 'annual', accrualMethod: method as never, ...values });
    await seedEntitlement(w.ctx, { leaveTypeId: id, serviceBands: [{ fromYears: 0, toYears: 3, days: 12 }, { fromYears: 3, toYears: null, days: 18 }], validFrom: '2020-01-01' });
    return id;
  };
  const others = [await annual('DAILY', 'earned_daily', { carryForwardMax: '2' }), await annual('QUARTERLY', 'earned_quarterly'), await annual('YEARLY', 'earned_yearly'),
    await annual('YEAREND', 'earned_yearly_end'), await annual('ANNIV', 'earned_monthly', { yearCycleOverride: 'a2a', carryForwardMax: '3' })];
  const study = await w.upFrontType('STUDY');
  await w.choose('2026-01-05', study.id, 'earned_monthly');

  const people = {
    old: await w.hire('Fictional Old Hand', '2020-03-04'), badrul: await w.hire('Fictional Badrul', '2023-01-02'), may: await w.hire('Fictional May Joiner', '2026-05-14'),
    today: await w.hire('Fictional New Today', '2026-11-16'), leaver: await w.hire('Fictional Leaver', '2021-07-15', '2026-08-20'), returned: await w.hire('Fictional Returned', '2022-02-01', '2025-06-30'),
  };
  const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, people.returned));
  await hireEmployee(w.ctx, { person: { id: personId }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2026-02-02', gradeId: null, grantLeaveTypes: [] });
  // What last year left, above and below the limits.
  const lastYear = [[people.old, upFront.id, 11], [people.old, w.annual, 9], [people.old, others[0], 7.25], [people.badrul, upFront.id, 3], [people.badrul, w.annual, 5.5]] as const;
  await owner.db.insert(schema.leaveLedger).values(lastYear.map(([employmentId, leaveTypeId, days]) => ({ tenantId: b.tenantId, employmentId, leaveTypeId, entryType: 'accrual' as const, days: String(days), effectiveOn: '2025-12-31' })));
  return { types: [upFront.id, upFrontAnniversary.id, w.annual, ...others, study.id] };
}
/** Saved for every leave type, the morning before. */
const scheduleAll = async (types: readonly string[], since: string) => { for (const id of types) await w.schedule(id, since); };
/** The leaver's Daily Accrual apart from everything else: 18 days a year since 5 years of service, up to 20 August, day 232 of 365. */
const LEAVER_DAILY = '11.44 on 2026-08-20';
const isLeaverDaily = (row: string) => row.startsWith('Fictional Leaver |') && row.includes('| DAILY |');
const butLeaver = (rows: readonly string[]) => rows.filter((r) => !isLeaverDaily(r));
const leaverDaily = (rows: readonly string[]) => rows.filter(isLeaverDaily).map((r) => r.split(' | ').slice(4, 6).map((x, i) => (i === 0 ? String(Number(x)) : x)).join(' on '));
const daysIn = (rows: readonly string[]) => Math.round(rows.reduce((sum, r) => sum + Number(r.split(' ')[0]), 0) * 100) / 100;
const codesOf = (rows: readonly string[]) => new Set(rows.map((r) => r.split(' | ')[2]));

describe('the same employees, leave types and date', () => {
  it.each([
    // A yearly accrual at the end of the year has nothing before its day, so a run by hand is compared on both dates.
    ['2026-11-16', '2026-11-15T09:00', ['ANNIV', 'ANNUAL', 'DAILY', 'QUARTERLY', 'STUDY', 'UPANNIV', 'UPFRONT', 'YEARLY']],
    ['2026-12-31', '2026-12-30T09:00', ['ANNIV', 'ANNUAL', 'DAILY', 'QUARTERLY', 'STUDY', 'UPANNIV', 'UPFRONT', 'YEAREND', 'YEARLY']],
  ])('on %s: the ledger rows are the same', async (day, since, codes) => {
    const before = (await scene(), await w.ledger());
    await w.generate(day);
    const byHand = await w.ledger();
    const added = byHand.filter((r) => !before.includes(r));
    expect([...codesOf(added)].sort(), 'non-vacuous: every leave type got something').toEqual(codes);
    expect(added.filter((r) => r.includes('| adjustment |')).length, 'non-vacuous: last year was cut to its limit').toBeGreaterThan(0);

    const { types } = await scene();
    await scheduleAll(types, since);
    const { runs } = await w.look(`${day}T00:01`);
    expect(runs.map((r) => [r.status, r.failed])).toEqual([['completed', 0], ['completed', 0]]);
    expect(butLeaver(await w.ledger())).toEqual(butLeaver(byHand));
    expect(leaverDaily(await w.ledger())).toEqual([LEAVER_DAILY]);
  }, 240_000);

  it('a missed 31 December: what a run by hand on that day and one on 1 January give', async () => {
    const mine = (rows: readonly string[]) => butLeaver(rows).filter((r) => !r.includes('| ANNIV |'));
    const total = (rows: readonly string[]) => rows.filter((r) => r.includes('| ANNIV |')).reduce((sum, r) => sum + Number(r.split(' | ')[4]), 0);
    await scene();
    await w.generate('2026-12-30');
    await w.generate('2026-12-31');
    await w.generate('2027-01-01');
    const byHand = await w.ledger();
    expect(byHand.filter((r) => r.includes('| 2026-12-31 |')).length, 'non-vacuous: the last day added something').toBeGreaterThan(0);

    const { types } = await scene();
    await w.generate('2026-12-30');
    await scheduleAll(types, '2026-12-30T09:00');
    await w.look('2027-01-01T07:30');
    expect(mine(await w.ledger())).toEqual(mine(byHand));
    // The last day of the calendar year is an ordinary day of a joining-anniversary year: its share comes with 1 January.
    expect(total(await w.ledger())).toBeCloseTo(total(byHand), 2);
    expect((await w.runs()).map((r) => [r.leaveYear, r.untilMonth])).toEqual([[2027, 1], [2027, 1]]);
  }, 240_000);
});

describe('days are given once', () => {
  const day = '2026-11-16', since = '2026-11-15T09:00';
  let expected: string[];
  beforeAll(async () => {
    await scene();
    await w.generate(day);
    expected = await w.ledger();
  }, 120_000);

  it('twice in a row', async () => {
    const { types } = await scene();
    await scheduleAll(types, since);
    await w.look(`${day}T00:01`);
    // The same hour again finds it done. Another hour of the same day is a run of its own, with nothing left to add.
    expect(await w.look(`${day}T00:02`)).toMatchObject({ ran: 0, runs: [], errors: [] });
    for (const id of types) await w.schedule(id, '2026-11-16T04:00', { hour: 5 });
    expect((await w.look(`${day}T05:01`)).runs.map((r) => [r.status, r.added, r.failed])).toEqual([['completed', 0, 0], ['completed', 0, 0]]);
    expect(butLeaver(await w.ledger())).toEqual(butLeaver(expected));
    expect(leaverDaily(await w.ledger())).toEqual([LEAVER_DAILY]);
    const [first, , again] = await w.runs();
    expect([again.employeesPassed, again.employeesFailed, again.employeesErrored]).toEqual([first.employeesPassed, first.employeesFailed, first.employeesErrored]);
    expect(again).toMatchObject({ granted: 0 });
  }, 240_000);

  it('by hand and then by itself, and the other way round; both are in the records', async () => {
    const { types } = await scene();
    await scheduleAll(types, since);
    await w.generate(day);
    expect((await w.look(`${day}T00:01`)).runs.map((r) => r.added)).toEqual([0, 0]);
    expect(await w.ledger()).toEqual(expected);
    expect((await owner.client`select execution_type from leave_generation_run`).map((r) => r.execution_type).sort()).toEqual(['manual', 'scheduler', 'scheduler']);

    const again = await scene();
    await scheduleAll(again.types, since);
    await w.look(`${day}T00:01`);
    await w.generate(day);
    expect(butLeaver(await w.ledger())).toEqual(butLeaver(expected));
    expect(leaverDaily(await w.ledger())[0]).toBe(LEAVER_DAILY);
    expect(daysIn(leaverDaily(await w.ledger())), 'the same total').toBe(daysIn(leaverDaily(expected)));
  }, 240_000);

  it('at the same moment: two workers and a run by hand', async () => {
    const { types } = await scene();
    await scheduleAll(types, since);
    await w.on(day, async () => {
      const now = moment(`${day}T00:01`);
      const [one, two] = await Promise.all([
        runDueLeaveSchedules(owner.db, { now }), runDueLeaveSchedules(owner.db, { now }),
        // The run by hand may be refused as busy: it says so and gives nothing.
        w.generate(day).catch(() => null),
      ]);
      expect([one.errors, two.errors]).toEqual([[], []]);
      expect(one.runs.length + two.runs.length, 'each group of employees once').toBe(2);
    });
    await w.generate(day);
    expect(butLeaver(await w.ledger())).toEqual(butLeaver(expected));
    expect(daysIn(leaverDaily(await w.ledger()))).toBe(daysIn(leaverDaily(expected)));
  }, 240_000);
});

it('a leave type on a joining-anniversary year that is given up front is opened on 1 January, or on the day of joining', async () => {
  await scene();
  const [type] = await owner.db.select({ id: schema.leaveType.id }).from(schema.leaveType).where(eq(schema.leaveType.code, 'UPANNIV'));
  await w.schedule(type.id, '2026-11-15T09:00');
  await w.look('2026-11-16T00:01');
  const rows = (await w.ledger()).filter((r) => r.includes('| UPANNIV |'));
  const opened = (name: string) => rows.filter((r) => r.startsWith(name)).map((r) => r.split(' | ').slice(4, 6).join(' on '));
  expect(opened('Fictional Old Hand')).toEqual(['8.00 on 2026-01-01']);
  expect(opened('Fictional May Joiner')).toEqual(['8.00 on 2026-05-14']);
  await w.look('2026-11-17T00:01');
  expect((await w.ledger()).filter((r) => r.includes('| UPANNIV |'))).toEqual(rows);
}, 120_000);

it('a joining-anniversary year that ended in a missed night is finished first', async () => {
  await resetDb();
  b = await seedBase();
  w = scheduleWorld(b);
  // A tenth of a day for every day of the leave year, 1 June to 31 May.
  const id = await w.addType('SHARE', 'Fictional Share Leave', { role: 'annual', accrualMethod: 'earned_daily', yearCycleOverride: 'a2a', carryForwardMax: '50' });
  await seedEntitlement(w.ctx, { leaveTypeId: id, annualDays: 36.5, validFrom: '2020-01-01' });
  const june = await w.hire('Fictional June Hand', '2024-06-10');
  // Joined last year, and an Existing Employee on 31 May: the group does not change inside a year.
  const lastYear = await w.hire('Fictional Last Year', '2025-06-20');
  const joinersOnly = await w.addType('JOINERS', 'Fictional Joiners Leave', { role: 'annual', accrualMethod: 'earned_daily', yearCycleOverride: 'a2a', carryForwardMax: '50' });
  await seedEntitlement(w.ctx, { leaveTypeId: joinersOnly, annualDays: 36.5, validFrom: '2020-01-01' });
  await w.schedule(id, '2026-05-27T09:00');
  await w.schedule(joinersOnly, '2026-05-27T09:00', { existing: false });
  await w.look('2026-05-28T00:01');
  await w.look('2026-06-03T00:01');
  expect((await w.rows(june, id)).filter((r) => r.endsWith('accrual'))).toEqual(['36.2 on 2026-05-28 accrual', '0.3 on 2026-05-31 accrual']);
  await w.look('2026-06-30T00:01');
  expect((await w.rows(june, id)).at(-1)).toBe('3 on 2026-06-30 accrual');
  expect((await w.rows(lastYear, id)).slice(-2)).toEqual(['0.3 on 2026-05-31 accrual', '3 on 2026-06-30 accrual']);
  expect([await w.rows(june, joinersOnly), await w.rows(lastYear, joinersOnly)]).toEqual([[], []]);
}, 120_000);

it('names in the records stay out of the event of a run', async () => {
  const { types } = await scene();
  await scheduleAll(types, '2026-11-15T09:00');
  await w.look('2026-11-16T00:01');
  const events = await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.eventType, 'leave.generation.scheduled'));
  expect(events).toHaveLength(2);
  expect(JSON.stringify(events)).not.toContain('Fictional');
  const existing = events.map((e) => e.payload as Record<string, unknown>).find((p) => p.employeeGroup === 'existing')!;
  expect(existing).toMatchObject({ date: '2026-11-16', status: 'completed', leaveYear: 2026, untilMonth: 11, failed: 0 });
  expect(existing.processed).toBe((existing.successful as number) + (existing.notGranted as number));
}, 120_000);
