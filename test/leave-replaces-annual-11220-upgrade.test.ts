/** Board a57a182b — migration 11220 (approved Sick Leave takes its dates out of approved Annual Leave) over a POPULATED database. A
 * scratch database is brought to the migration before 11220, filled with leave types and applications of two groups of companies as
 * the build before could have left them, and then upgraded with the ordinary migrator. It proves:
 *  - which leave types get the tick, by role and code and never by name, archived ones included, each with one system event and one
 *    step of its rule version;
 *  - the list to read before a release, as it is written in scripts/list-leave-types-a57a182b.sql, says the same beforehand;
 *  - nothing else moved: every other column, every application, balance row, company and employment, and an old overlap of Annual and
 *    Sick Leave stays as it was;
 *  - a link leads only to an application of the same employment, and only a cancelled application carries one;
 *  - the new function answers nobody but the application's role, and nothing without a turn;
 *  - a leave type the build before creates has no tick;
 *  - a second run changes nothing, and the migration stops when row security would hide rows from it.
 * The same migration in one run with seventy before it, and a later one that writes to leave_type again: test/leave-proration-11170-
 * upgrade.test.ts. As the restricted owner on the installed roles: test/restricted-owner-release-upgrade.test.ts.
 * Fictional rows only; hosted only. */
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { expect, it } from 'vitest';
import { createDb } from '../db/client';
import { tickedBy11220 } from './helpers/leave-replaces-annual-11220';

const TAG = '11220_leave_replaces_annual_leave';
type Row = Record<string, unknown>;

/** code, name, role, Entitlement Type, archived, and whether the owner's three kinds of leave (D1) include it. A code may stand on an
 *  archived leave type again, so the tests find a type by its name. */
const TYPES: [code: string, name: string, role: string | null, entitlement: 'balance' | 'none', archived: boolean, ticked: boolean][] = [
  ['ANNUAL', 'Fictional Annual Leave', 'annual', 'balance', false, false],
  ['SICK', 'Fictional Sick Leave', null, 'balance', false, true],
  ['HOSPITALIZATION', 'Fictional Ward Leave', null, 'balance', false, true],
  ['MATERNITY', 'Fictional Maternity Leave', null, 'balance', true, true],
  // The customers' own Medical Leave: a code, no role.
  ['MC', 'Fictional Medical Leave', null, 'balance', false, true],
  ['ZZ1', 'Fictional Clinic Leave', 'sick', 'balance', false, true],
  ['ZZ2', 'Fictional Ward Leave 2', 'hospitalization', 'balance', true, true],
  ['ZZ3', 'Fictional Birth Leave', 'maternity', 'balance', false, true],
  // A name decides nothing.
  ['MEDICAL', 'Medical Leave', null, 'balance', false, false],
  ['PROLONGED', 'Prolonged Sick Leave', null, 'balance', false, false],
  ['MC2', 'Medical Leave 2', null, 'balance', false, false],
  // The role goes before the code, and a type without a balance is never ticked.
  ['MC', 'Fictional Wedding Leave', 'marriage', 'balance', true, false],
  ['EMERGENCY', 'Fictional Emergency Leave', 'emergency', 'balance', false, false],
  ['PATERNITY', 'Fictional Paternity Leave', 'paternity', 'balance', false, false],
  ['UNPAID', 'Fictional Unpaid Leave', null, 'none', false, false],
  ['SICK', 'Fictional Sick Leave without a balance', null, 'none', true, false],
];

