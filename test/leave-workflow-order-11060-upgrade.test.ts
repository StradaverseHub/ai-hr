/** Board 86f2a191 — migration 11060 (approval workflows as one ordered list) over a POPULATED database. A scratch database is brought
 * to the migration before 11060, filled with accounts of every kind, and then upgraded with the ordinary migrator. It proves:
 *  - an account with nothing to convert (no active assignment, no current rule, and either no active workflow or a default) uses the
 *    order from now on: its default first and for all companies, the other active ones below it, the inactive ones without a place;
 *  - every other account is left alone: no order row, no code, no place, no company;
 *  - the default and a workflow that a leave type chose are marked as used, so they are never deleted as unused;
 *  - every other column of every workflow, assignment, rule, leave type and approval step is as it was;
 *  - what the web version before this one writes still works, in both kinds of account;
 *  - the rows are found by row security's owner only: forced row security, or another approver function than 10870's, stops the
 *    migration before it changes anything;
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

const TAG = '11060_leave_workflow_order';
const ADDED = ['code', 'priority', 'all_companies', 'eligibility'];
type Row = Record<string, unknown>;
type Template = { name: string; active?: boolean; isDefault?: boolean; chosen?: boolean };
/** `list`: each workflow by name with its code, its place and whether it is for all companies; null for an account that is left alone. */
type Account = { key: string; templates: Template[]; assignment?: 'active' | 'inactive'; rule?: 'current' | 'superseded'; list: [string, string, number | null, boolean][] | null; used: string[] };

const D: Template = { name: 'Default', isDefault: true };
const ACCOUNTS: Account[] = [
  { key: 'a default, others, an inactive one and one a leave type chose', templates: [{ name: 'First made' }, D, { name: 'Chosen', chosen: true }, { name: 'Inactive', active: false }],
    list: [['Default', 'WF-001', 1, true], ['First made', 'WF-002', 2, true], ['Chosen', 'WF-003', 3, true], ['Inactive', 'WF-004', null, false]], used: ['Chosen', 'Default'] },
  { key: 'no workflow at all', templates: [], list: [], used: [] },
  { key: 'only inactive workflows', templates: [{ name: 'Old A', active: false }, { name: 'Old B', active: false }], list: [['Old A', 'WF-001', null, false], ['Old B', 'WF-002', null, false]], used: [] },
  { key: 'an assignment that is switched off', templates: [D], assignment: 'inactive', list: [['Default', 'WF-001', 1, true]], used: ['Default'] },
  { key: 'a rule that was replaced and never followed by another', templates: [D], rule: 'superseded', list: [['Default', 'WF-001', 1, true]], used: ['Default'] },
  { key: 'an active workflow and no default', templates: [{ name: 'Waiting' }], list: null, used: [] },
  { key: 'an active assignment', templates: [D, { name: 'Assigned' }], assignment: 'active', list: null, used: [] },
  { key: 'a current rule', templates: [D, { name: 'By rule' }], rule: 'current', list: null, used: [] },
];

