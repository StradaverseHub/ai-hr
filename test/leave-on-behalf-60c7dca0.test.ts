/** Board 60c7dca0 — Leave › HR › Request on Behalf and Approve on Behalf (migration 10140).
 *
 * Behaviour, refusals and read budgets against the real database, all names invented:
 *  - Request on Behalf files through requestLeave (same chain, never auto-approved) and records who filed it;
 *  - Approve on Behalf decides only the current step, for a named approver of that step, through the one decision
 *    path, with a required note; the step and the request record how it was decided and for whom; the approver gets
 *    an information-only event; approval history and the employee's own trail read the stored facts;
 *  - ordinary decisions record their acting mode (assigned / administrator) without changing who may decide;
 *  - the ten refusals: no key, another company (same answer as a missing application), the caller is the employee,
 *    the caller is the named approver, the named person is not an approver of the current step, a stale step, not
 *    pending, the caller filed it on the employee's behalf, a rejection without a reason, and no note;
 *  - both pages and both actions stay within a recorded read budget, and the queue does not grow with its rows.
 * BUDGETS are first-measurement ceilings (see the LEAVE_ON_BEHALF_BUDGET log lines on CI). */
import { createElement } from 'react';
import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave/on-behalf/approve' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
    getFormatter: async () => ({ dateTime: (v: Date) => new Date(v).toISOString(), number: (v: number) => String(v), list: (v: string[]) => v.join(', ') }),
  };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
  notFound: vi.fn(() => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee, setReportingLine } from '../core/org';
import { decideLeave, decideLeaveOnBehalf, LeaveStaleStepError, MissingRejectReasonError, requestLeave } from '../core/leave';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { LeaveOnBehalfError, searchLeaveOnBehalfPeople } from '../core/leave-on-behalf';
import { leaveOnBehalfApprovals } from '../core/leave-on-behalf-approvals';
import { ownLeaveApprovalTrails } from '../core/my-leave';
import { approvalHistoryPage } from '../core/read';
import { shapeApprovalHistoryItems } from '../lib/approval-history';
import { parseKeysetPageQuery } from '../lib/pagination';
import RequestOnBehalfPage from '../app/leave/on-behalf/request/page';
import ApproveOnBehalfPage from '../app/leave/on-behalf/approve/page';
import { decideLeaveOnBehalfAction, requestLeaveOnBehalfAction } from '../app/leave/on-behalf/actions';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';

/** First-measurement ceilings. Pages: the session/company context, the key check and one bounded read. */
const BUDGETS = {
  // Measured on CI (runs 50232296087, 50235636337): 3/11, 4/14, 3/11 and 5/33.
  requestPicker: { transactions: 3, statements: 11 },
  // f03e1456 — UPDATED: the same Request Leave form now offers the tenant's active leave reasons, one more read
  // (listActiveLeaveReasons, its own transaction) when the form is shown. Measured on CI (run 50336469032): 5/16.
  // 8c6b510b — The page draws the employee's own Leave Request screen, with their balances, credits and upcoming leave, which it
  // had not. It was raised to 14/60 for that; the raised limit is WITHDRAWN: the balances of both pages are now one read,
  // whatever the number of leave types (test/leave-balances-one-read-8c6b510b.test.ts), and this is what is measured.
  // test/request-on-behalf-same-screen-8c6b510b-db.test.ts holds it to the cost of the employee's own page.
  requestForm: { transactions: 6, statements: 23 },
  approvePicker: { transactions: 3, statements: 11 },
  // 8c6b510b — LOWERED from 3/14: the approver's requests and cancellations, with their dates and the words of the table, in one
  // transaction that also asks whether the caller holds the key.
  approveQueue: { transactions: 2, statements: 11 },
  requestAction: { transactions: 5, statements: 33 },
  // Measured on CI (run 50235636337): 1/16.
  decideAction: { transactions: 1, statements: 16 },
};

