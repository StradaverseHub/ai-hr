/**
 * TEMPORARY, board dea9ee30: WHAT KEPT TOTALS OF THE LEAVE LEDGER WOULD GIVE AND COST, with 3,000 employees and up to three years of
 * Daily Accrual. No part of the item: this file and the switches in core/analytics.ts and core/leave.ts go again after the run.
 *
 * Totals are built in this test's own database only, kept by triggers on the ledger, in two shapes:
 *   a: one row for each employee, leave type and kind of entry, days given and days taken away apart;   b: the same for each month.
 * Every figure is one `TOTALS {json}` line. A step that fails prints its error and the others go on. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { createElement } from 'react';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, path: '/admin/leave-config/leave-management' }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': state.path }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator, createFormatter } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return {
    getLocale: async () => 'en',
    getFormatter: async () => createFormatter({ locale: 'en', timeZone: 'Asia/Kuala_Lumpur' }),
    getTranslations: async (arg?: string | { namespace?: string }) => createTranslator({ locale: 'en', messages, namespace: (typeof arg === 'string' ? arg : arg?.namespace) as never }),
  };
});
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import LeaveManagementPage from '../app/admin/leave-config/leave-management/page';
import { analyticsDashboard, carryForwardReport, leaveBalancesSummary, leaveUtilisation, sickLeaveTrend } from '../core/analytics';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { accrueEarnedLeave, decideLeave } from '../core/leave';
import { validateLeaveBfImport } from '../core/leave-bf-import';
import { createLeaveGenerationJob } from '../core/leave-cohort-job';
import { leaveGenerationJobHandler } from '../core/leave-cohort-worker';
import { runDueLeaveSchedules } from '../core/leave-entitlement-scheduler';
import { previewLeaveGeneration } from '../core/leave-generation';
import { validateLeaveImport } from '../core/leave-import';
import { leaveInquiryBalancePairs, leaveInquiryContext } from '../core/leave-inquiry';
import { REPORT_DATASETS } from '../core/report-registry';
import { compareTableCarry } from '../core/table-carry';
import { workforceMetrics } from '../core/workforce-metrics';
import { client, withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { parseInquiryQuery } from '../lib/leave-inquiry-query';
import { parsePageQuery } from '../lib/pagination';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { moment } from './helpers/leave-schedule-world';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { isIdentityStatement } from './helpers/statement-observer';

const TODAY = '2026-12-26', FROM = { 'three years': '2023-12-27', 'two years': '2024-12-27', 'one year': '2025-12-27' } as const;
const SINCE = moment('2026-12-26T09:00'), GENERATED = 1000, APPROVALS = 10;
/** The job that runs this is stopped after 25 minutes in all: no new optional step after this many. */
const LAST_START = 11.5;

let b: Base, fixture: ScaleFixture, daily: string, hr: SessionContext, unused: string;
const upFront: string[] = [];
let filled = 'month', kept = 'none';
const begun = performance.now();
const minutes = () => Math.round((performance.now() - begun) / 600) / 100;
const print = (label: string, more: Record<string, unknown>) => console.log('TOTALS ' + JSON.stringify({ label, rows: filled, kept, at: minutes(), ...more }));
const ask = (shape?: 'a' | 'b') => { (globalThis as { __leaveTotals?: string }).__leaveTotals = shape; };
async function tell(label: string, work: () => Promise<Record<string, unknown>>, optional = false) {
  if (optional && minutes() > LAST_START) return print(label, { skipped: 'no time left' });
  try { print(label, await work()); } catch (error) { print(label, { error: `${(error as Error).name}: ${String((error as Error).message).slice(0, 300)}`, cause: String((error as { cause?: unknown }).cause ?? '').slice(0, 200) }); }
}
const ms = async (work: () => Promise<unknown>) => { const from = performance.now(); const result = await work(); return { ms: Math.round(performance.now() - from), result }; };
const timed = (label: string, work: () => Promise<unknown>) => tell(label, async () => ({ ms: (await ms(work)).ms }));
const wait = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

