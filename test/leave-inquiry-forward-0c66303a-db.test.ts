/**
 * Board 0c66303a — the links that led to Employee Leave Inquiry, followed to the end against a real database.
 *
 *  - the two former addresses read nothing and forward: Employee Balances to Leave Management, Employee Leave Record to the same
 *    employee's Leave History, or to Application History when the address names nobody;
 *  - what the address carries besides the employee is not passed on, and something that is not an employee's id is nobody;
 *  - an employee of a company this administrator does not look after is refused by the screen it lands on, and not named there;
 *  - whoever is not an HR administrator is sent away by that screen, as the two pages did, also from a link in a payroll run;
 *  - the links of a payroll run (a real closed run, with leave approved after it) and of the split review open that application.
 *
 * Mocked: the login, the request's cookies, next-intl's request catalogue (the shipping messages), and redirect, which throws the way
 * Next does. Everything else is the production path. All names are invented.
 */
import { createElement } from 'react';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SessionContext } from '../db/client';

const held = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()),
  redirect: (url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url};307;` }); } }));
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()),
  getSession: async () => held.session, getBrowserCommandSession: async () => held.session }));
vi.mock('next-intl/server', async () => {
  const { createFormatter, createTranslator } = await import('next-intl');
  const { messagesForLocale } = await import('../i18n/catalogs');
  return {
    getLocale: async () => 'en', getFormatter: async () => createFormatter({ locale: 'en', timeZone: 'Asia/Kuala_Lumpur' }),
    getTranslations: async (arg?: string | { namespace?: string }) => createTranslator({
      locale: 'en', messages: await messagesForLocale('en'), namespace: (typeof arg === 'string' ? arg : arg?.namespace) as never,
      onError: (e: Error) => { throw e; } }),
  };
});

import LeaveManagementPage from '../app/admin/leave-config/leave-management/page';
import ApplicationStatusPage from '../app/leave/application-status/page';
import EmployeeBalancesRedirect from '../app/leave/employee-balances/page';
import EmployeeLeaveRecordRedirect from '../app/leave/employee-records/page';
import { PayrollLeaveFollowup } from '../app/payroll/[batchId]/leave-followup';
import { LeaveSplitReview } from '../components/leave/leave-split-review';
import { setCompensation } from '../core/comp';
import { decideLeave, requestLeave } from '../core/leave';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { hireEmployee } from '../core/org';
import { closeBatch, createBatch, generatePayslips } from '../core/payroll';
import * as s from '../db/schema';
import { todayInKualaLumpur } from '../lib/hr-date';
import { leaveHistoryHref } from '../lib/leave-management-link';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { observeStatements } from './helpers/statement-observer';

type Search = Record<string, string | string[] | undefined>;
type Page = (p: { searchParams: Promise<never> }) => Promise<unknown>;
const PAGES: Record<string, Page> = {
  '/admin/leave-config/leave-management': LeaveManagementPage as unknown as Page,
  '/leave/application-status': ApplicationStatusPage as unknown as Page,
};
const BALANCES = EmployeeBalancesRedirect as unknown as Page, RECORDS = EmployeeLeaveRecordRedirect as unknown as Page;

const today = todayInKualaLumpur();
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const lastMonth = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
/** The first Monday of last month: three working days of leave in a month whose payroll is closed. */
const monday = (() => { let date = `${lastMonth}-01`; while (new Date(`${date}T00:00:00Z`).getUTCDay() !== 1) date = addDays(date, 1); return date; })();

let b: Base, otherCompany: string;
/** HR of both companies, HR of the first one only, and three people who are not HR. */
let hr: SessionContext, hrOfFirst: SessionContext, payrollOnly: SessionContext, manager: SessionContext, employee: SessionContext;
let aisyah: { employmentId: string; personId: string }, outsider: { employmentId: string; personId: string };
let unpaid: string;

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  hr = { ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] };
  [{ id: otherCompany }] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Beta Logistics Sdn Bhd' }).returning({ id: s.company.id });
  const [{ id: fleet }] = await owner.db.insert(s.department).values({ tenantId: b.tenantId, companyId: otherCompany, name: 'Fleet' }).returning({ id: s.department.id });
  const hire = (fullName: string, companyId: string, departmentId: string) => hireEmployee(hr, {
    person: { fullName, primaryEmail: `${fullName.toLowerCase().replace(/\W+/g, '.')}@forward.test` }, companyId, departmentId, employmentType: 'full_time', hiredOn: addDays(today, -800) });
  aisyah = await hire('Aisyah Binti Omar', b.companyId, b.deptA);
  const boss = await hire('Ben Tan', b.companyId, b.deptB);
  outsider = await hire('Chandra Kumar', otherCompany, fleet);
  await setLeaveApprovalPolicy(hr, { companyId: b.companyId, levels: ['hr_admin'] });
  await setCompensation(hr, { employmentId: aisyah.employmentId, basicSalary: 4000, monthlyAllowance: 0, effectiveFrom: addDays(today, -800) });
  await setStatutoryProfileMY(hr, { personId: aisyah.personId, icNumber: '900101015201' });
  [{ id: unpaid }] = await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code: 'UNPAID', name: 'Unpaid Leave', paid: false, counting: 'working_days',
    allowNegativeBalance: true, maxNegativeBalance: '30' }).returning({ id: s.leaveType.id });

  const entitlements = harnessSnapshot(b.tenantId);
  const login = async (who: { personId: string }, role: 'employee' | 'manager'): Promise<SessionContext> =>
    ({ tenantId: b.tenantId, userId: await createAppUser(b.tenantId, who.personId, role), personId: who.personId, roles: [role], entitlements });
  [employee, manager] = [await login(aisyah, 'employee'), await login(boss, 'manager')];
  const staff = async (workosUserId: string, role: 'hr_admin' | 'payroll_partner'): Promise<SessionContext> => {
    const [{ id: userId }] = await owner.db.insert(s.appUser).values({ tenantId: b.tenantId, workosUserId }).returning({ id: s.appUser.id });
    await owner.db.insert(s.roleAssignment).values({ tenantId: b.tenantId, appUserId: userId, companyId: b.companyId, role });
    return { ...hr, userId, personId: null, roles: [role], grants: [{ role, companyId: b.companyId }] } as SessionContext;
  };
  [hrOfFirst, payrollOnly] = [await staff('user_forward_hr', 'hr_admin'), await staff('user_forward_payroll', 'payroll_partner')];
}, 240_000);
afterAll(closeAll);

const searchOf = (href: string): Search => {
  const out: Record<string, string[]> = {};
  for (const [key, value] of new URL(href, 'http://leave.test').searchParams) (out[key] ??= []).push(value);
  return Object.fromEntries(Object.entries(out).map(([key, values]) => [key, values.length === 1 ? values[0] : values]));
};
/** Where a page sends its visitor, or null when it draws itself. */
async function sentTo(draw: () => Promise<unknown>): Promise<string | null> {
  try { await draw(); return null; } catch (error) {
    const digest = (error as { digest?: string }).digest;
    if (!digest?.startsWith('NEXT_REDIRECT;')) throw error;
    return digest.split(';')[2];
  }
}
const forwarded = (page: Page, search: Search) => sentTo(() => page({ searchParams: Promise.resolve(search) as never }));
/** Opens an address as `who` and returns what stands on the page. */
async function open(href: string, who: SessionContext): Promise<string> {
  held.session = who;
  const page = PAGES[href.split('?')[0]];
  expect(page, `${href} is a page of this test`).toBeDefined();
  return JSON.stringify(await serverTreeSnapshot(createElement(page as never, { searchParams: Promise.resolve(searchOf(href)) } as never)));
}
/** The application whose panel is open on Leave History, or null. */
function openedOn(html: string): unknown {
  let found: unknown = 'no panel';
  JSON.parse(html, (_key, value) => { if (value?.type === 'LeaveHistoryDrawer') found = value.props.requestId; return value; });
  return found;
}
const linksOf = (html: string) => [...html.matchAll(/"href":"(\/admin\/leave-config\/leave-management[^"]*)"/g)].map((m) => m[1]);
const REFUSED = '"data-testid":"leave-management-refused"';

describe('the two former addresses', () => {
  const nobody: [string, Search][] = [
    ['no employee', {}], ['an empty one', { emp: '' }], ['something that is not an id', { emp: 'EMP-0003' }],
    ['another page', { emp: '/payroll' }], ['an address', { emp: 'https://example.invalid' }], ['two employees', { emp: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'] }],
    ['filters only', { q: 'Annual', type: ['x', 'y'], from: '2026-01-01', page: '4', asOf: '2026-06-30' }],
  ];
  it.each(nobody)('with %s, Employee Balances opens Leave Management and Employee Leave Record opens Application History', async (_what, search) => {
    expect(await forwarded(BALANCES, search)).toBe('/admin/leave-config/leave-management');
    expect(await forwarded(RECORDS, search)).toBe('/leave/application-status');
  });

  it('with an employee, they open that employee and carry nothing else', async () => {
    const emp = aisyah.employmentId;
    const search = { emp, q: '11112222', type: unpaid, from: '2026-01-01', to: '2026-12-31', page: '3', pickerQ: 'Aisyah', open: 'x', tab: 'adjustments', next: '//example.invalid' };
    expect(await forwarded(BALANCES, search)).toBe(`/admin/leave-config/leave-management?emp=${emp}`);
    expect(await forwarded(RECORDS, search)).toBe(`/admin/leave-config/leave-management?emp=${emp}&tab=history`);
  });

  it('read nothing: they only say where to go', async () => {
    held.session = undefined;
    for (const page of [BALANCES, RECORDS]) {
      const seen = await observeStatements(() => forwarded(page, { emp: aisyah.employmentId }));
      expect(seen.result).toContain('/admin/leave-config/leave-management?emp=');
      expect(seen.statements).toEqual([]);
      expect(seen.transactions).toBe(0);
    }
  });

  it('land on the employee for HR, and on all applications without one', async () => {
    const balances = await open((await forwarded(BALANCES, { emp: aisyah.employmentId }))!, hrOfFirst);
    expect(balances).toContain('Aisyah Binti Omar');
    expect(balances).not.toContain(REFUSED);
    const records = await open((await forwarded(RECORDS, { emp: aisyah.employmentId }))!, hrOfFirst);
    expect(records).toContain('Aisyah Binti Omar');
    expect(records).not.toContain(REFUSED);
    expect(await open((await forwarded(RECORDS, {}))!, hrOfFirst)).toContain('Application History');
    expect(await open((await forwarded(BALANCES, {}))!, hrOfFirst)).toContain('Leave Management');
  });

  it('an employee of a company this administrator does not look after is refused there, and not named', async () => {
    for (const page of [BALANCES, RECORDS]) {
      const href = (await forwarded(page, { emp: outsider.employmentId }))!;
      const refused = await open(href, hrOfFirst);
      expect(refused, href).toContain(REFUSED);
      expect(refused, href).not.toContain('Chandra Kumar');
      // Not because the address is wrong: HR of that company sees the same employee.
      const seen = await open(href, hr);
      expect(seen, href).toContain('Chandra Kumar');
      expect(seen, href).not.toContain(REFUSED);
    }
  });

  it.each(['payrollOnly', 'manager', 'employee'] as const)('a person who is not an HR administrator (%s) is sent away by the screen', async (who) => {
    const ctx = { payrollOnly, manager, employee }[who];
    for (const [page, search] of [[BALANCES, { emp: aisyah.employmentId }], [BALANCES, {}], [RECORDS, { emp: aisyah.employmentId }], [RECORDS, {}]] as const) {
      const href = (await forwarded(page, search))!;
      expect(await sentTo(() => open(href, ctx)), href).toBe('/');
    }
  });
});

describe('the links of other screens', () => {
  it('leave approved after its payroll was closed: the link in the run opens that application', async () => {
    const { leaveRequestId } = await requestLeave(employee, { employmentId: aisyah.employmentId, leaveTypeId: unpaid, startDate: monday, endDate: addDays(monday, 2), today: addDays(monday, -30) });
    const { batchId } = await createBatch(hr, { companyId: b.companyId, payPeriod: lastMonth, scope: { employmentIds: [aisyah.employmentId] } });
    await generatePayslips(hr, { batchId });
    await closeBatch(hr, { batchId });
    await decideLeave(hr, { leaveRequestId, decision: 'approved' });

    const run = JSON.stringify(await serverTreeSnapshot(createElement(PayrollLeaveFollowup as never, { session: hr, batchId, query: { page: 0, size: 25, limit: 25, offset: 0 }, params: {} } as never)));
    expect(run).toContain('Aisyah Binti Omar');
    const href = leaveHistoryHref(aisyah.employmentId, { on: monday, open: leaveRequestId });
    expect(href).toBe(`/admin/leave-config/leave-management?emp=${aisyah.employmentId}&tab=history&year=${monday.slice(0, 4)}&open=${leaveRequestId}`);
    expect(linksOf(run)).toEqual([href]);

    const opened = await open(href, hrOfFirst);
    expect(openedOn(opened)).toBe(leaveRequestId);
    expect(opened).toContain('Unpaid Leave');
    // Payroll staff who are not HR administrators could not open the record before either.
    expect(await sentTo(() => open(href, payrollOnly))).toBe('/');
    // An application of somebody else opens nothing.
    expect(openedOn(await open(leaveHistoryHref(outsider.employmentId, { on: monday, open: leaveRequestId }), hr))).toBeNull();
  }, 120_000);

  it('the split review: each part and the application it came from open as their own record, also when they are in different years', async () => {
    const row = (start: string, end: string, reason: string) => ({ tenantId: b.tenantId, employmentId: aisyah.employmentId, leaveTypeId: unpaid, startDate: start, endDate: end, days: '2.00', status: 'approved' as const, reason, createdAt: new Date('2025-12-01T02:00:00Z') });
    const [root, part] = await owner.db.insert(s.leaveRequest).values([row('2025-12-30', '2025-12-31', 'Fictional journey'), row('2026-01-05', '2026-01-06', 'Changed by hand')]).returning({ id: s.leaveRequest.id });
    await owner.db.insert(s.domainEvent).values({ tenantId: b.tenantId, aggregateType: 'leave-request', aggregateId: part.id, eventType: 'leave-request.split', actorType: 'system', subjectEmploymentId: aisyah.employmentId, payload: { splitFromRequestId: root.id } });

    const review = JSON.stringify(await serverTreeSnapshot(createElement(LeaveSplitReview as never, { session: hr, query: { page: 0, size: 25, limit: 25, offset: 0 }, companyIds: [b.companyId, otherCompany] } as never)));
    const at = `/admin/leave-config/leave-management?emp=${aisyah.employmentId}&tab=history&year=2026&open=`;
    expect(linksOf(review)).toEqual([`${at}${part.id}`, `${at}${root.id}`]);
    for (const id of [part.id, root.id]) expect(openedOn(await open(`${at}${id}`, hr)), id).toBe(id);
  });

  it('leaves the records as they were: following a link writes nothing', async () => {
    const before = await owner.db.select().from(s.leaveRequest).where(and(eq(s.leaveRequest.tenantId, b.tenantId), eq(s.leaveRequest.employmentId, aisyah.employmentId)));
    expect(before.length).toBeGreaterThan(0);
    for (const row of before) await open(leaveHistoryHref(aisyah.employmentId, { on: row.startDate, open: row.id }), hr);
    expect(await owner.db.select().from(s.leaveRequest).where(and(eq(s.leaveRequest.tenantId, b.tenantId), eq(s.leaveRequest.employmentId, aisyah.employmentId)))).toEqual(before);
  });
});
