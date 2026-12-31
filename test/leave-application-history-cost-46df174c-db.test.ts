/**
 * Board 46df174c — the four server actions of Leave > HR > Application History (app/leave/application-status/actions.ts), against a
 * real database.
 *
 *  1. WHAT THEY ANSWER: every refusal in words, in the reader's language; the companies are the ones of the login and of the choice at
 *     the top of the screen, whatever is posted; somebody who is not HR gets nowhere.
 *  2. WHAT THEY READ: each has a budget (ADR 0181), and a selection reads for one request what a request on its own reads.
 *  3. HOW LONG A SELECTION TAKES: 50 and 200 decisions for the administrator of a fictional group of 71 companies and 1,000 people,
 *     once for a first level and once for the last, which moves the balance. 200 stay below a minute, which is why 200 is the limit.
 *
 * Mocked: the session, the request's cookies, and next-intl's request catalogue (the shipping messages; a missing key throws). The rules
 * themselves are test/leave-application-history-46df174c-db.test.ts. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const held = vi.hoisted(() => ({ session: undefined as unknown, locale: 'en', companies: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave/application-status' }),
  cookies: async () => ({ get: (name: string) => (name === 'company_scope' && held.companies ? { name, value: held.companies } : undefined), getAll: () => [], has: () => false }),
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

import {
  decideLeaveApplicationAction, decideLeaveApplicationCancellationAction, decideLeaveApplicationDatesAction, decideLeaveApplicationsAction,
} from '../app/leave/application-status/actions';
import { decideLeave } from '../core/leave';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { locales } from '../i18n/config';
import en from '../messages/en.json';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { addDays, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { observeStatements } from './helpers/statement-observer';

const T = en.leaveApplicationStatus.decide;
/** Ceilings, measured on the Actions runner: who is asking and for which companies in one transaction, then one for each decision. */
const BUDGETS = {
  whole: { transactions: 2, statements: 34 },
  dates: { transactions: 2, statements: 43 },
  cancellation: { transactions: 2, statements: 55 },
  // Two requests.
  selection: { transactions: 3, statements: 66 },
};
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(() => { held.locale = 'en'; held.companies = undefined; });

const post = (fields: Record<string, string>) => { const data = new FormData(); for (const [name, value] of Object.entries(fields)) data.set(name, value); return data; };
/** What an answer of View Details says. */
const said = (answer: { navigate: string }) => {
  const [path, query] = answer.navigate.split('?');
  expect(path).toBe('/leave/application-status');
  return Object.fromEntries(new URLSearchParams(query));
};