/** Accrual rows from `from` to TODAY in the order a run writes them: a day, then everybody. */
async function rows(step: 'month' | 'day', from: string, name: string) {
  await owner.client.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`delete from leave_ledger where tenant_id = ${b.tenantId}::uuid and leave_type_id = ${daily}::uuid and entry_type = 'accrual'`;
    await tx.unsafe(`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, created_at)
      select e.tenant_id, e.id, '${daily}'::uuid, 'accrual', ${step === 'day' ? '0.1' : '3.04'}, made.at::date, made.at from generate_series('${from}'::timestamptz, '${TODAY}'::timestamptz, interval '1 ${step}') made(at)
        cross join employment e where e.tenant_id = '${b.tenantId}'::uuid order by made.at, e.id`);
  });
  await owner.client.unsafe('vacuum (analyze) public.leave_ledger');
  filled = name;
  const [{ n, size }] = await owner.client<{ n: number; size: string }[]>`select count(*)::int as n, pg_size_pretty(pg_total_relation_size('public.leave_ledger')) as size from leave_ledger`;
  print('ledger filled', { n, size });
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  vi.setSystemTime(moment(`${TODAY}T10:00`));
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 3000, events: 200 });
  hr = fixture.personas.group;
  state.session = hr;
  daily = b.annualLeaveTypeId;
  await owner.client`update leave_type set accrual_method = 'earned_daily', role = 'annual', carry_forward_enabled = true, carry_forward_max = 200 where id = ${daily}::uuid`;
  await seedEntitlement(hr, { leaveTypeId: daily, annualDays: 36.5, validFrom: '2020-01-01' });
  const types = await owner.db.insert(schema.leaveType).values(['FX_NONE', 'FX_A', 'FX_B', 'FX_UNUSED'].map((code) => ({ tenantId: b.tenantId, code, name: `Fictional Leave ${code}`, paid: true, carryForwardMax: '50', accrualMethod: 'grant_on_hire_prorated' })))
    .returning({ id: schema.leaveType.id });
  for (const { id } of types.slice(0, 3)) { upFront.push(id); await seedEntitlement(hr, { leaveTypeId: id, annualDays: 12, validFrom: '2020-01-01' }); }
  unused = types[3].id;
  // Three applications in one employee's Leave History, each with its days taken from the balance.
  for (const day of ['2026-06-08', '2026-06-15', '2026-06-22']) {
    const [{ id }] = await owner.client<{ id: string }[]>`insert into leave_request (tenant_id, employment_id, leave_type_id, start_date, end_date, days, status)
      values (${b.tenantId}::uuid, ${fixture.activeEmploymentIds[0]}::uuid, ${daily}::uuid, ${day}, ${day}, 1, 'approved') returning id`;
    await owner.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, source_request_id) values (${b.tenantId}::uuid, ${fixture.activeEmploymentIds[0]}::uuid, ${daily}::uuid, 'debit', -1, ${day}, ${id}::uuid)`;
  }
}, 600_000);
afterAll(async () => { ask(); vi.useRealTimers(); await closeAll(); });

// ── 1. The reads without a limit, as they are ──────────────────────────────────────────────────────────────────────────────────
async function unlimited() {
  const active = [...fixture.activeEmploymentIds];
  await timed('report dataset: leave balances', () => REPORT_DATASETS.leave_balances.run(hr, undefined, {} as never));
  await timed('Analytics: used and granted', () => leaveUtilisation(hr, undefined));
  await timed('Analytics export: carry forward of everybody', () => carryForwardReport(hr, undefined, { year: 2026 }));
  await timed('Analytics: sick leave trend, were the sick type earned daily', () => sickLeaveTrend(hr, undefined, { from: '2026-01-01', to: TODAY, sickCode: 'ANNUAL' }));
  await tell('AI and figures: leave liability', async () => { const { ms: took, result } = await ms(() => workforceMetrics(hr, { metric: 'leave_liability', breakdown: 'company' })); return { ms: took, ok: (result as { ok: boolean }).ok, message: (result as { message?: string }).message }; });
  await timed('Employee Balances: who has a line, all companies', async () => {
    const query = parseInquiryQuery({ asOf: TODAY }, 'balances');
    return leaveInquiryBalancePairs(hr, await leaveInquiryContext(hr, [...fixture.companyIds], query), query, 'en');
  });
  await tell('Leave B/F import, preview of 1,000 lines', async () => {
    const heap = process.memoryUsage().heapUsed;
    const codes = await owner.client<{ code: string }[]>`select employee_code as code from employment where id = any(${`{${active.slice(0, 1000).join(',')}}`}::uuid[])`;
    const { ms: took, result } = await ms(() => validateLeaveBfImport(hr, { records: codes.map((c) => ({ employee_id: c.code, leave_code: 'ANNUAL', entitlement_year: '2026', bf_days: '1' })) }));
    return { ms: took, heapMb: Math.round((process.memoryUsage().heapUsed - heap) / 1e6), firstRow: JSON.stringify((result as { rows: unknown[] }).rows[0]).slice(0, 160) };
  });
  await timed('leave type to No Balance: who has a balance', () => withTenant(hr, (tx) => tx.execute(sql`select count(*)::int as n from employment where coalesce((select sum(l.days) from leave_ledger l where l.employment_id = employment.id and l.leave_type_id = ${daily}::uuid), 0) <> 0`)));
  await timed('entitlement table: days given in its time', () => withTenant(hr, (tx) => tx.execute(sql`select count(distinct (employment_id, effective_on))::int as grants, count(distinct employment_id)::int as employees from leave_ledger
    where leave_type_id = ${daily}::uuid and entry_type in ('accrual', 'in_lieu_accrual') and days <> 0 and effective_on >= '2020-01-01'`)));
  await timed('entitlement table: carry compared', () => compareTableCarry(hr, { leaveTypeId: daily, asOf: TODAY }));
  await timed('leave type without rows: may it be deleted', () => withTenant(hr, (tx) => tx.execute(sql`select app.leave_type_record_kinds(${unused}::uuid)`)));
  await timed('Leave Management, Leave History of one employee', async () => serverTreeSnapshot(createElement(LeaveManagementPage, { searchParams: Promise.resolve({ emp: active[0], tab: 'history' }) }) as never));
  await timed('Generate Entitlement: release check of 3,000 employees', () => withTenant(hr, (tx) => tx.execute(sql`select count(*)::int as n from app.leave_stage_digests(${`{${active.join(',')}}`}::uuid[], '{}'::uuid[], true)`)));
  await timed('Generate Entitlement: preview for 3,000 employees', () => previewLeaveGeneration(hr, { year: 2026, targetMode: 'individual', employmentIds: active, leaveTypeIds: [daily] }));
}
async function balanceImport() {
  const [{ code }] = await owner.client<{ code: string }[]>`select employee_code as code from employment where id = ${fixture.activeEmploymentIds[0]}::uuid`;
  await tell('Leave Balance Import, preview of ONE line', async () => {
    const heap = process.memoryUsage().heapUsed;
    const { ms: took } = await ms(() => validateLeaveImport(hr, { records: [{ employee_id: code, leave_type: 'ANNUAL', transaction_type: 'adjustment', days: '1', effective_date: '2026-12-01' }] }));
    return { ms: took, heapMb: Math.round((process.memoryUsage().heapUsed - heap) / 1e6) };
  });
}

// ── 5. Option C: added up for each employee first ──────────────────────────────────────────────────────────────────────────────
type Plan = { 'Execution Time': number; Plan: { 'Shared Hit Blocks': number; 'Shared Read Blocks': number } };
const asHr = (text: string) => withTenant(hr, async (tx) => {
  const [row] = await tx.execute<{ 'QUERY PLAN': Plan[] }>(sql.raw(`explain (analyze, buffers, format json) ${text}`));
  const plan = row['QUERY PLAN'][0];
  return { ms: Math.round(plan['Execution Time']), blocks: plan.Plan['Shared Hit Blocks'] + plan.Plan['Shared Read Blocks'] };
});
const BALANCES = `select t.name, coalesce(sum(l.days), 0)::text as balance from (select employment_id, leave_type_id, sum(days) as days from leave_ledger group by employment_id, leave_type_id) l
  join leave_type t on t.id = l.leave_type_id join employment e on e.id = l.employment_id group by t.name order by t.name`;
const USED = `select t.name, sum(l.granted), sum(l.taken) from (select employment_id, leave_type_id,
    sum(case when entry_type in ('accrual', 'in_lieu_accrual') or (entry_type = 'adjustment' and days > 0) then days else 0 end) as granted, -sum(case when entry_type = 'debit' then days else 0 end) as taken
    from leave_ledger group by employment_id, leave_type_id) l
  join leave_type t on t.id = l.leave_type_id join employment e on e.id = l.employment_id group by t.name order by t.name`;
async function addedUpFirst() {
  await timed('as asked today: leave balances', () => leaveBalancesSummary(hr, undefined));
  await tell('C, balances', () => asHr(BALANCES));
  await tell('C, used and granted', () => asHr(USED));
  const index = await ms(() => owner.client.unsafe('create index test_cover_idx on public.leave_ledger (tenant_id, employment_id, leave_type_id) include (days, entry_type, stage_id)'));
  await owner.client.unsafe('vacuum (analyze) public.leave_ledger');
  try {
    const [{ size }] = await owner.client<{ size: string }[]>`select pg_size_pretty(pg_relation_size('public.test_cover_idx')) as size`;
    print('C, the index', { builtMs: index.ms, size });
    await tell('C, balances, with the index', () => asHr(BALANCES));
    await tell('C, used and granted, with the index', () => asHr(USED));
  } finally {
    await owner.client.unsafe('drop index public.test_cover_idx');
  }
}

// ── 2. The totals ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
type Shape = 'a' | 'b';
const table = (s: Shape) => `public.leave_totals_${s}`;
const keyOf = (s: Shape) => `employment_id, leave_type_id, entry_type${s === 'b' ? ', month' : ''}`;
const COUNTED = (row: string) => `(${row}.stage_id is null or exists (select 1 from app.leave_stage_release r where r.stage_id = ${row}.stage_id))`;
/** Added into the totals: `from` gives rows of the ledger with a `sign`. In the key's order, so two writers of the same rows wait for each other instead of blocking each other. */
const addInto = (s: Shape, from: string) => `insert into ${table(s)} as t (tenant_id, ${keyOf(s)}, added, removed)
    select n.tenant_id, n.employment_id, n.leave_type_id, n.entry_type${s === 'b' ? ", date_trunc('month', n.effective_on)::date" : ''}, sum(greatest(n.days, 0) * n.sign), sum(least(n.days, 0) * n.sign)
      from (${from}) n group by 1, 2, 3, 4${s === 'b' ? ', 5' : ''} having sum(greatest(n.days, 0) * n.sign) <> 0 or sum(least(n.days, 0) * n.sign) <> 0 order by 2, 3, 4${s === 'b' ? ', 5' : ''}
    on conflict (${keyOf(s)}) do update set added = t.added + excluded.added, removed = t.removed + excluded.removed;`;
const ROW = 'tenant_id, employment_id, leave_type_id, entry_type, days, effective_on';
const signed = (row: string, sign: number) => `select ${ROW.split(', ').map((c) => `${row}.${c}`).join(', ')}, ${sign} as sign from ${row} where ${COUNTED(row)}`;

async function keep(s: Shape) {
  await owner.client.unsafe(`create table ${table(s)} (tenant_id uuid not null, employment_id uuid not null, leave_type_id uuid not null, entry_type leave_entry_type not null${s === 'b' ? ', month date not null' : ''},
    added numeric(12, 2) not null default 0, removed numeric(12, 2) not null default 0, primary key (${keyOf(s)})) with (fillfactor = 80)`);
  const policies = await owner.client<{ policyname: string; permissive: string; qual: string }[]>`select policyname, permissive, qual from pg_policies where schemaname = 'public' and tablename = 'leave_ledger' and policyname in ('leave_ledger_rls', 'leave_ledger_import_pending')`;
  expect(policies).toHaveLength(2);
  await owner.client.unsafe(`alter table ${table(s)} enable row level security`);
  await owner.client.unsafe(`grant select on ${table(s)} to ai_hr_app`);
  for (const p of policies) await owner.client.unsafe(`create policy ${p.policyname} on ${table(s)} as ${p.permissive} for select to ai_hr_app using (${p.qual.replaceAll('leave_ledger.', `leave_totals_${s}.`)})`);
  const trigger = async (name: string, on: string, when: string, body: string) => {
    await owner.client.unsafe(`create function app.${name}() returns trigger language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$ begin ${body} return null; end $$`);
    await owner.client.unsafe(`create trigger ${name} after ${when} on ${on} referencing ${[when !== 'insert' && 'old table as old_rows', when !== 'delete' && 'new table as new_rows'].filter(Boolean).join(' ')} for each statement execute function app.${name}()`);
  };
  await trigger('test_totals_insert', 'public.leave_ledger', 'insert', addInto(s, signed('new_rows', 1)));
  await trigger('test_totals_update', 'public.leave_ledger', 'update', addInto(s, `${signed('new_rows', 1)} union all ${signed('old_rows', -1)}`));
  await trigger('test_totals_delete', 'public.leave_ledger', 'delete', addInto(s, signed('old_rows', -1)));
  await trigger('test_totals_release', 'app.leave_stage_release', 'insert', addInto(s, `select ${ROW.split(', ').map((c) => `l.${c}`).join(', ')}, 1 as sign from public.leave_ledger l join new_rows r on r.stage_id = l.stage_id and r.tenant_id = l.tenant_id`));
  const fill = await ms(() => owner.client.begin(async (tx) => {
    await tx.unsafe('lock table public.leave_ledger in share row exclusive mode');
    await tx.unsafe(addInto(s, signed('leave_ledger', 1)));
  }));
  await owner.client.unsafe(`vacuum (analyze) ${table(s)}`);
  kept = s;
  const [{ n, size }] = await owner.client.unsafe(`select count(*)::int as n, pg_size_pretty(pg_total_relation_size('${table(s)}')) as size from ${table(s)}`) as unknown as { n: number; size: string }[];
  print('totals counted once from the ledger', { ms: fill.ms, n, size });
}
/** How many totals differ from what the ledger says. */
async function agree(s: Shape) {
  await tell('totals and ledger compared', async () => {
    const { ms: took, result } = await ms(() => owner.client.unsafe(`select count(*)::int as different from (
      select n.tenant_id, n.employment_id, n.leave_type_id, n.entry_type${s === 'b' ? ", date_trunc('month', n.effective_on)::date as month" : ''}, sum(greatest(n.days, 0)) as added, sum(least(n.days, 0)) as removed
        from (${signed('leave_ledger', 1)}) n group by 1, 2, 3, 4${s === 'b' ? ', 5' : ''}) l full join ${table(s)} t using (tenant_id, ${keyOf(s)})
      where coalesce(l.added, 0) <> coalesce(t.added, 0) or coalesce(l.removed, 0) <> coalesce(t.removed, 0)`));
    return { ms: took, different: (result as { different: number }[])[0].different };
  });
}
async function drop(s: Shape) {
  for (const name of ['insert', 'update', 'delete']) await owner.client.unsafe(`drop trigger test_totals_${name} on public.leave_ledger`);
  await owner.client.unsafe('drop trigger test_totals_release on app.leave_stage_release');
  for (const name of ['insert', 'update', 'delete', 'release']) await owner.client.unsafe(`drop function app.test_totals_${name}()`);
  await owner.client.unsafe(`drop table ${table(s)}`);
  kept = 'none';
}
const nightly = () => accrueEarnedLeave({ tenantId: b.tenantId, roles: ['hr_admin'], entitlementsExempt: 'sweeps' }, { asOf: '2026-12-31', leaveTypeIds: [daily], employmentIds: [...fixture.activeEmploymentIds], dryRun: true, prePass: true });
async function readTotals(s: Shape) {
  const truth = await withTenant(hr, (tx) => tx.execute<{ name: string; balance: string }>(sql.raw(BALANCES)));
  const three = async (work: () => Promise<unknown>) => { const all = [(await ms(work)).ms, (await ms(work)).ms, (await ms(work)).ms]; return { ms: [...all].sort((x, y) => x - y)[1], all }; };
  const page = parsePageQuery({});
  const today = s === 'b' ? await nightly() : null;
  ask(s);
  try {
    await tell('with totals: Analytics, leave balances', async () => ({ ...(await three(() => leaveBalancesSummary(hr, undefined))), same: JSON.stringify(await leaveBalancesSummary(hr, undefined)) === JSON.stringify([...truth].map((r) => ({ name: r.name, balance: Number(r.balance) }))) }));
    await tell('with totals: Analytics, used and granted', () => three(() => leaveUtilisation(hr, undefined)));
    await tell('with totals: report dataset, leave balances', () => three(() => REPORT_DATASETS.leave_balances.run(hr, undefined, {} as never)));
    await tell('with totals: the whole Analytics page', () => three(() => analyticsDashboard(hr, undefined, { from: '2026-01-01', to: TODAY, year: 2026, filters: {}, pages: { hires: page, terms: page, changeJobs: page, carryForward: page } })));
    if (s !== 'b') return;
    await owner.client.unsafe("create index test_adjustment_idx on public.leave_ledger (employment_id, leave_type_id, effective_on) where entry_type = 'adjustment'");
    try {
      await tell("with totals: the scheduler's nightly question", async () => {
        const seen = await three(nightly);
        const answer = await nightly();
        const plain = (r: typeof answer) => JSON.stringify([r.granted, r.forfeits, (r as { pairs?: { employmentId: string; days: number }[] }).pairs?.map((p) => `${p.employmentId} ${p.days}`).sort()]);
        return { ...seen, granted: answer.granted, same: plain(answer) === plain(today!) };
      });
    } finally { await owner.client.unsafe('drop index public.test_adjustment_idx'); }
    await tell('with totals: leave liability on a day in the month', () => asHr(`select employment_id, sum(days) from (
      select employment_id, added + removed as days from leave_totals_b where leave_type_id = '${daily}' and month < date_trunc('month', '${TODAY}'::date)
      union all select employment_id, days from leave_ledger where leave_type_id = '${daily}' and effective_on >= date_trunc('month', '${TODAY}'::date) and effective_on <= '${TODAY}') x group by employment_id`));
    await tell('with totals: carry forward of everybody, the balance before the year', () => asHr(`select employment_id, sum(added + removed) from leave_totals_b where leave_type_id = '${daily}' and month < '2026-01-01' group by employment_id`));
  } finally { ask(); }
}

// ── 3. What keeping them costs ─────────────────────────────────────────────────────────────────────────────────────────────────
/** The length of every transaction of the application's own connections, from its first statement to its COMMIT, and what was in it. */
async function transactions<T>(work: () => Promise<T>) {
  const options = (client as unknown as { options: { debug?: unknown } }).options, previous = options.debug;
  const open = new Map<number, { at: number; kinds: Set<string> }>(), done: { ms: number; kinds: Set<string> }[] = [];
  options.debug = (connection: number, text: string, params: unknown[]) => {
    if (isIdentityStatement(text)) { open.set(connection, { at: performance.now(), kinds: new Set() }); return; }
    const t = open.get(connection);
    if (!t) return;
    if (/insert into "leave_ledger"/i.test(text)) t.kinds.add('writes');
    if (/leave_stage_release\(/.test(text)) t.kinds.add('release');
    if (/aihr-bulk:leave_schedule:batch/.test(text) || (params ?? []).some((p) => p === 'aihr-bulk:leave_schedule:batch')) t.kinds.add('batch');
    if (/^commit/i.test(text.trim())) { done.push({ ms: performance.now() - t.at, kinds: t.kinds }); open.delete(connection); }
  };
  try {
    const { ms: took, result } = await ms(work);
    const of = (kind: string) => { const list = done.filter((t) => t.kinds.has(kind)).map((t) => t.ms).sort((x, y) => x - y); return list.length ? { n: list.length, medianMs: Math.round(list[list.length >> 1] * 10) / 10, p95Ms: Math.round(list[Math.floor(list.length * 0.95)]), longestMs: Math.round(list.at(-1)!) } : null; };
    return { ms: took, result: result as T, of };
  } finally { options.debug = previous; }
}
async function night(day: string, optional = false) {
  await tell('a night of the scheduler, 3,000 employees', async () => {
    const now = moment(`${day}T00:01`);
    vi.setSystemTime(now);
    try {
      const seen = await transactions(() => runDueLeaveSchedules(owner.db, { now }));
      return { day, ms: seen.ms, batches: seen.of('batch'), runs: seen.result.runs.map((r) => [r.status, r.added, r.failed]), errors: seen.result.errors.map((e) => String(e.error).slice(0, 200)) };
    } finally { vi.setSystemTime(moment(`${TODAY}T10:00`)); }
  }, optional);
}
let lastJob = '';
async function generate(leaveTypeId: string) {
  await tell('Generate Entitlement in the background, 1,000 employees', async () => {
    const employmentIds = [...fixture.activeEmploymentIds].slice(0, GENERATED);
    const job = await createLeaveGenerationJob(hr, { year: 2026, targetMode: 'individual', employmentIds, leaveTypeIds: [leaveTypeId] });
    lastJob = job.id;
    let ended = '';
    const seen = await transactions(async () => {
      for (let i = 0; i < 20_000 && !ended; i += 1) {
        const worked = await runBulkJobTick(owner.client, { handlers: [leaveGenerationJobHandler] });
        const [row] = await owner.client<{ state: string; notified: boolean }[]>`select state, notified_at is not null as notified from bulk_job where id = ${job.id}::uuid`;
        if (['completed', 'failed', 'cancelled'].includes(row.state) && row.notified) ended = row.state;
        else if (!worked) await wait(10);
      }
    });
    const [{ n }] = await owner.client<{ n: number }[]>`select count(*)::int as n from leave_ledger where leave_type_id = ${leaveTypeId}::uuid`;
    return { ms: seen.ms, state: ended, ledgerRows: n, batches: seen.of('writes'), release: seen.of('release') };
  });
  // The release of a run for everybody, as its one statement: it is a constant-time insert today.
  await tell('Generate Entitlement: the release statement for 3,000 employees', async () => {
    const stage = randomUUID();
    await owner.client.unsafe(`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, stage_id) select tenant_id, id, '${leaveTypeId}'::uuid, 'accrual', 1, '2026-01-01', '${stage}'::uuid from employment where tenant_id = '${b.tenantId}'`);
    const release = await ms(() => owner.client`insert into app.leave_stage_release (stage_id, tenant_id, job_id) values (${stage}::uuid, ${b.tenantId}::uuid, ${lastJob}::uuid)`);
    const settle = await ms(() => owner.client`update leave_ledger set stage_id = null where stage_id = ${stage}::uuid`);
    await owner.client`delete from app.leave_stage_release where stage_id = ${stage}::uuid`;
    return { releaseMs: release.ms, settleMs: settle.ms };
  });
}
let nextEmployee = 100;
const pending = async (employmentId: string, day: string) => (await owner.client<{ id: string }[]>`insert into leave_request (tenant_id, employment_id, leave_type_id, start_date, end_date, days, status)
  values (${b.tenantId}::uuid, ${employmentId}::uuid, ${daily}::uuid, ${day}, ${day}, 1, 'pending') returning id`)[0].id;
const approve = (leaveRequestId: string) => decideLeave(hr, { leaveRequestId, decision: 'approved' });
async function approvals(label = 'approval of one leave application') {
  await tell(label, async () => {
    const ids: string[] = [];
    for (let i = 0; i <= APPROVALS; i += 1) ids.push(await pending(fixture.activeEmploymentIds[nextEmployee++], '2026-12-29'));
    await approve(ids.shift()!);
    const all: number[] = [];
    for (const id of ids) all.push((await ms(() => approve(id))).ms);
    all.sort((x, y) => x - y);
    return { medianMs: all[all.length >> 1], longestMs: all.at(-1), all };
  });
}
async function twoAtOnce() {
  const [one, two] = [fixture.activeEmploymentIds[nextEmployee++], fixture.activeEmploymentIds[nextEmployee++]].sort();
  const line = (id: string) => `insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, reason) values ('${b.tenantId}', '${id}', '${daily}', 'adjustment', 0.5, '2026-12-26', 'measured')`;
  const pair = async (work: (x: Awaited<ReturnType<typeof owner.client.reserve>>, y: Awaited<ReturnType<typeof owner.client.reserve>>) => Promise<Record<string, unknown>>) => {
    const x = await owner.client.reserve(), y = await owner.client.reserve();
    try { await x.unsafe('begin'); await y.unsafe('begin'); return await work(x, y); } finally { await x.unsafe('rollback').catch(() => undefined); await y.unsafe('rollback').catch(() => undefined); x.release(); y.release(); }
  };
  for (const [label, second] of [['the same employee', one], ['another employee', two]] as const) {
    await tell(`two writers without the employee lock, ${label}`, () => pair(async (x, y) => {
      await x.unsafe(line(one));
      const from = performance.now();
      const waiting = y.unsafe(line(second)).then(() => Math.round(performance.now() - from));
      await wait(400);
      await x.unsafe('commit');
      const waited = await waiting;
      await y.unsafe('commit');
      return { firstHeldMs: 400, secondWaitedMs: waited };
    }));
  }
  await tell('two writers without the employee lock, two employees in opposite order', () => pair(async (x, y) => {
    await x.unsafe(line(one));
    await y.unsafe(line(two));
    const ended = await Promise.allSettled([x.unsafe(line(two)).then(() => x.unsafe('commit')), wait(50).then(() => y.unsafe(line(one))).then(() => y.unsafe('commit'))]);
    return { ended: ended.map((r) => (r.status === 'fulfilled' ? 'written' : (r.reason as { code?: string }).code ?? String(r.reason))) };
  }));
  await tell('two approvals of the same employee at once', async () => {
    const ids = [await pending(one, '2026-12-29'), await pending(one, '2026-12-30')];
    const from = performance.now();
    const ended = await Promise.allSettled(ids.map((id) => approve(id).then(() => Math.round(performance.now() - from))));
    return { ended: ended.map((r) => (r.status === 'fulfilled' ? r.value : `${(r.reason as Error).name}: ${(r.reason as Error).message}`.slice(0, 160))) };
  });
}

it('measures kept totals of the ledger', async () => {
  await rows('month', FROM['three years'], 'three years by the month');
  await unlimited();
  await balanceImport();
  for (const name of ['one year', 'two years'] as const) {
    await rows('day', FROM[name], name);
    await addedUpFirst();
    if (name === 'one year') await balanceImport();
  }
  await rows('day', FROM['three years'], 'three years');
  await tell('C, used and granted', () => asHr(USED));
  await unlimited();

  await owner.db.insert(schema.leaveTypeSchedule).values({ leaveTypeId: daily, tenantId: b.tenantId, enabled: true, runHour: 0, includeExisting: true, includeNewJoiners: true, existingSince: SINCE, newJoinersSince: SINCE, savedAt: SINCE });
  await approvals();
  await night('2026-12-27');
  await generate(upFront[0]);
  await twoAtOnce();
  for (const [s, day, type] of [['a', '2026-12-28', upFront[1]], ['b', '2026-12-29', upFront[2]]] as const) {
    await keep(s);
    await readTotals(s);
    await approvals();
    await night(day);
    await generate(type);
    await twoAtOnce();
    await agree(s);
    await drop(s);
  }
  // Once more without totals: how much of a difference is only the machine and the order.
  await approvals();
  await owner.client.unsafe('create index test_source_request_idx on public.leave_ledger (source_request_id) where source_request_id is not null');
  await approvals('approval of one leave application, with an index for the look-up by application');
  await owner.client.unsafe('drop index public.test_source_request_idx');
  await night('2026-12-30', true);
}, 1_200_000);
