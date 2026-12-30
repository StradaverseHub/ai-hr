/** Board dea9ee30 — migration 11080 over a POPULATED database. A scratch database is brought to the migration before 11080, filled
 * with the leave types and ledger rows of two groups of companies, and then upgraded with the ordinary migrator. It proves:
 *  - no leave type gets a schedule, and every stored row is as it was (owner decision D4: nothing turns itself on);
 *  - what the web version before this one writes still works, a leave type with a schedule can still be deleted by it, and its
 *    schedule goes with it;
 *  - each group of companies sees its own schedules only, only an administrator writes one, and nobody deletes one;
 *  - a schedule never joins a leave type or a login of another customer, and a second run of the migrator changes nothing.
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

const TAG = '11080_leave_type_schedule';

it('adds the table with nothing in it, and keeps schedules inside their own customer', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_leave_schedule_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre11080-'));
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
    const table = async () => (await db.client`select to_regclass('public.leave_type_schedule')::text as name`)[0].name;
    expect(await table()).toBeNull();

    const groups: { hr: SessionContext; employee: SessionContext; tenant: string; user: string; annual: string; study: string }[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), company = randomUUID(), hr = randomUUID(), user = randomUUID(), worker = randomUUID(), workerUser = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${hr}::uuid, ${tenant}::uuid, 'Fictional Officer', ${`${randomUUID()}@fixture.test`}), (${worker}::uuid, ${tenant}::uuid, 'Fictional Worker', ${`${randomUUID()}@fixture.test`})`;
      await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${user}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${hr}::uuid), (${workerUser}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${worker}::uuid)`;
      await db.client`insert into role_assignment (tenant_id, app_user_id, role) values (${tenant}::uuid, ${user}::uuid, 'hr_admin'), (${tenant}::uuid, ${workerUser}::uuid, 'employee')`;
      const [employment] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${worker}::uuid, '2024-01-01', 'FX-1') returning id`;
      const [annual, study] = await db.client<{ id: string }[]>`insert into leave_type (tenant_id, code, name, paid, accrual_method) values (${tenant}::uuid, 'ANNUAL', 'Annual Leave', true, 'earned_monthly'), (${tenant}::uuid, 'STUDY', 'Fictional Study Leave', true, null) returning id`;
      await db.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on) values (${tenant}::uuid, ${employment.id}::uuid, ${annual.id}::uuid, 'accrual', 12, '2026-01-01')`;
      const session = (userId: string, role: string) => ({ tenantId: tenant, userId, roles: [role], grants: [{ role, companyId: null }] }) as unknown as SessionContext;
      groups.push({ hr: session(user, 'hr_admin'), employee: session(workerUser, 'employee'), tenant, user, annual: annual.id, study: study.id });
    }
    const rows = async (relation: string) => (await db.client.unsafe(`select to_jsonb(t) as value from public.${relation} t order by id`)).map((r) => r.value as unknown);
    const kept = async () => ({ types: await rows('leave_type'), ledger: await rows('leave_ledger') });
    const old = await kept();
    expect([old.types.length, old.ledger.length]).toEqual([4, 2]);

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 1. The table is there, empty, and nothing else changed.
    expect(await table()).toBe('leave_type_schedule');
    expect((await db.client`select count(*)::int as n from leave_type_schedule`)[0].n).toBe(0);
    const now = await kept();
    const same = (found: unknown[], was: unknown[]) => expect(found.map((row, i) => Object.fromEntries(Object.keys(was[i] as object).map((key) => [key, (row as Record<string, unknown>)[key]])))).toEqual(was);
    same(now.types, old.types); same(now.ledger, old.ledger);
    expect((await db.client`select relrowsecurity as on from pg_class where oid = 'public.leave_type_schedule'::regclass`)[0].on).toBe(true);
    expect((await db.client`select privilege_type as p from information_schema.role_table_grants where table_name = 'leave_type_schedule' and grantee = 'ai_hr_app' order by 1`).map((r) => r.p)).toEqual(['INSERT', 'SELECT', 'UPDATE']);

    // 2. In each group's own session, under the application's own role. The connection of this test is the server's owner.
    const asApp = <T,>(session: SessionContext, work: (tx: Tx) => Promise<T>) => db.withTenant(session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
    const code = (work: Promise<unknown>) => work.then(() => 'ok', (e: { code?: string; cause?: { code?: string } }) => e.cause?.code ?? e.code);
    const add = (session: SessionContext, tenant: string, type: string, by: string | null = null) => code(asApp(session, (tx) => tx.execute(sql`insert into leave_type_schedule (leave_type_id, tenant_id, enabled, run_hour, include_existing, include_new_joiners, existing_since, saved_by)
      values (${type}::uuid, ${tenant}::uuid, true, 0, true, false, now(), ${by}::uuid)`)));
    const [first, second] = groups;
    expect(await add(first.employee, first.tenant, first.annual), 'an employee').toBe('42501');
    expect(await add(first.hr, second.tenant, second.annual), 'another customer\'s row').toBe('42501');
    expect(await add(first.hr, first.tenant, second.annual), 'another customer\'s leave type').toBe('23503');
    expect(await add(first.hr, first.tenant, first.annual, second.user), 'another customer\'s login').toBe('23503');
    for (const g of groups) for (const type of [g.annual, g.study]) expect(await add(g.hr, g.tenant, type, g.user)).toBe('ok');
    for (const g of groups) {
      const seen = async (session: SessionContext) => [...await asApp(session, (tx) => tx.execute<{ id: string }>(sql`select leave_type_id as id from leave_type_schedule`))].map((r) => r.id).sort();
      expect(await seen(g.hr)).toEqual([g.annual, g.study].sort());
      expect(await seen(g.employee)).toEqual([g.annual, g.study].sort());
    }
    const changed = async (session: SessionContext) => [...await asApp(session, (tx) => tx.execute(sql`update leave_type_schedule set run_hour = 5 returning leave_type_id`))].length;
    expect([await changed(first.employee), await changed(first.hr)]).toEqual([0, 2]);
    expect((await db.client`select count(*)::int as n from leave_type_schedule where run_hour = 5`)[0].n).toBe(2);
    expect(await code(asApp(first.hr, (tx) => tx.execute(sql`delete from leave_type_schedule`)))).toBe('42501');

    // 3. The web version before this one knows no schedule: it changes and deletes a leave type as before.
    expect(await code(asApp(first.hr, (tx) => tx.execute(sql`update leave_type set name = 'Fictional New Name' where id = ${first.study}::uuid`)))).toBe('ok');
    expect(await code(asApp(first.hr, (tx) => tx.execute(sql`delete from leave_type where id = ${first.study}::uuid`)))).toBe('ok');
    expect((await db.client`select leave_type_id as id from leave_type_schedule order by 1`).map((r) => r.id)).toEqual([first.annual, second.annual, second.study].sort());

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
