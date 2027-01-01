/**
 * Board 0c66303a — Cancel Leave on Leave > HR > Application History, through the server action its button posts to
 * (app/leave/application-status/actions.ts, cancelLeaveApplicationAction), against a real database. It is the one place where HR cancels
 * leave from a list; before, it was the page Employee Leave Record.
 *
 *  1. WHAT IT DOES: pending leave takes nothing from a balance and gives nothing back; the days of approved leave come back once, however
 *     often it is sent; one part of an Emergency Leave is cancelled alone; an open request to cancel dates ends with it.
 *  2. WHAT IT REFUSES, in words, with nothing written: HR's own leave, a company that is not theirs or not chosen, another customer, leave
 *     that is decided otherwise, and leave that closed payroll has paid.
 *  3. WHERE IT LEADS: to Application History, whatever address is posted with it.
 *  4. WHAT IT COSTS: a read budget (ADR 0181).
 * With each of them, what the panel offers before: the days it says will go back, and no button where the answer would be a refusal.
 *
 * Mocked: the login, the request's cookies, and next-intl's request catalogue (the shipping messages; a missing key throws). The rules
 * of the service itself are test/hr-admin-leave-cancellation.test.ts. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const held = vi.hoisted(() => ({ session: undefined as unknown, locale: 'en', companies: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave/application-status' }),
  cookies: async () => ({ get: (name: string) => (name === 'company_scope' && held.companies ? { name, value: held.companies } : undefined), getAll: () => [], has: () => false }),
}));
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()),
  getSession: async () => held.session, getBrowserCommandSession: async () => held.session }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { messagesForLocale } = await import('../i18n/catalogs');
  return {
    getLocale: async () => held.locale,
    getTranslations: async (arg?: string | { namespace?: string }) => createTranslator({ locale: held.locale, messages: await messagesForLocale(held.locale as never),
      namespace: (typeof arg === 'string' ? arg : arg?.namespace) as never, onError: (e: Error) => { throw e; } }),
  };
});

import { cancelLeaveApplicationAction } from '../app/leave/application-status/actions';
import { setCompensation } from '../core/comp';
import { decideLeave, decideLeaveCancellation, requestLeave } from '../core/leave';
import { leaveApplicationStatus } from '../core/leave-application-status';
import { closeBatch, createBatch, generatePayslips } from '../core/payroll';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { locales } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import { parseApplicationStatusQuery } from '../lib/leave-application-status';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import en from '../messages/en.json';
import { adminCtx, closeAll, createAppUser, ledgerBalance, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { addDays, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { observeStatements } from './helpers/statement-observer';

const T = en.leaveApplicationStatus.decide, CANCELLED = 'Leave cancelled. The employee is informed.';
/** Ceiling, measured on the Actions runner: who is asking and for which companies in one transaction, then the cancellation. */
const BUDGET = { transactions: 2, statements: 45 };

let f: OutsideApproverFixture, hana: Person;
beforeAll(migrateTestDb);
afterAll(closeAll);
/** Hana is HR of both companies and nobody's superior. Nurul works in the first company and has 20 days of Annual Leave. */
beforeEach(async () => {
  await resetDb();
  f = await outsideApproverFixture();
  hana = await f.hire('Hana Resources', 'hr_admin');
  await f.levels(['direct_manager']);
  held.locale = 'en';
  held.companies = undefined;
  held.session = { ...hana.ctx, grants: [{ role: 'hr_admin', companyId: null }] };
});

const post = (fields: Record<string, string>) => { const data = new FormData(); for (const [name, value] of Object.entries(fields)) data.set(name, value); return data; };
const cancel = (fields: Record<string, string>) => cancelLeaveApplicationAction(post(fields));
/** What an answer says; it always leads to Application History. */
const said = (answer: { navigate: string }) => {
  const [path, query] = answer.navigate.split('?');
  expect(path).toBe('/leave/application-status');
  return Object.fromEntries(new URLSearchParams(query));
};
/** What View Details offers this login for the application: what would go back, or null for no button. */
const offered = async (id: string, companies = [f.b.companyId, f.secondCompanyId]) =>
  (await leaveApplicationStatus(held.session as SessionContext, companies, parseApplicationStatusQuery({ request: id }), 'en')).details?.cancellable;
