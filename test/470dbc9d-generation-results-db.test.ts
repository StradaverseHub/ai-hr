/**
 * Board 470dbc9d — SUCCESSFUL, FAILED OR NOT APPLICABLE, AND WHOM TO PUT RIGHT. On a real database.
 *
 *  - What a stored line came to is one rule: the statement that counts and lists says of every line what the code says of it.
 *  - An employee is counted once and a failure wins; the counts add up to everybody the run was for, and are the same in the History
 *    Log, View Results, the list of failed employees and the Download Log.
 *  - Everybody failing: the run is recorded, nobody is given a day, and each has their own reason.
 *  - The list of failed employees by reason, by name, searched and turned a page at a time by the server.
 *  - "Generate Again for Failed Employees" takes the ones another run can put right, from the run itself.
 *  - An administrator of one company reads, and takes again, the employees of that company.
 *  - A run made before the reasons were kept says what it knew, and one made before its employees were kept is not guessed at.
 *  - A run that was going when this version was installed is finished with what the earlier worker had worked out.
 *  - A No Balance leave type, paid or unpaid, has nothing due and nothing to put right.
 * Every name is invented.
 */
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { leaveGenerationJobHandler } from '../core/leave-cohort-worker';
import { createLeaveGenerationJob } from '../core/leave-cohort-job';
import { decideLeave, requestLeave } from '../core/leave';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { leaveGenerationRunCsv, leaveGenerationRunResults, listLeaveGenerationRunsPage, type LeaveGenerationRequest } from '../core/leave-generation';
import { leaveGenerationRunAgain, leaveGenerationRunFailed, type LeaveGenerationFailedPage } from '../core/leave-generation-failed';
import { storedVerdictSql } from '../core/leave-generation-people';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { storedVerdict } from '../lib/leave-generation-people';
import { NOT_INCLUDED_REASONS } from '../lib/leave-generation-results';
import { GENERATION_NOT_GRANTED_REASONS, GENERATION_REASON_DETAILS, readReasonDetail, resultsTotal } from '../lib/leave-generation-status';
import { closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { generationPeopleWorld, type GenerationPeopleWorld } from './helpers/generation-people-world';
import { NOW, TODAY, everyone } from './helpers/until-month-world';

let b: Base;
let w: GenerationPeopleWorld;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = generationPeopleWorld(b);
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

const HOW = ['at once', 'in the background'] as const;

/**
 * Care Leave has a table for three of four companies: 14 days; from year 5 of service on, as only a table stored by other means than the
 * editor can be (`validateServiceBands` asks for a tier from year 0); and 0 days. Badrul has his days already,
 * and Dayang's record was corrected. Bare Leave has no table at all.
 */
async function world() {
  const care = await w.addType('FICT_CARE', 'Care Leave');
  const bare = await w.addType('FICT_BARE', 'Bare Leave');
  const [later, zero, none] = [await w.secondCompany(), await w.secondCompany(), await w.secondCompany()];
  const from = { leaveTypeId: care, validFrom: '2020-01-01' };
  await seedEntitlement(w.ctx, { ...from, annualDays: 14, companyId: b.companyId, name: 'Office' });
  const service = await seedEntitlement(w.ctx, { ...from, annualDays: 20, companyId: later.id, name: 'Long Service' });
  await owner.db.update(schema.entitlementTemplate).set({ serviceBands: [{ fromYears: 5, toYears: null, days: 20 }] }).where(eq(schema.entitlementTemplate.id, service.id));
  const zeroDays = await seedEntitlement(w.ctx, { ...from, annualDays: 0, companyId: zero.id, name: 'Zero Days' });
  const badrul = await w.hire('Fictional Badrul');
  await w.by['at once'](everyone(undefined, { leaveTypeIds: [care] }));
  const aina = await w.hire('Fictional Aina');
  const dayang = await w.hire('Fictional Dayang');
  const chitra = await later.hire('Fictional Chitra');
  const emir = await zero.hire('Fictional Emir');
  const farid = await none.hire('Fictional Farid');
  await w.correct(dayang);
  return { care, bare, later, zero, none, service, zeroDays, aina, badrul, chitra, dayang, emir, farid };
}
const failedOf = async (runId: string, p: Omit<Parameters<typeof leaveGenerationRunFailed>[1], 'runId'> = {}, ctx: SessionContext = w.ctx) => (await leaveGenerationRunFailed(ctx, { runId, ...p }))!;
const short = (page: LeaveGenerationFailedPage) => page.rows.map((r) => [r.name.replace('Fictional ', ''), r.leaveTypeName, r.reason]);

/** The counts of one run wherever they are read, and that they agree. */
async function counts(runId: string, ctx: SessionContext = w.ctx) {
  const row = (await listLeaveGenerationRunsPage(ctx, {})).rows.find((r) => r.id === runId)!;
  const view = (await leaveGenerationRunResults(ctx, { runId, listed: true }))!;
  expect(view.results).toEqual(row.results);
  const failed = await failedOf(runId, {}, ctx);
  expect(failed.employees).toBe(row.results?.failed ?? 0);
  expect(new Set(failed.rows.map((r) => r.employmentId)).size).toBe(failed.employees);
  if (row.results) {
    expect(resultsTotal(row.results)).toBe(row.people!.total);
    const { content } = await leaveGenerationRunCsv(ctx, { runId });
    const [head, ...lines] = content.trimEnd().split('\n').map((line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]));
    for (const line of lines) {
      expect(['Successful', 'Failed', 'Not Applicable'].map((name) => line[head.indexOf(name)])).toEqual([row.results.given + row.results.already, row.results.failed, row.results.notApplicable].map(String));
    }
  }
  return { row, results: row.results, failed };
}

