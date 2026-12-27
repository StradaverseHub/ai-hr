/** Board c464e05a — migration 10760 over a POPULATED database (production's own rows are not known, so nothing here assumes the
 * tables are empty). A scratch database is brought to the migration before 10760, filled with submissions of two groups of
 * companies in every status, some for a payroll cycle and some for the regular payroll, with rows and history, and then upgraded
 * with the ordinary migrator. It proves:
 *  - every submission keeps every value it had, its payroll cycle with it, and none is "not chosen yet";
 *  - rows and history are untouched, and no history entry carries a cycle's name;
 *  - what the web version before this one writes still works: a new submission without the new column, and its submitter naming
 *    another cycle on a draft;
 *  - the new rules are on: no cycle beside "not chosen yet", and no unknown history action;
 *  - the status guard and the AI agent guards are still on the tables, and a second run of the migrator changes nothing.
 * Fictional rows only; hosted only. */
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { expect, it } from 'vitest';
import { createDb, type SessionContext } from '../db/client';

const TAG = '10760_payroll_txn_submission_cycle_by_hr';
const STATUSES = ['draft', 'submitted', 'resubmitted', 'in_review', 'returned', 'confirmed', 'transfer_failed', 'partly_transferred', 'transferred', 'rejected', 'withdrawn'];

