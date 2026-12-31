/**
 * Board fed8129b: GENERATE ENTITLEMENT NEVER STOPS FOR EVERYBODY, AND RUNNING IT TWICE NEVER DOUBLES ANYTHING. On a real database,
 * for the run made at once and for the background job.
 *
 *  - ⚠️ AN EMPTY LIST MEANS EVERYONE TO THE ENGINE. When every selected employee needs review nobody in the account is given a day, and
 *    the run is recorded all the same.
 *  - Only an employee who is Ready to Generate gets a row. Everybody else's ledger is compared row by row, not counted.
 *  - An employee is counted once, and the four counts add up in the check, the run, the list, View Results and the log.
 *  - A correction saved after the preview, or while the run is being worked out, leaves that employee out, and the run says so.
 *  - An administrator of one company sees and generates for that company, whatever is posted.
 * All names are invented.
 *
 * UPDATED FOR 470dbc9d revision 2, on purpose: the preview step is withdrawn, so what the screen reads before a run is who is selected
 * (`leaveGenerationSelectionPage`); a run says what stands behind a table that gave nothing; and its record counts successful, failed
 * and not applicable, whose sum is everybody it was asked for.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createLeaveGenerationJob, LEAVE_COHORT_ALREADY_RUNNING, LEAVE_GENERATION_OTHER_RUNNING } from '../core/leave-cohort-job';
import {
  leaveGenerationRunAdded, leaveGenerationRunCsv, leaveGenerationRunResults, listLeaveGenerationRunsPage, previewLeaveGeneration, runLeaveGeneration,
  type LeaveGenerationResult,
} from '../core/leave-generation';
import { leaveGenerationRunEmployees, leaveGenerationSelectionPage } from '../core/leave-generation-list';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import type { GenerationPersonRow } from '../lib/leave-generation-people';
import { GENERATION_PERSON_STATUSES, resultsTotal, type GenerationPersonStatus } from '../lib/leave-generation-status';
import { closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, adminCtx, type Base } from './harness';
import { generationPeopleWorld, type GenerationPeopleWorld } from './helpers/generation-people-world';
import { NOW, everyone } from './helpers/until-month-world';

let b: Base;
let w: GenerationPeopleWorld;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = generationPeopleWorld(b);
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
afterAll(closeAll);

const HOW = ['at once', 'in the background'] as const;
const people = (ready: number, granted: number, notEligible: number, needsReview: number) => ({ total: ready + granted + notEligible + needsReview, ready, granted, notEligible, needsReview });
const statusOf = (rows: readonly GenerationPersonRow[]) => Object.fromEntries(rows.map((r) => [r.name.replace('Fictional ', ''), r.status]));
/** The same, of a check with nothing written. */
const checked = (r: LeaveGenerationResult) => Object.fromEntries(r.employees.map((e) => [e.name.replace('Fictional ', ''), e.person]));
const code = (row: GenerationPersonRow) => row.why[0].code;

/** One run wherever it can be read, with the same counts in each. */
async function read(runId: string, ctx: SessionContext = w.ctx) {
  const [row] = (await listLeaveGenerationRunsPage(ctx, {})).rows.filter((r) => r.id === runId);
  const results = (await leaveGenerationRunResults(ctx, { runId, listed: true }))!;
  expect(results.people).toEqual(row.people);
  const listed = (await leaveGenerationRunEmployees(ctx, { runId }))!;
  const { content } = await leaveGenerationRunCsv(ctx, { runId });
  const [head, ...lines] = content.trimEnd().split('\n').map((line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]));
  const log = lines.map((line) => Object.fromEntries(head.map((name, i) => [name, line[i]])));
  if (row.people) {
    const n = row.people;
    expect(n.total).toBe(n.ready + n.granted + n.notEligible + n.needsReview);
    expect(n.total).toBe(row.employeesSelected);
    expect([resultsTotal(row.results!), row.employeesProcessed]).toEqual([n.total, n.total]);
    expect(results.results).toEqual(row.results);
    expect(listed.total.count).toBe(n.total);
    for (const [status, count] of [['ready', n.ready], ['granted', n.granted], ['not_eligible', n.notEligible], ['needs_review', n.needsReview]] as const) {
      const page = (await leaveGenerationRunEmployees(ctx, { runId, status }))!;
      expect([status, page.total.count, page.rows.map((r) => r.status)]).toEqual([status, count, Array.from({ length: count }, () => status)]);
    }
    for (const line of log) {
      expect(['Employees Selected', 'New Entitlement', 'Already Granted', 'Not Eligible', 'Needs Review'].map((k) => line[k])).toEqual([n.total, n.ready, n.granted, n.notEligible, n.needsReview].map(String));
    }
  }
  return { row, results, listed, log };
}
const runs = () => owner.db.select().from(schema.leaveGenerationRun).where(eq(schema.leaveGenerationRun.tenantId, b.tenantId));

