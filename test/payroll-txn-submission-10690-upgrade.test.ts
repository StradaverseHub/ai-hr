/** Board aa66fa72, stage 1 — migration 10690 over a POPULATED database (production's own rows are not known, so nothing here
 * assumes the tables are empty). A scratch database is brought to the migration before 10690, filled with two groups of
 * companies whose configurations hold everything 10480 allowed (submitters with different companies in one configuration,
 * switched-off access, Master Persons, configurations switched off or without anybody, different cut-off days) and
 * submissions in several states, and then upgraded with the ordinary migrator. It proves:
 *  - every login keeps EXACTLY the same (company, Pay Item) pairs: asked before the upgrade under that login's session, and
 *    after it from the functions the new version asks and from the one the version before it asks, for every login and
 *    company, those with nothing included; the same from the tables themselves;
 *  - a Master Person gains nothing: no pair, no configuration, and none of the submissions they followed;
 *  - every configuration then has one list of people and one of companies; where one did not, each other set of companies is a
 *    copy with a numbered name, the same Pay Items and on/off state, and a note for HR;
 *  - every grant keeps its row, login, company, author and on/off state; submissions, their rows, what they were sent under,
 *    reviewers, stored cut-off days and Master Persons are untouched;
 *  - nobody is left out by a new eligibility rule, a late submission stays accepted and marked Late, and the cut-off day is
 *    the company's own, or the earliest with a note naming each;
 *  - a submission belongs to the configuration it was sent under, a draft to the only one it can be, and is left without one
 *    where that would be a guess;
 *  - the status guard is on again, and a second run of the migrator changes nothing. Fictional rows only; hosted only. */
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { expect, it } from 'vitest';
import { createDb, type SessionContext } from '../db/client';

const TAG = '10690_payroll_txn_submission_one_config';
type Key = string;
/** A configuration as it is stored before: its submitters each with their own companies, `-` in front of a switched-off one. */
type Config = { key: Key; name: string; active?: boolean; items: string[]; masters?: string[]; access: Record<string, string[]> };
const CONFIGS: Config[] = [
  // Two sets of companies held by two people each: the wider one keeps the configuration. u5 has nothing switched on.
  { key: 'sites', name: 'Group sites', items: ['COMM', 'BONUS'], masters: ['m1', 'm2'], access: { u1: ['A', 'B'], u2: ['A', 'B'], u3: ['A'], u4: ['A', '-B'], u5: ['-B'] } },
  // The name the copy would take first. u3 submits for company A here too.
  { key: 'taken', name: 'GROUP SITES (2)', items: ['SITE'], access: { u3: ['A'] } },
  { key: 'off', name: 'Quiet sites', active: false, items: ['COMM'], access: { u1: ['C', 'D'], u6: ['C'] } },
  // u3 watched this one: they submit for company A only.
  { key: 'beta', name: 'Beta bonus', items: ['BONUS'], masters: ['u3'], access: { u1: ['B'], u6: ['B'] } },
  { key: 'nobody', name: 'Nobody yet', items: ['COMM'], masters: ['m2'], access: {} },
  { key: 'none', name: 'No cut-off', items: ['SITE'], access: { u6: ['C'] } },
  { key: 'mixed', name: 'Some with a cut-off', items: ['SITE', 'COMM'], access: { u7: ['A', 'C', 'D'] } },
  // Three sets of one person each.
  { key: 'three', name: 'Three sets', items: ['BONUS'], access: { u8: ['B', 'C', 'D'], u9: ['C', 'D'], u7: ['D'] } },
];
const CUTOFF: Record<string, number | null> = { A: 25, B: 20, C: null };
/** Submissions: their status and round, and the configurations each round was sent under. */
const SUBMISSIONS: { by: string; company: string; status: string; round: number; sent: Record<number, Key[]>; expect: Key | null }[] = [
  { by: 'u2', company: 'A', status: 'draft', round: 0, sent: {}, expect: 'sites' },
  { by: 'u4', company: 'A', status: 'draft', round: 0, sent: {}, expect: 'sites|u4' },
  // Two configurations give u3 company A; u1's one for company C is switched off.
  { by: 'u3', company: 'A', status: 'draft', round: 0, sent: {}, expect: null },
  { by: 'u1', company: 'C', status: 'draft', round: 0, sent: {}, expect: null },
  { by: 'u1', company: 'A', status: 'returned', round: 1, sent: { 1: ['sites'] }, expect: 'sites' },
  { by: 'u3', company: 'A', status: 'submitted', round: 1, sent: { 1: ['sites'] }, expect: 'sites|u3' },
  { by: 'u3', company: 'A', status: 'returned', round: 1, sent: { 1: ['sites', 'taken'] }, expect: null },
  { by: 'u3', company: 'A', status: 'resubmitted', round: 2, sent: { 1: ['taken'], 2: ['sites'] }, expect: 'sites|u3' },
  { by: 'u5', company: 'B', status: 'transferred', round: 1, sent: { 1: ['sites'] }, expect: 'sites' },
  // No access any more.
  { by: 'u8', company: 'A', status: 'confirmed', round: 1, sent: { 1: ['beta'] }, expect: 'beta' },
];

