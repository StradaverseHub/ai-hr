/**
 * Board 8c6b510b — Leave › HR › Approve on Behalf shows the approver's own two leave tables, against a real database.
 *
 *  1. THE SAME ROWS: every request and cancellation reads as in the approver's own Approvals, cell by cell and in six languages.
 *     The three agreed differences are named here: dates as DD-MMM-YYYY, a line under the number of days, no recommendation.
 *  2. WHAT IS LISTED: only what waits for the chosen approver by name, in the caller's companies; never the caller's own
 *     requests, balance or turn; a person who may not be chosen is "not found", never the caller.
 *  3. READ COST: the page sends as many statements for 200 requests and 200 cancellations as for a few, and each action has a budget.
 *  4. THE DOCUMENT of a request opens for whoever may see the request, by the rule there was (nothing is widened here).
 *
 * Mocked: the request's session, next-intl's request catalogue (the shipping messages, a missing key throws), the router, Radix's
 * dialog (drawn open) and the save form (it names its action). All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { createElement, type ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { eq } from 'drizzle-orm';
import { NextIntlClientProvider } from 'next-intl';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
// jsdom ships no type declarations in this repo; the one constructor used is typed against the DOM lib's own Window.
// @ts-expect-error -- jsdom has no bundled types and @types/jsdom is not installed
import * as jsdomModule from 'jsdom';
const { JSDOM } = jsdomModule as unknown as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };

const held = vi.hoisted(() => ({ session: undefined as unknown, locale: 'en' }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave/on-behalf/approve' }),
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
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined, prefetch: () => undefined }), usePathname: () => '/leave/on-behalf/approve', useSearchParams: () => new URLSearchParams() }));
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

import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import ApprovalsPage from '../app/approvals/page';
import { bulkDecideLeaveOnBehalfAction, decideLeaveCancellationOnBehalfAction, decideLeaveDatesOnBehalfAction } from '../app/leave/on-behalf/actions';
import ApproveOnBehalfPage from '../app/leave/on-behalf/approve/page';
import { GET as openDocument } from '../app/me/leave/attachment/[id]/route';
import { decideLeave } from '../core/leave';
import { messagesForLocale } from '../i18n/catalogs';
import { formatDmy } from '../lib/date-display';
import en from '../messages/en.json';
import { leaveOnBehalfApprovals, LEAVE_ON_BEHALF_QUEUE_LIMIT, resubmitLeave } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { resolveServerTree } from './helpers/server-tree';
import { observeStatements } from './helpers/statement-observer';

const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'];
const T = en.leaveOnBehalf;
/** Ceilings: the page reads the caller's companies in one transaction and everything else in a second one. */
const BUDGETS = {
  page: { transactions: 2, statements: 13 },
  dates: { transactions: 1, statements: 38 },
  cancellation: { transactions: 1, statements: 20 },
  // Two requests: one transaction each, as pressing their own buttons one after the other.
  bulk: { transactions: 2, statements: 32 },
};

let f: OutsideApproverFixture, hana: Person;
beforeAll(migrateTestDb);
afterAll(closeAll);
/** Marcus is Nurul's superior; Hana is HR and holds the key by default. */
beforeEach(async () => { held.locale = 'en'; await resetDb(); f = await outsideApproverFixture(); hana = await f.hire('Hana Resources', 'hr_admin'); });

type Page = (props: { searchParams: Promise<Record<string, string>> }) => Promise<ReactNode>;
async function draw(page: unknown, ctx: SessionContext, params: Record<string, string>) {
  held.session = ctx;
  const messages = await messagesForLocale(held.locale as never), errors: unknown[] = [];
  const tree = await resolveServerTree(await (page as Page)({ searchParams: Promise.resolve(params) }));
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, { locale: held.locale, messages, timeZone: 'Asia/Kuala_Lumpur' } as never, tree), { onError: (e) => void errors.push(e) });
  await stream.allReady;
  const html = await new Response(stream).text();
  expect(errors).toEqual([]);
  return new JSDOM(html).window.document;
}
const own = (who: Person, params: Record<string, string> = {}) => draw(ApprovalsPage, who.ctx, params);
const onBehalf = (approver: string, params: Record<string, string> = {}, ctx: SessionContext = hana.ctx) => draw(ApproveOnBehalfPage, ctx, { approver, ...params });