type Hired = { personId: string; employmentId: string };
let b: Base, companyB: string, deptB: string;
let subject: Hired, manager: Hired, hana: Hired, ivan: Hired, emma: Hired, nina: Hired, subjectB: Hired, managerB: Hired;
let hanaCtx: SessionContext, ivanCtx: SessionContext, emmaCtx: SessionContext, ninaCtx: SessionContext, managerCtx: SessionContext, subjectCtx: SessionContext;
const measured: Record<string, unknown> = {};
let day = 0;
/** A fresh weekday per application, so no two requests overlap. */
function nextDate() {
  const d = new Date(Date.UTC(2027, 2, 1));
  let n = day++;
  while (true) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) { if (n === 0) return d.toISOString().slice(0, 10); n--; }
    d.setUTCDate(d.getUTCDate() + 1);
  }
}

const hire = (name: string, companyId: string, departmentId: string) =>
  hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `obh_${randomUUID().slice(0, 8)}@t.local` },
    companyId, departmentId, employmentType: 'full_time', hiredOn: '2024-01-01',
  }) as Promise<Hired>;
const userFor = async (who: Hired, role: 'employee' | 'manager' | 'hr_admin', companyId: string | null = null) => {
  const [u] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId: who.personId })
    .returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: u.id, companyId, role });
  return u.id;
};
const ctxOf = (userId: string, who: Hired, role: string, companyId: string | null = null): SessionContext =>
  ({ tenantId: b.tenantId, userId, personId: who.personId, roles: [role], grants: [{ role, companyId }], entitlements: adminCtx(b).entitlements });
const reportsTo = (sub: Hired, mgr: Hired) => setReportingLine(adminCtx(b), {
  subordinateEmploymentId: sub.employmentId, managerEmploymentId: mgr.employmentId, lineType: 'administrative', validFrom: '2024-01-01',
});
const fileFor = (ctx: SessionContext, who: Hired, leaveTypeId = b.annualLeaveTypeId) => {
  const date = nextDate();
  // 2027 dates, judged on a fixed tenant day inside that year: an employee may not apply into a leave year not yet open.
  return requestLeave(ctx, { employmentId: who.employmentId, leaveTypeId, startDate: date, endDate: date, today: '2027-02-15' });
};
const steps = (leaveRequestId: string) => owner.db.select().from(schema.leaveApprovalStep)
  .where(eq(schema.leaveApprovalStep.leaveRequestId, leaveRequestId)).orderBy(asc(schema.leaveApprovalStep.stepIndex));
const requestRow = async (leaveRequestId: string) =>
  (await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, leaveRequestId)))[0];
const events = (leaveRequestId: string, eventType: string) => owner.db.select().from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.aggregateId, leaveRequestId), eq(schema.domainEvent.eventType, eventType)));
const onBehalf = (ctx: SessionContext, leaveRequestId: string, approver: Hired, extra: Partial<Parameters<typeof decideLeaveOnBehalf>[1]> = {}) =>
  decideLeaveOnBehalf(ctx, { leaveRequestId, onBehalfOfEmploymentId: approver.employmentId, decision: 'approved', note: 'Approver on annual leave', expectedStepIndex: 0, ...extra });
const refusal = async (work: Promise<unknown>) => {
  try { await work; } catch (e) { return e instanceof LeaveOnBehalfError ? e.code : e instanceof LeaveStaleStepError ? 'stale' : e instanceof MissingRejectReasonError ? 'rejectReason' : String(e); }
  return 'no refusal';
};

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  [{ id: companyB }] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Orchid Sdn Bhd' }).returning({ id: schema.company.id });
  [{ id: deptB }] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: companyB, name: 'Fictional Orchid Ops' }).returning({ id: schema.department.id });
  subject = await hire('Aina Fictional', b.companyId, b.deptA);
  manager = await hire('Bakri Fictional', b.companyId, b.deptA);
  hana = await hire('Hana Fictional', b.companyId, b.deptB);
  ivan = await hire('Ivan Fictional', b.companyId, b.deptB);
  emma = await hire('Emma Fictional', b.companyId, b.deptA);
  nina = await hire('Nina Fictional', b.companyId, b.deptB);
  subjectB = await hire('Chong Fictional', companyB, deptB);
  managerB = await hire('Devi Fictional', companyB, deptB);
  await reportsTo(subject, manager); await reportsTo(ivan, manager); await reportsTo(emma, manager); await reportsTo(subjectB, managerB);
  hanaCtx = ctxOf(await userFor(hana, 'hr_admin'), hana, 'hr_admin');
  ivanCtx = ctxOf(await userFor(ivan, 'hr_admin'), ivan, 'hr_admin');
  emmaCtx = ctxOf(await userFor(emma, 'employee'), emma, 'employee');
  ninaCtx = ctxOf(await userFor(nina, 'hr_admin', b.companyId), nina, 'hr_admin', b.companyId);
  managerCtx = ctxOf(await userFor(manager, 'manager'), manager, 'manager');
  subjectCtx = ctxOf(await userFor(subject, 'employee'), subject, 'employee');
  for (const who of [subject, ivan, emma, subjectB]) {
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: who.employmentId, leaveTypeId: b.annualLeaveTypeId,
      entryType: 'accrual', days: '60.00', effectiveOn: '2027-01-01' });
  }
  // Company B approves at one level (Direct Superior: no step rows); company A keeps the built-in manager → HR chain.
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: companyB, levels: ['direct_manager'] });
}, 600_000);
afterAll(async () => { console.log('LEAVE_ON_BEHALF_BUDGET_SUMMARY ' + JSON.stringify(measured)); await closeAll(); });