it('ticks Medical, Hospitalization and Maternity Leave by what they are, and changes nothing else', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_replaces_annual_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const earlier = mkdtempSync(join(tmpdir(), 'aihr-pre11220-'));
  const journal = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] };
  const start = journal.entries.findIndex((entry) => entry.tag === TAG);
  expect(start).toBeGreaterThan(0);
  mkdirSync(join(earlier, 'meta'));
  writeFileSync(join(earlier, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, start) }));
  for (const entry of journal.entries.slice(0, start)) copyFileSync(join('db/migrations', entry.tag + '.sql'), join(earlier, entry.tag + '.sql'));
  const chunks = readFileSync(join('db/migrations', TAG + '.sql'), 'utf8').split('--> statement-breakpoint').map((c) => c.trim());
  const script = readFileSync('scripts/list-leave-types-a57a182b.sql', 'utf8');
  const block = (label: string) => script.split(`-- BEGIN ${label}`)[1]!.split(`-- END ${label}`)[0]!.replace(/^[^\n]*\n/, '');
  const notices: string[] = [];
  let target: ReturnType<typeof createDb> | undefined;
  let watcher: ReturnType<typeof postgres> | undefined;
  try {
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    target = createDb(destinationUrl.toString(), { max: 1 });
    const db = target;
    await migrate(db.db, { migrationsFolder: earlier });
    watcher = postgres(destinationUrl.toString(), { max: 1, onnotice: (n) => { if (/^11220/.test(n.message)) notices.push(n.message); } });
    const notified = watcher;

    type Group = { tenant: string; types: Map<string, string>; workers: string[]; annual: string; sick: string; cancelled: string };
    const groups: Group[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), company = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      const workers: string[] = [], types = new Map<string, string>();
      for (const w of [1, 2]) {
        const person = randomUUID();
        await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${person}::uuid, ${tenant}::uuid, ${`Fictional Worker ${w}`}, ${`${randomUUID()}@fixture.test`})`;
        const [row] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${person}::uuid, '2024-01-01', ${`FX-${w}`}) returning id`;
        workers.push(row!.id);
      }
      for (const [code, label, role, entitlement, archived] of TYPES) {
        const [row] = await db.client<{ id: string }[]>`insert into leave_type (tenant_id, code, name, role, paid, entitlement_type, archived_at)
          values (${tenant}::uuid, ${code}, ${label}, ${role}, ${entitlement === 'balance'}, ${entitlement}, ${archived ? '2026-01-05T00:00:00Z' : null}) returning id`;
        types.set(label, row!.id);
      }
      // An old overlap: four days of Annual Leave, and two days of Medical Leave approved on top of them. Both were charged.
      const typeOf = (code: string) => types.get(TYPES.find((type) => type[0] === code)![1])!;
      const apply = async (worker: string, code: string, from: string, to: string, days: number, status: string) => {
        const [row] = await db.client<{ id: string }[]>`insert into leave_request (tenant_id, employment_id, leave_type_id, start_date, end_date, days, duration_type, status)
          values (${tenant}::uuid, ${worker}::uuid, ${typeOf(code)}::uuid, ${from}, ${to}, ${days}, 'full_day', ${status}) returning id`;
        if (status === 'approved') await db.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, source_request_id) values (${tenant}::uuid, ${worker}::uuid, ${typeOf(code)}::uuid, 'debit', ${-days}, ${from}, ${row!.id}::uuid)`;
        return row!.id;
      };
      const annual = await apply(workers[0]!, 'ANNUAL', '2026-01-12', '2026-01-15', 4, 'approved');
      const sick = await apply(workers[0]!, 'MC', '2026-01-13', '2026-01-14', 2, 'approved');
      const cancelled = await apply(workers[0]!, 'ANNUAL', '2026-02-02', '2026-02-02', 1, 'cancelled');
      await apply(workers[1]!, 'ANNUAL', '2026-01-13', '2026-01-13', 1, 'approved');
      await apply(workers[1]!, 'MC', '2026-01-20', '2026-01-20', 1, 'pending');
      groups.push({ tenant, types, workers, annual, sick, cancelled });
    }

    const ofThis = `coalesce(payload->>'migration', '') = '${TAG}'`;
    const all = async (relation: string, without = '') => (await db.client.unsafe(`select to_jsonb(t)${without} as value from public.${relation} t order by id`)).map((r) => r.value as Row);
    const kept = async () => ({
      applications: await all('leave_request', " - 'replaced_by_request_id'"), balances: await all('leave_ledger'), companies: await all('company'), employments: await all('employment'),
      otherEvents: (await db.client.unsafe(`select count(*)::int as rows from public.domain_event where not (${ofThis})`))[0]!.rows,
    });
    const readTypes = async () => new Map((await all('leave_type')).map((row) => [row.id as string, row]));
    const events = async () => (await db.client.unsafe(`select tenant_id, aggregate_type, aggregate_id, event_type, actor_type, actor_id, subject_employment_id, payload from public.domain_event where ${ofThis} order by aggregate_id`)).map((r) => ({ ...r }));
    const old = await kept(), oldTypes = await readTypes();
    expect([oldTypes.size, old.applications.length, old.balances.length]).toEqual([2 * TYPES.length, 10, 6]);
    expect([...oldTypes.values()].every((row) => !('replaces_annual_leave' in row))).toBe(true);

    // 1. The list, read before the installation: by hand from the fixtures. The two kinds of old overlap it counts are one per group.
    const list = async () => (await db.client.begin('read only', (tx) => tx.unsafe(block('types')))).map((r) => ({ ...r }) as Row);
    const counted = async () => (await db.client.begin('read only', (tx) => tx.unsafe(block('overlaps')))).map((r) => ({ ...r }));
    const beforehand = await list();
    expect(beforehand.map((row) => row.switched)).toEqual([...Array(2 * 7).fill('on'), ...Array(2 * 9).fill('off')]);
    for (const [n, g] of groups.entries()) for (const [code, label, role, entitlement, archived, ticked] of TYPES)
      expect(beforehand.find((row) => row.id === g.types.get(label)), `${n} ${label}`).toEqual({ switched: ticked ? 'on' : 'off', customer: `Fictional Group ${n + 1}`, code, role: role ?? '', name: label, entitlement_type: entitlement, paid: entitlement === 'balance', inactive: archived, id: g.types.get(label) });
    expect(await counted()).toEqual([{ applications: '2', employees: '2' }]);

    // 2. What it says while it runs, and its stop when row security would hide the rows.
    const undo = new Error('undone');
    const undone = (work: (tx: postgres.TransactionSql) => Promise<unknown>) => notified.begin(async (tx) => { await work(tx); throw undo; }).catch((e) => { if (e !== undo) throw e; });
    await undone(async (tx) => { for (const chunk of chunks) await tx.unsafe(chunk); });
    expect(notices.splice(0)).toEqual(['11220: 14 leave type(s) replace approved Annual Leave on the same dates']);
    for (const table of ['leave_type', 'leave_request']) {
      let stopped: string | undefined;
      await undone(async (tx) => {
        await tx.unsafe(`alter table public.${table} force row level security`);
        stopped = await tx.savepoint((inner) => inner.unsafe(chunks[0]!)).then(() => 'ran', (e: { code?: string }) => e.code);
      });
      expect(stopped, `row security forced on ${table}`).toBe('55000');
    }
    expect([await readTypes(), await kept(), await events()], 'undone').toEqual([oldTypes, old, []]);

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 3. Each leave type: the tick, one step of its rule version, and no other column.
    const now = await readTypes();
    for (const [n, g] of groups.entries()) for (const [, name, , , , ticked] of TYPES) {
      const label = `group ${n + 1} ${name}`, was = oldTypes.get(g.types.get(name)!)!, is = now.get(g.types.get(name)!)!;
      expect(Object.fromEntries([...Object.keys(was), 'replaces_annual_leave'].map((key) => [key, is[key]])), label).toEqual({ ...was, replaces_annual_leave: ticked, rule_version: Number(was.rule_version) + (ticked ? 1 : 0) });
      // The other upgrade tests work the tick out with this helper.
      expect(tickedBy11220(was), label).toBe(ticked);
    }

    // 4. One event by the system for each ticked type, and nothing else moved. No old application got a link.
    const byType = (rows: Row[]) => [...rows].sort((a, b) => String(a.aggregate_id).localeCompare(String(b.aggregate_id)));
    expect(byType(await events())).toEqual(byType(groups.flatMap((g) => TYPES.filter((t) => t[5]).map(([, name]) => ({
      tenant_id: g.tenant, aggregate_type: 'leave-type', aggregate_id: g.types.get(name)!, event_type: 'leave-type.updated', actor_type: 'system', actor_id: null, subject_employment_id: null,
      payload: { before: { replacesAnnualLeave: false }, after: { replacesAnnualLeave: true }, board: 'a57a182b', migration: TAG },
    })))));
    expect(await kept()).toEqual(old);
    expect((await db.client`select count(*)::int as n from leave_request where replaced_by_request_id is not null`)[0]!.n).toBe(0);

    // 5. The link: only on a cancelled application, never to itself, and never to another employee's or another customer's leave.
    const code = (work: Promise<unknown>) => work.then(() => 'ok', (e: { code?: string }) => e.code);
    const link = (from: string, to: string) => code(notified`update leave_request set replaced_by_request_id = ${to}::uuid where id = ${from}::uuid`);
    const [first, second] = groups as [Group, Group];
    const [others] = await db.client<{ id: string }[]>`select id from leave_request where employment_id = ${first.workers[1]!}::uuid and status = 'pending'`;
    expect(await link(first.annual, first.sick), 'an approved application').toBe('23514');
    expect(await link(first.cancelled, first.cancelled), 'itself').toBe('23514');
    expect(await link(first.cancelled, others!.id), 'a colleague').toBe('23503');
    expect(await link(first.cancelled, second.sick), 'another customer').toBe('23503');
    expect(await link(first.cancelled, first.sick)).toBe('ok');
    expect(await code(notified`update leave_request set status = 'approved' where id = ${first.cancelled}::uuid`), 'a replaced part never comes back').toBe('23514');
    await db.client`update leave_request set replaced_by_request_id = null where id = ${first.cancelled}::uuid`;

    // 6. The function: for the application's role only, and nothing for who has no turn.
    const may = (await db.client`select has_function_privilege('public', 'app.leave_replacement_waiting_outside(uuid)', 'execute') as everyone,
      has_function_privilege('ai_hr_app', 'app.leave_replacement_waiting_outside(uuid)', 'execute') as app`)[0];
    expect({ ...may }).toEqual({ everyone: false, app: true });
    for (const id of [others!.id, first.sick, randomUUID()]) {
      const [row] = await db.client.begin(async (tx) => { await tx.unsafe('set local role ai_hr_app'); return tx<{ value: unknown }[]>`select app.leave_replacement_waiting_outside(${id}::uuid) as value`; });
      expect(row!.value).toEqual([]);
    }

    // 7. The build before this one creates a leave type without the column.
    const [created] = await db.client<{ id: string; replaces_annual_leave: boolean }[]>`insert into leave_type (tenant_id, code, name, role, paid) values (${first.tenant}::uuid, 'NEW', 'Fictional New Leave', 'sick', true) returning id, replaces_annual_leave`;
    expect(created!.replaces_annual_leave).toBe(false);
    await db.client`delete from leave_type where id = ${created!.id}::uuid`;

    // 8. Once only, and the list still says what the migration does.
    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger(), recorded = await events();
    expect(applied).toHaveLength(journal.entries.length);
    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect(await ledger()).toEqual(applied);
    expect([await readTypes(), await events()]).toEqual([now, recorded]);
    expect(await list()).toEqual(beforehand);
  } finally {
    if (watcher) await watcher.end();
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(earlier, { recursive: true, force: true });
  }
}, 420_000);
