/**
 * Board dea9ee30: WHO IS IN A RUN, AND WHEN IT RUNS, on a real database.
 *
 *  - Groups: joined before 1 January of the year is an Existing Employee, on it or after a New Joiner; one ticked, both ticked, and
 *    the change of group on the next 1 January. A last day of the year is asked of the group somebody was in on that day, so a missed
 *    night decides nothing about who is covered.
 *  - Clock: 12:00 AM on 31 December and on 1 January, a missed night, an hour changed after and before today's run, two workers,
 *    and a crash in the middle, which is taken over and finished, not repeated.
 *  - Daily Accrual is added on the first run and then at month end (D5; more in test/dea9ee30-daily-month-end-db.test.ts).
 *  - Owner decision D4: nothing is switched on by itself. A leave type never saved keeps the monthly run; one saved as Disabled gets
 *    nothing; off and on again adds only what is due. A suspended account is stepped over.
 * All names are invented; no figure depends on the day the test runs.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accrueEarnedLeaveInBatches } from '../core/leave-cohort-run';
import { dueWork, runDueLeaveSchedules } from '../core/leave-entitlement-scheduler';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { monthlyRunScope } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, setTenantStatus, type Base } from './harness';
import { sumIn } from './helpers/leave-earning-world';
import { moment, scheduleWorld, type ScheduleWorld } from './helpers/leave-schedule-world';

let b: Base;
let w: ScheduleWorld;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = scheduleWorld(b);
  vi.setSystemTime(moment('2026-01-02T09:00'));
});
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

/** A tenth of a day for every day of 2026: 36.5 days in 365. */
async function dailyLeave(code = 'DAILY') {
  const id = await w.addType(code, `Fictional ${code} Leave`, { role: 'annual', accrualMethod: 'earned_daily', carryForwardMax: '50' });
  await seedEntitlement(w.ctx, { leaveTypeId: id, annualDays: 36.5, validFrom: '2020-01-01' });
  return id;
}
const accruals = async (employmentId: string, typeId: string) => (await w.rows(employmentId, typeId)).filter((r) => r.endsWith('accrual'));

