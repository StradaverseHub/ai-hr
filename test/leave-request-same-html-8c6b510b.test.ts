/**
 * 8c6b510b, ONE-TIME PROOF: Leave Request draws the same HTML after its screen moved to app/leave/leave-request-screen.tsx, which
 * Request on Behalf draws too.
 *
 * test/leave-before/ holds the page and the six parts of it that this board item touches, word for word as they were with 559b2b0e in them (only their
 * import paths changed). Both pages read the same rows of one database and are drawn by react-dom; the HTML must be equal to the
 * letter. The file and the copies are removed after the first green run: the lasting tests read the page itself.
 *
 * Mocked: the request's session, next-intl's request catalogue (the shipping messages, a missing key throws), the router and
 * Radix's dialog (drawn open, so the form's fields are compared too).
 */
import { randomUUID } from 'node:crypto';
import { createElement, type ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { eq } from 'drizzle-orm';
import { NextIntlClientProvider } from 'next-intl';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const held = vi.hoisted(() => ({ session: undefined as unknown, locale: 'en' }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()),
  getSession: async () => held.session, getBrowserCommandSession: async () => held.session }));
vi.mock('next-intl/server', async () => {
  const { createTranslator, createFormatter } = await import('next-intl');
  const { messagesForLocale } = await import('../i18n/catalogs');
  const catalogue = (locale: string) => messagesForLocale(locale as never);
  return {
    getLocale: async () => held.locale, getTimeZone: async () => 'Asia/Kuala_Lumpur', getNow: async () => new Date(0), getMessages: async () => catalogue(held.locale),
    getFormatter: async () => createFormatter({ locale: held.locale, timeZone: 'Asia/Kuala_Lumpur' }),
    getTranslations: async (arg?: string | { namespace?: string }) => createTranslator({ locale: held.locale, messages: await catalogue(held.locale),
      namespace: (typeof arg === 'string' ? arg : arg?.namespace) as never, onError: (e: Error) => { throw e; } }),
  };
});
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined, prefetch: () => undefined }), usePathname: () => '/leave', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', async () => {
  const react = await import('react');
  return { default: ({ href, children, scroll: _s, prefetch: _p, replace: _r, ...rest }: { href: string; children?: ReactNode; scroll?: boolean; prefetch?: boolean; replace?: boolean }) => react.createElement('a', { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }) };
});
vi.mock('@radix-ui/react-dialog', async () => {
  const react = await import('react');
  const part = (name: string) => ({ children, asChild: _a, open: _o, onOpenChange: _c, onOpenAutoFocus: _f, ...rest }: Record<string, unknown> & { children?: ReactNode }) => react.createElement('div', { 'data-dialog': name, ...rest }, children);
  return Object.fromEntries(['Root', 'Trigger', 'Portal', 'Overlay', 'Content', 'Title', 'Description', 'Close'].map((name) => [name, part(name)]));
});

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import LeavePage from '../app/leave/page';
import { updateLeaveType } from '../core/admin';
import { setCompensation } from '../core/comp';
import { decideLeave, requestLeave } from '../core/leave';
import { hireEmployee } from '../core/org';
import { setRestDay } from '../core/roster';
import { grantLeaveCredit, setToilPolicy } from '../core/toil';
import { messagesForLocale } from '../i18n/catalogs';
import BeforePage from './leave-before/page';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { addDays } from './helpers/leave-booking-frame';
import { resolveServerTree } from './helpers/server-tree';

const TODAY = '2026-02-16';
type Person = { employmentId: string; personId: string; ctx: SessionContext };
let b: Base, admin: SessionContext, aina: Person, bala: Person, hana: Person, unlinked: SessionContext, replacement: string, family: string;