describe('60c7dca0 Request on Behalf', () => {
  it('files through the ordinary chain, never auto-approved, and records who filed it', async () => {
    const { leaveRequestId } = await fileFor(hanaCtx, subject);
    const row = await requestRow(leaveRequestId);
    expect(row.status).toBe('pending');
    expect(row.submittedByUserId).toBe(hanaCtx.userId);
    expect(row.submittedByEmploymentId).toBe(hana.employmentId);
    expect((await steps(leaveRequestId)).map((s) => [s.approverKind, s.status])).toEqual([['direct_manager', 'pending'], ['hr_admin', 'pending']]);
    const [submitted] = await events(leaveRequestId, 'leave-request.submitted');
    expect(submitted.payload).toMatchObject({ submittedOnBehalf: true, submittedByEmploymentId: hana.employmentId });
    // The employee's own application records no submitter, and its payload has no on-behalf keys.
    const own = await fileFor(subjectCtx, subject);
    expect((await requestRow(own.leaveRequestId)).submittedByUserId).toBeNull();
    const [ownSubmitted] = await events(own.leaveRequestId, 'leave-request.submitted');
    expect(ownSubmitted.payload).not.toHaveProperty('submittedOnBehalf');
    // The employee's own trail says who filed it.
    const trail = (await ownLeaveApprovalTrails(subjectCtx, [leaveRequestId])).get(leaveRequestId);
    expect(trail?.submittedByName).toBe('Hana Fictional');
    expect((await ownLeaveApprovalTrails(subjectCtx, [own.leaveRequestId])).get(own.leaveRequestId)?.submittedByName).toBeUndefined();
  });

  it('lists only other active employees of permitted companies, and nobody without the key', async () => {
    const all = await searchLeaveOnBehalfPeople(hanaCtx, { purpose: 'request', query: 'Fictional' });
    const names = all.rows.map((r) => r.name);
    expect(names).toContain('Aina Fictional');
    expect(names).toContain('Chong Fictional');
    expect(names).not.toContain('Hana Fictional');
    expect(names).toEqual([...names].sort());
    const narrow = await searchLeaveOnBehalfPeople(ninaCtx, { purpose: 'request', query: 'Fictional' });
    expect(narrow.rows.map((r) => r.name)).toContain('Aina Fictional');
    expect(narrow.rows.map((r) => r.name)).not.toContain('Chong Fictional');
    expect((await searchLeaveOnBehalfPeople(emmaCtx, { purpose: 'request', query: 'Fictional' })).rows).toEqual([]);
  });
});

