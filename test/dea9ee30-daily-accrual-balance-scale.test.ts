/**
 * Board dea9ee30, D5: DAILY ACCRUAL ADDED AT MONTH END KEEPS THE BALANCE READS WHERE THEY ARE WITH MONTHLY ACCRUAL. Three years for 3,000
 * employees, first with one row for each month end, then with every second month in two rows: a part an application needed, and the rest.
 *
 *  - Leave Details for the employee and Leave Management for HR, each also with a leave type's details open, and the balance read of
 *    the application form: the same statements in both cases, a page within the 1 second of ADR 0181, and no statement that reads the
 *    ledger over 50 ms on the server.
 *  - The reads that add up everybody (Analytics' leave balances), and the scheduler's nightly question who has something due.
 *  - What an application costs that needs days not added yet, next to one whose balance covers it.
 * Every measurement is one `DAILY_ACCRUAL {json}` line. The checks come after the last measurement, so one run gives every figure. With a
 * row for each day, as first built, Analytics took 16 seconds (docs/adr/2026-12-29-entitlement-scheduler.md).
 * All names are invented. "Today" is 28-Dec-2026.
 */
import { createElement } from 'react';
import { eq } from 'drizzle-orm';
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
import { leaveBalancesSummary } from '../core/analytics';
import { accrueEarnedLeave, requestLeave } from '../core/leave';
import { leaveBalances } from '../core/read';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { explainStatements, observeStatements } from './helpers/statement-observer';

const TODAY = '2026-12-28', FIRST = '2023-12-01', LAST = '2026-11-01', MONTHS = 36;
type Step = 'month ends' | 'month ends and parts';
/** ADR 0181: a page within 1 second. The scale tests' own ceiling for one statement on the server: 50 ms. */
const BUDGET = { pageMs: 1000, statementMs: 50 };

let b: Base, fixture: ScaleFixture, daily: string, emp: string, short: string;
let hr: SessionContext, employee: SessionContext;
type Figure = { statements: number; transactions: number; ms: number; ledgerMs: number[] };
const figures: Record<Step, Record<string, Figure>> = { 'month ends': {}, 'month ends and parts': {} };
const print = (label: string, more: Record<string, unknown>) => console.log('DAILY_ACCRUAL ' + JSON.stringify({ label, ...more }));

/** Three years of accrual rows in the order they are written: 3.04 days on every month end, or 1.00 on the 10th and the rest at the end. */
async function rows(step: Step): Promise<number> {
  await owner.client.begin(async (tx) => {
    // A read fixture in bulk: the per-row triggers and keys have nothing to say about it.
    await tx`set local session_replication_role = replica`;
    await tx`delete from leave_ledger where tenant_id = ${b.tenantId}::uuid and leave_type_id = ${daily}::uuid and entry_type = 'accrual'`;
    await tx.unsafe(`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, created_at)
      select e.tenant_id, e.id, '${daily}'::uuid, 'accrual', part.days, part.at::date, part.at from generate_series('${FIRST}'::timestamp, '${LAST}'::timestamp, interval '1 month') month(at)
        cross join employment e
        cross join lateral (select ${step === 'month ends' ? 'false' : `(extract(month from month.at)::int + ascii(right(e.id::text, 1))) % 2 = 0`} as split) as how
        cross join lateral (select 1.00 as days, month.at + interval '9 days' as at where how.split
          union all select case when how.split then 2.04 else 3.04 end, month.at + interval '1 month' - interval '1 day') as part
      where e.tenant_id = '${b.tenantId}'::uuid order by part.at, e.id`);
  });
  await owner.client.unsafe('vacuum (analyze) public.leave_ledger');
  return (await owner.client<{ n: number }[]>`select count(*)::int as n from leave_ledger where tenant_id = ${b.tenantId}::uuid and leave_type_id = ${daily}::uuid and entry_type = 'accrual'`)[0].n;
}

