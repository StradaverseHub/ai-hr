/**
 * 29246f3d revision 3 (stage 1), against a real database.
 *
 *  - NO CARRY FORWARD. A credit granted now, by any path and whatever the company has stored, survives the year-end close and
 *    ends on its own expiry date. A credit granted before with carry forward off still ends at that close: nobody's credit
 *    changes. The button is offered only while such a credit is left for the person who would press it.
 *  - THE STORED SETTING IS LEFT ALONE by every save of the page, and the history still names it.
 *  - WHAT IS SAVED IS THE SAME WHOLE MINUTES, through the page's own action, a page opened before the release included.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';

const { sessionHolder, redirectMock } = vi.hoisted(() => ({
  sessionHolder: { s: null as unknown },
  redirectMock: vi.fn((url: string): never => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('next/navigation', () => ({
  redirect: redirectMock,
  notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/leave-config/leave-credit',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }), headers: async () => new Headers() }));
vi.mock('@/lib/session', () => ({ getSession: vi.fn(async () => sessionHolder.s) }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return {
    getLocale: async () => 'en',
    getTranslations: async (namespace: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never, onError: (e) => { throw e; } }),
  };
});

import { createElement, type ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import LeaveCreditPage from '../app/admin/leave-config/leave-credit/page';
import { saveReplacementCreditSettingsAction } from '../app/admin/leave-config/leave-credit/rules/actions';
import { checkIn, checkOut, decideAttendanceCorrection, requestAttendanceCorrection } from '../core/attendance';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { listReplacementCreditHistory } from '../core/replacement-credit-settings';
import { decideReplacementLeaveRequest, submitReplacementLeaveRequest } from '../core/replacement-request';
import { setRestDay } from '../core/roster';
import {
  accrueToil, closeReplacementLeaveYear, grantLeaveCredit, grantLeaveCreditRows, hasCreditsEndingAtYearClose, listToilPolicies, runToilExpiry, setToilPolicy, type ToilPolicyInput,
} from '../core/toil';
import { REPLACEMENT_CREDIT_SETTING_NAMES, type ReplacementCreditSettings } from '../lib/replacement-credit-settings';
import { seedAttendanceSubmissionBase } from './helpers/attendance-submission-fixture';
import { grantedWithCarryForwardOff } from './helpers/credit-before-no-carry-forward';
import { closeAll, entitledCtx, harnessSnapshot, latestEventPayload, migrateTestDb, owner, resetDb, setModule, type Base } from './harness';

const WORKED = '2026-07-04';
const SUBMITTED = '2026-07-20';
const APPROVED = '2026-07-25';
const APPROVED_ON = new Date('2026-07-25T03:00:00.000Z');
const YEAR_END = '2026-12-31';

let b: Base;
let ctx: SessionContext;
let other: { companyId: string; departmentId: string };

const policy = (over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 365, onExpiry: 'lapse', allowFirstScheduleEligible: false, autoAccrueOnApproval: true, employeeRequestEnabled: true, ...over,
});
/** Somebody above the overtime ceiling who worked a rest day from 08:00 to 17:00. */
async function worker(at = { companyId: b.companyId, departmentId: b.deptA }) {
  const { employmentId } = await hireEmployee(ctx, {
    person: { fullName: 'Fictional Worker', primaryEmail: `${randomUUID()}@example.test` }, ...at, employmentType: 'full_time', hiredOn: '2024-01-01', grantLeaveTypes: [],
  });
  await setCompensation(ctx, { employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  await setRestDay(ctx, { employmentId, shiftDate: WORKED });
  await checkIn(ctx, { employmentId, date: WORKED, time: '08:00:00' });
  await checkOut(ctx, { employmentId, date: WORKED, time: '17:00:00' });
  return employmentId;
}
const GRANTS: Record<string, (employmentId: string) => Promise<unknown>> = {
  'the roster': (employmentId) => accrueToil(ctx, { employmentId, workedDate: WORKED, approvedOn: APPROVED_ON }),
  'HR adds rows': (employmentId) => grantLeaveCreditRows(ctx, { employmentId, rows: [{ workedDate: WORKED, dayType: 'rest_day', claimStart: '08:00', claimEnd: '17:00' }], reason: 'Stock take', today: APPROVED, approvedOn: APPROVED_ON }),
  'HR adds days': (employmentId) => grantLeaveCredit(ctx, { employmentId, workedDate: WORKED, days: 1, reason: 'Stock take', today: APPROVED, approvedOn: APPROVED_ON }),
  'an approved request': async (employmentId) => {
    const { requestId } = await submitReplacementLeaveRequest(ctx, { employmentId, unit: 'day', lines: [{ workedDate: WORKED, days: 1 }], today: SUBMITTED });
    return decideReplacementLeaveRequest(ctx, { requestId, decision: 'approved', decidedAt: APPROVED_ON });
  },
  'an approved attendance change': async (employmentId) => {
    const { correctionId } = await requestAttendanceCorrection(ctx, { employmentId, date: WORKED, checkIn: '08:00:00', checkOut: '17:30:00', reason: 'Stayed for the stock take' });
    vi.useFakeTimers({ toFake: ['Date'], now: APPROVED_ON });
    try {
      return await decideAttendanceCorrection(ctx, { expectedStageIndex: 0, correctionId, decision: 'approved' });
    } finally {
      vi.useRealTimers();
    }
  },
};
const creditsOf = (employmentId: string) => owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employmentId));
const policyRow = async (companyId = b.companyId) => {
  const [row] = await owner.db.select().from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, companyId));
  const { createdAt: _c, updatedAt: _u, ...settings } = row;
  return settings;
};
const settingsOf = async () => {
  const row = (await policyRow()) as unknown as Record<string, unknown>;
  return Object.fromEntries(REPLACEMENT_CREDIT_SETTING_NAMES.map((name) => [name, row[name]])) as unknown as ReplacementCreditSettings;
};
const versionOf = async () => (await listToilPolicies(ctx, [b.companyId]))[0].version;
/** HR of one company only. */
async function administratorOf(companyId: string): Promise<SessionContext> {
  const [p] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional Administrator', primaryEmail: `${randomUUID()}@example.test` }).returning({ id: schema.person.id });
  const [u] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId: p.id }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: u.id, companyId, role: 'hr_admin' });
  return { tenantId: b.tenantId, userId: u.id, personId: p.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId }], entitlements: harnessSnapshot(b.tenantId) };
}