async function hire(name: string, role: 'employee' | 'manager' | 'hr_admin'): Promise<Person> {
  const e = await hireEmployee(admin, { person: { fullName: name, primaryEmail: `same_${randomUUID().slice(0, 8)}@t.local` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' });
  await setCompensation(admin, { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  return { ...e, ctx: { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, e.personId, role), personId: e.personId, roles: [role], entitlements: admin.entitlements } };
}
beforeAll(async () => {
  vi.useFakeTimers({ now: new Date(`${TODAY}T02:00:00Z`), toFake: ['Date'] });
  await migrateTestDb(); await resetDb(); b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  admin = await entitledCtx(b);
  await setToilPolicy(admin, { companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'lapse', allowFirstScheduleEligible: true, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true } as never);
  await owner.db.update(schema.leaveType).set({ counting: 'calendar_days', allowNegativeBalance: false }).where(eq(schema.leaveType.tenantId, b.tenantId));
  replacement = (await owner.db.select({ id: schema.leaveType.id, code: schema.leaveType.code }).from(schema.leaveType).where(eq(schema.leaveType.tenantId, b.tenantId))).find((type) => type.code === 'REPLACEMENT')!.id;
  [{ id: family }] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'T_FAMILY', name: 'Family Leave', paid: true, counting: 'calendar_days', allowNegativeBalance: false }).returning({ id: schema.leaveType.id });
  await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'EMERGENCY', role: 'emergency', name: 'Emergency Leave', paid: true, counting: 'calendar_days' });
  const [group] = await owner.db.insert(schema.leaveSharedGroup).values({ tenantId: b.tenantId, name: 'Home days', totalLimitDays: '8.00', essPlacement: 'primary' }).returning({ id: schema.leaveSharedGroup.id });
  await owner.db.insert(schema.leaveSharedGroupMember).values({ tenantId: b.tenantId, groupId: group.id, leaveTypeId: family });
  aina = await hire('Aina Applicant', 'employee'); bala = await hire('Bala Blank', 'manager'); hana = await hire('Hana Holder', 'hr_admin');
  unlinked = { ...bala.ctx, personId: null, userId: await createAppUser(b.tenantId, null, 'employee') } as SessionContext;
  const grant = (leaveTypeId: string, days: string, effectiveOn: string) => ({ tenantId: b.tenantId, employmentId: aina.employmentId, leaveTypeId, entryType: 'accrual' as const, days, effectiveOn });
  await owner.db.insert(schema.leaveLedger).values([grant(b.annualLeaveTypeId, '14.00', '2025-01-01'), grant(b.annualLeaveTypeId, '16.00', '2026-01-01'), grant(family, '3.00', '2026-01-01')]);
  for (const daysAgo of [30, 10]) {
    const workedDate = addDays(TODAY, -daysAgo);
    await setRestDay(admin, { employmentId: aina.employmentId, shiftDate: workedDate });
    await grantLeaveCredit(admin, { employmentId: aina.employmentId, workedDate, days: 1, reason: 'Fictional stock count' });
  }
  const apply = (startDate: string, days: number) => requestLeave(aina.ctx, { employmentId: aina.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate, endDate: addDays(startDate, days - 1), today: TODAY });
  const booked = await apply('2026-03-02', 2);
  await decideLeave(admin, { leaveRequestId: booked.leaveRequestId, decision: 'approved' });
  await apply('2026-04-06', 1);
}, 300_000);
afterAll(async () => { vi.useRealTimers(); await closeAll(); });

type Params = Record<string, string>;
async function html(page: typeof LeavePage, params: Params) {
  const messages = await messagesForLocale(held.locale as never), errors: unknown[] = [];
  const tree = await resolveServerTree(await page({ searchParams: Promise.resolve(params) } as Parameters<typeof LeavePage>[0]));
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, { locale: held.locale, messages, timeZone: 'Asia/Kuala_Lumpur' } as never, tree), { onError: (e) => void errors.push(e) });
  await stream.allReady;
  const drawn = await new Response(stream).text();
  expect(errors).toEqual([]);
  // The ids React makes up count where a part stands in the tree of components; which id belongs to which is compared by order.
  const ids = new Map<string, string>();
  return drawn.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<!--[\s\S]*?-->/g, '')
    .replace(/_R_[0-9a-zA-Z]*_|[«:]R[0-9a-zA-Z]*[»:]/g, (id) => ids.get(id) ?? (ids.set(id, `react-id-${ids.size}`), ids.get(id)!));
}
/** The first place where two pages differ, with what stands around it: a whole page in a report says nothing. */
function firstDifference(before: string, after: string) {
  let at = 0;
  while (at < before.length && before[at] === after[at]) at++;
  return before === after ? null : { before: before.slice(Math.max(0, at - 200), at + 300), after: after.slice(Math.max(0, at - 200), at + 300) };
}
/** Draws both pages for this person and compares them. `shows` are words that must be there, so nothing is compared empty. */
async function same(ctx: SessionContext, params: Params, shows: readonly string[]) {
  held.session = ctx;
  const before = await html(BeforePage as typeof LeavePage, params), after = await html(LeavePage, params);
  expect.soft(shows.filter((text) => !before.includes(text)), `words the page of before does not show for ${JSON.stringify(params)}`).toEqual([]);
  expect(firstDifference(before, after)).toBeNull();
  expect(after === before).toBe(true);
}

