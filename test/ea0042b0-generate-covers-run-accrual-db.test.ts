/**
 * Board ea0042b0: GENERATE ENTITLEMENT ADDS WHAT RUN ACCRUAL ADDED, on a real database (16 November 2026).
 *
 * The page Run Earned Accrual is removed because Generate Entitlement does its work. This is the proof, and it stays: the run that page
 * started is still made, by the timer and by a run queued before the release.
 *
 *  - For Monthly and for Daily Accrual, with a table from an eligibility rule and with the leave type's only table, the same employees
 *    start from the same balances in databases built the same way. What the page's button left on the ledger is what Generate
 *    Entitlement leaves, row for row, through the background worker and at once: who joined this year, who joined earlier, who left
 *    this year, who holds some of the days already, and last year's days above the carry forward limit.
 *  - After either of them the other one adds nothing.
 *  - A past year whose next year has not started: the same.
 * All names are invented; no figure depends on the day the test runs.
 */
import { and, eq, gt } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { asOfForLeaveYear } from '../core/leave';
import { createEarnedAccrualJob } from '../core/leave-cohort-job';
import { earnedAccrualJobHandler } from '../core/leave-cohort-worker';
import * as schema from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { generationPeopleWorld, type GenerationPeopleWorld } from './helpers/generation-people-world';
import { NOW, TODAY, everyone } from './helpers/until-month-world';

let b: Base;
let w: GenerationPeopleWorld;
beforeAll(migrateTestDb);
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

const METHODS = [['Monthly Accrual', 'earned_monthly', 12], ['Daily Accrual', 'earned_daily', 36.5]] as const;
const TABLES = ['rule', 'sole table'] as const;
type Scene = { method: (typeof METHODS)[number][1]; days: number; table: (typeof TABLES)[number]; balances: boolean };

/** Everybody a run can meet, in a new database. The same each time. */
async function scene({ method, days, table, balances }: Scene) {
  await resetDb();
  b = await seedBase();
  w = generationPeopleWorld(b);
  vi.setSystemTime(NOW);
  await w.monthlyAnnual(days, { accrualMethod: method, carryForwardMax: '5' }, table);
  const old = await w.hire('Fictional Old Hand', '2020-03-04');
  const badrul = await w.hire('Fictional Badrul', '2023-01-02');
  await w.hire('Fictional Chitra', '2025-05-20');
  await w.hire('Fictional May Joiner', '2026-05-14');
  await w.hire('Fictional New This Month', '2026-11-10');
  await w.hire('Fictional Leaver', '2021-07-15', '2026-08-20');
  await w.hire('Fictional Left Last Year', '2021-07-15', '2025-08-20');
  if (!balances) return;
  const row = (employmentId: string, entryType: 'accrual' | 'debit', amount: string, effectiveOn: string) => ({ tenantId: b.tenantId, employmentId, leaveTypeId: w.annual, entryType, days: amount, effectiveOn });
  await owner.db.insert(schema.leaveLedger).values([
    row(old, 'accrual', '9.00', '2025-12-31'), row(old, 'debit', '-1.50', '2026-04-07'),
    row(badrul, 'accrual', '3.50', '2025-12-31'), row(badrul, 'accrual', '2.00', '2026-03-01'),
  ]);
}

/** Every ledger row, in words that are the same in another database. */
const ledger = async () => (await owner.client<{ line: string }[]>`select concat_ws(' | ', p.full_name, t.code, l.entry_type, l.days, l.effective_on, coalesce(l.reason, '-'), coalesce(l.source_request_id::text, '-'), coalesce(l.stage_id::text, '-')) as line
  from leave_ledger l join employment e on e.id = l.employment_id join person p on p.id = e.person_id join leave_type t on t.id = l.leave_type_id where l.tenant_id = ${b.tenantId}::uuid`).map((r) => r.line).sort();
