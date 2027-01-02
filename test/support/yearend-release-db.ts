import { testOwnerRole } from '../helpers/owner-rights-mode';
import { eq, getTableColumns, getTableName, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { withTenant, type SessionContext } from '../../db/client';
import * as y from '../../db/onehr-yearend-schema';
import { createYearendReleaseStore, type YearendReleaseStore } from '../../packs/performance/onehr/yearend-release-store';
import { adminCtx, createAppUser, owner, type Base } from '../harness';

// Year-End over the migrated onehr_ye_* tables (12010 to 12040): a loader that takes OneHR-shaped rows (the oracle worlds' names and columns),
// and the adapter that lets the 5a world replay run over the real store.
export type WorldRow = Record<string, unknown>;

/** 12020's tables behind the overall bands, talent history, 360 and competencies, by OneHR's table names. */
export const LOADER_WORLD: Record<string, PgTable> = {
  pm_bg_config: y.onehrYePmBgConfig, pm_kpi_targets: y.onehrYeKpiTarget, pm_kpi_target_approvers: y.onehrYeKpiTargetApprover,
  pm_kpi_approvals: y.onehrYeKpiApproval, pm_kpi_results: y.onehrYeKpiResult, pm_kpi_nr: y.onehrYeKpiNr, pm_cycle_bands: y.onehrYeCycleBand,
  pm_cycle_band_rules: y.onehrYeCycleBandRule, pm_cycle_band_rule_depts: y.onehrYeCycleBandRuleDept,
  pm_cycle_band_rule_people: y.onehrYeCycleBandRulePerson, pm_rating_bands: y.onehrYeRatingBand, pm_band_rules: y.onehrYeBandRule,
  pm_band_rule_depts: y.onehrYeBandRuleDept, pm_split_year: y.onehrYeSplitYear,
  talent_status_history: y.onehrYeTalentHistory, responses: y.onehrYeResponse, cycle_statements: y.onehrYeCycleStatement,
  tc_assessments: y.onehrYeTcAssessment, tc_assignments: y.onehrYeTcAssignment, tc_scores: y.onehrYeTcScore,
  tc_band_weights: y.onehrYeTcBandWeight,
};
/** OneHR's twin tables (one per axis), which share one table here with an `axis` column. */
const TWIN_AXIS: Record<string, 'pm' | 'pot'> = {
  pm_calibration_sessions: 'pm', calibration_sessions: 'pot', pm_calibration_adjustments: 'pm', calibration_adjustments: 'pot',
  pm_group_locks: 'pm', pot_group_locks: 'pot',
};
/** Loader step 4's tables. */
export const LIVE_WORLD: Record<string, PgTable> = {
  pm_calibration_sessions: y.onehrYeCalibSession, calibration_sessions: y.onehrYeCalibSession,
  pm_calibration_adjustments: y.onehrYeCalibAdjustment, calibration_adjustments: y.onehrYeCalibAdjustment,
  pm_group_locks: y.onehrYeGroupLock, pot_group_locks: y.onehrYeGroupLock,
  talent_box_bu_locks: y.onehrYeBuLock, late_band_pins: y.onehrYeLateBandPin, pm_calibration_groups: y.onehrYePmGroup,
  calib_bu_groups: y.onehrYeCalibBuGroup, calib_bu_group_units: y.onehrYeCalibBuGroupUnit,
  calib_bu_group_people: y.onehrYeCalibBuGroupPerson, calib_bu_group_left: y.onehrYeCalibBuGroupLeft,
  calib_bu_group_out: y.onehrYeCalibBuGroupOut, calib_bu_panels: y.onehrYeCalibBuPanel,
  calib_bu_panel_units: y.onehrYeCalibBuPanelUnit, calib_bu_panel_weights: y.onehrYeCalibBuPanelWeight,
};
const WORLD: Record<string, PgTable> = {
  users: y.onehrYePerson, cycles: y.onehrYeCycle, user_roles: y.onehrYeUserRole, user_role_modules: y.onehrYeUserRoleModule,
  cycle_exclusions: y.onehrYeCycleExclusion, cycle_participants: y.onehrYeCycleParticipant, offline_results: y.onehrYeOfflineResult,
  app_settings: y.onehrYeAppSetting, assignments: y.onehrYeAssignment, buceo_seats: y.onehrYeBuceoSeat, chair_locks: y.onehrYeChairLock,
  report_releases: y.onehrYeReportRelease, result_releases: y.onehrYeResultRelease, talent_releases: y.onehrYeTalentRelease,
  leader_releases: y.onehrYeLeaderRelease, result_pins: y.onehrYeResultPin, rating_records: y.onehrYeRatingRecord,
  pm_calibration_group_members: y.onehrYePmGroupMember, tb_rounds: y.onehrYeTbRound, calib_unit_joins: y.onehrYeCalibUnitJoin,
  activity_log: y.onehrYeActivityLog,
};
const names = (): string => [...new Set([WORLD, LOADER_WORLD, LIVE_WORLD].flatMap((w) => Object.values(w)).map((t) => getTableName(t))), getTableName(y.onehrYeRepinQueue)].join(', ');

/** The tenant-wide super admin, whose role the database holds. `adminCtx` signs in the tenant's hr_admin, who reads no pin. */
export async function superCtx(b: Base): Promise<SessionContext> {
  return { ...adminCtx(b), userId: await createAppUser(b.tenantId, null, 'super_admin'), roles: ['super_admin'] };
}

/** The tables are migrated already. The login is not: the DBA's step (deploy/runner-control/yearend-calc-role.sql) makes it, then attaches it.
 *  A role belongs to the cluster, so parallel test files share it. */
export async function openYearend(): Promise<void> {
  await owner.db.execute(sql.raw(`DO $$ BEGIN CREATE ROLE ai_hr_ye_calc LOGIN PASSWORD '${CALC_TEST_PASSWORD}' NOBYPASSRLS; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$`));
  await owner.db.execute(sql`select app.onehr_ye_calc_attach()`);
  await truncateYearend();
}
/** Leaves the worker's database as the migrations made it: no rows, and no grant or policy of the calculation's login. */
export async function closeYearend(): Promise<void> {
  await truncateYearend();
  await owner.db.execute(sql.raw('DROP OWNED BY ai_hr_ye_calc'));
}
/** What the seat functions of 12030 read, and what 12040 reads besides them. */
export const SEAT_TABLES = ['cycle', 'person', 'buceo_seat', 'pm_group', 'pm_group_member', 'calib_unit_join', 'calib_bu_group', 'calib_bu_group_unit', 'calib_bu_group_person',
  'calib_bu_group_left', 'calib_bu_group_out', 'calib_bu_panel'].map((n) => `onehr_ye_${n}`);
export const RELEASED_TALENT_TABLES = ['user_role', 'user_role_module', 'app_setting', 'talent_release', 'leader_release', 'rating_record', 'result_pin', 'talent_history'].map((n) => `onehr_ye_${n}`);
/** Hands the named tables and functions, and the two core tables they join, to ai_hr_owner, who owns them on an installation. The test's own
 *  connection is a superuser, which would hide a missing grant. Returns what gives them back. */
export async function ownAsInstallation(tables: readonly string[], functions: readonly string[]): Promise<() => Promise<void>> {
  if (testOwnerRole()) return async () => {}; // the whole database belongs to such an owner already
  const run = (text: string) => owner.db.execute(sql.raw(text));
  const all = [...tables.map((t) => `table ${t}`), 'table employment', 'table app_user', ...functions.map((f) => `function ${f}`)];
  const [{ me }] = [...await owner.db.execute<{ me: string }>(sql`select quote_ident(current_user) as me`)];
  await run('grant usage on schema public, app to ai_hr_owner');
  await run('grant execute on function app.current_tenant_id(), app.current_user_id(), app.onehr_own_employment(uuid), app.onehr_admin(uuid), app.onehr_ye_super() to ai_hr_owner');
  for (const o of all) await run(`alter ${o} owner to ai_hr_owner`);
  return async () => { for (const o of all) await run(`alter ${o} owner to ${me}`); };
}
/** The calculation's login on this worker's test database. A made-up password for a throwaway cluster. */
const CALC_TEST_PASSWORD = 'ye_calc_test';
export function calcTestUrl(): string {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.username = 'ai_hr_ye_calc'; url.password = CALC_TEST_PASSWORD;
  return url.toString();
}
export async function truncateYearend(): Promise<void> { await owner.db.execute(sql.raw(`TRUNCATE ${names()} RESTART IDENTITY CASCADE`)); }

/** Insert OneHR-shaped rows (snake_case keys; a column the table doesn't have is dropped). */
export async function load(tenantId: string, name: string, rows: readonly WorldRow[]): Promise<void> {
  const table = WORLD[name] ?? LOADER_WORLD[name] ?? LIVE_WORLD[name];
  if (!table) return;
  const columns = Object.entries(getTableColumns(table));
  for (const source of rows) {
    const axis = TWIN_AXIS[name];
    const row: WorldRow = name === 'users' ? { role: 'user', full_name: `U${source.id}`, ...source } : axis ? { ...source, axis } : source;
    const values: WorldRow = {};
    for (const [key, column] of columns) {
      if (column.name === 'tenant_id') values[key] = tenantId;
      else if (row[column.name] !== undefined) values[key] = column.name === 'job_grade' && row[column.name] !== null ? String(row[column.name]) : row[column.name];
    }
    await owner.db.insert(table).values(values as never);
  }
}

/** A tenant's rows of one table, back in OneHR's column names, without the tenant. */
export async function rowsOf(tenantId: string, name: string): Promise<WorldRow[]> {
  const table = WORLD[name] ?? LOADER_WORLD[name] ?? LIVE_WORLD[name];
  const columns = getTableColumns(table);
  const got = await owner.db.select().from(table).where(eq((columns as Record<string, never>).tenantId, tenantId)) as WorldRow[];
  const axis = TWIN_AXIS[name];
  return got.filter((r) => !axis || r.axis === axis).map((r) => Object.fromEntries(Object.entries(columns).filter(([k]) => k !== 'tenantId').map(([k, c]) => [c.name, r[k]])));
}

/** What the 5a world runner needs to answer from the database instead of its in-memory tables. */
export interface RealReplay {
  /** Forwards to the store of the call that is running. */
  store: YearendReleaseStore;
  seed(tables: Record<string, WorldRow[]>, stubs: Record<string, unknown>, nowUtc: string): Promise<void>;
  /** One call of the case: one transaction as the app role. Writes made before a service error stay, as in the world's fake. */
  call<T>(fn: () => Promise<T>): Promise<T>;
  /** Bring these tables back into the world's, for its dump. */
  read(tables: Record<string, WorldRow[]>, shown: readonly string[]): Promise<void>;
  /** The rating refresh stub's "a record appears" (not a store write: the app never inserts one). */
  createRecord(cycleId: number, subjectId: number, employeeId: string): Promise<void>;
}

/** The account columns (12810) are this app's own, so OneHR's answers have none. A row holds the caller's account, or none where the case seeded it. */
function withoutAccount(row: WorldRow, account: string): WorldRow {
  const { released_by_user = null, user_account = null, ...rest } = row;
  for (const held of [released_by_user, user_account]) if (held !== null && held !== account) throw new Error('a row names an account other than the caller');
  return rest;
}

/** `rawUsers` is the case's own `users`: the world's tables hold job_grade after SQLite's integer affinity, but the column here keeps the stored text. */
export function realReplay(ctx: SessionContext, rawUsers: readonly WorldRow[] = []): RealReplay {
  const tenantId = ctx.tenantId;
  let current: YearendReleaseStore | null = null;
  let stubs: Record<string, unknown> = {};
  let now = '';
  const store = new Proxy({} as YearendReleaseStore, {
    get: (_target, key: keyof YearendReleaseStore) => (...args: unknown[]) => (current![key] as (...a: unknown[]) => unknown)(...args),
  });
  return {
    store,
    async seed(tables, s, nowUtc) {
      stubs = s; now = nowUtc;
      await truncateYearend();
      const own = (r: WorldRow): WorldRow => { const raw = rawUsers.find((u) => u.id === r.id); return raw && 'job_grade' in raw ? { ...r, job_grade: raw.job_grade } : r; };
      for (const [name, rows] of Object.entries(tables)) await load(tenantId, name, name === 'users' ? rows.map(own) : rows);
    },
    async call<T>(fn: () => Promise<T>): Promise<T> {
      const failed: unknown[] = [];
      const out = await withTenant(ctx, async (tx) => {
        current = createYearendReleaseStore(tx, tenantId, {
          now: () => now,
          population: (u) => stubs.pop === undefined || (stubs.pop as unknown[]).includes(u.id),
        });
        try { return await fn(); } catch (e) { failed.push(e); return undefined; } finally { current = null; }
      });
      if (failed.length) throw failed[0];
      return out as T;
    },
    async read(tables, shown) {
      for (const name of shown) tables[name] = (await rowsOf(tenantId, name)).map((r) => withoutAccount(r, ctx.userId));
    },
    async createRecord(cycleId, subjectId, employeeId) {
      await owner.db.insert(y.onehrYeRatingRecord).values({ tenantId, cycleId, subjectId, employeeId }).onConflictDoNothing();
    },
  };
}