describe('what a stored line came to', () => {
  it('is the same in the statements as in the code, for every outcome, days, failure and detail there can be', async () => {
    const outcomes = [...new Set(['granted', 'already_open', ...GENERATION_NOT_GRANTED_REASONS, 'no_band', ...NOT_INCLUDED_REASONS, 'failed', 'of_a_later_version'])];
    const lines = outcomes.flatMap((outcome) => [0, 12].flatMap((days) => [null, 0, 1.5].flatMap((earnedDays) => [null, 'timeout', 'information_correction', 'of_a_later_version'].flatMap((failure) =>
      [null, ...GENERATION_REASON_DETAILS.map((kind) => ({ kind, on: '2026-01-01' })), { kind: 'of_a_later_version', on: '2026-01-01' }].map((detail) => ({ outcome, days, earnedDays, failure, detail }))))));
    const rows = await owner.db.execute<{ code: string }>(sql`select ${storedVerdictSql} as code from (
      select n, x ->> 'outcome' as outcome, (x ->> 'days')::numeric as days, (x ->> 'earnedDays')::numeric as earned_days, x ->> 'failure' as failure_reason, nullif(x -> 'detail', 'null'::jsonb) as reason_detail
      from jsonb_array_elements(${JSON.stringify(lines)}::text::jsonb) with ordinality as a(x, n)) i order by i.n`);
    const said = lines.map((line) => {
      const code = storedVerdict(line);
      return code === 'no_entitlement' ? (readReasonDetail(line.detail)?.kind ?? code) : code;
    });
    expect([...rows].map((r) => r.code)).toEqual(said);
    expect(new Set(said).size).toBeGreaterThan(20);
  });
});