it('keeps every login\'s (company, Pay Item) pairs, gives a Master Person nothing, and guesses nothing', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_txn_one_config_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre10690-'));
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
    expect((await db.client`select count(*)::int as n from information_schema.columns where table_name = 'payroll_txn_submission' and column_name = 'config_id'`)[0].n).toBe(0);

    const groups: { tenant: string; companies: Record<string, string>; users: Record<string, string>; items: Record<string, string>; configs: Record<Key, string>; submissions: string[] }[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), author = randomUUID();
      const companies: Record<string, string> = {}, users: Record<string, string> = {}, items: Record<string, string> = {}, configs: Record<Key, string> = {}, submissions: string[] = [];
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      for (const [key, legal] of [['A', 'Fictional Alpha Sdn Bhd'], ['B', 'Fictional Beta Sdn Bhd'], ['C', 'Fictional Gamma Sdn Bhd'], ['D', 'Fictional Delta Sdn Bhd']]) {
        companies[key] = randomUUID();
        await db.client`insert into company (id, tenant_id, legal_name) values (${companies[key]}::uuid, ${tenant}::uuid, ${legal})`;
      }
      await db.client`insert into app_user (id, tenant_id, workos_user_id) values (${author}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`})`;
      for (const key of ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8', 'u9', 'm1', 'm2']) {
        const person = randomUUID(); users[key] = randomUUID();
        await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${person}::uuid, ${tenant}::uuid, ${`Zzperson ${key} ${n}`}, ${`${randomUUID()}@fixture.test`})`;
        await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${users[key]}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${person}::uuid)`;
      }
      for (const code of ['COMM', 'BONUS', 'SITE']) {
        const [row] = await db.client<{ id: string }[]>`insert into pay_component (tenant_id, code, name, kind) values (${tenant}::uuid, ${code}, ${`Fictional ${code}`}, 'allowance') returning id`;
        items[code] = row.id;
      }
      for (const [company, day] of Object.entries(CUTOFF)) {
        await db.client`insert into payroll_txn_submission_setting (tenant_id, company_id, cutoff_day, updated_by) values (${tenant}::uuid, ${companies[company]}::uuid, ${day}, ${author}::uuid)`;
      }
      for (const c of CONFIGS) {
        const [row] = await db.client<{ id: string }[]>`insert into payroll_txn_submission_config (tenant_id, name, description, active, version, created_by, updated_by, created_at, updated_at)
          values (${tenant}::uuid, ${c.name}, 'Fictional purpose', ${c.active ?? true}, 3, ${author}::uuid, ${author}::uuid, now() - interval '9 days', now() - interval '8 days') returning id`;
        configs[c.key] = row.id;
        for (const code of c.items) await db.client`insert into payroll_txn_submission_config_pay_item (config_id, tenant_id, component_id, created_by) values (${row.id}::uuid, ${tenant}::uuid, ${items[code]}::uuid, ${author}::uuid)`;
        for (const m of c.masters ?? []) await db.client`insert into payroll_txn_submission_config_master (config_id, tenant_id, app_user_id, created_by) values (${row.id}::uuid, ${tenant}::uuid, ${users[m]}::uuid, ${author}::uuid)`;
        for (const [user, places] of Object.entries(c.access)) for (const place of places) {
          await db.client`insert into payroll_txn_submitter_grant (tenant_id, config_id, app_user_id, company_id, active, created_by, updated_by, created_at)
            values (${tenant}::uuid, ${row.id}::uuid, ${users[user]}::uuid, ${companies[place.replace('-', '')]}::uuid, ${!place.startsWith('-')}, ${author}::uuid, ${author}::uuid, now() - interval '10 days')`;
        }
      }
      for (const [i, x] of SUBMISSIONS.entries()) {
        const [row] = await db.client<{ id: string }[]>`insert into payroll_txn_submission (tenant_id, company_id, pay_period, ref_year, ref_seq, reference, description, status, version, round, submitted_by, submitter_name, late)
          values (${tenant}::uuid, ${companies[x.company]}::uuid, '2026-11', 2026, ${i + 1}, ${`TS-2026-${String(i + 1).padStart(5, '0')}`}, 'Fictional', ${x.status}, 4, ${x.round}, ${users[x.by]}::uuid, 'Zzperson', ${i % 2 === 0}) returning id`;
        submissions.push(row.id);
        for (const [round, under] of Object.entries(x.sent)) for (const key of under) {
          await db.client`insert into payroll_txn_submission_config_use (submission_id, round, config_id, tenant_id, company_id, submitter_user_id, config_name, masters)
            values (${row.id}::uuid, ${Number(round)}, ${configs[key]}::uuid, ${tenant}::uuid, ${companies[x.company]}::uuid, ${users[x.by]}::uuid, ${key}, ${JSON.stringify([{ userId: users.m1, name: 'Zzperson m1' }])}::text::jsonb)`;
        }
      }
      groups.push({ tenant, companies, users, items, configs, submissions });
    }

    const table = async (relation: string, order: string, without = '') =>
      (await db.client.unsafe(`select to_jsonb(t) ${without} as value from public.${relation} t order by ${order}`)).map((r) => r.value as Record<string, unknown>);
    const kept = async () => ({
      grants: await table('payroll_txn_submitter_grant', 'id', `- 'config_id'`), submissions: await table('payroll_txn_submission', 'id', `- 'config_id'`),
      uses: await table('payroll_txn_submission_config_use', 'submission_id, round, config_id'), settings: await table('payroll_txn_submission_setting', 'id'),
    });
    const old = await kept();
    expect(old.grants).toHaveLength(2 * CONFIGS.flatMap((c) => Object.values(c.access).flat()).length);
    expect(old.submissions).toHaveLength(2 * SUBMISSIONS.length);

    /** Under every login's own session, for every company: what `ask` answers. */
    const asked = async (ask: string): Promise<string[]> => {
      const out: string[] = [];
      for (const g of groups) for (const user of Object.values(g.users)) {
        const session = { tenantId: g.tenant, userId: user, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] } as unknown as SessionContext;
        await db.withTenant(session, async (tx) => {
          for (const company of Object.values(g.companies)) {
            const rows = await tx.execute<{ v: string }>(sql.raw(ask.replaceAll('$company', `'${company}'::uuid`)));
            out.push(...rows.map((r) => `${user}:${company}:${r.v}`));
          }
        });
      }
      return out.sort();
    };
    const fromTables = async () => (await db.client<{ pair: string }[]>`select distinct g.app_user_id || ':' || g.company_id || ':' || i.component_id as pair
      from payroll_txn_submitter_grant g join payroll_txn_submission_config c on c.id = g.config_id and c.active join payroll_txn_submission_config_pay_item i on i.config_id = c.id
      where g.active order by 1`).map((r) => r.pair).sort();
    const PAIRS_BEFORE = 'select component_id as v from app.payroll_txn_submit_items($company)';
    const expected = groups.flatMap((g) => [...new Set(CONFIGS.filter((c) => c.active !== false).flatMap((c) => Object.entries(c.access).flatMap(([user, places]) =>
      places.filter((p) => !p.startsWith('-')).flatMap((p) => c.items.map((code) => `${g.users[user]}:${g.companies[p]}:${g.items[code]}`)))))]).sort();
    const pairsBefore = await asked(PAIRS_BEFORE);
    expect(pairsBefore).toEqual(expected);
    expect(await fromTables()).toEqual(expected);
    // Before: the Master Persons follow what was sent under their configurations.
    const follows = await asked('select x.id as v from app.payroll_txn_master_submissions(null, $company, null, null, null, null, false, 25) x');
    expect(new Set(follows.map((f) => f.split(':')[0]))).toEqual(new Set(groups.flatMap((g) => [g.users.m1, g.users.m2, g.users.u3])));

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 1. The pairs, by the functions of the new version, by the one of the version before it, and by the tables.
    const pairsAfter = await asked('select distinct i.component_id as v from app.payroll_txn_submit_configs() c cross join lateral app.payroll_txn_config_items(c.config_id, c.company_id) i where c.company_id = $company');
    expect(pairsAfter).toEqual(pairsBefore);
    expect(await asked(PAIRS_BEFORE)).toEqual(pairsBefore);
    expect(await fromTables()).toEqual(pairsBefore);
    // 2. A Master Person who submits nothing has nothing; u3 has only what they submitted for before.
    for (const g of groups) for (const m of [g.users.m1, g.users.m2]) expect(pairsAfter.filter((p) => p.startsWith(m))).toEqual([]);
    expect(await asked('select x.id as v from app.payroll_txn_master_submissions(null, $company, null, null, null, null, false, 25) x')).toEqual([]);
    expect(await asked('select 1 as v where app.payroll_txn_coordinates()')).toEqual([]);
    expect(new Set((await asked('select c.config_id as v from app.payroll_txn_submit_configs() c')).map((x) => x.split(':')[0])))
      .toEqual(new Set(groups.flatMap((g) => ['u1', 'u2', 'u3', 'u4', 'u6', 'u7', 'u8', 'u9'].map((u) => g.users[u]))));

    // 3. Nothing stored before was changed.
    const now = await kept();
    expect(now.grants).toEqual(old.grants);
    expect(now.uses).toEqual(old.uses);
    expect(now.settings).toEqual(old.settings);
    expect(now.submissions.map((x, i) => Object.fromEntries(Object.keys(old.submissions[i] ?? {}).map((key) => [key, x[key]])))).toEqual(old.submissions);

    const configs = await db.client<{ id: string; tenant_id: string; name: string; description: string; active: boolean; version: number; criteria: object; cutoff_day: number | null; after_cutoff: string;
      review_notes: { splitFrom?: string; formerMasters?: boolean; cutoffDays?: { companyId: string; day: number | null }[] } | null; people: string[]; companies: string[]; access: number; items: string[]; masters: string[] }[]>`
      select c.id, c.tenant_id, c.name, c.description, c.active, c.version, c.criteria, c.cutoff_day, c.after_cutoff, c.review_notes,
        array(select distinct g.app_user_id::text from payroll_txn_submitter_grant g where g.config_id = c.id and g.active order by 1) as people,
        array(select distinct g.company_id::text from payroll_txn_submitter_grant g where g.config_id = c.id and g.active order by 1) as companies,
        (select count(*)::int from payroll_txn_submitter_grant g where g.config_id = c.id and g.active) as access,
        array(select p.code from payroll_txn_submission_config_pay_item i join pay_component p on p.id = i.component_id where i.config_id = c.id order by p.code) as items,
        array(select m.app_user_id::text from payroll_txn_submission_config_master m where m.config_id = c.id order by 1) as masters
      from payroll_txn_submission_config c order by c.tenant_id, c.name`;
    expect(configs.every((c) => c.access === c.people.length * c.companies.length)).toBe(true);
    // Everyone of the companies, as before; late ones still accepted.
    expect(configs.every((c) => Object.keys(c.criteria).length === 0 && c.after_cutoff === 'late' && c.description === 'Fictional purpose')).toBe(true);
    for (const g of groups) {
      const mine = configs.filter((c) => c.tenant_id === g.tenant), of = (id: string) => mine.find((c) => c.id === id)!;
      const copies = (key: Key) => mine.filter((c) => c.review_notes?.splitFrom === g.configs[key]);
      const ids = (map: Record<string, string>, keys: string[]) => keys.map((k) => map[k]).sort();
      expect(mine).toHaveLength(CONFIGS.length + 4);
      for (const c of mine) expect(c.name).not.toMatch(/zzperson/i);
      // 4. Two sets: the wider one stays, the other is a copy under the next free number.
      const sites = of(g.configs.sites), [narrow, ...rest] = copies('sites');
      expect(rest).toEqual([]);
      expect(sites).toMatchObject({ name: 'Group sites', version: 4, people: ids(g.users, ['u1', 'u2']), companies: ids(g.companies, ['A', 'B']), cutoff_day: 20 });
      expect(narrow).toMatchObject({ name: 'Group sites (3)', active: true, people: ids(g.users, ['u3', 'u4']), companies: [g.companies.A], items: ['BONUS', 'COMM'],
        cutoff_day: 25, masters: ids(g.users, ['m1', 'm2']), review_notes: { splitFrom: sites.id, formerMasters: true } });
      expect(sites.masters).toEqual(narrow.masters);
      expect(sites.review_notes).toEqual({ formerMasters: true, cutoffDays: [{ companyId: g.companies.B, day: 20 }, { companyId: g.companies.A, day: 25 }] });
      // Switched off stays switched off, in the copy too.
      const [quiet] = copies('off');
      expect([of(g.configs.off), quiet].map((c) => [c.name, c.active, c.companies])).toEqual([['Quiet sites', false, ids(g.companies, ['C', 'D'])], ['Quiet sites (2)', false, [g.companies.C]]]);
      const three = copies('three').sort((a, b) => a.name.localeCompare(b.name));
      expect([of(g.configs.three), ...three].map((c) => [c.name, c.people, c.companies])).toEqual([['Three sets', [g.users.u8], ids(g.companies, ['B', 'C', 'D'])],
        ['Three sets (2)', [g.users.u9], ids(g.companies, ['C', 'D'])], ['Three sets (3)', [g.users.u7], [g.companies.D]]]);
      // 5. Cut-off days: the company's own; none stays none; a company without one counts as different.
      expect(of(g.configs.beta)).toMatchObject({ name: 'Beta bonus', version: 3, cutoff_day: 20, review_notes: { formerMasters: true } });
      expect(of(g.configs.taken)).toMatchObject({ name: 'GROUP SITES (2)', version: 3, cutoff_day: 25, review_notes: null });
      expect(of(g.configs.none)).toMatchObject({ cutoff_day: null, review_notes: null });
      expect(of(g.configs.nobody)).toMatchObject({ cutoff_day: null, people: [], review_notes: { formerMasters: true } });
      expect(of(g.configs.mixed)).toMatchObject({ cutoff_day: 25, companies: ids(g.companies, ['A', 'C', 'D']) });
      expect(of(g.configs.mixed).review_notes?.cutoffDays?.map((d) => d.day)).toEqual([25, null, null]);
      // 6. Each submission's configuration.
      const own = await db.client<{ id: string; config_id: string | null }[]>`select id, config_id from payroll_txn_submission where tenant_id = ${g.tenant}::uuid`;
      expect(g.submissions.map((id) => own.find((x) => x.id === id)!.config_id)).toEqual(SUBMISSIONS.map((x) =>
        (x.expect === null ? null : x.expect.includes('|') ? narrow.id : g.configs[x.expect])));
    }
    // 7. The status guard is on again.
    expect(await db.client`select tgenabled::text as state from pg_trigger where tgrelid = 'public.payroll_txn_submission'::regclass and tgname = 'payroll_txn_submission_guard'`).toMatchObject([{ state: 'O' }]);
    await expect(db.client`update payroll_txn_submission set status = 'submitted' where status = 'draft'`).rejects.toThrow();

    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger();
    expect(applied).toHaveLength(journal.entries.length);
    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect(await ledger()).toEqual(applied);
    expect(await kept()).toEqual(now);
  } finally {
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(before, { recursive: true, force: true });
  }
}, 420_000);
