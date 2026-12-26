/**
 * 7ee0135e revision 3, stage 2 — WHAT THE NIGHTLY CHECK COSTS (docs/SCALE-AND-RELEASE-RULES.md, ADR 0181), on the fictional group
 * of 71 companies and 5,000 employments, with a benefit effective date for EVERY employment, far more than any customer will have:
 *  - a night when nothing is due sends one statement, however many dates are waiting and however many have arrived before;
 *  - the list comes in pages of 200, one statement a page, whatever is due;
 *  - an employee whose date arrived costs a fixed number of statements in a transaction of their own, the same for the first as
 *    for the sixth, in one company as in several;
 *  - nothing is read or written by it for an employee whose date is not due.
 * Every measurement is one `NIGHTLY_7EE0135E {json}` line. All names are invented.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => (at ? real.todayInKualaLumpur(at) : '2026-10-01') };
});

import type { SessionContext } from '../db/client';
import '../core/movement';
import { sweepReachedLeaveBenefitDates } from '../core/leave-benefit-date-reached';
import { LEAVE_BENEFIT_DATE_REACHED_EVENT } from '../core/leave-benefit-date-row';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { grade, table } from './helpers/leave-benefit-date-fixture';
import { nightContext } from './helpers/leave-benefit-date-waiting';
import { isIdentityStatement, observeStatements } from './helpers/statement-observer';

const TONIGHT = '2026-10-01';
/** One employee's correction with Annual and Medical Leave configured, the transaction's own identity statement included. Budgets only go down. */
const BUDGET = { perEmployee: 31, once: 2, listMs: 1_000 };
let b: Base;
let fixture: ScaleFixture;
let night: SessionContext;
let dated: number;

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await owner.db.execute<T>(query))];
const report = (label: string, more: Record<string, unknown>) => console.log('NIGHTLY_7EE0135E ' + JSON.stringify({ label, ...more }));

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 5000, events: 2000 });
  const ctx = fixture.personas.group;
  const [jg1, jg2] = [await grade({ b }, 'JG1'), await grade({ b }, 'JG2')];
  const [{ id: sick }] = await rows<{ id: string }>(sql`insert into leave_type (tenant_id, code, name, paid) values (${b.tenantId}::uuid, 'SICK', 'Medical Leave', true) returning id`);
  for (const [name, type] of [['Standard', b.annualLeaveTypeId], ['Medical', sick]] as const) {
    await table({ ctx }, `Fictional JG1 ${name}`, type, 14, { gradeIds: [jg1] });
    await table({ ctx }, `Fictional JG2 ${name}`, type, 18, { gradeIds: [jg2] });
  }
  await owner.client.begin(async (tx) => {
    // A read fixture in bulk: the per-row triggers have nothing to say about it.
    await tx`set local session_replication_role = replica`;
    await tx`update employment set grade_id = ${jg2}::uuid where tenant_id = ${b.tenantId}::uuid`;
    await tx`insert into employment_leave_benefit_date (tenant_id, employment_id, grade_id, kept_grade_id, grade_started_on, benefit_on)
      select tenant_id, id, ${jg2}::uuid, ${jg1}::uuid, '2026-07-01', '2027-06-01' from employment where tenant_id = ${b.tenantId}::uuid`;
    // Every employee has 14 days of each for 2026, as the save left them.
    await tx`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on)
      select tenant_id, id, unnest(array[${b.annualLeaveTypeId}, ${sick}]::uuid[]), 'accrual', 14, '2026-01-01' from employment where tenant_id = ${b.tenantId}::uuid`;
  });
  await owner.client.unsafe('analyze public.employment, public.employment_leave_benefit_date, public.leave_ledger, public.domain_event');
  dated = Number((await rows<{ n: number }>(sql`select count(*)::int as n from employment_leave_benefit_date where tenant_id = ${b.tenantId}::uuid`))[0].n);
  expect(dated).toBeGreaterThanOrEqual(5000);
  expect(fixture.companyIds).toHaveLength(71);
  night = await nightContext({ b });
}, 600_000);
afterAll(closeAll);