const of = (rows: readonly string[], name: string) => rows.filter((r) => r.startsWith(`Fictional ${name} `)).map((r) => { const [, , type, days, on] = r.split(' | '); return `${Number(days)} on ${on} ${type}`; });

/** What the button of the page did: its job, for the year the page sent, and the worker that ran it. */
async function runAccrual(year: number) {
  const { id } = await createEarnedAccrualJob(w.ctx, { asOf: asOfForLeaveYear(year, TODAY), companyIds: [], gradeIds: [], leaveTypeIds: [w.annual] });
  expect(await w.finish(id, earnedAccrualJobHandler as never)).toBe('completed');
}
const generateEntitlement = (how: 'in the background' | 'at once', year: number) => w.by[how](everyone(undefined, { year, leaveTypeIds: [w.annual] }));

const CASES = METHODS.flatMap(([name, method, days]) => TABLES.map((table) => [name, table, { method, days, table }] as const));

describe('the same employees, leave type and day', () => {
  it.each(CASES)('%s, %s: the same rows, and the other one adds nothing afterwards', async (_name, _table, setup) => {
    await scene({ ...setup, balances: true });
    const before = await ledger();
    await runAccrual(2026);
    const byThePage = await ledger();

    // Not an empty comparison: both groups got days, and last year was cut to its limit.
    expect(byThePage.length).toBeGreaterThan(before.length);
    if (setup.method === 'earned_daily') {
      // 36.5 days a year are 0.1 a day: 320 days to 16 November, 187 from 14 May, 7 from 10 November.
      expect(of(byThePage, 'Old Hand')).toEqual(expect.arrayContaining(['32 on 2026-11-16 accrual', '-4 on 2026-01-01 adjustment']));
      expect(of(byThePage, 'May Joiner')).toEqual(['18.7 on 2026-11-16 accrual']);
      expect(of(byThePage, 'New This Month')).toEqual(['0.7 on 2026-11-16 accrual']);
    } else {
      expect(of(byThePage, 'Old Hand')).toEqual(expect.arrayContaining(['11 on 2026-11-16 accrual', '-4 on 2026-01-01 adjustment']));
      expect(of(byThePage, 'Badrul')).toEqual(expect.arrayContaining(['9 on 2026-11-16 accrual']));
      expect(of(byThePage, 'May Joiner')).toHaveLength(1);
    }
    expect(of(byThePage, 'Left Last Year')).toEqual([]);

    // Generate Entitlement adds nothing to what the page left.
    await generateEntitlement('in the background', 2026);
    expect(await ledger()).toEqual(byThePage);

    for (const how of ['in the background', 'at once'] as const) {
      await scene({ ...setup, balances: true });
      expect(await ledger(), 'the same start').toEqual(before);
      await generateEntitlement(how, 2026);
      expect(await ledger(), how).toEqual(byThePage);
    }
    // And the run of the page adds nothing to what Generate Entitlement left.
    await runAccrual(2026);
    expect(await ledger()).toEqual(byThePage);
  }, 300_000);

  it.each(CASES)('%s, %s: a past year whose next year has not started is the same too', async (_name, _table, setup) => {
    await scene({ ...setup, balances: false });
    await runAccrual(2025);
    const byThePage = await ledger();
    expect(of(byThePage, 'Old Hand')).toEqual([`${setup.days} on 2025-12-31 accrual`]);
    expect(of(byThePage, 'Chitra')).toHaveLength(1);
    expect(of(byThePage, 'May Joiner')).toEqual([]);

    await scene({ ...setup, balances: false });
    await generateEntitlement('in the background', 2025);
    expect(await ledger()).toEqual(byThePage);
    expect(await owner.db.select({ id: schema.leaveLedger.id }).from(schema.leaveLedger).where(and(eq(schema.leaveLedger.tenantId, b.tenantId), gt(schema.leaveLedger.effectiveOn, '2025-12-31')))).toEqual([]);
  }, 300_000);
});
