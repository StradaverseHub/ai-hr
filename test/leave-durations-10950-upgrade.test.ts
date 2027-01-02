/** Board 54667f1a — migration 10950 (the minimum days per application decides the durations) over a POPULATED database. A
 * scratch database is brought to the migration before 10950, filled with leave types of two groups of companies and with
 * applications, and then upgraded with the ordinary migrator. It proves:
 *  - every leave type takes and refuses the same full, half and hourly applications before and after, each answer worked out here
 *    from the stored columns for the build before and asked of lib/leave-durations.ts for this one; the one difference is named;
 *  - a leave type no minimum stands for is not guessed: it keeps its columns, and the migration names it by its id only;
 *  - the override rule that changes nothing is dropped, and no other rule;
 *  - every other column of every leave type, and every application, balance row, table and company, is as it was;
 *  - what the BUILD BEFORE THIS ONE answers on the converted rows, during the installation and after a code rollback: the same,
 *    but for one application on a type that got a minimum of 1 (a full day charged 0.5 day); what it creates in the meantime;
 *  - the count statement to read before a release, as it is written in scripts/count-leave-durations-54667f1a.sql;
 *  - in one transaction with migrations that add a column in between, no converted row loses what that column holds;
 *  - a second run changes nothing, and the conversion stops when row security would hide rows from it.
 * The same leave types through the real submission are in test/leave-minimum-applications-54667f1a.test.ts.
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
import { leaveDurationRuleOf, leaveTypeAllowsDuration, meetsLeaveMinimum } from '../lib/leave-durations';
import { changedBy10950, dropsBalanceRule10950, minimumAfter10950 } from './helpers/leave-minimum-10950';

const TAG = '10950_leave_minimum_decides_durations';
type Row = Record<string, unknown>;

/** What becomes of a leave type: the names the count statement gives them. */
type Outcome = 'one' | 'half' | 'none' | 'agrees' | 'keeps_durations' | 'keeps_minimum' | 'keeps_maximum';
type Fixture = { key: string; outcome: Outcome; columns?: Row; dropped?: true; otherRule?: true };
const HALVES = ['half_day_am', 'half_day_pm'];
const EVERY = [...HALVES, 'hourly'];
const BLOCK = { trigger: 'insufficient_balance', action: 'block', enabled: true };
const SPLIT = { trigger: 'insufficient_balance', action: 'split_unpaid', enabled: true };
const NOTICE = { trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true };
const INACTIVE = { archived_at: '2026-01-05T00:00:00Z' };
/** `targetLeaveTypeId` names another fixture here; its id is filled in below. */
const offer = (target: string) => ({ ...NOTICE, targetLeaveTypeId: target });

