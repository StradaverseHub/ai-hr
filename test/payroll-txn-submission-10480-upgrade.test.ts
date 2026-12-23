/** Board 6e7d2d2f, plan revision 2 — migration 10480 over a POPULATED database (production's own rows are not known, so
 * nothing here assumes the tables are empty). A scratch database is brought to the migration before 10480, filled with two
 * groups of companies, logins, grants of every shape 10180 allowed, reviewers and submissions in several states, and then
 * upgraded with the ordinary migrator. It proves:
 *  - every login keeps EXACTLY the same (company, Pay Item) pairs: read before the upgrade from 10180's own tables and
 *    after it from the function the application asks (app.payroll_txn_submit_items) under that login's session, for every
 *    login and every company, those with nothing included;
 *  - every grant keeps its row, company, person, author and on/off state; switched-off access stays off;
 *  - grants of one company with the same Pay Items share one configuration, and no configuration joins two companies;
 *  - configuration names are neutral and unique, and name no person;
 *  - submissions, their rows and reviewers are untouched, with no payroll cycle (the regular payroll they were sent for);
 *  - a second run of the migrator changes nothing. Fictional rows only; hosted only. */
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { expect, it } from 'vitest';
import { createDb, type SessionContext } from '../db/client';

const TAG = '10480_payroll_txn_submission_config';
type Grant = { key: string; user: string; company: string; items: string[]; active: boolean };