describe('the two groups of employees', () => {
  const people = async () => ({ december: await w.hire('Fictional December', '2025-12-31'), january: await w.hire('Fictional January', '2026-01-01'), today: await w.hire('Fictional Today', '2026-11-16') });

  it('one ticked: only that one; then the other: only the rest; both are told apart in the records', async () => {
    const id = await dailyLeave();
    const { december, january, today } = await people();
    await w.schedule(id, '2026-11-15T09:00', { existing: true, newJoiners: false });
    await w.look('2026-11-16T00:01');
    expect([(await accruals(december, id)).length, (await accruals(january, id)).length, (await accruals(today, id)).length]).toEqual([1, 0, 0]);
    await w.schedule(id, '2026-11-16T09:00', { existing: false, newJoiners: true, hour: 10 });
    await w.look('2026-11-16T10:01');
    expect([(await accruals(december, id)).length, await accruals(january, id), await accruals(today, id)]).toEqual([1, ['32 on 2026-11-16 accrual'], ['0.1 on 2026-11-16 accrual']]);
    expect(await w.records()).toEqual(['2026-11-15T16:00:00.000Z existing completed 1/0/0', '2026-11-16T02:00:00.000Z new_joiner completed 2/0/0']);
  }, 120_000);

  it('on the next 1 January this year\'s joiners are Existing Employees', async () => {
    const id = await dailyLeave();
    const { december, january, today } = await people();
    await w.schedule(id, '2026-12-30T09:00', { existing: false, newJoiners: true });
    await w.look('2026-12-31T00:01');
    await w.look('2027-01-01T00:01');
    // New Joiners alone: the two of 2026 had their last day as New Joiners on 31 December.
    expect([(await accruals(december, id)).length, (await accruals(january, id)).length, (await accruals(today, id)).length]).toEqual([0, 1, 1]);
    await w.schedule(id, '2027-01-01T09:00', { existing: true, newJoiners: false, hour: 10 });
    await w.look('2027-01-01T10:01');
    expect((await accruals(january, id)).at(-1)).toBe('0.1 on 2027-01-01 accrual');
    expect((await accruals(today, id)).at(-1)).toBe('0.1 on 2027-01-01 accrual');
  }, 120_000);

  describe.each([
    ['the night of 31 December ran', ['2026-12-31T00:01', '2027-01-01T07:30']],
    ['the night of 31 December was missed', ['2027-01-01T07:30']],
  ])('who gets the last day of the year: %s', (_, looks) => {
    it('Existing Employees alone: the joiners of the year get nothing of it, and start with the new year', async () => {
      const id = await dailyLeave();
      const { december, january, today } = await people();
      await w.schedule(id, '2026-12-30T09:00', { existing: true, newJoiners: false });
      for (const at of looks) await w.look(at);
      const lastYear = async (employmentId: string) => (await accruals(employmentId, id)).filter((r) => r.includes(' on 2026-'));
      expect(await lastYear(december)).toEqual(['36.5 on 2026-12-31 accrual']);
      for (const joiner of [january, today]) expect(await lastYear(joiner)).toEqual([]);
      const before = await w.ledger();
      await w.look('2027-01-02T00:01');
      expect(await w.ledger(), 'Daily Accrual waits for the month end').toEqual(before);
      await w.look('2027-01-31T00:01');
      for (const one of [december, january, today]) {
        expect(sumIn(await accruals(one, id), 2027)).toBe(3.1);
        expect((await accruals(one, id)).at(-1)).toMatch(/ on 2027-01-31 accrual$/);
      }
    }, 120_000);

    it('New Joiners alone: only the joiners of the year get it, and nothing of the new year', async () => {
      const id = await dailyLeave();
      const { december, january, today } = await people();
      await w.schedule(id, '2026-12-30T09:00', { existing: false, newJoiners: true });
      for (const at of [...looks, '2027-01-02T00:01']) await w.look(at);
      expect([await accruals(december, id), await accruals(january, id), await accruals(today, id)]).toEqual([[], ['36.5 on 2026-12-31 accrual'], ['4.6 on 2026-12-31 accrual']]);
      const runs = await w.runs();
      expect(runs.map((r) => [r.employeeGroup, r.status, r.employeesSelected, r.employeesPassed])).toEqual([['new_joiner', 'completed', 2, 2], ...looks.map(() => ['new_joiner', 'completed', 0, 0])]);
    }, 120_000);

    it('New Joiners alone, with runs before it: what December\'s last day gives, by the day and by the month, and nothing of the new year', async () => {
      const daily = await dailyLeave();
      const monthly = await w.addType('MONTHLY', 'Fictional MONTHLY Leave', { role: 'annual', accrualMethod: 'earned_monthly', accrualDay: 31, carryForwardMax: '50' });
      await seedEntitlement(w.ctx, { leaveTypeId: monthly, annualDays: 12, validFrom: '2020-01-01' });
      const december = await w.hire('Fictional December', '2025-12-31'), january = await w.hire('Fictional January', '2026-01-01'), november = await w.hire('Fictional November', '2026-11-01');
      for (const id of [daily, monthly]) await w.schedule(id, '2026-12-01T09:00', { existing: false, newJoiners: true });
      for (const at of ['2026-12-02T00:01', ...looks, '2027-01-02T00:01', '2027-01-31T00:01']) await w.look(at);
      expect([await accruals(december, daily), await accruals(december, monthly)]).toEqual([[], []]);
      expect(await accruals(january, daily)).toEqual(['33.6 on 2026-12-02 accrual', '2.9 on 2026-12-31 accrual']);
      expect(await accruals(november, daily)).toEqual(['3.2 on 2026-12-02 accrual', '2.9 on 2026-12-31 accrual']);
      expect(await accruals(january, monthly)).toEqual(['11 on 2026-12-02 accrual', '1 on 2026-12-31 accrual']);
      expect(await accruals(november, monthly)).toEqual(['1 on 2026-12-02 accrual', '1 on 2026-12-31 accrual']);
    }, 120_000);
  });
});

