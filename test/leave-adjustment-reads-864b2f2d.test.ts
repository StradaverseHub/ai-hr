/**
 * 864b2f2d — WHICH ADJUSTMENTS ARE LISTED AND TO WHOM, WHAT ONE OF THEM DID, AND WHAT ONE WOULD DO.
 *
 * The reads of core/leave-adjustment-reads.ts against adjustments made through the real save. Every balance is compared
 * with an independent answer: `leaveBalancesTx` on the effective date, which is what an employee's balance page says.
 *
 * ONE DELIBERATE DIFFERENCE. For a REVERSED adjustment, Leave Management's Adjustment History shows another "before": its
 * figure includes the reversal, which is dated on the same effective date. The details here leave out every row of the
 * adjustment, its reversal too, so they go on saying what the adjustment did.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
}));

import AdjustmentHistoryPage from '../app/admin/leave-config/adjustments/history/page';
import NewAdjustmentPage from '../app/admin/leave-config/adjustments/new/page';
import AdjustmentsPage from '../app/admin/leave-config/adjustments/page';
import {
  applyLeaveAdjustmentAction,
  getAdjustmentReviewAction,
  listAdjustmentAudienceAction,
  previewLeaveAdjustmentAction,
  readLeaveAdjustmentDetailsAction,
  reverseLeaveAdjustmentAction,
} from '../app/admin/leave/adjustments/actions';
import {
  LeaveAdjustmentError,
  applyLeaveAdjustmentBatch,
  previewLeaveAdjustmentBatch,
  resolveAdjustmentTargets,
  reverseLeaveAdjustmentBatch,
} from '../core/leave-adjustment';
import {
  ADJUSTMENT_EMPLOYEE_PAGE,
  listAdjustmentAudience,
  listLeaveAdjustmentsPage,
  readLeaveAdjustmentDetails,
  reviewAdjustmentBalances,
  type AdjustmentAudience,
  type AdjustmentReviewLine,
  type LeaveAdjustmentLine,
} from '../core/leave-adjustment-reads';
import { hireEmployee } from '../core/org';
import { leaveBalancesTx } from '../core/read';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { addCalendarMonths, todayInKualaLumpur } from '../lib/hr-date';
import { RECENT_ADJUSTMENT_MONTHS, adjustmentFiltersInForce, type LeaveAdjustmentFilters } from '../lib/leave-adjustment-list';
import { parseKeysetPageQuery } from '../lib/pagination';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const ON = '2026-06-01';
const TODAY = todayInKualaLumpur();
let b: Base;
let secondCompanyId: string;
let secondDeptId: string;

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  const [company] = await owner.db.insert(schema.company)
    .values({ tenantId: b.tenantId, legalName: 'Fictional Second Sdn Bhd' }).returning({ id: schema.company.id });
  secondCompanyId = company.id;
  const [dept] = await owner.db.insert(schema.department)
    .values({ tenantId: b.tenantId, companyId: secondCompanyId, name: 'Second Operations' }).returning({ id: schema.department.id });
  secondDeptId = dept.id;
});
afterAll(closeAll);

const makeType = async (name: string): Promise<string> => {
  const [lt] = await owner.db.insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: name.replace(/\W/g, '').toUpperCase(), name, paid: true }).returning({ id: schema.leaveType.id });
  return lt.id;
};
async function hire(name: string, o: { code?: string; second?: boolean; hiredOn?: string } = {}): Promise<string> {
  const e = await hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `adj_${randomUUID().slice(0, 8)}@t.local` },
    companyId: o.second ? secondCompanyId : b.companyId,
    departmentId: o.second ? secondDeptId : b.deptA,
    employmentType: 'full_time',
    hiredOn: o.hiredOn ?? '2020-01-01',
  });
  if (o.code) await owner.db.update(schema.employment).set({ employeeCode: o.code }).where(eq(schema.employment.id, e.employmentId));
  return e.employmentId;
}
/** A separate login whose HR administrator role was given for exactly these companies. */
async function hrOf(...companyIds: string[]): Promise<SessionContext> {
  const userId = await createAppUser(b.tenantId, null, 'hr_admin');
  await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId, userId));
  await owner.db.insert(schema.roleAssignment)
    .values(companyIds.map((companyId) => ({ tenantId: b.tenantId, appUserId: userId, companyId, role: 'hr_admin' as const })));
  return { ...adminCtx(b), userId, grants: companyIds.map((companyId) => ({ role: 'hr_admin', companyId })) };
}
/** Group HR with a name of their own. */
async function officer(name: string): Promise<SessionContext> {
  const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, await hire(name)));
  return { ...adminCtx(b), userId: await createAppUser(b.tenantId, personId, 'hr_admin') };
}
const adjust = async (
  leaveTypeIds: string[], employmentIds: string[],
  o: { days?: number; effectiveOn?: string; reason?: string; by?: SessionContext } = {},
): Promise<string> =>
  (await applyLeaveAdjustmentBatch(o.by ?? adminCtx(b), {
    leaveTypeIds, employmentIds, days: o.days ?? 1, effectiveOn: o.effectiveOn ?? ON, reason: o.reason ?? 'Goodwill days', targetMode: 'individual',
  })).batchId;