describe.each(HOW)('a run made %s', (how) => {
  it('counts everybody once, a failure first, and names each reason with what stands behind it', async () => {
    const id = await world();
    const request = everyone(undefined, { leaveTypeIds: [id.care] });
    const one = await counts(await w.by[how](request));
    expect(one.results).toEqual({ given: 1, already: 1, failed: 4, notApplicable: 0 });
    expect(one.failed.rows.map(({ name, reason, detail, leaveTypeId }) => ({ name, reason, detail, leaveTypeId }))).toEqual([
      { name: 'Fictional Farid', reason: 'no_table', detail: { kind: 'no_table', on: '2026-01-01' }, leaveTypeId: id.care },
      { name: 'Fictional Chitra', reason: 'no_tier', detail: { kind: 'no_tier', on: '2026-01-01', tableId: id.service.lineageId, tableName: 'Long Service', years: 2, fromYears: 5 }, leaveTypeId: id.care },
      { name: 'Fictional Emir', reason: 'zero_days', detail: { kind: 'zero_days', on: '2026-01-01', tableId: id.zeroDays.lineageId, tableName: 'Zero Days', years: 2 }, leaveTypeId: id.care },
      { name: 'Fictional Dayang', reason: 'information_correction', detail: null, leaveTypeId: null },
    ]);
    expect(one.failed).toMatchObject({ next: null, total: { count: 4 }, again: 3, reasons: ['no_table', 'no_tier', 'zero_days', 'information_correction'].map((reason) => ({ reason, employees: 1 })) });

    // A second leave type without any table fails for everybody who asked for it, and somebody is still one employee.
    const two = await counts(await w.by[how]({ ...request, leaveTypeIds: [id.care, id.bare] }));
    expect(two.results).toEqual({ given: 0, already: 0, failed: 6, notApplicable: 0 });
    expect(short(two.failed)).toEqual([
      ['Farid', 'Care Leave', 'no_table'],
      ...['Aina', 'Badrul', 'Chitra', 'Emir', 'Farid'].map((name) => [name, 'Bare Leave', 'no_tables']),
      ['Chitra', 'Care Leave', 'no_tier'], ['Emir', 'Care Leave', 'zero_days'], ['Dayang', null, 'information_correction'],
    ]);
    expect(two.failed.reasons[1]).toEqual({ reason: 'no_tables', employees: 5 });

    // Alone, too: the engine looks at none of the leave types HR chose, and the run says so for everybody it took.
    const before = await w.ledger();
    const alone = await counts(await w.by[how]({ ...request, leaveTypeIds: [id.bare] }));
    expect(alone.row).toMatchObject({ status: 'completed', failureReason: null, employeesSelected: 6, granted: 0 });
    expect(alone.results).toEqual({ given: 0, already: 0, failed: 6, notApplicable: 0 });
    expect(alone.failed.rows.map(({ reason, detail, leaveTypeId }) => ({ reason, detail, leaveTypeId }))).toEqual([
      ...Array.from({ length: 5 }, () => ({ reason: 'no_tables', detail: { kind: 'no_tables', on: '2026-01-01' }, leaveTypeId: id.bare })),
      { reason: 'information_correction', detail: null, leaveTypeId: null },
    ]);
    expect(await w.ledger()).toEqual(before);

    // With no leave type chosen the run covers every one of them: one that nobody set up is not something to correct.
    const every = await counts(await w.by[how](everyone()));
    expect(every.results).toEqual({ given: 0, already: 2, failed: 4, notApplicable: 0 });
    expect(short(every.failed)).toEqual(short(one.failed));

    // For the tables, being in none is not a failure: Farid is not in the run, and the others are counted as before.
    const tables = await counts(await w.by[how]({ year: 2026, leaveTypeIds: [id.care], targetMode: 'tables' }));
    expect(tables.results).toEqual({ given: 0, already: 2, failed: 3, notApplicable: 0 });
    expect(short(tables.failed)).toEqual(short(one.failed).slice(1));
  }, 300_000);

  it('everybody failing: the run is recorded, nobody is given a day, and each has their own reason', async () => {
    const id = await world();
    const before = await w.ledger();
    const { row, results, failed } = await counts(await w.by[how]({ year: 2026, leaveTypeIds: [id.care], targetMode: 'individual', employmentIds: [id.chitra, id.dayang, id.emir, id.farid] }));
    expect(row).toMatchObject({ status: 'completed', failureReason: null, employeesSelected: 4, granted: 0 });
    expect(results).toEqual({ given: 0, already: 0, failed: 4, notApplicable: 0 });
    expect(failed.reasons.map((r) => r.reason)).toEqual(['no_table', 'no_tier', 'zero_days', 'information_correction']);
    expect(await w.ledger()).toEqual(before);
  }, 300_000);

  it('nothing due by the dates or the rules is not a failure', async () => {
    const id = await world();
    const gone = await w.hire('Fictional Gone', '2023-01-02', '2025-06-30');
    await w.setType(id.care, { eligibility: { gender: 'female' } });
    await owner.client`update person set gender = 'male' where tenant_id = ${b.tenantId}::uuid`;
    const { results, failed } = await counts(await w.by[how]({ year: 2026, leaveTypeIds: [id.care], targetMode: 'individual', employmentIds: [id.aina, gone] }));
    expect([results, failed.rows]).toEqual([{ given: 0, already: 0, failed: 0, notApplicable: 2 }, []]);
  }, 300_000);

  it('a No Balance leave type, paid or unpaid, with a table it kept or without one: nothing is due, nothing failed, and its applications change nothing', async () => {
    const care = await w.upFront('FICT_CARE', 'Care Leave', 14);
    /** As the screen saves one: both columns say Allow Unpaid Leave (d5444f97 revision 5). */
    const noBalance = async (code: string, ticked: boolean, table: boolean) => {
      const id = await w.addType(code, `Fictional ${code}`);
      if (table) await seedEntitlement(w.ctx, { leaveTypeId: id, annualDays: 9, validFrom: '2020-01-01' });
      await w.setType(id, { entitlementType: 'none', paid: !ticked, allowUnpaidLeave: ticked, allowNegativeBalance: false });
      return id;
    };
    const [paid, unpaid] = [await noBalance('PAID_KEPT', false, true), await noBalance('UNPAID_KEPT', true, true)];
    const bare = [await noBalance('PAID_BARE', false, false), await noBalance('UNPAID_BARE', true, false)];
    const aina = await w.hire('Fictional Aina');
    const badrul = await w.hire('Fictional Badrul');
    const gone = await w.hire('Fictional Gone', '2023-01-02', '2025-06-30');

    // An approved application of each: its days are recorded as paid (0) or unpaid (3), and none comes out of a balance.
    await setLeaveApprovalPolicy(w.ctx, { companyId: b.companyId, levels: ['hr_admin'] });
    const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, aina));
    const her: SessionContext = { tenantId: b.tenantId, personId, roles: ['employee'], userId: await createAppUser(b.tenantId, personId, 'employee'), entitlements: harnessSnapshot(b.tenantId) };
    const applied = async (leaveTypeId: string, startDate: string, endDate: string) => {
      const { leaveRequestId } = await requestLeave(her, { employmentId: aina, leaveTypeId, startDate, endDate, reason: 'Fictional reason', today: TODAY });
      await decideLeave(w.ctx, { leaveRequestId, decision: 'approved' });
      const [r] = await owner.db.select({ status: schema.leaveRequest.status, unpaid: schema.leaveRequest.unpaidDays }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, leaveRequestId));
      return [r.status, r.unpaid];
    };
    expect([await applied(paid, '2026-12-07', '2026-12-09'), await applied(unpaid, '2026-12-14', '2026-12-16')]).toEqual([['approved', '0.00'], ['approved', '3.00']]);

    // Alone: nobody gets a day, nobody is to be put right, and no table is asked for.
    const before = await w.ledger();
    for (const leaveTypeIds of [[paid, unpaid, ...bare], bare, [bare[0]]]) {
      const { row, results, failed } = await counts(await w.by[how](everyone(undefined, { leaveTypeIds })));
      expect(row).toMatchObject({ status: 'completed', failureReason: null, employeesSelected: 2, granted: 0 });
      expect([results, failed.rows]).toEqual([{ given: 0, already: 0, failed: 0, notApplicable: 2 }, []]);
    }
    const lines = await owner.client`select distinct outcome, reason_detail from leave_generation_run_item where leave_type_id = any(${[paid, unpaid, ...bare]}::uuid[])`;
    expect([...lines]).toEqual([{ outcome: 'no_balance', reason_detail: null }]);
    const absent = await counts(await w.by[how]({ year: 2026, leaveTypeIds: bare, targetMode: 'individual', employmentIds: [aina, gone] }));
    expect([absent.results, absent.failed.rows]).toEqual([{ given: 0, already: 0, failed: 0, notApplicable: 2 }, []]);
    expect(await w.ledger()).toEqual(before);

    // Beside a leave type with days, by filters, by the tables and with no leave type chosen: that one decides.
    const beside = await counts(await w.by[how](everyone(undefined, { leaveTypeIds: [care, paid, unpaid, ...bare] })));
    expect([beside.results, beside.failed.rows]).toEqual([{ given: 2, already: 0, failed: 0, notApplicable: 0 }, []]);
    for (const request of [{ year: 2026, leaveTypeIds: [care, paid, unpaid, ...bare], targetMode: 'tables' as const }, everyone()]) {
      const again = await counts(await w.by[how](request));
      expect([again.results, again.failed.rows], request.targetMode).toEqual([{ given: 0, already: 2, failed: 0, notApplicable: 0 }, []]);
    }
    const after = await w.ledger();
    for (const id of [aina, badrul]) {
      expect(await w.rows(id, care)).toEqual(['14 on 2026-01-01 accrual']);
      expect(after.get(id)!.length, 'one row more, that of Care Leave').toBe((before.get(id) ?? []).length + 1);
    }
  }, 300_000);
});

