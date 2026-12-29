/**
 * Board dea9ee30, the risk its plan names: DAILY ACCRUAL WRITES ONE LEDGER ROW FOR EACH EMPLOYEE AND DAY. What the balance reads
 * cost with three years of such rows for 3,000 employees (3.3 million), next to the same three years added by the month.
 *
 *  - Leave Details for the employee and Leave Management for HR, each also with a leave type's details open, and the balance read of
 *    the application form: the same statements as with monthly rows, a page within the 1 second of ADR 0181, and no statement that
 *    reads the ledger over 50 ms on the server.
 *  - The reads that add up everybody (Analytics' leave balances), and the scheduler's nightly question who has something due.
 *  - A look-up of the rows of one application, which has no index of its own: its cost is printed, with and without one.
 * Every measurement is one `DAILY_ROWS {json}` line. The checks come after the last measurement, so one run gives every figure. If a
 * balance read misses its budget the plan's fallback (one row for each month) goes back to the reporter first (decision D5).
 * All names are invented. "Today" is 28-Dec-2026.
 */
import { createElement } from 'react';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, path: '/leave/details' }));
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
vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => (at ? real.todayInKualaLumpur(at) : '2026-12-28') };
});
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import LeaveManagementPage from '../app/admin/leave-config/leave-management/page';
import LeaveDetailsPage from '../app/leave/details/page';
import { analyticsDashboard, leaveBalancesSummary, leaveUtilisation } from '../core/analytics';
import { accrueEarnedLeave } from '../core/leave';
import { leaveBalances } from '../core/read';
import { withTenant, type SessionContext } from '../db/client';
import { parsePageQuery } from '../lib/pagination';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { explainStatements, observeStatements } from './helpers/statement-observer';

const TODAY = '2026-12-28', FROM = '2023-12-29', DAYS = 1096;
/** ADR 0181: a page within 1 second. The scale tests' own ceiling for one statement on the server: 50 ms. */
const BUDGET = { pageMs: 1000, statementMs: 50 };

let b: Base, fixture: ScaleFixture, daily: string, emp: string, request: string;
let hr: SessionContext, employee: SessionContext;
type Figure = { statements: number; transactions: number; ms: number; ledgerMs: number[] };
const figures: Record<string, Record<string, Figure>> = { month: {}, day: {} };
const print = (label: string, more: Record<string, unknown>) => console.log('DAILY_ROWS ' + JSON.stringify({ label, ...more }));