const madeAt = (batchId: string, at: string) =>
  owner.db.update(schema.leaveAdjustmentBatch).set({ createdAt: new Date(at) }).where(eq(schema.leaveAdjustmentBatch.id, batchId));
/** The balance is frozen for encashment, so an adjustment leaves it alone. */
async function freeze(employmentId: string, leaveTypeId: string): Promise<void> {
  const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, employmentId));
  const [resignation] = await owner.db.insert(schema.resignationRequest)
    .values({ tenantId: b.tenantId, employmentId, personId, lastWorkingDay: '2026-12-31', status: 'accepted' })
    .returning({ id: schema.resignationRequest.id });
  await owner.db.insert(schema.leaveEncashmentSnapshot).values({
    tenantId: b.tenantId, employmentId, resignationRequestId: resignation.id, leaveTypeId,
    balanceDays: '5.00', encashableDays: '5.00', calculatedAsOf: ON, status: 'frozen',
  });
}

const list = (ctx: SessionContext, filters: LeaveAdjustmentFilters = {}, at: Record<string, string> = {}) =>
  listLeaveAdjustmentsPage(ctx, filters, parseKeysetPageQuery(at));
const listed = async (filters: LeaveAdjustmentFilters, ctx = adminCtx(b)) => (await list(ctx, filters)).rows.map((r) => r.id);
/** What an employee's balance page says on a day. */
const balanceOn = (employmentId: string, leaveTypeId: string, asOf: string): Promise<number> =>
  withTenant(adminCtx(b), async (tx) =>
    (await leaveBalancesTx(tx, adminCtx(b), employmentId, undefined, { asOf })).find((r) => r.leaveTypeId === leaveTypeId)?.balance ?? 0);