it('keeps every login\'s (company, Pay Item) pairs, grant, submission and reviewer exactly as they were', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_txn_config_upgrade_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre10480-'));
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
    expect((await db.client`select to_regclass('public.payroll_txn_submission_config') as relation`)[0].relation).toBeNull();

    const groups = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), author = randomUUID();
      const companies: Record<string, string> = {}, users: Record<string, string> = {}, items: Record<string, string> = {};
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      // Two companies of one name: the neutral names must still differ.
      for (const [key, legal] of [['A', 'Fictional Alpha Sdn Bhd'], ['B', 'Fictional Beta Sdn Bhd'], ['C', 'Fictional Beta Sdn Bhd'], ['D', 'Fictional Unused Sdn Bhd']]) {
        companies[key] = randomUUID();
        await db.client`insert into company (id, tenant_id, legal_name) values (${companies[key]}::uuid, ${tenant}::uuid, ${legal})`;
      }
      await db.client`insert into app_user (id, tenant_id, workos_user_id) values (${author}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`})`;
      for (const key of ['u1', 'u2', 'u3', 'u4', 'u5', 'u6']) {
        const person = randomUUID(); users[key] = randomUUID();
        await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${person}::uuid, ${tenant}::uuid, ${`Zzperson ${key} ${n}`}, ${`${randomUUID()}@fixture.test`})`;
        await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${users[key]}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${person}::uuid)`;
      }
      for (const code of ['COMM', 'BONUS', 'SITE']) {
        const [row] = await db.client<{ id: string }[]>`insert into pay_component (tenant_id, code, name, kind) values (${tenant}::uuid, ${code}, ${`Fictional ${code}`}, 'allowance') returning id`;
        items[code] = row.id;
      }
      const grants: Grant[] = [
        // The same two Pay Items in company A for three people, one of them switched off.
        { key: 'u1', user: users.u1, company: companies.A, items: ['COMM', 'BONUS'], active: true },
        { key: 'u2', user: users.u2, company: companies.A, items: ['BONUS', 'COMM'], active: true },
        { key: 'u3', user: users.u3, company: companies.A, items: ['COMM', 'BONUS'], active: false },
        // A smaller set in the same company, and none at all.
        { key: 'u4', user: users.u4, company: companies.A, items: ['COMM'], active: true },
        { key: 'u5', user: users.u5, company: companies.A, items: [], active: true },
        // The same people in other companies with other sets: the pairs that must never be mixed.
        { key: 'u1', user: users.u1, company: companies.B, items: ['SITE'], active: true },
        { key: 'u2', user: users.u2, company: companies.B, items: ['COMM', 'BONUS'], active: true },
        { key: 'u4', user: users.u4, company: companies.C, items: ['BONUS'], active: false },
        { key: 'u5', user: users.u5, company: companies.C, items: ['COMM', 'SITE', 'BONUS'], active: true },
      ];
      for (const g of grants) {
        const [row] = await db.client<{ id: string }[]>`insert into payroll_txn_submitter_grant (tenant_id, app_user_id, company_id, active, created_by, updated_by, created_at)
          values (${tenant}::uuid, ${g.user}::uuid, ${g.company}::uuid, ${g.active}, ${author}::uuid, ${author}::uuid, now() - interval '10 days') returning id`;
        for (const code of g.items) {
          await db.client`insert into payroll_txn_submitter_pay_item (grant_id, tenant_id, app_user_id, company_id, component_id, created_by)
            values (${row.id}::uuid, ${tenant}::uuid, ${g.user}::uuid, ${g.company}::uuid, ${items[code]}::uuid, ${author}::uuid)`;
        }
      }
      await db.client`insert into payroll_txn_submission_reviewer (tenant_id, app_user_id, company_id, created_by) values (${tenant}::uuid, ${users.u6}::uuid, ${companies.A}::uuid, ${author}::uuid)`;
      let ref = 0;
      for (const status of ['draft', 'submitted', 'returned', 'confirmed', 'transferred']) {
        ref++;
        await db.client`insert into payroll_txn_submission (tenant_id, company_id, pay_period, ref_year, ref_seq, reference, description, status, round, submitted_by, submitter_name)
          values (${tenant}::uuid, ${companies.A}::uuid, '2026-11', 2026, ${ref}, ${`TS-2026-${String(ref).padStart(5, '0')}`}, 'Fictional', ${status}, ${status === 'draft' ? 0 : 1}, ${users.u1}::uuid, 'Zzperson')`;
      }
      groups.push({ tenant, companies, users, items, grants });
    }
    const table = async (relation: string, without = '') =>
      (await db.client.unsafe(`select to_jsonb(t) ${without} as value from public.${relation} t order by id`)).map((r) => r.value as Record<string, unknown>);
    const old = { grants: await table('payroll_txn_submitter_grant'), submissions: await table('payroll_txn_submission'), reviewers: await table('payroll_txn_submission_reviewer') };
    expect(old.grants).toHaveLength(18);
    expect(old.submissions).toHaveLength(10);
    // The rule before revision 2: the Pay Items of the login's own switched-on grant for the company.
    const pairsBefore = (await db.client<{ pair: string }[]>`select g.app_user_id || ':' || g.company_id || ':' || i.component_id as pair
      from payroll_txn_submitter_grant g join payroll_txn_submitter_pay_item i on i.grant_id = g.id where g.active order by 1`).map((r) => r.pair);
    expect(pairsBefore).toHaveLength(2 * (2 + 2 + 1 + 1 + 2 + 3));

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    const pairsAfter: string[] = [], companiesAfter: string[] = [];
    for (const g of groups) for (const user of Object.values(g.users)) {
      const session = { tenantId: g.tenant, userId: user, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] } as unknown as SessionContext;
      await db.withTenant(session, async (tx) => {
        for (const company of Object.values(g.companies)) {
          const rows = await tx.execute<{ component_id: string }>(sql`select component_id from app.payroll_txn_submit_items(${company}::uuid)`);
          pairsAfter.push(...rows.map((r) => `${user}:${company}:${r.component_id}`));
        }
        const [r] = await tx.execute<{ ids: string[] }>(sql`select app.payroll_txn_submit_company_ids() as ids`);
        companiesAfter.push(...r.ids.map((id) => `${user}:${id}`));
      });
    }
    expect(pairsAfter.sort()).toEqual(pairsBefore);
    // Which companies a login may submit for, one with no Pay Item left to key included.
    expect(companiesAfter.sort()).toEqual(groups.flatMap((g) => g.grants.filter((x) => x.active).map((x) => `${x.user}:${x.company}`)).sort());

    expect(await table('payroll_txn_submitter_grant', `- 'config_id'`)).toEqual(old.grants);
    expect(await table('payroll_txn_submission_reviewer')).toEqual(old.reviewers);
    const submissions = await table('payroll_txn_submission');
    expect(submissions.map((x) => x.payroll_cycle_id)).toEqual(submissions.map(() => null));
    // Every column a submission had before; a later migration may add one.
    expect(submissions.map((x, i) => Object.fromEntries(Object.keys(old.submissions[i] ?? {}).map((key) => [key, x[key]])))).toEqual(old.submissions);

    const configs = await db.client<{ id: string; tenant_id: string; name: string; active: boolean; companies: number; people: number; items: string[] }[]>`
      select c.id, c.tenant_id, c.name, c.active, (select count(distinct g.company_id)::int from payroll_txn_submitter_grant g where g.config_id = c.id) as companies,
        (select count(*)::int from payroll_txn_submitter_grant g where g.config_id = c.id) as people,
        (select coalesce(array_agg(p.code order by p.code), '{}') from payroll_txn_submission_config_pay_item i join pay_component p on p.id = i.component_id where i.config_id = c.id) as items
      from payroll_txn_submission_config c order by c.tenant_id, c.name`;
    for (const g of groups) {
      const mine = configs.filter((c) => c.tenant_id === g.tenant);
      const expected = new Map<string, number>();
      for (const x of g.grants) { const key = `${x.company}|${x.items.slice().sort().join(',')}`; expected.set(key, (expected.get(key) ?? 0) + 1); }
      expect(mine).toHaveLength(expected.size);
      expect(mine.map((c) => c.people).sort()).toEqual([...expected.values()].sort());
      expect(mine.every((c) => c.active && c.companies === 1)).toBe(true);
      expect(new Set(mine.map((c) => c.name.toLowerCase())).size).toBe(mine.length);
      for (const c of mine) {
        expect(c.name).toMatch(/^Submission access \d+ - Fictional (Alpha|Beta) Sdn Bhd$/);
        expect(c.name).not.toMatch(/zzperson/i);
      }
    }
    // Nobody was made a Master Person. The four submissions sent before (not the draft) are recorded under the one
    // configuration their submitter's access became, which therefore cannot be deleted; no other one counts as used.
    expect((await db.client`select count(*)::int as masters from payroll_txn_submission_config_master`)[0]).toEqual({ masters: 0 });
    for (const g of groups) {
      const [own] = await db.client<{ config_id: string; name: string }[]>`select g.config_id, c.name from payroll_txn_submitter_grant g join payroll_txn_submission_config c on c.id = g.config_id
        where g.app_user_id = ${g.users.u1}::uuid and g.company_id = ${g.companies.A}::uuid`;
      const uses = await db.client`select x.status, u.round, u.config_id, u.config_name, u.masters, u.pay_items from payroll_txn_submission_config_use u join payroll_txn_submission x on x.id = u.submission_id
        where u.tenant_id = ${g.tenant}::uuid order by x.ref_seq`;
      expect(uses.map((x) => ({ ...x }))).toEqual(['submitted', 'returned', 'confirmed', 'transferred'].map((status) =>
        ({ status, round: 1, config_id: own.config_id, config_name: own.name, masters: [], pay_items: [] })));
      const session = { tenantId: g.tenant, userId: g.users.u6, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] } as unknown as SessionContext;
      const facts = await db.withTenant(session, (tx) => tx.execute<{ config_id: string; used: boolean }>(sql`select config_id, used from app.payroll_txn_config_facts()`));
      expect(facts).toHaveLength(configs.filter((c) => c.tenant_id === g.tenant).length);
      expect(facts.filter((f) => f.used).map((f) => f.config_id)).toEqual([own.config_id]);
      await expect(db.withTenant(session, (tx) => tx.execute(sql`with access as (delete from payroll_txn_submitter_grant where config_id = ${own.config_id}::uuid)
        delete from payroll_txn_submission_config where id = ${own.config_id}::uuid`))).rejects.toMatchObject({ cause: { code: '23503' } });
    }

    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger();
    expect(applied).toHaveLength(journal.entries.length);
    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect(await ledger()).toEqual(applied);
  } finally {
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(before, { recursive: true, force: true });
  }
}, 420_000);