const FIRST_GROUP: Fixture[] = [
  { key: 'NOTHING', outcome: 'one' },
  { key: 'EMPTY', outcome: 'one', columns: { durations: [] } },
  { key: 'FULL_LISTED', outcome: 'one', columns: { durations: ['full_day'] } },
  { key: 'BOTH_HALVES', outcome: 'half', columns: { durations: HALVES } },
  { key: 'BOTH_HALVES_TURNED', outcome: 'half', columns: { durations: [...HALVES].reverse() } },
  { key: 'EVERY_DURATION', outcome: 'none', columns: { durations: EVERY } },
  // No minimum stands for these.
  { key: 'ONLY_FIRST', outcome: 'keeps_durations', columns: { durations: ['half_day_am'] } },
  { key: 'ONLY_SECOND', outcome: 'keeps_durations', columns: { durations: ['half_day_pm'] } },
  { key: 'ONLY_HOURS', outcome: 'keeps_durations', columns: { durations: ['hourly'] } },
  { key: 'FIRST_AND_HOURS', outcome: 'keeps_durations', columns: { durations: ['half_day_am', 'hourly'] } },
  // A minimum is set already: said by it, or not.
  { key: 'MIN_1', outcome: 'agrees', columns: { min_days_per_application: '1.00' } },
  { key: 'MIN_2', outcome: 'agrees', columns: { min_days_per_application: '2.00' } },
  { key: 'HALVES_MIN_HALF', outcome: 'agrees', columns: { durations: HALVES, min_days_per_application: '0.50' } },
  { key: 'MIN_HALF', outcome: 'keeps_minimum', columns: { min_days_per_application: '0.50' } },
  { key: 'HALVES_MIN_1', outcome: 'keeps_minimum', columns: { durations: HALVES, min_days_per_application: '1.00' } },
  { key: 'EVERY_MIN_HALF', outcome: 'keeps_minimum', columns: { durations: EVERY, min_days_per_application: '0.50' } },
  // A maximum below the minimum the type would get.
  { key: 'MAX_HALF', outcome: 'keeps_maximum', columns: { max_consecutive_days: '0.50', max_consecutive_unit: 'working_days' } },
  { key: 'HALVES_MAX_HALF', outcome: 'half', columns: { durations: HALVES, max_consecutive_days: '0.50', max_consecutive_unit: 'working_days' } },
  { key: 'MAX_1', outcome: 'one', columns: { max_consecutive_days: '1.00', max_consecutive_unit: 'working_days' } },
  // The override rules.
  { key: 'BLOCK', outcome: 'one', columns: { override_rules: [BLOCK] }, dropped: true },
  { key: 'OFFER_AND_BLOCK', outcome: 'half', columns: { durations: HALVES, override_rules: [offer('EMERGENCY'), BLOCK] }, dropped: true },
  { key: 'BLOCK_BUT_MINIMUM_SET', outcome: 'agrees', columns: { min_days_per_application: '4.00', override_rules: [BLOCK] }, dropped: true },
  { key: 'BLOCK_NEGATIVE', outcome: 'one', columns: { override_rules: [BLOCK], allow_negative_balance: true }, otherRule: true },
  { key: 'BLOCK_UNPAID', outcome: 'one', columns: { override_rules: [BLOCK], allow_unpaid_leave: true }, otherRule: true },
  { key: 'BLOCK_AND_SPLIT', outcome: 'one', columns: { override_rules: [BLOCK, SPLIT] }, otherRule: true },
  { key: 'BLOCK_OFF', outcome: 'one', columns: { override_rules: [{ ...BLOCK, enabled: false }] } },
  { key: 'SPLIT', outcome: 'one', columns: { override_rules: [SPLIT], allow_unpaid_leave: true }, otherRule: true },
  { key: 'OFFER', outcome: 'one', columns: { override_rules: [offer('EMERGENCY')] } },
  { key: 'OFFER_WITHOUT_TARGET', outcome: 'one', columns: { override_rules: [NOTICE] } },
  { key: 'OFFER_ELSEWHERE', outcome: 'one', columns: { override_rules: [offer('BOTH_HALVES')] }, otherRule: true },
  { key: 'NOTICE_BLOCK', outcome: 'one', columns: { override_rules: [{ ...NOTICE, action: 'block' }] } },
  { key: 'EMERGENCY', outcome: 'one' },
  // Inactive leave types are converted as well.
  { key: 'OLD_NOTHING', outcome: 'one', columns: INACTIVE },
  { key: 'OLD_HALVES', outcome: 'half', columns: { ...INACTIVE, durations: HALVES } },
  { key: 'OLD_FIRST', outcome: 'keeps_durations', columns: { ...INACTIVE, durations: ['half_day_am'] } },
  { key: 'OLD_BLOCK', outcome: 'one', columns: { ...INACTIVE, override_rules: [BLOCK] }, dropped: true },
];
/** The same codes, set up differently: one group's leave types say nothing about the other's. */
const SECOND_GROUP: Fixture[] = [
  { key: 'NOTHING', outcome: 'none', columns: { durations: EVERY } },
  { key: 'BOTH_HALVES', outcome: 'one' },
  { key: 'ONLY_FIRST', outcome: 'half', columns: { durations: HALVES } },
  { key: 'BLOCK', outcome: 'one', columns: { override_rules: [BLOCK], allow_unpaid_leave: true }, otherRule: true },
  // Its Emergency Leave type is inactive, so the offer rests: no other leave type is meant by it.
  { key: 'OFFER', outcome: 'one', columns: { override_rules: [offer('EMERGENCY')] } },
  { key: 'EMERGENCY', outcome: 'one', columns: INACTIVE },
];