describe('60c7dca0 Approve on Behalf', () => {
  it('decides only the current step for the named approver and records it on the step, the history and the trail', async () => {
    const { leaveRequestId } = await fileFor(subjectCtx, subject);
    expect(await leaveOnBehalfApprovals(ivanCtx, manager.employmentId)).toMatchObject({
      approver: { employmentId: manager.employmentId }, requests: expect.arrayContaining([expect.objectContaining({ id: leaveRequestId, turn: { stepIndex: 0, submittedByCaller: false } })]),
    });
    const out = await onBehalf(ivanCtx, leaveRequestId, manager);
    expect(out).toMatchObject({ status: 'pending' });
    const [first, second] = await steps(leaveRequestId);
    expect(first).toMatchObject({ status: 'approved', actingMode: 'on_behalf', onBehalfOfEmploymentId: manager.employmentId, decidedByUserId: ivanCtx.userId });
    expect(second).toMatchObject({ status: 'pending', actingMode: null });
    expect((await requestRow(leaveRequestId)).status).toBe('pending');
    // The step event carries the acting record; the approver's information-only event names them.
    const [stepEvent] = await events(leaveRequestId, 'leave-request.step.approved');
    expect(stepEvent.payload).toMatchObject({ actingMode: 'on_behalf', onBehalfOfEmploymentId: manager.employmentId, actingNote: 'Approver on annual leave' });
    const [notice] = await events(leaveRequestId, 'leave-request.on-behalf-decided');
    expect(notice.subjectEmploymentId).toBe(manager.employmentId);
    expect(notice.payload).toMatchObject({ decision: 'approved', step: 0, deciderEmploymentId: ivan.employmentId, actingNote: 'Approver on annual leave' });
    // The HR step is not the manager's: it cannot be decided on his behalf, and stays the ordinary HR decision.
    expect(await refusal(onBehalf(ivanCtx, leaveRequestId, manager, { expectedStepIndex: 1 }))).toBe('notApprover');
    await decideLeave(hanaCtx, { leaveRequestId, decision: 'approved' });
    const final = await requestRow(leaveRequestId);
    expect(final).toMatchObject({ status: 'approved', decidedActingMode: 'assigned', decidedByUserId: hanaCtx.userId });
    // Approval history: the stored approver, labelled; the assigned HR decision names nobody.
    const { rows } = await approvalHistoryPage(hanaCtx, { module: 'leave' }, parseKeysetPageQuery({ size: '50' }));
    const items = shapeApprovalHistoryItems(rows.filter((r) => r.aggregateId === leaveRequestId));
    const step = items.find((i) => i.actionKey === 'stepApproved');
    expect(step).toMatchObject({ actingMode: 'on_behalf', onBehalfOfName: 'Bakri Fictional', deciderName: 'Ivan Fictional' });
    const finalItem = items.find((i) => i.actionKey === 'approved');
    expect(finalItem).toMatchObject({ actingMode: 'assigned', onBehalfOfName: null });
    // The employee's trail: level 1 decided by Ivan on behalf of Bakri.
    const trail = (await ownLeaveApprovalTrails(subjectCtx, [leaveRequestId])).get(leaveRequestId)!;
    expect(trail.steps[0]).toMatchObject({ decidedByName: 'Ivan Fictional', actingMode: 'on_behalf', onBehalfOfName: 'Bakri Fictional' });
    expect(trail.steps[1]).toMatchObject({ actingMode: 'assigned' });
  });

  it('rejects on behalf with a reason, and decides a one-level application (no steps) on the request itself', async () => {
    const { leaveRequestId } = await fileFor(subjectCtx, subject);
    await onBehalf(ivanCtx, leaveRequestId, manager, { decision: 'rejected', rejectReason: 'Year-end freeze' });
    expect(await requestRow(leaveRequestId)).toMatchObject({ status: 'rejected', decidedActingMode: 'on_behalf',
      decidedOnBehalfOfEmploymentId: manager.employmentId, decidedByUserId: ivanCtx.userId, decidedByEmploymentId: ivan.employmentId });
    const single = await fileFor(adminCtx(b), subjectB);
    expect(await steps(single.leaveRequestId)).toHaveLength(0);
    await onBehalf(ivanCtx, single.leaveRequestId, managerB, { expectedStepIndex: null });
    expect(await requestRow(single.leaveRequestId)).toMatchObject({ status: 'approved', decidedActingMode: 'on_behalf', decidedOnBehalfOfEmploymentId: managerB.employmentId });
  });

  it('records ordinary decisions as assigned (the routed approver) or administrator (HR, for the approver)', async () => {
    const byManager = await fileFor(subjectCtx, subject);
    await decideLeave(managerCtx, { leaveRequestId: byManager.leaveRequestId, decision: 'approved' });
    expect((await steps(byManager.leaveRequestId))[0]).toMatchObject({ actingMode: 'assigned', decidedByUserId: managerCtx.userId });
    const byHr = await fileFor(subjectCtx, subject);
    await decideLeave(hanaCtx, { leaveRequestId: byHr.leaveRequestId, decision: 'approved' });
    expect((await steps(byHr.leaveRequestId))[0]).toMatchObject({ actingMode: 'administrator', onBehalfOfEmploymentId: manager.employmentId });
  });

  it('refuses each of the ten cases and changes nothing', async () => {
    const { leaveRequestId } = await fileFor(subjectCtx, subject);
    expect(await refusal(onBehalf(emmaCtx, leaveRequestId, manager))).toBe('notAllowed');
    // Another company: the same answer as an application that does not exist.
    const inB = await fileFor(adminCtx(b), subjectB);
    expect(await refusal(onBehalf(ninaCtx, inB.leaveRequestId, managerB, { expectedStepIndex: null }))).toBe('notFound');
    expect(await refusal(onBehalf(ninaCtx, randomUUID(), managerB))).toBe('notFound');
    // The caller is the employee.
    const ivansOwn = await fileFor(ivanCtx, ivan);
    expect(await refusal(onBehalf(ivanCtx, ivansOwn.leaveRequestId, manager))).toBe('self');
    // The named person is not an approver of the current step.
    expect(await refusal(onBehalf(ivanCtx, leaveRequestId, hana))).toBe('notApprover');
    // A stale step.
    expect(await refusal(onBehalf(ivanCtx, leaveRequestId, manager, { expectedStepIndex: 1 }))).toBe('stale');
    // A rejection without a reason, and no note.
    expect(await refusal(onBehalf(ivanCtx, leaveRequestId, manager, { decision: 'rejected' }))).toBe('rejectReason');
    expect(await refusal(onBehalf(ivanCtx, leaveRequestId, manager, { note: '   ' }))).toBe('noteRequired');
    // The caller filed it on the employee's behalf.
    const filedByHana = await fileFor(hanaCtx, subject);
    expect(await refusal(onBehalf(hanaCtx, filedByHana.leaveRequestId, manager))).toBe('submitter');
    // The caller is the named approver (the manager is given the key for this case only).
    const [grant] = await owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: b.tenantId, permissionKey: 'leave.approve_on_behalf', role: 'manager', allowed: true })
      .returning({ id: schema.payrollPermissionGrant.id });
    try {
      expect(await refusal(onBehalf(managerCtx, leaveRequestId, manager))).toBe('isApprover');
    } finally {
      await owner.db.delete(schema.payrollPermissionGrant).where(eq(schema.payrollPermissionGrant.id, grant.id));
    }
    // Nothing above decided anything.
    for (const id of [leaveRequestId, inB.leaveRequestId, ivansOwn.leaveRequestId, filedByHana.leaveRequestId]) {
      expect((await requestRow(id)).status).toBe('pending');
      expect((await steps(id)).every((s) => s.status === 'pending' && s.actingMode == null)).toBe(true);
    }
    // Not pending.
    await onBehalf(ivanCtx, leaveRequestId, manager);
    await decideLeave(hanaCtx, { leaveRequestId, decision: 'approved' });
    expect(await refusal(onBehalf(ivanCtx, leaveRequestId, manager, { expectedStepIndex: null }))).toBe('notPending');
  });
});

