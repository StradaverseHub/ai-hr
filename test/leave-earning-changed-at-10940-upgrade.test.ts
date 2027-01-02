/** Board 54667f1a — migration 10940 (when a leave type's earning method was chosen) over a POPULATED database. A scratch
 * database is brought to the migration before 10940, filled with leave types and their ledger, and then upgraded with the
 * ordinary migrator. It proves:
 *  - every leave type that exists has no recorded change, so an earned method stored on one that is not the Annual Leave stays not
 *    in use, and Annual Leave goes on earning;
 *  - every other column, every rule version and every ledger row is as it was;
 *  - what the web version before this one writes still works and records nothing;
 *  - a second run of the migrator changes nothing.
 * Fictional rows only; hosted only. */
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { expect, it } from 'vitest';
import { createDb, type SessionContext, type Tx } from '../db/client';
import { earningNotInUse, earnsOverYear, type LeaveEarningRow } from '../lib/leave-earning';
import { changedBy10950, minimumAfter10950 } from './helpers/leave-minimum-10950';
import { tickedBy11220 } from './helpers/leave-replaces-annual-11220';

const TAG = '10940_leave_earning_changed_at';
type Row = Record<string, unknown>;

/** The code, its role, its stored method, and whether its days arrive over the year after the upgrade. */
const TYPES: { code: string; role: string | null; method: string | null; archived?: boolean; earns: boolean; notInUse: boolean }[] = [
  { code: 'ANNUAL', role: null, method: 'earned_monthly', earns: true, notInUse: false },
  { code: 'AL', role: 'annual', method: 'earned_daily', earns: true, notInUse: false },
  { code: 'STUDY', role: null, method: 'earned_monthly', earns: false, notInUse: true },
  { code: 'STUDY_OLD', role: null, method: 'earned_yearly_end', archived: true, earns: false, notInUse: true },
  { code: 'SICK', role: 'sick', method: 'earned_daily', earns: false, notInUse: true },
  { code: 'MARRIAGE', role: 'marriage', method: 'grant_on_hire_prorated', earns: false, notInUse: false },
  { code: 'UNSET', role: null, method: null, earns: false, notInUse: false },
];
const facts = (r: Row): LeaveEarningRow => ({
  role: r.role as string | null, code: r.code as string, yearCycleOverride: r.year_cycle_override as string | null, entitlementType: r.entitlement_type as string,
  followReplacementCredit: r.follow_replacement_credit as boolean, balanceSourceTypeId: r.balance_source_type_id as string | null,
  accrualMethod: r.accrual_method as string | null, earningChangedAt: r.earning_changed_at === null ? null : new Date(r.earning_changed_at as string),
});

