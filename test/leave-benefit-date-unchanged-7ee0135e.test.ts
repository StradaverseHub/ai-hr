/**
 * 7ee0135e revision 3, stage 1 — NOBODY WITHOUT A COUNTING DATE IS AFFECTED, for every earning method.
 *
 * The figures of every method as they were before this item stay pinned by test/leave-earning-golden-2e1666ba.test.ts, which this
 * item does not change. Here the new parts are switched on around an employee who has no date of their own:
 *   NEVER   never had one;
 *   ENDED   had one that ended;
 *   OTHER   has a live row for a Job Grade they are not in, as a writer nobody thought of would leave it;
 *   TICKED  has a live date that counts, in the same batch as the three.
 * The first three get the same entries, on the same days, from every engine and the same figures from every reader; only TICKED
 * differs. The expected days are written out. Fictional people only.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const clock = vi.hoisted(() => ({ today: '2026-12-01' }));
vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => (at ? real.todayInKualaLumpur(at) : clock.today) };
});

import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import '../core/movement';
import { accrueEarnedLeave, openLeaveYear, reprojectEntitlementForEmployment } from '../core/leave';
import { leaveBalancesTx, leaveEntitlementBreakdown } from '../core/read';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { BENEFIT_ON, PROMOTED, entries, promoted, seedWorld, type World } from './helpers/leave-benefit-date-fixture';

let w: World;
let annual: string;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); clock.today = '2026-12-01'; w = await seedWorld(); annual = w.b.annualLeaveTypeId; });
afterAll(closeAll);

const row = (employmentId: string, p: { gradeId?: string; ended?: boolean }) => owner.db.insert(schema.employmentLeaveBenefitDate).values({
  tenantId: w.b.tenantId, employmentId, gradeId: p.gradeId ?? w.jg2, keptGradeId: w.jg1, gradeStartedOn: PROMOTED, benefitOn: BENEFIT_ON,
  ...(p.ended ? { endedAt: new Date('2026-11-01T00:00:00Z'), endedKind: 'unticked' as const } : {}),
});
/** What every reader of the balance says, without the ids that differ between people. */
const read = async (id: string) => {
  const [balance] = (await withTenant(w.ctx, (tx) => leaveBalancesTx(tx, w.ctx, id, 'en'))).filter((entry) => entry.leaveTypeId === annual);
  const breakdown = await leaveEntitlementBreakdown(w.ctx, id, annual, clock.today, 'en', { derivation: true });
  expect(breakdown).not.toBeNull();
  // The reader breaks a tie between two entries of one day by their random id; put those in an order that people share.
  breakdown!.transactions.sort((x, y) => x.effectiveOn.localeCompare(y.effectiveOn) || x.entryType.localeCompare(y.entryType) || x.days - y.days);
  return JSON.parse(JSON.stringify({ balance, breakdown }, (key, value) => (key === 'employmentId' ? undefined : value)).replaceAll(id, 'employee'));
};

describe('no counting date: the same entries and the same figures, whoever shares the batch', () => {
  // [method, days given to an ordinary employee by 31-Dec-2026, and to TICKED]
  const cases = [
    [null, 18, 15],
    ['none', 18, 15],
    ['grant_on_hire_prorated', 18, 15],
    ['earned_monthly', 18, 15],
    ['earned_quarterly', 18, 15],
    ['earned_daily', 18, 15.01],
    ['earned_yearly', 18, 14],
    ['earned_yearly_end', 18, 15],
  ] as const;
  it.each(cases)('%s', async (accrualMethod, ordinary, ticked) => {
    await owner.db.update(schema.leaveType).set({ accrualMethod }).where(eq(schema.leaveType.id, annual));
    const people: Record<string, string> = {};
    for (const code of ['NEVER', 'ENDED', 'OTHER', 'TICKED']) people[code] = await promoted(w, code);
    await row(people.ENDED, { ended: true });
    await row(people.OTHER, { gradeId: w.jg1 });
    await row(people.TICKED, {});
    const employmentIds = Object.values(people);
    const same = async (when: string) => {
      const never = await entries(people.NEVER, annual);
      expect(await entries(people.ENDED, annual), `${when}: ended`).toEqual(never);
      expect(await entries(people.OTHER, annual), `${when}: other grade`).toEqual(never);
      const shown = await read(people.NEVER);
      expect(await read(people.ENDED), `${when}: ended, as read`).toEqual(shown);
      expect(await read(people.OTHER), `${when}: other grade, as read`).toEqual(shown);
      return never;
    };
    await openLeaveYear(w.ctx, { year: 2026, employmentIds });
    await same('year opened');
    for (const asOf of ['2026-09-30', '2026-12-01', '2026-12-31']) {
      clock.today = asOf;
      await accrueEarnedLeave(w.ctx, { asOf, employmentIds });
      await same(`accrued to ${asOf}`);
      for (const id of employmentIds) await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'employment_changed' });
      await same(`recalculated on ${asOf}`);
    }
    const given = (rows: Awaited<ReturnType<typeof entries>>) => Math.round(rows.filter(([, , on]) => on.startsWith('2026')).reduce((sum, [, days]) => sum + days, 0) * 100) / 100;
    expect(given(await entries(people.NEVER, annual))).toBe(ordinary);
    expect(given(await entries(people.TICKED, annual))).toBe(ticked);
    clock.today = '2027-01-02';
    await openLeaveYear(w.ctx, { year: 2027, employmentIds });
    await same('next year opened');
  });
});
