/**
 * Board 2f9fa1de, stage 1 — how holiday sets are formed outside the dialog. Real PostgreSQL, real worker ticks.
 *
 *  - The "Load Malaysia public holidays" job (core/holiday-pack-load.ts) gives the state rows of one published holiday
 *    one shared set id, the same on every run (packHolidaySetId), and leaves national rows and one-state holidays
 *    without one. Independent expected sets come from the published 2027 array.
 *  - A row entered by hand is never tied to a loaded set: it keeps its own (or none), and the loaded states of the same
 *    holiday share their set without it.
 *  - A loaded set an administrator renamed is not re-joined by a state loaded again under the published name.
 *  - Migration 10230's backfill (the UPDATE between DISABLE and ENABLE TRIGGER, run here on fixture rows) gives state
 *    rows that share tenant, country, date, name and type one set id per group of more than one state, and leaves
 *    single-state, national, company and Holiday Group rows NULL; it does not mix tenants; the trigger is enabled
 *    again afterwards.
 *  - lib/holiday-sets.ts groups listed rows into one line per set, keeping list order.
 * All names are invented except the published holiday and state names.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { createHoliday, createHolidayGroup, updateHoliday } from '../core/admin';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { BULK_JOB_HANDLERS } from '../core/bulk-job-handlers';
import { multiStatePackHolidays, packHolidaySetId, startHolidayPackLoad } from '../core/holiday-pack-load';
import { groupHolidaySets } from '../lib/holiday-sets';
import { MY_STATE_HOLIDAYS_2027 } from '../localization/my/holidays';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base, ctx: SessionContext;

beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  ctx = { ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] };
});
afterAll(closeAll);

const tick = () => runBulkJobTick(owner.client, { handlers: BULK_JOB_HANDLERS });
async function load() {
  const { jobId } = await startHolidayPackLoad(ctx, { country: 'MY', year: 2027, alsoTickGroupIds: [] });
  for (let i = 0; i < 2000; i++) {
    const [row] = await owner.client<{ state: string; error: string | null }[]>`select state,error from bulk_job where id=${jobId}::uuid`;
    if (['completed', 'failed', 'cancelled'].includes(row.state)) {
      expect(row.state, row.error ?? '').toBe('completed');
      return;
    }
    if (!(await tick())) await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('the holiday load did not finish');
}
const rows2027 = () =>
  owner.db
    .select()
    .from(schema.holiday)
    .where(and(eq(schema.holiday.tenantId, b.tenantId), sql`extract(year from ${schema.holiday.holidayDate}) = 2027`));

/** The published (date, name) pairs listed for more than one state, counted from the array itself. */
const publishedMulti = () => {
  const n = new Map<string, number>();
  for (const h of MY_STATE_HOLIDAYS_2027) n.set(`${h.date}|${h.name}`, (n.get(`${h.date}|${h.name}`) ?? 0) + 1);
  return new Map([...n].filter(([, c]) => c > 1));
};

describe('2f9fa1de: the Malaysia load ties each published multi-state holiday into one set', () => {
  it('the pure helpers agree with the published table and are deterministic', () => {
    const expected = publishedMulti();
    expect(expected.size).toBeGreaterThan(0);
    expect(multiStatePackHolidays('MY', 2027)).toEqual(new Set(expected.keys()));
    const id = packHolidaySetId(b.tenantId, 'MY', '2027-01-01', "New Year's Day");
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(packHolidaySetId(b.tenantId.toUpperCase(), 'MY', '2027-01-01', "New Year's Day")).toBe(id);
    expect(packHolidaySetId(b.tenantId, 'MY', '2027-01-02', "New Year's Day")).not.toBe(id);
  });

  it('state rows of one published holiday share one set id; national and one-state rows have none', async () => {
    await load();
    const rows = await rows2027();
    const expected = publishedMulti();
    for (const r of rows) {
      const key = `${r.holidayDate}|${r.name}`;
      if (r.state !== null && expected.has(key)) expect(r.holidaySetId, key).toBe(packHolidaySetId(b.tenantId, 'MY', r.holidayDate, r.name));
      else expect(r.holidaySetId, `${key} ${r.state ?? 'national'}`).toBeNull();
    }
    // Each multi-state holiday is exactly one set holding every published state.
    for (const [key, count] of expected) {
      const [date, name] = key.split('|');
      expect(rows.filter((r) => r.holidayDate === date && r.name === name && r.state !== null && r.holidaySetId !== null), key).toHaveLength(count);
    }
  });

  it('never ties a hand-entered row into a loaded set', async () => {
    const [key] = [...publishedMulti().keys()];
    const [date, name] = key.split('|');
    const firstState = MY_STATE_HOLIDAYS_2027.find((h) => h.date === date && h.name === name)!.state!;
    const hand = await createHoliday(ctx, { country: 'MY', holidayDate: date, name, states: [firstState] });
    await load();
    const rows = (await rows2027()).filter((r) => r.holidayDate === date && r.name === name && r.state !== null);
    const handRow = rows.find((r) => r.id === hand.id)!;
    expect(handRow.holidaySetId).toBeNull();
    const loaded = rows.filter((r) => r.id !== hand.id);
    expect(loaded.length).toBe(publishedMulti().get(key)! - 1);
    if (loaded.length > 1) expect(new Set(loaded.map((r) => r.holidaySetId))).toEqual(new Set([packHolidaySetId(b.tenantId, 'MY', date, name)]));
  });

  it('a state loaded again does not re-join a set an administrator renamed', async () => {
    await load();
    const [key] = [...publishedMulti().keys()];
    const [date, name] = key.split('|');
    const setRows = (await rows2027()).filter((r) => r.holidayDate === date && r.name === name && r.state !== null);
    const removed = setRows[setRows.length - 1].state!;
    await updateHoliday(ctx, { id: setRows[0].id, name: `${name} (Fictional rename)`, states: setRows.slice(0, -1).map((r) => r.state) });
    await load();
    const back = (await rows2027()).find((r) => r.holidayDate === date && r.state === removed && r.name === name)!;
    expect(back, 'the removed state is loaded again under the published name').toBeTruthy();
    expect(back.holidaySetId).toBeNull();
  });
});

