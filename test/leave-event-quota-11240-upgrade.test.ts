/** Board 2bea4d8e — migration 11240 (Event / Lifetime Quota may be chosen for Maternity and Paternity Leave) over a POPULATED
 * database. A scratch database is brought to the migration before 11240, filled with leave types, balances and applications of two
 * groups of companies, and then upgraded with the ordinary migrator. It proves:
 *  - before it, the database refuses the event cycle for Annual, Maternity and Paternity Leave, by role and by code;
 *  - after it, for Annual Leave only, and still refuses an event cycle without days per event and a figure that is not above zero;
 *  - no row moved: every leave type, balance row, application, table, company, employment and event is as it was, and no leave type
 *    went on the event cycle;
 *  - a Maternity type that HR then puts on the event cycle keeps the days given before and the leave taken before;
 *  - the way back as the migration describes it: the check of 9600 cannot be restored while such a type uses the cycle, and can once it
 *    has another one;
 *  - a second run changes nothing.
 * As the restricted owner on the installed roles: test/restricted-owner-release-upgrade.test.ts. Fictional rows only; hosted only. */
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { expect, it } from 'vitest';
import { createDb } from '../db/client';

const TAG = '11240_leave_event_quota_maternity_paternity';
const CHECK = 'leave_type_event_quota_statutory_check';
type Row = Record<string, unknown>;

/** code, name, role, the leave cycle it has, and who may put it on the event cycle: nobody, everybody, or since 11240. */
const TYPES: [code: string, name: string, role: string | null, cycle: string | null, event: 'never' | 'always' | 'since 11240'][] = [
  ['ANNUAL', 'Fictional Annual Leave', null, 'c2c', 'never'],
  ['ZZ1', 'Fictional Yearly Leave', 'annual', 'a2a', 'never'],
  ['MATERNITY', 'Fictional Maternity Leave', null, null, 'since 11240'],
  ['ZZ2', 'Fictional Birth Leave', 'maternity', 'c2c', 'since 11240'],
  ['PATERNITY', 'Fictional Paternity Leave', null, 'a2a', 'since 11240'],
  ['ZZ3', 'Fictional Father Leave', 'paternity', null, 'since 11240'],
  // The role goes before the code, as in the service.
  ['ANNUAL', 'Fictional Wedding Leave', 'marriage', null, 'always'],
  ['SICK', 'Fictional Sick Leave', 'sick', 'c2c', 'always'],
  ['COMPASSIONATE', 'Fictional Compassionate Leave', null, 'event', 'always'],
];