describe('a run that was going when this version was installed', () => {
  it('is finished with what the earlier worker had worked out: the same days and counts, and the general reason where it kept no other', async () => {
    const id = await world();
    for (let i = 1; i <= 12; i += 1) await id.none.hire(`Fictional Worker ${String(i).padStart(2, '0')}`);
    const { id: runId } = await createLeaveGenerationJob(w.ctx, everyone(undefined, { leaveTypeIds: [id.care] }));
    // What the earlier worker stored of the batches it had done: the engine's lines, without what stands behind a reason.
    const early = new Set<string>();
    const straddling: typeof leaveGenerationJobHandler = {
      ...leaveGenerationJobHandler,
      applyStepTx: async (tx, ctx, job, step, cache) => {
        const outcome = (await leaveGenerationJobHandler.applyStepTx(tx, ctx, job, step, cache))!;
        if (step.kind !== 'open' || step.row_num! > 2) return outcome;
        const { rows, ...rest } = outcome.result as { rows: { noEntitlementReason?: unknown }[] };
        for (const employmentId of step.payload.employmentIds) early.add(employmentId);
        return { ...outcome, result: { ...rest, rows: rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'noEntitlementReason'))) } };
      },
    };
    expect(await w.finish(runId, straddling)).toBe('completed');

    const { row, results, failed } = await counts(runId);
    expect(row).toMatchObject({ status: 'completed', failureReason: null, employeesSelected: 18 });
    expect(results).toEqual({ given: 1, already: 1, failed: 16, notApplicable: 0 });
    const own = (employmentId: string) => (employmentId === id.chitra ? 'no_tier' : employmentId === id.emir ? 'zero_days' : 'no_table');
    expect(failed.rows).toHaveLength(16);
    for (const r of failed.rows) {
      const reason = r.employmentId === id.dayang ? 'information_correction' : early.has(r.employmentId) ? 'no_entitlement' : own(r.employmentId);
      expect([r.reason, r.detail?.kind ?? null], r.name).toEqual([reason, ['information_correction', 'no_entitlement'].includes(reason) ? null : reason]);
    }
    // Both kinds are there: two batches of five of the eighteen, of whom fifteen have such a reason.
    expect([early.size, failed.reasons.some((r) => r.reason === 'no_entitlement'), failed.reasons.some((r) => r.reason === 'no_table')]).toEqual([10, true, true]);
    expect([await w.rows(id.aina, id.care), await w.rows(id.badrul, id.care)]).toEqual([['14 on 2026-01-01 accrual'], ['14 on 2026-01-01 accrual']]);
  }, 300_000);
});