describe('60c7dca0 read budgets', () => {
  const render = (Page: typeof RequestOnBehalfPage | typeof ApproveOnBehalfPage, sp: Record<string, string>) =>
    serverTreeSnapshot(createElement(Page as never, { searchParams: Promise.resolve(sp) }));
  async function measure<T>(label: keyof typeof BUDGETS, ctx: SessionContext, work: () => Promise<T>) {
    state.session = ctx;
    const observed = await observeStatements(work);
    const row = { label, transactions: observed.transactions, statements: observed.statements.length, ms: Math.round(observed.ms) };
    console.log('LEAVE_ON_BEHALF_BUDGET ' + JSON.stringify(row));
    measured[label] = row;
    expect(row.transactions, `${label} transactions`).toBeGreaterThan(0);
    expect(row.transactions, `${label} transactions`).toBeLessThanOrEqual(BUDGETS[label].transactions);
    expect(row.statements, `${label} statements`).toBeLessThanOrEqual(BUDGETS[label].statements);
    return { ...observed, row };
  }

  it('renders both pages within budget; the queue does not grow with its rows; no key shows the permission note', async () => {
    const picker = await measure('requestPicker', hanaCtx, () => render(RequestOnBehalfPage, { q: 'Aina' }));
    expect(JSON.stringify(picker.result)).toContain(subject.employmentId);
    const form = await measure('requestForm', hanaCtx, () => render(RequestOnBehalfPage, { employee: subject.employmentId }));
    expect(JSON.stringify(form.result)).toContain('leaveOnBehalf.banner');
    await measure('approvePicker', ivanCtx, () => render(ApproveOnBehalfPage, { q: 'Bakri' }));
    await fileFor(subjectCtx, subject);
    const one = await measure('approveQueue', ivanCtx, () => render(ApproveOnBehalfPage, { approver: manager.employmentId }));
    for (let i = 0; i < 4; i++) await fileFor(emmaCtx, emma);
    const five = await measure('approveQueue', ivanCtx, () => render(ApproveOnBehalfPage, { approver: manager.employmentId }));
    expect(five.row.statements, 'the queue is one read, whatever its length').toBe(one.row.statements);
    const shown = (tree: unknown) => JSON.stringify(tree).split('"type":"LeaveRequestDecision"').length - 1;
    expect(shown(one.result)).toBeGreaterThan(0);
    expect(shown(five.result)).toBe(shown(one.result) + 4);
    state.session = emmaCtx;
    const none = JSON.stringify(await render(ApproveOnBehalfPage, {}));
    expect(none).toContain('leaveOnBehalf.noPermission');
    expect(JSON.stringify(await render(RequestOnBehalfPage, {}))).toContain('leaveOnBehalf.noPermission');
  }, 300_000);

  it('runs both actions within budget, and the decision action answers with an address', async () => {
    const date = nextDate();
    const form = new FormData();
    for (const [k, v] of Object.entries({ employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: date, endDate: date, durationType: 'full_day' })) form.set(k, v);
    const filed = await measure('requestAction', hanaCtx, () => requestLeaveOnBehalfAction(form, true));
    expect(filed.result.error).toBeUndefined();
    expect(filed.result.redirectTo).toContain('/leave/on-behalf/request?employee=' + subject.employmentId);
    const [created] = await owner.db.select().from(schema.leaveRequest)
      .where(and(eq(schema.leaveRequest.employmentId, subject.employmentId), eq(schema.leaveRequest.startDate, date)));
    expect(created).toMatchObject({ status: 'pending', submittedByUserId: hanaCtx.userId });
    // Someone else's employee without the key is refused before any filing.
    state.session = emmaCtx;
    const refused = await requestLeaveOnBehalfAction(form, true);
    expect(refused.error).toBe('leaveOnBehalf.errors.notAllowed');

    const decide = new FormData();
    for (const [k, v] of Object.entries({ approver: manager.employmentId, id: created.id, decision: 'approved', expectedStep: '0', note: 'Manager travelling', sort: 'oldest' })) decide.set(k, v);
    const run = await measure('decideAction', ivanCtx, () => decideLeaveOnBehalfAction(decide));
    // 8c6b510b — back to the same approver, in the same order; the page draws itself again inside the app frame.
    expect(run.result).toEqual({ navigate: `/leave/on-behalf/approve?approver=${manager.employmentId}&sort=oldest&toast=leaveOnBehalf.stepRecorded`, refreshShellApprovals: true });
    expect((await steps(created.id))[0]).toMatchObject({ status: 'approved', actingMode: 'on_behalf' });
    // A refusal answers on the same screen with the error, never a crash.
    state.session = ivanCtx;
    expect(await decideLeaveOnBehalfAction(decide)).toEqual({ navigate: `/leave/on-behalf/approve?approver=${manager.employmentId}&sort=oldest&error=leaveOnBehalf.errors.stale` });
  }, 300_000);
});
