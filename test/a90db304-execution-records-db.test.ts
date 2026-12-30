/**
 * Board a90db304: HOW A GENERATION RUN ENDED, on a real database (16 November 2026).
 *
 *  - Each status comes from a real run: nobody failed, one leave type failed after the year was opened, everybody failed, and a run
 *    that stopped before any employee. The run made at once and the background job keep the same record.
 *  - Processed is Successful, Not Granted and Failed together, in the list, in View Results and in the log.
 *  - The ledger rows a run writes carry its id. A failed background run is listed once, a cancelled one is not.
 *  - A reason is a code: no text of the database and no name reaches the record, the screen's answer or the log.
 *  - The records narrow by how a run was started, how it ended and a leave type. An administrator of one company sees the lines of
 *    its employees, and no totals of an automatic run, which covers every company.
 * All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { requestBulkJobCancel } from '../core/bulk-job';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { createLeaveGenerationJob } from '../core/leave-cohort-job';
import { leaveGenerationJobHandler } from '../core/leave-cohort-worker';
import {
  leaveGenerationRunAdded, leaveGenerationRunCsv, leaveGenerationRunResults, listLeaveGenerationRunsPage, readLeaveGenerationRuns, runLeaveGeneration,
  type LeaveGenerationRequest, type LeaveGenerationRunRecord,
} from '../core/leave-generation';
import { hireEmployee } from '../core/org';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { NOW, everyone, untilMonthWorld, type UntilMonthWorld } from './helpers/until-month-world';

let b: Base;
let w: UntilMonthWorld;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = untilMonthWorld(b);
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
afterAll(closeAll);

const SECRET = 'injected refusal naming Fictional Secret Sdn Bhd';
/** The ledger refuses what `when` says, in words no reader may ever see. */
async function refusing<T>(when: string, work: () => Promise<T>): Promise<T> {
  await owner.client.unsafe(`create or replace function public.test_refuse() returns trigger language plpgsql as $$ begin
    if ${when} then raise exception '${SECRET}'; end if; return new; end $$`);
  await owner.client.unsafe('create trigger test_refuse before insert on leave_ledger for each row execute function public.test_refuse()');
  try {
    return await work();
  } finally {
    await owner.client.unsafe('drop trigger if exists test_refuse on leave_ledger; drop function if exists public.test_refuse()');
  }
}
async function finish(id: string) {
  for (let i = 0; i < 3000; i += 1) {
    const [row] = await owner.client<{ state: string; notified: boolean }[]>`select state, notified_at is not null as notified from bulk_job where id = ${id}::uuid`;
    if (['completed', 'failed', 'cancelled'].includes(row.state) && row.notified) return row.state;
    if (!(await runBulkJobTick(owner.client, { handlers: [leaveGenerationJobHandler] }))) await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('The job did not finish.');
}
const BY = {
  'at once': async (request: LeaveGenerationRequest) => (await runLeaveGeneration(w.ctx, request)).runId!,
  'in the background': async (request: LeaveGenerationRequest) => {
    const { id } = await createLeaveGenerationJob(w.ctx, request);
    await finish(id);
    return id;
  },
} as const;
const HOW = Object.keys(BY) as (keyof typeof BY)[];

const counts = (r: LeaveGenerationRunRecord) => [r.employeesProcessed, r.employeesPassed, r.employeesFailed, r.employeesErrored];
/** The same run in the list, in View Results and in the log. */
async function read(runId: string, ctx: SessionContext = w.ctx) {
  const listed = (await listLeaveGenerationRunsPage(ctx, {})).rows.filter((r) => r.id === runId);
  expect(listed, 'listed once').toHaveLength(1);
  const results = (await leaveGenerationRunResults(ctx, { runId }))!;
  expect(counts(results)).toEqual(counts(listed[0]));
  const { content } = await leaveGenerationRunCsv(ctx, { runId });
  const [head, ...lines] = content.trimEnd().split('\n').map((line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]));
  const log = lines.map((line) => Object.fromEntries(head.map((name, i) => [name, line[i]])));
  if (results.employeesProcessed !== null) {
    expect(results.employeesProcessed).toBe(results.employeesPassed! + results.employeesFailed! + results.employeesErrored!);
    for (const line of log) {
      expect(['Employees Processed', 'Successful', 'Not Granted', 'Failed'].map((k) => line[k])).toEqual(counts(results).map(String));
    }
  }
  expect(JSON.stringify([listed, results, content])).not.toContain('injected refusal');
  return { row: listed[0], results, log, content };
}
const stored = async (runId: string) => (await owner.db.select().from(schema.leaveGenerationRun).where(eq(schema.leaveGenerationRun.id, runId)))[0];
/** Three employees: Aina and Badrul have a table for Sick Leave, Chitra has none. */
async function three() {
  const sick = await w.addType('FICT_SICK', 'Sick Leave');
  await seedEntitlement(w.ctx, { leaveTypeId: sick, annualDays: 14, validFrom: '2020-01-01', companyId: b.companyId });
  const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Second Sdn Bhd' }).returning({ id: schema.company.id });
  const [d] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c.id, name: 'Operations' }).returning({ id: schema.department.id });
  const aina = await w.hire('Fictional Aina');
  const badrul = await w.hire('Fictional Badrul');
  const { employmentId: chitra } = await hireEmployee(w.ctx, {
    person: { fullName: 'Fictional Chitra', primaryEmail: `er_${randomUUID().slice(0, 8)}@t.local` },
    companyId: c.id, departmentId: d.id, employmentType: 'full_time', hiredOn: '2023-01-02', gradeId: null, grantLeaveTypes: [],
  });
  return { sick, aina, badrul, chitra, second: c.id };
}
async function hrOf(companyId: string): Promise<SessionContext> {
  const userId = await createAppUser(b.tenantId, null, 'hr_admin');
  await owner.db.update(schema.roleAssignment).set({ companyId }).where(eq(schema.roleAssignment.appUserId, userId));
  return { ...adminCtx(b), userId, grants: [{ role: 'hr_admin', companyId }] };
}