describe('the clock', () => {
  it('12:00 AM on 31 December gives the year end, 12:00 AM on 1 January opens the new year; both exactly on the hour', async () => {
    const upFront = await w.upFrontType('UPFRONT', 14, { carryForwardMax: '5' });
    const yearEnd = await w.addType('YEAREND', 'Fictional Year End Leave', { role: 'annual', accrualMethod: 'earned_yearly_end', carryForwardMax: '50' });
    await seedEntitlement(w.ctx, { leaveTypeId: yearEnd, annualDays: 12, validFrom: '2020-01-01' });
    const aina = await w.hire('Fictional Aina');
    for (const id of [upFront.id, yearEnd]) await w.schedule(id, '2026-12-29T09:00');
    expect((await w.look('2026-12-30T23:59')).runs).toHaveLength(2);
    expect(await accruals(aina, yearEnd)).toEqual([]);
    await w.look('2026-12-31T00:00');
    expect(await accruals(aina, yearEnd)).toEqual(['12 on 2026-12-31 accrual']);
    expect(await accruals(aina, upFront.id)).toEqual(['14 on 2026-01-01 accrual']);
    await w.look('2026-12-31T23:59');
    expect((await w.runs())).toHaveLength(4);
    await w.look('2027-01-01T00:00');
    // The carry forward limit is applied as Generate Entitlement applies it (D7).
    expect((await w.rows(aina, upFront.id)).sort()).toEqual(['-9 on 2027-01-01 adjustment', '14 on 2026-01-01 accrual', '14 on 2027-01-01 accrual']);
    expect(await accruals(aina, yearEnd)).toEqual(['12 on 2026-12-31 accrual']);
  }, 120_000);

  it('missed nights are made up by one run, for the latest hour, as soon as the scheduler is back', async () => {
    const id = await dailyLeave();
    const aina = await w.hire('Fictional Aina');
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    await w.look('2026-11-16T00:01');
    await w.look('2026-12-02T14:20');
    expect(await accruals(aina, id), 'the month end among them, on its own date').toEqual(['32 on 2026-11-16 accrual', '1.4 on 2026-11-30 accrual']);
    expect(await w.records()).toEqual(['2026-11-15T16:00:00.000Z existing completed 1/0/0', '2026-12-01T16:00:00.000Z existing completed 1/0/0']);
  }, 120_000);

  it('an hour chosen after it has passed waits for tomorrow; one still to come runs today and finds nothing twice', async () => {
    const id = await dailyLeave();
    const aina = await w.hire('Fictional Aina');
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    await w.look('2026-11-16T00:01');
    await w.schedule(id, '2026-11-16T09:00', { newJoiners: false, hour: 5 });
    expect((await w.look('2026-11-16T09:01')).runs).toEqual([]);
    await w.schedule(id, '2026-11-16T09:30', { newJoiners: false, hour: 15 });
    expect((await w.look('2026-11-16T14:59')).runs).toEqual([]);
    expect((await w.look('2026-11-16T15:00')).runs.map((r) => [r.status, r.added])).toEqual([['completed', 0]]);
    expect(await accruals(aina, id)).toEqual(['32 on 2026-11-16 accrual']);
    await w.look('2026-11-30T14:59');
    expect(await accruals(aina, id)).toEqual(['32 on 2026-11-16 accrual']);
    await w.look('2026-11-30T15:00');
    expect(await accruals(aina, id)).toEqual(['32 on 2026-11-16 accrual', '1.4 on 2026-11-30 accrual']);
  }, 120_000);

  it('two workers at the same moment run a slot once; a run another worker holds is left to it', async () => {
    const id = await dailyLeave();
    for (let i = 0; i < 12; i += 1) await w.hire(`Fictional ${i}`);
    await w.schedule(id, '2026-11-15T09:00');
    const now = moment('2026-11-16T00:01');
    vi.setSystemTime(now);
    const looks = await Promise.all(Array.from({ length: 4 }, () => runDueLeaveSchedules(owner.db, { now })));
    expect(looks.flatMap((l) => l.errors)).toEqual([]);
    expect(looks.flatMap((l) => l.runs)).toHaveLength(2);
    expect(await w.runs()).toHaveLength(2);
    expect((await w.ledger()).length).toBe(12);

    // Tomorrow's slot, taken a moment ago by a worker that is alive.
    const slotAt = moment('2026-11-17T00:00');
    await owner.db.insert(schema.leaveGenerationRun).values((['existing', 'new_joiner'] as const).map((employeeGroup) => ({
      tenantId: b.tenantId, leaveYear: 2026, targetMode: 'criteria', leaveTypeIds: [id], executionType: 'scheduler', employeeGroup, status: 'running', slotAt, startedAt: slotAt, heartbeatAt: new Date(), claimToken: randomUUID() })));
    await owner.client`update leave_generation_run set heartbeat_at = now() where status = 'running'`;
    expect((await w.look('2026-11-17T00:01')).runs).toEqual([]);
    expect((await w.ledger()).length).toBe(12);
  }, 120_000);

  it('a run a crash left is taken over and finished: whoever had their days keeps them, the others get theirs, and there is one record', async () => {
    const id = await dailyLeave();
    const aina = await w.hire('Fictional Aina');
    const badrul = await w.hire('Fictional Badrul');
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    const slotAt = moment('2026-11-16T00:00');
    const [crashed] = await owner.db.insert(schema.leaveGenerationRun).values({ tenantId: b.tenantId, leaveYear: 2026, targetMode: 'criteria', leaveTypeIds: [id], executionType: 'scheduler', employeeGroup: 'existing',
      status: 'running', slotAt, startedAt: slotAt, heartbeatAt: slotAt, claimToken: randomUUID() }).returning({ id: schema.leaveGenerationRun.id });
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: aina, leaveTypeId: id, entryType: 'accrual', days: '32', effectiveOn: '2026-11-16', generationRunId: crashed.id });
    await w.abandon(crashed.id);
    expect((await w.look('2026-11-16T00:20')).runs).toEqual([{ tenantId: b.tenantId, runId: crashed.id, status: 'completed', added: 2, failed: 0 }]);
    expect([await accruals(aina, id), await accruals(badrul, id)]).toEqual([['32 on 2026-11-16 accrual'], ['32 on 2026-11-16 accrual']]);
    expect(await w.records()).toEqual(['2026-11-15T16:00:00.000Z existing completed 2/0/0']);
    expect((await w.look('2026-11-16T00:21')).runs).toEqual([]);
  }, 120_000);

  it('a run a crash left of a schedule that is off since is closed, and adds nothing', async () => {
    const id = await dailyLeave();
    const aina = await w.hire('Fictional Aina');
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    await w.look('2026-11-16T00:01');
    const [run] = await w.runs();
    await w.schedule(id, '2026-11-16T09:00', { enabled: false, newJoiners: false });
    await w.abandon(run.id);
    await w.look('2026-11-16T09:30');
    expect((await w.runs()).map((r) => r.status)).toEqual(['completed']);
    expect(await accruals(aina, id)).toEqual(['32 on 2026-11-16 accrual']);
  }, 120_000);
});

