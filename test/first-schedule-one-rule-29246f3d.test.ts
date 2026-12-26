/**
 * 29246f3d revision 3, point 4 (ON HOLD for HR): one First Schedule rule in every company, against a real database.
 *
 *  - An employee protected by the overtime law is PAID overtime and gets no Replacement Credit instead, by any way in, also in
 *    a company that still has the old setting stored as on.
 *  - Nobody loses a credit. Credits they hold stay and are paid when unused; a request already sent with their agreement can
 *    still be approved.
 *  - Employees above the wage ceiling, and those with no salary on record, are treated as before.
 *  - No message names a setting that is not there, and saving the page leaves the stored value alone.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';

const { sessionHolder } = vi.hoisted(() => ({ sessionHolder: { s: null as unknown } }));
vi.mock('@/lib/session', () => ({ getSession: vi.fn(async () => sessionHolder.s) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { checkIn, checkOut, decideAttendanceCorrection, requestAttendanceCorrection } from '../core/attendance';
import { setCompensation } from '../core/comp';
import { creditMayReplaceOvertimePay, PROTECTED_CREDIT_REFUSED, PROTECTED_REQUEST_REFUSED } from '../core/first-schedule-protection';
import { submitLeaveCreditRequest } from '../core/leave-credit-request';
import { replacementLeaveOfferV2, submitReplacementLeaveV2 } from '../core/mobile-attendance';
import { hireEmployee } from '../core/org';
import { saveReplacementCreditSettings } from '../core/replacement-credit-settings';
import { decideReplacementLeaveRequest, replacementRequestAvailability, submitReplacementLeaveRequest } from '../core/replacement-request';
import { setRestDay } from '../core/roster';
import {
  accrueToil, grantLeaveCredit, grantLeaveCreditRows, leaveCreditGrantContext, listToilPolicies, runToilExpiry, setToilPolicy, type ToilPolicyInput,
} from '../core/toil';
import { todayInKualaLumpur } from '../lib/hr-date';
import { REPLACEMENT_CREDIT_SETTING_NAMES, type ReplacementCreditSettings } from '../lib/replacement-credit-settings';
import { seedAttendanceSubmissionBase } from './helpers/attendance-submission-fixture';
import { creditedBeforeTheOneRule, requestedBeforeTheOneRule } from './helpers/first-schedule-before-one-rule';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

const TODAY = todayInKualaLumpur();
const daysAgo = (days: number) => { const d = new Date(`${TODAY}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - days); return d.toISOString().slice(0, 10); };
const WORKED = daysAgo(4);
const PROTECTED_PAY = 3000;
const CEILING_PAY = 4000;
const ABOVE_CEILING_PAY = 4001;
const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;

let b: Base;
let hr: SessionContext;
type Worker = { employmentId: string; personId: string; me: SessionContext };

const policy = (over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'lapse', allowFirstScheduleEligible: true, autoAccrueOnApproval: true, employeeRequestEnabled: true, ...over,
});
/** Somebody who worked a rest day from 08:00 to 17:00. */
async function worker(basic: number | null, base: Base = b): Promise<Worker> {
  const as = base === b ? hr : await entitledCtx(base);
  const { employmentId, personId } = await hireEmployee(as, {
    person: { fullName: 'Fictional Worker', primaryEmail: `${randomUUID()}@example.test` }, companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2024-01-01', grantLeaveTypes: [],
  });
  if (basic !== null) await setCompensation(as, { employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  await setRestDay(as, { employmentId, shiftDate: WORKED });
  await checkIn(as, { employmentId, date: WORKED, time: '08:00:00' });
  await checkOut(as, { employmentId, date: WORKED, time: '17:00:00' });
  const userId = await createAppUser(base.tenantId, personId, 'employee');
  return { employmentId, personId, me: { ...(await entitledCtx(base, ['employee'])), userId, personId, grants: [{ role: 'employee', companyId: null }] } };
}
const creditsOf = (employmentId: string) => owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employmentId));
const requestsOf = (employmentId: string) => owner.db.select().from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.employmentId, employmentId));
const refusal = (work: Promise<unknown>) => work.then((value) => { throw new Error(`Not refused: ${JSON.stringify(value)}`); }, (error: unknown) => (error as Error).message);
const ROWS = [{ workedDate: WORKED, dayType: 'rest_day' as const, claimStart: '08:00', claimEnd: '17:00' }];
/** What an old page, an old phone or a forged post still sends along. */
const AGREED = { firstScheduleConsent: true };

