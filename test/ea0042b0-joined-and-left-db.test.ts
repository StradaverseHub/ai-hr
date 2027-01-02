/**
 * Board ea0042b0, D3: AN EMPLOYEE WHO JOINED AND LEFT IN THE SAME YEAR, PICKED BY NAME, on a real database (16 November 2026).
 *
 * "From now on HR can pick them by name, under Pick employees one by one, and they get the days they earned up to their last day."
 *
 *  - Monthly and Daily Accrual, with a table from an eligibility rule and with the leave type's only table, at once and through the
 *    background worker, and for a last day recorded before migration 11170: the days to the last day, once. The preview said so.
 *  - Nobody else is reached: not by filters, not by the entitlement tables, not in a company the administrator has no role for.
 *  - Leave given in advance when they joined is not given again.
 *  - Several last days in one run, until a month, and a past year.
 *  - The Automatic Entitlement Scheduler, which asks by name too, asks exactly what it asked before.
 * All names are invented; no figure depends on the day the test runs.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { openLeaveYear } from '../core/leave';
import { leaveGenerationSelectionPage } from '../core/leave-generation-list';
import { leaveGenerationHandover, planLeaveGeneration, previewLeaveGeneration, runLeaveGeneration, type LeaveGenerationRequest } from '../core/leave-generation';
import { hireEmployee } from '../core/org';
import * as schema from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { generationPeopleWorld, type GenerationPeopleWorld } from './helpers/generation-people-world';
import { scheduleWorld } from './helpers/leave-schedule-world';
import { NOW, agreed, everyone, lineOf } from './helpers/until-month-world';

let b: Base;
let w: GenerationPeopleWorld;
const start = async () => {
  await resetDb();
  b = await seedBase();
  w = generationPeopleWorld(b);
  vi.setSystemTime(NOW);
};
beforeAll(migrateTestDb);
beforeEach(start);
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

const byName = (employmentIds: string[], over: Partial<LeaveGenerationRequest> = {}): LeaveGenerationRequest => ({ year: 2026, targetMode: 'individual', employmentIds, ...over });
/** Joined on 1 March 2026 and left on 30 June 2026: four months, 122 days. */
const marchToJune = (name = 'Fictional March To June') => w.hire(name, '2026-03-01', '2026-06-30');
const WAYS = ['at once', 'in the background'] as const;