/** The applications compared: what each is charged, without and with the full-day deduction on a half-day shift. */
const APPLICATIONS = {
  'a full day': { duration: 'full_day', days: 1 },
  'a full day on a half-day shift': { duration: 'full_day', days: 0.5 },
  'a full day and a half-day shift': { duration: 'full_day', days: 1.5 },
  'three days': { duration: 'full_day', days: 3 },
  'a morning': { duration: 'half_day_am', days: 0.5 },
  'an afternoon': { duration: 'half_day_pm', days: 0.5 },
  'two hours': { duration: 'hourly', days: 0.25 },
  'a whole day in hours': { duration: 'hourly', days: 1.13 },
} as const;
type Asked = keyof typeof APPLICATIONS;
const ASKED = Object.keys(APPLICATIONS) as Asked[];
/** The build before: two settings, the durations as they are ticked and the minimum against the days charged. Emergency Leave is
 *  exempt from the minimum in both builds. */
const before = (row: Row, asked: Asked) => {
  const { duration, days } = APPLICATIONS[asked];
  const allowed = duration === 'full_day' || (Array.isArray(row.durations) && row.durations.includes(duration));
  return allowed && (row.code === 'EMERGENCY' || row.min_days_per_application == null || days >= Number(row.min_days_per_application));
};
/** This build. */
const after = (row: Row, asked: Asked) => {
  const type = { durations: row.durations, minDaysPerApplication: row.min_days_per_application as string | null };
  return leaveTypeAllowsDuration(type, APPLICATIONS[asked].duration) && (row.code === 'EMERGENCY' || meetsLeaveMinimum(type, APPLICATIONS[asked]));
};
const answers = (row: Row, of: typeof before) => Object.fromEntries(ASKED.map((asked) => [asked, of(row, asked)]));
/** The applications of which the two answers differ. */
const differing = (a: Record<string, boolean>, b: Record<string, boolean>) => ASKED.filter((asked) => a[asked] !== b[asked]);