/** The employee's own session. */
async function as(employmentId: string): Promise<SessionContext> {
  const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, employmentId));
  return { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, personId, 'employee'), personId, roles: ['employee'], entitlements: (await entitledCtx(b)).entitlements };
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 3000, events: 200 });
  hr = fixture.personas.group;
  daily = b.annualLeaveTypeId;
  await owner.client`update leave_type set accrual_method = 'earned_daily', role = 'annual', carry_forward_enabled = true, carry_forward_max = 200, allow_negative_balance = false where id = ${daily}::uuid`;
  await seedEntitlement(hr, { leaveTypeId: daily, annualDays: 36.5, validFrom: '2020-01-01' });
  const since = new Date('2023-11-15T09:00:00+08:00');
  await owner.db.insert(schema.leaveTypeSchedule).values({ leaveTypeId: daily, tenantId: b.tenantId, enabled: true, runHour: 0, includeExisting: true, includeNewJoiners: true, existingSince: since, newJoinersSince: since, savedAt: since });
  const ids = [...fixture.activeEmploymentIds].sort();
  emp = ids[1000];
  short = ids[2000];
  employee = await as(emp);
  const [{ id: request }] = await owner.client<{ id: string }[]>`insert into leave_request (tenant_id, employment_id, leave_type_id, start_date, end_date, days, status)
    values (${b.tenantId}::uuid, ${emp}::uuid, ${daily}::uuid, '2026-06-08', '2026-06-09', 2, 'approved') returning id`;
  // Half a day is left to the second employee: the next application needs what was earned in December.
  await owner.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on) values (${b.tenantId}::uuid, ${short}::uuid, ${daily}::uuid, 'adjustment', ${0.5 - MONTHS * 3.04}, '2026-12-01')`;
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

async function measure(step: Step) {
  for (const [label, read] of Object.entries(reads)) {
    await read(); // the first one of a process prepares statements and caches
    const seen = await observeStatements(read);
    const times = [seen.ms, (await observeStatements(read)).ms, (await observeStatements(read)).ms].sort((x, y) => x - y);
    // The server's own time is the best of three, as in test/a90db304-execution-records-scale.test.ts: one EXPLAIN on a busy runner said
    // 53 ms of a read that took 3.4 ms before and after it. An error in any of the three still fails the check below.
    let plans = await explainStatements(seen.statements, 3);
    for (let i = 0; i < 2; i += 1) {
      const again = await explainStatements(seen.statements, 3);
      plans = plans.map((p, at) => (p.error ? p : again[at].error || (again[at].executionMs ?? Infinity) < (p.executionMs ?? Infinity) ? again[at] : p));
    }
    const explained = plans.filter((e) => /leave_ledger/.test(e.sql) || e.hotspots.some((h) => h.relation?.startsWith('leave_ledger')));
    expect(explained.length, `${label} reads the ledger`).toBeGreaterThan(0);
    expect(explained.filter((e) => e.error), label).toEqual([]);
    const figure = { statements: seen.statements.length, transactions: seen.transactions, ms: Math.round(times[1]), ledgerMs: explained.map((e) => e.executionMs!) };
    figures[step][label] = figure;
    print(label, { rows: step, ...figure, slowest: explained.sort((x, y) => y.executionMs! - x.executionMs!)[0] });
  }
}

const employees = async () => (await owner.client<{ n: number }[]>`select count(*)::int as n from employment where tenant_id = ${b.tenantId}::uuid`)[0].n;
const together: Record<string, number> = {};
async function everybody(step: Step) {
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

it('three years of month ends, and of month ends with parts: every balance read stays inside its budget', async () => {
  expect(await rows('month ends')).toBe(MONTHS * (await employees()));
  await measure('month ends');
  await everybody('month ends');
  expect(await rows('month ends and parts')).toBeGreaterThan(MONTHS * 1.4 * (await employees()));
  await measure('month ends and parts');
  await everybody('month ends and parts');

  // An application the balance covers, and one that needs the days of December: 36.2 are earned up to today, 33.44 were added this year.
  const needs = await as(short);
  const apply = (ctx: SessionContext, employmentId: string, day: string) => observeStatements(() => requestLeave(ctx, { employmentId, leaveTypeId: daily, startDate: day, endDate: day, reason: 'Fictional reason', today: TODAY }));
  await apply(employee, emp, '2026-12-29');
  const covered = await apply(employee, emp, '2026-12-30');
  const needed = await apply(needs, short, '2026-12-30');
  print('an application', { covered: { ms: Math.round(covered.ms), statements: covered.statements.length }, needsDays: { ms: Math.round(needed.ms), statements: needed.statements.length } });
  const added = await owner.client<{ days: string }[]>`select days from leave_ledger where employment_id = ${short}::uuid and leave_type_id = ${daily}::uuid and entry_type = 'accrual' and effective_on = ${TODAY}`;
  expect(added.map((r) => r.days)).toEqual(['2.76']);

  // Three years at 3.04 a month, less the two days taken.
  expect((await leaveBalances(employee, emp)).find((x) => x.leaveTypeId === daily)?.balance).toBeCloseTo(MONTHS * 3.04 - 2, 2);
  for (const label of Object.keys(reads)) {
    const parts = figures['month ends and parts'][label], whole = figures['month ends'][label];
    expect([parts.statements, parts.transactions], `${label}: the same reads`).toEqual([whole.statements, whole.transactions]);
    expect(parts.ms, `${label}: ${JSON.stringify({ parts, whole })}`).toBeLessThanOrEqual(BUDGET.pageMs);
    expect(Math.max(...parts.ledgerMs), `${label}: ${JSON.stringify({ parts, whole })}`).toBeLessThanOrEqual(BUDGET.statementMs);
  }
  expect(together['Analytics: leave balances of everybody|month ends and parts'], JSON.stringify(together)).toBeLessThanOrEqual(BUDGET.pageMs);
  expect(needed.ms, 'an application that needs the days').toBeLessThanOrEqual(BUDGET.pageMs);
}, 1_200_000);
