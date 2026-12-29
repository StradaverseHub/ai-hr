/**
 * Board dea9ee30: ONE EMPLOYEE NEVER STOPS THE OTHERS, on a real database.
 *
 *  - One of a batch of five is refused: the other four get their days, the record names the one with a reason code, and the next
 *    run gives what was missing.
 *  - A joiner whose last day of the year failed gets it in January, as an Existing Employee, and nobody gets a day twice.
 *  - Whoever waits for HR's review of a correction is left out before the write, and recorded only while something is due to them.
 *  - A run that stops before the first employee is Failed, and the next one is an ordinary run.
 *  - A leave type that fails for an employee does not take their other leave types with it.
 *  - An employee another writer holds for a moment is waited for. One account's failure is not another's.
 *  - No text of the database, and no name, reaches the record or the log of the server.
 * All names are invented; no figure depends on the day the test runs.
 */
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { leaveGenerationRunResults } from '../core/leave-generation';
import { runLeaveSchedulePass } from '../scripts/leave-entitlement-schedule';
import * as schema from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { moment, scheduleWorld, type ScheduleWorld } from './helpers/leave-schedule-world';

const SECRET = 'injected refusal naming Fictional Secret Sdn Bhd';
let b: Base;
let w: ScheduleWorld;
let logged: ReturnType<typeof vi.spyOn>;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = scheduleWorld(b);
  vi.setSystemTime(moment('2026-01-02T09:00'));
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  await owner.client.unsafe(`drop trigger if exists test_refuse on leave_ledger; drop function if exists public.test_refuse();
    drop trigger if exists test_refuse_start on leave_generation_run; drop function if exists public.test_refuse_start(); drop sequence if exists public.test_starts`);
  vi.useRealTimers();
  vi.restoreAllMocks();
});
afterAll(closeAll);

/** From now on the ledger refuses what `when` says, in words nobody may ever read. */
const refuse = async (when: string) => {
  await owner.client.unsafe(`create or replace function public.test_refuse() returns trigger language plpgsql as $$ begin
    if ${when} then raise exception '${SECRET}'; end if; return new; end $$`);
  await owner.client.unsafe('drop trigger if exists test_refuse on leave_ledger; create trigger test_refuse before insert on leave_ledger for each row execute function public.test_refuse()');
};
/** The first time a run says that it is alive, before it has read one employee, the database refuses. Only that once: a sequence
 *  keeps its count when the transaction is rolled back. */
const refuseTheStart = () => owner.client.unsafe(`create sequence public.test_starts;
  create function public.test_refuse_start() returns trigger language plpgsql security definer as $$ begin
    if new.status = 'running' and nextval('public.test_starts') = 1 then raise exception '${SECRET}'; end if; return new; end $$;
  create trigger test_refuse_start before update on leave_generation_run for each row execute function public.test_refuse_start()`);
const allow = () => owner.client.unsafe('drop trigger if exists test_refuse on leave_ledger');
async function dailyLeave(code = 'DAILY') {
  const id = await w.addType(code, `Fictional ${code} Leave`, { role: 'annual', accrualMethod: 'earned_daily', carryForwardMax: '50' });
  await seedEntitlement(w.ctx, { leaveTypeId: id, annualDays: 36.5, validFrom: '2020-01-01' });
  return id;
}
const five = async () => { const ids: string[] = []; for (const name of ['Aina', 'Badrul', 'Chitra', 'Devi', 'Ezra']) ids.push(await w.hire(`Fictional ${name}`)); return ids; };
const results = async (at: number) => (await leaveGenerationRunResults(w.ctx, { runId: (await w.runs())[at].id }))!;
const nothingLeaked = (value: unknown) => {
  const text = JSON.stringify([value, logged.mock.calls]);
  expect(text).not.toContain('injected refusal');
  expect(text).not.toContain('Secret');
};