it('keeps every stored submission as it is, with its payroll cycle, and takes what the version before still writes', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_txn_cycle_by_hr_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre10760-'));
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
    expect((await db.client`select count(*)::int as n from information_schema.columns where table_name = 'payroll_txn_submission' and column_name = 'cycle_pending'`)[0].n).toBe(0);

    const groups: { tenant: string; company: string; submitter: string; bonus: string; config: string; drafts: { regular: string; bonus: string } }[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), company = randomUUID(), person = randomUUID(), submitter = randomUUID(), worker = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${person}::uuid, ${tenant}::uuid, 'Fictional Clerk', ${`${randomUUID()}@fixture.test`}), (${worker}::uuid, ${tenant}::uuid, 'Fictional Worker', ${`${randomUUID()}@fixture.test`})`;
      await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${submitter}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${person}::uuid)`;
      const [employment] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${worker}::uuid, '2024-01-01', 'FX-1') returning id`;
      const [item] = await db.client<{ id: string }[]>`insert into pay_component (tenant_id, code, name, kind) values (${tenant}::uuid, 'COMM', 'Fictional COMM', 'allowance') returning id`;
      const [bonus] = await db.client<{ id: string }[]>`insert into payroll_cycle (tenant_id, company_id, name, run_type) values (${tenant}::uuid, ${company}::uuid, 'Fictional Bonus', 'bonus') returning id`;
      const [config] = await db.client<{ id: string }[]>`insert into payroll_txn_submission_config (tenant_id, name, active, version, created_by, updated_by) values (${tenant}::uuid, 'Fictional sites', true, 1, ${submitter}::uuid, ${submitter}::uuid) returning id`;
      await db.client`insert into payroll_txn_submission_config_pay_item (config_id, tenant_id, component_id, created_by) values (${config.id}::uuid, ${tenant}::uuid, ${item.id}::uuid, ${submitter}::uuid)`;
      await db.client`insert into payroll_txn_submitter_grant (tenant_id, config_id, app_user_id, company_id, active, created_by, updated_by) values (${tenant}::uuid, ${config.id}::uuid, ${submitter}::uuid, ${company}::uuid, true, ${submitter}::uuid, ${submitter}::uuid)`;
      const made: Record<string, string> = {};
      let seq = 0;
      for (const status of STATUSES) for (const cycle of [null, bonus.id]) {
        const [row] = await db.client<{ id: string }[]>`insert into payroll_txn_submission (tenant_id, company_id, config_id, pay_period, payroll_cycle_id, ref_year, ref_seq, reference, description, status, version, round, submitted_by, submitter_name, late)
          values (${tenant}::uuid, ${company}::uuid, ${config.id}::uuid, '2026-11', ${cycle}::uuid, 2026, ${++seq}, ${`TS-2026-${String(seq).padStart(5, '0')}`}, 'Fictional', ${status}, 4, ${status === 'draft' ? 0 : 1}, ${submitter}::uuid, 'Fictional Clerk', ${seq % 3 === 0}) returning id`;
        made[`${status}:${cycle ? 'bonus' : 'regular'}`] = row.id;
        // The row's own guard lets only the submitter write one, and only on a draft.
        await db.client.begin(async (tx) => { await tx`set local session_replication_role = replica`; await tx`insert into payroll_txn_submission_line (tenant_id, submission_id, company_id, submitter_user_id, line_no, employment_id, employee_code, employee_name, component_id, txn_date, amount)
          values (${tenant}::uuid, ${row.id}::uuid, ${company}::uuid, ${submitter}::uuid, 1, ${employment.id}::uuid, 'FX-1', 'Fictional Worker', ${item.id}::uuid, '2026-11-10', 12.50)`; });
        for (const action of ['created', 'checked']) await db.client`insert into payroll_txn_submission_action (tenant_id, submission_id, company_id, submitter_user_id, action, actor_user_id, actor_name, round)
          values (${tenant}::uuid, ${row.id}::uuid, ${company}::uuid, ${submitter}::uuid, ${action}, ${submitter}::uuid, 'Fictional Clerk', 0)`;
      }
      groups.push({ tenant, company, submitter, bonus: bonus.id, config: config.id, drafts: { regular: made['draft:regular'], bonus: made['draft:bonus'] } });
    }

    const table = async (relation: string, without: string) =>
      (await db.client.unsafe(`select to_jsonb(t) ${without} as value from public.${relation} t order by id`)).map((r) => r.value as Record<string, unknown>);
    const kept = async () => ({ submissions: await table('payroll_txn_submission', `- 'cycle_pending'`), lines: await table('payroll_txn_submission_line', ''), actions: await table('payroll_txn_submission_action', `- 'cycle_name'`) });
    const old = await kept();
    expect(old.submissions).toHaveLength(2 * 2 * STATUSES.length);
    expect(old.submissions.filter((x) => x.payroll_cycle_id !== null)).toHaveLength(2 * STATUSES.length);

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 1. Everything as it was, and nothing "not chosen yet".
    const now = await kept();
    const same = (rows: Record<string, unknown>[], was: Record<string, unknown>[]) => expect(rows.map((x, i) => Object.fromEntries(Object.keys(was[i] ?? {}).map((key) => [key, x[key]])))).toEqual(was);
    same(now.submissions, old.submissions);
    same(now.lines, old.lines);
    same(now.actions, old.actions);
    expect(await db.client`select cycle_pending as pending, count(*)::int as n from payroll_txn_submission group by 1`).toMatchObject([{ pending: false, n: old.submissions.length }]);
    expect((await db.client`select count(*)::int as n from payroll_txn_submission_action where cycle_name is not null`)[0].n).toBe(0);

    // 2. The guards, on.
    const triggers = await db.client<{ name: string; state: string }[]>`select tgrelid::regclass::text || ' ' || tgname as name, tgenabled::text as state from pg_trigger
      where tgrelid in ('public.payroll_txn_submission'::regclass, 'public.payroll_txn_submission_action'::regclass) and not tgisinternal order by 1`;
    expect(triggers.map((t) => t.name)).toEqual(expect.arrayContaining(['payroll_txn_submission payroll_txn_submission_guard', 'payroll_txn_submission a_ai_agent_no_decision', 'payroll_txn_submission_action a_ai_agent_no_decision']));
    expect(new Set(triggers.map((t) => t.state))).toEqual(new Set(['O']));

    // 3. The web version before this one, under the submitter's own session.
    for (const g of groups) {
      const session = { tenantId: g.tenant, userId: g.submitter, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] } as unknown as SessionContext;
      const naming = (id: string, cycle: string | null) => db.withTenant(session, (tx) => tx.execute(sql`update payroll_txn_submission set payroll_cycle_id = ${cycle}::uuid, version = version + 1 where id = ${id}::uuid returning cycle_pending`));
      expect(await naming(g.drafts.regular, g.bonus)).toMatchObject([{ cycle_pending: false }]);
      expect(await naming(g.drafts.bonus, null)).toMatchObject([{ cycle_pending: false }]);
      const [fresh] = await db.withTenant(session, (tx) => tx.execute<{ cycle_pending: boolean }>(sql`insert into payroll_txn_submission (tenant_id, company_id, config_id, pay_period, payroll_cycle_id, ref_year, ref_seq, reference, submitted_by, submitter_name)
        values (${g.tenant}::uuid, ${g.company}::uuid, ${g.config}::uuid, '2026-12', ${g.bonus}::uuid, 2026, 900, 'TS-2026-00900', ${g.submitter}::uuid, 'Fictional Clerk') returning cycle_pending`));
      expect(fresh.cycle_pending).toBe(false);
    }

    // 4. The new rules, for everyone.
    const refused = (statement: Promise<unknown>) => statement.then(() => 'ok', (e: { code?: string }) => e.code);
    const g = groups[0];
    expect(await refused(db.client`insert into payroll_txn_submission (tenant_id, company_id, pay_period, payroll_cycle_id, cycle_pending, ref_year, ref_seq, reference, submitted_by, submitter_name)
      values (${g.tenant}::uuid, ${g.company}::uuid, '2026-12', ${g.bonus}::uuid, true, 2026, 901, 'TS-2026-00901', ${g.submitter}::uuid, 'Fictional Clerk')`)).toBe('23514');
    for (const [action, cycle, code] of [['cycle_chosen', 'Fictional Bonus', 'ok'], ['cycle_chosen', null, 'ok'], ['confirmed', 'Fictional Bonus', '23514'], ['something_else', null, '23514']] as const) {
      expect(await refused(db.client`insert into payroll_txn_submission_action (tenant_id, submission_id, company_id, submitter_user_id, action, actor_user_id, actor_name, round, cycle_name)
        values (${g.tenant}::uuid, ${g.drafts.regular}::uuid, ${g.company}::uuid, ${g.submitter}::uuid, ${action}, ${g.submitter}::uuid, 'Fictional', 1, ${cycle})`), `${action} ${cycle}`).toBe(code);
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
