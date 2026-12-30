/**
 * 8c6b510b, ONE-TIME PROOF: Approvals draws the same HTML after its two leave tables moved to app/approvals/leave-tables.tsx.
 *
 * test/approvals-before/ holds the page and its three leave controls word for word as they were (only `./x` became
 * `@/app/approvals/x`). Both pages read the same rows of one database and are drawn by react-dom; the HTML must be equal to the
 * letter. Both files are removed in the next commit: a copy of a page is not kept, and the lasting tests read the page itself.
 *
 * Mocked: the request's session, next-intl's request catalogue (the shipping messages, a missing key throws), the router, the
 * recommendation reader for one case, Radix's dialog (drawn open, so a window's contents are compared too) and the save form (it
 * names its action, so a form that posts elsewhere is a difference).
 */
import { randomUUID } from 'node:crypto';
import { createElement, type ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { eq } from 'drizzle-orm';
import { NextIntlClientProvider } from 'next-intl';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const held = vi.hoisted(() => ({ session: undefined as unknown, locale: 'en', recommend: null as null | ((ids: readonly string[]) => unknown) }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/approvals' }),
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
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined, prefetch: () => undefined }), usePathname: () => '/approvals', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', async () => {
  const react = await import('react');
  return { default: ({ href, children, scroll: _s, prefetch: _p, replace: _r, ...rest }: { href: string; children?: ReactNode; scroll?: boolean; prefetch?: boolean; replace?: boolean }) => react.createElement('a', { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }) };
});
vi.mock('@/components/action-navigate-form', async () => {
  const react = await import('react');
  return { ActionNavigateForm: ({ action, children, onSubmit: _o, ...form }: { action: { name: string }; children?: ReactNode; onSubmit?: unknown }) => react.createElement('form', { ...form, 'data-action': action.name }, children) };
});
vi.mock('@radix-ui/react-dialog', async () => {
  const react = await import('react');
  const part = (name: string) => ({ children, asChild: _a, open: _o, onOpenChange: _c, onOpenAutoFocus: _f, ...rest }: Record<string, unknown> & { children?: ReactNode }) => react.createElement('div', { 'data-dialog': name, ...rest }, children);
  return Object.fromEntries(['Root', 'Trigger', 'Portal', 'Overlay', 'Content', 'Title', 'Description', 'Close'].map((name) => [name, part(name)]));
});
vi.mock('@/app/approvals/leave-recommendations', async (original) => {
  const real = await original<typeof import('../app/approvals/leave-recommendations')>();
  return { ...real, readApprovalRecommendations: async (s: never, ids: readonly string[]) => held.recommend?.(ids) ?? real.readApprovalRecommendations(s, ids) };
});

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import ApprovalsPage from '../app/approvals/page';
import { decideLeave, decideLeaveCancellation } from '../core/leave';
import { messagesForLocale } from '../i18n/catalogs';
import { resubmitLeave } from '../packs/leave/service';
import BeforePage from './approvals-before/page';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture } from './helpers/outside-approver-fixture';
import { resolveServerTree } from './helpers/server-tree';

let f: OutsideApproverFixture;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { held.locale = 'en'; held.recommend = null; await resetDb(); f = await outsideApproverFixture(); });

type Params = Record<string, string>;
async function html(page: typeof ApprovalsPage, params: Params) {
  const messages = await messagesForLocale(held.locale as never), errors: unknown[] = [];
  const tree = await resolveServerTree(await page({ searchParams: Promise.resolve(params) } as Parameters<typeof ApprovalsPage>[0]));
  // The stream waits for what suspends; its text separators and scripts are not part of what the page draws.
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, { locale: held.locale, messages, timeZone: 'Asia/Kuala_Lumpur' } as never, tree), { onError: (e) => void errors.push(e) });
  await stream.allReady;
  const drawn = await new Response(stream).text();
  expect(errors).toEqual([]);
  // React names the fields of a label after their place in the tree of components; what counts is which label names which field.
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
  const before = await html(BeforePage as typeof ApprovalsPage, params), after = await html(ApprovalsPage, params);
  expect(shows.filter((text) => !before.includes(text)), 'words the page of before does not show').toEqual([]);
  expect(firstDifference(before, after)).toBeNull();
  expect(after === before).toBe(true);
  return after;
}
const change = (id: string, set: Partial<typeof schema.leaveRequest.$inferInsert>) => owner.db.update(schema.leaveRequest).set(set).where(eq(schema.leaveRequest.id, id));
const typeOf = async (code: string, name: string) => (await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code, name, paid: code !== 'UNPAID' }).returning({ id: schema.leaveType.id }))[0].id;