it('records no change for any leave type that exists, and changes nothing else', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_earning_changed_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre10940-'));
  const journal = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] };
  const start = journal.entries.findIndex((entry) => entry.tag === TAG);
  expect(start).toBeGreaterThan(0);
  mkdirSync(join(before, 'meta'));
  writeFileSync(join(before, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, start) }));
  for (const entry of journal.entries.slice(0, start)) copyFileSync(join('db/migrations', entry.tag + '.sql'), join(before, entry.tag + '.sql'));
  let target: ReturnType<typeof createDb> | undefined;
  try {
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    target = createDb(destinationUrl.toString(), { max: 1 });
    const db = target;
    await migrate(db.db, { migrationsFolder: before });
    const column = async () => (await db.client`select data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'leave_type' and column_name = 'earning_changed_at'`).map((r) => ({ ...r }));
    expect(await column()).toEqual([]);

    const tenant = randomUUID(), company = randomUUID(), hr = randomUUID(), worker = randomUUID(), user = randomUUID();
    await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, 'Fictional Group')`;
    await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
    for (const [id, label] of [[hr, 'Fictional Officer'], [worker, 'Fictional Worker']])
      await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${id}::uuid, ${tenant}::uuid, ${label}, ${`${randomUUID()}@fixture.test`})`;
    await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${user}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${hr}::uuid)`;
    await db.client`insert into role_assignment (tenant_id, app_user_id, role) values (${tenant}::uuid, ${user}::uuid, 'hr_admin')`;
    const [{ id: employment }] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${worker}::uuid, '2024-01-01', 'FX-1') returning id`;
    const ids = new Map<string, string>();
    for (const t of TYPES) {
      const id = randomUUID(); ids.set(t.code, id);
      await db.client`insert into leave_type ${db.client({ id, tenant_id: tenant, code: t.code, name: `Fictional ${t.code} Leave`, role: t.role, accrual_method: t.method, archived_at: t.archived ? '2026-01-05T00:00:00Z' : null })}`;
      await db.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on) values (${tenant}::uuid, ${employment}::uuid, ${id}::uuid, 'accrual', 1.5, '2026-01-01')`;
    }
    // 11070 (board a90db304), in the same run, adds the ledger's generation_run_id; its own upgrade test reads that column.
    // 11170 (board 80f9d462), in the same run too, adds employment.end_recorded_at; its own upgrade test reads that column.
    const all = async (relation: string) => (await db.client.unsafe(`select to_jsonb(t) - 'generation_run_id' - 'end_recorded_at' as value from public.${relation} t order by id`)).map((r) => r.value as Row);
    const kept = async () => ({ ledger: await all('leave_ledger'), companies: await all('company'), employments: await all('employment') });
    const old = await kept(), oldTypes = new Map((await all('leave_type')).map((r) => [r.id as string, r]));

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    expect(await column()).toEqual([{ data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null }]);
    const now = new Map((await all('leave_type')).map((r) => [r.id as string, r]));
    expect(now.size).toBe(oldTypes.size);
    for (const t of TYPES) {
      const is = now.get(ids.get(t.code)!)!, was = oldTypes.get(ids.get(t.code)!)!;
      expect(is.earning_changed_at, t.code).toBeNull();
      // The rule version included: 10940 writes no row. 10950 (the second part of 54667f1a), in the same run, gives each type the
      // minimum days per application that stands for its durations, which moves the rule version once. 11220 (a57a182b), in the
      // same run too, ticks the sick one, which moves it once more.
      expect(changedBy10950(was), t.code).toBe(true);
      expect(Object.fromEntries(Object.keys(was).map((key) => [key, is[key]])), t.code).toEqual({ ...was, min_days_per_application: minimumAfter10950(was), rule_version: Number(was.rule_version) + 1 + (tickedBy11220(was) ? 1 : 0) });
      expect({ earns: earnsOverYear(facts(is)), notInUse: earningNotInUse(facts(is)) }, t.code).toEqual({ earns: t.earns, notInUse: t.notInUse });
    }
    expect(await kept()).toEqual(old);

    // The web version before this one, in its own session and database role, saves and creates leave types without the column.
    const session = { tenantId: tenant, userId: user, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] } as unknown as SessionContext;
    const asApp = <T,>(work: (tx: Tx) => Promise<T>) => db.withTenant(session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
    const [created] = await asApp((tx) => tx.execute<{ earning_changed_at: string | null }>(sql`insert into leave_type (tenant_id, code, name, accrual_method) values (${tenant}::uuid, 'NEW_FROM_BEFORE', 'Fictional New Leave', 'grant_on_hire_prorated') returning earning_changed_at`));
    expect(created.earning_changed_at).toBeNull();
    const [saved] = await asApp((tx) => tx.execute<{ earning_changed_at: string | null }>(sql`update leave_type set name = 'Fictional Renamed Leave' where id = ${ids.get('STUDY')!}::uuid returning earning_changed_at`));
    expect(saved.earning_changed_at).toBeNull();
    // This version writes it as the same role.
    const [chosen] = await asApp((tx) => tx.execute<{ chosen: boolean }>(sql`update leave_type set earning_changed_at = now() where id = ${ids.get('STUDY')!}::uuid returning earning_changed_at is not null as chosen`));
    expect(chosen.chosen).toBe(true);

    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger(), after = await all('leave_type');
    expect(applied).toHaveLength(journal.entries.length);
    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect(await ledger()).toEqual(applied);
    expect(await all('leave_type')).toEqual(after);
  } finally {
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(before, { recursive: true, force: true });
  }
}, 420_000);