describe('what they answer', () => {
  let f: OutsideApproverFixture, hana: Person;
  beforeEach(async () => { await resetDb(); f = await outsideApproverFixture(); hana = await f.hire('Hana Resources', 'hr_admin'); held.session = asHr(); });
  /** As signed in: HR of every company of the group. */
  const asHr = (): SessionContext => ({ ...hana.ctx, grants: [{ role: 'hr_admin', companyId: null }] });
  const stepOf = async (id: string) => {
    const open = await owner.db.execute<{ i: number }>(sql`select step_index as i from leave_approval_step where leave_request_id=${id}::uuid and status='pending' order by step_index limit 1`);
    return open[0]?.i ?? null;
  };

  it('View Details: one level, the last one, a rejection, and every refusal in words', async () => {
    await f.levels(['direct_manager', 'hr_admin']);
    const id = await f.apply(f.nurul), step = String(await stepOf(id));
    expect(said(await decideLeaveApplicationAction(post({ id, decision: 'rejected', rejectReason: '  ', expectedStep: step })))).toEqual({ error: en.leaveOnBehalf.errors.rejectReason });
    const first = await decideLeaveApplicationAction(post({ id, decision: 'approved', expectedStep: step }));
    expect([said(first), first.refreshShellApprovals]).toEqual([{ toast: T.said.level }, true]);
    expect(said(await decideLeaveApplicationAction(post({ id, decision: 'approved', expectedStep: step })))).toEqual({ error: en.leaveOnBehalf.errors.stale });
    expect(said(await decideLeaveApplicationAction(post({ id, decision: 'approved', expectedStep: String(await stepOf(id)) })))).toEqual({ toast: T.said.approved, approvalSeal: '1' });
    const other = await f.apply(f.nurul, 1);
    expect(said(await decideLeaveApplicationAction(post({ id: other, decision: 'rejected', rejectReason: 'Stock count', expectedStep: String(await stepOf(other)) })))).toEqual({ toast: T.said.rejected });
    // What the form never sends: no id, no decision, a step that is no number, dates that are no list.
    const good = { id: await f.apply(f.nurul, 2), decision: 'approved', expectedStep: '0' };
    for (const bad of [{ id: '' }, { id: 'x' }, { decision: '' }, { decision: 'cancelled' }, { expectedStep: '-1' }, { expectedStep: '1 or 1=1' }] as Record<string, string>[]) {
      expect(said(await decideLeaveApplicationAction(post({ ...good, ...bad }))), JSON.stringify(bad)).toEqual({ error: T.errors.invalid });
      if (!('decision' in bad)) expect(said(await decideLeaveApplicationDatesAction(post({ ...good, ...bad, decisions: JSON.stringify([{ leaveDate: MON, decision: 'approved' }]) })))).toEqual({ error: T.errors.invalid });
      expect(said(await decideLeaveApplicationCancellationAction(post({ ...good, ...bad })))).toEqual({ error: T.errors.invalid });
    }
    for (const decisions of ['', 'null', '[]', '{}', '[null]', '[{"leaveDate":"tomorrow","decision":"approved"}]', '[{"leaveDate":"2027-01-04","decision":"maybe"}]'])
      expect(said(await decideLeaveApplicationDatesAction(post({ ...good, decisions }))), decisions).toEqual({ error: T.errors.invalid });
    expect(await f.status(good.id)).toBe('pending');
  });

  it('a selection: a line for each request with its next approver or its reason, in every language', async () => {
    await owner.db.update(schema.leaveType).set({ allowNegativeBalance: false }).where(eq(schema.leaveType.id, f.b.annualLeaveTypeId));
    const siti = await f.hire('Siti Contoh');
    for (const who of [siti, hana]) await f.line(who, f.manager);
    await f.levels(['direct_manager']);
    const poor = await f.apply(siti), mine = await f.apply(hana), filed = await f.apply(siti, 1), late = await f.apply(siti, 2);
    await owner.db.insert(schema.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: siti.employmentId, leaveTypeId: f.b.annualLeaveTypeId, entryType: 'adjustment', days: '-19.00', effectiveOn: MON });
    await owner.db.update(schema.leaveRequest).set({ submittedByUserId: hana.ctx.userId, submittedByEmploymentId: hana.employmentId }).where(eq(schema.leaveRequest.id, filed));
    await decideLeave(f.manager.ctx, { leaveRequestId: late, decision: 'rejected', rejectReason: 'Stock count' });
    await f.levels(['direct_manager', 'hr_admin']);
    const ok = await f.apply(f.nurul);
    await f.dateByDate(true);
    await f.levels(['direct_manager']);
    const byDate = await f.apply(f.nurul, 1), unknown = randomUUID();
    const items = await Promise.all([poor, mine, filed, late, byDate, unknown].map(async (id) => ({ id, stepIndex: await stepOf(id) })));
    for (const locale of locales) {
      held.locale = locale;
      const messages = (await import(`../messages/${locale}.json`)).default as typeof en;
      const answer = await decideLeaveApplicationsAction({ items, decision: 'approved', reason: '' });
      const errors = messages.leaveApplicationStatus.decide.errors;
      expect(answer, locale).toEqual({ lines: [[poor, errors.balance], [mine, errors.own], [filed, errors.filed], [late, messages.leaveOnBehalf.errors.stale], [byDate, errors.byDate], [unknown, errors.notFound]]
        .map(([id, reason]) => ({ id, status: 'failed', reason })) });
    }
    held.locale = 'en';
    expect(await decideLeaveApplicationsAction({ items: [{ id: ok, stepIndex: await stepOf(ok) }], decision: 'approved', reason: '' })).toEqual({ lines: [{ id: ok, status: 'pending', next: 'HR' }] });
    expect(await decideLeaveApplicationsAction({ items: [{ id: ok, stepIndex: await stepOf(ok) }], decision: 'rejected', reason: 'Stock count' })).toEqual({ lines: [{ id: ok, status: 'rejected' }] });
    // A list the page does not send decides nothing and says why.
    const one = { id: byDate, stepIndex: null };
    const refused = async (p: unknown) => (await decideLeaveApplicationsAction(p as never) as { refused: string }).refused;
    expect(await refused({ items: [], decision: 'approved', reason: '' })).toBe('Select between 1 and 200 requests.');
    expect(await refused({ items: Array.from({ length: 201 }, () => ({ id: randomUUID(), stepIndex: null })), decision: 'approved', reason: '' })).toBe('Select between 1 and 200 requests.');
    expect(await refused({ items: [one, one], decision: 'approved', reason: '' })).toBe(T.errors.invalid);
    expect(await refused({ items: [one], decision: 'rejected', reason: ' ' })).toBe(en.leaveOnBehalf.errors.rejectReason);
    for (const nothing of [undefined, null, {}, { items: 'all' }]) expect(await refused(nothing)).toEqual(expect.any(String));
  });

  it('the companies are read again for every decision: the choice at the top of the screen narrows, and nobody but HR gets in', async () => {
    const id = await f.apply(f.nurul), item = { id, expectedStep: '' };
    held.companies = f.secondCompanyId;
    expect(said(await decideLeaveApplicationAction(post({ ...item, decision: 'approved', company: f.b.companyId, scopeIds: f.b.companyId })))).toEqual({ error: T.errors.notFound });
    expect(await decideLeaveApplicationsAction({ items: [{ id, stepIndex: null }], decision: 'approved', reason: '' })).toEqual({ lines: [{ id, status: 'failed', reason: T.errors.notFound }] });
    held.companies = undefined;
    const dates = JSON.stringify([{ leaveDate: MON, decision: 'approved' }]);
    for (const ctx of [f.nurul.ctx, f.manager.ctx] as SessionContext[]) {
      held.session = ctx;
      for (const attempt of [
        () => decideLeaveApplicationAction(post({ ...item, decision: 'approved' })), () => decideLeaveApplicationDatesAction(post({ ...item, decisions: dates })),
        () => decideLeaveApplicationCancellationAction(post({ ...item, decision: 'approved' })), () => decideLeaveApplicationsAction({ items: [{ id, stepIndex: null }], decision: 'approved', reason: '' }),
      ]) await expect(attempt()).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_/) });
    }
    expect(await f.status(id)).toBe('pending');
    held.session = asHr();
    held.companies = f.b.companyId;
    expect(await decideLeaveApplicationsAction({ items: [{ id, stepIndex: await stepOf(id) }], decision: 'approved', reason: '' })).toEqual({ lines: [{ id, status: 'pending', next: 'HR' }] });
  });

  it('each action within its budget', async () => {
    const measure = async <T,>(label: keyof typeof BUDGETS, work: () => Promise<T>) => {
      const { result, transactions, statements, ms } = await observeStatements(work);
      console.log('APPLICATION_HISTORY_46DF174C_BUDGET ' + JSON.stringify({ label, transactions, statements: statements.length, ms: Math.round(ms) }));
      expect(transactions, `${label} transactions`).toBeGreaterThan(0);
      expect(transactions, `${label} transactions`).toBeLessThanOrEqual(BUDGETS[label].transactions);
      expect(statements.length, `${label} statements`).toBeLessThanOrEqual(BUDGETS[label].statements);
      return { result, statements: statements.length };
    };
    await f.levels(['hr_admin']);
    const one = await f.apply(f.nurul), at = String(await stepOf(one)), whole = await measure('whole', () => decideLeaveApplicationAction(post({ id: one, decision: 'approved', expectedStep: at })));
    expect(said(whole.result)).toEqual({ toast: T.said.approved, approvalSeal: '1' });
    const asked = await f.cancel(f.nurul, one, [addDays(MON, 1)]);
    const [open] = await owner.db.execute<{ i: number }>(sql`select step_index as i from leave_cancellation_step where cancellation_request_id=${asked}::uuid and status='pending'`);
    const cancelled = await measure('cancellation', () => decideLeaveApplicationCancellationAction(post({ id: asked, decision: 'approved', expectedStep: String(open?.i ?? '') })));
    expect(said(cancelled.result)).toEqual({ toast: T.said.cancellationApproved, approvalSeal: '1' });
    const two = [await f.apply(f.nurul, 1), await f.apply(f.nurul, 2)], items = await Promise.all(two.map(async (id) => ({ id, stepIndex: await stepOf(id) })));
    const selection = await measure('selection', () => decideLeaveApplicationsAction({ items, decision: 'approved', reason: '' }));
    expect(selection.result).toEqual({ lines: two.map((id) => ({ id, status: 'approved' })) });
    await f.dateByDate(true);
    const byDate = await f.apply(f.nurul, 3), step = String((await stepOf(byDate)) ?? '');
    const dates = await measure('dates', () => decideLeaveApplicationDatesAction(post({ id: byDate, expectedStep: step, decisions: JSON.stringify([0, 1, 2].map((n) => ({ leaveDate: addDays(MON, 21 + n), decision: 'approved' }))) })));
    expect(said(dates.result)).toEqual({ toast: T.said.dates, approvalSeal: '1' });
  });
});