describe.each(HOW)('a run made %s', (how) => {
  it('nobody failed: Completed, though one employee was not granted; the ledger names the run', async () => {
    const { sick, aina, badrul, chitra } = await three();
    const first = await BY[how](everyone(undefined, { leaveTypeIds: [sick] }));
    const { row, results, log } = await read(first);
    expect(row).toMatchObject({ executionType: 'manual', employeeGroup: null, status: 'completed', failureReason: null, stopped: false });
    expect(counts(row)).toEqual([3, 2, 1, 0]);
    expect(results.failures).toEqual([]);
    expect(results.totals).toEqual({
      types: [{ leaveTypeId: sick, leaveTypeName: 'Sick Leave', added: 2, days: 28, upToDate: 0, notGranted: 1, failed: 0 }],
      notGranted: [{ reason: 'no_entitlement', employees: 1 }],
    });
    expect(results.employees.map((e) => e.name)).toEqual(['Fictional Chitra']);
    expect(results.startedAt && results.finishedAt && results.startedAt <= results.finishedAt).toBe(true);
    const written = await owner.client<{ employment_id: string; run: string }[]>`select employment_id, generation_run_id as run from leave_ledger where leave_type_id = ${sick}::uuid`;
    expect(written.map((r) => [r.employment_id, r.run]).sort()).toEqual([[aina, first], [badrul, first]].sort());
    expect((await leaveGenerationRunAdded(w.ctx, { runId: first })).rows).toEqual([
      expect.objectContaining({ employmentId: aina, name: 'Fictional Aina', days: 14, leaveTypes: [{ name: 'Sick Leave', days: 14 }] }),
      expect.objectContaining({ employmentId: badrul, name: 'Fictional Badrul', days: 14 }),
    ]);
    expect(log).toHaveLength(3);
    expect(log[0]).toMatchObject({ 'Execution Type': 'Manual', 'Leave Year': '2026', Month: '', Status: 'Completed', 'Employee Group': 'By criteria', 'Failure Reason': '' });

    // The same run again: the leave is there, nothing is added, and the counts of the first run stay what they were.
    const again = await read(await BY[how](everyone(undefined, { leaveTypeIds: [sick] })));
    expect(again.row.status).toBe('completed');
    expect(counts(again.row)).toEqual([3, 2, 1, 0]);
    expect(again.results.totals!.types[0]).toMatchObject({ added: 0, days: 0, upToDate: 2, notGranted: 1 });
    expect((await leaveGenerationRunAdded(w.ctx, { runId: again.row.id })).rows).toEqual([]);
    expect((await read(first)).results.totals!.types[0]).toMatchObject({ added: 2, days: 28 });
    expect(chitra).toBeTruthy();
  }, 240_000);

  it('the earned part failed after the year was opened: Partially Completed, with who and why', async () => {
    const { sick, aina, badrul } = await three();
    await w.monthlyAnnual();
    // All three earn Annual Leave, so all three failed; Sick Leave was given, so the run was not for nothing.
    const runId = await refusing(`new.leave_type_id = '${w.annual}' and new.entry_type = 'accrual'`, () => BY[how](everyone(9, { leaveTypeIds: [w.annual, sick] })));
    const { row, results, log } = await read(runId);
    expect(row).toMatchObject({ status: 'partial', failureReason: 'engine_error', stopped: false, untilMonth: 9 });
    expect(counts(row)).toEqual([3, 0, 0, 3]);
    expect(results.failures.map((f) => [f.name, f.leaveTypeName, f.reason])).toEqual(['Fictional Aina', 'Fictional Badrul', 'Fictional Chitra'].map((n) => [n, 'Annual Leave', 'engine_error']));
    expect(results.reference).toBe(runId.slice(0, 8).toUpperCase());
    expect(results.totals!.types.map((t) => [t.leaveTypeName, t.added, t.failed])).toEqual([['Annual Leave', 0, 3], ['Sick Leave', 2, 0]]);
    expect(log.filter((l) => l['Failure Reason'] === 'The calculation stopped with an error')).toHaveLength(3);
    expect(await w.rows(aina, sick)).toHaveLength(1);
    expect(await w.rows(badrul)).toEqual([]);

    // The cause gone, the next run adds what was missing and nothing twice.
    const next = await read(await BY[how](everyone(9, { leaveTypeIds: [w.annual, sick] })));
    expect(next.row.status).toBe('completed');
    expect(next.results.totals!.types.map((t) => [t.leaveTypeName, t.added, t.upToDate])).toEqual([['Annual Leave', 3, 0], ['Sick Leave', 0, 2]]);
    expect(await w.rows(aina, sick)).toHaveLength(1);
  }, 240_000);

  it('one of two employees failed: Partially Completed', async () => {
    const { sick, aina } = await three();
    await w.monthlyAnnual();
    // Zaid joined after the month: nothing is earned for him, so the failure is not his.
    const zaid = await w.hire('Fictional Zaid', '2026-10-05');
    const runId = await refusing(`new.leave_type_id = '${w.annual}' and new.entry_type = 'accrual'`, () =>
      BY[how]({ year: 2026, untilMonth: 9, leaveTypeIds: [w.annual, sick], targetMode: 'individual', employmentIds: [aina, zaid] }));
    const { row, results } = await read(runId);
    expect(row).toMatchObject({ status: 'partial', failureReason: 'engine_error', targetMode: 'individual' });
    expect(counts(row)).toEqual([2, 1, 0, 1]);
    expect(results.failures.map((f) => f.name)).toEqual(['Fictional Aina']);
  }, 240_000);
});