describe('one employee fails', () => {
  it('in a batch of five: the other four get their days, and the next run clears the failure', async () => {
    const id = await dailyLeave();
    const people = await five();
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    await refuse(`new.employment_id = '${people[2]}'`);
    const { runs } = await w.look('2026-11-16T00:01');
    expect(runs.map((r) => [r.status, r.added, r.failed])).toEqual([['partial', 4, 1]]);
    expect(await Promise.all(people.map(async (p) => (await w.rows(p, id)).length))).toEqual([1, 1, 0, 1, 1]);
    const first = await results(0);
    expect(first).toMatchObject({ status: 'partial', employeesSelected: 5, employeesProcessed: 5, employeesPassed: 4, employeesFailed: 0, employeesErrored: 1, stopped: false });
    expect(first.failures.map((f) => [f.name, f.leaveTypeName, f.reason])).toEqual([['Fictional Chitra', 'Fictional DAILY Leave', 'engine_error']]);
    nothingLeaked([first, await owner.db.select().from(schema.leaveGenerationRun), await owner.db.select().from(schema.leaveGenerationRunItem)]);

    await allow();
    await w.look('2026-11-17T00:01');
    expect(await w.rows(people[2], id), 'the next night, not the next month end').toEqual(['32.1 on 2026-11-17 accrual']);
    for (const other of people.filter((p) => p !== people[2])) expect(await w.rows(other, id)).toEqual(['32 on 2026-11-16 accrual']);
    expect((await results(1))).toMatchObject({ status: 'completed', employeesPassed: 5, employeesErrored: 0, failures: [] });
  }, 120_000);

  it('a joiner, until after the year ended: the last day is made up in January, before the new year, and nobody gets a day twice', async () => {
    const id = await dailyLeave();
    const aina = await w.hire('Fictional Aina');
    const badrul = await w.hire('Fictional Badrul', '2026-02-02');
    const chitra = await w.hire('Fictional Chitra', '2026-11-16');
    await w.schedule(id, '2026-11-15T09:00');
    await refuse(`new.employment_id = '${chitra}'`);
    for (const at of ['2026-11-16T00:01', '2026-12-31T00:01', '2027-01-01T00:01']) await w.look(at);
    // On 1 January all three are Existing Employees. Nobody has joined in 2027, and that completed run says nothing about Chitra.
    expect(await w.records()).toEqual([
      '2026-11-15T16:00:00.000Z existing completed 1/0/0', '2026-11-15T16:00:00.000Z new_joiner partial 1/0/1',
      '2026-12-30T16:00:00.000Z existing completed 1/0/0', '2026-12-30T16:00:00.000Z new_joiner partial 1/0/1',
      '2026-12-31T16:00:00.000Z existing partial 2/0/1', '2026-12-31T16:00:00.000Z new_joiner completed 0/0/0']);
    expect(await w.rows(chitra, id), 'the new year is not opened before the old one is finished').toEqual([]);

    await allow();
    await w.look('2027-01-02T00:01');
    expect(await w.rows(chitra, id)).toEqual(['4.6 on 2026-12-31 accrual']);
    await w.look('2027-01-03T00:01');
    await w.look('2027-01-31T00:01');
    expect(await w.rows(chitra, id)).toEqual(['4.6 on 2026-12-31 accrual', '3.1 on 2027-01-31 accrual']);
    // The night of 30 November was missed too: its days are dated on it.
    const later = ['1.4 on 2026-11-30 accrual', '3.1 on 2026-12-31 accrual', '3.1 on 2027-01-31 accrual'];
    expect([await w.rows(aina, id), await w.rows(badrul, id)]).toEqual([['32 on 2026-11-16 accrual', ...later], ['28.8 on 2026-11-16 accrual', ...later]]);
    expect((await w.records()).slice(6).filter((r) => r.includes('existing'))).toEqual(['2027-01-01T16:00:00.000Z existing completed 3/0/0', '2027-01-02T16:00:00.000Z existing completed 3/0/0',
      '2027-01-30T16:00:00.000Z existing completed 3/0/0']);
  }, 180_000);

  it('for one leave type of three: the other two are given to the same employee', async () => {
    const daily = await dailyLeave();
    const upFront = await w.upFrontType('UPFRONT', 14);
    const aina = await w.hire('Fictional Aina');
    for (const id of [daily, upFront.id]) await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    const other = await dailyLeave('OTHER');
    await w.schedule(other, '2026-11-15T09:00', { newJoiners: false });
    await refuse(`new.leave_type_id = '${daily}'`);
    await w.look('2026-11-16T00:01');
    expect([(await w.rows(aina, daily)).length, (await w.rows(aina, upFront.id)).length, (await w.rows(aina, other)).length]).toEqual([0, 1, 1]);
    const run = await results(0);
    expect(run).toMatchObject({ status: 'partial', employeesPassed: 0, employeesErrored: 1 });
    expect(run.failures.map((f) => f.leaveTypeName)).toEqual(['Fictional DAILY Leave']);
  }, 120_000);

  it('everybody, with nobody written: the run is Failed, and does not try thousands one by one', async () => {
    const id = await dailyLeave();
    for (let i = 0; i < 40; i += 1) await w.hire(`Fictional ${String(i).padStart(2, '0')}`);
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    // The trigger runs as the application's own role.
    await owner.client.unsafe('create sequence if not exists test_refused; grant usage on sequence test_refused to public');
    try {
      await refuse(`nextval('test_refused') > 0`);
      await w.look('2026-11-16T00:01');
      expect(await results(0)).toMatchObject({ status: 'failed', employeesPassed: 0, employeesErrored: 40, stopped: false });
      // 25 employees alone and their batches, not 40; the sequence counts tries, also those that were rolled back.
      const [{ tries }] = await owner.client<{ tries: number }[]>`select last_value::int as tries from test_refused`;
      expect(tries).toBeGreaterThanOrEqual(25);
      expect(tries).toBeLessThan(40);
    } finally {
      await allow();
      await owner.client.unsafe('drop sequence if exists test_refused');
    }
  }, 180_000);
});