describe.each(HOW)('a run made %s', (how) => {
  it('every selected employee needs review: nobody in the account gets a day, and the run is recorded', async () => {
    const { sick, dayang, emir } = await w.mixed();
    await w.correct(emir, '2026-06-01', null);
    const before = await w.ledger();
    const request = { ...everyone(undefined, { leaveTypeIds: [sick] }), targetMode: 'individual' as const, criteria: undefined, employmentIds: [dayang, emir] };
    const runId = await w.by[how](request);
    // Aina has no Sick Leave yet and a table covers her: an engine asked with an empty list would have given it to her.
    expect(await w.ledger()).toEqual(before);
    const { row, results, listed, log } = await read(runId);
    expect(row).toMatchObject({ status: 'completed', failureReason: null, stopped: false, employeesSelected: 2, employeesGiven: 0, people: people(0, 0, 0, 2) });
    expect(results).toMatchObject({ failures: [], employees: [] });
    expect(listed.rows.map((r) => [r.name, code(r), r.why[0].on, r.why[0].fields, r.days])).toEqual([
      ['Fictional Dayang', 'information_correction_review', '2026-03-01', ['gradeId'], null],
      ['Fictional Emir', 'information_correction_review', '2026-06-01', [], null],
    ]);
    expect(log.map((l) => [l.Employee, l['Employee Status'], l.Reason])).toEqual([
      ['Fictional Dayang', 'Needs review', 'Job Grade corrected from 01-Mar-2026. Check the days, then add them in Leave Adjustments.'],
      ['Fictional Emir', 'Needs review', 'The employment record was corrected from 01-Jun-2026. Check the days, then add them in Leave Adjustments.'],
    ]);
  }, 240_000);

  it('all four at once: only who is Ready to Generate gets rows, and every other ledger is the same, row by row', async () => {
    const { sick, aina, badrul, chitra, dayang, emir } = await w.mixed();
    const request = everyone(undefined, { leaveTypeIds: [sick] });
    const before = await w.ledger();
    const preview = await previewLeaveGeneration(w.ctx, request);
    expect(await w.ledger()).toEqual(before);
    expect(preview.people).toEqual(people(2, 1, 1, 1));
    expect(checked(preview)).toEqual({ Aina: 'ready', Badrul: 'granted', Chitra: 'not_eligible', Dayang: 'needs_review', Emir: 'ready' });

    const runId = await w.by[how](request);
    const after = await w.ledger();
    for (const id of [badrul, chitra, dayang]) expect(after.get(id), id).toEqual(before.get(id));
    for (const id of [aina, emir]) expect(await w.rows(id, sick)).toEqual(['14 on 2026-01-01 accrual']);
    const first = await read(runId);
    expect(first.row).toMatchObject({ status: 'completed', people: preview.people, employeesGiven: 2, employeesProcessed: 5, employeesNotIncluded: 0, granted: 2 });
    // 470dbc9d: Chitra is in no table, and Dayang waits for a review. HR can correct both, so the run failed for them.
    expect(first.row.results).toEqual({ given: 2, already: 1, failed: 2, notApplicable: 0 });
    expect(statusOf(first.listed.rows)).toEqual(checked(preview));
    expect(first.listed.rows.map((r) => [code(r), r.days])).toEqual([['added', 14], ['up_to_date', null], ['no_table', null], ['information_correction_review', null], ['added', 14]]);
    expect(first.listed.rows[1].why[0]).toMatchObject({ days: 14, on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(first.log.map((l) => [l.Employee, l['Employee Status'], l.Reason])).toEqual([
      ['Fictional Aina', 'New entitlement', '14.00 days of Sick Leave added by this run'],
      ['Fictional Badrul', 'Already granted', expect.stringMatching(/^14\.00 days granted on \d{2}-[A-Z][a-z]{2}-\d{4}$/)],
      ['Fictional Chitra', 'Not eligible', 'Not in any Sick Leave table'],
      ['Fictional Dayang', 'Needs review', 'Job Grade corrected from 01-Mar-2026. Check the days, then add them in Leave Adjustments.'],
      ['Fictional Emir', 'New entitlement', '14.00 days of Sick Leave added by this run'],
    ]);

    // The same run again: nothing is written for anybody, it is not an error, and the first record says what it said.
    const again = await read(await w.by[how](request));
    expect(await w.ledger()).toEqual(after);
    expect(again.row).toMatchObject({ status: 'completed', people: people(0, 3, 1, 1), results: { given: 0, already: 3, failed: 2, notApplicable: 0 }, employeesGiven: 0, granted: 0 });
    expect((await read(runId)).row.people).toEqual(preview.people);
  }, 240_000);

  it('a correction saved between the check and the run: that employee is left out, and the record says what happened', async () => {
    const { sick, aina, emir } = await w.mixed();
    const request = everyone(undefined, { leaveTypeIds: [sick] });
    expect((await previewLeaveGeneration(w.ctx, request)).people).toEqual(people(2, 1, 1, 1));
    await w.correct(aina, '2026-09-01', ['departmentId']);
    const { row, listed } = await read(await w.by[how](request));
    expect(row.people).toEqual(people(1, 1, 1, 2));
    expect(statusOf(listed.rows)).toMatchObject({ Aina: 'needs_review', Emir: 'ready' });
    expect(await w.rows(aina, sick)).toEqual([]);
    expect(await w.rows(emir, sick)).toHaveLength(1);
  }, 240_000);

  it('several leave types: counted once, Ready while any is missing, and each type has its own reason', async () => {
    const { sick, aina, badrul } = await w.mixed();
    const care = await w.upFront('FICT_CARE', 'Care Leave', 3);
    const before = await w.ledger();
    const { row, listed } = await read(await w.by[how](everyone(undefined, { leaveTypeIds: [sick, care] })));
    // Badrul has his Sick Leave and gets Care Leave; Chitra has no table for Sick Leave and gets Care Leave.
    expect(row.people).toEqual(people(4, 0, 0, 1));
    expect(listed.rows.find((r) => r.employmentId === badrul)).toMatchObject({
      status: 'ready', days: 3, why: [{ code: 'added', leaveTypeName: 'Care Leave', days: 3 }, { code: 'up_to_date', leaveTypeName: 'Sick Leave', days: 14 }],
    });
    expect((await w.ledger()).get(badrul)).toEqual(expect.arrayContaining(before.get(badrul)!));
    expect(await w.rows(aina, care)).toEqual(['3 on 2026-01-01 accrual']);
  }, 240_000);

  it('a table that changed during the year is not a reason to grant again: the group is not part of "already granted"', async () => {
    const { sick, badrul } = await w.mixed();
    await seedEntitlement(w.ctx, { leaveTypeId: sick, annualDays: 20, validFrom: '2026-07-01', companyId: b.companyId, name: 'Mid-year table' });
    const mine = (await w.ledger()).get(badrul);
    const { listed } = await read(await w.by[how](everyone(undefined, { leaveTypeIds: [sick] })));
    expect(listed.rows.find((r) => r.employmentId === badrul)!.status).toBe('granted');
    expect((await w.ledger()).get(badrul)).toEqual(mine);
  }, 240_000);

  it('leave earned by the month: only the days earned since the last run, and nothing on the same day', async () => {
    await w.monthlyAnnual(12);
    const aina = await w.hire('Fictional Aina');
    const dayang = await w.hire('Fictional Dayang');
    await w.correct(dayang);
    const until = (month: number) => w.by[how](everyone(month, { leaveTypeIds: [w.annual] }));
    expect((await read(await until(6))).row.people).toEqual(people(1, 0, 0, 1));
    const six = await w.rows(aina);
    expect((await read(await until(6))).row.people).toEqual(people(0, 1, 0, 1));
    expect(await w.rows(aina)).toEqual(six);
    const more = await read(await until(9));
    expect(more.row.people).toEqual(people(1, 0, 0, 1));
    expect(more.listed.rows[0]).toMatchObject({ name: 'Fictional Aina', days: 3, why: [{ code: 'added', days: 3 }] });
    expect((await w.rows(aina)).slice(0, six.length)).toEqual(six);
    expect(await w.rows(dayang)).toEqual([]);
  }, 240_000);

  it('leave earned by the day: the days since the last run, once', async () => {
    // A tenth of a day for every day of the year.
    await w.setType(w.annual, { accrualMethod: 'earned_daily' });
    await seedEntitlement(w.ctx, { leaveTypeId: w.annual, annualDays: 36.5, validFrom: '2020-01-01' });
    const aina = await w.hire('Fictional Aina');
    const run = async (day: string) => {
      vi.setSystemTime(new Date(`${day}T12:00:00+08:00`));
      return (await read(await w.by[how](everyone(undefined, { leaveTypeIds: [w.annual] })))).row.people;
    };
    expect(await run('2026-06-30')).toEqual(people(1, 0, 0, 0));
    expect(await w.rows(aina)).toEqual(['18.1 on 2026-06-30 accrual']);
    expect(await run('2026-06-30')).toEqual(people(0, 1, 0, 0));
    expect(await run('2026-07-31')).toEqual(people(1, 0, 0, 0));
    expect(await w.rows(aina)).toEqual(['18.1 on 2026-06-30 accrual', '3.1 on 2026-07-31 accrual']);
  }, 240_000);

  it('everybody has their entitlement already: nothing is written for anybody, the run is recorded, and it is not an error', async () => {
    const { sick, badrul } = await w.mixed();
    const before = await w.ledger();
    const { row, results, listed } = await read(await w.by[how]({ year: 2026, leaveTypeIds: [sick], targetMode: 'individual', employmentIds: [badrul] }));
    expect(row).toMatchObject({ status: 'completed', failureReason: null, people: people(0, 1, 0, 0), employeesGiven: 0, granted: 0 });
    expect(results.failures).toEqual([]);
    expect(listed.rows).toMatchObject([{ employmentId: badrul, status: 'granted', days: null }]);
    expect(await w.ledger()).toEqual(before);
  }, 240_000);

  /**
   * Kept as it was, on purpose: for a leave type without an earning method the year-open writes its mark of 0 days (bc36c768,
   * test/leave-earning-method-simplified.test.ts). The employee needs review, gets no day, and still reads so the next time.
   */
  it('a leave type without an earning method: Needs Review each time, with the engine’s mark of 0 days and no more', async () => {
    const kept = await w.upFront('FICT_KEPT', 'Kept Leave', 5);
    await w.setType(kept, { accrualUnconfigured: new Date('2026-01-05T00:00:00Z') });
    const aina = await w.hire('Fictional Aina');
    for (let time = 1; time <= 2; time += 1) {
      const { row, listed } = await read(await w.by[how](everyone(undefined, { leaveTypeIds: [kept] })));
      expect([time, row.people]).toEqual([time, people(0, 0, 0, 1)]);
      expect(listed.rows[0]).toMatchObject({ status: 'needs_review', days: null, why: [{ code: 'unconfigured_method' }] });
      expect(await w.rows(aina, kept)).toEqual(['0 on 2026-01-01 accrual']);
    }
  }, 240_000);

  it('what HR changes in a leave type afterwards does not change what a past run says', async () => {
    // Care Leave stores a method that no run uses; Annual Leave earns by the month, and Aina joined after the chosen one.
    const care = await w.upFront('FICT_CARE', 'Care Leave', 12);
    await w.setType(care, { accrualMethod: 'earned_monthly', earningChangedAt: null });
    await w.monthlyAnnual(12);
    const aina = await w.hire('Fictional Aina', '2026-10-05');
    const runId = await w.by[how](everyone(9, { leaveTypeIds: [care, w.annual] }));
    const made = await read(runId);
    expect(made.row.people).toEqual(people(0, 0, 0, 1));
    expect(made.listed.rows.map((r) => [r.employmentId, r.why.map((why) => why.code)])).toEqual([[aina, ['unconfigured_method', 'joined_after_month']]]);
    expect(Object.fromEntries(made.log.map((l) => [l['Leave Type'], l.Reason]))).toEqual({
      'Annual Leave': 'Joined on 05-Oct-2026, after the chosen month', 'Care Leave': 'The earning method of Care Leave is not in use',
    });

    await w.setType(care, { earningChangedAt: NOW });
    await w.setType(w.annual, { accrualMethod: 'earned_quarterly' });
    const later = await read(runId);
    expect(later.listed).toEqual(made.listed);
    expect(later.log).toEqual(made.log);
    expect(later.row).toEqual(made.row);
    // The method is in use from now on: the next run gives the days.
    expect((await read(await w.by[how](everyone(undefined, { leaveTypeIds: [care] })))).row.people).toEqual(people(1, 0, 0, 0));
  }, 240_000);

  it('a share that works out to 0 days: the record says so, and not that no table covers the employee', async () => {
    await seedEntitlement(w.ctx, { leaveTypeId: w.annual, annualDays: 0.01, validFrom: '2020-01-01' });
    await w.hire('Fictional Aina', '2026-10-05');
    const request = everyone(undefined, { leaveTypeIds: [w.annual] });
    const { row, listed, log } = await read(await w.by[how](request));
    expect(listed.rows.map((r) => [r.status, code(r)])).toEqual([['not_eligible', 'prorated_to_zero']]);
    expect(log.map((l) => l.Reason)).toEqual(['The days of Annual Leave for 2026 work out to 0']);
    // By the rules nothing is due: there is nothing for HR to correct.
    expect(row.results).toEqual({ given: 0, already: 0, failed: 0, notApplicable: 1 });
  }, 240_000);
});

describe('while a run is being made', () => {
  it('an employee corrected after their batch was worked out is left out at release, and only they are', async () => {
    const { sick, aina, emir } = await w.mixed();
    const runId = await w.by['in the background'](everyone(undefined, { leaveTypeIds: [sick] }), w.ctx, () => w.correct(aina, '2026-10-01'));
    expect((await read(runId)).row).toMatchObject({ status: 'completed', people: people(1, 1, 1, 2) });
    expect([await w.rows(aina, sick), await w.rows(emir, sick)]).toEqual([[], ['14 on 2026-01-01 accrual']]);
  }, 240_000);

  it('everybody corrected after the batches were worked out: nobody gets a day, and the run is still recorded', async () => {
    const { sick, aina, emir } = await w.mixed();
    const before = await w.ledger();
    const request = { year: 2026, leaveTypeIds: [sick], targetMode: 'individual' as const, employmentIds: [aina, emir] };
    const runId = await w.by['in the background'](request, w.ctx, async () => { await w.correct(aina); await w.correct(emir); });
    expect((await read(runId)).row).toMatchObject({ status: 'completed', people: people(0, 0, 0, 2) });
    expect(await w.ledger()).toEqual(before);
  }, 240_000);

  it('a run that failed gave nothing; the next one gives it once', async () => {
    const { sick, aina } = await w.mixed();
    const before = await w.ledger();
    await owner.client.unsafe(`create or replace function public.test_refuse() returns trigger language plpgsql as $$ begin raise exception 'injected'; end $$`);
    await owner.client.unsafe('create trigger test_refuse before insert on leave_ledger for each row execute function public.test_refuse()');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await w.finish((await createLeaveGenerationJob(w.ctx, everyone(undefined, { leaveTypeIds: [sick] }))).id)).toBe('failed');
    } finally {
      await owner.client.unsafe('drop trigger if exists test_refuse on leave_ledger; drop function if exists public.test_refuse()');
    }
    expect(await w.ledger()).toEqual(before);
    for (const expected of [people(2, 1, 1, 1), people(0, 3, 1, 1)]) {
      expect((await read(await w.by['in the background'](everyone(undefined, { leaveTypeIds: [sick] })))).row.people).toEqual(expected);
    }
    expect(await w.rows(aina, sick)).toEqual(['14 on 2026-01-01 accrual']);
  }, 240_000);

  it('two runs at the same moment give each employee their days once', async () => {
    const { sick, aina, emir } = await w.mixed();
    const request = everyone(undefined, { leaveTypeIds: [sick] });
    const both = await Promise.all([runLeaveGeneration(w.ctx, request), runLeaveGeneration(w.ctx, request)]);
    for (const id of [aina, emir]) expect(await w.rows(id, sick)).toEqual(['14 on 2026-01-01 accrual']);
    expect(both.map((r) => r.people.ready).sort()).toEqual([0, 2]);
  }, 240_000);

  it('the same choices rejoin the run that is going; other choices are told that they did not start', async () => {
    const { sick, aina, emir } = await w.mixed();
    const first = await createLeaveGenerationJob(w.ctx, { year: 2026, leaveTypeIds: [sick], targetMode: 'individual', employmentIds: [aina, emir] });
    const same = await createLeaveGenerationJob(w.ctx, { targetMode: 'individual', employmentIds: [emir, aina, emir], criteria: undefined, leaveTypeIds: [sick], year: 2026 });
    expect(same.id).toBe(first.id);
    for (const other of [
      { year: 2026, leaveTypeIds: [sick], targetMode: 'individual' as const, employmentIds: [aina] },
      { year: 2025, leaveTypeIds: [sick], targetMode: 'individual' as const, employmentIds: [aina, emir] },
      { year: 2026, leaveTypeIds: [], targetMode: 'individual' as const, employmentIds: [aina, emir] },
      { year: 2026, untilMonth: 5, leaveTypeIds: [sick], targetMode: 'individual' as const, employmentIds: [aina, emir] },
      everyone(undefined, { leaveTypeIds: [sick] }),
    ]) {
      await expect(createLeaveGenerationJob(w.ctx, other)).rejects.toThrow(LEAVE_GENERATION_OTHER_RUNNING);
    }
    const colleague = { ...w.ctx, userId: await createAppUser(b.tenantId, null, 'hr_admin') };
    await expect(createLeaveGenerationJob(colleague, everyone(undefined, { leaveTypeIds: [sick] }))).rejects.toThrow(LEAVE_COHORT_ALREADY_RUNNING);
    expect(await w.finish(first.id)).toBe('completed');
    expect((await runs()).filter((r) => r.id === first.id)).toHaveLength(1);
    // Every filter in the order it was chosen, one that nobody chose, and the same again.
    const criteria = await createLeaveGenerationJob(w.ctx, everyone(undefined, { criteria: { companyIds: [b.companyId], departmentIds: [] } }));
    expect((await createLeaveGenerationJob(w.ctx, everyone(undefined, { criteria: { companyIds: [b.companyId] } }))).id).toBe(criteria.id);
    await expect(createLeaveGenerationJob(w.ctx, everyone())).rejects.toThrow(LEAVE_GENERATION_OTHER_RUNNING);
  }, 240_000);
});

