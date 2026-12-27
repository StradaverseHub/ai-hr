import { getTableColumns, getTableName, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as y from '../db/onehr-yearend-schema';
import { adminCtx, closeAll, owner, seedBase } from './harness';
import { openYearend, closeYearend, LIVE_WORLD, load, rowsOf, superCtx, truncateYearend, type WorldRow } from './support/yearend-release-db';

// Year-End loader step 4: migration 10730's Set 2 tables (the rows behind LiveRows) over real Postgres. Every value here is invented.
let admin: SessionContext; let hr: SessionContext; let other: SessionContext; let employee: SessionContext;

beforeAll(async () => {
  await openYearend();
  const base = await seedBase();
  admin = await superCtx(base);
  hr = adminCtx(base);
  other = await superCtx(await seedBase());
  employee = { ...admin, userId: '00000000-0000-4000-8000-000000000001', roles: ['hr_admin'] }; // a claimed role, no assignment in the database
});
beforeEach(truncateYearend);
afterAll(async () => { await closeYearend(); await closeAll(); });

const UNIT = { business_group: 'BG1', company: 'Co1' };
const ROWS: Record<string, WorldRow> = {
  pm_calibration_sessions: { id: 1, cycle_id: 1, tier: 'buceo', scope_key: 'S1' },
  pm_calibration_adjustments: { id: 1, session_id: 1, subject_id: 1, adjusted_band: 'ME' },
  pm_group_locks: { id: 1, cycle_id: 1, group_id: 1, subject_id: 1 },
  talent_box_bu_locks: { id: 1, period_id: 1, cycle_id: 1, ...UNIT },
  late_band_pins: { id: 1, cycle_id: 1, subject_id: 1, axis: 'pm', band: 'ME' },
  pm_calibration_groups: { id: 1, calibrator_id: 1 },
  calib_bu_groups: { id: 1, ...UNIT, name: 'N1', calibrator_id: 1 },
  calib_bu_group_units: { group_id: 1, ...UNIT, department: 'D1' },
  calib_bu_group_people: { group_id: 1, business_group: 'BG1', user_id: 1 },
  calib_bu_group_left: { group_id: 1, ...UNIT },
  calib_bu_group_out: { group_id: 1, business_group: 'BG1', user_id: 1 },
  calib_bu_panels: { id: 1, ...UNIT, name: 'P1' },
  calib_bu_panel_units: { panel_id: 1, ...UNIT },
  calib_bu_panel_weights: { panel_id: 1, combo: 'C1', group_id: 1, weight: 60 },
};
const NAMES = Object.keys(ROWS);
/** What holds or gives a result before release: the super admin's alone. */
const SUPER_ONLY = ['pm_calibration_sessions', 'pm_calibration_adjustments', 'late_band_pins'];
/** OneHR's Talent Box twin of each axis table. */
const POT: Record<string, string> = { pm_calibration_sessions: 'calibration_sessions', pm_calibration_adjustments: 'calibration_adjustments', pm_group_locks: 'pot_group_locks' };
const TABLES = NAMES.map((n) => getTableName(LIVE_WORLD[n]));
const seed = async (tenantId: string): Promise<void> => { for (const name of NAMES) await load(tenantId, name, [ROWS[name]]); };
const counts = (as: SessionContext): Promise<number[]> => withTenant(as, async (tx) => {
  const out: number[] = [];
  for (const name of NAMES) out.push((await tx.select().from(LIVE_WORLD[name])).length);
  return out;
});
/** The database's own words, under drizzle's wrapper. */
const refused = async (p: Promise<unknown>): Promise<string> => p.then(() => 'accepted', (e: { message: string; cause?: { message: string } }) => e.cause?.message ?? e.message);

describe('the Set 2 tables', () => {
  it('has the fourteen tables of the map', async () => {
    expect(TABLES.length).toBe(14);
    expect(Object.keys(LIVE_WORLD).sort()).toEqual([...NAMES, ...Object.values(POT)].sort());
    await seed(admin.tenantId);
    expect(await counts(admin)).toEqual(NAMES.map(() => 1));
  });

  it('matches the declarations column for column: name, type and whether it takes NULL', async () => {
    const TYPE: Record<string, string> = { uuid: 'uuid', integer: 'integer', text: 'text', smallint: 'smallint', 'double precision': 'double precision' };
    for (const table of [...new Set(Object.values(LIVE_WORLD)), y.onehrYePerson, y.onehrYeChairLock]) {
      const got = await owner.db.execute(sql`select column_name as name, data_type as type, is_nullable = 'NO' as required
        from information_schema.columns where table_name = ${getTableName(table)}`) as unknown as { name: string; type: string; required: boolean }[];
      const declared = Object.values(getTableColumns(table)).map((c) => ({ name: c.name, type: TYPE[c.getSQLType()], required: c.notNull || c.generatedIdentity !== undefined }));
      const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
      expect(declared.length).toBeGreaterThan(2);
      expect([...got].sort(byName)).toEqual(declared.sort(byName));
    }
  });

  it("gives OneHR's defaults and keeps NULL where OneHR leaves a value out", async () => {
    await seed(admin.tenantId);
    const one = async (name: string) => (await rowsOf(admin.tenantId, name))[0];
    expect(await one('pm_calibration_sessions')).toMatchObject({ locked_at: null, locked_by: null });
    expect(await one('pm_calibration_adjustments')).toMatchObject({ justification: null, gp_set: null });
    for (const name of ['pm_group_locks', 'talent_box_bu_locks']) expect(String((await one(name)).locked_at)).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    expect(await one('calib_bu_groups')).toMatchObject({ active: 1, panel_id: null });
    expect(await one('calib_bu_panels')).toMatchObject({ active: 1, tag: 'CG' });
  });

  it('keeps the two axes apart, and refuses the second row OneHR refuses', async () => {
    await seed(admin.tenantId);
    for (const [name, pot] of Object.entries(POT)) {
      await load(admin.tenantId, pot, [ROWS[name]]); // the same OneHR id and keys in the twin table
      expect((await rowsOf(admin.tenantId, name)).map((r) => r.axis)).toEqual(['pm']);
      expect((await rowsOf(admin.tenantId, pot)).map((r) => r.axis)).toEqual(['pot']);
      expect(await refused(load(admin.tenantId, name, [{ ...ROWS[name], id: 2 }]))).toContain('unique constraint');
      const table = LIVE_WORLD[name];
      const [held] = await owner.db.select().from(table);
      expect(await refused(owner.db.insert(table).values({ ...held, id: 3, subjectId: 2, scopeKey: 'S2', axis: 'x' } as never))).toContain('check constraint');
    }
    expect(await refused(load(admin.tenantId, 'pm_calibration_sessions', [{ ...ROWS.pm_calibration_sessions, id: 4, scope_key: 'S3', tier: 'x' }]))).toContain('check constraint');
    expect(await refused(load(admin.tenantId, 'late_band_pins', [{ ...ROWS.late_band_pins, id: 2, axis: 'x' }]))).toContain('check constraint');
    for (const name of ['talent_box_bu_locks', 'late_band_pins']) expect(await refused(load(admin.tenantId, name, [{ ...ROWS[name], id: 2 }]))).toContain('unique constraint');
    for (const name of ['calib_bu_group_units', 'calib_bu_group_people', 'calib_bu_group_left', 'calib_bu_group_out', 'calib_bu_panel_units', 'calib_bu_panel_weights']) {
      expect(await refused(load(admin.tenantId, name, [ROWS[name]]))).toContain('unique constraint');
    }
  });
});

describe('who may read and write Set 2', () => {
  it("shows the tenant's admin its rows, and another tenant or a person without rights none", async () => {
    await seed(admin.tenantId);
    expect(await counts(admin)).toEqual(NAMES.map(() => 1));
    expect(await counts(other)).toEqual(NAMES.map(() => 0));
    expect(await counts(employee)).toEqual(NAMES.map(() => 0));
    expect(await counts(hr)).toEqual(NAMES.map((n) => (SUPER_ONLY.includes(n) ? 0 : 1))); // a tenant-wide hr_admin sees no result
    await seed(other.tenantId); // the same keys again: every key is prefixed by the tenant
    expect(await counts(admin)).toEqual(NAMES.map(() => 1));
  });

  it('refuses the app role every write, the admin included', async () => {
    await seed(admin.tenantId);
    for (const as of [admin, hr, employee, other]) {
      for (const t of TABLES) {
        for (const statement of [`insert into ${t} default values`, `update ${t} set tenant_id = tenant_id`, `delete from ${t}`, `truncate ${t}`]) {
          expect(await refused(withTenant(as, (tx) => tx.execute(sql.raw(statement))))).toContain('permission denied');
        }
      }
    }
    expect(await counts(admin)).toEqual(NAMES.map(() => 1));
  });

  it('enables RLS on each of the fourteen, one policy that names the tenant and the admin gate on reads and writes', async () => {
    const got = await owner.db.execute(sql`select c.relname as name, c.relrowsecurity as enabled,
      p.polname as policy, pg_get_expr(p.polqual, c.oid) as reads, pg_get_expr(p.polwithcheck, c.oid) as writes
      from pg_class c join pg_policy p on p.polrelid = c.oid where c.relname like 'onehr\_ye\_%' and not 'ai_hr_ye_calc'::regrole = any(p.polroles)`) as unknown as { name: string; enabled: boolean; policy: string; reads: string; writes: string }[];
    const mine = got.filter((r) => TABLES.includes(r.name));
    expect(mine.map((r) => r.name).sort()).toEqual([...TABLES].sort());
    const superOnly = SUPER_ONLY.map((n) => getTableName(LIVE_WORLD[n]));
    for (const r of mine) {
      const gate = superOnly.includes(r.name) ? 'onehr_ye_super' : 'onehr_admin';
      expect(r.enabled).toBe(true);
      for (const predicate of [r.reads, r.writes]) { expect(predicate).toContain('current_tenant_id'); expect(predicate).toContain(gate); }
    }
  });
});