const words = (element: Element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim();
const ROW = 'approval-row-';
const rowsOf = (page: Document) => [...page.querySelectorAll(`tr[id^="${ROW}"]`)];
const idsOf = (page: Document) => rowsOf(page).map((row) => row.id.slice(ROW.length));
/** One row as it reads: the words of each cell, where its links go, and its buttons. */
const read = (row: Element) => [...row.children].map((cell) => ({
  words: words(cell), links: [...cell.querySelectorAll('a')].map((a) => a.getAttribute('href')), buttons: [...cell.querySelectorAll('button')].map(words), ticks: cell.querySelectorAll('input[type="checkbox"]').length,
}));
const DAYS = 5;
/** The approver's own row, written as Approve on Behalf writes it. */
const agreed = (cells: ReturnType<typeof read>, note: string | null) => cells.map((cell, i) => ({ ...cell,
  words: cell.words.replace(/\d{4}-\d{2}-\d{2}/g, (iso) => formatDmy(iso)) + (i === DAYS && note ? note : '') }));
/** The fields a person can type in. */
const typed = (page: Document) => [...page.querySelectorAll('textarea, input:not([type="hidden"]):not([type="checkbox"])')].map((field) => field.getAttribute('name') ?? field.id);
const headings = (row: Element) => [...row.closest('table')!.querySelectorAll('thead th')].map(words);
/** The forms of a row, each with its action and its hidden fields. */
const formsOf = (row: Element) => [...row.querySelectorAll('form')].map((form) => ({ action: form.getAttribute('data-action'),
  ...Object.fromEntries([...form.querySelectorAll('input[type="hidden"]')].map((field) => [field.getAttribute('name'), field.getAttribute('value')])) }));
/** Compares every row and heading of the approver's own page with Approve on Behalf for that approver. `notes`: the line under
 *  the days, by request; whole days otherwise. */
async function sameRows(approver: Person, params: Record<string, string>, notes: Record<string, string | null>, wholeDays: string) {
  const theirs = await own(approver, params), acting = await onBehalf(approver.employmentId, params);
  expect(idsOf(acting)).toEqual(idsOf(theirs));
  expect(idsOf(acting).length).toBeGreaterThan(0);
  for (const row of rowsOf(acting)) {
    const id = row.id.slice(ROW.length), before = theirs.getElementById(row.id)!;
    expect(headings(row), 'the same columns').toEqual(headings(before));
    expect(read(row), id).toEqual(agreed(read(before), id in notes ? notes[id]! : wholeDays));
  }
  return acting;
}
const change = (id: string, set: Partial<typeof schema.leaveRequest.$inferInsert>) => owner.db.update(schema.leaveRequest).set(set).where(eq(schema.leaveRequest.id, id));
const typeOf = async (code: string, name: string) => (await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code, name, paid: code !== 'UNPAID' }).returning({ id: schema.leaveType.id }))[0]!.id;
const attach = (leaveRequestId: string) => owner.db.insert(schema.leaveRequestAttachment).values({ tenantId: f.b.tenantId, leaveRequestId, employmentId: f.nurul.employmentId,
  content: Buffer.from('fictional'), fileName: 'slip.pdf', mimeType: 'application/pdf', sizeBytes: 9 });
