/** Board ea12f4c1 — migration 10910 (Entitlement Type) over a POPULATED database. A scratch database is brought to the migration
 * before 10910, filled with leave types of two groups of companies, their tables and their ledger, and then upgraded with the
 * ordinary migrator. It proves:
 *  - a leave type becomes No Balance only when every one of the conditions holds: each condition is broken alone, on a type that
 *    is otherwise the same as one that is marked, and that type stays Balance-Based;
 *  - one group's records never decide for the other's types;
 *  - every other column of every leave type, every table and every ledger row is as it was;
 *  - what the web version before this one writes still works, and is stored as Balance-Based; only the two values are accepted;
 *  - the backfill reads the ledger once, however large it is, and stops when row security would hide rows from it;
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
import { noBalanceRefusedFor } from '../lib/leave-entitlement-type';
import { changedBy10950, minimumAfter10950 } from './helpers/leave-minimum-10950';
import { tickedBy11220 } from './helpers/leave-replaces-annual-11220';

const TAG = '10910_leave_entitlement_type';
const SEVEN = ['annual', 'sick', 'hospitalization', 'maternity', 'paternity', 'emergency', 'replacement'];
/** Ledger rows of a leave type the backfill has no question about. */
const OTHER_LEDGER_ROWS = 60_000;

type Row = Record<string, unknown>;
type Fixture = {
  /** What is different from the plain unpaid type; also the code. */
  key: string;
  expected: 'balance' | 'none';
  columns?: Row;
  table?: 'running' | 'stopped';
  /** Days in the ledger, per employee. */
  ledger?: number[][];
  /** The key of the type it takes its days from. */
  source?: string;
};

/** Every type starts as the plain one: unpaid, unpaid leave allowed, nothing else set. */
const FIXTURES: Fixture[] = [
  { key: 'PLAIN', expected: 'none' },
  { key: 'PLAIN_INACTIVE', expected: 'none', columns: { archived_at: '2026-01-05T00:00:00Z' } },
  { key: 'IS_PAID', expected: 'balance', columns: { paid: true } },
  { key: 'NO_UNPAID_ALLOWED', expected: 'balance', columns: { allow_unpaid_leave: false } },
  { key: 'HAS_TABLE', expected: 'balance', table: 'running' },
  { key: 'HAS_STOPPED_TABLE', expected: 'balance', table: 'stopped' },
  { key: 'RULE_ON', expected: 'balance', columns: { override_rules: [{ trigger: 'insufficient_balance', action: 'convert_to_unpaid', enabled: true }] } },
  { key: 'SECOND_RULE_ON', expected: 'balance', columns: { override_rules: [{ trigger: 'notice', action: 'x', enabled: false }, { trigger: 'insufficient_balance', action: 'x', enabled: true }] } },
  { key: 'RULE_OFF', expected: 'none', columns: { override_rules: [{ trigger: 'insufficient_balance', action: 'convert_to_unpaid', enabled: false }] } },
  { key: 'RULES_EMPTY', expected: 'none', columns: { override_rules: [] } },
  { key: 'TAKES_FROM_ANOTHER', expected: 'balance', source: 'LENDS' },
  { key: 'LENDS', expected: 'balance' },
  { key: 'PER_EVENT', expected: 'balance', columns: { event_days_per_event: 3, year_cycle_override: 'event' } },
  { key: 'CALENDAR_CYCLE', expected: 'none', columns: { year_cycle_override: 'c2c' } },
  { key: 'HOLDS_DAYS', expected: 'balance', ledger: [[2]] },
  { key: 'OWES_DAYS', expected: 'balance', ledger: [[-1.5]] },
  { key: 'ONE_OF_TWO_HOLDS', expected: 'balance', ledger: [[3, -3], [0.5]] },
  { key: 'TWO_THAT_CANCEL_OUT', expected: 'balance', ledger: [[3], [-3]] },
  { key: 'NOTHING_LEFT', expected: 'none', ledger: [[3, -1, -2], [1, -1]] },
  { key: 'ZERO_ROW', expected: 'none', ledger: [[0]] },
  // Negative balance is ignored: with unpaid leave allowed it already decides nothing.
  { key: 'NEGATIVE_ALLOWED', expected: 'none', columns: { allow_negative_balance: true, max_negative_balance: 3 } },
  { key: 'WITH_CONDITIONS', expected: 'none', columns: { eligibility: { gender: ['female'] }, probation_eligibility: 'confirmed_only' } },
  // What the type is: by its role whatever its code, and by the seeded code only without a role.
  ...SEVEN.map((role): Fixture => ({ key: `X_${role.toUpperCase()}`, expected: 'balance', columns: { role } })),
  ...SEVEN.map((role): Fixture => ({ key: role.toUpperCase(), expected: 'balance' })),
  { key: 'X_MARRIAGE', expected: 'none', columns: { role: 'marriage' } },
];
/** Another kind of leave under a seeded code: the role decides, so it may be marked. In the second group only (one code each). */
const RENAMED: Fixture = { key: 'ANNUAL', expected: 'none', columns: { role: 'marriage' } };