describe('employees a page at a time', () => {
  it('twenty-five by name, searched on the server: who is selected before the run, and everybody of it afterwards, by status too', async () => {
    const { sick } = await w.mixed();
    for (let i = 1; i <= 27; i += 1) await w.hire(`Fictional Worker ${String(i).padStart(2, '0')}`);
    const request = everyone(undefined, { leaveTypeIds: [sick] });
    type Page = { rows: { name: string }[]; next: string | null } | null;
    const walk = async (read: (at: { after: string | null; status?: GenerationPersonStatus }) => Promise<Page>, status?: GenerationPersonStatus) => {
      const names: string[] = [];
      let after: string | null = null;
      do {
        const got: Page = await read({ after, status });
        if (!got) throw new Error('There is no such page.');
        expect(got.rows.length).toBeLessThanOrEqual(25);
        names.push(...got.rows.map((r) => r.name));
        after = got.next;
      } while (after);
      return names;
    };
    const page = (at: { after?: string | null; search?: string } = {}) => leaveGenerationSelectionPage(w.ctx, { request, ...at });
    const everybody = await walk(page);
    expect(everybody).toHaveLength(32);
    expect(everybody).toEqual([...everybody].sort());
    const first = await page();
    expect(first).toMatchObject({ selected: 32, total: { count: 32, capped: false }, outside: null });
    // Who is selected, and nothing about what the run will do for them.
    expect(first.rows[0]).toMatchObject({ name: 'Fictional Aina', company: expect.any(String), department: expect.any(String) });
    expect(Object.keys(first.rows[0]).sort()).toEqual(['company', 'department', 'employeeCode', 'employmentId', 'name', 'position']);
    expect(await page({ search: 'worker 1' })).toMatchObject({ selected: 32, next: null, total: { count: 10 } });

    const runId = await w.by['in the background'](request);
    const ofRun = (at: { after: string | null; status?: GenerationPersonStatus }) => leaveGenerationRunEmployees(w.ctx, { runId, ...at });
    expect(await walk(ofRun)).toEqual(everybody);
    expect(await walk(ofRun, 'ready')).toHaveLength(29);
    expect(await walk(ofRun, 'needs_review')).toEqual(['Fictional Dayang']);
    const [code] = await owner.db.update(schema.employment).set({ employeeCode: 'FX_100%' }).where(inArray(schema.employment.id, [first.rows[0].employmentId])).returning({ id: schema.employment.id });
    // The house search rule: "fx100" finds "FX_100%" as well, as in every other list of employees.
    for (const search of ['aina', 'fx_1', ' FX_100% ', 'fx100']) {
      expect((await leaveGenerationRunEmployees(w.ctx, { runId, search }))!.rows.map((r) => r.employmentId)).toEqual([code.id]);
      expect((await page({ search })).rows.map((r) => r.employmentId), search).toEqual([code.id]);
    }
    expect((await leaveGenerationRunEmployees(w.ctx, { runId, search: 'f%worker' }))!.rows).toEqual([]);
    expect((await page({ search: 'f%worker' })).rows).toEqual([]);
    // Whoever is hired since is there at the next question: nothing is remembered between two of them.
    await w.hire('Fictional Farid');
    expect((await page()).selected).toBe(33);
  }, 240_000);
});