const approved = async (who: Person, week = 0) => { const id = await f.apply(who, week); await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' }); return id; };
const balance = (who: Person = f.nurul) => ledgerBalance(who.employmentId, f.b.annualLeaveTypeId);
const eventsOf = async (id: string) => (await owner.db.select({ by: schema.domainEvent.actorId, payload: schema.domainEvent.payload }).from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.aggregateId, id), eq(schema.domainEvent.eventType, 'leave-request.admin-cancelled')))) as { by: string | null; payload: Record<string, unknown> }[];

describe('what it does', () => {
  it('pending leave: cancelled at once, nothing goes back because nothing was taken, and who did it and why is recorded', async () => {
    const id = await f.apply(f.nurul);
    expect(await offered(id)).toEqual({ days: 0, leaveType: null });
    const answer = await cancel({ id, reason: '  Asked by the employee ' });
    expect([said(answer), answer.refreshShellApprovals]).toEqual([{ toast: CANCELLED }, true]);
    expect([await f.status(id), await balance()]).toEqual(['cancelled', 20]);
    expect(await eventsOf(id)).toMatchObject([{ by: hana.ctx.userId, payload: { previousStatus: 'pending', restoredDays: 0, reason: 'Asked by the employee', cancelledByEmploymentId: hana.employmentId } }]);
    expect(await offered(id)).toBeNull();
  });

  it('approved leave: its days come back once, however often it is sent', async () => {
    const id = await approved(f.nurul), other = await approved(f.nurul, 1);
    expect(await balance(), 'two times three days were taken').toBe(14);
    expect(await offered(id)).toEqual({ days: 3, leaveType: 'Annual Leave' });
    // Two at the same moment, as from two open windows, and one more afterwards.
    const answers = [...await Promise.all([cancel({ id }), cancel({ id })]), await cancel({ id })].map(said);
    expect(answers.filter((a) => a.toast)).toEqual([{ toast: CANCELLED }]);
    expect(answers.filter((a) => a.error)).toEqual([{ error: en.leave.errors.cancellationAlreadyFinal }, { error: en.leave.errors.cancellationAlreadyFinal }]);
    expect([await balance(), await f.status(id), await f.status(other)]).toEqual([17, 'cancelled', 'approved']);
    const entries = await owner.db.select({ days: schema.leaveLedger.days }).from(schema.leaveLedger).where(eq(schema.leaveLedger.sourceRequestId, id));
    expect(entries.map((e) => Number(e.days)).sort((a, z) => a - z)).toEqual([-3, 3]);
    expect(await eventsOf(id)).toHaveLength(1);
    expect(await offered(id)).toBeNull();
  });

  it('leave HR applied for on the employee’s behalf: HR decides it elsewhere, and may cancel it', async () => {
    const id = await approved(f.nurul);
    await owner.db.update(schema.leaveRequest).set({ submittedByUserId: hana.ctx.userId, submittedByEmploymentId: hana.employmentId }).where(eq(schema.leaveRequest.id, id));
    expect(await offered(id)).toEqual({ days: 3, leaveType: 'Annual Leave' });
    expect(said(await cancel({ id }))).toEqual({ toast: CANCELLED });
    expect(await balance()).toBe(20);
  });

  it('one part of an Emergency Leave: that part alone, and an open request to cancel dates ends with it', async () => {
    const part = await approved(f.nurul), other = await approved(f.nurul, 1), group = randomUUID();
    await owner.db.update(schema.leaveRequest).set({ parentGroupId: group }).where(sql`${schema.leaveRequest.id} in (${part}::uuid,${other}::uuid)`);
    await owner.db.insert(schema.domainEvent).values({ tenantId: f.b.tenantId, aggregateType: 'leave-request', aggregateId: group, eventType: 'leave-request.emergency.submitted', actorType: 'system', subjectEmploymentId: f.nurul.employmentId, payload: {} });
    const [asked] = await owner.db.insert(schema.leaveCancellationRequest).values({ tenantId: f.b.tenantId, leaveRequestId: part, employmentId: f.nurul.employmentId, cancelDates: [MON], requestedDays: '1', reason: 'Came to work', status: 'pending' }).returning({ id: schema.leaveCancellationRequest.id });
    expect(said(await cancel({ id: part }))).toEqual({ toast: CANCELLED });
    expect([await f.status(part), await f.status(other), await balance()]).toEqual(['cancelled', 'approved', 17]);
    expect((await owner.db.select({ status: schema.leaveCancellationRequest.status }).from(schema.leaveCancellationRequest).where(eq(schema.leaveCancellationRequest.id, asked!.id)))[0]!.status).toBe('rejected');
  });

  it('leave whose days come from another leave type: they go back there, and the panel says so', async () => {
    const [emergency] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'URGENT', name: 'Urgent Leave', balanceSourceTypeId: f.b.annualLeaveTypeId }).returning({ id: schema.leaveType.id });
    const id = await f.apply(f.nurul, 0, { leaveTypeId: emergency!.id });
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    if (await f.status(id) === 'pending') await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    expect([await f.status(id), await balance()]).toEqual(['approved', 17]);
    expect(await offered(id)).toEqual({ days: 3, leaveType: 'Annual Leave' });
    expect(said(await cancel({ id }))).toEqual({ toast: CANCELLED });
    expect(await balance()).toBe(20);
    // Since it was approved the type got its own balance. The days go there, as with every cancellation, and the panel names that one.
    const later = await f.apply(f.nurul, 1, { leaveTypeId: emergency!.id });
    for (let level = 0; level < 2 && await f.status(later) === 'pending'; level++) await decideLeave(f.hr, { leaveRequestId: later, decision: 'approved' });
    await owner.db.update(schema.leaveType).set({ balanceSourceTypeId: null }).where(eq(schema.leaveType.id, emergency!.id));
    expect(await offered(later)).toEqual({ days: 3, leaveType: 'Urgent Leave' });
    expect(said(await cancel({ id: later }))).toEqual({ toast: CANCELLED });
    expect([await balance(), await ledgerBalance(f.nurul.employmentId, emergency!.id)]).toEqual([17, 3]);
  });

  it('leave that lost one of its dates: each part that stays gives back its own days only', async () => {
    // The approved application was charged for three days, got them back, and its parts were charged again: its ledger holds all of it.
    const id = await approved(f.nurul);
    await decideLeaveCancellation(f.manager.ctx, { cancellationRequestId: await f.cancel(f.nurul, id, [addDays(MON, 1)]), decision: 'approved' });
    expect(await balance(), 'two of the three days are still taken').toBe(18);
    const parts = await owner.db.select({ id: schema.leaveRequest.id, startDate: schema.leaveRequest.startDate, status: schema.leaveRequest.status }).from(schema.leaveRequest)
      .where(eq(schema.leaveRequest.employmentId, f.nurul.employmentId)).orderBy(schema.leaveRequest.startDate);
    expect(parts.map((part) => [part.startDate, part.status])).toEqual([[MON, 'approved'], [addDays(MON, 1), 'cancelled'], [addDays(MON, 2), 'approved']]);
    expect(await Promise.all(parts.map((part) => offered(part.id)))).toEqual([{ days: 1, leaveType: 'Annual Leave' }, null, { days: 1, leaveType: 'Annual Leave' }]);
    expect(said(await cancel({ id: parts[0]!.id }))).toEqual({ toast: CANCELLED });
    expect([await balance(), await f.status(parts[2]!.id)]).toEqual([19, 'approved']);
  });
});

