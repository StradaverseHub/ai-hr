/** Board 470dbc9d — migration 11160 over a POPULATED database. A scratch database is brought to the migration before 11160, filled with
 * Generate Entitlement runs and their lines of two groups of companies, and then upgraded with the ordinary migrator. It proves:
 *  - every run and every line keeps every value it had, and no line is given a reason it did not store;
 *  - a run may be made for the entitlement tables, for filters or for employees picked one by one, and for nothing else;
 *  - what stands behind a reason is an object or nothing;
 *  - what the web version before this one writes still works, and each group of companies still sees its own rows only;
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

const TAG = '11160_leave_generation_tables_run';

it('keeps every stored run and line, and lets a run be made for the entitlement tables', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_tables_run_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre11160-'));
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
    const column = async () => (await db.client`select data_type, is_nullable, column_default from information_schema.columns where table_name = 'leave_generation_run_item' and column_name = 'reason_detail'`).map((r) => ({ ...r }));
    expect(await column()).toEqual([]);

    const groups: { session: SessionContext; employment: string; leaveType: string }[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), company = randomUUID(), hr = randomUUID(), user = randomUUID(), worker = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${hr}::uuid, ${tenant}::uuid, 'Fictional Officer', ${`${randomUUID()}@fixture.test`}), (${worker}::uuid, ${tenant}::uuid, 'Fictional Worker', ${`${randomUUID()}@fixture.test`})`;
      await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${user}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${hr}::uuid)`;
      await db.client`insert into role_assignment (tenant_id, app_user_id, role) values (${tenant}::uuid, ${user}::uuid, 'hr_admin')`;
      const [employment] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${worker}::uuid, '2024-01-01', 'FX-1') returning id`;
      const [type] = await db.client<{ id: string }[]>`insert into leave_type (tenant_id, code, name, paid) values (${tenant}::uuid, 'ANNUAL', 'Annual Leave', true) returning id`;
      for (const [mode, outcome] of [['criteria', 'granted'], ['individual', 'no_entitlement'], ['criteria', 'no_entitlement']] as const) {
        const [run] = await db.client<{ id: string }[]>`insert into leave_generation_run (tenant_id, actor_user_id, leave_year, leave_type_ids, target_mode, criteria, employment_ids, employees_selected, employees_passed)
          values (${tenant}::uuid, ${user}::uuid, 2026, ${`["${type.id}"]`}::text::jsonb, ${mode}, '{}'::jsonb, ${mode === 'individual' ? `["${employment.id}"]` : '[]'}::text::jsonb, 1, 1) returning id`;
        await db.client`insert into leave_generation_run_item (tenant_id, run_id, employment_id, leave_type_id, outcome, days) values (${tenant}::uuid, ${run.id}::uuid, ${employment.id}::uuid, ${type.id}::uuid, ${outcome}, ${outcome === 'granted' ? 12 : 0})`;
      }
      groups.push({ session: { tenantId: tenant, userId: user, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] } as unknown as SessionContext, employment: employment.id, leaveType: type.id });
    }
    const code = (work: Promise<unknown>) => work.then(() => 'ok', (e: { code?: string }) => e.code);
    const made = (g: (typeof groups)[number], mode: string) => code(db.client`insert into leave_generation_run (tenant_id, leave_year, target_mode) values (${g.session.tenantId}::uuid, 2027, ${mode})`);
    expect(await made(groups[0], 'tables'), 'refused before the migration').toBe('23514');

    const table = async (relation: string, without = '') => (await db.client.unsafe(`select to_jsonb(t) ${without} as value from public.${relation} t order by id`)).map((r) => r.value as Record<string, unknown>);
    const kept = async () => ({ runs: await table('leave_generation_run'), items: await table('leave_generation_run_item', "- 'reason_detail'") });
    const old = await kept();
    expect([old.runs.length, old.items.length]).toEqual([6, 6]);

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 1. Everything as it was, and no line says more than it did. A later migration may add columns: what was there is compared.
    const now = await kept();
    const same = (rows: Record<string, unknown>[], was: Record<string, unknown>[]) => expect(rows.map((x, i) => Object.fromEntries(Object.keys(was[i] ?? {}).map((key) => [key, x[key]])))).toEqual(was);
    same(now.runs, old.runs); same(now.items, old.items);
    expect(await column()).toEqual([{ data_type: 'jsonb', is_nullable: 'YES', column_default: null }]);
    expect((await db.client`select count(*)::int as n from leave_generation_run_item where reason_detail is not null`)[0].n).toBe(0);

    // 2. The three ways of choosing the employees, and no other.
    expect([await made(groups[0], 'tables'), await made(groups[0], 'criteria'), await made(groups[0], 'individual'), await made(groups[0], 'everyone'), await made(groups[0], '')]).toEqual(['ok', 'ok', 'ok', '23514', '23514']);

    // 3. What stands behind a reason, in each group's own session: an object or nothing. Each sees its own rows only.
    const asApp = <T,>(session: SessionContext, work: (tx: Tx) => Promise<T>) => db.withTenant(session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
    // A run has one line for an employee and a leave type, so each of these is of a run of its own.
    const runOf = async (g: (typeof groups)[number]) => (await db.client<{ id: string }[]>`insert into leave_generation_run (tenant_id, leave_year, target_mode) values (${g.session.tenantId}::uuid, 2028, 'tables') returning id`)[0].id;
    const line = async (g: (typeof groups)[number], detail: string | null) => {
      const run = await runOf(g);
      return code(asApp(g.session, (tx) => tx.execute(sql`insert into leave_generation_run_item (tenant_id, run_id, employment_id, leave_type_id, outcome, reason_detail)
        values (${g.session.tenantId}::uuid, ${run}::uuid, ${g.employment}::uuid, ${g.leaveType}::uuid, 'no_entitlement', ${detail}::text::jsonb)`)).catch((e: { cause?: { code?: string }; code?: string }) => { throw e.cause ?? e; }));
    };
    for (const g of groups) {
      expect([await line(g, JSON.stringify({ kind: 'no_table', on: '2026-01-01' })), await line(g, null), await line(g, '"no_table"'), await line(g, '[]')]).toEqual(['ok', 'ok', '23514', '23514']);
      // The web version before this one names neither.
      const bare = await runOf(g);
      await asApp(g.session, (tx) => tx.execute(sql`insert into leave_generation_run_item (tenant_id, run_id, employment_id, leave_type_id, outcome) values (${g.session.tenantId}::uuid, ${bare}::uuid, ${g.employment}::uuid, ${g.leaveType}::uuid, 'already_open')`));
      expect((await asApp(g.session, (tx) => tx.execute<{ n: number; other: number }>(sql`select count(*)::int as n, count(*) filter (where tenant_id <> ${g.session.tenantId}::uuid)::int as other from leave_generation_run_item`)))[0]).toEqual({ n: 6, other: 0 });
    }

    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger(), after = await kept();
    expect(applied).toHaveLength(journal.entries.length);
    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect(await ledger()).toEqual(applied);
    expect(await kept()).toEqual(after);
  } finally {
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(before, { recursive: true, force: true });
  }
}, 420_000);