const WAYS_IN: Record<string, { said: string; go: (w: Worker) => Promise<unknown> }> = {
  'the employee asks on the web': { said: PROTECTED_REQUEST_REFUSED, go: (w) => submitLeaveCreditRequest(w.me, { employmentId: w.employmentId, rows: ROWS, reason: 'Stock take', today: TODAY, ...AGREED }) },
  'a request in days': { said: PROTECTED_REQUEST_REFUSED, go: (w) => submitReplacementLeaveRequest(w.me, { employmentId: w.employmentId, unit: 'day', lines: [{ workedDate: WORKED, days: 1 }], today: TODAY, ...AGREED }) },
  'the roster': { said: PROTECTED_CREDIT_REFUSED, go: (w) => accrueToil(hr, { employmentId: w.employmentId, workedDate: WORKED, ...AGREED }) },
  'HR adds rows': { said: PROTECTED_CREDIT_REFUSED, go: (w) => grantLeaveCreditRows(hr, { employmentId: w.employmentId, rows: ROWS, reason: 'Stock take', today: TODAY, ...AGREED }) },
  'HR adds days': { said: PROTECTED_CREDIT_REFUSED, go: (w) => grantLeaveCredit(hr, { employmentId: w.employmentId, workedDate: WORKED, days: 1, reason: 'Stock take', today: TODAY, ...AGREED }) },
};

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedAttendanceSubmissionBase();
  await setModule(b.tenantId, 'toil', 'active');
  hr = await entitledCtx(b);
  sessionHolder.s = hr;
});

describe('an employee within the First Schedule is paid overtime', () => {
  it.each(Object.keys(WAYS_IN))('%s: refused in a company that still has the old setting on, and nothing is written', async (way) => {
    await setToilPolicy(hr, policy());
    for (const basic of [PROTECTED_PAY, CEILING_PAY]) {
      const w = await worker(basic);
      expect(await refusal(WAYS_IN[way].go(w))).toBe(WAYS_IN[way].said);
      expect(await creditsOf(w.employmentId)).toEqual([]);
      expect(await requestsOf(w.employmentId)).toEqual([]);
    }
  });

  it.each(Object.keys(WAYS_IN))('%s: an employee above the ceiling is treated as before', async (way) => {
    await setToilPolicy(hr, policy({ allowFirstScheduleEligible: false }));
    const w = await worker(ABOVE_CEILING_PAY);
    await WAYS_IN[way].go(w);
    const [credits, requests] = [await creditsOf(w.employmentId), await requestsOf(w.employmentId)];
    if (WAYS_IN[way].said === PROTECTED_REQUEST_REFUSED) expect(requests).toMatchObject([{ status: 'pending', firstScheduleConsent: null }]);
    else expect(credits).toMatchObject([{ status: 'active', expiryAction: 'lapse', firstScheduleConsent: null, daysCredited: '1.00' }]);
  });

  it('the phone is told why, and its request is refused', async () => {
    await setToilPolicy(hr, policy());
    const w = await worker(PROTECTED_PAY);
    expect(await replacementLeaveOfferV2(w.me, w.employmentId, 'en')).toMatchObject({ allowed: false, reason: 'first_schedule_protected', requiresFirstScheduleConsent: false });
    const sent = await submitReplacementLeaveV2(w.me, w.employmentId, { requestId: randomUUID(), rows: ROWS, reason: 'Stock take', firstScheduleConsent: true }, 'en');
    expect(sent).toEqual({ outcome: 'refused', code: 'not_eligible', message: PROTECTED_REQUEST_REFUSED });
    expect(await requestsOf(w.employmentId)).toEqual([]);
  });

  it('an approved attendance change gives no credit, and the overtime stays payable', async () => {
    await setToilPolicy(hr, policy());
    const w = await worker(PROTECTED_PAY);
    const { correctionId } = await requestAttendanceCorrection(hr, { employmentId: w.employmentId, date: WORKED, checkIn: '08:00:00', checkOut: '17:30:00', reason: 'Stayed for the stock take' });
    await decideAttendanceCorrection(hr, { expectedStageIndex: 0, correctionId, decision: 'approved' });
    expect(await creditsOf(w.employmentId)).toEqual([]);
    const [day] = await owner.db.select({ overtime: schema.attendance.otMinutes }).from(schema.attendance).where(eq(schema.attendance.employmentId, w.employmentId));
    expect(day.overtime).toBeGreaterThan(0);
  });

  it('HR and the employee are told before they fill anything in', async () => {
    await setToilPolicy(hr, policy());
    const w = await worker(PROTECTED_PAY);
    expect(await replacementRequestAvailability(w.me, w.employmentId, TODAY)).toEqual({ allowed: false, reason: 'first_schedule_protected' });
    const context = await leaveCreditGrantContext(hr, { employmentId: w.employmentId, today: TODAY });
    expect(context).toMatchObject({ firstSchedule: true, salaryMissing: false });
    expect(context).not.toHaveProperty('allowFirstSchedule');
  });

  it('with no salary on record a credit is still held, not refused for this reason', async () => {
    await setToilPolicy(hr, policy());
    const w = await worker(null);
    for (const way of Object.keys(WAYS_IN)) expect([PROTECTED_CREDIT_REFUSED, PROTECTED_REQUEST_REFUSED]).not.toContain(await refusal(WAYS_IN[way].go(w)));
    expect(await creditsOf(w.employmentId)).toEqual([]);
    expect(await requestsOf(w.employmentId)).toEqual([]);
    expect(await replacementRequestAvailability(w.me, w.employmentId, TODAY)).toEqual({ allowed: false, reason: 'hr_check_needed' });
  });

  it('only a stored agreement opens the rule, and only for a protected employee', () => {
    expect(creditMayReplaceOvertimePay('protected')).toBe(false);
    expect(creditMayReplaceOvertimePay('protected', { agreedRequest: false })).toBe(false);
    expect(creditMayReplaceOvertimePay('protected', { agreedRequest: true })).toBe(true);
    expect(creditMayReplaceOvertimePay('above_ceiling')).toBe(true);
    for (const agreedRequest of [undefined, false, true]) expect(creditMayReplaceOvertimePay('unknown', { agreedRequest })).toBe(false);
  });
});

