/** Board df384f3d — migration 11140 (the Reason field is Required or Optional) over a POPULATED database. A scratch database is
 * brought to the migration before 11140, filled with leave types of two groups of companies as the build before could have left
 * them, and then upgraded with the ordinary migrator. It proves:
 *  - what each application form offers is what it offered before, for every leave type; the one difference is a type that was Not
 *    shown, which has the field from now on and may be left empty;
 *  - a type that was Not shown is Optional, also one that something else had left Required, which Not shown used to beat;
 *  - ticks nobody read are gone and every tick of a Required type stays, archived leave types included;
 *  - one system event for each leave type it touched, with the names of the reasons, and none for any other;
 *  - nothing else moved: every other column, every reason, and every application with the reason it recorded;
 *  - the count statement to read before a release, as it is written in scripts/count-leave-reason-settings-df384f3d.sql;
 *  - in one transaction with a migration that adds a column in between, no changed row loses what that column holds;
 *  - a second run changes nothing, and the migration stops when row security would hide rows from it.
 * Fictional rows only; hosted only. */
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { expect, it } from 'vitest';
import { createDb } from '../db/client';
import { leaveReasonRuleOf, offeredLeaveReasons } from '../lib/leave-reason-choice';

const TAG = '11140_leave_reason_two_settings';
type Row = Record<string, unknown>;

/** The reasons of each group; the last one is switched off. */
const REASONS = ['Family matters', 'funeral', 'Moving house', 'Wedding', 'Old reason'] as const;
type Reason = (typeof REASONS)[number];
type Fixture = { key: string; required?: true; hidden?: true; archived?: true; ticked?: Reason[] };
const TYPES: Fixture[] = [
  { key: 'OPTIONAL' },
  { key: 'OPTIONAL_OLD_TICKS', ticked: ['Wedding', 'funeral'] },
  { key: 'OPTIONAL_OLD_TICK_OFF', ticked: ['Old reason'] },
  { key: 'REQUIRED', required: true, ticked: ['Wedding', 'Old reason'] },
  { key: 'REQUIRED_NO_TICKS', required: true },
  { key: 'HIDDEN', hidden: true },
  { key: 'HIDDEN_OLD_TICKS', hidden: true, ticked: ['Moving house', 'Family matters'] },
  { key: 'HIDDEN_AND_REQUIRED', required: true, hidden: true, ticked: ['Wedding'] },
  { key: 'ARCHIVED_OPTIONAL_OLD_TICKS', archived: true, ticked: ['Wedding'] },
  { key: 'ARCHIVED_REQUIRED', archived: true, required: true, ticked: ['funeral'] },
  { key: 'ARCHIVED_HIDDEN', archived: true, hidden: true },
];
const isTouched = (f: Fixture) => Boolean(f.hidden || (!f.required && f.ticked));

/** What the build before drew: Not shown wins; Optional is every active reason; Required the ticked ones, or all while none is active. */
const formBefore = (f: Fixture) => {
  if (f.hidden) return null;
  const active = REASONS.filter((reason) => reason !== 'Old reason');
  const ticked = active.filter((reason) => f.ticked?.includes(reason));
  return { required: f.required === true, offers: f.required && ticked.length > 0 ? ticked : active };
};