describe('nothing is switched on by itself (D4)', () => {
  const system = (): SessionContext => ({ tenantId: b.tenantId, roles: ['hr_admin'], entitlementsExempt: 'sweeps' });
  /** The monthly run (scripts/accrue-earned.ts) for this tenant on a day. */
  const monthlyRun = (day: string) => w.on(day, async () => {
    const own = await monthlyRunScope(system());
    return own ? accrueEarnedLeaveInBatches(system(), { asOf: day, ...own }) : 'left to the schedules';
  });

  it('no leave type saved: the scheduler does nothing and the monthly run is what it was', async () => {
    const id = await dailyLeave();
    const aina = await w.hire('Fictional Aina');
    expect(await monthlyRunScope(system())).toEqual({});
    expect(await w.look('2026-11-16T00:01')).toEqual({ ran: 0, skipped: 0, runs: [], errors: [] });
    expect(await w.runs()).toEqual([]);
    await monthlyRun('2026-11-16');
    expect(await accruals(aina, id)).toEqual(['32 on 2026-11-16 accrual']);
  }, 120_000);

  it('saved as Disabled: neither the scheduler nor the monthly run adds anything; the other leave type keeps the monthly run', async () => {
    const saved = await dailyLeave();
    const never = await dailyLeave('OTHER');
    const aina = await w.hire('Fictional Aina');
    await w.schedule(saved, '2026-11-15T09:00', { enabled: false });
    const scope = await monthlyRunScope(system());
    expect(scope!.leaveTypeIds).toContain(never);
    expect(scope!.leaveTypeIds).not.toContain(saved);
    await w.look('2026-11-16T00:01');
    await monthlyRun('2026-11-16');
    expect([await accruals(aina, saved), await accruals(aina, never)]).toEqual([[], ['32 on 2026-11-16 accrual']]);
    for (const id of [never, w.annual]) await w.schedule(id, '2026-11-16T13:00', { enabled: false });
    expect(await monthlyRun('2026-11-17'), 'no leave type is left for it').toBe('left to the schedules');
    expect(await accruals(aina, never)).toEqual(['32 on 2026-11-16 accrual']);
  }, 120_000);

  it('off and on again adds what is due since, once; leave given stays when it is turned off', async () => {
    const id = await dailyLeave();
    const aina = await w.hire('Fictional Aina');
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    await w.look('2026-11-16T00:01');
    await w.schedule(id, '2026-11-16T09:00', { enabled: false, newJoiners: false });
    await w.look('2026-11-18T00:01');
    expect(await accruals(aina, id)).toEqual(['32 on 2026-11-16 accrual']);
    await w.schedule(id, '2026-11-19T09:00', { newJoiners: false });
    await w.look('2026-11-20T00:01');
    expect(await accruals(aina, id)).toEqual(['32 on 2026-11-16 accrual', '0.4 on 2026-11-20 accrual']);
  }, 120_000);

  it('a suspended account is stepped over, and catches up when it is back', async () => {
    const id = await dailyLeave();
    const aina = await w.hire('Fictional Aina');
    await w.schedule(id, '2026-11-15T09:00', { newJoiners: false });
    await setTenantStatus(b.tenantId, 'suspended');
    expect((await w.look('2026-11-16T00:01')).runs).toEqual([]);
    expect(await accruals(aina, id)).toEqual([]);
    await setTenantStatus(b.tenantId, 'active');
    await w.look('2026-11-17T00:01');
    expect(await accruals(aina, id)).toEqual(['32.1 on 2026-11-17 accrual']);
  }, 120_000);

  it('a leave type made inactive meanwhile is left out of the run', async () => {
    const id = await dailyLeave();
    await w.hire('Fictional Aina');
    await w.schedule(id, '2026-11-15T09:00');
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date() }).where(eq(schema.leaveType.id, id));
    expect((await w.look('2026-11-16T00:01')).runs).toEqual([]);
  }, 60_000);
});