describe('a correction HR has to review first', () => {
  const correct = (employmentId: string) => owner.client`insert into domain_event (tenant_id, aggregate_type, aggregate_id, event_type, actor_type, subject_employment_id, payload)
    values (${b.tenantId}::uuid, 'employment', ${employmentId}::uuid, 'employment.information.corrected', 'system', ${employmentId}::uuid, ${JSON.stringify({ effectiveOn: '2026-12-01' })}::jsonb)`;

  it('the employee is left out and named with that reason, the others are not refused with them', async () => {
    const id = await dailyLeave();
    const people = await five();
    await correct(people[0]);
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    await w.look('2026-11-16T00:01');
    expect(await Promise.all(people.map(async (p) => (await w.rows(p, id)).length))).toEqual([0, 1, 1, 1, 1]);
    const run = await results(0);
    expect(run).toMatchObject({ status: 'partial', employeesPassed: 4, employeesErrored: 1 });
    expect(run.failures.map((f) => [f.name, f.reason])).toEqual([['Fictional Aina', 'information_correction']]);
    expect(logged, 'a known reason is not a fault for the log').not.toHaveBeenCalled();
  }, 120_000);

  it('with nothing due to them they are not a failure', async () => {
    const upFront = await w.upFrontType('UPFRONT', 14);
    const [aina] = await five();
    await w.schedule(upFront.id, '2026-11-15T09:00', { newJoiners: false });
    await w.look('2026-11-16T00:01');
    await correct(aina);
    await w.look('2026-11-17T00:01');
    expect(await results(1)).toMatchObject({ status: 'completed', employeesPassed: 5, employeesErrored: 0, failures: [] });
  }, 120_000);
});

describe('the run as a whole', () => {
  it('stops before the first employee: Failed, with a reason code and a reference; the next one is an ordinary run', async () => {
    const id = await dailyLeave();
    const [aina] = await five();
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    await refuseTheStart();
    await w.look('2026-11-16T00:01');
    const run = await results(0);
    expect(run).toMatchObject({ status: 'failed', stopped: true, failureReason: 'engine_error', failures: [], totals: null });
    expect(run.reference).toBe((await w.runs())[0].id.slice(0, 8).toUpperCase());
    nothingLeaked(run);
    expect((await w.look('2026-11-16T00:02')).runs, 'the hour is not tried again and again').toEqual([]);
    await w.look('2026-11-17T00:01');
    expect(await w.rows(aina, id)).toEqual(['32.1 on 2026-11-17 accrual']);
  }, 120_000);

  it('waits for an employee another writer holds, and gives everybody their days', async () => {
    const id = await dailyLeave();
    const people = await five();
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    const holder = await owner.client.reserve();
    try {
      await holder`begin`;
      await holder`select pg_advisory_xact_lock(hashtextextended(${`leave-dependency-employment:${b.tenantId}:${people[1]}`}, 0))`;
      const looking = w.look('2026-11-16T00:01');
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect((await w.runs())[0].status).toBe('running');
      await holder`rollback`;
      expect((await looking).runs.map((r) => [r.status, r.added, r.failed])).toEqual([['completed', 5, 0]]);
    } finally {
      holder.release();
    }
  }, 120_000);

  it('one account\'s failure is its own, and the pass of the resident scheduler tells the operator', async () => {
    const id = await dailyLeave();
    const aina = await w.hire('Fictional Aina');
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    const mine = b;
    b = await seedBase();
    w = scheduleWorld(b);
    const theirs = await dailyLeave();
    const other = await w.hire('Fictional Other');
    await w.schedule(theirs, '2026-11-15T09:00', { newJoiners: false });
    await refuse(`new.employment_id = '${aina}'`);
    const now = moment('2026-11-16T00:01');
    vi.setSystemTime(now);
    const said = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await runLeaveSchedulePass(owner, now)).toBe(1);
    expect(await w.rows(other, theirs)).toEqual(['32 on 2026-11-16 accrual']);
    const [log] = await owner.db.select().from(schema.jobRun).where(eq(schema.jobRun.jobKey, 'leave.schedule'));
    expect(log).toMatchObject({ tenantsProcessed: 2, tenantsFailed: 1 });
    expect(log.result).toMatchObject({ scheduledRuns: 2, employeesAdded: 1, employeesErrored: 1 });
    expect(JSON.stringify([said.mock.calls, logged.mock.calls])).not.toContain('Fictional');
    expect(said.mock.calls.map(([line]) => JSON.parse(String(line)).leaveSchedule.tenantId).sort()).toEqual([mine.tenantId, b.tenantId].sort());

    // Nothing was due: nothing is said and nothing is logged.
    said.mockClear();
    expect(await runLeaveSchedulePass(owner, moment('2026-11-16T00:02'))).toBe(0);
    expect(said).not.toHaveBeenCalled();
    expect(await owner.db.select().from(schema.jobRun).where(eq(schema.jobRun.jobKey, 'leave.schedule'))).toHaveLength(1);
  }, 120_000);
});
