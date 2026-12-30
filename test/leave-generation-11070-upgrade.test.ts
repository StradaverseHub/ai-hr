/** Board a90db304 — migration 11070 over a POPULATED database. A scratch database is brought to the migration before 11070, filled
 * with Generate Entitlement runs, their lines and leave balances of two groups of companies, and then upgraded with the ordinary
 * migrator. It proves:
 *  - every run, line and ledger row keeps every value it had; every run reads as Manual and Completed, with nobody failed;
 *  - what the web version before this one writes still works, and is stored the same way;
 *  - an hour of one group of employees can be taken once by automatic runs, and manual runs are never in its way;
 *  - a reason is a short code, and only an automatic run that somebody holds can be running;
 *  - each group of companies still sees its own runs only, and a second run of the migrator changes nothing.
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

const TAG = '11070_leave_generation_execution_records';

it('keeps every stored run as a manual, completed one, and lets one hour of a group be taken once', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_execution_records_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre11070-'));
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
    const newColumns = async () => (await db.client`select table_name || '.' || column_name as name, is_nullable, column_default from information_schema.columns
      where (table_name = 'leave_generation_run' and column_name in ('execution_type', 'employee_group', 'status', 'slot_at', 'started_at', 'finished_at', 'employees_errored', 'failure_reason', 'summary', 'heartbeat_at', 'claim_token'))
         or (table_name = 'leave_generation_run_item' and column_name = 'failure_reason') or (table_name = 'leave_ledger' and column_name = 'generation_run_id') order by 1`).map((r) => ({ ...r }));
    expect(await newColumns()).toEqual([]);

    const groups: { session: SessionContext; company: string; employment: string; leaveType: string }[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), company = randomUUID(), hr = randomUUID(), user = randomUUID(), worker = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${hr}::uuid, ${tenant}::uuid, 'Fictional Officer', ${`${randomUUID()}@fixture.test`}), (${worker}::uuid, ${tenant}::uuid, 'Fictional Worker', ${`${randomUUID()}@fixture.test`})`;
      await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${user}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${hr}::uuid)`;
      await db.client`insert into role_assignment (tenant_id, app_user_id, role) values (${tenant}::uuid, ${user}::uuid, 'hr_admin')`;
      const [employment] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${worker}::uuid, '2024-01-01', 'FX-1') returning id`;
      const [type] = await db.client<{ id: string }[]>`insert into leave_type (tenant_id, code, name, paid) values (${tenant}::uuid, 'ANNUAL', 'Annual Leave', true) returning id`;
      for (const [year, types] of [[2024, '[]'], [2025, `["${type.id}"]`], [2026, '[]']] as const) {
        const [run] = await db.client<{ id: string }[]>`insert into leave_generation_run (tenant_id, actor_user_id, leave_year, leave_type_ids, target_mode, employees_selected, granted, employees_passed)
          values (${tenant}::uuid, ${user}::uuid, ${year}, ${types}::jsonb, 'criteria', 1, ${n}, 1) returning id`;
        await db.client`insert into leave_generation_run_item (tenant_id, run_id, employment_id, leave_type_id, outcome, days, carry, forfeit) values (${tenant}::uuid, ${run.id}::uuid, ${employment.id}::uuid, ${type.id}::uuid, 'granted', 12, 1.5, 0.5)`;
        await db.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on) values (${tenant}::uuid, ${employment.id}::uuid, ${type.id}::uuid, 'accrual', 12, ${`${year}-01-01`})`;
      }
      groups.push({ session: { tenantId: tenant, userId: user, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] } as unknown as SessionContext, company, employment: employment.id, leaveType: type.id });
    }

    const table = async (relation: string, without = '') => (await db.client.unsafe(`select to_jsonb(t) ${without} as value from public.${relation} t order by id`)).map((r) => r.value as Record<string, unknown>);
    const added = `- 'execution_type' - 'employee_group' - 'status' - 'slot_at' - 'started_at' - 'finished_at' - 'employees_errored' - 'failure_reason' - 'summary' - 'heartbeat_at' - 'claim_token'`;
    const kept = async () => ({ runs: await table('leave_generation_run', added), items: await table('leave_generation_run_item', `- 'failure_reason'`), ledger: await table('leave_ledger', `- 'generation_run_id'`) });
    const old = await kept();
    expect([old.runs.length, old.items.length, old.ledger.length]).toEqual([6, 6, 6]);

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 1. Everything as it was; every run is a manual one that finished, and no ledger row names a run.
    const now = await kept();
    const same = (rows: Record<string, unknown>[], was: Record<string, unknown>[]) => expect(rows.map((x, i) => Object.fromEntries(Object.keys(was[i] ?? {}).map((key) => [key, x[key]])))).toEqual(was);
    same(now.runs, old.runs); same(now.items, old.items); same(now.ledger, old.ledger);
    const nothing = { is_nullable: 'YES', column_default: null };
    expect(await newColumns()).toEqual([
      { name: 'leave_generation_run.claim_token', ...nothing },
      { name: 'leave_generation_run.employee_group', ...nothing },
      { name: 'leave_generation_run.employees_errored', is_nullable: 'NO', column_default: '0' },
      { name: 'leave_generation_run.execution_type', is_nullable: 'NO', column_default: "'manual'::text" },
      { name: 'leave_generation_run.failure_reason', ...nothing },
      { name: 'leave_generation_run.finished_at', ...nothing },
      { name: 'leave_generation_run.heartbeat_at', ...nothing },
      { name: 'leave_generation_run.slot_at', ...nothing },
      { name: 'leave_generation_run.started_at', ...nothing },
      { name: 'leave_generation_run.status', is_nullable: 'NO', column_default: "'completed'::text" },
      { name: 'leave_generation_run.summary', ...nothing },
      { name: 'leave_generation_run_item.failure_reason', ...nothing },
      { name: 'leave_ledger.generation_run_id', ...nothing },
    ]);
    expect([...await db.client`select distinct execution_type, status, employees_errored, num_nonnulls(employee_group, slot_at, started_at, finished_at, failure_reason, summary, heartbeat_at, claim_token)::int as others from leave_generation_run`])
      .toEqual([{ execution_type: 'manual', status: 'completed', employees_errored: 0, others: 0 }]);
    expect((await db.client`select count(*)::int as n from leave_generation_run_item where failure_reason is not null`)[0].n).toBe(0);
    expect((await db.client`select count(*)::int as n from leave_ledger where generation_run_id is not null`)[0].n).toBe(0);
    expect((await db.client`select pg_get_indexdef(indexrelid) as made from pg_index where indexrelid = 'public.leave_ledger_generation_run_idx'::regclass and indisvalid`)[0].made)
      .toBe('CREATE INDEX leave_ledger_generation_run_idx ON public.leave_ledger USING btree (tenant_id, generation_run_id, employment_id) WHERE (generation_run_id IS NOT NULL)');

    // 2. The web version before this one, in each group's own session; and each sees its own runs only.
    //    The application's own database role, which row security applies to; the connection of this test is the server's owner.
    const asApp = <T,>(session: SessionContext, work: (tx: Tx) => Promise<T>) => db.withTenant(session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
    for (const g of groups) {
      const t = g.session.tenantId;
      const [run] = await asApp(g.session, (tx) => tx.execute<{ id: string; execution_type: string; status: string }>(sql`insert into leave_generation_run (tenant_id, actor_user_id, leave_year, target_mode) values (${t}::uuid, ${g.session.userId}::uuid, 2026, 'individual') returning id, execution_type, status`));
      expect([run.execution_type, run.status]).toEqual(['manual', 'completed']);
      expect([...await asApp(g.session, (tx) => tx.execute(sql`insert into leave_generation_run_item (tenant_id, run_id, employment_id, leave_type_id, outcome) values (${t}::uuid, ${run.id}::uuid, ${g.employment}::uuid, ${g.leaveType}::uuid, 'already_open') returning failure_reason`))]).toEqual([{ failure_reason: null }]);
      expect([...await asApp(g.session, (tx) => tx.execute(sql`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on) values (${t}::uuid, ${g.employment}::uuid, ${g.leaveType}::uuid, 'adjustment', 1, '2026-02-01') returning generation_run_id`))]).toEqual([{ generation_run_id: null }]);
      expect((await asApp(g.session, (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from leave_generation_run`)))[0].n).toBe(4);
    }

    // 3. One hour, one group of employees, one run; the other group and the other companies have their own.
    const code = (work: Promise<unknown>) => work.then(() => 'ok', (e: { code?: string }) => e.code);
    const automatic = (tenant: string, group: string | null, status = 'completed', slot: string | null = '2026-12-31T16:00:00Z', token: string | null = null) => code(db.client`
      insert into leave_generation_run (tenant_id, leave_year, target_mode, execution_type, employee_group, status, slot_at, claim_token, heartbeat_at)
      values (${tenant}::uuid, 2026, 'criteria', 'scheduler', ${group}, ${status}, ${slot}::timestamptz, ${token}::uuid, ${token ? '2026-12-31T16:00:00Z' : null}::timestamptz)`);
    const [first, second] = groups.map((g) => g.session.tenantId);
    expect(await automatic(first, 'existing', 'running', undefined, randomUUID())).toBe('ok');
    expect(await automatic(first, 'existing')).toBe('23505');
    expect(await automatic(first, 'existing', 'running', undefined, randomUUID())).toBe('23505');
    expect([await automatic(first, 'new_joiner'), await automatic(second, 'existing'), await automatic(first, 'existing', 'partial', '2027-01-01T16:00:00Z')]).toEqual(['ok', 'ok', 'ok']);

    // 4. What a run cannot be: automatic with no hour or no group, running with nobody holding it, manual and running.
    expect([await automatic(first, 'existing', 'completed', null), await automatic(first, null), await automatic(first, 'everyone'), await automatic(first, 'existing', 'running', '2027-01-02T16:00:00Z'), await automatic(first, 'existing', 'done', '2027-01-03T16:00:00Z')])
      .toEqual(['23514', '23514', '23514', '23514', '23514']);
    const manual = (column: string, value: string) => code(db.client.unsafe(`insert into leave_generation_run (tenant_id, leave_year, target_mode, ${column}) values ('${first}', 2026, 'criteria', ${value})`));
    expect(await manual('status', "'running'")).toBe('23514');
    expect(await manual('failure_reason', "'engine_error'")).toBe('ok');
    for (const said of ["'Key (id)=(1) is not present in table \"person\"'", "'Fictional Sdn Bhd'", "''"]) expect(await manual('failure_reason', said), said).toBe('23514');
    expect(await manual('summary', "'[]'")).toBe('23514');
    expect(await manual('employees_errored', '-1')).toBe('23514');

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