describe('nobody loses what they hold', () => {
  it.each([true, false])('a request sent with the agreement is approved, and an unused day is paid, with the old setting at %s', async (allowed) => {
    await setToilPolicy(hr, policy({ allowFirstScheduleEligible: allowed }));
    const w = await worker(PROTECTED_PAY);
    const { requestId } = await requestedBeforeTheOneRule(w.employmentId, () => submitReplacementLeaveRequest(hr, { employmentId: w.employmentId, unit: 'day', lines: [{ workedDate: WORKED, days: 1 }], today: TODAY }));
    expect((await decideReplacementLeaveRequest(hr, { requestId, decision: 'approved' })).granted).toBe(1);
    const [credit] = await creditsOf(w.employmentId);
    expect(credit).toMatchObject({ status: 'active', source: 'employee_request', expiryAction: 'convert_to_pay', firstScheduleConsent: true });
    const after = new Date(`${credit.expiresOn}T00:00:00Z`);
    after.setUTCDate(after.getUTCDate() + 1);
    expect(await runToilExpiry(hr, { today: after.toISOString().slice(0, 10) })).toMatchObject({ converted: 1, lapsed: 0 });
  });

  it('a request without an agreement stays waiting and can be rejected, once the pay is within the First Schedule', async () => {
    await setToilPolicy(hr, policy());
    const w = await worker(ABOVE_CEILING_PAY);
    const { requestId } = await submitReplacementLeaveRequest(hr, { employmentId: w.employmentId, unit: 'day', lines: [{ workedDate: WORKED, days: 1 }], today: TODAY });
    await owner.db.update(schema.compensation).set({ basicSalary: String(PROTECTED_PAY) }).where(eq(schema.compensation.employmentId, w.employmentId));
    expect(await refusal(decideReplacementLeaveRequest(hr, { requestId, decision: 'approved' }))).toBe(PROTECTED_CREDIT_REFUSED);
    expect(await requestsOf(w.employmentId)).toMatchObject([{ status: 'pending' }]);
    expect(await creditsOf(w.employmentId)).toEqual([]);
    await decideReplacementLeaveRequest(hr, { requestId, decision: 'rejected', note: 'Paid as overtime' });
    expect(await requestsOf(w.employmentId)).toMatchObject([{ status: 'rejected' }]);
  });

  it('a credit they already hold is untouched by a second try and by a save of the page', async () => {
    await setToilPolicy(hr, policy());
    const w = await worker(PROTECTED_PAY);
    await creditedBeforeTheOneRule(w.employmentId, () => grantLeaveCredit(hr, { employmentId: w.employmentId, workedDate: WORKED, days: 1, reason: 'Stock take', today: TODAY }));
    const held = await creditsOf(w.employmentId);
    expect(held).toMatchObject([{ status: 'active', expiryAction: 'convert_to_pay', firstScheduleConsent: true }]);
    await refusal(accrueToil(hr, { employmentId: w.employmentId, workedDate: WORKED }));
    const [stored] = await owner.db.select().from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, b.companyId));
    const settings = Object.fromEntries(REPLACEMENT_CREDIT_SETTING_NAMES.map((name) => [name, (stored as unknown as Record<string, unknown>)[name]])) as unknown as ReplacementCreditSettings;
    expect(settings).not.toHaveProperty('allowFirstScheduleEligible');
    const [{ version }] = await listToilPolicies(hr, [b.companyId]);
    await saveReplacementCreditSettings(hr, { companyId: b.companyId, expectedVersion: version, settings: { ...settings, expiryDays: 60 } });
    const [saved] = await owner.db.select().from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, b.companyId));
    expect(saved).toMatchObject({ expiryDays: 60, allowFirstScheduleEligible: true });
    expect(await creditsOf(w.employmentId)).toEqual(held);
  });
});