const notFound = { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' };

/** Every shape a leave request's row can take, waiting for the manager. Answers those that are not whole days. */
async function everyRequest() {
  // One working day each, so all of them stand in the first four weeks.
  const day = (n: number) => addDays(MON, 7 * Math.floor(n / 5) + n % 5);
  const ids: string[] = [];
  for (let n = 0; n < 8; n++) ids.push(await f.apply(f.nurul, 0, { startDate: day(n), endDate: day(n) }));
  const [emergency, paid, unpaid, open, hours, partly, filed, earlier] = ids as [string, string, string, string, string, string, string, string];
  const maternity = await typeOf('MATERNITY', 'Maternity Leave');
  await typeOf('UNPAID', 'Fictional No Pay');
  await change(emergency, { parentGroupId: randomUUID() });
  await change(paid, { leaveTypeId: maternity, allowanceEligible: true });
  await change(unpaid, { leaveTypeId: maternity, allowanceEligible: false });
  await change(open, { leaveTypeId: maternity });
  await change(hours, { durationType: 'hourly', hours: '3.00', fromTime: '09:00', toTime: '12:00', days: '0.38', employeeRemark: 'Dentist' });
  await change(partly, { days: '2.00', unpaidDays: '1.00' });
  // Somebody the manager may see; the next test has one they may not.
  const wati = await f.hire('Wati Colleague');
  await f.line(wati, f.manager);
  await change(filed, { submittedByUserId: wati.ctx.userId, submittedByEmploymentId: wati.employmentId });
  await decideLeave(f.manager.ctx, { leaveRequestId: earlier, decision: 'rejected', rejectReason: 'Stock count week' });
  await resubmitLeave(f.nurul.ctx, { originalId: earlier, leaveTypeId: f.b.annualLeaveTypeId, startDate: day(12), endDate: day(12), attachment: 'none', today: APPLY_ON });
  await attach(hours);
  return { [hours]: null } as Record<string, string | null>;
}

describe('the approver’s own rows', () => {
  it('every shape of a leave request, in every order, with the buttons of the approver', async () => {
    const notes = await everyRequest();
    for (const params of [{}, { sort: 'oldest' }, { sort: 'name_asc' }] as Record<string, string>[]) {
      const page = await sameRows(f.manager, params, notes, 'Full day');
      const shown = words(page.body);
      for (const text of ['Maternity', 'Dentist', 'Submitted on behalf by Wati Colleague', 'Fictional No Pay', 'Resubmission of', 'Stock count week', 'Acting for approver Marcus Manager']) expect(shown).toContain(text);
      expect(page.querySelector('[data-recommendation-row]')).toBeNull();
      for (const row of rowsOf(page)) {
        const id = row.id.slice(ROW.length), forms = formsOf(row);
        expect(forms.length, 'both buttons post').toBeGreaterThan(0);
        for (const form of forms) expect(form).toEqual({ action: 'decideLeaveOnBehalfAction', id, decision: 'approved', category: '', approver: f.manager.employmentId, expectedStep: '0', sort: params.sort ?? '' });
      }
      // The approver's own screen asks for nothing before a decision, and so does this one.
      expect(typed(page), 'nothing to type').toEqual([]);
    }
  });

  it('names who sent a request in to HR, also to HR of one company who cannot open that person’s record', async () => {
    const id = await f.apply(f.nurul), said = 'Submitted on behalf by Daniel Lim';
    await change(id, { submittedByUserId: f.daniel.ctx.userId, submittedByEmploymentId: f.daniel.employmentId });
    const row = (page: Document) => words(page.getElementById(ROW + id)!);
    expect(row(await onBehalf(f.manager.employmentId))).toContain(said);
    await owner.db.update(schema.roleAssignment).set({ companyId: f.b.companyId }).where(eq(schema.roleAssignment.appUserId, hana.ctx.userId!));
    const ofOneCompany = { ...hana.ctx, grants: [{ role: 'hr_admin' as const, companyId: f.b.companyId }] };
    expect(await withTenant(ofOneCompany, (tx) => tx.select({ id: schema.person.id }).from(schema.person).where(eq(schema.person.id, f.daniel.personId)))).toEqual([]);
    expect(row(await onBehalf(f.manager.employmentId, {}, ofOneCompany))).toContain(said);
    // The approver's own screen leaves out a person of another company; that is not changed here.
    expect(row(await own(f.manager))).not.toContain('Daniel');
  });

  it('in all six languages', async () => {
    const notes = await everyRequest();
    for (const locale of LOCALES) {
      held.locale = locale;
      const catalogue = (await messagesForLocale(locale as never)) as unknown as typeof en;
      await sameRows(f.manager, {}, notes, catalogue.leave.duration.full_day);
    }
  });

  it('leave that is decided date by date: the same window, and no tick box', async () => {
    await f.dateByDate(true);
    await f.levels(['direct_manager']);
    const id = await f.apply(f.nurul);
    const [first] = await owner.db.select({ id: schema.leaveRequestDate.id }).from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, id));
    await owner.db.update(schema.leaveRequestDate).set({ status: 'rejected', rejectReason: 'Stock count' }).where(eq(schema.leaveRequestDate.id, first!.id));
    const page = await onBehalf(f.manager.employmentId), theirs = await own(f.manager);
    const row = page.getElementById(ROW + id)!, before = theirs.getElementById(ROW + id)!;
    // Approvals leaves such a request out of its bulk decision too.
    expect(read(row)).toEqual(agreed(read(before), T.byDate));
    expect(read(row)[0]!.ticks).toBe(0);
    expect(words(row)).toContain('Review dates');
    expect(formsOf(row)).toEqual([expect.objectContaining({ action: 'decideLeaveDatesOnBehalfAction', id, approver: f.manager.employmentId })]);
    expect(formsOf(row)[0]).not.toHaveProperty('note');
    expect(typed(page), 'nothing to type').toEqual([]);
  });

  it('cancellations: one level and several, all days and some', async () => {
    await f.levels(['direct_manager']);
    const whole = await f.apply(f.nurul, 0), part = await f.apply(f.nurul, 1);
    for (const leaveRequestId of [whole, part]) await decideLeave(f.manager.ctx, { leaveRequestId, decision: 'approved' });
    await f.levels(['direct_manager', 'hr_admin']);
    const chain = await f.apply(f.nurul, 2);
    await decideLeave(f.manager.ctx, { leaveRequestId: chain, decision: 'approved' });
    await decideLeave(f.hr, { leaveRequestId: chain, decision: 'approved' });
    const ids = [await f.cancel(f.nurul, whole, [0, 1, 2].map((d) => addDays(MON, d))), await f.cancel(f.nurul, part, [addDays(MON, 8)]), await f.cancel(f.nurul, chain, [addDays(MON, 14)])];
    const none = Object.fromEntries(ids.map((id) => [id, null]));
    for (const params of [{}, { sort: 'oldest' }] as Record<string, string>[]) {
      const page = await sameRows(f.manager, params, none, '');
      expect(idsOf(page)).toEqual(params.sort ? ids : [...ids].reverse());
      expect(words(page.body)).toContain('The wedding moved');
      for (const row of rowsOf(page)) for (const form of formsOf(row)) expect(form).toMatchObject({ action: 'decideLeaveCancellationOnBehalfAction', approver: f.manager.employmentId });
    }
    for (const locale of LOCALES) { held.locale = locale; await sameRows(f.manager, {}, none, ''); }
  });
});

