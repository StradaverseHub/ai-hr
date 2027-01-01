/** Board 274894d1, revision 2 — migration 11200 over a POPULATED database, applied by a restricted owner (no superuser, no BYPASSRLS), as
 * an installation applies it. A scratch database is brought to the migration before it and filled with nine organisations, one for each
 * state the rule can be in. Then the ordinary migrator runs:
 *  - an organisation whose own latest version is missing or switched off on the start date gets one version that is switched on, and its
 *    employees are queued once; its older versions and its companies' own versions stay;
 *  - an organisation that is switched on already gets nothing, and not one of its rows changes: staging is in this state;
 *  - no case, no revision and no attendance day changes anywhere;
 *  - the check of an assigned day (app.validate_replacement_holiday) is the same source, and still refuses a day without a confirmed version;
 *  - a public holiday before the start is found under "Not required";
 *  - the finished calculations of the effect leave with their kind, every other job stays; a second run changes nothing.
 * Fictional rows only; hosted only. */
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { expect, it } from 'vitest';
import { createDb, type SessionContext, type Tx } from '../db/client';
import { todayInKualaLumpur } from '../lib/hr-date';

const TAG = '11200_replacement_holidays_always_on';
type Version = { from: string; on: boolean; company?: true; restMode?: string };

it('switches every organisation on that is not, and touches nothing of one that is', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const suffix = randomUUID().replaceAll('-', ''), name = 'ai_hr_always_on_' + suffix, role = 'rh_owner_' + suffix.slice(0, 12), password = randomUUID();
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const targetUrl = new URL(sourceUrl); targetUrl.pathname = '/' + name;
  const ownerUrl = new URL(targetUrl); ownerUrl.username = role; ownerUrl.password = password;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre11200-'));
  const journal = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] };
  const start = journal.entries.findIndex((entry) => entry.tag === TAG);
  expect(start).toBeGreaterThan(0);
  mkdirSync(join(before, 'meta'));
  const folder = (entries: typeof journal.entries) => {
    writeFileSync(join(before, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries }));
    for (const entry of entries) copyFileSync(join('db/migrations', entry.tag + '.sql'), join(before, entry.tag + '.sql'));
  };
  folder(journal.entries.slice(0, start));
  // The start the migration takes: 1 November 2026, or 1 January of last year once that is later.
  const lastYear = `${Number(todayInKualaLumpur().slice(0, 4)) - 1}-01-01`, START = lastYear > '2026-11-01' ? lastYear : '2026-11-01';
  const at = (days: number) => new Date(Date.parse(START + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
  const STATES: Record<string, { versions: Version[]; added: boolean }> = {
    nothing: { versions: [], added: true },
    onFromTheDate: { versions: [{ from: START, on: true }], added: false }, // staging, saved on 1 January 2027
    onEarlier: { versions: [{ from: at(-120), on: true }], added: false },
    onLaterOnly: { versions: [{ from: at(120), on: true }], added: true },
    offEarlier: { versions: [{ from: at(-120), on: true }, { from: at(-60), on: false }], added: true },
    offOnTheDate: { versions: [{ from: at(-120), on: true }, { from: START, on: false }], added: true },
    offAfterwards: { versions: [{ from: START, on: true }, { from: at(90), on: false }], added: false },
    companyOnly: { versions: [{ from: at(-90), on: true, company: true, restMode: 'last_weekly_rest' }], added: true },
    companyOff: { versions: [{ from: START, on: true }, { from: at(-90), on: false, company: true }], added: false },
  };
  let target: ReturnType<typeof createDb> | undefined, restricted: ReturnType<typeof createDb> | undefined;
  try {
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    target = createDb(targetUrl.toString(), { max: 1 });
    const db = target;
    await migrate(db.db, { migrationsFolder: before });

    const groups = new Map<string, { session: SessionContext; tenant: string; company: string; worker: string; holidays: string[] }>();
    // History is written as it was stored at its time: a version may start before what the trigger accepts today, and it queued nobody.
    await db.client`set session_replication_role = replica`;
    for (const [state, { versions }] of Object.entries(STATES)) {
      const tenant = randomUUID(), company = randomUUID(), hr = randomUUID(), user = randomUUID(), person = randomUUID(), worker = randomUUID(), department = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional ${state}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${hr}::uuid, ${tenant}::uuid, 'Fictional Officer', ${`${randomUUID()}@fixture.test`}), (${person}::uuid, ${tenant}::uuid, 'Fictional Worker', ${`${randomUUID()}@fixture.test`})`;
      await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${user}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${hr}::uuid)`;
      await db.client`insert into role_assignment (tenant_id, app_user_id, role) values (${tenant}::uuid, ${user}::uuid, 'hr_admin')`;
      await db.client`insert into employment (id, tenant_id, company_id, person_id, hired_on, employee_code) values (${worker}::uuid, ${tenant}::uuid, ${company}::uuid, ${person}::uuid, '2024-01-01', 'FX-1')`;
      await db.client`insert into department (id, tenant_id, company_id, name) values (${department}::uuid, ${tenant}::uuid, ${company}::uuid, 'Fictional Operations')`;
      await db.client`insert into assignment (tenant_id, employment_id, company_id, department_id, employment_type, valid_from) values (${tenant}::uuid, ${worker}::uuid, ${company}::uuid, ${department}::uuid, 'full_time', '2024-01-01')`;
      const policies: string[] = [];
      for (const version of versions) {
        const [row] = await db.client<{ id: string }[]>`insert into replacement_holiday_policy (tenant_id, company_id, effective_from, regime, confirmed, rest_mode, half_eligible, search_days, reason, created_by)
          values (${tenant}::uuid, ${version.company ? company : null}::uuid, ${version.from}, 'company_confirmed', ${version.on}, ${version.restMode ?? 'scheduled_rest'}, true, 366, 'Fictional basis', 'fixture') returning id`;
        if (version.on) policies.push(row.id);
      }
      // One public holiday before the start and two after it: one without an answer, one with its day where a rule gave it.
      const holidays: string[] = [];
      for (const [n, date] of [at(-30), at(7), at(28)].entries()) {
        const [row] = await db.client<{ id: string }[]>`insert into holiday (tenant_id, country, company_id, holiday_date, name) values (${tenant}::uuid, 'MY', ${company}::uuid, ${date}, ${`Fictional Holiday ${n}`}) returning id`;
        holidays.push(row.id);
      }
      const cases = [
        { holiday: holidays[0], date: at(-30), status: 'review', day: null, reason: 'policy_unconfirmed', policy: null },
        ...(policies.length ? [{ holiday: holidays[1], date: at(7), status: 'allocated', day: at(8), reason: 'public_holiday_on_rest', policy: policies[0] }] : []),
        { holiday: holidays[2], date: at(28), status: 'review', day: null, reason: 'source_unconfirmed', policy: null },
      ];
      for (const row of cases) {
        const [kept] = await db.client<{ id: string }[]>`insert into replacement_holiday (tenant_id, employment_id, company_id, source_holiday_id, source_date, source_name, policy_id, input_digest, status, replacement_date, reason)
          values (${tenant}::uuid, ${worker}::uuid, ${company}::uuid, ${row.holiday}::uuid, ${row.date}, 'Fictional Holiday', ${row.policy}::uuid, 'digest', ${row.status}, ${row.day}, ${row.reason}) returning id`;
        await db.client`insert into replacement_holiday_revision (tenant_id, allocation_id, employment_id, company_id, snapshot, created_by) values (${tenant}::uuid, ${kept.id}::uuid, ${worker}::uuid, ${company}::uuid, '{}'::jsonb, 'fixture')`;
      }
      await db.client`insert into attendance (tenant_id, employment_id, attendance_date, status, day_type) values (${tenant}::uuid, ${worker}::uuid, ${at(7)}, 'present', 'holiday')`;
      // Checked already, and due again tomorrow.
      await db.client`insert into replacement_holiday_queue (tenant_id, employment_id, generation, requested_at, reconciled_at) values (${tenant}::uuid, ${worker}::uuid, 3, now() + interval '1 day', now() - interval '1 hour')`;
      for (const kind of ['replacement_holiday_effect', 'attendance_recompute']) {
        const job = randomUUID();
        await db.client`insert into bulk_job (id, tenant_id, kind, created_by, context, operation_key, exclusive_key, state, finished_at) values (${job}::uuid, ${tenant}::uuid, ${kind}, ${user}::uuid, '{}'::jsonb, ${randomUUID()}::uuid, ${job}, 'completed', now())`;
        await db.client`insert into bulk_job_step (job_id, tenant_id, seq, kind, payload) values (${job}::uuid, ${tenant}::uuid, 1, ${kind}, '{}'::jsonb)`;
      }
      groups.set(state, { session: { tenantId: tenant, userId: user, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] } as unknown as SessionContext, tenant, company, worker, holidays });
    }
    await db.client`set session_replication_role = origin`;
    expect((await db.client`select count(*)::int n from bulk_job where kind = 'attendance_recompute'`)[0].n, 'the other kind is a real one').toBe(groups.size);

    // Everything the superuser created so far belongs to a login that is no superuser and bypasses no row rule, as on an installation.
    await admin.unsafe(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
    await admin.unsafe(`GRANT CREATE ON DATABASE "${name}" TO "${role}"`);
    await db.client.unsafe(`DO $owners$ DECLARE r record; BEGIN
      FOR r IN SELECT n.oid::regnamespace AS object FROM pg_namespace n WHERE n.nspname IN ('public','app','drizzle','online_migration') LOOP EXECUTE format('ALTER SCHEMA %s OWNER TO "${role}"', r.object); END LOOP;
      FOR r IN SELECT c.oid::regclass AS object, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public','app','drizzle','online_migration') AND c.relkind IN ('r','p','v','m','S')
        AND c.relowner = current_user::regrole AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('e','a','i') AND (d.deptype = 'e' OR c.relkind = 'S')) LOOP
        EXECUTE format('ALTER %s %s OWNER TO "${role}"', CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, r.object); END LOOP;
      FOR r IN SELECT p.oid::regprocedure AS object FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public','app','online_migration') AND p.proowner = current_user::regrole
        AND p.prokind = 'f' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO "${role}"', r.object); END LOOP;
    END $owners$`);

    const table = async (relation: string, where = 'true') => (await db.client.unsafe(`select to_jsonb(t) as value from public.${relation} t where ${where} order by to_jsonb(t)::text`)).map((r) => r.value as Record<string, unknown>);
    const untouched = async () => ({ cases: await table('replacement_holiday'), revisions: await table('replacement_holiday_revision'), attendance: await table('attendance'), jobs: await table('bulk_job', "kind <> 'replacement_holiday_effect'"), steps: await table('bulk_job_step', "kind <> 'replacement_holiday_effect'") });
    const versions = (tenant: string) => table('replacement_holiday_policy', `tenant_id = '${tenant}'`), queue = (tenant: string) => table('replacement_holiday_queue', `tenant_id = '${tenant}'`);
    const check = async () => (await db.client`select prosrc from pg_proc where oid = 'app.validate_replacement_holiday()'::regprocedure`)[0].prosrc as string;
    const kept = await untouched(), checkBefore = await check(), versionsBefore = new Map<string, Record<string, unknown>[]>(), queueBefore = new Map<string, Record<string, unknown>[]>();
    for (const [state, group] of groups) { versionsBefore.set(state, await versions(group.tenant)); queueBefore.set(state, await queue(group.tenant)); }

    restricted = createDb(ownerUrl.toString(), { max: 1 });
    expect((await restricted.client`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`)[0]).toEqual({ rolsuper: false, rolbypassrls: false });
    folder(journal.entries.slice(0, start + 1));
    await migrate(restricted.db, { migrationsFolder: before });

    for (const [state, { added }] of Object.entries(STATES)) {
      const group = groups.get(state)!, now = await versions(group.tenant), old = versionsBefore.get(state)!;
      const fresh = now.filter((row) => !old.some((was) => was.id === row.id));
      expect(now.filter((row) => old.some((was) => was.id === row.id)), `${state}: the versions that were saved stay`).toEqual(old);
      expect(fresh, state).toEqual(added ? [expect.objectContaining({ company_id: null, effective_from: START, confirmed: true, regime: 'company_confirmed', rest_mode: 'scheduled_rest', half_eligible: true, search_days: 366, follows_organisation: false, created_by: 'system' })] : []);
      const [was] = queueBefore.get(state)!, waits = await queue(group.tenant);
      if (!added) expect(waits, `${state}: nobody is checked again`).toEqual([was]);
      else { expect(waits, state).toEqual([expect.objectContaining({ employment_id: group.worker, generation: 4, reconciled_at: null, individual: false })]); expect(Date.parse(String(waits[0].requested_at)), state).toBeLessThanOrEqual(Date.now()); }
    }
    expect(await untouched()).toEqual(kept);
    expect(await check()).toBe(checkBefore);
    expect(createHash('sha256').update(checkBefore).digest('hex')).toHaveLength(64);
    expect((await db.client`select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.replacement_holiday_policy'::regclass`)[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    expect((await db.client`select count(*)::int n from bulk_job where kind = 'replacement_holiday_effect'`)[0].n).toBe(0);
    expect(await table('bulk_job_kind', "kind = 'replacement_holiday_effect'")).toEqual([]);

    // In the application role.
    const asApp = <T,>(session: SessionContext, work: (tx: Tx) => Promise<T>) => db.withTenant(session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
    const code = (work: Promise<unknown>) => work.then(() => 'ok', (e: { code?: string; cause?: { code?: string } }) => e.code ?? e.cause?.code);
    const staging = groups.get('onFromTheDate')!, fresh = groups.get('nothing')!;
    const found = (result: string) => asApp(staging.session, async (tx) => (await tx.execute<{ date: string }>(sql`select h.source_date::text date from app.replacement_holiday_cases('', null, ${result}, null, null, null, false, 50) c join replacement_holiday h on h.id = c.id order by 1`)).map((row) => row.date));
    expect({ none: await found('none'), waiting: await found('waiting'), hr: await found('hr'), assigned: await found('assigned') }).toEqual({ none: [at(-30)], waiting: [at(28)], hr: [], assigned: [at(7)] });
    // An assigned day still needs a version that is switched on and in force: the new one carries it, a switched-off one does not.
    const assign = (group: typeof fresh, policy: string, holiday: string, date: string, day: string) => code(asApp(group.session, (tx) => tx.execute(sql`insert into replacement_holiday (tenant_id, employment_id, company_id, source_holiday_id, source_date, source_name, policy_id, input_digest, status, replacement_date, reason)
      values (${group.tenant}::uuid, ${group.worker}::uuid, ${group.company}::uuid, ${holiday}::uuid, ${date}, 'Fictional Holiday', ${policy}::uuid, 'digest', 'allocated', ${day}, 'public_holiday_on_rest')`)));
    const [given] = await versions(fresh.tenant), off = groups.get('offOnTheDate')!, offVersions = await versions(off.tenant), versionOn = (confirmed: boolean) => String(offVersions.find((row) => row.effective_from === START && row.confirmed === confirmed)!.id);
    const [another] = await db.client<{ id: string }[]>`insert into holiday (tenant_id, country, company_id, holiday_date, name) values (${off.tenant}::uuid, 'MY', ${off.company}::uuid, ${at(6)}, 'Fictional second') returning id`;
    expect(await assign(fresh, String(given.id), fresh.holidays[1], at(7), at(8))).toBe('ok');
    expect(await assign(off, versionOn(false), another.id, at(6), at(9))).toBe('P0001');
    expect(await assign(off, versionOn(true), another.id, at(6), at(9))).toBe('ok');
    // One switched-on version of the organisation for a date, as before.
    expect(await code(db.client`insert into replacement_holiday_policy (tenant_id, effective_from, regime, confirmed, rest_mode, half_eligible, search_days, reason, created_by) values (${fresh.tenant}::uuid, ${START}, 'company_confirmed', true, 'scheduled_rest', true, 30, 'Fictional basis', 'fixture')`)).toBe('23505');

    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger(), policiesAfter = await table('replacement_holiday_policy'), queueAfter = await table('replacement_holiday_queue');
    expect(applied).toHaveLength(start + 1);
    await migrate(restricted.db, { migrationsFolder: before });
    expect(await ledger()).toEqual(applied);
    expect([await table('replacement_holiday_policy'), await table('replacement_holiday_queue')]).toEqual([policiesAfter, queueAfter]);
  } finally {
    if (restricted) await restricted.client.end();
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.unsafe(`DROP ROLE IF EXISTS "${role}"`);
    await admin.end();
    rmSync(before, { recursive: true, force: true });
  }
}, 420_000);