it('gives every leave type the minimum that stands for its durations, and changes no answer and nothing else', async () => {
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_leave_minimum_' + randomUUID().replaceAll('-', '');
  const adminUrl = new URL(sourceUrl); adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1 });
  const destinationUrl = new URL(sourceUrl); destinationUrl.pathname = '/' + name;
  const earlier = mkdtempSync(join(tmpdir(), 'aihr-pre10950-'));
  const journal = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] };
  const start = journal.entries.findIndex((entry) => entry.tag === TAG);
  expect(start).toBeGreaterThan(0);
  mkdirSync(join(earlier, 'meta'));
  writeFileSync(join(earlier, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, start) }));
  for (const entry of journal.entries.slice(0, start)) copyFileSync(join('db/migrations', entry.tag + '.sql'), join(earlier, entry.tag + '.sql'));
  const chunks = readFileSync(join('db/migrations', TAG + '.sql'), 'utf8').split('--> statement-breakpoint').map((c) => c.trim());
  const report = readFileSync('scripts/count-leave-durations-54667f1a.sql', 'utf8').split('-- BEGIN report')[1]!.split('-- END report')[0]!.replace(/^[^\n]*\n/, '');
  const notices: { severity: string; message: string }[] = [];
  let target: ReturnType<typeof createDb> | undefined;
  let watcher: ReturnType<typeof postgres> | undefined;
  try {
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    target = createDb(destinationUrl.toString(), { max: 1 });
    const db = target;
    await migrate(db.db, { migrationsFolder: earlier });
    watcher = postgres(destinationUrl.toString(), { max: 1, onnotice: (n) => { if (/^10950/.test(n.message)) notices.push({ severity: n.severity, message: n.message }); } });
    const notified = watcher;

    const groups: { session: SessionContext; ids: Map<string, string>; fixtures: Fixture[] }[] = [];
    const sent = new Map<string, Row>();
    for (const [n, fixtures] of [FIRST_GROUP, SECOND_GROUP].entries()) {
      const tenant = randomUUID(), company = randomUUID(), hr = randomUUID(), user = randomUUID(), worker = randomUUID();
      await db.client`insert into tenant (id, workos_org_id, name) values (${tenant}::uuid, ${`org_${randomUUID()}`}, ${`Fictional Group ${n + 1}`})`;
      await db.client`insert into company (id, tenant_id, legal_name) values (${company}::uuid, ${tenant}::uuid, 'Fictional Alpha Sdn Bhd')`;
      for (const [id, label] of [[hr, 'Fictional Officer'], [worker, 'Fictional Worker']])
        await db.client`insert into person (id, tenant_id, full_name, primary_email) values (${id}::uuid, ${tenant}::uuid, ${label}, ${`${randomUUID()}@fixture.test`})`;
      await db.client`insert into app_user (id, tenant_id, workos_user_id, person_id) values (${user}::uuid, ${tenant}::uuid, ${`user_${randomUUID()}`}, ${hr}::uuid)`;
      await db.client`insert into role_assignment (tenant_id, app_user_id, role) values (${tenant}::uuid, ${user}::uuid, 'hr_admin')`;
      const [{ id: employment }] = await db.client<{ id: string }[]>`insert into employment (tenant_id, company_id, person_id, hired_on, employee_code) values (${tenant}::uuid, ${company}::uuid, ${worker}::uuid, '2024-01-01', 'FX-1') returning id`;
      const ids = new Map(fixtures.map((f) => [f.key, randomUUID()]));
      for (const f of fixtures) {
        const id = ids.get(f.key)!;
        await db.client`insert into leave_type ${db.client({ id, tenant_id: tenant, code: f.key, name: `Fictional ${f.key} Leave`, paid: true })}`;
        // In one statement: the database keeps a maximum and its unit together.
        const columns = Object.entries(f.columns ?? {});
        const stored = columns.map(([, value]) => (Array.isArray(value) ? JSON.stringify(value.map((v) => (v?.targetLeaveTypeId ? { ...v, targetLeaveTypeId: ids.get(v.targetLeaveTypeId) } : v))) : value) as string);
        if (columns.length > 0) await db.client.unsafe(`update leave_type set ${columns.map(([column, value], i) => `${column} = $${i + 1}${Array.isArray(value) ? '::text::jsonb' : ''}`).join(', ')} where id = $${columns.length + 1}`, [...stored, id]);
        await db.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on) values (${tenant}::uuid, ${employment}::uuid, ${id}::uuid, 'adjustment', 5, '2026-01-01')`;
        await db.client`insert into entitlement_template (tenant_id, lineage_id, leave_type_id, name, service_bands, valid_from) values (${tenant}::uuid, ${randomUUID()}::uuid, ${id}::uuid, ${`Fictional ${f.key}`}, '[{"minYears":0,"days":5}]'::jsonb, '2025-01-01')`;
      }
      // Applications on their way, each one the build before took: whatever the conversion does, they stay as they are.
      for (const [i, [key, asked, status]] of ([['NOTHING', 'a full day on a half-day shift', 'pending'], ['BOTH_HALVES', 'a morning', 'pending'], ['EVERY_DURATION', 'two hours', 'pending'],
        ['ONLY_FIRST', 'a morning', 'approved'], ['MAX_HALF', 'a full day on a half-day shift', 'approved']] as const).entries()) {
        if (n > 0 || !ids.has(key)) continue;
        const { duration, days } = APPLICATIONS[asked];
        const [row] = await db.client`insert into leave_request (tenant_id, employment_id, leave_type_id, start_date, end_date, days, duration_type, hours, status)
          values (${tenant}::uuid, ${employment}::uuid, ${ids.get(key)!}::uuid, ${`2026-02-0${i + 1}`}, ${`2026-02-0${i + 1}`}, ${days}, ${duration}, ${duration === 'hourly' ? 2 : null}, ${status}) returning id`;
        sent.set(row!.id as string, { leave_type_id: ids.get(key)!, days, duration });
      }
      groups.push({ session: { tenantId: tenant, userId: user, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] } as unknown as SessionContext, ids, fixtures });
    }
    expect(sent.size).toBe(5);

    // 11070 (board a90db304), in the same run, adds the ledger's generation_run_id; its own upgrade test reads that column.
    // 11170 (board 80f9d462), in the same run too, adds employment.end_recorded_at; its own upgrade test reads that column.
    const digest = async (relation: string) => (await db.client.unsafe(`select count(*)::int as rows, md5(string_agg((to_jsonb(t) - 'generation_run_id' - 'end_recorded_at' - 'replaced_by_request_id')::text, '|' order by id)) as digest from public.${relation} t`)).map((r) => ({ ...r }));
    const kept = async () => ({ applications: await digest('leave_request'), ledger: await digest('leave_ledger'), tables: await digest('entitlement_template'), companies: await digest('company'), employments: await digest('employment') });
    const types = async () => new Map((await db.client`select to_jsonb(t) as value from public.leave_type t`).map((r) => [(r.value as Row).id as string, r.value as Row] as const));
    const old = await kept(), oldTypes = await types();
    expect(oldTypes.size).toBe(FIRST_GROUP.length + SECOND_GROUP.length);
    for (const table of Object.values(old)) expect(table[0]!.rows).toBeGreaterThan(0);

    // 1. The count statement, read before the installation. By hand from the outcomes named above.
    const all = [...FIRST_GROUP, ...SECOND_GROUP];
    const tally = (state: 'active' | 'inactive', of: Fixture[]) => {
      const number = (test: (f: Fixture) => boolean | undefined) => String(of.filter((f) => ('archived_at' in (f.columns ?? {})) === (state === 'inactive') && test(f)).length);
      return {
        state, leave_types: number(() => true),
        keeps_one_half_or_hours: number((f) => f.outcome === 'keeps_durations'), keeps_other_minimum: number((f) => f.outcome === 'keeps_minimum'), keeps_low_maximum: number((f) => f.outcome === 'keeps_maximum'),
        other_enabled_rules: number((f) => f.otherRule),
        gets_minimum_1: number((f) => f.outcome === 'one'), gets_minimum_half: number((f) => f.outcome === 'half'), stays_without_minimum: number((f) => f.outcome === 'none'),
        already_said_by_minimum: number((f) => f.outcome === 'agrees'), of_these_minimum_1: number((f) => f.key === 'MIN_1'), balance_rule_dropped: number((f) => f.dropped),
      };
    };
    const count = async () => (await db.client.begin('read only', (tx) => tx.unsafe(report))).map((r) => ({ ...r }));
    expect(await count()).toEqual([tally('active', all), tally('inactive', all)]);
    expect(Object.values(tally('active', all)), 'every column has something to count').not.toContain('0');

    // 2. What the migration says while it runs, and its stop when row security would hide the rows. Both undone.
    const undo = new Error('undone');
    const undone = (work: (tx: postgres.TransactionSql) => Promise<unknown>) => notified.begin(async (tx) => { await work(tx); throw undo; }).catch((e) => { if (e !== undo) throw e; });
    const run = async (tx: postgres.TransactionSql) => { for (const chunk of chunks) await tx.unsafe(chunk); };
    await undone(run);
    const number = (outcome: Outcome) => all.filter((f) => f.outcome === outcome).length;
    const keptIds = groups.flatMap((g) => g.fixtures.filter((f) => f.outcome.startsWith('keeps')).map((f) => g.ids.get(f.key)!)).sort();
    expect(keptIds.length).toBeGreaterThan(7);
    const warning = { severity: 'WARNING', message: `10950: ${keptIds.length} leave type(s) keep their own durations, because no minimum stands for them: ${keptIds.join(', ')}` };
    expect(notices.splice(0)).toEqual([
      { severity: 'NOTICE', message: `10950: minimum of 1 day set on ${number('one')} leave type(s), 0.5 day on ${number('half')}; a balance rule that changed nothing dropped on ${all.filter((f) => f.dropped).length}` },
      warning,
    ]);
    let stopped: string | undefined;
    await undone(async (tx) => {
      await tx.unsafe('alter table public.leave_type force row level security');
      stopped = await tx.savepoint((inner) => inner.unsafe(chunks[0]!)).then(() => 'ran', (e: { code?: string }) => e.code);
    });
    expect(stopped, 'row security forced on leave_type').toBe('55000');
    // Several migrations in one transaction: an earlier one changes a leave type, the next adds a column and fills it. The version
    // trigger would give each converted row the columns it saw first; with the migration's DISCARD PLANS the new one stays.
    const emptied = async (statements: string[]) => {
      const rows: number[] = [];
      await undone(async (tx) => {
        await tx.unsafe("update public.leave_type set name = name || ' 2'");
        await tx.unsafe('alter table public.leave_type add column added_between text');
        await tx.unsafe('alter table public.leave_type disable trigger leave_type_rule_version');
        await tx.unsafe("update public.leave_type set added_between = 'filled'");
        await tx.unsafe('alter table public.leave_type enable trigger leave_type_rule_version');
        for (const statement of statements) await tx.unsafe(statement);
        rows.push(Number((await tx.unsafe('select count(*) as n from public.leave_type where added_between is null'))[0]!.n));
      });
      return rows;
    };
    const without = chunks.filter((chunk) => chunk !== 'DISCARD PLANS;');
    expect(without).toHaveLength(chunks.length - 1);
    expect(await emptied(chunks)).toEqual([0]);
    expect(await emptied(without), 'without DISCARD PLANS').toEqual([all.filter((f) => f.outcome === 'one' || f.outcome === 'half' || f.dropped).length]);
    notices.splice(0);
    expect(await types(), 'undone').toEqual(oldTypes);

    await migrate(db.db, { migrationsFolder: 'db/migrations' });

    // 3. Each leave type: its minimum, its rules, and the same answers as before.
    const now = await types();
    expect(now.size).toBe(oldTypes.size);
    const minimum: Partial<Record<Outcome, number>> = { one: 1, half: 0.5 };
    for (const [index, g] of groups.entries()) for (const f of g.fixtures) {
      const label = `group ${index + 1} ${f.key}`, was = oldTypes.get(g.ids.get(f.key)!)!, is = now.get(g.ids.get(f.key)!)!;
      expect(is.min_days_per_application == null ? null : Number(is.min_days_per_application), label).toBe(minimum[f.outcome] ?? (was.min_days_per_application == null ? null : Number(was.min_days_per_application)));
      expect(dropsBalanceRule10950(was), label).toBe(f.dropped ?? false);
      const rules = was.override_rules as Row[] | null, rest = rules?.filter((r) => r.trigger !== 'insufficient_balance') ?? [];
      expect(is.override_rules, label).toEqual(f.dropped ? (rest.length > 0 ? rest : null) : rules);
      // The screen marks a row of the table for a leave type its minimum describes, and none for one that keeps its own.
      expect(leaveDurationRuleOf({ durations: is.durations, minDaysPerApplication: is.min_days_per_application as string | null }).followsMinimum, label).toBe(!f.outcome.startsWith('keeps'));
      // This build, against the build before on the row as it was. A minimum of 1 HR had set refused a full day charged 0.5 day.
      expect(differing(answers(was, before), answers(is, after)), label).toEqual(f.key === 'MIN_1' ? ['a full day on a half-day shift'] : []);
      // The build before, on the row as it is now: the installation, and a code rollback.
      expect(differing(answers(was, before), answers(is, before)), label).toEqual(f.outcome === 'one' && f.key !== 'EMERGENCY' ? ['a full day on a half-day shift'] : []);
    }
    // The comparison had both kinds of answer for every application.
    for (const asked of ASKED) expect(new Set([...oldTypes.values()].map((row) => before(row, asked))), asked).toEqual(new Set([true, false]));

    // 4. Nothing else moved: every other column, and every application, balance row, table and company.
    for (const [id, was] of oldTypes) {
      const is = now.get(id)!;
      const { override_rules: _rules, ...rest } = was;
      expect(Object.fromEntries(Object.keys(rest).map((key) => [key, is[key]])), String(was.code)).toEqual({ ...rest, min_days_per_application: minimumAfter10950(was), rule_version: Number(was.rule_version) + (changedBy10950(was) ? 1 : 0) });
    }
    expect(await kept()).toEqual(old);
    // Each application on its way is one this build takes again when the employee edits it.
    for (const { leave_type_id, days, duration } of sent.values()) {
      const row = now.get(leave_type_id as string)!;
      expect(after(row, ASKED.find((asked) => APPLICATIONS[asked].days === days && APPLICATIONS[asked].duration === duration)!), String(row.code)).toBe(true);
    }

    // 5. The build before, in its own session and database role: it creates a leave type and saves its ticks, without the minimum.
    //    Nothing refuses it, and this build answers for such a row as that build did.
    const g = groups[0]!, tenant = g.session.tenantId;
    const asApp = <T,>(work: (tx: Tx) => Promise<T>) => db.withTenant(g.session, async (tx) => { await tx.execute(sql`set local role ai_hr_app`); return work(tx); });
    for (const durations of [null, ['half_day_am'], HALVES, EVERY]) {
      const [row] = await asApp(async (tx) => {
        const [created] = await tx.execute<{ id: string }>(sql`insert into leave_type (tenant_id, code, name, paid) values (${tenant}::uuid, ${`NEW_${randomUUID().slice(0, 8).toUpperCase()}`}, 'Fictional New Leave', true) returning id`);
        return tx.execute<{ value: Row }>(sql`update leave_type t set durations = ${durations && JSON.stringify(durations)}::text::jsonb where id = ${created!.id}::uuid returning to_jsonb(t) as value`);
      });
      expect(row!.value.min_days_per_application, JSON.stringify(durations)).toBeNull();
      expect(answers(row!.value, after), JSON.stringify(durations)).toEqual(answers(row!.value, before));
      await db.client`delete from leave_type where id = ${row!.value.id as string}::uuid`;
    }

    // 6. Once only: by the migrator, and by the statements themselves, which name the same leave types again.
    const ledger = async () => (await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`).map((r) => ({ ...r }));
    const applied = await ledger();
    expect(applied).toHaveLength(journal.entries.length);
    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect(await ledger()).toEqual(applied);
    await notified.begin(run);
    expect(notices.splice(0)).toEqual([{ severity: 'NOTICE', message: '10950: minimum of 1 day set on 0 leave type(s), 0.5 day on 0; a balance rule that changed nothing dropped on 0' }, warning]);
    expect(await types()).toEqual(now);
    // The count statement afterwards: only what the owner is asked about is left to say.
    expect((await count()).map((r) => [r.state, r.gets_minimum_1, r.gets_minimum_half, r.balance_rule_dropped, Number(r.keeps_one_half_or_hours) + Number(r.keeps_other_minimum) + Number(r.keeps_low_maximum)]))
      .toEqual([['active', '0', '0', '0', keptIds.length - 1], ['inactive', '0', '0', '0', 1]]);
  } finally {
    if (watcher) await watcher.end();
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(earlier, { recursive: true, force: true });
  }
}, 420_000);