describe('what is listed, and for whom', () => {
  it('only what asks this approver by name: not HR’s turn, not another approver’s, not the caller’s own', async () => {
    const siti = await f.hire('Siti Senior');
    await f.line(hana, f.manager);
    await f.levels([f.named(f.manager), 'hr_admin']);
    const forManager = await f.apply(f.nurul, 0);
    await f.levels(['hr_admin', 'direct_manager']);
    const forHr = await f.apply(f.nurul, 1);
    await f.levels([f.named(siti), 'direct_manager']);
    const forSiti = await f.apply(f.nurul, 2);
    // The caller has leave of their own waiting for this approver, a balance, and a request that waits for them.
    await f.levels(['direct_manager']);
    const hanasOwn = await f.apply(hana, 3);
    await f.levels([f.named(hana)]);
    const forHana = await f.apply(f.nurul, 4);

    const manager = await onBehalf(f.manager.employmentId);
    expect(idsOf(manager)).toEqual([forManager]);
    expect(words(manager.body)).not.toContain('Hana Resources');
    expect(idsOf(await onBehalf(siti.employmentId))).toEqual([forSiti]);
    // The approver's own page has the caller's request: it is left out here because the caller may not decide it.
    expect(idsOf(await own(f.manager))).toContain(hanasOwn);
    expect(idsOf(await own(hana)), 'the caller’s own Approvals').toEqual(expect.arrayContaining([forHr, forHana]));
    // Nobody can choose themselves, somebody of another customer, or nobody: never the caller's own requests.
    const elsewhere = await outsideApproverFixture();
    for (const approver of [hana.employmentId, elsewhere.manager.employmentId, randomUUID(), 'not-an-id']) await expect(onBehalf(approver), approver).rejects.toMatchObject(notFound);
  });

  it('a person without the key is told so, and one who holds it for another company finds nobody here', async () => {
    await f.apply(f.nurul);
    const refused = words((await onBehalf(f.manager.employmentId, {}, f.daniel.ctx)).body);
    expect(refused).toContain(T.noPermission);
    expect(refused).not.toContain('Nurul Aina');
    const elsewhere = { ...hana.ctx, grants: [{ role: 'hr_admin' as const, companyId: f.secondCompanyId }] };
    await expect(onBehalf(f.manager.employmentId, {}, elsewhere)).rejects.toMatchObject(notFound);
  });

  it('a leave the caller applied for: listed, with the reason why somebody else decides it', async () => {
    const id = await f.apply(f.nurul);
    await change(id, { submittedByUserId: hana.ctx.userId, submittedByEmploymentId: hana.employmentId });
    const row = (await onBehalf(f.manager.employmentId)).getElementById(ROW + id)!;
    expect(words(row)).toContain(T.errors.submitter);
    expect([formsOf(row), read(row)[0]!.ticks, row.querySelectorAll('button').length]).toEqual([[], 0, 0]);
  });

  it('nothing waits: both tables say so', async () => {
    const page = words((await onBehalf(f.manager.employmentId)).body);
    for (const text of ['No pending leave.', 'No pending cancellations.', T.approveWaiting]) expect(page).toContain(text);
  });
});

