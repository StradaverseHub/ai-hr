/**
 * Board 08baa4ba — HR prepares a Replacement Credit in the Assistant by entering the days, on the real review store and database.
 *
 * The number is the administrator's and is stored as typed. Whether the review takes days or times is the server's to say: a
 * review of the other kind is refused when it is prepared and when it is confirmed. The rest of the store's rules (custody, one
 * effect, company, own record) are in hr-prepared-review-store.test.ts and are the same code. Fictional people and dates.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const daysFrom = vi.hoisted(() => ({ now: 'hr' as 'hr' | 'times' }));
vi.mock('../core/leave-credit-declared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/leave-credit-declared')>()),
  replacementCreditDaysFrom: () => daysFrom.now,
}));

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { grantAssistant } from '../core/assistant-grant';
import { leaveCreditReviews, readLeaveCreditChoices } from '../core/assistant-actions/hr-prepared-review-store';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { setRestDay } from '../core/roster';
import { HR_LEAVE_CREDIT_ACTION } from '../lib/assistant-actions/hr-prepared-contract';
import { todayInKualaLumpur } from '../lib/hr-date';
import { setToilPolicy } from '../packs/leave/service';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

let b: Base;
let hr: SessionContext;
let worker = '';
/** Three days ago, by the HR calendar: rostered as a rest day. */
const WORKED = (() => {
  const day = new Date(`${todayInKualaLumpur()}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 3);
  return day.toISOString().slice(0, 10);
})();
const base = () => ({ action: HR_LEAVE_CREDIT_ACTION, contractVersion: 1, employmentId: worker, subjectId: worker, workedDate: WORKED, reason: 'Fictional stock-take', firstScheduleConsent: false });
const entered = (creditedDays: string) => ({ ...base(), creditedDays });
const timed = () => ({ ...base(), claimStart: '09:00', claimEnd: '17:00' });
const credits = () => owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, worker));

beforeAll(migrateTestDb);
afterAll(closeAll);
afterEach(() => vi.unstubAllEnvs());
beforeEach(async () => {
  daysFrom.now = 'hr';
  vi.stubEnv('AI_CONFIG_SECRET', 'fictional-hr-prepared-custody-key-1234');
  await resetDb();
  b = await seedBase();
  for (const code of ['assistant', 'toil']) await setModule(b.tenantId, code, 'active');
  const group = { ...adminCtx(b), grants: [{ role: 'hr_admin' as const, companyId: null }] };
  const hire = async (fullName: string) => {
    const hired = await hireEmployee(group, {
      person: { fullName, primaryEmail: `${randomUUID()}@fixture.test` },
      companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
    });
    await setCompensation(group, { employmentId: hired.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
    return hired;
  };
  worker = (await hire('Fictional Credited Employee')).employmentId;
  const administrator = await hire('Fictional HR Administrator');
  const userId = await createAppUser(b.tenantId, administrator.personId, 'hr_admin');
  await grantAssistant(group, { appUserId: userId });
  hr = { ...(await entitledCtx(b, ['hr_admin'])), userId, personId: administrator.personId, grants: [{ role: 'hr_admin', companyId: null }] };
  await setToilPolicy(group, {
    companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false,
    autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true,
  });
  await setRestDay(group, { employmentId: worker, shiftDate: WORKED });
});

describe('the days are the administrator’s', () => {
  it('says that days are asked for, shows them before they are confirmed, and credits exactly those', async () => {
    expect(await readLeaveCreditChoices(hr, { query: 'Credited' })).toMatchObject({ kind: 'choices', daysByHr: true, employees: [{ employmentId: worker }] });
    const { review } = await leaveCreditReviews.prepare(hr, entered('2.5'));
    expect(review.review).toMatchObject({ dayType: 'rest_day', workedDate: WORKED, creditedDays: 2.5, overtimeMinutes: 0 });
    expect(review.review).not.toHaveProperty('claimStart');
    expect(await credits(), 'nothing is added before it is confirmed').toEqual([]);

    const done = await leaveCreditReviews.confirm(hr, { actionId: review.actionId, reviewedDigest: review.reviewedDigest });
    expect(done).toMatchObject({ kind: 'completed', receipt: { receipt: { workedDate: WORKED, daysCredited: 2.5 } } });
    const [credit, ...more] = await credits();
    expect(more).toEqual([]);
    expect([Number(credit.daysCredited), credit.source, credit.note]).toEqual([2.5, 'hr_manual_grant', 'Fictional stock-take']);
    const [event] = await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId, credit.id), eq(schema.domainEvent.eventType, 'toil.accrued')));
    expect(event.payload).toMatchObject({ conversionRule: { days: 'declared' } });
    // The date is credited now, so another review of it cannot be prepared.
    await expect(leaveCreditReviews.prepare(hr, entered('1'))).rejects.toThrow();
  });

  it.each(['0', '0.3', '-1', '31.5', '1,5', 'one', ''])('refuses %j, and prepares nothing', async (days) => {
    await expect(leaveCreditReviews.prepare(hr, entered(days))).rejects.toThrow();
    expect((await leaveCreditReviews.list(hr)).reviews).toEqual([]);
  });
});

describe('days or times is the server’s to say', () => {
  it('refuses times where days are asked for, and days where times are', async () => {
    await expect(leaveCreditReviews.prepare(hr, timed())).rejects.toThrow();
    daysFrom.now = 'times';
    expect(await readLeaveCreditChoices(hr, { query: 'Credited' })).not.toHaveProperty('daysByHr');
    await expect(leaveCreditReviews.prepare(hr, entered('1'))).rejects.toThrow();
    // Both at once are neither.
    await expect(leaveCreditReviews.prepare(hr, { ...timed(), creditedDays: '1' })).rejects.toThrow();
    expect((await leaveCreditReviews.prepare(hr, timed())).review.review).toMatchObject({ claimStart: '09:00', claimEnd: '17:00' });
  });

  it('does not confirm a review of the other kind that was prepared earlier', async () => {
    daysFrom.now = 'times';
    const { review } = await leaveCreditReviews.prepare(hr, timed());
    daysFrom.now = 'hr';
    await expect(leaveCreditReviews.confirm(hr, { actionId: review.actionId, reviewedDigest: review.reviewedDigest })).rejects.toThrow();
    expect(await credits()).toEqual([]);
  });
});
