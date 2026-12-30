/**
 * Board dea9ee30 with 7ee0135e / 52307561: THE SCHEDULER AND A LEAVE BENEFIT DATE. An employee whose year is counted from two
 * entitlement tables gets the same ledger rows from the scheduler as from Generate Entitlement on that day, for leave given up
 * front, by the month and by the day. "Today" is 01-Dec-2026; Job Grade JG1 gives 14 days a year, JG2 gives 18 and is held since
 * 01-Jul-2026. Fictional people only.
 */
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';

vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => (at ? real.todayInKualaLumpur(at) : '2026-12-01') };
});

import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { runLeaveGeneration } from '../core/leave-generation';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { dates, FIXTURE_TODAY, hire, promoted, seedWorld, tick } from './helpers/leave-benefit-date-fixture';
import { scheduleWorld } from './helpers/leave-schedule-world';

beforeAll(migrateTestDb);
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

async function scene(method: string) {
  await resetDb();
  vi.setSystemTime(new Date(`${FIXTURE_TODAY}T09:00:00+08:00`));
  const w = await seedWorld();
  await owner.db.update(schema.leaveType).set({ accrualMethod: method }).where(eq(schema.leaveType.id, w.b.annualLeaveTypeId));
  for (const [code, benefitOn] of [['NO-DATE', null], ['BEFORE', '2026-04-01'], ['AFTER', '2026-10-01'], ['AHEAD', '2030-01-01']] as const) {
    const id = await promoted(w, code);
    if (benefitOn) {
      await tick(w, id, benefitOn);
      expect(await dates(id)).toEqual([[benefitOn, null]]);
    }
  }
  await hire(w, 'JOINER', { hiredOn: '2026-09-14' });
  const scheduler = scheduleWorld(w.b);
  expect(await scheduler.ledger(), 'nothing given yet').toEqual([]);
  return { w, scheduler, annual: w.b.annualLeaveTypeId };
}

it.each([
  // [earning method, what the date after the promotion gives by today]
  ['grant_on_hire_prorated', 15],
  ['earned_monthly', 15],
  ['earned_daily', null],
] as const)('%s: the same rows as Generate Entitlement', async (method, after) => {
  const byHand = await scene(method);
  await byHand.scheduler.on(FIXTURE_TODAY, () => runLeaveGeneration(byHand.w.ctx, { year: 2026, targetMode: 'criteria', criteria: {}, leaveTypeIds: [byHand.annual] }));
  const expected = await byHand.scheduler.ledger();
  expect(expected.length, 'non-vacuous: everybody got something').toBeGreaterThanOrEqual(5);
  if (after !== null) {
    expect(expected.filter((r) => r.startsWith('Fictional AFTER |')).reduce((sum, r) => sum + Number(r.split(' | ')[4]), 0)).toBe(after);
  }

  const { scheduler, annual } = await scene(method);
  await scheduler.schedule(annual, '2026-11-30T09:00');
  const { runs } = await scheduler.look(`${FIXTURE_TODAY}T00:05`);
  expect(runs.map((r) => [r.status, r.added, r.failed])).toEqual([['completed', 4, 0], ['completed', 1, 0]]);
  expect(await scheduler.ledger()).toEqual(expected);
}, 180_000);