describe('the list', () => {
  it('one adjustment of three leave types and two employees is one row, with who made it and how many employees', async () => {
    const annual = await makeType('Fictional Annual'), medical = await makeType('Fictional Medical'), study = await makeType('Fictional Study');
    const people = [await hire('Fictional One'), await hire('Fictional Two')];
    const id = await adjust([study, annual, medical], people, { days: -1.5, reason: 'Study days moved', by: await officer('Fictional Officer') });

    const page = await list(adminCtx(b));
    expect(page.total).toEqual({ count: 1, capped: false });
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toEqual({
      id, adjustedOn: TODAY, leaveTypes: ['Fictional Annual', 'Fictional Medical', 'Fictional Study'], reason: 'Study days moved',
      days: -1.5, effectiveOn: ON, employees: 2, adjustedBy: 'Fictional Officer', reversed: false, reversible: true,
    });
    expect((await readLeaveAdjustmentDetails(adminCtx(b), { id })).details?.adjustedBy).toBe('Fictional Officer');
  });

  it('a reversed adjustment stays one row with the same figures, marked reversed', async () => {
    const t = await makeType('Fictional Annual');
    const id = await adjust([t], [await hire('Fictional One'), await hire('Fictional Two')], { days: 2 });
    await reverseLeaveAdjustmentBatch(adminCtx(b), { batchId: id });
    expect((await list(adminCtx(b))).rows).toMatchObject([{ id, employees: 2, days: 2, reason: 'Goodwill days', reversed: true, leaveTypes: ['Fictional Annual'] }]);
  });

  it('each filter alone, and together', async () => {
    const annual = await makeType('Fictional Annual'), medical = await makeType('Fictional Medical');
    const mei = await hire('Fictional Mei Ling', { code: 'EMP-0008' }), arif = await hire('Fictional Arif', { code: 'EMP-0109', second: true });
    const added = await adjust([annual], [mei], { days: 1 });
    const deducted = await adjust([medical], [arif], { days: -2 });
    const both = await adjust([annual, medical], [mei, arif], { days: 3 });
    await madeAt(added, '2026-03-10T00:00:00+08:00');
    await madeAt(deducted, '2026-03-11T23:59:59+08:00');
    await madeAt(both, '2026-03-12T00:00:00+08:00');

    expect(await listed({})).toEqual([both, deducted, added]);
    expect(await listed({ companyId: b.companyId })).toEqual([both, added]);
    expect(await listed({ companyId: secondCompanyId })).toEqual([both, deducted]);
    expect(await listed({ leaveTypeId: annual })).toEqual([both, added]);
    expect(await listed({ direction: 'add' })).toEqual([both, added]);
    expect(await listed({ direction: 'deduct' })).toEqual([deducted]);
    // Both ends are whole Malaysian days.
    expect(await listed({ from: '2026-03-11' })).toEqual([both, deducted]);
    expect(await listed({ to: '2026-03-11' })).toEqual([deducted, added]);
    expect(await listed({ from: '2026-03-11', to: '2026-03-11' })).toEqual([deducted]);
    expect(await listed({ search: 'mei' })).toEqual([both, added]);
    expect(await listed({ search: 'emp 0109' }), 'an Employee ID however it is spaced').toEqual([both, deducted]);
    expect(await listed({ search: '%' }), 'a wildcard is a character').toEqual([]);
    expect(await listed({ companyId: secondCompanyId, leaveTypeId: medical, direction: 'deduct', from: '2026-03-11', to: '2026-03-12', search: 'arif' }))
      .toEqual([deducted]);
    // An employee of the other company is not made to match by somebody else in the same adjustment.
    expect(await listed({ companyId: b.companyId, search: 'arif' })).toEqual([]);
    expect((await list(adminCtx(b), { companyId: secondCompanyId })).total).toEqual({ count: 2, capped: false });
  });

  it('leave type and employee must hold for the same balance: one that was skipped is not a match', async () => {
    const annual = await makeType('Fictional Annual'), medical = await makeType('Fictional Medical');
    const leaver = await hire('Fictional Leaver'), stayer = await hire('Fictional Stayer');
    await freeze(leaver, annual);
    const id = await adjust([annual, medical], [leaver, stayer]);
    expect(await listed({ leaveTypeId: annual, search: 'stayer' })).toEqual([id]);
    expect(await listed({ leaveTypeId: medical, search: 'leaver' })).toEqual([id]);
    expect(await listed({ leaveTypeId: annual, search: 'leaver' })).toEqual([]);
  });

  it('the landing page starts 12 months ago, to the day; View History has what is older', async () => {
    const t = await makeType('Fictional Annual'), one = await hire('Fictional One');
    const first = addCalendarMonths(TODAY, -RECENT_ADJUSTMENT_MONTHS);
    const inside = await adjust([t], [one]), older = await adjust([t], [one]);
    await madeAt(inside, `${first}T00:00:00+08:00`);
    await madeAt(older, new Date(Date.parse(`${first}T00:00:00+08:00`) - 1000).toISOString());

    expect(await listed(adjustmentFiltersInForce({}, 'recent', TODAY))).toEqual([inside]);
    expect(await listed(adjustmentFiltersInForce({}, 'history', TODAY))).toEqual([inside, older]);
    // A date HR chooses replaces the limit.
    expect(await listed(adjustmentFiltersInForce({ to: addCalendarMonths(first, -1) }, 'recent', TODAY))).toEqual([]);
    expect(await listed(adjustmentFiltersInForce({ from: addCalendarMonths(first, -1) }, 'recent', TODAY))).toEqual([inside, older]);
  });

  it('pages without repeating or losing one, forwards and back, and counts them all', async () => {
    const t = await makeType('Fictional Annual'), one = await hire('Fictional One');
    const made: string[] = [];
    for (let i = 0; i < 28; i++) made.unshift(await adjust([t], [one], { reason: `Adjustment ${i}` }));
    // Two made at the same moment still have an order.
    await madeAt(made[24], '2026-01-05T09:00:00+08:00');
    await madeAt(made[25], '2026-01-05T09:00:00+08:00');
    await madeAt(made[26], '2026-01-04T09:00:00+08:00');
    await madeAt(made[27], '2026-01-03T09:00:00+08:00');

    const first = await list(adminCtx(b));
    expect(first.rows).toHaveLength(25);
    expect(first).toMatchObject({ total: { count: 28, capped: false }, hasPrev: false, hasNext: true });
    const second = await list(adminCtx(b), {}, { page: '1', after: first.rows[24].id });
    expect(second).toMatchObject({ hasPrev: true, hasNext: false, anchorFound: true });
    const seen = [...first.rows, ...second.rows].map((r) => r.id);
    expect(new Set(seen)).toEqual(new Set(made));
    expect(seen).toHaveLength(28);
    expect(seen.slice(0, 24)).toEqual(made.slice(0, 24));
    expect(seen.slice(26)).toEqual(made.slice(26));
    const back = await list(adminCtx(b), {}, { page: '0', before: second.rows[0].id });
    expect(back.rows.map((r) => r.id)).toEqual(first.rows.map((r) => r.id));
  });

  it('one that wrote nothing is listed for the person who made it and for group HR, with its leave type', async () => {
    const annual = await makeType('Fictional Annual'), medical = await makeType('Fictional Medical'), leaver = await hire('Fictional Leaver');
    await freeze(leaver, annual);
    const maker = await hrOf(b.companyId);
    const id = await adjust([annual], [leaver], { by: maker });
    expect((await list(maker)).rows).toMatchObject([{ id, employees: 0, leaveTypes: ['Fictional Annual'] }]);
    expect((await list(adminCtx(b))).rows).toMatchObject([{ id, employees: 0, leaveTypes: ['Fictional Annual'] }]);
    expect(await listed({ leaveTypeId: annual })).toEqual([id]);
    expect(await listed({ leaveTypeId: medical })).toEqual([]);
    expect(await listed({ companyId: b.companyId }), 'it reached nobody there').toEqual([]);
    expect((await list(await hrOf(b.companyId))).rows).toEqual([]);
  });
});