describe('the list of failed employees', () => {
  it('a page at a time, by reason and then by name; one reason; and by name or Employee ID', async () => {
    const id = await world();
    for (let i = 1; i <= 30; i += 1) await id.none.hire(`Fictional Worker ${String(i).padStart(2, '0')}`);
    const runId = await w.by['in the background'](everyone(undefined, { leaveTypeIds: [id.care] }));
    const walk = async (p: { reason?: string; search?: string } = {}) => {
      const seen: string[] = [];
      let after: string | null = null;
      do {
        const page: LeaveGenerationFailedPage = await failedOf(runId, { ...p, after });
        expect(page.rows.length).toBeLessThanOrEqual(25);
        expect([page.employees, page.again, page.reasons.length], 'the figures of the run do not follow the page').toEqual([34, 33, 4]);
        seen.push(...short(page).map(([name]) => String(name)));
        expect(page.total).toEqual({ count: page.next || after ? page.total.count : seen.length, capped: false });
        after = page.next;
      } while (after);
      return seen;
    };
    const workers = Array.from({ length: 30 }, (_, i) => `Worker ${String(i + 1).padStart(2, '0')}`);
    expect(await walk()).toEqual(['Farid', ...workers, 'Chitra', 'Emir', 'Dayang']);
    expect((await failedOf(runId)).rows).toHaveLength(25);
    expect(await walk({ reason: 'no_table' })).toEqual(['Farid', ...workers]);
    expect(await walk({ reason: 'zero_days' })).toEqual(['Emir']);
    expect(await walk({ search: 'worker 1' })).toEqual(workers.slice(9, 19));
    expect(await walk({ search: 'worker', reason: 'zero_days' })).toEqual([]);
    await owner.db.update(schema.employment).set({ employeeCode: 'FX-900' }).where(eq(schema.employment.id, id.emir));
    expect(await walk({ search: 'fx-900' })).toEqual(['Emir']);
    // A reason nobody has finds nobody; one that does not exist, or a place this run does not have, is as if none was asked for.
    expect(await walk({ reason: 'engine_error' })).toEqual([]);
    expect(await walk({ reason: 'nonsense' })).toHaveLength(34);
    expect((await failedOf(runId, { after: 'nonsense' })).rows).toHaveLength(25);
    for (const unknown of ['nonsense', '00000000-0000-4000-8000-000000000000']) {
      expect([await leaveGenerationRunFailed(w.ctx, { runId: unknown }), await leaveGenerationRunAgain(w.ctx, { runId: unknown })]).toEqual([null, null]);
    }
  }, 300_000);

  it('generating again: the employees another run can put right, with the choices of the run; then only who still fails', async () => {
    const id = await world();
    const request: LeaveGenerationRequest = { year: 2026, leaveTypeIds: [id.care], targetMode: 'criteria', criteria: {} };
    const runId = await w.by['at once'](request);
    const again = (await leaveGenerationRunAgain(w.ctx, { runId }))!;
    expect(again).toMatchObject({ runId, year: 2026, untilMonth: null, leaveTypeIds: [id.care] });
    // Dayang's days are added in Leave Adjustments: another run leaves her out again, so she is not taken.
    expect(again.employees.map((e) => e.id)).toEqual([id.chitra, id.emir, id.farid]);

    // HR has put Farid in a table since the start of the year; the other two stay as they were.
    await seedEntitlement(w.ctx, { leaveTypeId: id.care, annualDays: 9, validFrom: '2020-01-01', companyId: id.none.id, name: 'New table' });
    const before = await w.ledger();
    const next = await counts(await w.by['at once']({ year: again.year, leaveTypeIds: again.leaveTypeIds, targetMode: 'individual', employmentIds: again.employees.map((e) => e.id) }));
    expect(next.results).toEqual({ given: 1, already: 0, failed: 2, notApplicable: 0 });
    expect(await w.rows(id.farid, id.care)).toEqual(['9 on 2026-01-01 accrual']);
    const after = await w.ledger();
    for (const other of [id.aina, id.badrul, id.chitra, id.dayang, id.emir]) expect(after.get(other)).toEqual(before.get(other));
    // The first run still says what it said.
    expect((await counts(runId)).results!.failed).toBe(4);
  }, 300_000);

  it('a run until a month opens the form with that month; an automatic run, and one nobody failed in, open nothing', async () => {
    await w.monthlyAnnual(12);
    const id = await world();
    const run = await w.by['at once'](everyone(9, { leaveTypeIds: [w.annual, id.care] }));
    expect(await leaveGenerationRunAgain(w.ctx, { runId: run })).toMatchObject({ untilMonth: 9, leaveTypeIds: [w.annual, id.care] });
    const fine = await w.by['at once']({ year: 2026, leaveTypeIds: [id.care], targetMode: 'individual', employmentIds: [id.badrul] });
    expect([(await failedOf(fine)).rows, await leaveGenerationRunAgain(w.ctx, { runId: fine })]).toEqual([[], null]);
    await owner.client`update leave_generation_run set execution_type = 'scheduler', slot_at = now(), employee_group = 'existing' where id = ${run}::uuid`;
    expect([(await failedOf(run)).again, await leaveGenerationRunAgain(w.ctx, { runId: run })]).toEqual([0, null]);
  }, 300_000);

  it('an administrator of one company: their own employees, in the counts, in the list and in what is taken again', async () => {
    const id = await world();
    const runId = await w.by['at once'](everyone(undefined, { leaveTypeIds: [id.care] }));
    for (const [companyId, results, names] of [
      [id.none.id, { given: 0, already: 0, failed: 1, notApplicable: 0 }, ['Farid']],
      [b.companyId, { given: 1, already: 1, failed: 1, notApplicable: 0 }, ['Dayang']],
    ] as const) {
      const hr = await w.hrOf(companyId);
      const seen = await counts(runId, hr);
      expect([seen.results, short(seen.failed).map(([name]) => name)]).toEqual([results, names]);
      expect(((await leaveGenerationRunAgain(hr, { runId }))?.employees ?? []).map((e) => e.id)).toEqual(names[0] === 'Farid' ? [id.farid] : []);
    }
    const nobody = { ...w.ctx, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] } as unknown as SessionContext;
    await expect(leaveGenerationRunFailed(nobody, { runId })).rejects.toThrow('Only an HR administrator');
    await expect(leaveGenerationRunAgain(nobody, { runId })).rejects.toThrow('Only an HR administrator');
  }, 300_000);

  it('older runs: without the reasons the general one is said; without its employees nothing is worked out for them', async () => {
    const id = await world();
    const runId = await w.by['at once'](everyone(undefined, { leaveTypeIds: [id.care] }));
    const made = (await counts(runId)).results;
    // As fed8129b stored it: the four statuses, and neither the results nor what stands behind a reason.
    await owner.db.update(schema.leaveGenerationRunItem).set({ reasonDetail: null }).where(and(eq(schema.leaveGenerationRunItem.tenantId, b.tenantId), eq(schema.leaveGenerationRunItem.runId, runId)));
    await owner.client`update leave_generation_run set summary = summary #- '{people,results}' where id = ${runId}::uuid`;
    const older = await counts(runId);
    expect(older.results).toEqual(made);
    expect(older.failed.rows.map((r) => [r.reason, r.detail])).toEqual([...Array.from({ length: 3 }, () => ['no_entitlement', null]), ['information_correction', null]]);
    const hr = await w.hrOf(id.none.id);
    expect((await counts(runId, hr)).results).toEqual({ given: 0, already: 0, failed: 1, notApplicable: 0 });
    // As it was stored before that: who the run was for is not known, so it is not counted afterwards. A correction then refused the
    // whole run, so nobody has a line for one.
    await owner.db.delete(schema.leaveGenerationRunItem).where(and(eq(schema.leaveGenerationRunItem.runId, runId), eq(schema.leaveGenerationRunItem.employmentId, id.dayang)));
    await owner.client`update leave_generation_run set summary = summary - 'people' where id = ${runId}::uuid`;
    const oldest = await counts(runId);
    expect([oldest.results, oldest.row.people, oldest.failed.rows]).toEqual([null, null, []]);
  }, 300_000);
});