describe('what the messages say', () => {
  it.each(LOCALES)('%s: nothing sends HR or the employee to a setting that is not there', (locale) => {
    const m = JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8'));
    const setting: string = m.admin.replacementLeave.allowEligibleLabel;
    expect(setting).toBeTruthy();
    const said = [m.admin.leaveCredit.add.firstScheduleBlocked, m.replacementRequest.unavailable.firstScheduleBody, m.replacementRequest.unavailable.firstScheduleBodyAdmin];
    for (const text of said) {
      expect(text).toBeTruthy();
      expect(text).not.toContain(setting);
    }
    expect(m.admin.leaveCredit.add).not.toHaveProperty('firstScheduleConsent');
    expect(m.admin.replacementLeave).not.toHaveProperty('allowEligibleHint');
  });

  it('the refusals say the overtime is paid, and name no setting', () => {
    for (const text of [PROTECTED_CREDIT_REFUSED, PROTECTED_REQUEST_REFUSED]) {
      expect(text).toContain('overtime is paid');
      expect(text).not.toMatch(/turn on|switch|setting|allow/i);
    }
  });
});

describe('The count before the release (scripts/count-companies-first-schedule-allowed-29246f3d.sql)', () => {
  const file = readFileSync(new URL('../scripts/count-companies-first-schedule-allowed-29246f3d.sql', import.meta.url), 'utf8');
  const COUNTS = ['companies_allowed', 'not_in_use', 'waiting_requests', 'with_agreement'] as const;
  const report = async () => {
    const block = file.split('-- BEGIN report')[1].split('-- END report')[0].replace(/^[^\n]*\n/, '');
    return (await owner.client.unsafe<Record<string, unknown>[]>(block)).map((row) => ({ customer: row.customer, ...Object.fromEntries(COUNTS.map((name) => [name, Number(row[name])])) }));
  };

  it('counts the companies with the old setting on, and their requests still to be decided', async () => {
    const none = { companies_allowed: 0, not_in_use: 0, waiting_requests: 0, with_agreement: 0 };
    expect(await report()).toEqual([{ customer: 'TOTAL', ...none }]);
    await setToilPolicy(hr, policy({ allowFirstScheduleEligible: false }));
    const ask = (w: Worker) => submitReplacementLeaveRequest(hr, { employmentId: w.employmentId, unit: 'day', lines: [{ workedDate: WORKED, days: 1 }], today: TODAY });
    await ask(await worker(ABOVE_CEILING_PAY));
    expect(await report(), 'a company with it off is not counted').toEqual([{ customer: 'TOTAL', ...none }]);

    await setToilPolicy(hr, policy());
    const agreed = await worker(PROTECTED_PAY);
    await requestedBeforeTheOneRule(agreed.employmentId, () => ask(agreed));
    const decided = await ask(await worker(ABOVE_CEILING_PAY));
    await decideReplacementLeaveRequest(hr, { requestId: decided.requestId, decision: 'rejected' });
    const elsewhere = await seedBase();
    await setModule(elsewhere.tenantId, 'toil', 'active');
    await setToilPolicy(await entitledCtx(elsewhere), policy({ companyId: elsewhere.companyId, enabled: false }));

    const mine = { customer: b.tenantId, companies_allowed: 1, not_in_use: 0, waiting_requests: 2, with_agreement: 1 };
    const theirs = { customer: elsewhere.tenantId, companies_allowed: 0, not_in_use: 1, waiting_requests: 0, with_agreement: 0 };
    const rows = await report();
    expect(rows.slice(0, 2).sort((x, y) => String(x.customer).localeCompare(String(y.customer)))).toEqual([mine, theirs].sort((x, y) => x.customer.localeCompare(y.customer)));
    expect(rows[2]).toEqual({ customer: 'TOTAL', companies_allowed: 1, not_in_use: 1, waiting_requests: 2, with_agreement: 1 });
    expect(JSON.stringify(rows), 'no name of a company or a person').not.toMatch(/Fictional/);
  });

  it('only reads', () => {
    const code = file.replace(/^\s*--.*$/gm, '');
    expect(code).toContain('BEGIN READ ONLY;');
    expect(code).toMatch(/ROLLBACK;\s*$/);
    expect(code).not.toMatch(/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|DROP|CREATE|GRANT|TRUNCATE|COMMIT)\b/i);
  });
});
