/**
 * Board 66b9acc6, stage 3 — System Configuration > Holidays: National is "every state ticked", and nothing ticked is
 * refused. Real PostgreSQL, real row security, the real writers (core/admin.ts createHoliday / updateHoliday) and the
 * real dialog action (app/admin/actions.ts saveHolidayAction).
 *
 *  - Every state and federal territory of the Malaysia pack ticked writes ONE National row (state NULL, no set id),
 *    not one row per state — on create, and when an edit ticks the last missing state.
 *  - All but one ticked writes one row per state in one set, as before.
 *  - Nothing ticked (`states: []`) is refused by the writers and by the action, and nothing is written or changed.
 *  - The action's `statesNational` marker (what the dialog posts for Select all (National), or for a country with no
 *    states) is one National row.
 *  - A country whose pack has no states stays National only.
 *  - A non-administrator is still refused.
 * All names are invented except the Malaysian state names.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let actionCtx: import('../db/client').SessionContext | null = null;
vi.mock('../lib/session', () => ({ getSession: vi.fn(async () => actionCtx) }));
vi.mock('../lib/authz', () => ({ requireAdmin: vi.fn(async () => actionCtx) }));
vi.mock('next/navigation', () => ({
  redirect: (p: string): never => {
    throw new Error(`NEXT_REDIRECT:${p}`);
  },
  notFound: vi.fn(() => undefined),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (k: string) => k }));

import { eq } from 'drizzle-orm';
import { type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { saveHolidayAction } from '../app/admin/actions';
import { createHoliday, HOLIDAY_STATES_REQUIRED_MESSAGE, updateHoliday } from '../core/admin';
import { MY_STATES } from '../localization/my/holidays';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base, ctx: SessionContext;

beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  ctx = adminCtx(b);
  actionCtx = ctx;
});
afterAll(closeAll);

const rowsOf = async () =>
  owner.db
    .select()
    .from(schema.holiday)
    .where(eq(schema.holiday.tenantId, b.tenantId))
    .orderBy(schema.holiday.holidayDate, schema.holiday.state);
const form = (fields: Record<string, string | string[]>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const one of Array.isArray(v) ? v : [v]) fd.append(k, one);
  return fd;
};
const ALL = [...MY_STATES];
const ALL_BUT_SABAH = ALL.filter((s) => s !== 'Sabah');

describe('66b9acc6 stage 3 — every state ticked is National; nothing ticked is refused', () => {
  it('the Malaysia pack lists the 16 states and federal territories this rule is about', () => {
    expect(ALL).toHaveLength(16);
  });

  it('all 16 ticked writes ONE National row, not 16 state rows', async () => {
    const created = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-08-31', name: 'Fictional Merdeka', states: ALL });
    const rows = await rowsOf();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: created.id, state: null, holidaySetId: null, name: 'Fictional Merdeka' });
  });

  it('all 16 plus an unknown label is refused, not quietly made National', async () => {
    await expect(
      createHoliday(ctx, { country: 'MY', holidayDate: '2027-08-30', name: 'Fictional Atlantis', states: [...ALL, 'Atlantis'] }),
    ).rejects.toThrow(/Unknown state/);
    expect(await rowsOf()).toHaveLength(0);
  });

  it('15 ticked writes 15 state rows in one set', async () => {
    const created = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-09-01', name: 'Fictional Most States', states: ALL_BUT_SABAH });
    const rows = await rowsOf();
    expect(rows).toHaveLength(15);
    expect(new Set(rows.map((r) => r.holidaySetId))).toEqual(new Set([created.holidaySetId]));
    expect(created.holidaySetId).toBeTruthy();
    expect(rows.map((r) => r.state).sort()).toEqual([...ALL_BUT_SABAH].sort());
  });

  it('ticking the last missing state on an edit turns the set into one National row', async () => {
    const set = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-09-02', name: 'Fictional Spread Day', states: ALL_BUT_SABAH });
    await updateHoliday(ctx, { id: set.id, states: ALL });
    const rows = await rowsOf();
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBeNull();
    // The edited row keeps its identity (a National ↔ state move keeps the row, as before).
    expect(rows[0].id).toBe(set.id);
  });

  it('nothing ticked is refused on create and on edit, and nothing is written or changed', async () => {
    await expect(
      createHoliday(ctx, { country: 'MY', holidayDate: '2027-09-03', name: 'Fictional Empty', states: [] }),
    ).rejects.toThrow(HOLIDAY_STATES_REQUIRED_MESSAGE);
    expect(await rowsOf()).toHaveLength(0);

    const one = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-09-04', name: 'Fictional Johor Day', states: ['Johor'] });
    await expect(updateHoliday(ctx, { id: one.id, states: [] })).rejects.toThrow(HOLIDAY_STATES_REQUIRED_MESSAGE);
    const rows = await rowsOf();
    expect(rows.map((r) => [r.id, r.state])).toEqual([[one.id, 'Johor']]);
    expect(HOLIDAY_STATES_REQUIRED_MESSAGE).toBe('Choose at least one state, or Select all for a National holiday.');
  });

  it('the action refuses the marker with no state and no National, before any write', async () => {
    const result = await saveHolidayAction(
      null,
      form({ name: 'Fictional Blank', holidayDate: '2027-09-05', country: 'MY', holidayType: 'public', statesPosted: '1', gazettedPosted: '1', gazetted: 'on', active: 'on' }),
    );
    expect(result).toEqual({ ok: false, error: 'statesRequired' });
    expect(await rowsOf()).toHaveLength(0);
  });

  it("the action's statesNational marker writes one National row, and re-saves a state set as National", async () => {
    const added = await saveHolidayAction(
      null,
      form({ name: 'Fictional Unity Day', holidayDate: '2027-09-16', country: 'MY', holidayType: 'public', statesPosted: '1', statesNational: '1', gazettedPosted: '1', gazetted: 'on', active: 'on' }),
    );
    expect(added.ok).toBe(true);
    let rows = await rowsOf();
    expect(rows.map((r) => [r.name, r.state])).toEqual([['Fictional Unity Day', null]]);

    const set = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-10-01', name: 'Fictional Old Set', states: ['Kedah', 'Perlis'] });
    const edited = await saveHolidayAction(
      null,
      form({ id: set.id, name: 'Fictional Old Set', holidayDate: '2027-10-01', holidayType: 'public', statesPosted: '1', statesNational: '1', gazettedPosted: '1', gazetted: 'on', active: 'on' }),
    );
    expect(edited.ok).toBe(true);
    rows = await rowsOf();
    expect(rows.filter((r) => r.name === 'Fictional Old Set').map((r) => r.state)).toEqual([null]);
  });

  it('a country whose pack has no states stays National only', async () => {
    await createHoliday(ctx, { country: 'SG', holidayDate: '2027-08-09', name: 'Fictional SG Day', states: [null] });
    const rows = await rowsOf();
    expect(rows.map((r) => [r.country, r.state])).toEqual([['SG', null]]);
    await expect(
      createHoliday(ctx, { country: 'SG', holidayDate: '2027-08-10', name: 'Fictional SG Empty', states: [] }),
    ).rejects.toThrow(HOLIDAY_STATES_REQUIRED_MESSAGE);
  });

  it('a non-administrator is still refused', async () => {
    const employee: SessionContext = { tenantId: b.tenantId, userId: b.adminUserId, roles: ['employee'] };
    await expect(
      createHoliday(employee, { country: 'MY', holidayDate: '2027-11-01', name: 'Fictional Sneaky', states: ALL }),
    ).rejects.toThrow(/Only an HR administrator/);
    expect(await rowsOf()).toHaveLength(0);
  });
});
