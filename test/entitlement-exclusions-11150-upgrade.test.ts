/** Board 1472380d — migration 11150 over a POPULATED database. A scratch database is brought to the migration before 11150, filled
 * with the entitlement tables and selections of two groups of companies, and then upgraded with the ordinary migrator. It proves:
 *  - nobody is taken out of a table, and every stored row is as it was, so every employee keeps the table they had;
 *  - each group of companies sees its own rows only, only an administrator adds or removes one, and nobody changes one;
 *  - a row never joins a selection or an employee of another customer; the version before this one still deletes a selection and an
 *    employment, and their rows go with them;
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

const TAG = '11150_entitlement_selection_exclusions';

it('adds the table with nothing in it, and keeps its rows inside their own customer', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_exclusions_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre11150-'));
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
    const table = async () => (await db.client`select to_regclass('public.entitlement_eligibility_exclusion')::text as name`)[0].name;
    expect(await table()).toBeNull();

    const groups: { hr: SessionContext; employee: SessionContext; tenant: string; group: string; named: string; first: string; second: string }[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), company = randomUUID(), hr = randomUUID(), user = randomUUID(), workerUser = randomUUID();
      const workers = [randomUUID(), randomUUID()];
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      for (const [i, id] of [hr, ...workers].entries()) await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${id}::uuid, ${tenant}::uuid, ${`Fictional Person ${i}`}, ${`${randomUUID()}@fixture.test`})`;
      await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${user}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${hr}::uuid), (${workerUser}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${workers[0]}::uuid)`;
      await db.client`insert into role_assignment (tenant_id, app_user_id, role) values (${tenant}::uuid, ${user}::uuid, 'hr_admin'), (${tenant}::uuid, ${workerUser}::uuid, 'employee')`;
      const employments: string[] = [];
      for (const [i, person] of workers.entries()) {
        const [row] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${person}::uuid, '2024-01-01', ${`FX-${i}`}) returning id`;
        employments.push(row.id);
      }
      const [type] = await db.client<{ id: string }[]>`insert into leave_type (tenant_id, code, name, paid) values (${tenant}::uuid, 'ANNUAL', 'Annual Leave', true) returning id`;
      const rules: string[] = [];
      for (const mode of ['criteria', 'named']) {
        const lineage = randomUUID(), rule = randomUUID();
        await db.client`insert into entitlement_template (tenant_id, lineage_id, leave_type_id, name, service_bands, valid_from) values (${tenant}::uuid, ${lineage}::uuid, ${type.id}::uuid, ${`Fictional ${mode}`}, '[{"fromYears":0,"toYears":null,"days":14}]'::jsonb, '2026-01-01')`;
        await db.client`insert into entitlement_eligibility_rule (id, tenant_id, lineage_id, name, template_lineage_id, criteria, selection_mode, valid_from)
          values (${rule}::uuid, ${tenant}::uuid, ${rule}::uuid, ${`Fictional ${mode}`}, ${lineage}::uuid, ${JSON.stringify({ companyIds: [company] })}::text::jsonb, ${mode}, '2026-01-01')`;
        if (mode === 'named') await db.client`insert into entitlement_eligibility_member (tenant_id, rule_id, employment_id) values (${tenant}::uuid, ${rule}::uuid, ${employments[0]}::uuid)`;
        rules.push(rule);
      }
      const session = (userId: string, role: string) => ({ tenantId: tenant, userId, roles: [role], grants: [{ role, companyId: null }] }) as unknown as SessionContext;
      groups.push({ hr: session(user, 'hr_admin'), employee: session(workerUser, 'employee'), tenant, group: rules[0], named: rules[1], first: employments[0], second: employments[1] });
    }
    const rows = async (relation: string) => (await db.client.unsafe(`select to_jsonb(t) as value from public.${relation} t order by id`)).map((r) => r.value as unknown);
    const kept = async () => ({ rules: await rows('entitlement_eligibility_rule'), members: await rows('entitlement_eligibility_member'), tables: await rows('entitlement_template'), employments: await rows('employment') });
    const old = await kept();
    expect([old.rules.length, old.members.length, old.tables.length, old.employments.length]).toEqual([4, 2, 4, 4]);

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 1. The table is there, empty, and nothing else changed.
    expect(await table()).toBe('entitlement_eligibility_exclusion');
    expect((await db.client`select count(*)::int as n from entitlement_eligibility_exclusion`)[0].n).toBe(0);
    const now = await kept();
    const same = (found: unknown[], was: unknown[]) => expect(found.map((row, i) => Object.fromEntries(Object.keys(was[i] as object).map((key) => [key, (row as Record<string, unknown>)[key]])))).toEqual(was);
    for (const key of ['rules', 'members', 'tables', 'employments'] as const) same(now[key], old[key]);
    expect((await db.client`select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = 'public.entitlement_eligibility_exclusion'::regclass`)[0]).toMatchObject({ on: true, forced: false });
    expect((await db.client`select privilege_type as p from information_schema.role_table_grants where table_name = 'entitlement_eligibility_exclusion' and grantee = 'ai_hr_app' order by 1`).map((r) => r.p)).toEqual(['DELETE', 'INSERT', 'SELECT']);

    // 2. In each group's own session, under the application's own role. The connection of this test is the server's owner.
    const asApp = <T,>(session: SessionContext, work: (tx: Tx) => Promise<T>) => db.withTenant(session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
    const code = (work: Promise<unknown>) => work.then(() => 'ok', (e: { code?: string; cause?: { code?: string } }) => e.cause?.code ?? e.code);
    const add = (session: SessionContext, tenant: string, rule: string, employment: string) => code(asApp(session, (tx) => tx.execute(sql`insert into entitlement_eligibility_exclusion (tenant_id, rule_id, employment_id, valid_from)
      values (${tenant}::uuid, ${rule}::uuid, ${employment}::uuid, '2026-06-01')`)));
    const [one, two] = groups;
    expect(await add(one.employee, one.tenant, one.group, one.first), 'an employee').toBe('42501');
    expect(await add(one.hr, two.tenant, two.group, two.first), 'another customer\'s row').toBe('42501');
    expect(await add(one.hr, one.tenant, two.group, one.first), 'another customer\'s selection').toBe('23503');
    expect(await add(one.hr, one.tenant, one.group, two.first), 'another customer\'s employee').toBe('23503');
    for (const g of groups) for (const [rule, employment] of [[g.group, g.first], [g.group, g.second], [g.named, g.first]]) expect(await add(g.hr, g.tenant, rule, employment)).toBe('ok');
    expect(await add(one.hr, one.tenant, one.group, one.first), 'once for each selection').toBe('23505');
    for (const g of groups) {
      const seen = async (session: SessionContext) => [...await asApp(session, (tx) => tx.execute<{ id: string }>(sql`select rule_id || ' ' || employment_id as id from entitlement_eligibility_exclusion`))].map((r) => r.id).sort();
      const own = [`${g.group} ${g.first}`, `${g.group} ${g.second}`, `${g.named} ${g.first}`].sort();
      expect(await seen(g.hr)).toEqual(own);
      expect(await seen(g.employee), 'an employee\'s own balance is worked out in their own session').toEqual(own);
    }
    expect(await code(asApp(one.hr, (tx) => tx.execute(sql`update entitlement_eligibility_exclusion set valid_from = '2026-07-01'`)))).toBe('42501');
    const removed = async (session: SessionContext) => [...await asApp(session, (tx) => tx.execute(sql`delete from entitlement_eligibility_exclusion where rule_id = ${one.named}::uuid returning id`))].length;
    expect([await removed(one.employee), await removed(two.hr), await removed(one.hr)]).toEqual([0, 0, 1]);

    // 3. The version before this one knows no such row: it deletes a selection, and an employment, as before.
    expect(await code(asApp(two.hr, (tx) => tx.execute(sql`delete from entitlement_eligibility_rule where id = ${two.named}::uuid`)))).toBe('ok');
    await db.client`delete from entitlement_eligibility_member where employment_id = ${one.second}::uuid`;
    await db.client`delete from employment where id = ${one.second}::uuid`;
    expect((await db.client`select rule_id || ' ' || employment_id as id from entitlement_eligibility_exclusion`).map((r) => r.id).sort()).toEqual([`${one.group} ${one.first}`, `${two.group} ${two.first}`, `${two.group} ${two.second}`].sort());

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