describe('which hours are due, without a database', () => {
  const row = (over: Partial<Parameters<typeof dueWork>[0][number]> = {}) => ({ tenant_id: 'T1', leave_type_id: 'A', run_hour: 0, include_existing: true, include_new_joiners: true, saved_at: moment('2026-11-01T09:00').toISOString(), ...over });
  const shape = (work: ReturnType<typeof dueWork>) => [...work].map(([tenant, slots]) => [tenant, slots.map((s) => `${s.slot.day} ${s.slot.at.toISOString()} ${s.group} ${s.leaveTypeIds.join('+')}`)]);
  const now = moment('2026-11-16T09:00');

  it('leave types of the same hour run together, for each group; earlier hours first; one already in the records is not due', () => {
    const rows = [row(), row({ leave_type_id: 'B' }), row({ leave_type_id: 'C', run_hour: 23, include_new_joiners: false }), row({ tenant_id: 'T2', leave_type_id: 'D', include_existing: false })];
    expect(shape(dueWork(rows, [], now))).toEqual([
      ['T1', ['2026-11-15 2026-11-15T15:00:00.000Z existing C', '2026-11-16 2026-11-15T16:00:00.000Z existing A+B', '2026-11-16 2026-11-15T16:00:00.000Z new_joiner A+B']],
      ['T2', ['2026-11-16 2026-11-15T16:00:00.000Z new_joiner D']]]);
    const known = [{ tenant_id: 'T1', slot_at: moment('2026-11-16T00:00').toISOString(), employee_group: 'existing' as const, stale: false }];
    expect(shape(dueWork([row()], known, now))).toEqual([['T1', ['2026-11-16 2026-11-15T16:00:00.000Z new_joiner A']]]);
  });
  it('a crashed run brings its account back even with nothing due; settings saved after the hour do not count for it', () => {
    const known = [{ tenant_id: 'T3', slot_at: moment('2026-11-15T00:00').toISOString(), employee_group: 'existing' as const, stale: true }];
    expect(shape(dueWork([row({ saved_at: moment('2026-11-16T08:00').toISOString() })], known, now))).toEqual([['T3', []]]);
  });
});