beforeAll(migrateTestDb);
afterAll(closeAll);
afterEach(() => { vi.useRealTimers(); });
beforeEach(async () => {
  await resetDb();
  b = await seedAttendanceSubmissionBase();
  await setModule(b.tenantId, 'toil', 'active');
  ctx = await entitledCtx(b);
  sessionHolder.s = ctx;
  const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Second Fictional Company' }).returning({ id: schema.company.id });
  const [d] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c.id, name: 'Finance' }).returning({ id: schema.department.id });
  other = { companyId: c.id, departmentId: d.id };
});

describe('a credit ends on its own expiry date only', () => {
  it.each(Object.keys(GRANTS))('%s, in a company that has carry forward off: kept at year end, ended the day after its own date', async (path) => {
    await setToilPolicy(ctx, policy({ carryForwardAtYearEnd: false }));
    const employmentId = await worker();
    await GRANTS[path](employmentId);
    const [credit] = await creditsOf(employmentId);
    expect(credit).toMatchObject({ status: 'active', expiresOn: '2027-07-25', carryForwardAtYearEnd: true });
    expect(await latestEventPayload(b.tenantId, credit.id, 'toil.accrued')).toMatchObject({ carryForwardAtYearEnd: true });

    expect(await closeReplacementLeaveYear(ctx, { asOf: YEAR_END })).toMatchObject({ alreadyClosed: false, processed: 0, carriedForward: 1 });
    expect(await creditsOf(employmentId), 'the close changes nothing about it').toEqual([credit]);
    await runToilExpiry(ctx, { today: '2027-07-25' });
    expect((await creditsOf(employmentId))[0].status).toBe('active');
    await runToilExpiry(ctx, { today: '2027-07-26' });
    expect((await creditsOf(employmentId))[0].status).toBe('lapsed');
  });

  it('a credit granted before with carry forward off still ends at the close, and the one beside it does not', async () => {
    await setToilPolicy(ctx, policy({ carryForwardAtYearEnd: true }));
    const [older, newer] = [await worker(), await worker()];
    for (const employmentId of [older, newer]) await GRANTS['HR adds days'](employmentId);
    await grantedWithCarryForwardOff(older);
    expect(await closeReplacementLeaveYear(ctx, { asOf: YEAR_END })).toMatchObject({ processed: 1, lapsed: 1, carriedForward: 1 });
    expect([(await creditsOf(older))[0].status, (await creditsOf(newer))[0].status]).toEqual(['lapsed', 'active']);
  });
});