it('gives an order to the accounts with nothing to convert and leaves every other one alone', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_workflow_order_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre11060-'));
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

    const accounts: { account: Account; tenant: string; company: string; session: SessionContext; ids: Map<string, string> }[] = [];
    for (const account of ACCOUNTS) {
      const tenant = randomUUID(), company = randomUUID(), hr = randomUUID(), user = randomUUID(), type = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, 'Fictional Group')`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${hr}::uuid, ${tenant}::uuid, 'Fictional Officer', ${`${randomUUID()}@fixture.test`})`;
      await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${user}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${hr}::uuid)`;
      await db.client`insert into role_assignment (tenant_id, app_user_id, role) values (${tenant}::uuid, ${user}::uuid, 'hr_admin')`;
      await db.client`insert into leave_type (id, tenant_id, code, name, paid) values (${type}::uuid, ${tenant}::uuid, 'ANNUAL', 'Fictional Annual Leave', true)`;
      const ids = new Map<string, string>();
      for (const [i, t] of account.templates.entries()) {
        const id = randomUUID(); ids.set(t.name, id);
        await db.client`insert into leave_approval_template (id, tenant_id, name, levels, active, is_tenant_default, created_at)
          values (${id}::uuid, ${tenant}::uuid, ${t.name}, '["direct_manager","hr_admin"]'::jsonb, ${t.active !== false}, ${t.isDefault === true}, ${`2026-01-0${i + 1}T00:00:00Z`}::timestamptz)`;
        if (t.chosen) await db.client`update leave_type set approval_template_id = ${id}::uuid where id = ${type}::uuid`;
      }
      const last = [...ids.values()].at(-1);
      if (account.assignment) await db.client`insert into leave_approval_policy (tenant_id, company_id, leave_type_id, levels, template_id, active)
        values (${tenant}::uuid, ${company}::uuid, ${type}::uuid, '[]'::jsonb, ${last!}::uuid, ${account.assignment === 'active'})`;
      if (account.rule) await db.client`insert into leave_approval_rule (tenant_id, lineage_id, version, leave_type_id, company_ids, priority, template_id, superseded_at)
        values (${tenant}::uuid, ${randomUUID()}::uuid, 1, ${type}::uuid, array[${company}::uuid], 1, ${last!}::uuid, ${account.rule === 'superseded' ? '2026-02-01T00:00:00Z' : null}::timestamptz)`;
      accounts.push({ account, tenant, company, ids, session: { tenantId: tenant, userId: user, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] } as unknown as SessionContext });
    }

    // 11220 (board a57a182b), in the same run, adds leave_type.replaces_annual_leave; its own upgrade test reads that column.
    const digest = async (relation: string) => (await db.client.unsafe(`select count(*)::int as rows, md5(string_agg((to_jsonb(t) - 'replaces_annual_leave')::text, '|' order by id)) as digest from public.${relation} t`)).map((r) => ({ ...r }));
    const kept = async () => ({ policies: await digest('leave_approval_policy'), rules: await digest('leave_approval_rule'), types: await digest('leave_type'), companies: await digest('company') });
    const templates = async () => new Map((await db.client`select to_jsonb(t) as value from public.leave_approval_template t`).map((r) => [(r.value as Row).id as string, r.value as Row] as const));
    const old = await kept(), oldTemplates = await templates();
    expect(old.policies[0].rows).toBe(2);
    expect(old.rules[0].rows).toBe(2);

    // 1. It stops before it changes anything: with forced row security its owner would see no row, and another approver function than
    //    10870's would be lost.
    const chunks = readFileSync(join('db/migrations', TAG + '.sql'), 'utf8').split('--> statement-breakpoint').map((c) => c.trim());
    const undo = new Error('undone');
    const stops = async (first: string, chunk: string) => {
      let code: string | undefined;
      await db.client.begin(async (tx) => {
        await tx.unsafe(first);
        code = await tx.savepoint((inner) => inner.unsafe(chunk)).then(() => 'ran', (e: { code?: string }) => e.code);
        throw undo;
      }).catch((e) => { if (e !== undo) throw e; });
      return code;
    };
    for (const relation of ['leave_approval_template', 'leave_approval_policy', 'leave_approval_rule']) expect(await stops(`alter table public.${relation} force row level security`, chunks[0]), relation).toBe('55000');
    const guard = chunks.find((c) => c.includes('$source_guard$'))!;
    expect(await stops('select 1', guard)).toBe('ran');
    expect(await stops(`create or replace function app.leave_submission_approvers(p_subject uuid,p_approvers uuid[]) returns table(employment_id uuid,full_name text,employee_code text,position_title text)
      language sql stable as $f$ select null::uuid,null::text,null::text,null::text where false $f$`, guard)).toBe('55000');

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 2. Each account by itself.
    const now = await templates();
    const orders = new Map((await db.client`select tenant_id::text, version, started_by, report from public.leave_approval_workflow_order`).map((r) => [r.tenant_id as string, r]));
    const used = (await db.client`select tenant_id::text, template_id::text from public.leave_workflow_use`).map((r) => ({ ...r }) as { tenant_id: string; template_id: string });
    for (const { account, tenant, ids } of accounts) {
      const list = [...ids].map(([label, id]) => { const t = now.get(id)!; return [label, t.code, t.priority, t.all_companies]; });
      expect(orders.has(tenant), account.key).toBe(account.list !== null);
      expect(list.sort((a, b) => String(a[1]).localeCompare(String(b[1]))), account.key).toEqual(account.list ?? account.templates.map((t) => [t.name, null, null, false]));
      expect(used.filter((u) => u.tenant_id === tenant).map((u) => [...ids].find(([, id]) => id === u.template_id)![0]).sort(), account.key).toEqual(account.used);
      if (account.list) expect(orders.get(tenant), account.key).toMatchObject({ version: 1, started_by: null, report: { startedBy: '11060' } });
    }
    for (const t of now.values()) expect(t.eligibility).toEqual({});
    expect(await db.client`select * from public.leave_approval_template_company`).toHaveLength(0);

    // 3. Nothing else moved. A workflow that got a place counts it as a change of its own, once.
    for (const [id, was] of oldTemplates) {
      const is = now.get(id)!;
      expect(Object.fromEntries(Object.keys(was).map((key) => [key, is[key]])), String(was.name)).toEqual({ ...was, rule_version: Number(was.rule_version) + (is.code === null ? 0 : 1) });
      expect(Object.keys(is).filter((key) => !(key in was)).filter((key) => ADDED.includes(key)).sort()).toEqual([...ADDED].sort());
    }
    expect(await kept()).toEqual(old);

    // 4. The web version before this one, in its own session and database role: it makes, changes and removes workflows without the
    //    new columns. In an account with an order such a workflow covers nobody until HR says who it applies to.
    const asApp = <T,>(session: SessionContext, work: (tx: Tx) => Promise<T>) => db.withTenant(session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
    for (const { account, session, tenant, ids } of [accounts[0], accounts[6]]) {
      const [made] = await asApp(session, (tx) => tx.execute<Row>(sql`insert into leave_approval_template (tenant_id, name, levels) values (${tenant}::uuid, 'From before', '["hr_admin"]'::jsonb) returning id::text, code, priority, all_companies`));
      expect(made, account.key).toMatchObject({ code: null, priority: null, all_companies: false });
      const [changed] = await asApp(session, (tx) => tx.execute<Row>(sql`update leave_approval_template set name = 'Default, renamed', levels = '["hr_admin"]'::jsonb where id = ${ids.get('Default')!}::uuid returning name, priority`));
      expect(changed, account.key).toEqual({ name: 'Default, renamed', priority: account.list ? 1 : null });
      const [off] = await asApp(session, (tx) => tx.execute<Row>(sql`update leave_approval_template set active = false where id = ${ids.get(account.list ? 'First made' : 'Assigned')!}::uuid returning active`));
      expect(off, account.key).toEqual({ active: false });
      expect(Array.from(await asApp(session, (tx) => tx.execute(sql`delete from leave_approval_template where id = ${made.id}::uuid returning id`))), account.key).toHaveLength(1);
    }

    // 5. Once only.
    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger(), after = await templates();
    expect(applied).toHaveLength(journal.entries.length);
    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect(await ledger()).toEqual(applied);
    expect(await templates()).toEqual(after);
  } finally {
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(before, { recursive: true, force: true });
  }
}, 420_000);
