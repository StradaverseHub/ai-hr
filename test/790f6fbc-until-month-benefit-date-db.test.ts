/**
 * Board 790f6fbc with 7ee0135e / 52307561: GENERATE ENTITLEMENT UNTIL A MONTH for an employee with a leave benefit date, whose
 * days come from two entitlement tables (or, with a date that changes nothing, from one).
 *
 * A month is only another as-at date for the one accrual, so each figure is the one that date's rule gives, preview and run alike,
 * and the automatic run and the recalculation after it find nothing to correct. "Today" is 01-Dec-2026. Every figure is worked out
 * by hand: Job Grade JG1 gives 14 days a year, JG2 gives 18 and is held since 01-Jul-2026. Fictional people only.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => (at ? real.todayInKualaLumpur(at) : '2026-12-01') };
});

import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { accrueEarnedLeave, reprojectEntitlementForEmployment } from '../core/leave';
import { previewLeaveGeneration, runLeaveGeneration } from '../core/leave-generation';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { FIXTURE_TODAY, dates, entries, ledger, promoted, seedWorld, tick, type World } from './helpers/leave-benefit-date-fixture';

let w: World;
let annual: string;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
  annual = w.b.annualLeaveTypeId;
  await owner.db.update(schema.leaveType).set({ accrualMethod: 'earned_monthly' }).where(eq(schema.leaveType.id, annual));
});
afterAll(closeAll);

it.each([
  // [leave benefit date, earned by September, by November, by today]
  ['no date', null, 13.5, 16.5, 18],
  ['a date before the leave year, which changes nothing', '2015-01-01', 13.5, 16.5, 18],
  // January to March at 14 (3.50), then 1.50 a month.
  ['a date before the Job Grade started', '2026-04-01', 12.5, 15.5, 17],
  // January to September at 14 (10.50), then 1.50 a month.
  ['a date after it', '2026-10-01', 10.5, 13.5, 15],
  // The whole year at 14.
  ['a date years ahead', '2030-01-01', 10.5, 12.83, 14],
] as const)('%s', async (_what, benefitOn, september, november, today) => {
  const id = await promoted(w, 'UNTIL-MONTH');
  if (benefitOn) {
    await tick(w, id, benefitOn);
    expect(await dates(id)).toEqual([[benefitOn, null]]);
  }
  expect(await ledger(id), 'nothing given yet').toEqual([]);
  const until = (untilMonth?: number) => ({ year: 2026, targetMode: 'individual' as const, employmentIds: [id], ...(untilMonth ? { untilMonth } : {}) });
  const given: (readonly [string, number, string])[] = [];
  let held = 0;
  for (const [month, figure, on] of [[9, september, '2026-09-30'], [9, september, ''], [11, november, '2026-11-30'], [9, september, '']] as const) {
    const adds = Math.max(0, Math.round((figure - held) * 100) / 100);
    const shown = (await previewLeaveGeneration(w.ctx, until(month))).lines.find((l) => l.leaveTypeId === annual)!;
    expect(shown.summary, `until month ${month}`).toMatchObject({ untilMonth: month, earnedToDate: figure, existing: held, additional: adds });
    // The figure of the table in force today, before the leave benefit date is applied: the screen says that one was.
    expect(shown.summary!.working).toMatchObject({ annualDays: 18, periods: month, beforeLimits: month * 1.5 });
    await runLeaveGeneration(w.ctx, until(month));
    if (adds > 0) given.push(['accrual', adds, on]);
    held = Math.round((held + adds) * 100) / 100;
    expect(await entries(id, annual), `after month ${month}`).toEqual(given);
  }
  expect(given).toHaveLength(2);
  // The automatic run adds the rest of the year so far, and nothing after it finds anything to correct.
  await accrueEarnedLeave(w.ctx, { asOf: FIXTURE_TODAY });
  const last = Math.round((today - held) * 100) / 100;
  expect(await entries(id, annual)).toEqual([...given, ['accrual', last, FIXTURE_TODAY]]);
  const all = await ledger(id);
  await runLeaveGeneration(w.ctx, until());
  await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'employment_changed' });
  expect(await ledger(id)).toEqual(all);
});