/** One pass, with what it sends on the owner connection (the list) and on the application's (the corrections). */
async function pass(pageSize?: number) {
  const options = (owner.client as unknown as { options: { debug?: unknown } }).options;
  const previous = options.debug;
  const lists: { text: string; params: unknown[] }[] = [];
  options.debug = (_connection: number, text: string, params: unknown[]) => {
    if (/employment_leave_benefit_date/.test(text)) lists.push({ text, params: [...(params ?? [])] });
  };
  try {
    const run = await observeStatements(() => sweepReachedLeaveBenefitDates(night, { today: TONIGHT, pageSize }, owner.withTenant));
    return { ...run, lists };
  } finally {
    options.debug = previous;
  }
}
/** The list itself, timed by the server. */
async function timed(list: { text: string; params: unknown[] }) {
  const [plan] = await owner.client.unsafe(`explain (analyze, format json) ${list.text}`, list.params as never[]);
  const { 'Execution Time': ms, 'Planning Time': planning } = (plan as unknown as { 'QUERY PLAN': [{ 'Execution Time': number; 'Planning Time': number }] })['QUERY PLAN'][0];
  return { ms, planning };
}
const due = (ids: readonly string[]) => owner.db.execute(sql`update employment_leave_benefit_date set benefit_on = ${TONIGHT}::date where employment_id = any(${`{${ids.join(',')}}`}::uuid[])`);

describe('7ee0135e stage 2: the nightly check at group size', () => {
  it('nothing due, 5,000 dates waiting: one statement, and none on the application\'s connection', async () => {
    const run = await pass();
    expect(run.result).toEqual({ reached: 0, corrected: 0, failed: 0 });
    expect([run.lists.length, run.statements.length]).toEqual([1, 0]);
    const list = await timed(run.lists[0]);
    report('nothing due, all waiting', { dated, passMs: Math.round(run.ms), ...list });
    expect(list.ms).toBeLessThanOrEqual(BUDGET.listMs);
  }, 120_000);

  it('the cost of one employee is the same for the first as for the sixth, across companies, and nobody else is touched', async () => {
    const everywhere = await rows<{ id: string; company_id: string }>(sql`select distinct on (company_id) id, company_id from employment
      where tenant_id = ${b.tenantId}::uuid and terminated_on is null and voided_at is null order by company_id, id`);
    expect(everywhere.length).toBeGreaterThan(20);
    const before = Number((await rows<{ n: number }>(sql`select count(*)::int as n from leave_ledger where tenant_id = ${b.tenantId}::uuid`))[0].n);
    const cost: Record<number, { statements: number; transactions: number; lists: number }> = {};
    let used = 0;
    for (const n of [1, 6]) {
      const ids = everywhere.slice(used, used + n).map((row) => row.id);
      used += n;
      await due(ids);
      const run = await pass();
      expect(run.result, `${n} due`).toEqual({ reached: n, corrected: n, failed: 0 });
      cost[n] = { statements: run.statements.length, transactions: run.statements.filter((s) => isIdentityStatement(s.sql)).length, lists: run.lists.length };
      report(`${n} due`, { ...cost[n], passMs: Math.round(run.ms) });
    }
    // One transaction to read which leave types there are, then one for each employee.
    expect([cost[1].transactions, cost[6].transactions]).toEqual([2, 7]);
    const each = (cost[6].statements - cost[1].statements) / 5;
    expect(Number.isInteger(each), 'every employee costs the same').toBe(true);
    expect(each).toBeLessThanOrEqual(BUDGET.perEmployee);
    expect(cost[1].statements - each).toBeLessThanOrEqual(BUDGET.once);
    // One page of the list.
    expect([cost[1].lists, cost[6].lists]).toEqual([1, 1]);
    const written = await rows<{ days: string; reason: string }>(sql`select days::text as days, reason from leave_ledger where tenant_id = ${b.tenantId}::uuid and effective_on = ${TONIGHT}::date`);
    expect(written.map((row) => row.days)).toEqual(Array(7).fill('4.00'));
    expect(Number((await rows<{ n: number }>(sql`select count(*)::int as n from leave_ledger where tenant_id = ${b.tenantId}::uuid`))[0].n)).toBe(before + 7);
  }, 300_000);

  it('5,000 dates that arrived long ago: still one statement', async () => {
    await owner.client.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update employment_leave_benefit_date set benefit_on = '2026-08-01' where tenant_id = ${b.tenantId}::uuid`;
      await tx`insert into domain_event (tenant_id, aggregate_type, aggregate_id, event_type, actor_type, subject_employment_id, payload)
        select d.tenant_id, 'employment', d.employment_id, ${LEAVE_BENEFIT_DATE_REACHED_EVENT}, 'system', d.employment_id, jsonb_build_object('leaveBenefitDateId', d.id)
        from employment_leave_benefit_date d where d.tenant_id = ${b.tenantId}::uuid`;
    });
    await owner.client.unsafe('analyze public.employment_leave_benefit_date, public.domain_event');
    const run = await pass();
    expect(run.result).toEqual({ reached: 0, corrected: 0, failed: 0 });
    expect([run.lists.length, run.statements.length]).toEqual([1, 0]);
    const list = await timed(run.lists[0]);
    report('nothing due, all arrived before', { dated, passMs: Math.round(run.ms), ...list });
    expect(list.ms).toBeLessThanOrEqual(BUDGET.listMs);
  }, 120_000);
});