describe('who sees an adjustment', () => {
  it('an administrator of one company sees nothing of an adjustment that has none of their employees', async () => {
    const t = await makeType('Fictional Annual');
    const own = await adjust([t], [await hire('Fictional Own')], { reason: 'Own company days' });
    const other = await adjust([t], [await hire('Fictional Hidden', { second: true })], { reason: 'Hidden company days' });
    const hr = await hrOf(b.companyId);

    const page = await list(hr);
    expect(page.rows.map((r) => r.id)).toEqual([own]);
    expect(page.total).toEqual({ count: 1, capped: false });
    expect(JSON.stringify(page)).not.toMatch(/Hidden/);
    for (const filters of [{ companyId: secondCompanyId }, { search: 'hidden' }] as const) {
      expect(await list(hr, filters)).toMatchObject({ rows: [], total: { count: 0, capped: false } });
    }
    // By its address too, and it is told apart from nothing at all by neither the answer nor its shape.
    const refused = await readLeaveAdjustmentDetails(hr, { id: other });
    expect(refused).toEqual({ details: null, rows: [], next: null, total: { count: 0, capped: false } });
    expect(await readLeaveAdjustmentDetails(hr, { id: randomUUID() })).toEqual(refused);
    expect(await readLeaveAdjustmentDetails(hr, { id: 'not-an-id' })).toEqual(refused);
    // Non-vacuous: group HR opens the same one.
    expect((await readLeaveAdjustmentDetails(adminCtx(b), { id: other })).details?.employees).toBe(1);
  });

  it('an adjustment of two companies shows that administrator only their own employees, and cannot be reversed by them', async () => {
    const t = await makeType('Fictional Annual');
    const id = await adjust([t], [await hire('Fictional Own'), await hire('Fictional Hidden', { second: true })], { days: 2 });
    const hr = await hrOf(b.companyId);
    expect((await list(hr)).rows).toMatchObject([{ id, employees: 1, reversible: false }]);

    const seen = await readLeaveAdjustmentDetails(hr, { id });
    expect(seen.details).toMatchObject({ employees: 1, reversible: false, skipped: null });
    expect(seen.rows.map((r) => r.name)).toEqual(['Fictional Own']);
    expect(seen.total).toEqual({ count: 1, capped: false });
    expect(JSON.stringify(seen)).not.toMatch(/Hidden/);
    expect(await readLeaveAdjustmentDetails(hr, { id, search: 'hidden' })).toMatchObject({ rows: [], total: { count: 0 } });
    // The row, the panel and the save give one answer (the save's own tests are in leave-adjustment-batch.test.ts).
    await expect(reverseLeaveAdjustmentBatch(hr, { batchId: id })).rejects.toThrow(/employees you do not have access to/);
    const both = await hrOf(b.companyId, secondCompanyId);
    expect((await list(both)).rows).toMatchObject([{ id, employees: 2, reversible: true }]);
    expect(await reverseLeaveAdjustmentBatch(both, { batchId: id })).toEqual({ reversed: 2 });
  });

  it('one whose records a reset removed is left to group HR', async () => {
    const t = await makeType('Fictional Annual');
    const id = await adjust([t], [await hire('Fictional Own')]);
    const hr = await hrOf(b.companyId);
    expect(await listed({}, hr)).toEqual([id]);
    await owner.db.delete(schema.leaveLedger).where(eq(schema.leaveLedger.adjustmentBatchId, id));
    expect(await listed({}, hr)).toEqual([]);
    expect((await list(adminCtx(b))).rows).toMatchObject([{ id, employees: 0, leaveTypes: ['Fictional Annual'], reversible: true }]);
  });

  it('another tenant sees none of it', async () => {
    const t = await makeType('Fictional Annual');
    const id = await adjust([t], [await hire('Fictional Own')]);
    const [other] = await owner.db.insert(schema.tenant)
      .values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional Other Group' }).returning({ id: schema.tenant.id });
    const userId = await createAppUser(other.id, null, 'hr_admin');
    const stranger: SessionContext = { ...adminCtx(b), tenantId: other.id, userId };
    expect(await list(stranger)).toMatchObject({ rows: [], total: { count: 0 } });
    expect((await readLeaveAdjustmentDetails(stranger, { id })).details).toBeNull();
  });

  it('an employee and a manager are refused by every page, every action and every read', async () => {
    const t = await makeType('Fictional Annual'), one = await hire('Fictional Own');
    const id = await adjust([t], [one]);
    const audience: AdjustmentAudience = { targetMode: 'criteria', criteria: {}, employmentIds: [], effectiveOn: ON };
    const asked = { ...audience, criteria: {}, leaveTypeIds: [t], days: 1, search: '', after: null };
    const form = new FormData();
    for (const [k, v] of [['leaveTypeIds', t], ['days', '1'], ['effectiveOn', ON], ['reason', 'No'], ['targetMode', 'individual'], ['employmentIds', one], ['batchId', id]]) form.append(k, v);
    const before = await owner.db.select().from(schema.leaveLedger);
    for (const role of ['employee', 'manager'] as const) {
      const ctx: SessionContext = { ...adminCtx(b), roles: [role], userId: await createAppUser(b.tenantId, null, role) };
      state.session = ctx;
      const searchParams = Promise.resolve({});
      const calls: Record<string, () => Promise<unknown>> = {
        list: () => AdjustmentsPage({ searchParams }),
        history: () => AdjustmentHistoryPage({ searchParams }),
        new: () => NewAdjustmentPage({ searchParams: Promise.resolve({}) }),
        apply: () => applyLeaveAdjustmentAction(form),
        reverse: () => reverseLeaveAdjustmentAction(form),
        preview: () => previewLeaveAdjustmentAction(asked),
        audience: () => listAdjustmentAudienceAction(asked),
        review: () => getAdjustmentReviewAction(asked),
        details: () => readLeaveAdjustmentDetailsAction({ id, search: '', after: null }),
      };
      for (const [name, call] of Object.entries(calls)) {
        const outcome = await call().then(() => 'answered', (e: Error) => e.message);
        expect(outcome, `${role} · ${name}`).toBe('NEXT_REDIRECT /');
      }
      for (const read of [
        () => list(ctx),
        () => readLeaveAdjustmentDetails(ctx, { id }),
        () => listAdjustmentAudience(ctx, audience),
        () => reviewAdjustmentBalances(ctx, { ...audience, leaveTypeIds: [t], days: 1 }),
      ]) await expect(read(), role).rejects.toBeInstanceOf(LeaveAdjustmentError);
    }
    expect(await owner.db.select().from(schema.leaveLedger)).toEqual(before);
  });
});

