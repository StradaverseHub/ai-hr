/**
 * Board dea9ee30: WHAT A NIGHT OF THE SCHEDULER COSTS (docs/SCALE-AND-RELEASE-RULES.md, ADR 0181), on the fictional group of 71
 * companies, with 17 leave types on one schedule and 3,000 employees, next to the same group with 300.
 *
 *  - A night when nothing is due: the same number of statements for 3,000 employees as for 300, and nothing written but the record.
 *  - A night on which Daily Accrual days wait for the month end (D5): asked for everybody, and nothing written but the record.
 *  - The month end of Daily Accrual, when everybody is due: five employees to a transaction, each transaction short, and nobody else
 *    waits: not another customer, and not HR working on another employee of the same one.
 *  - Leave types of the same hour cost one look, not one each.
 * Every measurement is one `SCHEDULER_SCALE {json}` line. All names are invented. The clock is a test's own.
 */
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { runLeaveGeneration } from '../core/leave-generation';
import { lockLeaveDependenciesWaitTx } from '../core/leave-dependency-lock';
import { runDueLeaveSchedules } from '../core/leave-entitlement-scheduler';
import { client, withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { buildScaleFixture } from './helpers/ai-centre-scale-fixture';
import { moment } from './helpers/leave-schedule-world';
import { isIdentityStatement, observeStatements } from './helpers/statement-observer';

const DAY = '2026-11-16', NEXT = '2026-11-17', MONTH_END = '2026-11-30', TYPES = 17;
/** The longest a batch may hold its employees, and the longest somebody else may wait. */
const BUDGET = { nothingDue: 250, batchMs: 1000, waitMs: 1000 };
const print = (label: string, more: Record<string, unknown>) => console.log('SCHEDULER_SCALE ' + JSON.stringify({ label, ...more }));

type Group = { b: Base; hr: SessionContext; employees: number; working: number; active: string[]; types: string[]; daily: string };
let small: Group, big: Group;

/** A group whose employees all have, on DAY, exactly what Generate Entitlement gives: two of them from the engine, and everybody
 *  hired on the same day the same rows. The first look proves it: nothing is due. */
async function group(employments: number): Promise<Group> {
  const b = await seedBase();
  const hr = adminCtx(b);
  const fixture = await buildScaleFixture(b, { employments, events: 100 });
  const values = Array.from({ length: TYPES - 1 }, (_, i) => ({
    tenantId: b.tenantId, code: `FX${String(i).padStart(2, '0')}`, name: `Fictional Leave ${i}`, paid: true, carryForwardMax: '50',
    accrualMethod: ['earned_daily', 'earned_yearly_end'][i] ?? 'grant_on_hire_prorated', earningChangedAt: i < 2 ? new Date('2020-01-01T00:00:00+08:00') : null,
  }));
  const added = await owner.db.insert(schema.leaveType).values(values).returning({ id: schema.leaveType.id, code: schema.leaveType.code });
  await owner.client`update leave_type set accrual_method = 'earned_monthly', carry_forward_max = 50 where id = ${b.annualLeaveTypeId}::uuid`;
  const types = [b.annualLeaveTypeId, ...added.map((t) => t.id)];
  for (const leaveTypeId of types) await seedEntitlement(hr, { leaveTypeId, annualDays: 36.5, validFrom: '2020-01-01' });
  const people = await owner.client<{ id: string; terminated: boolean }[]>`select id, terminated_on is not null as terminated from employment where tenant_id = ${b.tenantId}::uuid order by id`;
  const samples = [people.find((p) => !p.terminated)!, people.find((p) => p.terminated)!];
  await runLeaveGeneration(hr, { year: 2026, targetMode: 'individual', employmentIds: samples.map((p) => p.id) });
  for (const sample of samples) {
    await owner.client`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, reason)
      select l.tenant_id, e.id, l.leave_type_id, l.entry_type, l.days, l.effective_on, l.reason from leave_ledger l
        join employment e on e.tenant_id = l.tenant_id and e.id <> l.employment_id and (e.terminated_on is not null) = ${sample.terminated}
      where l.employment_id = ${sample.id}::uuid`;
  }
  return { b, hr, employees: people.length, working: people.filter((p) => !p.terminated).length, active: [...fixture.activeEmploymentIds], types, daily: added.find((t) => t.code === 'FX00')!.id };
}
/** Only these leave types of this group are on, at 12:00 AM, since the day before DAY. */
async function only(g: Group, types: readonly string[]) {
  await owner.client`delete from leave_type_schedule where tenant_id = any(${[small.b.tenantId, big.b.tenantId]}::uuid[])`;
  const since = moment('2026-11-15T09:00').toISOString();
  await owner.db.insert(schema.leaveTypeSchedule).values(types.map((leaveTypeId) => ({ leaveTypeId, tenantId: g.b.tenantId, enabled: true, runHour: 0, includeExisting: true, includeNewJoiners: true,
    existingSince: new Date(since), newJoinersSince: new Date(since), savedAt: new Date(since) })));
}
const look = (at: string) => {
  const now = moment(at);
  vi.setSystemTime(now);
  return runDueLeaveSchedules(owner.db, { now });
};
const ledgerRows = async () => (await owner.client<{ n: number }[]>`select count(*)::int as n from leave_ledger`)[0].n;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  vi.setSystemTime(new Date(`${DAY}T01:00:00+08:00`));
  small = await group(300);
  big = await group(3000);
  await owner.client.unsafe('analyze public.employment, public.leave_ledger, public.leave_type, public.entitlement_template, public.entitlement_eligibility_rule');
}, 900_000);
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