describe('the document of a request', () => {
  const open = async (ctx: SessionContext, id: string) => { held.session = ctx; return (await openDocument(new Request('http://localhost/document'), { params: Promise.resolve({ id }) })).status; };
  it('opens for a key holder who may see the request, HR or not; who may not see it, cannot choose its approver either', async () => {
    const id = await f.apply(f.nurul);
    await attach(id);
    await owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: f.b.tenantId, companyId: null, permissionKey: 'leave.approve_on_behalf', role: 'manager', allowed: true });
    const above = await f.hire('Omar Above', 'manager'), beside = await f.hire('Bella Beside', 'manager');
    await f.line(f.manager, above);
    expect(await open(hana.ctx, id)).toBe(200);
    expect(idsOf(await onBehalf(f.manager.employmentId, {}, above.ctx))).toEqual([id]);
    expect(await open(above.ctx, id)).toBe(200);
    await expect(onBehalf(f.manager.employmentId, {}, beside.ctx)).rejects.toMatchObject(notFound);
    expect(await open(beside.ctx, id)).toBe(404);
  });
});

/** `count` requests and as many cancellations that wait for the manager, in every shape that is read on its own: with and
 *  without levels, date by date, and sent again. */
async function grow(from: number, count: number, staff: readonly string[]) {
  const to = from + count - 1, people = `{${staff.join(',')}}`, tenant = f.b.tenantId;
  // The database refuses a later change of the link to an earlier application, so the earlier ones are written first.
  for (const [kind, status] of [['Fictional earlier', 'rejected'], ['Fictional taken', 'approved'], ['Fictional waiting', 'pending']] as const) {
    await owner.client`insert into leave_request(tenant_id,employment_id,leave_type_id,start_date,end_date,days,status,reason,resubmitted_from_id)
      select ${tenant}::uuid,e.id,${f.b.annualLeaveTypeId}::uuid,date '2025-01-06'+g,date '2025-01-06'+g,1,${status}::leave_request_status,${kind}::text||' '||g,
        case when ${kind}::text='Fictional waiting' and g%4=3 then (select o.id from leave_request o where o.tenant_id=${tenant}::uuid and o.reason='Fictional earlier '||g) end
      from generate_series(${from}::int,${to}::int) g join unnest(${people}::uuid[]) with ordinality e(id,ord) on e.ord=1+g%${staff.length}::int`;
  }
  await owner.client`insert into leave_approval_step(tenant_id,leave_request_id,subject_employment_id,step_index,approver_kind,status)
    select r.tenant_id,r.id,r.employment_id,l.i,case when l.i=0 then 'direct_manager' else 'hr_admin' end,'pending' from leave_request r cross join generate_series(0,1) l(i)
    where r.tenant_id=${tenant}::uuid and r.reason like 'Fictional waiting %' and split_part(r.reason,' ',3)::int between ${from}::int and ${to}::int and split_part(r.reason,' ',3)::int%4=1`;
  await owner.client`insert into leave_request_date(tenant_id,leave_request_id,subject_employment_id,leave_date,days)
    select r.tenant_id,r.id,r.employment_id,r.start_date,1 from leave_request r
    where r.tenant_id=${tenant}::uuid and r.reason like 'Fictional waiting %' and split_part(r.reason,' ',3)::int between ${from}::int and ${to}::int and split_part(r.reason,' ',3)::int%4=2`;
  await owner.client`with asked as (insert into leave_cancellation_request(tenant_id,leave_request_id,employment_id,cancel_dates,requested_days,reason,status)
      select r.tenant_id,r.id,r.employment_id,jsonb_build_array(r.start_date::text),1,r.reason,'pending' from leave_request r
      where r.tenant_id=${tenant}::uuid and r.reason like 'Fictional taken %' and split_part(r.reason,' ',3)::int between ${from}::int and ${to}::int returning id,tenant_id,employment_id,reason)
    insert into leave_cancellation_step(tenant_id,cancellation_request_id,subject_employment_id,step_index,approver_kind,status)
      select a.tenant_id,a.id,a.employment_id,0,'direct_manager','pending' from asked a where split_part(a.reason,' ',3)::int%2=0`;
}