describe('the details of one adjustment', () => {
  it('previous and new are the employee’s balance on the effective date, before and after it', async () => {
    const annual = await makeType('Fictional Annual'), medical = await makeType('Fictional Medical'), one = await hire('Fictional One');
    await adjust([annual], [one], { days: 8, effectiveOn: '2026-01-01' });
    // The same day, and later: the first is in the balance on that day, the second is not.
    await adjust([annual], [one], { days: 0.5 });
    await adjust([annual], [one], { days: 4, effectiveOn: '2026-06-02' });
    const before = [await balanceOn(one, annual, ON), await balanceOn(one, medical, ON)];
    expect(before).toEqual([8.5, 0]);
    const id = await adjust([annual, medical], [one], { days: -1.5 });
    const after = [await balanceOn(one, annual, ON), await balanceOn(one, medical, ON)];

    const { rows, details, total, next } = await readLeaveAdjustmentDetails(adminCtx(b), { id });
    expect(rows.map(({ leaveType, previous, days, next: now }) => ({ leaveType, previous, days, now }))).toEqual([
      { leaveType: 'Fictional Annual', previous: before[0], days: -1.5, now: after[0] },
      { leaveType: 'Fictional Medical', previous: before[1], days: -1.5, now: after[1] },
    ]);
    expect(after).toEqual([7, -1.5]);
    expect({ total, next }).toEqual({ total: { count: 2, capped: false }, next: null });
    expect(details).toMatchObject({
      id, adjustedOn: TODAY, effectiveOn: ON, days: -1.5, employees: 1, leaveTypes: ['Fictional Annual', 'Fictional Medical'],
      reason: 'Goodwill days', reversal: null, reversible: true, skipped: 0,
    });
  });

  it('a reversed adjustment still shows what it did, with who reversed it and when', async () => {
    const t = await makeType('Fictional Annual'), one = await hire('Fictional One');
    await adjust([t], [one], { days: 8, effectiveOn: '2026-01-01' });
    const id = await adjust([t], [one], { days: 2 });
    const asMade = (await readLeaveAdjustmentDetails(adminCtx(b), { id })).rows;
    expect(asMade).toMatchObject([{ previous: 8, days: 2, next: 10 }]);
    await reverseLeaveAdjustmentBatch(await officer('Fictional Officer'), { batchId: id });
    expect(await balanceOn(one, t, ON)).toBe(8);
    const reversed = await readLeaveAdjustmentDetails(adminCtx(b), { id });
    expect(reversed.rows, 'one line, not one for the reversal too').toEqual(asMade);
    expect(reversed.details?.reversal).toEqual({ on: TODAY, by: 'Fictional Officer' });
  });

  it('says how many balances were left alone, and lists only those it changed', async () => {
    const t = await makeType('Fictional Annual'), leaver = await hire('Fictional Leaver'), stayer = await hire('Fictional Stayer');
    await freeze(leaver, t);
    const id = await adjust([t], [leaver, stayer]);
    const seen = await readLeaveAdjustmentDetails(adminCtx(b), { id });
    expect(seen.details).toMatchObject({ employees: 1, skipped: 1, reversible: true });
    expect(seen.rows.map((r) => r.name)).toEqual(['Fictional Stayer']);
  });

  it('pages and searches forty-five lines, each one right', async () => {
    const annual = await makeType('Fictional Annual'), t = await makeType('Fictional Study');
    const people = new Map<string, string>();
    // Two of them share a name, so the page cannot be cut by name alone.
    for (let i = 0; i < 45; i++) people.set(await hire(i < 2 ? 'Fictional Same Name' : `Fictional Person ${String(i).padStart(2, '0')}`, { code: `EMP-${1000 + i}` }), `EMP-${1000 + i}`);
    const ids = [...people.keys()];
    await adjust([t], ids.slice(0, 20), { days: 3, effectiveOn: '2026-02-01' });
    await adjust([annual], ids, { days: 9, effectiveOn: '2026-02-01' });
    const id = await adjust([t], ids, { days: 1 });

    const all: LeaveAdjustmentLine[] = [];
    let after: string | null = null;
    const sizes: number[] = [];
    do {
      const page = await readLeaveAdjustmentDetails(adminCtx(b), { id, after });
      expect(page.total).toEqual({ count: 45, capped: false });
      sizes.push(page.rows.length);
      all.push(...page.rows);
      after = page.next;
    } while (after);
    expect(sizes).toEqual([ADJUSTMENT_EMPLOYEE_PAGE, ADJUSTMENT_EMPLOYEE_PAGE, 5]);
    expect(new Set(all.map((r) => r.employeeCode))).toEqual(new Set(people.values()));
    expect(all.map((r) => r.name)).toEqual([...all.map((r) => r.name)].sort());
    const now = new Map<string, number>();
    for (const [employmentId, code] of [...people].slice(10, 30)) now.set(code, await balanceOn(employmentId, t, ON));
    expect(new Set(now.values()), 'non-vacuous: two different balances').toEqual(new Set([4, 1]));
    for (const line of all.filter((r) => now.has(r.employeeCode!))) {
      expect(line.next, line.employeeCode!).toBe(now.get(line.employeeCode!));
      expect(line.previous).toBe(line.next - 1);
    }
    const found = await readLeaveAdjustmentDetails(adminCtx(b), { id, search: 'emp1044' });
    expect(found).toMatchObject({ rows: [{ employeeCode: 'EMP-1044' }], total: { count: 1, capped: false }, next: null });
    expect(found.details?.employees, 'the facts are the adjustment’s, not the search’s').toBe(45);
    expect((await readLeaveAdjustmentDetails(adminCtx(b), { id, search: 'same name' })).rows).toHaveLength(2);
  });
});