it('marks a leave type No Balance only when every day of it is already unpaid, and changes nothing else', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_entitlement_type_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre10910-'));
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
    const column = async () => (await db.client`select is_nullable, column_default from information_schema.columns where table_name = 'leave_type' and column_name = 'entitlement_type'`).map((r) => ({ ...r }));
    expect(await column()).toEqual([]);

    const groups: { session: SessionContext; ids: Map<string, string>; fixtures: Fixture[] }[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), company = randomUUID(), hr = randomUUID(), user = randomUUID(), workers = [randomUUID(), randomUUID()];
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      for (const [id, label] of [[hr, 'Fictional Officer'], [workers[0], 'Fictional Worker One'], [workers[1], 'Fictional Worker Two']])
        await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${id}::uuid, ${tenant}::uuid, ${label}, ${`${randomUUID()}@fixture.test`})`;
      await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${user}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${hr}::uuid)`;
      await db.client`insert into role_assignment (tenant_id, app_user_id, role) values (${tenant}::uuid, ${user}::uuid, 'hr_admin')`;
      const employments: string[] = [];
      for (const [i, worker] of workers.entries())
        employments.push((await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${worker}::uuid, '2024-01-01', ${`FX-${i + 1}`}) returning id`)[0].id);
      // The second group has the plain types only, under the same codes: the first group's tables, borrowers and days are not theirs.
      const fixtures = n === 1 ? FIXTURES : [...FIXTURES.filter((f) => ['HAS_TABLE', 'LENDS', 'HOLDS_DAYS', 'IS_PAID'].includes(f.key)).map((f): Fixture => ({ key: f.key, expected: 'none' })), RENAMED];
      const ids = new Map<string, string>();
      for (const f of fixtures) {
        const id = randomUUID(); ids.set(f.key, id);
        await db.client`insert into leave_type ${db.client({ id, tenant_id: tenant, code: f.key, name: `Fictional ${f.key} Leave`, paid: false, allow_unpaid_leave: true })}`;
        for (const [name_, value] of Object.entries(f.columns ?? {})) {
          const isJson = typeof value === 'object';
          await db.client.unsafe(`update leave_type set ${name_} = ${isJson ? '$1::text::jsonb' : '$1'} where id = $2`, [isJson ? JSON.stringify(value) : (value as string), id]);
        }
        if (f.table) await db.client`insert into entitlement_template (tenant_id, lineage_id, leave_type_id, name, service_bands, valid_from, valid_to)
          values (${tenant}::uuid, ${randomUUID()}::uuid, ${id}::uuid, ${`Fictional ${f.key}`}, '[{"minYears":0,"days":5}]'::jsonb, '2025-01-01', ${f.table === 'stopped' ? '2025-06-01' : null})`;
        for (const [who, entries] of (f.ledger ?? []).entries()) for (const days of entries)
          await db.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on) values (${tenant}::uuid, ${employments[who]}::uuid, ${id}::uuid, 'adjustment', ${days}, '2026-01-01')`;
      }
      for (const f of fixtures) if (f.source) await db.client`update leave_type set balance_source_type_id = ${ids.get(f.source)!}::uuid where id = ${ids.get(f.key)!}::uuid`;
      if (n === 1) await db.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on)
        select ${tenant}::uuid, (array[${employments[0]}::uuid, ${employments[1]}::uuid])[1 + g % 2], ${ids.get('IS_PAID')!}::uuid, 'accrual', 0.5, date '2020-01-01' + (g % 2000) from generate_series(1, ${OTHER_LEDGER_ROWS}) g`;
      groups.push({ session: { tenantId: tenant, userId: user, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] } as unknown as SessionContext, ids, fixtures });
    }
    await db.client.unsafe('analyze public.leave_type, public.leave_ledger, public.entitlement_template');

    // 11070 (board a90db304), in the same run, adds the ledger's generation_run_id; its own upgrade test reads that column.
    // 11170 (board 80f9d462), in the same run too, adds employment.end_recorded_at; its own upgrade test reads that column.
    const digest = async (relation: string) => (await db.client.unsafe(`select count(*)::int as rows, md5(string_agg((to_jsonb(t) - 'generation_run_id' - 'end_recorded_at')::text, '|' order by id)) as digest from public.${relation} t`)).map((r) => ({ ...r }));
    const kept = async () => ({ ledger: await digest('leave_ledger'), tables: await digest('entitlement_template'), companies: await digest('company'), employments: await digest('employment') });
    const types = async () => new Map((await db.client`select to_jsonb(t) as value from public.leave_type t`).map((r) => [(r.value as Row).id as string, r.value as Row] as const));
    const old = await kept(), oldTypes = await types();
    expect(old.ledger[0].rows).toBeGreaterThan(OTHER_LEDGER_ROWS);

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 1. Each leave type, by the one thing that differs from the plain one.
    const now = await types();
    expect(now.size).toBe(oldTypes.size);
    for (const [index, g] of groups.entries())
      expect(Object.fromEntries(g.fixtures.map((f) => [f.key, now.get(g.ids.get(f.key)!)!.entitlement_type])), `group ${index + 1}`).toEqual(Object.fromEntries(g.fixtures.map((f) => [f.key, f.expected])));
    // The service refuses No Balance for the same types the migration leaves out by what they are.
    for (const row of now.values()) if (row.entitlement_type === 'none') expect(noBalanceRefusedFor(row as { role: string | null; code: string }), String(row.code)).toBe(false);
    for (const role of SEVEN) for (const row of [{ role, code: 'ZZ' }, { role: null, code: role.toUpperCase() }, { role: '', code: role }]) expect(noBalanceRefusedFor(row), JSON.stringify(row)).toBe(true);

    // 2. Nothing else moved. A marked type's rule version moves once, as for any change of its rules (later migrations add their
    //    own columns, so only the columns that were there are compared). 10950 (54667f1a), in the same run, gives each type the
    //    minimum days per application that stands for its durations, which moves the rule version once more. So does 11220
    //    (a57a182b) for the sick, hospitalization and maternity types it ticks.
    for (const [id, was] of oldTypes) {
      const is = now.get(id)!;
      expect(Object.fromEntries(Object.keys(was).map((key) => [key, is[key]])), String(was.code)).toEqual({ ...was, min_days_per_application: minimumAfter10950(was), rule_version: Number(was.rule_version) + (is.entitlement_type === 'none' ? 1 : 0) + (changedBy10950(was) ? 1 : 0) + (tickedBy11220(is) ? 1 : 0) });
    }
    expect(await kept()).toEqual(old);
    expect(await column()).toEqual([{ is_nullable: 'NO', column_default: "'balance'::text" }]);

    // 3. The web version before this one, in its own session and database role: it saves and creates leave types without the column.
    const asApp = <T,>(session: SessionContext, work: (tx: Tx) => Promise<T>) => db.withTenant(session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
    const g = groups[0], tenant = g.session.tenantId;
    const [created] = await asApp(g.session, (tx) => tx.execute<{ entitlement_type: string }>(sql`insert into leave_type (tenant_id, code, name, paid) values (${tenant}::uuid, 'NEW_FROM_BEFORE', 'Fictional New Leave', false) returning entitlement_type`));
    expect(created.entitlement_type).toBe('balance');
    const [renamed] = await asApp(g.session, (tx) => tx.execute<{ entitlement_type: string }>(sql`update leave_type set name = 'Fictional Renamed Leave', allow_unpaid_leave = false, paid = true where id = ${g.ids.get('PLAIN')!}::uuid returning entitlement_type`));
    expect(renamed.entitlement_type, 'a save of the version before is never refused for this column').toBe('none');
    for (const [value, code] of [['none', 'ok'], ['balance', 'ok'], ['unpaid', '23514'], [null, '23502']] as const)
      expect(await db.client`update leave_type set entitlement_type = ${value} where id = ${g.ids.get('RULE_OFF')!}::uuid`.then(() => 'ok', (e: { code?: string }) => e.code), String(value)).toBe(code);

    // 4. The backfill's own cost, and its stop. Both are undone.
    const chunks = readFileSync(join('db/migrations', TAG + '.sql'), 'utf8').split('--> statement-breakpoint').map((c) => c.trim());
    const [backfill, ...more] = chunks.filter((c) => /update\s+public\.leave_type/i.test(c));
    expect(more).toEqual([]);
    type Plan = { 'Relation Name'?: string; 'Actual Loops': number; Plans?: Plan[] };
    const undo = new Error('undone');
    let plan: { Plan: Plan; 'Execution Time': number } | undefined, stopped: string | undefined;
    await db.client.begin(async (tx) => {
      await tx.unsafe(`update leave_type set entitlement_type = 'balance'`);
      const [row] = await tx.unsafe(`explain (analyze, format json) ${backfill}`);
      plan = (row['QUERY PLAN'] as { Plan: Plan; 'Execution Time': number }[])[0];
      throw undo;
    }).catch((e) => { if (e !== undo) throw e; });
    const reads = (node: Plan): Plan[] => [...(node['Relation Name'] === 'leave_ledger' ? [node] : []), ...(node.Plans ?? []).flatMap(reads)];
    console.log('ENTITLEMENT_TYPE_BACKFILL ' + JSON.stringify({ ledgerRows: old.ledger[0].rows, ms: plan!['Execution Time'], ledgerReads: reads(plan!.Plan).length }));
    expect(reads(plan!.Plan)).toHaveLength(1);
    expect(plan!['Execution Time']).toBeLessThan(5_000);
    for (const relation of ['leave_type', 'leave_ledger', 'entitlement_template']) {
      await db.client.begin(async (tx) => {
        await tx.unsafe(`alter table public.${relation} force row level security`);
        stopped = await tx.savepoint((inner) => inner.unsafe(chunks[0])).then(() => 'ran', (e: { code?: string }) => e.code);
        throw undo;
      }).catch((e) => { if (e !== undo) throw e; });
      expect(stopped, `row security forced on ${relation}`).toBe('55000');
    }

    // 5. Once only.
    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger(), after = await types();
    expect(applied).toHaveLength(journal.entries.length);
    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect(await ledger()).toEqual(applied);
    expect(await types()).toEqual(after);
  } finally {
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(before, { recursive: true, force: true });
  }
}, 420_000);
