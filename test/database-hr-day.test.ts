/**
 * The database-day helper (test/helpers/database-hr-day.ts) at Kuala Lumpur midnight. PostgreSQL's clock cannot be
 * moved per case, so the boundary instants go through the same SQL as a stated `instant`, and the fence's wait is
 * observed through an injected sleeper instead of being slept.
 */
import {afterAll, afterEach, describe, expect, it} from 'vitest';
import {sql} from 'drizzle-orm';
import {todayInKualaLumpur, timeInKualaLumpur} from '../lib/hr-date';
import {addCalendarDays} from '../lib/hr-date-calendar';
import {awaitWholeDatabaseDay, createDatabaseHrDay, FIXTURE_HOOK_MS, readDatabaseClock, stampedHrDay} from './helpers/database-hr-day';
import {closeAll} from './harness';

const at = (iso: string) => readDatabaseClock(sql`${iso}::timestamptz`);
const DAY_MS = 86_400_000;

describe('the database HR day at Kuala Lumpur midnight', () => {
 const pinned = createDatabaseHrDay();
 afterEach(() => pinned.release());

 it('reads the day and the time to midnight from PostgreSQL, and Node agrees on the day', async () => {
  const clock = await readDatabaseClock();
  expect(clock.msToMidnight).toBeGreaterThan(0);
  expect(clock.msToMidnight).toBeLessThanOrEqual(DAY_MS);
  expect(todayInKualaLumpur(new Date(clock.at))).toBe(clock.day);
 });

 it('names the last millisecond of a day and its midnight as two days, through PostgreSQL', async () => {
  const day = (await readDatabaseClock()).day, next = addCalendarDays(day, 1);
  // 16:00 UTC is Kuala Lumpur midnight (UTC+08:00 all year).
  expect(await at(`${day}T15:59:59.999Z`)).toMatchObject({day, msToMidnight: 1});
  expect(await at(`${day}T16:00:00.000Z`)).toMatchObject({day: next, msToMidnight: DAY_MS});
  expect(await at(`${day}T15:59:00.000Z`)).toMatchObject({day, msToMidnight: 60_000});
 });

 it('starts a case only with its whole run left before midnight; otherwise waits for midnight to pass', async () => {
  const day = (await readDatabaseClock()).day, next = addCalendarDays(day, 1);
  const slept: number[] = [];
  const sleep = async (ms: number) => { slept.push(ms); };
  // A database clock that reads 23:59:30 in Kuala Lumpur, then (after the wait) 00:00:00.100 the next day.
  const readings = [`${day}T15:59:30.000Z`, `${day}T16:00:00.100Z`];
  const read = () => at(readings.shift()!);
  // A 30 s case and one 30 s fixture hook need 60 s; 30 s are left, so the case starts after midnight instead.
  const clock = await awaitWholeDatabaseDay(30_000 + FIXTURE_HOOK_MS, {read, sleep});
  expect(slept).toEqual([30_100]);
  expect(clock).toMatchObject({day: next, msToMidnight: DAY_MS - 100});
  // 61 s left: the same case starts at once, on that day.
  const early: number[] = [];
  const ready = await awaitWholeDatabaseDay(30_000 + FIXTURE_HOOK_MS, {read: () => at(`${day}T15:58:59.000Z`), sleep: async ms => { early.push(ms); }});
  expect(early).toEqual([]);
  expect(ready).toMatchObject({day, msToMidnight: 61_000});
 });

 it('pins Node to the day the fence chose, so services and SQL name the same day for the case', async () => {
  const day = (await readDatabaseClock()).day, next = addCalendarDays(day, 1);
  const readings = [`${day}T15:59:45.000Z`, `${day}T16:00:00.100Z`];
  const hrDay = createDatabaseHrDay({read: () => at(readings.shift()!), sleep: async () => {}});
  try {
   expect(await hrDay.pin({task: {name: 'boundary case', timeout: 30_000}})).toBe(next);
   expect([todayInKualaLumpur(), timeInKualaLumpur(), hrDay.today(), hrDay.day(-1)]).toEqual([next, '12:00', next, day]);
  } finally { hrDay.release(); }
 });

 it('can leave the Node clock real: the case takes the database day and Node already names it', async () => {
  const real = createDatabaseHrDay({pinNode: false});
  try {
   const day = await real.pin({task: {name: 'unpinned case', timeout: 30_000}});
   expect(day).toBe(todayInKualaLumpur());
   expect([real.today(), real.day(1)]).toEqual([day, addCalendarDays(day, 1)]);
  } finally { real.release(); }
  expect(() => real.today()).toThrow('Pin the database HR day');
 });

 it('reads a stored instant as the Kuala Lumpur day PostgreSQL gives it, on both sides of midnight', async () => {
  const day = (await readDatabaseClock()).day;
  expect(await stampedHrDay(sql`select ${`${day}T15:59:59.999Z`}::timestamptz`)).toBe(day);
  expect(await stampedHrDay(sql`select ${`${day}T16:00:00.000Z`}::timestamptz`)).toBe(addCalendarDays(day, 1));
  await expect(stampedHrDay(sql`select now() where false`)).rejects.toThrow('found 0 row(s)');
 });

 it('refuses a case whose own timeout the fence was not sized for', async () => {
  await expect(pinned.pin({task: {name: 'a slow case', timeout: 120_000}})).rejects.toThrow('raise longestCaseMs');
  expect(pinned.hookTimeoutMs).toBe(30_000 + FIXTURE_HOOK_MS + 15_000);
 });
});

afterAll(closeAll);
