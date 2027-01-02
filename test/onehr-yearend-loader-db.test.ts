import { eq, getTableColumns, getTableName, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as y from '../db/onehr-yearend-schema';
import { adminCtx, closeAll, owner, seedBase } from './harness';
import { appPolicies, expectAdminPolicies, expectLeaderReads } from './support/yearend-policies';
import { openYearend, closeYearend, load, LOADER_WORLD, rowsOf, superCtx, truncateYearend, type WorldRow } from './support/yearend-release-db';

// Year-End loader step 1: migration 12020's Overall tables over real Postgres. Every value here is invented.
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

const RULE = { min_ua: 0, min_be: 1.5, min_me: 2.5, min_ae: 3.5, min_ou: 4.5 };
const ROWS: Record<string, WorldRow> = {
  pm_bg_config: { business_group: 'BG1', mechanism: 'B', variant: 'base' },
  pm_kpi_targets: { id: 1, cycle_id: 1, subject_id: 1, business_group: 'BG1', weightage: 100, method: 'more', rate1: 10, rate2: 20, rate3: 30, rate4: 40, rate5: 50, threshold: 1, target: 2, excellence: 3, multiple: 1 },
  pm_kpi_target_approvers: { kpi_target_id: 1, seq: 1, approver_id: 2 },
  pm_kpi_approvals: { kpi_target_id: 1, seq: 1, action: 'adjust', original_value: 7, adjusted_value: 8 },
  pm_kpi_results: { kpi_target_id: 1, actual_value: 9 },
  pm_kpi_nr: { id: 1, cycle_id: 1, subject_id: 1, kpi_target_id: 1 },
  pm_cycle_bands: { cycle_id: 1, label: 'ME', min_value: 2.5, sort_order: 3 },
  pm_cycle_band_rules: { id: 1, cycle_id: 1, ...RULE },
  pm_cycle_band_rule_depts: { rule_id: 1, cycle_id: 1, business_group: 'BG1', company: 'Co1' },
  pm_cycle_band_rule_people: { rule_id: 1, cycle_id: 1, business_group: 'BG1', company: 'Co1', user_id: 1 },
  pm_rating_bands: { id: 1, label: 'ME', min_value: 2.5, sort_order: 3 },
  pm_band_rules: { id: 1, ...RULE },
  pm_band_rule_depts: { rule_id: 1, business_group: 'BG1', company: 'Co1' },
  pm_split_year: { id: 1, cycle_id: 2, subject_id: 1, mid_cycle_id: 1, weight_mid: 40, weight_ye: 60 },
};
const NAMES = Object.keys(ROWS);
/** What holds or gives a result before release: the super admin's alone. */
const SUPER_ONLY = ['pm_kpi_approvals', 'pm_kpi_results'];
const seed = async (tenantId: string): Promise<void> => { for (const name of NAMES) await load(tenantId, name, [ROWS[name]]); };
const counts = (as: SessionContext): Promise<number[]> => withTenant(as, async (tx) => {
  const out: number[] = [];
  for (const name of NAMES) out.push((await tx.select().from(LOADER_WORLD[name])).length);
  return out;
});
/** The database's own words, under drizzle's wrapper. */
const refused = async (p: Promise<unknown>): Promise<string> => p.then(() => 'accepted', (e: { message: string; cause?: { message: string } }) => e.cause?.message ?? e.message);

describe('the loader tables', () => {
  it('covers the fourteen tables', async () => {
    expect(NAMES.map((n) => getTableName(LOADER_WORLD[n])).length).toBe(14);
    await seed(admin.tenantId);
    expect(await counts(admin)).toEqual(NAMES.map(() => 1));
  });

  it('matches the declarations column for column: name, type and whether it takes NULL', async () => {
    const TYPE: Record<string, string> = { uuid: 'uuid', integer: 'integer', text: 'text', 'double precision': 'double precision', smallint: 'smallint' };
    for (const table of [...Object.values(LOADER_WORLD), y.onehrYePerson]) {
      const got = await owner.db.execute(sql`select column_name as name, data_type as type, is_nullable = 'NO' as required
        from information_schema.columns where table_name = ${getTableName(table)}`) as unknown as { name: string; type: string; required: boolean }[];
      const declared = Object.values(getTableColumns(table)).map((c) => ({ name: c.name, type: TYPE[c.getSQLType()], required: c.notNull || c.generatedIdentity !== undefined }));
      const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
      expect(declared.length).toBeGreaterThan(2);
      expect([...got].sort(byName)).toEqual(declared.sort(byName));
    }
  });

  it("keeps NULL apart from 0 and '', and gives OneHR's defaults", async () => {
    await load(admin.tenantId, 'pm_kpi_targets', [{ id: 1, cycle_id: 1, subject_id: 1, business_group: '', weightage: 0, method: 'less', rate1: 0, multiple: 0 }]);
    const [target] = await rowsOf(admin.tenantId, 'pm_kpi_targets');
    expect(target).toMatchObject({ business_group: '', weightage: 0, bg_pending: 0, rating_line: 0, rate1: 0, rate2: null, multiple: 0, threshold: null });
    await load(admin.tenantId, 'pm_rating_bands', [{ id: 1, label: 'UA', min_value: 0, sort_order: 1 }, { id: 2, business_group: '', label: 'UA', min_value: 0, sort_order: 1 }]);
    expect((await rowsOf(admin.tenantId, 'pm_rating_bands')).map((r) => r.business_group).sort()).toEqual(['', null]);
    await load(admin.tenantId, 'pm_cycle_bands', [{ cycle_id: 1, label: 'UA', min_value: 0, sort_order: 1 }]);
    expect((await rowsOf(admin.tenantId, 'pm_cycle_bands'))[0].business_group).toBe('');
    await load(admin.tenantId, 'pm_kpi_results', [{ kpi_target_id: 1, actual_value: 0 }]);
    expect((await rowsOf(admin.tenantId, 'pm_kpi_results'))[0]).toMatchObject({ actual_value: 0, draft: 0, admin_filled: 0 });
    await load(admin.tenantId, 'users', [{ id: 1, job_title: '' }, { id: 2 }]);
    expect((await rowsOf(admin.tenantId, 'users')).sort((a, b) => Number(a.id) - Number(b.id)).map((r) => r.job_title)).toEqual(['', null]);
  });

  it('keeps one split in force per person and cycle, and refuses what OneHR refuses', async () => {
    const split = (over: WorldRow) => load(admin.tenantId, 'pm_split_year', [{ ...ROWS.pm_split_year, ...over }]);
    await split({ id: 1, removed_at: '2026-01-01 00:00:00' });
    await split({ id: 2 });
    expect(await refused(split({ id: 3 }))).toContain('onehr_ye_split_year_active');
    expect(await refused(split({ id: 4, subject_id: 2, weight_mid: 0 }))).toContain('check constraint');
    expect(await refused(load(admin.tenantId, 'pm_kpi_targets', [{ ...ROWS.pm_kpi_targets, method: '' }]))).toContain('check constraint');
    expect(await refused(load(admin.tenantId, 'pm_bg_config', [{ business_group: 'BG1', mechanism: 'C' }]))).toContain('check constraint');
  });
});

describe('who may read and write', () => {
  it("shows the tenant's admin its rows, and another tenant or a person without rights none", async () => {
    await seed(admin.tenantId);
    expect(await counts(admin)).toEqual(NAMES.map(() => 1));
    expect(await counts(other)).toEqual(NAMES.map(() => 0));
    expect(await counts(employee)).toEqual(NAMES.map(() => 0));
    expect(await counts(hr)).toEqual(NAMES.map((n) => (SUPER_ONLY.includes(n) ? 0 : 1))); // a tenant-wide hr_admin sees no result
    await seed(other.tenantId); // the same keys again: every key is prefixed by the tenant
    expect(await counts(admin)).toEqual(NAMES.map(() => 1));
    expect(await withTenant(admin, (tx) => tx.select().from(y.onehrYeKpiTarget).where(eq(y.onehrYeKpiTarget.tenantId, other.tenantId)))).toEqual([]);
  });

  it('refuses the app role every write but the split year\'s two, the admin included', async () => {
    await seed(admin.tenantId);
    for (const as of [admin, hr, employee, other]) {
      for (const name of NAMES) {
        const t = getTableName(LOADER_WORLD[name]);
        for (const statement of [`insert into ${t} default values`, `update ${t} set tenant_id = tenant_id`, `delete from ${t}`, `truncate ${t}`]) {
          // the split year may be inserted into (17400), and only under the super admin's policies: the next test
          const why = name === 'pm_split_year' && statement.startsWith('insert') ? 'row-level security' : 'permission denied';
          expect(await refused(withTenant(as, (tx) => tx.execute(sql.raw(statement)))), `${as.roles[0]}: ${statement}`).toContain(why);
        }
      }
    }
    expect(await counts(admin)).toEqual(NAMES.map(() => 1));
  });

  it("lets the super admin alone add a split year and take one off, in their own tenant, and change nothing else of it", async () => {
    const add = (as: SessionContext, tenantId = admin.tenantId) => refused(withTenant(as, (tx) => tx.execute(sql`insert into onehr_ye_split_year
      (tenant_id, cycle_id, subject_id, mid_cycle_id, weight_mid, weight_ye) values (${tenantId}, 2, 1, 1, 40, 60)`)));
    const off = (as: SessionContext) => withTenant(as, async (tx) => (await tx.execute(sql`update onehr_ye_split_year set removed_at = '2026-01-01 00:00:00', removed_by = 1 returning id`)).length);
    for (const as of [hr, employee, other]) expect(await add(as), as.roles[0]).toContain('row-level security');
    expect(await add(admin, other.tenantId)).toContain('row-level security');
    expect(await rowsOf(admin.tenantId, 'pm_split_year')).toEqual([]);
    expect(await add(admin)).toBe('accepted');
    for (const as of [hr, employee, other]) expect(await off(as), as.roles[0]).toBe(0);
    for (const column of ['weight_mid = 50', 'subject_id = 2', "remark = 'x'"]) {
      expect(await refused(withTenant(admin, (tx) => tx.execute(sql.raw(`update onehr_ye_split_year set ${column}`)))), column).toContain('permission denied');
    }
    expect(await off(admin)).toBe(1);
    expect((await rowsOf(admin.tenantId, 'pm_split_year')).map((r) => [r.weight_mid, r.weight_ye, r.removed_by])).toEqual([[40, 60, 1]]);
  });

  it('enables RLS on each of the fourteen: one policy that names the tenant and the admin gate on reads and writes, and the named ones beside it', async () => {
    const mine = (await appPolicies()).filter((r) => NAMES.some((n) => getTableName(LOADER_WORLD[n]) === r.table));
    const superOnly = SUPER_ONLY.map((n) => getTableName(LOADER_WORLD[n]));
    expectAdminPolicies(mine, NAMES.map((n) => getTableName(LOADER_WORLD[n])), superOnly);
    expect(mine.filter((r) => !r.policy.endsWith('_admin')).map((r) => r.policy)).toEqual([
      'onehr_ye_kpi_target_leader', 'onehr_ye_split_year_super_insert', 'onehr_ye_split_year_super_update',
    ]);
    expectLeaderReads(mine.filter((r) => r.policy.endsWith('_leader')));
    // the super admin's two writes narrow the admin policy, and open nothing by themselves
    for (const r of mine.filter((x) => x.policy.includes('_super_'))) {
      const insert = r.policy.endsWith('_insert');
      expect(r, r.policy).toMatchObject({ permissive: false, cmd: insert ? 'a' : 'w', roles: ['ai_hr_app'], reads: insert ? null : 'app.onehr_ye_super()', writes: 'app.onehr_ye_super()' });
    }
  });
});