it('makes Not shown Optional, clears ticks nobody read, and changes no other form and nothing else', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_leave_reasons_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const earlier = mkdtempSync(join(tmpdir(), 'aihr-pre11140-'));
  const journal = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] };
  const start = journal.entries.findIndex((entry) => entry.tag === TAG);
  expect(start).toBeGreaterThan(0);
  mkdirSync(join(earlier, 'meta'));
  writeFileSync(join(earlier, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, start) }));
  for (const entry of journal.entries.slice(0, start)) copyFileSync(join('db/migrations', entry.tag + '.sql'), join(earlier, entry.tag + '.sql'));
  const chunks = readFileSync(join('db/migrations', TAG + '.sql'), 'utf8').split('--> statement-breakpoint').map((c) => c.trim());
  const report = readFileSync('scripts/count-leave-reason-settings-df384f3d.sql', 'utf8').split('-- BEGIN report')[1]!.split('-- END report')[0]!.replace(/^[^\n]*\n/, '');
  const notices: string[] = [];
  let target: ReturnType<typeof createDb> | undefined;
  let watcher: ReturnType<typeof postgres> | undefined;
  try {
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    target = createDb(destinationUrl.toString(), { max: 1 });
    const db = target;
    await migrate(db.db, { migrationsFolder: earlier });
    watcher = postgres(destinationUrl.toString(), { max: 1, onnotice: (n) => { if (/^11140/.test(n.message)) notices.push(n.message); } });
    const notified = watcher;

    const groups: { tenant: string; types: Map<string, string>; reasons: Map<Reason, string> }[] = [];
    for (const n of [1, 2]) {
      const tenant = randomUUID(), company = randomUUID(), worker = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${worker}::uuid, ${tenant}::uuid, 'Fictional Worker', ${`${randomUUID()}@fixture.test`})`;
      const [{ id: employment }] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${worker}::uuid, '2024-01-01', 'FX-1') returning id`;
      const reasons = new Map<Reason, string>(), types = new Map<string, string>();
      for (const reason of REASONS) {
        const [row] = await db.client<{ id: string }[]>`insert into leave_reason (tenant_id, name, active) values (${tenant}::uuid, ${reason}, ${reason !== 'Old reason'}) returning id`;
        reasons.set(reason, row!.id);
      }
      for (const f of TYPES) {
        const [row] = await db.client<{ id: string }[]>`insert into leave_type (tenant_id, code, name, paid, employee_remark_required, reason_shown, archived_at)
          values (${tenant}::uuid, ${f.key}, ${`Fictional ${f.key} Leave`}, true, ${f.required === true}, ${f.hidden !== true}, ${f.archived ? '2026-01-05T00:00:00Z' : null}) returning id`;
        types.set(f.key, row!.id);
        for (const reason of f.ticked ?? []) await db.client`insert into leave_type_reason (leave_type_id, leave_reason_id, tenant_id) values (${row!.id}::uuid, ${reasons.get(reason)!}::uuid, ${tenant}::uuid)`;
      }
      // Applications that recorded a reason, one of them for a type whose tick is about to go.
      for (const [i, key] of ['OPTIONAL_OLD_TICKS', 'HIDDEN', 'REQUIRED'].entries()) {
        await db.client`insert into leave_request (tenant_id, employment_id, leave_type_id, start_date, end_date, days, duration_type, status, reason, leave_reason_id)
          values (${tenant}::uuid, ${employment}::uuid, ${types.get(key)!}::uuid, ${`2026-02-0${i + 2}`}, ${`2026-02-0${i + 2}`}, 1, 'full_day', 'pending', 'Wedding', ${reasons.get('Wedding')!}::uuid)`;
      }
      groups.push({ tenant, types, reasons });
    }

    // 11170 (board 80f9d462), in the same run, adds employment.end_recorded_at; its own upgrade test reads that column. So does
    // 11220 (board a57a182b) for leave_request.replaced_by_request_id and leave_type.replaces_annual_leave.
    const digest = async (relation: string, order = 'id') => (await db.client.unsafe(`select count(*)::int as rows, md5(string_agg((to_jsonb(t) - 'end_recorded_at' - 'replaced_by_request_id')::text, '|' order by ${order})) as digest from public.${relation} t`)).map((r) => ({ ...r }))[0]!;
    const ofThis = `coalesce(payload->>'migration', '') = '${TAG}'`;
    const kept = async () => ({
      applications: await digest('leave_request'), reasons: await digest('leave_reason'), companies: await digest('company'), employments: await digest('employment'),
      otherEvents: (await db.client.unsafe(`select count(*)::int as rows from public.domain_event where not (${ofThis})`))[0]!.rows,
    });
    const readTypes = async () => new Map((await db.client`select to_jsonb(t) - 'replaces_annual_leave' as value from public.leave_type t`).map((r) => [(r.value as Row).id as string, r.value as Row] as const));
    const ticksOf = async () => (await db.client<{ type: string; reason: string }[]>`select leave_type_id as type, leave_reason_id as reason from leave_type_reason order by 1, 2`).map((r) => `${r.type} ${r.reason}`);
    const events = async () => (await db.client.unsafe(`select tenant_id, aggregate_type, aggregate_id, event_type, actor_type, actor_id, subject_employment_id, payload from public.domain_event where ${ofThis} order by tenant_id, aggregate_id`)).map((r) => ({ ...r }));
    const old = await kept(), oldTypes = await readTypes(), oldTicks = await ticksOf(), oldEvents = await events();
    expect(oldTypes.size).toBe(2 * TYPES.length);
    expect(oldEvents).toEqual([]);

    // 1. The count statement, read before the installation: by hand from the fixtures.
    const tally = (archived: boolean) => {
      const number = (test: (f: Fixture) => unknown) => String(2 * TYPES.filter((f) => Boolean(f.archived) === archived && test(f)).length);
      return {
        state: archived ? 'inactive' : 'active', leave_types: number(() => true), not_shown: number((f) => f.hidden), optional_with_old_ticks: number((f) => !f.hidden && !f.required && f.ticked),
        required: number((f) => !f.hidden && f.required), required_without_ticks: number((f) => !f.hidden && f.required && !f.ticked),
      };
    };
    const count = async () => (await db.client.begin('read only', (tx) => tx.unsafe(report))).map((r) => ({ ...r }));
    expect(await count()).toEqual([tally(false), tally(true)]);
    expect(Object.values(tally(false)), 'every column has something to count').not.toContain('0');

    // 2. What it says while it runs, its stop when row security would hide the rows, and a column added in the same transaction.
    const undo = new Error('undone');
    const undone = (work: (tx: postgres.TransactionSql) => Promise<unknown>) => notified.begin(async (tx) => { await work(tx); throw undo; }).catch((e) => { if (e !== undo) throw e; });
    const run = async (tx: postgres.TransactionSql) => { for (const chunk of chunks) await tx.unsafe(chunk); };
    const unread = TYPES.filter((f) => isTouched(f) && f.ticked), hidden = TYPES.filter((f) => f.hidden);
    const said = (shown: number, ticks: number, cleared: number) => `11140: ${shown} leave type(s) were Not shown and are Optional; ${ticks} unread tick(s) removed from ${cleared} leave type(s)`;
    await undone(run);
    expect(notices.splice(0)).toEqual([said(2 * hidden.length, 2 * unread.flatMap((f) => f.ticked!).length, 2 * unread.length)]);
    for (const table of ['leave_type', 'leave_type_reason', 'leave_reason']) {
      let stopped: string | undefined;
      await undone(async (tx) => {
        await tx.unsafe(`alter table public.${table} force row level security`);
        stopped = await tx.savepoint((inner) => inner.unsafe(chunks[0]!)).then(() => 'ran', (e: { code?: string }) => e.code);
      });
      expect(stopped, `row security forced on ${table}`).toBe('55000');
    }
    let lost = -1;
    await undone(async (tx) => {
      await tx.unsafe("update public.leave_type set name = name || ' 2'");
      await tx.unsafe('alter table public.leave_type add column added_between text');
      await tx.unsafe('alter table public.leave_type disable trigger leave_type_rule_version');
      await tx.unsafe("update public.leave_type set added_between = 'filled'");
      await tx.unsafe('alter table public.leave_type enable trigger leave_type_rule_version');
      await run(tx);
      lost = Number((await tx.unsafe('select count(*) as n from public.leave_type where added_between is null'))[0]!.n);
    });
    expect(lost, 'a column an earlier migration of the same transaction added keeps its value').toBe(0);
    notices.splice(0);
    expect([await readTypes(), await ticksOf(), await events()], 'undone').toEqual([oldTypes, oldTicks, oldEvents]);

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 3. Each leave type: what its form offers, its columns and its ticks.
    const now = await readTypes(), nowTicks = await ticksOf();
    for (const [n, g] of groups.entries()) for (const f of TYPES) {
      const label = `group ${n + 1} ${f.key}`, id = g.types.get(f.key)!, was = oldTypes.get(id)!, is = now.get(id)!;
      expect(is, label).toEqual({ ...was, reason_shown: true, employee_remark_required: f.required === true && !f.hidden, ...(f.hidden ? { rule_version: Number(was.rule_version) + 1 } : {}) });
      const left = nowTicks.filter((row) => row.startsWith(id)).map((row) => row.slice(id.length + 1));
      expect(left.sort(), label).toEqual(isTouched(f) ? [] : (f.ticked ?? []).map((reason) => g.reasons.get(reason)!).sort());
      const rule = leaveReasonRuleOf({ employeeRemarkRequired: is.employee_remark_required as boolean, tickedReasonIds: left });
      const active = REASONS.filter((reason) => reason !== 'Old reason').map((reason) => ({ id: g.reasons.get(reason)!, name: reason }));
      const form = { required: rule.setting === 'required', offers: offeredLeaveReasons(rule, active).map((reason) => reason.name) };
      expect(form, label).toEqual(formBefore(f) ?? { required: false, offers: active.map((reason) => reason.name) });
    }
    // Without the migration, a list left over from an earlier Required would have come into force.
    const leftOver = leaveReasonRuleOf({ employeeRemarkRequired: false, tickedReasonIds: [groups[0]!.reasons.get('Wedding')!] });
    expect(offeredLeaveReasons(leftOver, [...groups[0]!.reasons.values()].map((id) => ({ id })))).toHaveLength(1);

    // 4. One event for each leave type it touched, and nothing else moved.
    const named = (f: Fixture) => (f.ticked ? [...f.ticked].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).join(', ') : null);
    const expected = groups.flatMap((g) => TYPES.filter(isTouched).map((f) => ({
      tenant_id: g.tenant, aggregate_type: 'leave-type', aggregate_id: g.types.get(f.key)!, event_type: 'leave-type.updated', actor_type: 'system', actor_id: null, subject_employment_id: null,
      payload: { before: { reasonField: f.hidden ? 'hidden' : 'optional', reasonsToChoose: named(f) }, after: { reasonField: 'optional', reasonsToChoose: null }, board: 'df384f3d', migration: TAG },
    })));
    const byType = (rows: Row[]) => [...rows].sort((a, b) => String(a.aggregate_id).localeCompare(String(b.aggregate_id)));
    expect(byType(await events())).toEqual(byType(expected));
    expect(expected.length).toBe(2 * 7);
    expect(await kept()).toEqual(old);

    // 5. Once only: by the migrator, and by the statements themselves. The count statement then has nothing left to say.
    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger(), recorded = await events();
    expect(applied).toHaveLength(journal.entries.length);
    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect(await ledger()).toEqual(applied);
    await notified.begin(run);
    expect(notices.splice(0)).toEqual([said(0, 0, 0)]);
    expect([await readTypes(), await ticksOf(), await events()]).toEqual([now, nowTicks, recorded]);
    expect((await count()).map((r) => [r.state, r.not_shown, r.optional_with_old_ticks])).toEqual([['active', '0', '0'], ['inactive', '0', '0']]);
  } finally {
    if (watcher) await watcher.end();
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(earlier, { recursive: true, force: true });
  }
}, 420_000);