describe('the year-end button is there while a credit still needs it', () => {
  const page = async () => {
    const node = (await LeaveCreditPage({ searchParams: Promise.resolve({}) })) as ReactNode;
    const stream = await renderToReadableStream(createElement(NextIntlClientProvider, { locale: 'en', timeZone: 'Asia/Kuala_Lumpur', messages: en as never, children: node }), { onError: (e) => { throw e; } });
    await stream.allReady;
    return new Response(stream).text();
  };
  const offered = async () => {
    const html = await page();
    expect(html, 'the expiry run beside it stays').toContain(en.admin.toilPolicy.processButton);
    return [html.includes('data-testid="replacement-leave-year-close"'), html.includes(en.admin.toilPolicy.closeYearHint)];
  };

  it('not for new credits, yes for an older one, and gone after the close', async () => {
    await setToilPolicy(ctx, policy({ carryForwardAtYearEnd: false }));
    expect([await hasCreditsEndingAtYearClose(ctx), await offered()]).toEqual([false, [false, false]]);
    const [older, newer] = [await worker(), await worker()];
    await GRANTS['HR adds days'](newer);
    expect([await hasCreditsEndingAtYearClose(ctx), await offered()]).toEqual([false, [false, false]]);
    await GRANTS['HR adds days'](older);
    await grantedWithCarryForwardOff(older);
    expect([await hasCreditsEndingAtYearClose(ctx), await offered()]).toEqual([true, [true, true]]);
    // The module switched off: the credits already held can still be settled (ADR-0077), so the button stays.
    await setModule(b.tenantId, 'toil', null);
    const without = await entitledCtx(b);
    sessionHolder.s = without;
    expect([await hasCreditsEndingAtYearClose(without), (await offered())[0]]).toEqual([true, true]);
    await setModule(b.tenantId, 'toil', 'active');
    sessionHolder.s = ctx;
    await closeReplacementLeaveYear(ctx, { asOf: YEAR_END });
    expect([await hasCreditsEndingAtYearClose(ctx), await offered()]).toEqual([false, [false, false]]);
  });

  it('answers for the credits that person can settle: HR of another company is not offered it, and neither is an employee', async () => {
    await setToilPolicy(ctx, policy());
    const older = await worker();
    await GRANTS['HR adds days'](older);
    await grantedWithCarryForwardOff(older);
    expect(await hasCreditsEndingAtYearClose(await administratorOf(b.companyId))).toBe(true);
    expect(await hasCreditsEndingAtYearClose(await administratorOf(other.companyId))).toBe(false);
    const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, older));
    const holder: SessionContext = { tenantId: b.tenantId, userId: ctx.userId, personId, roles: ['employee'], grants: [{ role: 'employee', companyId: null }], entitlements: harnessSnapshot(b.tenantId) };
    expect(await hasCreditsEndingAtYearClose(holder), 'who holds the credit may not end it').toBe(false);
  });
});