it('nothing due: 3,000 employees cost the same statements as 300, and one leave type the same looks as 17', async () => {
  expect([small.types.length, big.types.length]).toEqual([TYPES, TYPES]);
  expect([small.employees, big.employees], 'the three administrators are employees too').toEqual([303, 3003]);
  const before = await ledgerRows();
  expect(before).toBeGreaterThan(3000 * TYPES * 0.9);
  const seen: Record<string, { statements: number; transactions: number; ms: number }> = {};
  for (const [label, g] of [['300 employees', small], ['3,000 employees', big]] as const) {
    await only(g, g.types);
    const run = await observeStatements(() => look(`${DAY}T00:01`));
    expect(run.result.errors).toEqual([]);
    expect(run.result.runs.map((r) => [r.status, r.added, r.failed])).toEqual([['completed', 0, 0], ['completed', 0, 0]]);
    seen[label] = { statements: run.statements.length, transactions: run.transactions, ms: Math.round(run.ms) };
    print(`nothing due, ${label}`, seen[label]);
  }
  expect(await ledgerRows(), 'nothing is written but the record').toBe(before);
  expect((await owner.client`select count(*)::int as n from leave_generation_run_item where outcome = 'failed'`)[0].n).toBe(0);
  const [few, many] = Object.values(seen);
  expect([many.statements, many.transactions]).toEqual([few.statements, few.transactions]);
  expect(many.statements).toBeLessThanOrEqual(BUDGET.nothingDue);

  // A look with nothing to run at all: no transaction in any tenant.
  const idle = await observeStatements(() => look(`${DAY}T00:02`));
  expect([idle.result.runs, idle.statements]).toEqual([[], []]);
}, 600_000);

it('days that wait for the month end: everybody is asked for, and nothing is written but the record', async () => {
  await only(big, [big.daily]);
  const before = await ledgerRows();
  const run = await observeStatements(() => look(`${NEXT}T00:01`));
  expect(run.result.errors).toEqual([]);
  expect(run.result.runs.map((r) => [r.status, r.added, r.failed])).toEqual([['completed', 0, 0], ['completed', 0, 0]]);
  print('days wait, 3,000 employees', { statements: run.statements.length, transactions: run.transactions, ms: Math.round(run.ms) });
  expect(await ledgerRows()).toBe(before);
  expect(run.statements.length).toBeLessThanOrEqual(BUDGET.nothingDue);
}, 300_000);