describe.each(HOW)('everybody failed for everything, in a run made %s', (how) => {
  it('is Failed, with their names, and did not stop before the first employee', async () => {
    await w.monthlyAnnual();
    await w.hire('Fictional Aina');
    await w.hire('Fictional Badrul');
    const runId = await refusing("new.entry_type = 'accrual'", () => BY[how](everyone(9, { leaveTypeIds: [w.annual] })));
    const { row, results } = await read(runId);
    expect(row).toMatchObject({ status: 'failed', stopped: false, failureReason: 'engine_error' });
    expect(counts(row)).toEqual([2, 0, 0, 2]);
    expect(results.failures).toHaveLength(2);
  }, 240_000);
});

describe('a background run that failed before it added anything', () => {
  const correct = (employmentId: string) => owner.client`insert into domain_event (tenant_id, aggregate_type, aggregate_id, event_type, actor_type, subject_employment_id, payload)
    values (${b.tenantId}::uuid, 'employment', ${employmentId}::uuid, 'employment.information.corrected', 'system', ${employmentId}::uuid, ${JSON.stringify({ effectiveOn: '2026-12-01' })}::jsonb)`;
  const stopped = { executionType: 'manual', status: 'failed', stopped: true, employeesProcessed: null, employeesPassed: null, employeesFailed: null, employeesErrored: null, employeesNotIncluded: 0 };

  it('is in the list once, with the reason, and the next one is listed beside it', async () => {
    const { sick, aina } = await three();
    await correct(aina);
    const { id } = await createLeaveGenerationJob(w.ctx, everyone(undefined, { leaveTypeIds: [sick] }));
    expect(await finish(id)).toBe('failed');
    for (let i = 0; i < 5; i += 1) await runBulkJobTick(owner.client, { handlers: [leaveGenerationJobHandler] });
    const { row, results, log } = await read(id);
    expect(row).toMatchObject({ ...stopped, failureReason: 'information_correction', leaveTypes: ['Sick Leave'], leaveYear: 2026 });
    expect(results).toMatchObject({ failures: [], totals: null, reference: null });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ Status: 'Failed', 'Employees Processed': '', 'Failure Reason': 'A correction to the employee record must be reviewed first' });
    expect((await owner.client`select 1 from leave_ledger where leave_type_id = ${sick}::uuid`).length).toBe(0);
    expect(await finish((await createLeaveGenerationJob(w.ctx, everyone(undefined, { leaveTypeIds: [sick] }))).id)).toBe('failed');
    expect((await listLeaveGenerationRunsPage(w.ctx, { })).rows).toHaveLength(2);
  }, 240_000);

  it('a batch the database refused: the reason is a code with a reference, and nothing of the message', async () => {
    const { sick, aina } = await three();
    const id = await refusing(`new.employment_id = '${aina}'`, async () => {
      const job = await createLeaveGenerationJob(w.ctx, everyone(undefined, { leaveTypeIds: [sick] }));
      expect(await finish(job.id)).toBe('failed');
      return job.id;
    });
    const { row, results } = await read(id);
    expect(row).toMatchObject({ ...stopped, failureReason: 'engine_error', employeesSelected: 3 });
    expect(results.reference).toBe(id.slice(0, 8).toUpperCase());
    expect((await owner.client`select 1 from leave_ledger where leave_type_id = ${sick}::uuid`).length).toBe(0);
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain(id.slice(0, 8).toUpperCase());
    expect(logged).not.toContain('Fictional Secret');
  }, 240_000);

  it('the person who started it lost the role meanwhile', async () => {
    const { sick } = await three();
    const userId = await createAppUser(b.tenantId, null, 'hr_admin');
    const job = await createLeaveGenerationJob({ ...w.ctx, userId }, everyone(undefined, { leaveTypeIds: [sick] }));
    await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId, userId));
    expect(await finish(job.id)).toBe('failed');
    expect((await read(job.id)).row).toMatchObject({ ...stopped, failureReason: 'access_lost' });
  }, 240_000);

  it('a cancelled run is in no list, and a year nobody can choose stops nothing', async () => {
    const { sick } = await three();
    const cancelled = await createLeaveGenerationJob(w.ctx, everyone(undefined, { leaveTypeIds: [sick] }));
    await requestBulkJobCancel(w.ctx, cancelled.id);
    expect(await finish(cancelled.id)).toBe('cancelled');
    const forged = await createLeaveGenerationJob(w.ctx, everyone(undefined, { leaveTypeIds: [sick] }));
    await owner.client`update bulk_job set input = jsonb_set(input, '{year}', '1999') where id = ${forged.id}::uuid`;
    expect(await finish(forged.id)).toBe('failed');
    expect((await listLeaveGenerationRunsPage(w.ctx, {})).rows).toEqual([]);
  }, 240_000);
});