describe('the days earned up to the last day, once', () => {
  it.each([
    ['Monthly Accrual', 'rule', 'earned_monthly', 12, 4], ['Monthly Accrual', 'sole table', 'earned_monthly', 12, 4],
    ['Daily Accrual', 'rule', 'earned_daily', 36.5, 12.2], ['Daily Accrual', 'sole table', 'earned_daily', 36.5, 12.2],
  ] as const)('%s, %s', async (_name, table, accrualMethod, perYear, earned) => {
    await w.monthlyAnnual(perYear, { accrualMethod }, table);
    const people = [await marchToJune(), await marchToJune('Fictional Older Record')];
    // A last day recorded before migration 11170, which the accrual by itself does not stop at for Annual Leave.
    await owner.db.update(schema.employment).set({ endRecordedAt: null }).where(eq(schema.employment.id, people[1]));
    for (const [i, how] of WAYS.entries()) {
      const before = await w.stored();
      const preview = await previewLeaveGeneration(w.ctx, byName([people[i]]));
      expect(await w.stored(), 'a preview writes nothing').toEqual(before);
      expect(preview.accrual).toMatchObject({ posted: 1, days: earned, asOf: '2026-06-30', error: null });
      expect(preview.employees).toEqual([expect.objectContaining({ employmentId: people[i], status: 'granted', days: earned, notIncluded: null })]);

      await w.by[how](byName([people[i]]));
      expect(await w.rows(people[i])).toEqual([`${earned} on 2026-06-30 accrual`]);
      for (const again of WAYS) await w.by[again](byName([people[i]]));
      expect(await w.rows(people[i]), 'nothing on another run').toEqual([`${earned} on 2026-06-30 accrual`]);
      const last = await previewLeaveGeneration(w.ctx, byName([people[i]]));
      expect(last.employees).toEqual([expect.objectContaining({ status: 'already_granted', days: 0 })]);
    }
  }, 300_000);

  it('is the same row the accrual would have written on the last day itself', async () => {
    await w.monthlyAnnual(12);
    const [onTheDay, later] = [await marchToJune('Fictional On The Day'), await marchToJune('Fictional Later')];
    vi.setSystemTime(new Date('2026-06-30T12:00:00+08:00'));
    await runLeaveGeneration(w.ctx, byName([onTheDay]));
    vi.setSystemTime(NOW);
    await runLeaveGeneration(w.ctx, byName([later]));
    expect(await w.rows(onTheDay)).toEqual(['4 on 2026-06-30 accrual']);
    expect(await w.rows(later)).toEqual(await w.rows(onTheDay));
  });

  it('only what is missing: days given before they left are counted', async () => {
    await w.monthlyAnnual(12);
    const id = await marchToJune();
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: id, leaveTypeId: w.annual, entryType: 'accrual', days: '3.00', effectiveOn: '2026-05-01' });
    await w.by['in the background'](byName([id]));
    expect(await w.rows(id)).toEqual(['3 on 2026-05-01 accrual', '1 on 2026-06-30 accrual']);
  });

  it('joined on 1 January and left in June: six months', async () => {
    await w.monthlyAnnual(12);
    const id = await w.hire('Fictional New Year Joiner', '2026-01-01', '2026-06-30');
    await w.by['in the background'](byName([id]));
    expect(await w.rows(id)).toEqual(['6 on 2026-06-30 accrual']);
  });

  it('a past year: the days of that year, on its own last day', async () => {
    await w.monthlyAnnual(12);
    const id = await w.hire('Fictional Last Year', '2025-03-01', '2025-06-30');
    await w.by['in the background'](byName([id], { year: 2025 }));
    expect(await w.rows(id)).toEqual(['4 on 2025-06-30 accrual']);
    await w.by['in the background'](byName([id]));
    expect(await w.rows(id), 'nothing in the year after they left').toEqual(['4 on 2025-06-30 accrual']);
  });

  it('until a month: to the end of it, and never past the last day', async () => {
    await w.monthlyAnnual(12);
    const id = await marchToJune();
    await w.by['in the background'](byName([id], { untilMonth: 4 }));
    expect(await w.rows(id)).toEqual(['2 on 2026-04-30 accrual']);
    await w.by['in the background'](byName([id], { untilMonth: 9 }));
    expect(await w.rows(id)).toEqual(['2 on 2026-04-30 accrual', '2 on 2026-06-30 accrual']);
  });
});