it('opens the event cycle to Maternity and Paternity Leave, keeps Annual Leave closed, and moves no row', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_event_quota_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const earlier = mkdtempSync(join(tmpdir(), 'aihr-pre11240-'));
  const journal = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] };
  const start = journal.entries.findIndex((entry) => entry.tag === TAG);
  expect(start).toBeGreaterThan(0);
  mkdirSync(join(earlier, 'meta'));
  writeFileSync(join(earlier, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, start) }));
  for (const entry of journal.entries.slice(0, start)) copyFileSync(join('db/migrations', entry.tag + '.sql'), join(earlier, entry.tag + '.sql'));
  let target: ReturnType<typeof createDb> | undefined;
  try {
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    target = createDb(destinationUrl.toString(), { max: 1 });
    const db = target;
    await migrate(db.db, { migrationsFolder: earlier });

    type Group = { types: Map<string, string>; worker: string };
    const groups: Group[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), company = randomUUID(), person = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${person}::uuid, ${tenant}::uuid, 'Fictional Worker', ${`${randomUUID()}@fixture.test`})`;
      const [worker] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${person}::uuid, '2024-01-01', 'FX-1') returning id`;
      const types = new Map<string, string>();
      for (const [code, label, role, cycle] of TYPES) {
        // A code may stand on an archived leave type again.
        const archived = label === 'Fictional Wedding Leave';
        const [row] = await db.client<{ id: string }[]>`insert into leave_type (tenant_id, code, name, role, paid, year_cycle_override, event_days_per_event, archived_at)
          values (${tenant}::uuid, ${code}, ${label}, ${role}, true, ${cycle}, ${cycle === 'event' ? 3 : null}, ${archived ? '2026-01-05T00:00:00Z' : null}) returning id`;
        types.set(label, row!.id);
        // A table, a balance, and one approved application of each leave type, charged to it.
        await db.client`insert into entitlement_template (tenant_id, lineage_id, leave_type_id, name, service_bands, valid_from) values (${tenant}::uuid, ${randomUUID()}::uuid, ${row!.id}::uuid, ${`${label} table`}, '[{"fromYears":0,"toYears":null,"days":98}]'::jsonb, '2024-01-01')`;
        await db.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on) values (${tenant}::uuid, ${worker!.id}::uuid, ${row!.id}::uuid, 'accrual', 98, '2026-01-01')`;
        const [request] = await db.client<{ id: string }[]>`insert into leave_request (tenant_id, employment_id, leave_type_id, start_date, end_date, days, duration_type, status)
          values (${tenant}::uuid, ${worker!.id}::uuid, ${row!.id}::uuid, '2026-03-02', '2026-03-03', 2, 'full_day', 'approved') returning id`;
        await db.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, source_request_id) values (${tenant}::uuid, ${worker!.id}::uuid, ${row!.id}::uuid, 'debit', -2, '2026-03-02', ${request!.id}::uuid)`;
      }
      groups.push({ types, worker: worker!.id });
    }

    const all = async (relation: string) => (await db.client.unsafe(`select to_jsonb(t) as value from public.${relation} t order by id`)).map((r) => r.value as Row);
    const everything = async () => ({
      types: await all('leave_type'), balances: await all('leave_ledger'), applications: await all('leave_request'), tables: await all('entitlement_template'),
      prorations: await all('leave_type_proration_rule'), companies: await all('company'), employments: await all('employment'), events: (await db.client`select count(*)::int as n from public.domain_event`)[0]!.n,
    });
    /** What the check refuses, asked of the database itself and undone again: the name of the constraint, or 'ok'. */
    const undo = new Error('undone');
    const answer = async (id: string, values: { days?: number | null; most?: number | null } = {}) => {
      let said = 'not asked';
      await db.client.begin(async (tx) => {
        said = await tx.savepoint((inner) => inner`update leave_type set year_cycle_override = 'event', event_days_per_event = ${values.days === undefined ? 98 : values.days}, event_max_events = ${values.most ?? null} where id = ${id}::uuid`)
          .then(() => 'ok', (e: { code?: string; constraint_name?: string }) => `${e.code} ${e.constraint_name}`);
        throw undo;
      }).catch((e) => { if (e !== undo) throw e; });
      return said;
    };
    const answers = async () => {
      const out: [string, string][][] = [];
      for (const g of groups) { const of: [string, string][] = []; for (const [, label] of TYPES) of.push([label, await answer(g.types.get(label)!)]); out.push(of); }
      return out;
    };
    const REFUSED = `23514 ${CHECK}`;
    const expected = (open: boolean) => groups.map(() => TYPES.map(([, label, , , event]) => [label, event === 'always' || (open && event === 'since 11240') ? 'ok' : REFUSED]));
    const definition = async () => {
      const rows = await db.client`select pg_get_constraintdef(oid) as text, convalidated from pg_constraint where conrelid = 'public.leave_type'::regclass and conname = ${CHECK}`;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.convalidated).toBe(true);
      return String(rows[0]!.text);
    };

    // 1. Before: nine leave types for each group, six of them closed to the event cycle.
    const old = await everything();
    expect([old.types.length, old.balances.length, old.applications.length, old.tables.length, old.prorations.length]).toEqual([2 * 9, 2 * 18, 2 * 9, 2 * 9, 2 * 9]);
    expect(await answers()).toEqual(expected(false));
    expect(await definition()).toMatch(/annual.*maternity.*paternity/);

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 2. Nothing moved, and nobody is on the event cycle who was not.
    expect(await everything()).toEqual(old);
    expect((await db.client`select name from leave_type where year_cycle_override = 'event'`).map((r) => r.name)).toEqual(groups.map(() => 'Fictional Compassionate Leave'));

    // 3. After: Annual Leave alone is closed. The other check of 9600 still holds for the leave types that are open now.
    expect(await answers()).toEqual(expected(true));
    expect(await definition()).toMatch(/annual/);
    expect(await definition()).not.toMatch(/maternity|paternity/);
    const [first] = groups as [Group, Group];
    const maternity = first.types.get('Fictional Birth Leave')!;
    for (const values of [{ days: null }, { days: 0 }, { most: 0 }]) expect(await answer(maternity, values), JSON.stringify(values)).toBe('23514 leave_type_event_quota_check');

    // 4. HR puts one Maternity type on the event cycle. Its days given before and the leave taken before stay as they are.
    await db.client`update leave_type set year_cycle_override = 'event', event_days_per_event = 98 where id = ${maternity}::uuid`;
    const now = await everything();
    expect([now.balances, now.applications, now.tables]).toEqual([old.balances, old.applications, old.tables]);
    expect(now.applications.every((row) => row.event_date === null)).toBe(true);
    expect(now.types.filter((row) => row.id !== maternity)).toEqual(old.types.filter((row) => row.id !== maternity));

    // 5. The way back: not while it is used, and then it is.
    const restore = async () => {
      let said = 'not asked';
      await db.client.begin(async (tx) => {
        said = await tx.savepoint((inner) => inner.unsafe(`alter table public.leave_type drop constraint ${CHECK}, add constraint ${CHECK} check (year_cycle_override is distinct from 'event' or coalesce(nullif(role, ''), lower(code)) not in ('annual', 'maternity', 'paternity'))`))
          .then(() => 'ok', (e: { code?: string }) => String(e.code));
        throw undo;
      }).catch((e) => { if (e !== undo) throw e; });
      return said;
    };
    expect(await restore()).toBe('23514');
    await db.client`update leave_type set year_cycle_override = 'c2c', event_days_per_event = null where id = ${maternity}::uuid`;
    expect(await restore()).toBe('ok');

    // 6. Once only.
    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger(), rows = await everything(), text = await definition();
    expect(applied).toHaveLength(journal.entries.length);
    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect([await ledger(), await everything(), await definition()]).toEqual([applied, rows, text]);
  } finally {
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(earlier, { recursive: true, force: true });
  }
}, 420_000);