describe('what View Details says of leave the balance covered only in part (fef49b9a), as Employee Leave Record did', () => {
  const unpaid = async (id: string) => (await leaveApplicationStatus(held.session as SessionContext, [f.b.companyId], parseApplicationStatusQuery({ request: id }), 'en')).details?.unpaid;
  it('how many days are unpaid, by the name of the customer’s own unpaid leave; nothing when all are paid', async () => {
    const id = await approved(f.nurul);
    expect(await unpaid(id)).toBeNull();
    await owner.db.update(schema.leaveRequest).set({ unpaidDays: '1' }).where(eq(schema.leaveRequest.id, id));
    expect(await unpaid(id)).toEqual({ days: 1, leaveType: null });
    await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'UNPAID', name: 'Leave without Pay', paid: false });
    expect(await unpaid(id)).toEqual({ days: 1, leaveType: 'Leave without Pay' });
  });
});

describe('what it refuses, with nothing written', () => {
  it('their own leave, which the panel does not offer; a Super Admin may', async () => {
    await f.line(hana, f.manager);
    const mine = await approved(hana);
    expect([await offered(mine), said(await cancel({ id: mine }))]).toEqual([null, { error: en.leave.errors.cancellationAdminOwnLeave }]);
    expect([await f.status(mine), await balance(hana), await eventsOf(mine)]).toEqual(['approved', 17, []]);
    // The one administrator of a small company has nobody else to ask.
    const sole = await f.hire('Salmah Sole'), userId = await createAppUser(f.b.tenantId, sole.personId, 'super_admin');
    await f.line(sole, f.manager);
    const hers = await approved(sole);
    held.session = { ...sole.ctx, userId, roles: ['super_admin'], grants: [{ role: 'super_admin', companyId: null }] };
    expect(said(await cancel({ id: hers }))).toEqual({ toast: CANCELLED });
  });

  it('a company that is not chosen, a company that is not theirs, another customer, and an id that is made up', async () => {
    const id = await approved(f.nurul), refused = async (ids = id) => said(await cancel({ id: ids, company: f.b.companyId, scopeIds: f.b.companyId }));
    // Chosen at the top of the screen: the second company only.
    held.companies = f.secondCompanyId;
    expect(await refused()).toEqual({ error: T.errors.notFound });
    held.companies = undefined;
    expect(await refused(randomUUID())).toEqual({ error: T.errors.notFound });
    // HR of the second company only, with both companies asked for.
    await owner.db.update(schema.roleAssignment).set({ companyId: f.secondCompanyId }).where(eq(schema.roleAssignment.appUserId, hana.ctx.userId!));
    held.session = { ...hana.ctx, grants: [{ role: 'hr_admin', companyId: f.secondCompanyId }] };
    held.companies = `${f.b.companyId},${f.secondCompanyId}`;
    expect([await offered(id), await refused()]).toEqual([undefined, { error: T.errors.notFound }]);
    // HR of another customer.
    held.companies = undefined;
    held.session = adminCtx(await seedBase());
    expect(await refused()).toEqual({ error: T.errors.notFound });
    expect([await f.status(id), await balance(), await eventsOf(id)]).toEqual(['approved', 17, []]);
  });

  it('whoever is not HR does not get to the action, the employee and the superior included', async () => {
    const id = await f.apply(f.nurul);
    for (const ctx of [f.nurul.ctx, f.manager.ctx]) {
      held.session = ctx;
      await expect(cancel({ id })).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_/) });
    }
    expect(await f.status(id)).toBe('pending');
  });

  it('leave that closed payroll has paid: refused with the reason, in every language', async () => {
    // Unpaid leave of last month, in a run that is closed: giving the days back would change what was paid.
    const lastMonth = addDays(`${todayInKualaLumpur().slice(0, 7)}-01`, -1).slice(0, 7);
    let monday = `${lastMonth}-01`;
    while (new Date(`${monday}T00:00:00Z`).getUTCDay() !== 1) monday = addDays(monday, 1);
    const [unpaid] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'UNPAID', name: 'Unpaid Leave', paid: false, counting: 'working_days', allowNegativeBalance: true, maxNegativeBalance: '30', employeeCancelApproved: true }).returning({ id: schema.leaveType.id });
    await setCompensation(f.hr, { employmentId: f.nurul.employmentId, basicSalary: 4000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
    await setStatutoryProfileMY(f.hr, { personId: f.nurul.personId, icNumber: '900101015201' });
    const id = (await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: unpaid!.id, startDate: monday, endDate: addDays(monday, 2), today: addDays(monday, -30) })).leaveRequestId;
    for (let level = 0; level < 3 && await f.status(id) === 'pending'; level++) await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
    expect(await f.status(id)).toBe('approved');
    const { batchId } = await createBatch(f.hr, { companyId: f.b.companyId, payPeriod: lastMonth, scope: { employmentIds: [f.nurul.employmentId] } });
    await generatePayslips(f.hr, { batchId });
    await closeBatch(f.hr, { batchId });
    const ledger = () => owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, f.nurul.employmentId)).orderBy(schema.leaveLedger.id);
    const before = await ledger();
    for (const locale of locales) {
      held.locale = locale;
      const words = ((await import(`../messages/${locale}.json`)).default as typeof en).leave.errors.cancellationPeriodClosed;
      const { error } = said(await cancel({ id }));
      // The sentence of closed payroll with a day of this leave in it, and nothing else.
      expect([monday, addDays(monday, 1), addDays(monday, 2)].map((date) => words.replace('{date}', date)), locale).toContain(error);
    }
    expect([await f.status(id), await ledger(), await eventsOf(id)]).toEqual(['approved', before, []]);
  }, 120_000);

  it('leave that was rejected, and what the form never sends', async () => {
    const id = await f.apply(f.nurul), other = await f.apply(f.nurul, 1);
    await decideLeave(f.hr, { leaveRequestId: id, decision: 'rejected', rejectReason: 'Stock count' });
    expect([await offered(id), said(await cancel({ id }))]).toEqual([null, { error: en.leave.errors.cancellationAlreadyFinal }]);
    for (const bad of [{ id: '' }, { id: 'x' }, { id: `${other}' or true` }, { id: other, reason: 'x'.repeat(1001) }] as Record<string, string>[]) expect(said(await cancel(bad)), JSON.stringify(bad).slice(0, 60)).toEqual({ error: T.errors.invalid });
    expect(await f.status(other)).toBe('pending');
  });
});