describe('2f9fa1de: migration 10230 backfill', () => {
  const SQL = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '10230_holiday_set.sql'), 'utf8');
  const statements = SQL.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
  // The column and index are already applied by migrateTestDb; replay the data step and its trigger hold only.
  const dataStep = statements.filter((s) => !/ADD COLUMN|CREATE INDEX/.test(s.replace(/--[^\n]*/g, '')));

  it('the file holds exactly the additive DDL, the trigger hold and one backfill', () => {
    expect(statements).toHaveLength(5);
    expect(dataStep).toHaveLength(3);
    expect(dataStep[0]).toMatch(/DISABLE TRIGGER "replacement_holiday_dirty"/);
    expect(dataStep[1]).toMatch(/^WITH sets AS MATERIALIZED/m);
    expect(dataStep[2]).toMatch(/ENABLE TRIGGER "replacement_holiday_dirty"/);
  });

  it('groups state rows of one holiday, leaves everything else NULL and does not mix tenants', async () => {
    const other = await seedBase();
    const g = await createHolidayGroup(ctx, { name: 'Fictional Office', states: ['Selangor'] });
    const base = { country: 'MY', holidayDate: '2026-04-10' };
    const insert = (tenantId: string, v: Partial<typeof schema.holiday.$inferInsert>) =>
      owner.db.insert(schema.holiday).values({ tenantId, ...base, name: 'Fictional Fair', ...v }).returning({ id: schema.holiday.id }).then((r) => r[0].id);
    const fair = [await insert(b.tenantId, { state: 'Sabah' }), await insert(b.tenantId, { state: 'Sarawak' }), await insert(b.tenantId, { state: 'Kedah' })];
    const otherFair = [await insert(other.tenantId, { state: 'Sabah' }), await insert(other.tenantId, { state: 'Johor' })];
    const lone = await insert(b.tenantId, { state: 'Johor', name: 'Fictional Lone Day' });
    const national = await insert(b.tenantId, { state: null, name: 'Fictional Fair' , holidayDate: '2026-04-11' });
    const otherDate = await insert(b.tenantId, { state: 'Perak', holidayDate: '2026-04-12' });
    const companyRow = await insert(b.tenantId, { state: null, companyId: b.companyId, holidayType: 'company' });
    const groupRow = await insert(b.tenantId, { state: null, holidayGroupId: g.id, holidayType: 'company' });
    // Same date and name, other type: its own group of one, so NULL.
    const optionalRow = await insert(b.tenantId, { state: 'Melaka', holidayType: 'optional' });
    await owner.client`update holiday set holiday_set_id = null where tenant_id in (${b.tenantId}::uuid, ${other.tenantId}::uuid)`;

    for (const st of dataStep) await owner.client.unsafe(st);

    const set = async (id: string) =>
      (await owner.client<{ s: string | null }[]>`select holiday_set_id::text as s from holiday where id=${id}::uuid`)[0].s;
    const fairSets = await Promise.all(fair.map(set));
    expect(fairSets[0]).toBeTruthy();
    expect(new Set(fairSets)).toEqual(new Set([fairSets[0]]));
    const otherSets = await Promise.all(otherFair.map(set));
    expect(otherSets[0]).toBeTruthy();
    expect(new Set(otherSets)).toEqual(new Set([otherSets[0]]));
    expect(otherSets[0]).not.toBe(fairSets[0]);
    for (const id of [lone, national, otherDate, companyRow, groupRow, optionalRow]) expect(await set(id), id).toBeNull();
    const [trigger] = await owner.client<{ tgenabled: string }[]>`select tgenabled from pg_trigger where tgname='replacement_holiday_dirty' and tgrelid='holiday'::regclass`;
    expect(trigger.tgenabled).toBe('O');
  });
});

describe('2f9fa1de: groupHolidaySets', () => {
  it('one entry per set in list order, carrying every id and state; NULL is a set of its own row', () => {
    const rows = [
      { id: 'a', holidaySetId: null, state: null, name: 'National' },
      { id: 'b', holidaySetId: 's1', state: 'Kedah', name: 'Harvest' },
      { id: 'c', holidaySetId: null, state: 'Johor', name: 'Lone' },
      { id: 'd', holidaySetId: 's1', state: 'Sabah', name: 'Harvest' },
    ];
    const sets = groupHolidaySets(rows);
    expect(sets.map((s) => [s.name, [...s.ids], [...s.states]])).toEqual([
      ['National', ['a'], []],
      ['Harvest', ['b', 'd'], ['Kedah', 'Sabah']],
      ['Lone', ['c'], ['Johor']],
    ]);
  });
});
