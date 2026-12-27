/**
 * The first run of the nightly job on an installation where it was off, or whose records were imported with old dates:
 *   1. a leaver whose date has passed is closed off BEFORE the review opener looks, so no review is opened for them;
 *   2. a review is opened for a date in the last month or the next, not for older ones, which are counted and reported;
 *   3. an old date does not use up the employee's one review: renewing the contract opens the new one.
 * Fictional data only; the real script in its own process.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { createMovementEvent } from '../core/movement';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { plusDays, runNightlyJob } from './helpers/nightly-job';

const TODAY = todayInKualaLumpur();
const LAST_DAY = plusDays(TODAY, 2);
const FIRST_RUN = plusDays(TODAY, 9);

let b: Base;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); b = await seedBase(); });
afterAll(closeAll);

async function contractEnding(name: string, contractEndDate: string) {
  const { employmentId } = await hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `${randomUUID()}@first-run.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'contract', hiredOn: '2024-01-01',
  });
  await owner.db.update(schema.employment).set({ contractEndDate }).where(eq(schema.employment.id, employmentId));
  return employmentId;
}
const reviewed = async () => (await owner.db.select().from(schema.employmentReview).where(eq(schema.employmentReview.tenantId, b.tenantId)))
  .map((r) => [r.employmentId, r.endDate].join(' ')).sort();

it('opens reviews only for recent dates and never for a leaver whose date has passed', async () => {
  const upcoming = await contractEnding('Fictional Contract Ending Soon', plusDays(FIRST_RUN, 10));
  const recent = await contractEnding('Fictional Contract Just Ended', plusDays(FIRST_RUN, -20));
  const old = await contractEnding('Fictional Contract Ended Long Ago', plusDays(FIRST_RUN, -200));
  const leaver = await contractEnding('Fictional Overdue Leaver', LAST_DAY);
  await createMovementEvent(adminCtx(b), { employmentId: leaver, kind: 'termination', effectiveDate: LAST_DAY, endDate: LAST_DAY, terminationReasonCode: 'redundancy' });

  const first = await runNightlyJob(FIRST_RUN);
  expect(first.code, first.out).toBe(0);
  expect(first.result).toMatchObject({ movementsApplied: 1, opened: 2, reviewsEndedEarlier: 1 });
  expect(first.out).toContain('1 not opened, their end date passed more than a month ago');
  const expected = [[upcoming, plusDays(FIRST_RUN, 10)].join(' '), [recent, plusDays(FIRST_RUN, -20)].join(' ')].sort();
  expect(await reviewed()).toEqual(expected);

  // HR renews the old contract: the next night opens its review, because the old date never used it up.
  await owner.db.update(schema.employment).set({ contractEndDate: plusDays(FIRST_RUN, 15) }).where(eq(schema.employment.id, old));
  const second = await runNightlyJob(plusDays(FIRST_RUN, 1));
  expect(second.code, second.out).toBe(0);
  expect(second.result).toMatchObject({ movementsApplied: 0, opened: 1, reviewsEndedEarlier: 0 });
  expect(await reviewed()).toEqual([...expected, [old, plusDays(FIRST_RUN, 15)].join(' ')].sort());
}, 240_000);