/** Every shape a leave request's row can take, waiting for the manager. */
async function everyRow() {
  // One working day each, so all of them stand in the first four weeks.
  const day = (n: number) => addDays(MON, 7 * Math.floor(n / 5) + n % 5);
  const ids: string[] = [];
  for (let n = 0; n < 9; n++) ids.push(await f.apply(f.nurul, 0, { startDate: day(n), endDate: day(n) }));
  const [emergency, maternityPaid, maternityUnpaid, maternityOpen, hours, unpaid, filed, earlier, half] = ids;
  const maternity = await typeOf('MATERNITY', 'Maternity Leave');
  await typeOf('UNPAID', 'Fictional No Pay');
  await change(emergency, { parentGroupId: randomUUID() });
  await change(maternityPaid, { leaveTypeId: maternity, allowanceEligible: true });
  await change(maternityUnpaid, { leaveTypeId: maternity, allowanceEligible: false });
  await change(maternityOpen, { leaveTypeId: maternity });
  await change(hours, { durationType: 'hourly', hours: '3.00', fromTime: '09:00', toTime: '12:00', days: '0.38', employeeRemark: 'Dentist' });
  await change(unpaid, { days: '2.00', unpaidDays: '1.00' });
  const wati = await f.hire('Wati Colleague');
  await f.line(wati, f.manager);
  await change(filed, { submittedByUserId: wati.ctx.userId, submittedByEmploymentId: wati.employmentId });
  await change(half, { halfDayEdge: 'both', days: '2.00', reason: null });
  await decideLeave(f.manager.ctx, { leaveRequestId: earlier, decision: 'rejected', rejectReason: 'Stock count week' });
  await resubmitLeave(f.nurul.ctx, { originalId: earlier, leaveTypeId: f.b.annualLeaveTypeId, startDate: day(12), endDate: day(12), attachment: 'none', today: APPLY_ON });
  await owner.db.insert(schema.leaveRequestAttachment).values({ tenantId: f.b.tenantId, leaveRequestId: hours, employmentId: f.nurul.employmentId, content: Buffer.from('fictional'), fileName: 'slip.pdf', mimeType: 'application/pdf', sizeBytes: 9 });
}

