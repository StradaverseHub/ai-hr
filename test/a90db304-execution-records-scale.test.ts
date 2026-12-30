/**
 * Board a90db304: THE RECORDS AFTER THREE YEARS OF AUTOMATIC RUNS. Two groups a day are 730 runs a year; 2,190 of them, beside as many
 * of another customer, and one of them with leave added for 3,000 employees among 180,000 ledger rows of other runs.
 *
 *  - The list, its later pages, its filters and the look at a run that is going send the same statements as with ten runs, within the
 *    300 ms of ADR 0181 for a search or a filter, and no statement takes over 50 ms on the server.
 *  - View Results and the employees with leave added, also searched for a name, stay within the same figures: the rows of a run are found
 *    by its id, never by reading the ledger.
 * Every measurement is one `RUN_RECORDS {json}` line; the checks come after the last one. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';

import {
  GENERATION_RUNS_PAGE, leaveGenerationRunAdded, leaveGenerationRunResults, listLeaveGenerationRunsPage, readLeaveGenerationRuns,
} from '../core/leave-generation';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture } from './helpers/ai-centre-scale-fixture';
import { explainStatements, observeStatements } from './helpers/statement-observer';

const RUNS = 2190, BUDGET = { readMs: 300, statementMs: 50 };
let b: Base, hr: SessionContext;

/** One automatic run for each group and day, the newest on 28-Dec-2026, for the tenant given. */
async function runs(tenantId: string, leaveTypeId: string, n: number) {
  await owner.client`insert into leave_generation_run (tenant_id, leave_year, target_mode, leave_type_ids, execution_type, employee_group, status, slot_at, started_at, finished_at, created_at,
      employees_selected, employees_passed, employees_failed, employees_errored, until_month)
    select ${tenantId}::uuid, extract(year from at)::int, 'criteria', jsonb_build_array(${leaveTypeId}::text), 'scheduler', case when i % 2 = 0 then 'existing' else 'new_joiner' end,
      case when i % 40 = 7 then 'partial' when i % 400 = 9 then 'failed' else 'completed' end, at, at, at + interval '40 seconds', at, 3000, 2990, 10, 0, extract(month from at)::int
    from (select i, timestamptz '2026-12-27T17:00:00Z' - (i / 2) * interval '1 day' as at from generate_series(0, ${n - 1}::int) i) made`;
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  const fixture = await buildScaleFixture(b, { employments: 3000, events: 200 });
  hr = fixture.personas.group;
}, 600_000);
afterAll(closeAll);

it('the records of three years are read as those of a week', async () => {
  const type = b.annualLeaveTypeId;
  const [{ id: elsewhere }] = await owner.db.insert(schema.tenant).values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional Other Group' }).returning({ id: schema.tenant.id });
  await runs(b.tenantId, type, GENERATION_RUNS_PAGE + 4);
  await owner.client.unsafe('analyze leave_generation_run');

  type Figure = { statements: number; ms: number; serverMs: number };
  const figures: Record<string, Record<string, Figure>> = { few: {}, many: {} };
  const measure = async <T>(size: 'few' | 'many', label: string, read: () => Promise<T>): Promise<T> => {
    // The first call opens the connection and fills the caches; the one that counts is the best of the next three.
    await read();
    let best = await observeStatements(read);
    for (let i = 0; i < 2; i += 1) {
      const again = await observeStatements(read);
      if (again.ms < best.ms) best = again;
    }
    // The server's own time is the best of three as well: one EXPLAIN on a busy runner said 67 ms of a read that took 40 ms in all.
    let plans = await explainStatements(best.statements, 3);
    expect(plans.filter((p) => p.error), label).toEqual([]);
    for (let i = 0; i < 2; i += 1) {
      const again = await explainStatements(best.statements, 3);
      expect(again.filter((p) => p.error), label).toEqual([]);
      plans = plans.map((p, at) => ((again[at].executionMs ?? Infinity) < (p.executionMs ?? Infinity) ? again[at] : p));
    }
    const figure = { statements: best.statements.length, ms: Math.round(best.ms), serverMs: Math.max(...plans.map((p) => p.executionMs ?? 0)) };
    figures[size][label] = figure;
    console.log('RUN_RECORDS ' + JSON.stringify({ size, label, ...figure, slowest: [...plans].sort((x, y) => (y.executionMs ?? 0) - (x.executionMs ?? 0))[0]?.hotspots }));
    return best.result;
  };
  const list = async (size: 'few' | 'many') => {
    const first = await measure(size, 'the list', () => listLeaveGenerationRunsPage(hr, {}));
    const after = first.rows.at(-1)!.id;
    await measure(size, 'its next page', () => listLeaveGenerationRunsPage(hr, { after }));
    await measure(size, 'automatic runs of one leave type', () => listLeaveGenerationRunsPage(hr, {}, { executionType: 'scheduler', leaveTypeId: type }));
    await measure(size, 'failed runs', () => listLeaveGenerationRunsPage(hr, {}, { status: 'failed' }));
    await measure(size, 'manual runs, of which there are none', () => listLeaveGenerationRunsPage(hr, {}, { executionType: 'manual' }));
    await measure(size, 'one page of runs again', () => readLeaveGenerationRuns(hr, first.rows.map((r) => r.id)));
    return first;
  };
  await list('few');

  await owner.client`delete from leave_generation_run where tenant_id = ${b.tenantId}::uuid`;
  await runs(b.tenantId, type, RUNS);
  await runs(elsewhere, type, RUNS);
  // The newest sixty runs of Existing Employees wrote a row for every employee; the newest of all is opened below.
  await owner.client.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, created_at, generation_run_id)
      select e.tenant_id, e.id, ${type}::uuid, 'accrual', 0.05, (r.slot_at at time zone 'Asia/Kuala_Lumpur')::date, r.finished_at, r.id
      from (select * from leave_generation_run where tenant_id = ${b.tenantId}::uuid and employee_group = 'existing' order by slot_at desc limit 60) r
        cross join employment e where e.tenant_id = r.tenant_id order by r.slot_at, e.id`;
  });
  await owner.client.unsafe('vacuum (analyze) public.leave_ledger');
  await owner.client.unsafe('vacuum (analyze) public.leave_generation_run');
  const page = await list('many');
  expect(page.rows).toHaveLength(GENERATION_RUNS_PAGE);
  expect(page.total).toEqual({ count: 1000, capped: true });

  const [{ id: runId }] = await owner.client<{ id: string }[]>`select id from leave_generation_run where tenant_id = ${b.tenantId}::uuid and employee_group = 'existing' order by slot_at desc limit 1`;
  const added = await measure('many', 'employees with leave added', () => leaveGenerationRunAdded(hr, { runId }));
  expect(added.rows.length).toBe(50);
  const next = await measure('many', 'the next fifty of them', () => leaveGenerationRunAdded(hr, { runId, after: added.next }));
  expect(next.rows.map((r) => r.name)).not.toEqual(added.rows.map((r) => r.name));
  await measure('many', 'one of them, searched for', () => leaveGenerationRunAdded(hr, { runId, search: added.rows[7].name }));
  await measure('many', 'View Results', () => leaveGenerationRunResults(hr, { runId }));

  for (const [label, few] of Object.entries(figures.few)) expect(figures.many[label].statements, `${label}: as many statements as with a few runs`).toBe(few.statements);
  const over = Object.entries(figures.many).filter(([, f]) => f.ms > BUDGET.readMs || f.serverMs > BUDGET.statementMs);
  expect(over, 'over the read budget').toEqual([]);
}, 600_000);
