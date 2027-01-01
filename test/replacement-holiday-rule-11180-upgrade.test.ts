/** Board 274894d1 — migration 11180 over a POPULATED database. A scratch database is brought to the migration before 11180, filled with
 * the replacement holiday rules, cases, history and queue of two groups of companies, and then upgraded with the ordinary migrator:
 *  - every rule, case, revision and queue row keeps every value it had, and nobody is queued again;
 *  - what the web version before this one writes still works: a rule named by its company, a case under it, a queue row;
 *  - the rule of the organisation is one per date, is read by its own administrators only, and may carry a case of any of its companies;
 *  - a version may start on 1 January of last year, not earlier, and only a company's own version can follow the organisation;
 *  - a second run of the migrator changes nothing.
 * It stops at 11180: 11200 adds the version that always applies, and its own test is replacement-holidays-always-on-11200-upgrade.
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
import { todayInKualaLumpur } from '../lib/hr-date';

const TAG = '11180_replacement_holiday_organisation_rule';

it('keeps every stored rule, case and queue row, and lets one rule serve every company', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_holiday_rule_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre11180-')), upTo = mkdtempSync(join(tmpdir(), 'aihr-11180-'));
  const journal = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] };
  const start = journal.entries.findIndex((entry) => entry.tag === TAG);
  expect(start).toBeGreaterThan(0);
  for (const [folder, entries] of [[before, journal.entries.slice(0, start)], [upTo, journal.entries.slice(0, start + 1)]] as const) {
    mkdirSync(join(folder, 'meta'));
    writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries }));
    for (const entry of entries) copyFileSync(join('db/migrations', entry.tag + '.sql'), join(folder, entry.tag + '.sql'));
  }
  const year = Number(todayInKualaLumpur().slice(0, 4)), today = todayInKualaLumpur();
  let target: ReturnType<typeof createDb> | undefined;
  try {
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    target = createDb(destinationUrl.toString(), { max: 1 });
    const db = target;
    await migrate(db.db, { migrationsFolder: before });

    const groups: { session: SessionContext; company: string; second: string; worker: string; holiday: string; policy: string }[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), company = randomUUID(), second = randomUUID(), hr = randomUUID(), user = randomUUID(), person = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd'), (${second}::uuid, ${tenant}::uuid, 'Fictional Beta Sdn Bhd')`;
      await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${hr}::uuid, ${tenant}::uuid, 'Fictional Officer', ${`${randomUUID()}@fixture.test`}), (${person}::uuid, ${tenant}::uuid, 'Fictional Worker', ${`${randomUUID()}@fixture.test`})`;
      await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${user}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${hr}::uuid)`;
      await db.client`insert into role_assignment (tenant_id, app_user_id, role) values (${tenant}::uuid, ${user}::uuid, 'hr_admin')`;
      const [worker] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${person}::uuid, '2024-01-01', 'FX-1') returning id`;
      const [department] = await db.client<{ id: string }[]>`insert into department (tenant_id, company_id, name) values (${tenant}::uuid, ${company}::uuid, 'Fictional Operations') returning id`;
      await db.client`insert into assignment (tenant_id, employment_id, company_id, department_id, employment_type, valid_from) values (${tenant}::uuid, ${worker.id}::uuid, ${company}::uuid, ${department.id}::uuid, 'full_time', '2024-01-01')`;
      const [holiday] = await db.client<{ id: string }[]>`insert into holiday (tenant_id, country, company_id, holiday_date, name) values (${tenant}::uuid, 'MY', ${company}::uuid, ${`${year + 1}-06-06`}, 'Fictional Holiday') returning id`;
      const [policy] = await db.client<{ id: string }[]>`insert into replacement_holiday_policy (tenant_id, company_id, effective_from, regime, confirmed, rest_mode, half_eligible, search_days, reason, created_by)
        values (${tenant}::uuid, ${company}::uuid, ${today}, 'company_confirmed', true, 'scheduled_rest', true, 30, 'Fictional basis', 'fixture') returning id`;
      const [kept] = await db.client<{ id: string }[]>`insert into replacement_holiday (tenant_id, employment_id, company_id, source_holiday_id, source_date, source_name, policy_id, input_digest, status, replacement_date, reason)
        values (${tenant}::uuid, ${worker.id}::uuid, ${company}::uuid, ${holiday.id}::uuid, ${`${year + 1}-06-06`}, 'Fictional Holiday', ${policy.id}::uuid, 'digest', 'allocated', ${`${year + 1}-06-07`}, 'public_holiday_on_rest') returning id`;
      await db.client`insert into replacement_holiday_revision (tenant_id, allocation_id, employment_id, company_id, snapshot, created_by) values (${tenant}::uuid, ${kept.id}::uuid, ${worker.id}::uuid, ${company}::uuid, '{}'::jsonb, 'fixture')`;
      groups.push({ session: { tenantId: tenant, userId: user, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] } as unknown as SessionContext, company, second, worker: worker.id, holiday: holiday.id, policy: policy.id });
    }
    const code = (work: Promise<unknown>) => work.then(() => 'ok', (e: { code?: string; cause?: { code?: string } }) => e.code ?? e.cause?.code);
    const rule = (g: (typeof groups)[number], company: string | null, from: string) => code(db.client`insert into replacement_holiday_policy (tenant_id, company_id, effective_from, regime, confirmed, rest_mode, half_eligible, search_days, reason, created_by)
      values (${g.session.tenantId}::uuid, ${company}::uuid, ${from}, 'company_confirmed', true, 'scheduled_rest', true, 30, 'Fictional basis', 'fixture')`);
    expect(await rule(groups[0], null, today), 'refused before the migration').not.toBe('ok');
    expect(await rule(groups[0], groups[0].second, `${year - 1}-01-01`), 'refused before the migration').not.toBe('ok');

    const table = async (relation: string, without = '') => (await db.client.unsafe(`select to_jsonb(t) ${without} as value from public.${relation} t order by 1`)).map((r) => r.value as Record<string, unknown>);
    const kept = async () => ({
      policies: await table('replacement_holiday_policy', "- 'follows_organisation'"), cases: await table('replacement_holiday'), revisions: await table('replacement_holiday_revision'),
      queue: await table('replacement_holiday_queue', "- 'reconciled_at' - 'individual'"),
    });
    const old = await kept();
    expect([old.policies.length, old.cases.length, old.revisions.length, old.queue.length]).toEqual([2, 2, 2, 2]);

    await migrate(db.db, { migrationsFolder: upTo });

    // 1. Everything as it was: no rule is saved, nobody is queued again, nothing is assigned.
    expect(await kept()).toEqual(old);
    expect(await table('replacement_holiday_policy', "-> 'follows_organisation'")).toEqual([false, false]);
    expect((await db.client`select count(*)::int as n from replacement_holiday_queue where reconciled_at is not null or individual`)[0].n).toBe(0);
    expect((await db.client`select exclusive, input_shape from bulk_job_kind where kind = 'replacement_holiday_effect'`)[0]).toEqual({ exclusive: 'tenant_queue', input_shape: { choices: 'object' } });

    // 2. What the version before this one writes: a rule named by its company. It names neither new column.
    const [first, other] = groups;
    expect(await rule(first, first.second, today)).toBe('ok');
    // 3. The rule of the organisation: one for a date, from 1 January of last year.
    expect([await rule(first, null, `${year - 2}-12-31`), await rule(first, null, `${year - 1}-01-01`), await rule(first, null, `${year - 1}-01-01`)]).toEqual(['P0001', 'ok', '23505']);
    expect(await code(db.client`insert into replacement_holiday_policy (tenant_id, effective_from, regime, confirmed, rest_mode, half_eligible, search_days, reason, created_by, follows_organisation)
      values (${first.session.tenantId}::uuid, ${today}, 'company_confirmed', false, 'scheduled_rest', true, 30, 'Fictional basis', 'fixture', true)`), 'the organisation follows nobody').toBe('23514');

    // 4. In the application role: each group reads its own, and a case of any of its companies may stand under it.
    const asApp = <T,>(session: SessionContext, work: (tx: Tx) => Promise<T>) => db.withTenant(session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
    const rules = (g: (typeof groups)[number]) => asApp(g.session, async (tx) => (await tx.execute<{ n: number }>(sql`select count(*)::int as n from replacement_holiday_policy where company_id is null`))[0].n);
    expect([await rules(first), await rules(other)]).toEqual([1, 0]);
    const [organisation] = await db.client<{ id: string }[]>`select id from replacement_holiday_policy where tenant_id = ${first.session.tenantId}::uuid and company_id is null`;
    const under = (g: (typeof groups)[number], policy: string) => asApp(g.session, (tx) => tx.execute(sql`update replacement_holiday set policy_id = ${policy}::uuid where employment_id = ${g.worker}::uuid`));
    expect(await code(under(first, organisation.id))).toBe('ok');
    expect(await code(under(other, organisation.id)), 'the rule of another group').not.toBe('ok');
    const rows = (g: (typeof groups)[number]) => asApp(g.session, async (tx) => (await tx.execute<{ employment_id: string }>(sql`select employment_id from app.replacement_holiday_rows(array[${first.worker}::uuid, ${other.worker}::uuid])`)).map((r) => r.employment_id));
    expect([await rows(first), await rows(other)]).toEqual([[first.worker], [other.worker]]);

    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger(), after = await kept();
    expect(applied).toHaveLength(start + 1);
    await migrate(db.db, { migrationsFolder: upTo });
    expect(await ledger()).toEqual(applied);
    expect(await kept()).toEqual(after);
  } finally {
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    for (const folder of [before, upTo]) rmSync(folder, { recursive: true, force: true });
  }
}, 420_000);