describe('several people in one run', () => {
  /** Two last days, somebody who is still employed, and more employees than one batch of the background job holds. */
  async function scene() {
    await w.monthlyAnnual(12);
    const people: Record<string, string> = {};
    for (let i = 0; i < 4; i += 1) people[`June ${i}`] = await w.hire(`Fictional June ${i}`, '2026-03-01', '2026-06-30');
    for (let i = 0; i < 4; i += 1) people[`August ${i}`] = await w.hire(`Fictional August ${i}`, '2026-02-01', '2026-08-31');
    for (let i = 0; i < 4; i += 1) people[`Employed ${i}`] = await w.hire(`Fictional Employed ${i}`);
    return people;
  }
  /** What a run leaves, in words that are the same in another database. */
  async function left() {
    const names = new Map((await owner.client<{ id: string; name: string }[]>`select e.id, p.full_name as name from employment e join person p on p.id = e.person_id
      union all select id, code from leave_type union all select id, 'the run' from leave_generation_run`).map((r) => [r.id, r.name]));
    const named = (rows: readonly unknown[]) => rows.map((r) => JSON.stringify(r, (_key, value: unknown) =>
      typeof value === 'string' ? (names.get(value) ?? value) : Array.isArray(value) && value.every((v) => typeof v === 'string') ? value.map((v) => names.get(v) ?? v).sort() : value)).sort();
    return {
      ledger: named(await owner.client`select employment_id, leave_type_id, entry_type, days::text, effective_on::text, reason, stage_id from leave_ledger`),
      items: named(await owner.client`select employment_id, leave_type_id, outcome, days::text, earned_days::text, failure_reason from leave_generation_run_item`),
      runs: named(await owner.client`select status, employees_selected, employees_passed, employees_failed, employees_errored, granted, forfeits from leave_generation_run`),
      events: named(await owner.client`select event_type, payload from domain_event where event_type in ('leave.earned-accrual.run', 'leave-generation.run')`),
    };
  }

  it('each gets their own days; the background run leaves what the direct one leaves, with one event for each day', async () => {
    let people = await scene();
    const direct = await runLeaveGeneration(w.ctx, byName(Object.values(people)));
    const atOnce = await left();
    for (const [name, id] of Object.entries(people)) {
      expect(await w.rows(id), name).toEqual([name.startsWith('June') ? '4 on 2026-06-30 accrual' : name.startsWith('August') ? '7 on 2026-08-31 accrual' : '11 on 2026-11-16 accrual']);
    }
    expect(direct.accrual).toMatchObject({ posted: 12, days: 88, asOf: '2026-11-16', byLeaveType: [{ posted: 12, upToDate: 0, days: 88 }] });
    expect((await owner.client<{ as_of: string; people: number }[]>`select payload->>'asOf' as as_of, jsonb_array_length(payload->'employmentIds') as people from domain_event
      where event_type = 'leave.earned-accrual.run' order by 1`).map((r) => [r.as_of, r.people])).toEqual([['2026-06-30', 4], ['2026-08-31', 4], ['2026-11-16', 4]]);

    await start();
    people = await scene();
    const preview = await previewLeaveGeneration(w.ctx, byName(Object.values(people)));
    expect(preview.accrual).toMatchObject({ posted: 12, days: 88 });
    await w.by['in the background'](byName(Object.values(people)));
    expect(await left()).toEqual(atOnce);
  }, 300_000);
});

describe('and nobody else', () => {
  it('a run by filters or by the entitlement tables does not touch them, and is what it was', async () => {
    await w.monthlyAnnual(12);
    const gone = await marchToJune(), employed = await w.hire('Fictional Employed');
    for (const request of [everyone(), { year: 2026, targetMode: 'tables' as const, leaveTypeIds: [w.annual] }]) {
      const { plan } = await planLeaveGeneration(w.ctx, request);
      expect(plan!.targets).toEqual([employed]);
      expect(plan).not.toHaveProperty('leftInYear');
      expect((await leaveGenerationSelectionPage(w.ctx, { request })).rows.map((r) => r.name)).toEqual(['Fictional Employed']);
      for (const how of WAYS) await w.by[how](request);
    }
    expect(await w.rows(gone)).toEqual([]);
    expect(await w.rows(employed)).toEqual(['11 on 2026-11-16 accrual']);
  });

  it('an administrator of another company does not reach them, and the one of their own company does', async () => {
    await w.monthlyAnnual(12);
    const gone = await marchToJune();
    const second = await w.secondCompany();
    const other = await w.hrOf(second.id);
    const before = await w.stored();
    expect((await planLeaveGeneration(other, byName([gone]))).empty).toMatchObject({ employeesSelected: 0, granted: 0, employees: [] });
    await runLeaveGeneration(other, byName([gone]));
    expect(await w.stored()).toEqual(before);
    await runLeaveGeneration(await w.hrOf(b.companyId), byName([gone]));
    expect(await w.rows(gone)).toEqual(['4 on 2026-06-30 accrual']);
  });

  it('a list that names nobody does not find them', async () => {
    await w.monthlyAnnual(12);
    const gone = await marchToJune();
    await w.hire('Fictional Employed');
    expect((await planLeaveGeneration(w.ctx, byName([]))).plan?.targets ?? []).not.toContain(gone);
  });

  it('somebody who joined in an earlier year is worked out as before this change', async () => {
    await w.monthlyAnnual(12);
    const id = await w.hire('Fictional Long Service', '2021-07-15', '2026-06-30');
    const { plan } = await planLeaveGeneration(w.ctx, byName([id]));
    expect(plan!.targets).toEqual([id]);
    expect(plan).not.toHaveProperty('leftInYear');
  });
});