describe('Approvals draws the same HTML as before', () => {
  it('every shape of a leave request, in every order, and with a message', async () => {
    await everyRow();
    const shows = ['Nurul Aina', 'Maternity', 'Dentist', 'Submitted on behalf by Wati Colleague', 'Fictional No Pay', 'Resubmission of', 'Stock count week', '/me/leave/attachment/', 'data-action="approveLeaveAction"'];
    for (const params of [{}, { sort: 'oldest' }, { sort: 'name_asc' }, { sort: 'name_desc' }, { category: 'leave' }, { error: 'Something is wrong' }] as Params[]) await same(f.manager.ctx, params, shows);
  });

  it('in all six languages', async () => {
    await everyRow();
    for (const locale of ['ms', 'zh', 'ta', 'th', 'vi']) { held.locale = locale; await same(f.manager.ctx, {}, ['Nurul Aina', 'data-action="approveLeaveAction"']); }
  });

  it('leave that is decided date by date', async () => {
    await f.dateByDate(true);
    await f.levels(['direct_manager']);
    const id = await f.apply(f.nurul);
    await f.apply(f.nurul, 1);
    const [first] = await owner.db.select({ id: schema.leaveRequestDate.id }).from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, id));
    await owner.db.update(schema.leaveRequestDate).set({ status: 'rejected', rejectReason: 'Stock count' }).where(eq(schema.leaveRequestDate.id, first.id));
    await same(f.manager.ctx, {}, ['Review dates', 'Stock count', 'data-action="decideLeaveDatesAction"', 'My cousin']);
    await same(f.manager.ctx, { task: 'leave', requestId: id }, ['Review dates']);
  });

  it('levels: mine, somebody else\'s, and everybody at once', async () => {
    const siti = await f.hire('Siti Senior');
    await f.levels([f.named(f.manager), 'hr_admin']);
    const mine = await f.apply(f.nurul, 0);
    await f.levels([f.named(siti), 'direct_manager']);
    await f.apply(f.nurul, 1);
    await f.levels(['hr_admin', 'direct_manager']);
    await f.apply(f.nurul, 2);
    await owner.db.update(schema.leaveApprovalStep).set({ levelIndex: 0, openTogether: true }).where(eq(schema.leaveApprovalStep.leaveRequestId, mine));
    await same(f.manager.ctx, {}, ['1 of 2', 'HR']);
    await same(f.hr, {}, ['1 of 2', 'data-action="approveLeaveAction"']);
    await same(f.manager.ctx, { task: 'leave', requestId: mine }, ['data-action="approveLeaveAction"']);
  });

  it('the viewer\'s own request, and an empty page', async () => {
    await same(f.manager.ctx, {}, ['No pending leave.', 'No pending cancellations.']);
    await f.apply(f.manager);
    await same(f.manager.ctx, {}, ['Marcus Manager', 'your request']);
    await same(f.hr, { category: 'leave' }, ['Marcus Manager']);
  });

  it('an approver outside the reporting line', async () => {
    await f.levels(['hr_admin', f.named(f.daniel)]);
    const id = await f.apply(f.nurul);
    await owner.db.insert(schema.leaveRequestAttachment).values({ tenantId: f.b.tenantId, leaveRequestId: id, employmentId: f.nurul.employmentId, content: Buffer.from('fictional'), fileName: 'invitation.pdf', mimeType: 'application/pdf', sizeBytes: 9 });
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    await same(f.daniel.ctx, {}, ['Nurul Aina', 'Contoh Retail Sdn Bhd', 'data-document-with-hr']);
    await same(f.daniel.ctx, { task: 'leave', requestId: id }, ['Nurul Aina']);
  });

  it('cancellations: one level and several, all days and some, for the manager and for HR', async () => {
    await f.levels(['direct_manager']);
    const whole = await f.apply(f.nurul, 0), part = await f.apply(f.nurul, 1);
    for (const leaveRequestId of [whole, part]) await decideLeave(f.manager.ctx, { leaveRequestId, decision: 'approved' });
    await f.levels(['direct_manager', 'hr_admin']);
    const chain = await f.apply(f.nurul, 2);
    await decideLeave(f.manager.ctx, { leaveRequestId: chain, decision: 'approved' });
    await decideLeave(f.hr, { leaveRequestId: chain, decision: 'approved' });
    const ids = [await f.cancel(f.nurul, whole, [0, 1, 2].map((d) => addDays(MON, d))), await f.cancel(f.nurul, part, [addDays(MON, 8)]), await f.cancel(f.nurul, chain, [addDays(MON, 14)])];
    const shows = ['The wedding moved', 'Pending Cancellation', '1 of 2', 'data-action="decideLeaveCancellationAction"'];
    for (const params of [{}, { sort: 'oldest' }, { category: 'leaveCancellation' }] as Params[]) { await same(f.manager.ctx, params, shows); await same(f.hr, params, shows.slice(0, 3)); }
    await same(f.manager.ctx, { task: 'leaveCancellation', requestId: ids[0] }, ['The wedding moved']);
    await decideLeaveCancellation(f.manager.ctx, { cancellationRequestId: ids[2], decision: 'approved' });
    await same(f.manager.ctx, {}, ['2 of 2', 'HR']);
  });

  it('a recommendation under a request', async () => {
    const ids = [await f.apply(f.nurul, 0), await f.apply(f.nurul, 1)], recordId = randomUUID();
    held.recommend = (rows) => ({ active: true, deferred: new Set(rows.filter((id) => id === ids[1])),
      views: new Map([[ids[0], { kind: 'recommendation', verdict: 'recommend_approve', failedRules: [], checks: [], recordId }]]) });
    await same(f.manager.ctx, {}, [`data-recommendation-row="${ids[0]}"`, `data-recommendation-row="${ids[1]}"`, recordId, 'data-filter-passing']);
    await same(f.manager.ctx, { leaveFilter: 'passing' }, [recordId]);
  });
});