describe('how long a selection takes', () => {
  let b: Base, fixture: ScaleFixture, pending: string[];
  /** 251 pending applications of 251 people, each with two levels: the superior, then HR. */
  beforeAll(async () => {
    await resetDb();
    b = await seedBase();
    fixture = await buildScaleFixture(b, { employments: 1000, events: 0 });
    const people = fixture.activeEmploymentIds, staff = `{${people.slice(1, 252).join(',')}}`;
    await owner.db.insert(schema.reportingLine).values(people.slice(1, 252).map((id) => ({ tenantId: b.tenantId, subordinateEmploymentId: id, managerEmploymentId: people[0]!, lineType: 'administrative' as const, validFrom: '2024-01-01' })));
    await owner.client`insert into leave_ledger(tenant_id,employment_id,leave_type_id,entry_type,days,effective_on) select ${b.tenantId}::uuid,e,${b.annualLeaveTypeId}::uuid,'accrual',20,date '2026-01-01' from unnest(${staff}::uuid[]) e`;
    await owner.client`insert into leave_request(tenant_id,employment_id,leave_type_id,start_date,end_date,days,status,reason,created_at) select ${b.tenantId}::uuid,e.id,${b.annualLeaveTypeId}::uuid,date '2027-02-01',date '2027-02-02',2,'pending','Fictional '||e.n,
      timestamptz '2026-12-01 09:00+08'+e.n*interval '1 minute' from unnest(${staff}::uuid[]) with ordinality e(id,n)`;
    await owner.client`insert into leave_approval_step(tenant_id,leave_request_id,subject_employment_id,step_index,approver_kind,status) select r.tenant_id,r.id,r.employment_id,l.i,(array['direct_manager','hr_admin'])[l.i],'pending'
      from leave_request r cross join generate_series(1,2) l(i) where r.tenant_id=${b.tenantId}::uuid`;
    await owner.client.unsafe('analyze public.leave_request, public.leave_approval_step, public.leave_ledger, public.reporting_line');
    pending = (await owner.db.execute<{ id: string }>(sql`select id from leave_request where tenant_id=${b.tenantId}::uuid order by created_at`)).map((r) => r.id);
    expect(pending).toHaveLength(251);
  }, 600_000);

  it('50 and 200 decisions: as many statements for each as for one, and 200 below a minute', async () => {
    held.session = { ...fixture.personas.group };
    const decide = async (label: string, ids: string[], stepIndex: number) => {
      const { result, statements, ms, transactions } = await observeStatements(() => decideLeaveApplicationsAction({ items: ids.map((id) => ({ id, stepIndex })), decision: 'approved', reason: '' }));
      console.log('APPLICATION_HISTORY_46DF174C_TIME ' + JSON.stringify({ label, requests: ids.length, seconds: Math.round(ms / 100) / 10, msEach: Math.round(ms / ids.length), statements: statements.length, each: Math.round(statements.length / ids.length * 10) / 10 }));
      if (!('lines' in result)) throw new Error(JSON.stringify(result));
      expect([...new Set(result.lines.map((line) => (line.status === 'pending' ? line.next : line.status === 'failed' ? line.reason : line.status)))], label).toEqual([stepIndex === 1 ? 'HR' : 'approved']);
      expect(transactions, label).toBeLessThanOrEqual(ids.length + 1);
      return { ms, each: statements.length / ids.length };
    };
    const [warm, ...others] = pending as [string, ...string[]], fifty = others.slice(0, 50), most = others.slice(50);
    for (const level of [1, 2]) await decide('warm-up', [warm], level); // per-process caches
    const [first50, last50] = [await decide('first level', fifty, 1), await decide('last level', fifty, 2)];
    const [first200, last200] = [await decide('first level', most, 1), await decide('last level', most, 2)];
    for (const [some, all] of [[first50, first200], [last50, last200]] as const) expect(all.each).toBeLessThanOrEqual(some.each + 0.5);
    expect(first200.ms).toBeLessThan(60_000);
    expect(last200.ms).toBeLessThan(60_000);
    const [left] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from leave_request where tenant_id=${b.tenantId}::uuid and status<>'approved'`);
    expect(left!.n).toBe(0);
  }, 600_000);
});
