/** Board 80f9d462 — migration 11170 over a POPULATED database. A scratch database is brought to the migration before 11170, filled
 * with the leave types, employments and ledger rows of two groups of companies, and then upgraded with the ordinary migrator. It proves:
 *  - every leave type, archived ones too, gets one rule: both ticks on, from the day after, with its Leave Cycle and whether its days
 *    are a legal minimum (owner decisions D1 and D2); every stored row is as it was, and no last day counts as recorded now (D6);
 *  - what the web version before this one writes still works, and the database adds what that version does not know: the rule of a
 *    new leave type, the rule of a changed Leave Cycle, and the time a last day was recorded, changed or taken back;
 *  - each group of companies sees its own rules only, only an administrator adds one, and nobody changes or deletes one;
 *  - a rule never joins a leave type or a login of another customer, and a second run of the migrator changes nothing;
 *  - from a much earlier level, in one run with every migration in between and with later writes to the same tables, no column is lost.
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
import { tickedBy11220 } from './helpers/leave-replaces-annual-11220';

const TAG = '11170_leave_type_proration_rule';

type Row = Record<string, unknown>;
type Group = { hr: SessionContext; employee: SessionContext; tenant: string; user: string; types: Record<string, string>; stays: string; left: string };
type World = { db: ReturnType<typeof createDb>; groups: Group[]; entries: { idx: number; when: number; tag: string }[]; folder: string; rows: (relation: string) => Promise<Row[]> };
// code, name, role, Leave Cycle, archived, and whether its days are a legal minimum.
const KINDS: [string, string, string | null, string | null, boolean, boolean][] = [
  ['ANNUAL', 'Annual Leave', 'annual', 'a2c', false, false],
  ['SICK', 'Medical Leave', 'sick', null, false, true],
  ['STUDY', 'Fictional Study Leave', null, 'c2c', false, false],
  ['OLD', 'Fictional Old Leave', null, null, true, false],
];

/** A scratch database with every migration before `until`, filled with two groups of companies. `folder` is an empty one of its own. */
async function filled(until: string, work: (world: World) => Promise<void>): Promise<void> {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_leave_proration_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const folder = mkdtempSync(join(tmpdir(), 'aihr-pre11170-'));
  const { entries } = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as Pick<World, 'entries'>;
  const start = entries.findIndex((entry) => entry.tag === until);
  expect(start).toBeGreaterThan(0);
  let target: World['db'] | undefined;
  try {
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    target = createDb(destinationUrl.toString(), { max: 1 });
    const db = target;
    await migrate(db.db, { migrationsFolder: migrationsIn(join(folder, 'before'), entries.slice(0, start)) });
    const groups: Group[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), company = randomUUID(), hr = randomUUID(), user = randomUUID(), worker = randomUUID(), workerUser = randomUUID(), leaver = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      for (const [id, fullName] of [[hr, 'Fictional Officer'], [worker, 'Fictional Worker'], [leaver, 'Fictional Leaver']]) await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${id}::uuid, ${tenant}::uuid, ${fullName}, ${`${randomUUID()}@fixture.test`})`;
      await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${user}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${hr}::uuid), (${workerUser}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${worker}::uuid)`;
      await db.client`insert into role_assignment (tenant_id, app_user_id, role) values (${tenant}::uuid, ${user}::uuid, 'hr_admin'), (${tenant}::uuid, ${workerUser}::uuid, 'employee')`;
      const [stays] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${worker}::uuid, '2024-01-01', 'FX-1') returning id`;
      const [left] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code, terminated_on) values (${tenant}::uuid, ${company}::uuid, ${leaver}::uuid, '2024-01-01', 'FX-2', '2026-06-30') returning id`;
      const types: Record<string, string> = {};
      for (const [code, name, role, cycle, archived] of KINDS) {
        const [row] = await db.client<{ id: string }[]>`insert into leave_type (tenant_id, code, name, role, paid, accrual_method, year_cycle_override, archived_at)
          values (${tenant}::uuid, ${code}, ${name}, ${role}, true, 'grant_on_hire_prorated', ${cycle}, ${archived ? '2025-01-01T00:00:00Z' : null}::timestamptz) returning id`;
        types[code] = row.id;
      }
      for (const employment of [stays.id, left.id]) await db.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on) values (${tenant}::uuid, ${employment}::uuid, ${types.STUDY}::uuid, 'accrual', 12, '2026-01-01')`;
      const session = (userId: string, role: string) => ({ tenantId: tenant, userId, roles: [role], grants: [{ role, companyId: null }] }) as unknown as SessionContext;
      groups.push({ hr: session(user, 'hr_admin'), employee: session(workerUser, 'employee'), tenant, user, types, stays: stays.id, left: left.id });
    }
    await work({ db, groups, entries, folder, rows: async (relation) => (await db.client.unsafe(`select to_jsonb(t) as value from public.${relation} t order by id`)).map((r) => r.value as Row) });
  } finally {
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(folder, { recursive: true, force: true });
  }
}
/** A migrations folder with these entries, and with statements of the test's own as the last one. */
function migrationsIn(folder: string, entries: World['entries'], last?: string): string {
  mkdirSync(join(folder, 'meta'), { recursive: true });
  for (const entry of entries) copyFileSync(join('db/migrations', entry.tag + '.sql'), join(folder, entry.tag + '.sql'));
  const end = entries.at(-1)!, own = { ...end, idx: end.idx + 1, when: end.when + 1, tag: 'the_test_itself' };
  if (last) writeFileSync(join(folder, own.tag + '.sql'), last);
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ version: '7', dialect: 'postgresql', entries: last ? [...entries, own] : entries }));
  return folder;
}
/** The stored columns of `was`, as they are now. */
const same = (found: Row[], was: Row[]) => expect(found.map((row, i) => Object.fromEntries(Object.keys(was[i]).map((key) => [key, row[key]])))).toEqual(was);

it('gives every leave type its first rule for the day after, moves nothing, and keeps rules inside their own customer', () => filled(TAG, async ({ db, groups, entries, rows }) => {
  const table = async () => (await db.client`select to_regclass('public.leave_type_proration_rule')::text as name`)[0].name;
  expect(await table()).toBeNull();
  const kept = async () => ({ types: await rows('leave_type'), ledger: await rows('leave_ledger'), employments: await rows('employment') });
  const old = await kept();
  expect([old.types.length, old.ledger.length, old.employments.length]).toEqual([8, 4, 4]);

  await migrate(db.db, { migrationsFolder: 'db/migrations' });

  // 1. One rule for each leave type, from the day after, and nothing else changed.
  const [day] = await db.client<{ today: string; next: string }[]>`select ((now() at time zone 'Asia/Kuala_Lumpur')::date)::text as today, ((now() at time zone 'Asia/Kuala_Lumpur')::date + 1)::text as next`;
  const history = async (type: string) => (await db.client`select cycle, prorate_joiners as joiners, prorate_leavers as leavers, keeps_full_days as keeps, effective_from::text as day, saved_by as by
    from leave_type_proration_rule where leave_type_id = ${type}::uuid order by effective_from, saved_at`).map((r) => [r.cycle, r.joiners, r.leavers, r.keeps, r.day, r.by]);
  expect(await table()).toBe('leave_type_proration_rule');
  expect((await db.client`select count(*)::int as n from leave_type_proration_rule`)[0].n).toBe(8);
  for (const g of groups) for (const [code, , , cycle, , keeps] of KINDS) expect(await history(g.types[code]), code).toEqual([[cycle, true, true, keeps, day.next, null]]);
  const now = await kept();
  // 11220 (board a57a182b), in the same run, ticks the sick leave type, which moves its rule version once.
  same(now.types, old.types.map((row) => ({ ...row, rule_version: Number(row.rule_version) + (tickedBy11220(row) ? 1 : 0) }))); same(now.ledger, old.ledger); same(now.employments, old.employments);
  expect(now.employments.map((row) => row.end_recorded_at), 'also not for whoever has a last day already').toEqual([null, null, null, null]);
  expect((await db.client`select relrowsecurity as on from pg_class where oid = 'public.leave_type_proration_rule'::regclass`)[0].on).toBe(true);
  expect((await db.client`select privilege_type as p from information_schema.role_table_grants where table_name = 'leave_type_proration_rule' and grantee = 'ai_hr_app' order by 1`).map((r) => r.p)).toEqual(['INSERT', 'SELECT']);

  // 2. In each group's own session, under the application's own role. The connection of this test is the server's owner.
  const asApp = <T,>(session: SessionContext, work: (tx: Tx) => Promise<T>) => db.withTenant(session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
  const code = (work: Promise<unknown>) => work.then(() => 'ok', (e: { code?: string; cause?: { code?: string } }) => e.cause?.code ?? e.code);
  const add = (session: SessionContext, tenant: string, type: string, by: string | null = null) => code(asApp(session, (tx) => tx.execute(sql`insert into leave_type_proration_rule (leave_type_id, tenant_id, prorate_joiners, prorate_leavers, keeps_full_days, effective_from, saved_by)
    values (${type}::uuid, ${tenant}::uuid, false, true, false, ${day.next}::date, ${by}::uuid)`)));
  const [first, second] = groups;
  expect(await add(first.employee, first.tenant, first.types.STUDY), 'an employee').toBe('42501');
  expect(await add(first.hr, second.tenant, second.types.STUDY), 'another customer\'s row').toBe('42501');
  expect(await add(first.hr, first.tenant, second.types.STUDY), 'another customer\'s leave type').toBe('23503');
  expect(await add(first.hr, first.tenant, first.types.STUDY, second.user), 'another customer\'s login').toBe('23503');
  expect(await add(first.hr, first.tenant, first.types.STUDY, first.user)).toBe('ok');
  for (const g of groups) for (const session of [g.hr, g.employee]) {
    const seen = [...await asApp(session, (tx) => tx.execute<{ id: string }>(sql`select distinct leave_type_id as id from leave_type_proration_rule`))].map((r) => r.id).sort();
    expect(seen).toEqual(Object.values(g.types).sort());
  }
  expect(await code(asApp(first.hr, (tx) => tx.execute(sql`update leave_type_proration_rule set prorate_joiners = false`)))).toBe('42501');
  expect(await code(asApp(first.hr, (tx) => tx.execute(sql`delete from leave_type_proration_rule`)))).toBe('42501');

  // 3. The web version before this one knows no rule. What it writes goes on, and the database adds the rest.
  const act = (work: ReturnType<typeof sql>) => code(asApp(first.hr, (tx) => tx.execute(work)));
  const made = randomUUID();
  expect(await act(sql`insert into leave_type (id, tenant_id, code, name, paid, accrual_method) values (${made}::uuid, ${first.tenant}::uuid, 'NEW', 'Fictional New Leave', true, 'grant_on_hire_prorated')`)).toBe('ok');
  expect(await history(made)).toEqual([[null, true, true, false, day.today, first.user]]);
  expect(await act(sql`update leave_type set year_cycle_override = 'a2a' where id = ${first.types.STUDY}::uuid`)).toBe('ok');
  expect((await history(first.types.STUDY)).at(-1), 'the ticks as they were, never before the last rule').toEqual(['a2a', false, true, false, day.next, first.user]);
  expect(await act(sql`update leave_type set name = 'Fictional New Name', year_cycle_override = 'a2a' where id = ${first.types.STUDY}::uuid`)).toBe('ok');
  expect(await history(first.types.STUDY)).toHaveLength(3);
  expect(await act(sql`delete from leave_type where id = ${made}::uuid`)).toBe('ok');
  expect(await history(made)).toEqual([]);

  const recorded = async (id: string) => (await db.client`select end_recorded_at is not null as v from employment where id = ${id}::uuid`)[0].v as boolean;
  const reset = () => db.client`update employment set end_recorded_at = null`;
  for (const [set, expected] of [
    [`employee_code = 'FX-9'`, false], [`resignation_date = '2026-09-30'`, true], [`last_working_date = '2026-09-15'`, false], [`terminated_on = '2026-09-30'`, false], [`terminated_on = '2026-08-31'`, true],
    [`terminated_on = null, resignation_date = null`, true], [`last_working_date = null`, true],
  ] as const) {
    await reset();
    await db.client.unsafe(`update employment set ${set} where id = '${first.stays}'`);
    expect(await recorded(first.stays), set).toBe(expected);
  }
  expect(await recorded(first.left), 'nobody else').toBe(false);

  const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
  const applied = await ledger(), after = await kept(), rules = await rows('leave_type_proration_rule');
  expect(applied).toHaveLength(entries.length);
  await migrate(db.db, { migrationsFolder: 'db/migrations' });
  expect(await ledger()).toEqual(applied);
  expect([await kept(), await rows('leave_type_proration_rule')]).toEqual([after, rules]);
}), 420_000);

/** The level of an installation that takes this migration together with the fifty and more before it: the drizzle migrator applies them
 * all in ONE transaction. The version trigger of leave_type rewrites a row with the columns it saw first in that transaction
 * (jsonb_populate_record in app.teras_bump_version), and a table with trigger events waiting cannot be altered. So the run ends with
 * statements of a later migration: they write to both tables this one touches, after its column was added. */
const EARLIER_LEVEL = '10430_leave_stand_in_final_decision';
it('in one run from an earlier level, with a later migration that writes to the same tables, no new column is emptied', async () => {
  const { entries: all } = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as Pick<World, 'entries'>;
  const next = all[all.findIndex((entry) => entry.tag === EARLIER_LEVEL) + 1];
  await filled(next.tag, async ({ db, groups, entries, folder, rows }) => {
    const applied = async () => Number((await db.client`select count(*)::int as n from drizzle.__drizzle_migrations`)[0].n);
    const old = { ledger: await rows('leave_ledger'), employments: await rows('employment'), types: await rows('leave_type') };
    expect([old.types.length, old.ledger.length, old.employments.length]).toEqual([8, 4, 4]);
    const level = await applied();
    expect(entries.length - level, 'migrations in the run').toBeGreaterThan(50);
    const [first] = groups;
    await migrate(db.db, { migrationsFolder: migrationsIn(join(folder, 'run'), entries, [
      "UPDATE public.leave_type SET name = name || ' 2'",
      "UPDATE public.leave_type SET year_cycle_override = 'a2a' WHERE code = 'STUDY'",
      `UPDATE public.employment SET resignation_date = '2026-12-31' WHERE id = '${first.stays}'`,
      "UPDATE public.employment SET employee_code = employee_code || '-2'",
    ].join(';\n--> statement-breakpoint\n') + ';') });
    expect(await applied()).toBe(entries.length + 1);

    // The new column, after a later statement changed the row once more.
    const employments = await rows('employment');
    expect(employments.map((row) => [row.id, row.end_recorded_at !== null])).toEqual(employments.map((row) => [row.id, row.id === first.stays]));
    same(employments.map((row) => ({ ...row, employee_code: String(row.employee_code).replace(/-2$/, ''), resignation_date: null, updated_at: null })), old.employments.map((row) => ({ ...row, updated_at: null })));
    same((await rows('leave_ledger')), old.ledger);

    // One rule for each leave type from the day after, and the changed Leave Cycle as a rule of its own.
    const [day] = await db.client<{ next: string }[]>`select ((now() at time zone 'Asia/Kuala_Lumpur')::date + 1)::text as next`;
    const rules = await db.client`select t.code, r.cycle, r.prorate_joiners as joiners, r.prorate_leavers as leavers, r.keeps_full_days as keeps, r.effective_from::text as day
      from leave_type_proration_rule r join leave_type t on t.id = r.leave_type_id order by t.tenant_id, t.code, r.effective_from, r.saved_at`;
    const expected = [...KINDS].sort((a, b) => (a[0] < b[0] ? -1 : 1)).flatMap(([code, , , cycle, , keeps]) => {
      const rule = { code, cycle, joiners: true, leavers: true, keeps, day: day.next };
      return code === 'STUDY' ? [rule, { ...rule, cycle: 'a2a' }] : [rule];
    });
    expect(rules.map((row) => ({ ...row }))).toEqual([...expected, ...expected]);

    // Every column the run added to a leave type holds its own default on each row, although each row was written after it.
    const columns = Object.keys((await rows('leave_type'))[0]).filter((key) => !(key in old.types[0]));
    expect(columns.length, 'columns the run adds to leave_type').toBeGreaterThan(3);
    const required = (await db.client<{ name: string }[]>`select column_name as name from information_schema.columns
      where table_schema = 'public' and table_name = 'leave_type' and is_nullable = 'NO' and column_name in ${db.client(columns)}`).map((row) => row.name);
    expect(required).toEqual(expect.arrayContaining(['entitlement_type', 'half_shift_full_deduction', 'reason_shown']));
    for (const row of await rows('leave_type')) {
      expect(String(row.name)).toMatch(/ 2$/);
      for (const column of required) expect(row[column], `${row.code}: ${column}`).not.toBeNull();
      // 11220 writes its tick in the same run, and the later statements above keep it.
      expect(row.replaces_annual_leave, `${row.code}: replaces_annual_leave`).toBe(row.code === 'SICK');
    }
  });
}, 420_000);