it('everybody due: short transactions, and nobody else waits for them', async () => {
  await only(big, [big.daily]);
  const options = (client as unknown as { options: { debug?: unknown } }).options;
  const previous = options.debug;
  // From a batch's first statement to its COMMIT, on its own connection: as long as it holds its five employees.
  const open = new Map<number, { at: number; batch: boolean }>();
  const held: number[] = [];
  let transactions = 0;
  options.debug = (connection: number, text: string, params: unknown[]) => {
    if (isIdentityStatement(text)) {
      open.set(connection, { at: performance.now(), batch: false });
      transactions += 1;
    } else if (/aihr-bulk:leave_schedule:batch/.test(text) || (params ?? []).some((p) => p === 'aihr-bulk:leave_schedule:batch')) {
      const t = open.get(connection);
      if (t) t.batch = true;
    } else if (/^commit/i.test(text.trim())) {
      const t = open.get(connection);
      if (t?.batch) held.push(performance.now() - t.at);
      open.delete(connection);
    }
  };
  let done = false;
  const waits = { otherCustomer: [] as number[], sameCustomer: [] as number[] };
  /** Somebody saves something about one employee, again and again, while the scheduler works. */
  const others = async (g: Group, into: number[]) => {
    for (let i = 0; !done; i += 1) {
      const started = performance.now();
      // The last employees in the run's own order: it reaches them at its very end, if at all while this one saves.
      const id = [...g.active].sort().at(-1 - (i % 3))!;
      await withTenant(g.hr, async (tx) => { await lockLeaveDependenciesWaitTx(tx, g.b.tenantId, [id]); await tx.execute(sql`select 1`); });
      into.push(performance.now() - started);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  const started = performance.now();
  try {
    const working = [others(small, waits.otherCustomer), others(big, waits.sameCustomer)];
    const { runs, errors } = await look(`${MONTH_END}T00:01`).finally(() => { done = true; });
    await Promise.all(working);
    const ms = Math.round(performance.now() - started);
    held.sort((a, b) => a - b);
    const longest = (list: number[]) => Math.round(Math.max(...list));
    print('Daily Accrual, month end, everybody due', { employees: big.working, ms, transactions, batches: held.length, batchMedianMs: Math.round(held[held.length >> 1]), batchLongestMs: longest(held),
      otherCustomerLongestMs: longest(waits.otherCustomer), sameCustomerLongestMs: longest(waits.sameCustomer), saves: [waits.otherCustomer.length, waits.sameCustomer.length] });
    expect(errors).toEqual([]);
    expect(runs.map((r) => [r.status, r.added, r.failed])).toEqual([['completed', big.working, 0], ['completed', 0, 0]]);
    expect(held.length, 'five employees to a transaction').toBeGreaterThanOrEqual(Math.ceil(big.working / 5));
    expect(longest(held)).toBeLessThanOrEqual(BUDGET.batchMs);
    expect(Math.min(waits.otherCustomer.length, waits.sameCustomer.length)).toBeGreaterThan(3);
    expect(longest(waits.otherCustomer)).toBeLessThanOrEqual(BUDGET.waitMs);
    expect(longest(waits.sameCustomer)).toBeLessThanOrEqual(BUDGET.waitMs);
  } finally {
    options.debug = previous;
  }
  const [{ days, rows }] = await owner.client<{ days: string; rows: number }[]>`select min(days)::text || ' to ' || max(days)::text as days, count(*)::int as rows from leave_ledger where effective_on = ${MONTH_END} and leave_type_id = ${big.daily}::uuid`;
  expect([days, rows], '14 days at a tenth of a day').toEqual(['1.40 to 1.40', big.working]);
}, 900_000);