/** Three years of accrual rows in the order a run writes them: a day, then everybody. */
async function rows(step: 'month' | 'day', from = FROM): Promise<number> {
  await owner.client.begin(async (tx) => {
    // A read fixture in bulk: the per-row triggers and keys have nothing to say about it.
    await tx`set local session_replication_role = replica`;
    await tx`delete from leave_ledger where tenant_id = ${b.tenantId}::uuid and leave_type_id = ${daily}::uuid and entry_type = 'accrual'`;
    await tx.unsafe(`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, created_at)
      select e.tenant_id, e.id, '${daily}'::uuid, 'accrual', ${step === 'day' ? '0.1' : '3.04'}, made.at::date, made.at from generate_series('${from}'::timestamptz, '${TODAY}'::timestamptz, interval '1 ${step}') made(at)
        cross join employment e where e.tenant_id = '${b.tenantId}'::uuid order by made.at, e.id`);
  });
  await owner.client.unsafe('vacuum (analyze) public.leave_ledger');
  return (await owner.client<{ n: number }[]>`select count(*)::int as n from leave_ledger where tenant_id = ${b.tenantId}::uuid`)[0].n;
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 3000, events: 200 });
  hr = fixture.personas.group;
  daily = b.annualLeaveTypeId;
  await owner.client`update leave_type set accrual_method = 'earned_daily', role = 'annual', carry_forward_enabled = true, carry_forward_max = 200 where id = ${daily}::uuid`;
  await seedEntitlement(hr, { leaveTypeId: daily, annualDays: 36.5, validFrom: '2020-01-01' });
  const [one] = await owner.client<{ id: string; person_id: string }[]>`select id, person_id from employment where id = any(${`{${fixture.activeEmploymentIds.join(',')}}`}::uuid[]) order by id offset 1000 limit 1`;
  emp = one.id;
  employee = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, one.person_id, 'employee'), personId: one.person_id, roles: ['employee'], entitlements: (await entitledCtx(b)).entitlements };
  [{ id: request }] = await owner.client<{ id: string }[]>`insert into leave_request (tenant_id, employment_id, leave_type_id, start_date, end_date, days, status)
    values (${b.tenantId}::uuid, ${emp}::uuid, ${daily}::uuid, '2026-06-08', '2026-06-09', 2, 'approved') returning id`;
  await owner.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, source_request_id)
    values (${b.tenantId}::uuid, ${emp}::uuid, ${daily}::uuid, 'debit', -2, '2026-06-08', ${request}::uuid)`;
}, 600_000);
afterAll(async () => { print('all', figures); await closeAll(); });

const reads: Record<string, () => Promise<unknown>> = {
  'Leave Details, employee': () => page(employee, '/leave/details', () => LeaveDetailsPage({ searchParams: Promise.resolve({}) })),
  'Leave Details, one leave type open': () => page(employee, '/leave/details', () => LeaveDetailsPage({ searchParams: Promise.resolve({ type: daily }) })),
  'Leave Management, HR': () => page(hr, '/admin/leave-config/leave-management', async () => createElement(LeaveManagementPage, { searchParams: Promise.resolve({ emp, tab: 'entitlement' }) })),
  'Leave Management, one leave type open': () => page(hr, '/admin/leave-config/leave-management', async () => createElement(LeaveManagementPage, { searchParams: Promise.resolve({ emp, tab: 'entitlement', type: daily }) })),
  'balances of one employee': () => leaveBalances(employee, emp),
};
const page = async (session: SessionContext, path: string, open: () => Promise<unknown>) => {
  Object.assign(state, { session, path });
  return serverTreeSnapshot(await open() as never);
};

async function measure(step: 'month' | 'day') {
  for (const [label, read] of Object.entries(reads)) {
    await read(); // the first one of a process prepares statements and caches
    const seen = await observeStatements(read);
    const times = [seen.ms, (await observeStatements(read)).ms, (await observeStatements(read)).ms].sort((x, y) => x - y);
    const explained = (await explainStatements(seen.statements, 3)).filter((e) => /leave_ledger/.test(e.sql) || e.hotspots.some((h) => h.relation?.startsWith('leave_ledger')));
    expect(explained.length, `${label} reads the ledger`).toBeGreaterThan(0);
    expect(explained.filter((e) => e.error), label).toEqual([]);
    const figure = { statements: seen.statements.length, transactions: seen.transactions, ms: Math.round(times[1]), ledgerMs: explained.map((e) => e.executionMs!) };
    figures[step][label] = figure;
    print(label, { rows: step, ...figure, slowest: explained.sort((x, y) => y.executionMs! - x.executionMs!)[0] });
  }
}

const together: Record<string, number> = {};
async function everybody(step: 'month' | 'day') {
  const timed = async (label: string, work: () => Promise<unknown>) => {
    await work();
    const seen = await observeStatements(work);
    together[`${label}|${step}`] = Math.round(seen.ms);
    print(label, { rows: step, ms: Math.round(seen.ms), statements: seen.statements.length });
  };
  await timed('Analytics: leave balances of everybody', () => leaveBalancesSummary(hr, undefined));
  await timed('scheduler: who has something due, 3,000 employees', () =>
    accrueEarnedLeave({ tenantId: b.tenantId, roles: ['hr_admin'], entitlementsExempt: 'sweeps' }, { asOf: TODAY, leaveTypeIds: [daily], employmentIds: [...fixture.activeEmploymentIds], dryRun: true, prePass: true }));
}

/** One look-up of an application's ledger rows, as cancelling it does, on the server, in HR's own session. */
async function lookUp(): Promise<{ ms: number; node: string }> {
  const [row] = await withTenant(hr, (tx) => tx.execute<{ 'QUERY PLAN': { 'Execution Time': number; Plan: unknown }[] }>(sql`explain (analyze, format json) select id, days from leave_ledger where source_request_id = ${request}::uuid`));
  const plan = row['QUERY PLAN'][0];
  return { ms: plan['Execution Time'], node: JSON.stringify(plan.Plan).includes('Seq Scan') ? 'whole ledger' : 'index' };
}

/** TEMPORARY (the read of everybody is over its budget): what it is made of, and what other ways of asking the same cost. */
async function wholeLedger(rowsOf: string, ways = true) {
  const tell = async (label: string, work: () => Promise<Record<string, unknown>>) => {
    try { print(`whole ledger: ${label}`, { rows: rowsOf, ...(await work()) }); } catch (error) { print(`whole ledger: ${label}`, { rows: rowsOf, error: String(error).slice(0, 300) }); }
  };
  const top = (statements: Parameters<typeof explainStatements>[0], n: number) => explainStatements(statements, 14).then((all) =>
    all.filter((e) => e.executionMs !== null).sort((x, y) => y.executionMs! - x.executionMs!).slice(0, n).map((e) => ({ ms: e.executionMs, jitMs: e.jitMs, sql: e.sql.slice(0, 160), hotspots: e.hotspots })));
  const timed = async (work: () => Promise<unknown>) => { const seen = await observeStatements(work); return { ms: Math.round(seen.ms), slowest: await top(seen.statements, 2) }; };
  await tell('leave balances, as asked today', () => timed(() => leaveBalancesSummary(hr, undefined)));
  if (!ways) return;
  await tell('leave used and granted, as asked today', () => timed(() => leaveUtilisation(hr, undefined)));
  const pages = parsePageQuery({});
  await tell('the whole Analytics page', async () => {
    const seen = await observeStatements(() => analyticsDashboard(hr, undefined, { from: '2026-01-01', to: TODAY, year: 2026, filters: {}, pages: { hires: pages, terms: pages, changeJobs: pages, carryForward: pages } }));
    return { ms: Math.round(seen.ms), statements: seen.statements.length };
  });
  await tell('the scheduler, 3,000 employees', () => timed(() =>
    accrueEarnedLeave({ tenantId: b.tenantId, roles: ['hr_admin'], entitlementsExempt: 'sweeps' }, { asOf: TODAY, leaveTypeIds: [daily], employmentIds: [...fixture.activeEmploymentIds], dryRun: true, prePass: true })));
  const joined = 'select t.name, coalesce(sum(l.days), 0) from leave_ledger l join leave_type t on t.id = l.leave_type_id join employment e on e.id = l.employment_id group by t.name order by t.name';
  const grouped = `select t.name, coalesce(sum(l.days), 0) from (select employment_id, leave_type_id, sum(days) as days from leave_ledger group by employment_id, leave_type_id) l
    join leave_type t on t.id = l.leave_type_id join employment e on e.id = l.employment_id group by t.name order by t.name`;
  type Plan = { 'Execution Time': number; Plan: { 'Shared Hit Blocks': number; 'Shared Read Blocks': number } };
  const nodesOf = (n: Record<string, unknown>): string[] => [`${n['Node Type']} ${n['Relation Name'] ?? n['Index Name'] ?? ''} ${n['Actual Rows']}x${n['Actual Loops']} ${Math.round(Number(n['Actual Total Time']))}ms`, ...((n.Plans as Record<string, unknown>[] | undefined) ?? []).flatMap(nodesOf)];
  const said = (plan: Plan) => ({ ms: Math.round(plan['Execution Time']), blocks: plan.Plan['Shared Hit Blocks'] + plan.Plan['Shared Read Blocks'], nodes: nodesOf(plan.Plan as never) });
  const asHr = (text: string) => withTenant(hr, async (tx) => {
    await tx.execute(sql`set local jit = off`);
    const [row] = await tx.execute<{ 'QUERY PLAN': Plan[] }>(sql.raw(`explain (analyze, buffers, format json) ${text}`));
    return said(row['QUERY PLAN'][0]);
  });
  const each = async (what: string) => {
    await tell(`${what}, joined first`, () => asHr(joined));
    await tell(`${what}, added up for each employee first`, () => asHr(grouped));
  };
  await each('without jit');
  await tell('without row security, added up first', async () => {
    const [row] = await owner.client.unsafe(`explain (analyze, buffers, format json) ${grouped}`) as unknown as { 'QUERY PLAN': Plan[] }[];
    return said(row['QUERY PLAN'][0]);
  });
  const [{ qual }] = await owner.client<{ qual: string }[]>`select qual from pg_policies where schemaname = 'public' and tablename = 'leave_ledger' and policyname = 'leave_ledger_rls'`;
  const rule = (using: string) => owner.client.unsafe(`alter policy leave_ledger_rls on public.leave_ledger using (${using})`);
  print('whole ledger: the rule', { qual });
  await owner.client.unsafe('create index test_cover_idx on public.leave_ledger (tenant_id, employment_id, leave_type_id) include (days, stage_id)');
  await owner.client.unsafe('vacuum (analyze) public.leave_ledger');
  try {
    await each('with an index that holds the days');
    await rule(qual.replace('app.current_tenant_id()', '(select app.current_tenant_id())'));
    await each('with that index and the tenant asked once');
  } finally {
    await rule(qual);
    await owner.client.unsafe('drop index public.test_cover_idx');
  }
}

it('three years of daily rows for 3,000 employees: every balance read stays inside its budget', async () => {
  expect(await rows('month')).toBeGreaterThan(100_000);
  await measure('month');
  await everybody('month');
  print('look-up by application', { rows: 'month', ...(await lookUp()) });
  await wholeLedger('month');
  for (const [label, from] of [['30 days', '2026-11-29'], ['90 days', '2026-09-30'], ['one year', '2025-12-29']] as const) { await rows('day', from); await wholeLedger(label, false); }

  const total = await rows('day');
  expect(total).toBeGreaterThanOrEqual(3000 * DAYS);
  await measure('day');
  await everybody('day');
  const [{ size }] = await owner.client<{ size: string }[]>`select pg_size_pretty(pg_total_relation_size('public.leave_ledger')) as size`;
  const without = await lookUp();
  await owner.client.unsafe('create index test_source_request_idx on public.leave_ledger (source_request_id) where source_request_id is not null');
  try {
    print('look-up by application', { rows: 'day', total, size, without, with: await lookUp() });
  } finally {
    await owner.client.unsafe('drop index public.test_source_request_idx');
  }

  await wholeLedger('three years');

  // Three years at 0.1 a day, less the two days taken.
  expect((await leaveBalances(employee, emp)).find((x) => x.leaveTypeId === daily)?.balance).toBeCloseTo(DAYS * 0.1 - 2, 2);
  for (const label of Object.keys(reads)) {
    const day = figures.day[label], month = figures.month[label];
    expect([day.statements, day.transactions], `${label}: the same reads as with monthly rows`).toEqual([month.statements, month.transactions]);
    expect(day.ms, `${label}: ${JSON.stringify({ day, month })}`).toBeLessThanOrEqual(BUDGET.pageMs);
    expect(Math.max(...day.ledgerMs), `${label}: ${JSON.stringify({ day, month })}`).toBeLessThanOrEqual(BUDGET.statementMs);
  }
  expect(together['Analytics: leave balances of everybody|day'], JSON.stringify(together)).toBeLessThanOrEqual(BUDGET.pageMs);
}, 1_200_000);