describe('an administrator of one company', () => {
  it('selects, generates and reads for that company only, whatever is posted', async () => {
    const { sick, second, aina, badrul, chitra, dayang, emir, all } = await w.mixed();
    const whole = await w.by['at once'](everyone(undefined, { leaveTypeIds: [sick] }));
    const zul = await second.hire('Fictional Zul');
    const care = await w.upFront('FICT_CARE', 'Care Leave', 3);
    const hr = await w.hrOf(b.companyId);
    // HR of the second company, who works in the first and manages Emir there: row security shows Emir, the HR role does not count there.
    const other = await w.hrOf(second.id);
    const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, aina));
    await owner.db.update(schema.appUser).set({ personId }).where(eq(schema.appUser.id, other.userId!));
    await owner.db.insert(schema.reportingLine).values({ tenantId: b.tenantId, subordinateEmploymentId: emir, managerEmploymentId: aina, lineType: 'administrative', validFrom: '2023-01-02' });
    const manager = { ...other, personId };
    expect((await withTenant(manager, (tx) => tx.select({ id: schema.employment.id }).from(schema.employment).where(eq(schema.employment.id, emir)))).length, 'row security shows the report').toBe(1);

    const mine = [aina, badrul, dayang, emir].sort();
    const picked = (employmentIds: string[]) => ({ year: 2026, leaveTypeIds: [care], targetMode: 'individual' as const, employmentIds });
    for (const [ctx, own, theirs, count] of [
      [hr, mine, [chitra, zul], people(3, 0, 0, 1)],
      [manager, [chitra, zul].sort(), [aina, emir], people(2, 0, 0, 0)],
    ] as const) {
      expect((await previewLeaveGeneration(ctx, everyone(undefined, { leaveTypeIds: [care] }))).people).toEqual(count);
      for (const targetMode of ['criteria', 'tables'] as const) {
        const page = await leaveGenerationSelectionPage(ctx, { request: { year: 2026, leaveTypeIds: [care], targetMode } });
        expect([targetMode, page.selected, page.rows.map((r) => r.employmentId).sort()]).toEqual([targetMode, own.length, own]);
      }
      expect((await previewLeaveGeneration(ctx, picked([...theirs]))).employees).toEqual([]);
      expect(await leaveGenerationSelectionPage(ctx, { request: picked([...theirs]) })).toMatchObject({ rows: [], selected: 0 });
    }
    const before = await w.ledger();
    await runLeaveGeneration(manager, picked([aina, emir]));
    await w.by['in the background'](picked([chitra, zul]), hr);
    await runLeaveGeneration(manager, { year: 2026, leaveTypeIds: [care], targetMode: 'criteria', criteria: { companyIds: [b.companyId] } });
    expect(await w.ledger()).toEqual(before);

    const own = await w.by['in the background'](everyone(undefined, { leaveTypeIds: [care] }), hr);
    expect([await w.rows(chitra, care), await w.rows(zul, care)]).toEqual([[], []]);
    expect((await read(own, hr)).row.people).toEqual(people(3, 0, 0, 1));

    // The run of both companies: its counts, employees and log are of their own company, and its totals are not shown.
    const { row, results, listed, log } = await read(whole, hr);
    expect(row).toMatchObject({ people: people(2, 1, 0, 1), employeesSelected: 4, employeesGiven: 2, employeesProcessed: 4, results: { given: 2, already: 1, failed: 1, notApplicable: 0 }, granted: null, forfeits: null });
    expect(results.totals).toBeNull();
    expect(listed.rows.map((r) => r.employmentId).sort()).toEqual(mine);
    expect(new Set(log.map((l) => l.Employee))).not.toContain('Fictional Chitra');
    expect((await leaveGenerationRunEmployees(hr, { runId: whole, search: 'chitra' }))!.total.count).toBe(0);
    expect((await leaveGenerationRunAdded(hr, { runId: whole })).rows.map((r) => r.employmentId).sort()).toEqual([aina, emir].sort());
    // The administrator of the other company is Aina and manages Emir, so row security shows both; the run's list leaves them out.
    expect(await leaveGenerationRunAdded(manager, { runId: whole })).toEqual({ rows: [], next: null, total: { count: 0, capped: false } });
    expect((await read(whole, manager)).row.people).toEqual(people(0, 0, 1, 0));
    expect((await read(whole)).row.people!.total).toBe(all.length);
  }, 240_000);
});