describe('before it is applied', () => {
  const everyone: AdjustmentAudience = { targetMode: 'criteria', criteria: {}, employmentIds: [], effectiveOn: ON };

  it('View Employees lists exactly the people the save would adjust, on the same date', async () => {
    const early = await hire('Fictional Early'), late = await hire('Fictional Late', { hiredOn: '2026-09-01' });
    await hire('Fictional Second', { second: true });
    for (const effectiveOn of [ON, '2026-09-01']) {
      for (const criteria of [{}, { companyIds: [b.companyId] }]) {
        const input = { ...everyone, criteria, effectiveOn };
        const saved = await withTenant(adminCtx(b), (tx) => resolveAdjustmentTargets(tx, { criteria, effectiveOn }));
        const seen = await listAdjustmentAudience(adminCtx(b), input);
        expect(new Set(seen.rows.map((r) => r.id))).toEqual(new Set(saved));
        expect(seen.total.count).toBe(saved.length);
        expect(seen.total.count).toBe((await previewLeaveAdjustmentBatch(adminCtx(b), { ...input, leaveTypeIds: [] })).employees);
        expect(saved).toContain(early);
        expect(saved.includes(late)).toBe(effectiveOn === '2026-09-01');
      }
    }
  });

  it('shows the department of the effective date, searches, and pages past a shared name', async () => {
    const mover = await hire('Fictional Mover', { code: 'EMP-2000' });
    await owner.db.update(schema.assignment).set({ validTo: '2026-06-30' }).where(eq(schema.assignment.employmentId, mover));
    await owner.db.insert(schema.assignment)
      .values({ tenantId: b.tenantId, employmentId: mover, departmentId: b.deptB, employmentType: 'full_time', validFrom: '2026-07-01' });
    const names = new Map((await owner.db.select({ id: schema.department.id, name: schema.department.name }).from(schema.department)).map((d) => [d.id, d.name]));
    expect(names.get(b.deptA)).not.toBe(names.get(b.deptB));
    for (const [effectiveOn, department] of [[ON, names.get(b.deptA)!], ['2026-07-01', names.get(b.deptB)!]]) {
      const found = await listAdjustmentAudience(adminCtx(b), { ...everyone, effectiveOn, search: 'emp2000' });
      expect(found.rows).toMatchObject([{ id: mover, employeeCode: 'EMP-2000', department }]);
      expect(found.total).toEqual({ count: 1, capped: false });
    }

    for (let i = 0; i < 24; i++) await hire('Fictional Same Name');
    const first = await listAdjustmentAudience(adminCtx(b), { ...everyone, search: 'same name' });
    const second = await listAdjustmentAudience(adminCtx(b), { ...everyone, search: 'same name', after: first.next });
    expect([first.rows.length, second.rows.length, second.next]).toEqual([ADJUSTMENT_EMPLOYEE_PAGE, 4, null]);
    expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(24);
  });

  it('people picked one by one are only ever those this administrator may see', async () => {
    const own = await hire('Fictional Own'), hidden = await hire('Fictional Hidden', { second: true });
    const input: AdjustmentAudience = { targetMode: 'individual', criteria: {}, employmentIds: [own, hidden, randomUUID(), 'EMP-9'], effectiveOn: ON };
    expect((await listAdjustmentAudience(adminCtx(b), input)).total.count).toBe(2);
    const hr = await hrOf(b.companyId);
    expect(await listAdjustmentAudience(hr, input)).toMatchObject({ rows: [{ id: own }], total: { count: 1 }, next: null });
    expect(JSON.stringify(await listAdjustmentAudience(hr, everyone))).not.toMatch(/Hidden/);
    const t = await makeType('Fictional Annual');
    const review = await reviewAdjustmentBalances(hr, { ...input, leaveTypeIds: [t], days: 1 });
    expect(review.rows.map((r) => r.name)).toEqual(['Fictional Own']);
  });

  it('the review says what the details then show, balance for balance, and which one stays as it is', async () => {
    const annual = await makeType('Fictional Annual'), medical = await makeType('Fictional Medical');
    const people: string[] = [];
    for (let i = 0; i < 12; i++) people.push(await hire(`Fictional Person ${String(i).padStart(2, '0')}`, { code: `EMP-${3000 + i}` }));
    await adjust([annual], people.slice(0, 6), { days: 7.5, effectiveOn: '2026-01-01' });
    await adjust([medical], people.slice(3, 9), { days: 2, effectiveOn: ON });
    await freeze(people[4], annual);
    const input = { targetMode: 'individual' as const, criteria: {}, employmentIds: people, effectiveOn: ON, leaveTypeIds: [medical, annual], days: 1.5 };

    const reviewed: AdjustmentReviewLine[] = [];
    let after: unknown = null;
    do {
      const page = await reviewAdjustmentBalances(adminCtx(b), { ...input, after });
      expect(page.total).toEqual({ count: 24, capped: false });
      reviewed.push(...page.rows);
      after = page.next;
    } while (after);
    expect(reviewed).toHaveLength(24);
    expect(reviewed.filter((r) => r.frozen)).toMatchObject([{ employeeCode: 'EMP-3004', leaveType: 'Fictional Annual', previous: 7.5, next: 7.5 }]);

    const { batchId } = await applyLeaveAdjustmentBatch(adminCtx(b), { ...input, reason: 'As reviewed' });
    const lines: LeaveAdjustmentLine[] = [];
    let next: string | null = null;
    do {
      const page = await readLeaveAdjustmentDetails(adminCtx(b), { id: batchId, after: next });
      lines.push(...page.rows);
      next = page.next;
    } while (next);
    const facts = (r: { employeeCode: string | null; leaveType: string; previous: number; next: number }) => `${r.employeeCode} ${r.leaveType} ${r.previous} ${r.next}`;
    expect(lines.map(facts)).toEqual(reviewed.filter((r) => !r.frozen).map(facts));
    expect(lines).toHaveLength(23);
    expect(await reviewAdjustmentBalances(adminCtx(b), { ...input, search: 'emp3011' })).toMatchObject({ total: { count: 2 }, rows: [{ employeeCode: 'EMP-3011' }, { employeeCode: 'EMP-3011' }] });
  });

  it('asks nothing of a date, an amount or a leave type that is not one', async () => {
    const t = await makeType('Fictional Annual');
    await hire('Fictional One');
    const none = { rows: [], next: null, total: { count: 0, capped: false } };
    expect(await listAdjustmentAudience(adminCtx(b), { ...everyone, effectiveOn: '2026-02-30' })).toEqual(none);
    const wrong: Partial<{ effectiveOn: string; days: number; leaveTypeIds: string[] }>[] = [
      { effectiveOn: '' }, { days: Number.NaN }, { leaveTypeIds: [] }, { leaveTypeIds: ['x'] },
    ];
    for (const bad of wrong) {
      expect(await reviewAdjustmentBalances(adminCtx(b), { ...everyone, leaveTypeIds: [t], days: 1, ...bad })).toEqual(none);
    }
  });
});
