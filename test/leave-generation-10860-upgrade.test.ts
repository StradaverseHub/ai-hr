/** Board 790f6fbc — migration 10860 over a POPULATED database. A scratch database is brought to the migration before 10860, filled
 * with Generate Entitlement runs, their lines and leave balances of two groups of companies, and then upgraded with the ordinary
 * migrator. It proves:
 *  - every run, line and ledger row keeps every value it had, and the three new columns are empty on all of them;
 *  - what the web version before this one writes still works, and is stored without a month;
 *  - the month is 1 to 12 or nothing;
 *  - the queue takes a run until a month, and takes a run as the version before this one queues it;
 *  - each group still sees its own runs only, and a second run of the migrator changes nothing.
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

const TAG = '10860_leave_generation_until_month';

it('keeps every stored run as it is, without a month, and takes what the version before still writes and queues', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_until_month_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre10860-'));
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
      where (table_name = 'leave_generation_run' and column_name = 'until_month') or (table_name = 'leave_generation_run_item' and column_name in ('earning_method', 'earned_days')) order by 1`).map((r) => ({ ...r }));
    expect(await newColumns()).toEqual([]);
    const shape = async () => (await db.client<{ shape: Record<string, string> }[]>`select input_shape as shape from bulk_job_kind where kind = 'leave_generation'`)[0].shape;
    const oldShape = await shape();
    expect(oldShape).not.toHaveProperty('untilMonth');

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
    const kept = async () => ({ runs: await table('leave_generation_run', `- 'until_month'`), items: await table('leave_generation_run_item', `- 'earning_method' - 'earned_days'`), ledger: await table('leave_ledger') });
    const old = await kept();
    expect([old.runs.length, old.items.length, old.ledger.length]).toEqual([6, 6, 6]);

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 1. Everything as it was, and no month, method or earned days on any of it.
    const now = await kept();
    const same = (rows: Record<string, unknown>[], was: Record<string, unknown>[]) => expect(rows.map((x, i) => Object.fromEntries(Object.keys(was[i] ?? {}).map((key) => [key, x[key]])))).toEqual(was);
    same(now.runs, old.runs); same(now.items, old.items); same(now.ledger, old.ledger);
    expect(await newColumns()).toEqual([
      { name: 'leave_generation_run.until_month', is_nullable: 'YES', column_default: null },
      { name: 'leave_generation_run_item.earned_days', is_nullable: 'YES', column_default: null },
      { name: 'leave_generation_run_item.earning_method', is_nullable: 'YES', column_default: null },
    ]);
    expect((await db.client`select count(*)::int as n from leave_generation_run where until_month is not null`)[0].n).toBe(0);
    expect((await db.client`select count(*)::int as n from leave_generation_run_item where earning_method is not null or earned_days is not null`)[0].n).toBe(0);

    // 2. The web version before this one, in each group's own session; and each sees its own runs only.
    //    The application's own database role, which row security applies to; the connection of this test is the server's owner.
    const asApp = <T,>(session: SessionContext, work: (tx: Tx) => Promise<T>) => db.withTenant(session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
    for (const g of groups) {
      const t = g.session.tenantId;
      const [run] = await asApp(g.session, (tx) => tx.execute<{ id: string; until_month: number | null }>(sql`insert into leave_generation_run (tenant_id, actor_user_id, leave_year, target_mode) values (${t}::uuid, ${g.session.userId}::uuid, 2026, 'individual') returning id, until_month`));
      expect(run.until_month).toBeNull();
      expect([...await asApp(g.session, (tx) => tx.execute(sql`insert into leave_generation_run_item (tenant_id, run_id, employment_id, leave_type_id, outcome) values (${t}::uuid, ${run.id}::uuid, ${g.employment}::uuid, ${g.leaveType}::uuid, 'already_open') returning earning_method, earned_days`))]).toEqual([{ earning_method: null, earned_days: null }]);
      expect((await asApp(g.session, (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from leave_generation_run`)))[0].n).toBe(4);
    }

    // 3. The month's rule, for everyone.
    const g = groups[0], t = g.session.tenantId;
    const withMonth = (month: number | null) => db.client`insert into leave_generation_run (tenant_id, leave_year, target_mode, until_month) values (${t}::uuid, 2026, 'criteria', ${month})`.then(() => 'ok', (e: { code?: string }) => e.code);
    for (const [month, code] of [[1, 'ok'], [12, 'ok'], [null, 'ok'], [0, '23514'], [13, '23514'], [-1, '23514']] as const) expect(await withMonth(month), `month ${month}`).toBe(code);

    // 4. The queue: the kind keeps what it took, and takes the month as well.
    expect(await shape()).toEqual({ ...oldShape, untilMonth: 'number?', untilYear: 'number?' });
    const conforms = async (input: unknown) => (await db.client<{ ok: boolean }[]>`select app.bulk_job_input_conforms(input_shape, input_max_bytes, ${JSON.stringify(input)}::jsonb) as ok from bulk_job_kind where kind = 'leave_generation'`)[0].ok;
    const asBefore = { year: 2026, leaveTypeIds: [], targetMode: 'criteria', criteria: {} };
    expect(await conforms(asBefore)).toBe(true);
    expect(await conforms({ ...asBefore, year: 0, untilYear: 2026, untilMonth: 9 })).toBe(true);
    expect(await conforms({ ...asBefore, untilMonth: 'September' })).toBe(false);
    expect(await conforms({ ...asBefore, somethingElse: 1 })).toBe(false);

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
