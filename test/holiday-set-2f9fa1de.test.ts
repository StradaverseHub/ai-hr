/**
 * Board 2f9fa1de, stage 1 — System Configuration > Holiday: one holiday for several states, the Holiday Type choices,
 * and "Gazetted Public Holiday". Real PostgreSQL, real row security, the real writers (core/admin.ts) and the real
 * dialog action (app/admin/actions.ts saveHolidayAction).
 *
 *  - Adding a holiday for three states writes three rows (one per state) tied by one set id, one holiday.created each;
 *    the list shows it as ONE line with its three states (lib/holiday-sets.ts).
 *  - Editing the set changes every row in one transaction: a new name/date reaches all of them, a removed state's row
 *    is deleted, an added state's row is created in the same set; deleting removes the whole set.
 *  - National and a state for the same holiday on the same date is refused as a duplicate, both ways and on edit.
 *  - "Gazetted Public Holiday" is the stored tentative flag inverted, and round-trips through the action.
 *  - Optional is no longer offered (create and switching to it are refused), but an existing optional row still counts
 *    as a holiday for an employee and keeps its type on an unrelated edit.
 *  - A Company Holiday with no company or Holiday Group is refused, by the writer and through the action.
 *  - A non-administrator cannot add, edit or remove a set; another tenant's set is invisible and untouchable.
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

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { deleteHolidayAction, saveHolidayAction } from '../app/admin/actions';
import {
  createHoliday,
  createHolidayGroup,
  deleteHoliday,
  DuplicateError,
  listHolidays,
  OFFERED_HOLIDAY_TYPES,
  updateHoliday,
} from '../core/admin';
import { hireEmployee } from '../core/org';
import { originalHolidayDatesFor } from '../core/holidays';
import { groupHolidaySets } from '../lib/holiday-sets';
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

const rowsOf = async (tenantId = b.tenantId) =>
  owner.db.select().from(schema.holiday).where(eq(schema.holiday.tenantId, tenantId)).orderBy(schema.holiday.state);
const eventCount = async (eventType: string) =>
  Number(
    (await owner.client<{ n: string }[]>`select count(*) as n from domain_event where tenant_id=${b.tenantId}::uuid and event_type=${eventType}`)[0].n,
  );
const form = (fields: Record<string, string | string[]>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const one of Array.isArray(v) ? v : [v]) fd.append(k, one);
  return fd;
};
const hire = async () => {
  const e = await hireEmployee(ctx, {
    person: { fullName: 'Fictional Set Person', primaryEmail: `hs-${randomUUID().slice(0, 8)}@fixture.test` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
  return e.employmentId;
};

describe('2f9fa1de: one holiday for several states', () => {
  it('adds one row per state tied by one set id, and the list shows one line', async () => {
    const created = await createHoliday(ctx, {
      country: 'MY',
      holidayDate: '2027-02-11',
      name: 'Fictional Harvest Day',
      states: ['Sabah', 'Sarawak', 'Kedah'],
    });
    const rows = await rowsOf();
    expect(rows.map((r) => r.state).sort()).toEqual(['Kedah', 'Sabah', 'Sarawak']);
    expect(created.ids.sort()).toEqual(rows.map((r) => r.id).sort());
    expect(created.holidaySetId).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(rows.map((r) => r.holidaySetId))).toEqual(new Set([created.holidaySetId]));
    expect(await eventCount('holiday.created')).toBe(3);

    const sets = groupHolidaySets(await listHolidays(ctx, { country: 'MY' }));
    expect(sets).toHaveLength(1);
    expect([...sets[0].states].sort()).toEqual(['Kedah', 'Sabah', 'Sarawak']);
    expect([...sets[0].ids].sort()).toEqual(rows.map((r) => r.id).sort());
  });

  it('a single state or National stays one row with no set id', async () => {
    await createHoliday(ctx, { country: 'MY', holidayDate: '2027-03-01', name: 'Fictional One State', states: ['Johor'] });
    await createHoliday(ctx, { country: 'MY', holidayDate: '2027-03-02', name: 'Fictional National', states: [null] });
    const rows = await rowsOf();
    expect(rows.map((r) => [r.state, r.holidaySetId])).toEqual([
      ['Johor', null],
      [null, null],
    ]);
  });

  it('edits the whole set: new name and date on every row, a state removed and one added', async () => {
    const { id, holidaySetId } = await createHoliday(ctx, {
      country: 'MY',
      holidayDate: '2027-02-11',
      name: 'Fictional Harvest Day',
      states: ['Sabah', 'Sarawak', 'Kedah'],
    });
    await updateHoliday(ctx, { id, name: 'Fictional Harvest Festival', holidayDate: '2027-02-12', states: ['Sabah', 'Johor'] });
    const rows = await rowsOf();
    expect(rows.map((r) => r.state).sort()).toEqual(['Johor', 'Sabah']);
    expect(rows.every((r) => r.name === 'Fictional Harvest Festival' && r.holidayDate === '2027-02-12')).toBe(true);
    expect(new Set(rows.map((r) => r.holidaySetId))).toEqual(new Set([holidaySetId]));
    expect(await eventCount('holiday.deleted')).toBeGreaterThanOrEqual(1);
  });

  it('a National holiday edited into two states becomes a set', async () => {
    const { id } = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-04-01', name: 'Fictional Spread Day' });
    const result = await updateHoliday(ctx, { id, states: ['Perak', 'Pahang'] });
    const rows = await rowsOf();
    expect(rows.map((r) => r.state).sort()).toEqual(['Pahang', 'Perak']);
    expect(result.holidaySetId).toBeTruthy();
    expect(new Set(rows.map((r) => r.holidaySetId))).toEqual(new Set([result.holidaySetId]));
  });

  it('deleting any row of a set removes the whole set, and nothing else', async () => {
    const set = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-02-11', name: 'Fictional Harvest Day', states: ['Sabah', 'Sarawak'] });
    // Another holiday on another date (one row per date and state: the same date and state would be a duplicate).
    const other = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-02-18', name: 'Fictional Other Day', states: ['Sabah'] });
    await deleteHoliday(ctx, { id: set.ids[1] });
    expect((await rowsOf()).map((r) => r.id)).toEqual([other.id]);
    expect(await eventCount('holiday.deleted')).toBe(2);
  });

  it('a state the country pack does not list is refused and writes nothing', async () => {
    await expect(
      createHoliday(ctx, { country: 'MY', holidayDate: '2027-02-11', name: 'Fictional Day', states: ['Sabah', 'Atlantis'] }),
    ).rejects.toThrow();
    expect(await rowsOf()).toHaveLength(0);
  });
});

describe('2f9fa1de: National and a state on the same holiday are a duplicate', () => {
  it('refuses a state holiday when the same holiday is already National on that date', async () => {
    await createHoliday(ctx, { country: 'MY', holidayDate: '2027-05-01', name: 'Fictional Workers Day' });
    await expect(
      createHoliday(ctx, { country: 'MY', holidayDate: '2027-05-01', name: ' fictional workers day ', states: ['Sabah', 'Kedah'] }),
    ).rejects.toBeInstanceOf(DuplicateError);
    expect(await rowsOf()).toHaveLength(1);
  });

  it('refuses National when the same holiday already has states on that date', async () => {
    await createHoliday(ctx, { country: 'MY', holidayDate: '2027-05-01', name: 'Fictional Workers Day', states: ['Sabah'] });
    await expect(
      createHoliday(ctx, { country: 'MY', holidayDate: '2027-05-01', name: 'Fictional Workers Day' }),
    ).rejects.toBeInstanceOf(DuplicateError);
  });

  it('refuses picking National and a state together, and an edit that would overlap', async () => {
    await expect(
      createHoliday(ctx, { country: 'MY', holidayDate: '2027-05-02', name: 'Fictional Both', states: [null, 'Sabah'] }),
    ).rejects.toBeInstanceOf(DuplicateError);
    await createHoliday(ctx, { country: 'MY', holidayDate: '2027-05-03', name: 'Fictional Day', states: ['Johor'] });
    const national = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-05-04', name: 'Fictional Day' });
    await expect(updateHoliday(ctx, { id: national.id, holidayDate: '2027-05-03' })).rejects.toBeInstanceOf(DuplicateError);
  });

  it('a different holiday on the same date is not a duplicate', async () => {
    await createHoliday(ctx, { country: 'MY', holidayDate: '2027-05-01', name: 'Fictional Workers Day' });
    await createHoliday(ctx, { country: 'MY', holidayDate: '2027-05-01', name: 'Fictional Sabah Fair', states: ['Sabah'] });
    expect(await rowsOf()).toHaveLength(2);
  });
});

describe('2f9fa1de: Gazetted Public Holiday is the stored tentative flag inverted', () => {
  it('round-trips through the dialog action, for every row of a set', async () => {
    const added = await saveHolidayAction(
      null,
      form({ name: 'Fictional Gazette Day', holidayDate: '2027-06-01', country: 'MY', holidayType: 'public', statesPosted: '1', states: ['Sabah', 'Sarawak'], gazettedPosted: '1', active: 'on' }),
    );
    expect(added.ok, added.ok ? '' : added.error).toBe(true);
    let rows = await rowsOf();
    expect(rows.map((r) => r.tentative)).toEqual([true, true]); // box left unticked = not gazetted = tentative

    actionCtx = ctx;
    const edited = await saveHolidayAction(
      null,
      form({ id: rows[0].id, name: 'Fictional Gazette Day', holidayDate: '2027-06-01', holidayType: 'public', statesPosted: '1', states: ['Sabah', 'Sarawak'], gazettedPosted: '1', gazetted: 'on', active: 'on' }),
    );
    expect(edited.ok, edited.ok ? '' : edited.error).toBe(true);
    rows = await rowsOf();
    expect(rows.map((r) => r.tentative)).toEqual([false, false]);
  });

  it('a Company Holiday (no box on the form) leaves the flag alone on edit', async () => {
    const g = await createHolidayGroup(ctx, { name: 'Fictional Office', states: ['Selangor'] });
    const { id } = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-06-02', name: 'Fictional Family Day', holidayType: 'company', holidayGroupId: g.id, tentative: true });
    const r = await saveHolidayAction(null, form({ id, name: 'Fictional Family Day', holidayDate: '2027-06-02', holidayType: 'company', active: 'on' }));
    expect(r.ok, r.ok ? '' : r.error).toBe(true);
    expect((await rowsOf()).map((x) => x.tentative)).toEqual([true]);
  });
});

describe('2f9fa1de: Holiday Type choices', () => {
  it('offers Public and Company Holiday only', () => {
    expect([...OFFERED_HOLIDAY_TYPES]).toEqual(['public', 'company']);
  });

  it('refuses a new Optional holiday and switching a holiday to Optional', async () => {
    await expect(
      createHoliday(ctx, { country: 'MY', holidayDate: '2027-07-01', name: 'Fictional Optional', holidayType: 'optional' }),
    ).rejects.toThrow(/no longer offered/);
    const { id } = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-07-02', name: 'Fictional Public' });
    await expect(updateHoliday(ctx, { id, holidayType: 'optional' })).rejects.toThrow(/no longer offered/);
    expect((await rowsOf()).map((r) => r.holidayType)).toEqual(['public']);
  });

  it('an existing Optional row still counts as a holiday and keeps its type on an unrelated edit', async () => {
    const [row] = await owner.db
      .insert(schema.holiday)
      .values({ tenantId: b.tenantId, country: 'MY', state: null, holidayDate: '2027-07-03', name: 'Fictional Old Optional', holidayType: 'optional' })
      .returning({ id: schema.holiday.id });
    const employmentId = await hire();
    const dates = await withTenant(ctx, (tx) => originalHolidayDatesFor(tx, { employmentId, startDate: '2027-07-01', endDate: '2027-07-31' }));
    expect([...dates]).toContain('2027-07-03');
    await updateHoliday(ctx, { id: row.id, name: 'Fictional Old Optional (renamed)', holidayType: 'optional' });
    const [after] = await rowsOf();
    expect([after.name, after.holidayType]).toEqual(['Fictional Old Optional (renamed)', 'optional']);
  });

  it('a Company Holiday must belong to a Holiday Group (owner decision: never to a company)', async () => {
    await expect(
      createHoliday(ctx, { country: 'MY', holidayDate: '2027-08-01', name: 'Fictional Everyone Day', holidayType: 'company' }),
    ).rejects.toThrow(/must belong to a Holiday Group/);
    // A company-scoped row replaces that company's whole calendar for the year, so a new company Company Holiday is refused.
    await expect(
      createHoliday(ctx, { country: 'MY', holidayDate: '2027-08-04', name: 'Fictional Company Day', holidayType: 'company', companyId: b.companyId }),
    ).rejects.toThrow(/must belong to a Holiday Group/);
    const { id } = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-08-02', name: 'Fictional Public' });
    await expect(updateHoliday(ctx, { id, holidayType: 'company' })).rejects.toThrow(/must belong to/);
    // Through the action the refusal is the dialog's message, and nothing is written.
    const r = await saveHolidayAction(null, form({ name: 'Fictional Everyone Day', holidayDate: '2027-08-01', country: 'MY', holidayType: 'company', active: 'on' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/must belong to/);
    expect(await rowsOf()).toHaveLength(1);
  });

  it('a Company Holiday for a Holiday Group is accepted through the action', async () => {
    const g = await createHolidayGroup(ctx, { name: 'Fictional Office', states: ['Selangor'] });
    const r = await saveHolidayAction(
      null,
      form({ name: 'Fictional Family Day', holidayDate: '2027-08-03', country: 'MY', holidayType: 'company', scopeOwner: `group:${g.id}`, active: 'on' }),
    );
    expect(r.ok, r.ok ? '' : r.error).toBe(true);
    const [row] = await rowsOf();
    expect([row.holidayType, row.holidayGroupId, row.state, row.companyId]).toEqual(['company', g.id, null, null]);
  });
});

describe('2f9fa1de: who may change a set', () => {
  it('a non-administrator cannot add, edit or remove a set', async () => {
    const employee: SessionContext = { tenantId: b.tenantId, userId: b.adminUserId, roles: ['employee'] };
    await expect(
      createHoliday(employee, { country: 'MY', holidayDate: '2027-09-01', name: 'Fictional Sneaky', states: ['Sabah', 'Kedah'] }),
    ).rejects.toThrow(/Only an HR administrator/);
    const set = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-09-02', name: 'Fictional Set', states: ['Sabah', 'Kedah'] });
    // Non-vacuous: the set exists before each attempt.
    expect((await rowsOf()).map((r) => [r.name, r.state])).toEqual([
      ['Fictional Set', 'Kedah'],
      ['Fictional Set', 'Sabah'],
    ]);
    await expect(updateHoliday(employee, { id: set.id, name: 'Fictional Changed' })).rejects.toThrow(/Only an HR administrator/);
    // Row security on holiday checks is_admin() only on written rows (0006), not on deleted ones: the writer's own check
    // is what refuses this. Before 2f9fa1de stage 1 fix-up a non-administrator's delete removed the rows.
    await expect(deleteHoliday(employee, { id: set.id })).rejects.toThrow(/Only an HR administrator/);
    expect((await rowsOf()).map((r) => [r.name, r.state])).toEqual([
      ['Fictional Set', 'Kedah'],
      ['Fictional Set', 'Sabah'],
    ]);
    expect(await eventCount('holiday.deleted')).toBe(0);
  });

  it('the Remove action refuses a non-administrator before any delete', async () => {
    const set = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-09-03', name: 'Fictional Set', states: ['Sabah', 'Kedah'] });
    const { requireAdmin } = await import('../lib/authz');
    vi.mocked(requireAdmin).mockRejectedValueOnce(new Error('NEXT_REDIRECT:/'));
    await expect(deleteHolidayAction(form({ id: set.id }))).rejects.toThrow(/NEXT_REDIRECT/);
    expect(await rowsOf()).toHaveLength(2);
  });

  it('another tenant cannot see, edit or remove the set', async () => {
    const set = await createHoliday(ctx, { country: 'MY', holidayDate: '2027-09-02', name: 'Fictional Set', states: ['Sabah', 'Kedah'] });
    const other = await seedBase();
    const otherCtx = adminCtx(other);
    expect(await listHolidays(otherCtx, { country: 'MY' })).toHaveLength(0);
    await expect(updateHoliday(otherCtx, { id: set.id, name: 'Fictional Changed' })).rejects.toThrow(/not found/i);
    await deleteHoliday(otherCtx, { id: set.id }).catch(() => undefined);
    expect((await rowsOf()).map((r) => r.name)).toEqual(['Fictional Set', 'Fictional Set']);
  });
});