describe('read cost', () => {
  const measure = async <T>(label: keyof typeof BUDGETS, work: () => Promise<T>) => {
    held.session = hana.ctx;
    const { result, transactions, statements, ms } = await observeStatements(work);
    console.log('LEAVE_ON_BEHALF_8C6B510B_BUDGET ' + JSON.stringify({ label, transactions, statements: statements.length, ms: Math.round(ms) }));
    expect(transactions, `${label} transactions`).toBeGreaterThan(0);
    expect(transactions, `${label} transactions`).toBeLessThanOrEqual(BUDGETS[label].transactions);
    expect(statements.length, `${label} statements`).toBeLessThanOrEqual(BUDGETS[label].statements);
    return { result, statements: statements.length };
  };

  it('the page: as many statements for the longest list as for a short one, and it says how many there are', async () => {
    const staff = [f.nurul.employmentId];
    for (let n = 0; n < 4; n++) { const one = await f.hire(`Fictional Colleague ${n}`); await f.line(one, f.manager); staff.push(one.employmentId); }
    const page = () => ApproveOnBehalfPage({ searchParams: Promise.resolve({ approver: f.manager.employmentId }) }).then(resolveServerTree);
    await grow(1, 8, staff);
    const few = await measure('page', page);
    expect(idsOf(await onBehalf(f.manager.employmentId))).toHaveLength(16);
    const extra = LEAVE_ON_BEHALF_QUEUE_LIMIT + 5;
    await grow(9, extra - 8, staff);
    const many = await measure('page', page);
    expect(many.statements).toBe(few.statements);
    const waiting = await leaveOnBehalfApprovals(hana.ctx, f.manager.employmentId);
    expect(waiting).toMatchObject({ requestTotal: extra, cancellationTotal: extra });
    const shown = await onBehalf(f.manager.employmentId);
    expect([...shown.querySelectorAll('[data-leave-on-behalf]')].map((part) => [part.getAttribute('data-leave-on-behalf'), rowsOf(shown).filter((row) => part.contains(row)).length, words(part).includes(`Showing the newest ${LEAVE_ON_BEHALF_QUEUE_LIMIT} of ${extra}.`)]))
      .toEqual([['requests', LEAVE_ON_BEHALF_QUEUE_LIMIT, true], ['cancellations', LEAVE_ON_BEHALF_QUEUE_LIMIT, true]]);
  }, 300_000);

  it('each action', async () => {
    const post = (fields: Record<string, string>) => { const data = new FormData(); for (const [name, value] of Object.entries({ approver: f.manager.employmentId, sort: '', ...fields })) data.set(name, value); return data; };
    const done = (answer: { navigate: string }) => new URLSearchParams(answer.navigate.split('?')[1]).get('toast');
    await f.levels(['direct_manager', 'hr_admin']);
    const taken = await f.apply(f.nurul, 0);
    await decideLeave(f.manager.ctx, { leaveRequestId: taken, decision: 'approved' });
    await decideLeave(f.hr, { leaveRequestId: taken, decision: 'approved' });
    const cancellation = await f.cancel(f.nurul, taken, [addDays(MON, 1)]);
    const cancelled = await measure('cancellation', () => decideLeaveCancellationOnBehalfAction(post({ id: cancellation, decision: 'approved', expectedStep: '0' })));
    expect(done(cancelled.result)).toBe(T.stepRecorded);
    const two = [await f.apply(f.nurul, 1), await f.apply(f.nurul, 2)];
    const bulk = await measure('bulk', () => bulkDecideLeaveOnBehalfAction(post({ decision: 'approved', items: JSON.stringify(two.map((id) => ({ type: 'leave', id, expectedStageIndex: 0 }))) })));
    expect(bulk.result.refused).toBeUndefined();
    expect(done(bulk.result)).toBe('2 requests approved on behalf of the approver.');
    await f.dateByDate(true);
    await f.levels(['direct_manager']);
    const byDate = await f.apply(f.nurul, 3);
    const [step] = await owner.db.select({ index: schema.leaveApprovalStep.stepIndex }).from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, byDate));
    const dates = await measure('dates', () => decideLeaveDatesOnBehalfAction(post({ id: byDate, expectedStep: String(step?.index ?? ''), decisions: JSON.stringify([0, 1, 2].map((d) => ({ leaveDate: addDays(MON, 21 + d), decision: 'approved' }))) })));
    expect(done(dates.result)).toBe(T.datesToast);
  });
});