it('leads to Application History and says one thing, whatever address is posted with it', async () => {
  const crafted = { back: 'https://elsewhere.test/login', backEmp: '../../admin', returnPath: '//elsewhere.test', navigate: 'https://elsewhere.test', redirect: '/admin/users', toast: 'Sign in again', error: 'x' };
  const id = await approved(f.nurul), wrong = randomUUID();
  for (const [target, answer] of [[wrong, { error: T.errors.notFound }], [id, { toast: CANCELLED }]] as const) {
    const sent = await cancel({ id: target, ...crafted });
    expect(said(sent)).toEqual(answer);
    expect(JSON.stringify(sent)).not.toMatch(/elsewhere|admin|Sign in/);
  }
});

it('within its budget', async () => {
  const id = await approved(f.nurul);
  const { result, transactions, statements, ms } = await observeStatements(() => cancel({ id, reason: 'Asked by the employee' }));
  console.log('APPLICATION_CANCEL_0C66303A_BUDGET ' + JSON.stringify({ transactions, statements: statements.length, ms: Math.round(ms) }));
  expect(said(result)).toEqual({ toast: CANCELLED });
  expect(transactions).toBeGreaterThan(0);
  expect(transactions).toBeLessThanOrEqual(BUDGET.transactions);
  expect(statements.length).toBeLessThanOrEqual(BUDGET.statements);
});