describe('runs made before the counts were kept', () => {
  it('Selected and New are what the run stored, and the other three are not worked out afterwards', async () => {
    const { sick, aina, badrul, chitra } = await w.mixed();
    const [old] = await owner.db.insert(schema.leaveGenerationRun).values({
      tenantId: b.tenantId, actorUserId: b.adminUserId, leaveYear: 2025, targetMode: 'criteria', leaveTypeIds: [sick], employeesSelected: 4, employeesPassed: 2, employeesFailed: 1, granted: 1,
    }).returning({ id: schema.leaveGenerationRun.id });
    await owner.db.insert(schema.leaveGenerationRunItem).values(([[aina, 'granted', '14'], [badrul, 'already_open', '0'], [chitra, 'no_entitlement', '0']] as const).map(([employmentId, outcome, days]) => (
      { tenantId: b.tenantId, runId: old.id, employmentId, leaveTypeId: sick, outcome, days })));
    const [row] = (await listLeaveGenerationRunsPage(w.ctx, {})).rows.filter((r) => r.id === old.id);
    expect(row).toMatchObject({ people: null, employeesSelected: 4, employeesGiven: 1, employeesProcessed: 3, employeesNotIncluded: 1 });
    expect(await leaveGenerationRunEmployees(w.ctx, { runId: old.id })).toBeNull();
    // Its panel still names who was not granted.
    expect((await leaveGenerationRunResults(w.ctx, { runId: old.id, listed: true }))!.employees.map((e) => e.name)).toEqual(['Fictional Chitra']);
    const { content } = await leaveGenerationRunCsv(w.ctx, { runId: old.id });
    expect(content.split('\n')[1].endsWith('"","","4","1","Not recorded","Not recorded","Not recorded","","Not recorded","Not recorded","Not recorded"')).toBe(true);
    // Somebody else's old run cannot be divided by company, so an administrator of one company is not given its counts.
    const [theirs] = (await listLeaveGenerationRunsPage(await w.hrOf(b.companyId), {})).rows.filter((r) => r.id === old.id);
    expect(theirs).toMatchObject({ people: null, employeesSelected: null, employeesGiven: null, employeesProcessed: null });
  }, 240_000);

  it('nobody but HR reads any of it', async () => {
    const { sick } = await w.mixed();
    const [run] = await runs();
    const member = { ...adminCtx(b), roles: ['employee' as const], userId: await createAppUser(b.tenantId, null, 'employee'), grants: [{ role: 'employee' as const, companyId: null }] };
    await expect(leaveGenerationRunEmployees(member, { runId: run.id })).rejects.toThrow('Only an HR administrator');
    await expect(leaveGenerationSelectionPage(member, { request: everyone() })).rejects.toThrow('Only an HR administrator');
    const other = await owner.db.select({ id: schema.leaveGenerationRunItem.id }).from(schema.leaveGenerationRunItem).where(and(eq(schema.leaveGenerationRunItem.runId, run.id), eq(schema.leaveGenerationRunItem.leaveTypeId, sick)));
    expect(other.length).toBeGreaterThan(0);
    expect(GENERATION_PERSON_STATUSES).toHaveLength(4);
  }, 240_000);
});