describe('what the records say of other runs', () => {
  it('a run from before these records is Manual, Completed, with no month and the counts it had', async () => {
    const [old] = await owner.db.insert(schema.leaveGenerationRun)
      .values({ tenantId: b.tenantId, actorUserId: b.adminUserId, leaveYear: 2025, targetMode: 'criteria', employeesSelected: 12, employeesPassed: 7, employeesFailed: 4 })
      .returning({ id: schema.leaveGenerationRun.id });
    const { row, results } = await read(old.id);
    expect(row).toMatchObject({ executionType: 'manual', status: 'completed', untilMonth: null, employeeGroup: null, employeesNotIncluded: 1 });
    expect(counts(row)).toEqual([11, 7, 4, 0]);
    expect(results).toMatchObject({ totals: null, failures: [], startedAt: null, finishedAt: null });
  });

  /** An automatic run as the scheduler records it, of both companies. */
  async function automatic(over: Partial<typeof schema.leaveGenerationRun.$inferInsert> = {}) {
    const people = await three();
    const slot = new Date('2026-11-15T16:00:00Z');
    const [run] = await owner.db.insert(schema.leaveGenerationRun).values({
      tenantId: b.tenantId, leaveYear: 2026, targetMode: 'criteria', leaveTypeIds: [people.sick], executionType: 'scheduler', employeeGroup: 'existing', status: 'partial', slotAt: slot,
      startedAt: slot, finishedAt: slot, createdAt: slot, employeesSelected: 3, employeesPassed: 1, employeesFailed: 0, employeesErrored: 2,
      summary: { v: 1, types: [{ leaveTypeId: people.sick, added: 1, days: 14, upToDate: 0, notGranted: {}, failed: 2 }], notGranted: {} }, ...over,
    }).returning({ id: schema.leaveGenerationRun.id });
    await owner.db.insert(schema.leaveGenerationRunItem).values([people.badrul, people.chitra].map((employmentId) => (
      { tenantId: b.tenantId, runId: run.id, employmentId, leaveTypeId: people.sick, outcome: 'failed', failureReason: 'information_correction' })));
    await owner.db.insert(schema.leaveLedger).values({
      tenantId: b.tenantId, employmentId: people.aina, leaveTypeId: people.sick, entryType: 'accrual', days: '14', effectiveOn: '2026-01-01', generationRunId: run.id });
    return { ...people, runId: run.id };
  }

  it('an automatic run: an administrator of every company sees it whole, one of a company its employees and no totals', async () => {
    const { runId, second } = await automatic();
    const whole = await read(runId);
    expect(whole.row).toMatchObject({ executionType: 'scheduler', employeeGroup: 'existing', runBy: null, employeesNotIncluded: 0 });
    expect(counts(whole.row)).toEqual([3, 1, 0, 2]);
    expect(whole.results.failures.map((f) => f.name)).toEqual(['Fictional Badrul', 'Fictional Chitra']);
    expect(whole.log.map((l) => [l.Employee, l.Outcome, l['Execution Type'], l['Employee Group']])).toEqual([
      ['Fictional Badrul', 'failed', 'Automatic Scheduler', 'Existing Employee'], ['Fictional Chitra', 'failed', 'Automatic Scheduler', 'Existing Employee'],
      ['Fictional Aina', 'granted', 'Automatic Scheduler', 'Existing Employee']]);

    const first = await read(runId, await hrOf(b.companyId));
    expect(counts(first.row)).toEqual([null, null, null, null]);
    expect(first.results).toMatchObject({ totals: null, stopped: false, employeesNotIncluded: 0 });
    expect(first.results.failures.map((f) => f.name)).toEqual(['Fictional Badrul']);
    expect(first.content).not.toContain('Fictional Chitra');
    expect(first.log[0]).toMatchObject({ 'Employees Processed': '', Failed: '' });
    expect((await leaveGenerationRunAdded(await hrOf(b.companyId), { runId })).rows.map((r) => r.name)).toEqual(['Fictional Aina']);

    const other = await hrOf(second);
    expect((await read(runId, other)).results.failures.map((f) => f.name)).toEqual(['Fictional Chitra']);
    expect(await leaveGenerationRunAdded(other, { runId })).toEqual({ rows: [], next: null, total: { count: 0, capped: false } });
  }, 240_000);

  it('the employees with leave added are found by name and by Employee ID, and a sign in the search is only a letter', async () => {
    const { runId, aina } = await automatic();
    await owner.db.update(schema.employment).set({ employeeCode: 'FX_100%' }).where(eq(schema.employment.id, aina));
    const names = async (search: string) => (await leaveGenerationRunAdded(w.ctx, { runId, search })).rows.map((r) => r.name);
    expect(await names('aina')).toEqual(['Fictional Aina']);
    expect(await names('fx_1')).toEqual(['Fictional Aina']);
    expect([await names('%badrul%'), await names('f__tional'), await names("' or 1=1 --")]).toEqual([[], [], []]);
  }, 240_000);

  it('the list narrows by how a run was started, how it ended and a leave type; a run of every type is a run of that one', async () => {
    const { runId, sick } = await automatic();
    const add = async (over: Partial<typeof schema.leaveGenerationRun.$inferInsert>) =>
      (await owner.db.insert(schema.leaveGenerationRun).values({ tenantId: b.tenantId, leaveYear: 2026, targetMode: 'criteria', ...over }).returning({ id: schema.leaveGenerationRun.id }))[0].id;
    const everyType = await add({});
    const annualOnly = await add({ leaveTypeIds: [w.annual], status: 'failed', failureReason: 'timeout' });
    const slot = new Date('2026-11-15T17:00:00Z');
    const running = await add({ leaveTypeIds: [sick], executionType: 'scheduler', employeeGroup: 'new_joiner', slotAt: slot, startedAt: slot, status: 'running', claimToken: randomUUID(), heartbeatAt: slot });
    const ids = async (filter: Parameters<typeof listLeaveGenerationRunsPage>[2]) => {
      const page = await listLeaveGenerationRunsPage(w.ctx, {}, filter);
      expect(page.total.count).toBe(page.rows.length);
      return page.rows.map((r) => r.id).sort();
    };
    expect(await ids({})).toEqual([runId, everyType, annualOnly, running].sort());
    expect(await ids({ executionType: 'scheduler' })).toEqual([runId, running].sort());
    expect(await ids({ executionType: 'manual', status: 'failed' })).toEqual([annualOnly]);
    expect(await ids({ leaveTypeId: sick })).toEqual([runId, everyType, running].sort());
    expect(await ids({ leaveTypeId: sick, executionType: 'scheduler', status: 'running' })).toEqual([running]);
    expect((await listLeaveGenerationRunsPage(w.ctx, {}, { leaveTypeId: sick })).leaveType).toEqual({ id: sick, name: 'Sick Leave' });
    expect((await listLeaveGenerationRunsPage(w.ctx, {}, { leaveTypeId: randomUUID() })).leaveType).toBeNull();
    // A run that is going has no counts yet; asked for again, it says what it says now.
    expect((await readLeaveGenerationRuns(w.ctx, [running])).map(counts)).toEqual([[null, null, null, null]]);
    await owner.client`update leave_generation_run set status = 'completed', claim_token = null, finished_at = now(), employees_passed = 2 where id = ${running}::uuid`;
    expect((await readLeaveGenerationRuns(w.ctx, [running]))[0]).toMatchObject({ status: 'completed', employeesProcessed: 2 });
  }, 240_000);

  it('two workers cannot both have one slot and group, and a stored reason is a code', async () => {
    const { runId } = await automatic();
    const { id: _id, ...same } = await stored(runId);
    void _id;
    await expect(owner.db.insert(schema.leaveGenerationRun).values(same)).rejects.toThrow();
    await expect(owner.db.insert(schema.leaveGenerationRun).values({ ...same, employeeGroup: 'new_joiner' })).resolves.toBeTruthy();
    for (const failureReason of [SECRET, 'Engine Error', '']) {
      await expect(owner.client`update leave_generation_run set failure_reason = ${failureReason} where id = ${runId}::uuid`, failureReason).rejects.toMatchObject({ code: '23514' });
    }
  }, 240_000);
});