describe('leave given in advance', () => {
  it('what they were given when they joined is not given again, beside the earned days', async () => {
    await w.monthlyAnnual(12);
    const care = await w.upFront('FICT_CARE', 'Care Leave', 12);
    const { employmentId } = await hireEmployee(w.ctx, {
      person: { fullName: 'Fictional With Grant', primaryEmail: `jl_${randomUUID().slice(0, 8)}@t.local` },
      companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2026-03-01', gradeId: null,
      grantLeaveTypes: [{ id: care, code: 'FICT_CARE' }, { id: w.annual, code: 'ANNUAL' }],
    });
    await owner.db.update(schema.employment).set({ terminatedOn: '2026-06-30' }).where(eq(schema.employment.id, employmentId));
    const atHire = await w.rows(employmentId, care);
    expect(atHire, 'given in advance when they joined').toHaveLength(1);
    expect(await w.rows(employmentId), 'and no earned leave was').toEqual([]);

    const preview = await previewLeaveGeneration(w.ctx, byName([employmentId]));
    expect(lineOf(preview, employmentId, care).outcome).toBe('already_open');
    await w.by['in the background'](byName([employmentId]));
    expect(await w.rows(employmentId, care)).toEqual(atHire);
    expect(await w.rows(employmentId)).toEqual(['4 on 2026-06-30 accrual']);
  });
});

describe('the Automatic Entitlement Scheduler', () => {
  it('asks by name for a last day, and the plan and its one call are what they were', async () => {
    await w.monthlyAnnual(36.5, { accrualMethod: 'earned_daily' });
    const gone = await marchToJune(), employed = await w.hire('Fictional Employed');
    const request = byName([gone, employed], { leaveTypeIds: [w.annual] });
    // The scheduler stands on the last day itself (core/leave-entitlement-scheduler.ts, readLeavers).
    const { plan } = await planLeaveGeneration(w.ctx, request, '2026-06-30');
    expect(plan).toEqual({
      year: 2026, leaveTypeIds: [w.annual], targetMode: 'individual', criteria: {}, givenIds: [gone, employed], today: '2026-06-30', asOf: '2026-01-01', asOfLate: '2026-06-30',
      targets: [employed, gone], earnedAnnualTypeIds: [w.annual], nextYearStarted: [],
    });
    const { rows } = await openLeaveYear(w.ctx, { year: 2026, leaveTypeIds: [w.annual], employmentIds: plan!.targets, dryRun: true, prePass: true });
    const { calls } = leaveGenerationHandover(plan!, rows);
    expect(calls).toEqual([{ part: 'rest', asOf: '2026-06-30', leaveTypeIds: [w.annual], employmentIds: expect.arrayContaining([gone, employed]) }]);
    expect(calls[0]).not.toHaveProperty('lastDays');
    // The day after, the same question is one of a person, and only then is the last day looked at.
    expect((await planLeaveGeneration(w.ctx, request, '2026-07-01')).plan).toMatchObject({ leftInYear: { [gone]: '2026-06-30' } });
  });

  it('adds the days to the last day, and a run by name after it adds nothing', async () => {
    const s = scheduleWorld(b);
    vi.setSystemTime(new Date('2026-06-10T09:00:00+08:00'));
    await w.monthlyAnnual(36.5, { accrualMethod: 'earned_daily' });
    const id = await w.hire('Fictional Mid June', '2026-03-01', '2026-06-18');
    await s.schedule(w.annual, '2026-06-10T09:00');
    await s.look('2026-06-19T00:01');
    // 110 days at 0.1 a day.
    expect(await w.rows(id)).toEqual(['11 on 2026-06-18 accrual']);
    vi.setSystemTime(NOW);
    await w.by['in the background'](byName([id]));
    expect(await w.rows(id)).toEqual(['11 on 2026-06-18 accrual']);
    expect(agreed(await previewLeaveGeneration(w.ctx, byName([id]))).accrual).toMatchObject({ posted: 0, upToDate: 1, days: 0 });
  });
});