describe('what the company has stored', () => {
  it.each([true, false])('carry forward stored as %s is kept by every save of the page, whatever is sent, and is not in its history', async (carryForwardAtYearEnd) => {
    await setToilPolicy(ctx, policy({ carryForwardAtYearEnd }));
    const before = await policyRow();
    const changes = async () => (await listReplacementCreditHistory(ctx, { companyId: b.companyId })).entries[0].changes;
    expect(await saveReplacementCreditSettingsAction({ companyId: b.companyId, version: await versionOf(), settings: { ...(await settingsOf()), expiryDays: 60 } })).toMatchObject({ ok: true });
    expect(await policyRow()).toEqual({ ...before, expiryDays: 60 });
    expect(await changes()).toEqual([{ field: 'expiryDays', from: 365, to: 60 }]);
    // A page opened before the release still sends the old setting along. It is not taken, and the save goes through.
    expect(await saveReplacementCreditSettingsAction({ companyId: b.companyId, version: await versionOf(), settings: { ...(await settingsOf()), expiryDays: 61, carryForwardAtYearEnd: !carryForwardAtYearEnd } })).toMatchObject({ ok: true });
    expect(await policyRow()).toEqual({ ...before, expiryDays: 61 });
    expect(await changes()).toEqual([{ field: 'expiryDays', from: 60, to: 61 }]);
  });

  it('a new company starts with it off, which decides nothing, and an old change to it is still in the history', async () => {
    await setToilPolicy(ctx, policy());
    expect(await policyRow()).toMatchObject({ carryForwardAtYearEnd: false });
    await setToilPolicy(ctx, policy({ carryForwardAtYearEnd: true }));
    expect((await listReplacementCreditHistory(ctx, { companyId: b.companyId })).entries[0].changes).toEqual([{ field: 'carryForwardAtYearEnd', from: false, to: true }]);
  });

  it('minutes are saved as they are sent, and hours sent as text are refused with nothing saved', async () => {
    await setToilPolicy(ctx, policy({ extendedHoursEnabled: true, extendedHalfDayMinutes: 239, extendedFullDayMinutes: 481, extendedBreakMinutes: 7, extendedGraceMinutes: 1 }));
    const before = await policyRow();
    expect(await saveReplacementCreditSettingsAction({ companyId: b.companyId, version: await versionOf(), settings: await settingsOf() })).toMatchObject({ ok: true });
    expect(await policyRow()).toEqual(before);
    expect(await saveReplacementCreditSettingsAction({ companyId: b.companyId, version: await versionOf(), settings: { ...(await settingsOf()), extendedHalfDayMinutes: '4' } })).toMatchObject({ ok: false, problems: [{ field: 'extendedHalfDayMinutes', code: 'range' }] });
    expect(await policyRow()).toEqual(before);
  });

  it('the service says a wrong length of time in hours', async () => {
    const refused = (over: Partial<ToilPolicyInput>) => setToilPolicy(ctx, policy(over));
    await expect(refused({ extendedHalfDayMinutes: 0 })).rejects.toThrow('Half a day must need from 0.02 to 24 hours.');
    await expect(refused({ extendedHalfDayMinutes: 240, extendedFullDayMinutes: 240 })).rejects.toThrow('A full day must need more hours than half a day');
    await expect(refused({ extendedBreakMinutes: 1441 })).rejects.toThrow('The break must be from 0 to 24 hours.');
  });
});

describe('The count before the release (scripts/count-companies-year-end-close-29246f3d.sql)', () => {
  const file = readFileSync(new URL('../scripts/count-companies-year-end-close-29246f3d.sql', import.meta.url), 'utf8');
  const report = async () => {
    const block = file.split('-- BEGIN report')[1].split('-- END report')[0].replace(/^[^\n]*\n/, '');
    const number = (v: unknown) => Number(v);
    return (await owner.client.unsafe<Record<string, unknown>[]>(block)).map((r) => ({ ...r, closes_its_year: number(r.closes_its_year), on_a_fixed_date: number(r.on_a_fixed_date), never_closed: number(r.never_closed), credits_that_end: number(r.credits_that_end) }));
  };

  it('counts the companies with carry forward off that close their year, and the credits that still end there', async () => {
    const none = { closes_its_year: 0, last_closed_on: null, on_a_fixed_date: 0, never_closed: 0, credits_that_end: 0 };
    expect(await report()).toEqual([{ customer: 'TOTAL', ...none }]);
    await setToilPolicy(ctx, policy({ carryForwardAtYearEnd: true }));
    await setToilPolicy(ctx, policy({ companyId: other.companyId, carryForwardAtYearEnd: false }));
    const [mine, theirs] = [await worker(), await worker(other)];
    for (const employmentId of [mine, theirs]) await GRANTS['HR adds days'](employmentId);
    await grantedWithCarryForwardOff(theirs);
    const open = { ...none, never_closed: 1, credits_that_end: 1 };
    expect(await report(), 'a company with it on is not counted').toEqual([{ customer: b.tenantId, ...open }, { customer: 'TOTAL', ...open }]);
    await closeReplacementLeaveYear(ctx, { asOf: YEAR_END });
    expect((await report())[0]).toEqual({ customer: b.tenantId, closes_its_year: 1, last_closed_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), on_a_fixed_date: 0, never_closed: 0, credits_that_end: 0 });
    await setToilPolicy(ctx, policy({ companyId: other.companyId, expiryUnit: 'fixed_date', expiryFixedMonth: 12, expiryFixedDay: 31 }));
    expect((await report())[1]).toMatchObject({ customer: 'TOTAL', closes_its_year: 1, on_a_fixed_date: 1 });
    expect(JSON.stringify(await report()), 'no name of a company or a person').not.toMatch(/Fictional/);
  });

  it('only reads', () => {
    const code = file.replace(/^\s*--.*$/gm, '');
    expect(code).toContain('BEGIN READ ONLY;');
    expect(code).toMatch(/ROLLBACK;\s*$/);
    expect(code).not.toMatch(/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|DROP|CREATE|GRANT|TRUNCATE|COMMIT)\b/i);
  });
});