describe('Leave Request draws the same HTML as before', () => {
  const all = ['My Leave Balance', 'Annual Leave', 'Home days', 'Upcoming Leave', 'Mar 02, 2026', 'data-dialog="Content"', 'leave-approval-status-line'];

  it('the balances, the open form and the upcoming leave, in every state of the address', async () => {
    const states: [Params, string[]][] = [
      [{}, []], [{ leaveYear: '2025' }, []], [{ employmentId: aina.employmentId }, []], [{ why: `leave:${b.annualLeaveTypeId}`, leaveYear: '2026' }, [`leave-why-${b.annualLeaveTypeId}`]],
      [{ apply: '1', start: '2026-05-04' }, ['2026-05-04']], [{ applyType: replacement }, ['leave-credits']], [{ applyType: family }, []],
      [{ error: 'Something is wrong' }, ['Something is wrong']], [{ toast: 'cancellationRequested' }, []], [{ toast: 'cancellationApproved' }, []], [{ warnHoliday: '1', loaded: '3', state: 'Selangor', year: '2026' }, ['Selangor']],
    ];
    for (const [params, shows] of states) await same(aina.ctx, params, [...all, ...shows]);
  });

  it('in all six languages', async () => {
    try {
      for (const locale of ['ms', 'zh', 'ta', 'th', 'vi']) {
        held.locale = locale;
        for (const params of [{}, { applyType: replacement }, { why: `leave:${b.annualLeaveTypeId}` }] as Params[]) await same(aina.ctx, params, ['data-dialog="Content"', 'upcoming-leave']);
      }
    } finally { held.locale = 'en'; }
  });

  it('for a person without days or leave, an HR administrator, and an account without an employee record', async () => {
    await same(bala.ctx, {}, ['You have no upcoming leave.', 'data-dialog="Content"']);
    await same(bala.ctx, { applyType: replacement }, ['leave-credits']);
    await same(hana.ctx, {}, ['Team Leave Tracker', 'My Leave Balance']);
    await same(unlinked, {}, ['<h1']);
  });

  it('for somebody who may choose an employee in the form', async () => {
    const [held_] = await owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: b.tenantId, permissionKey: 'leave.apply_on_behalf', role: 'manager', allowed: true }).returning({ id: schema.payrollPermissionGrant.id });
    try { await same(bala.ctx, {}, ['My Leave Balance', 'data-dialog="Content"']); }
    finally { await owner.db.delete(schema.payrollPermissionGrant).where(eq(schema.payrollPermissionGrant.id, held_.id)); }
  });

  it('where too little notice is submitted as Emergency Leave (559b2b0e)', async () => {
    await updateLeaveType(admin, { id: b.annualLeaveTypeId, name: 'Annual Leave', minAdvanceDays: 5, minAdvanceDayType: 'calendar_days', offerEmergencyLeave: true });
    for (const params of [{ applyType: b.annualLeaveTypeId, start: '2026-02-17' }, { applyType: family }] as Params[]) await same(aina.ctx, params, [...all, 'Submit as Emergency Leave']);
    await same(aina.ctx, { applyType: b.annualLeaveTypeId, start: '2026-02-17' }, ['data-testid="submitted-as"', 'Will be submitted as', 'data-testid="submitted-as-figures"']);
  });
});
