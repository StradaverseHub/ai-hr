/**
 * Board ea12f4c1 — ENTITLEMENT TYPE, against a real database and through the action Basic Information posts to.
 *
 *  §1 which leave types refuse No Balance (owner decision D5): by the recorded role, by the seeded code only without one;
 *  §2 what saving No Balance writes (d5444f97 revision 5: "Allow Unpaid Leave" stays as it was, so the leave is paid or unpaid as
 *     HR set it), and that nothing is written when any part of it is refused (a closed payroll included);
 *  §3 what a No Balance type ignores (days held, a floor, a rule, a quota, a source, a table) and that all of it answers
 *     again once the type is Balance-Based;
 *  §4 the conditions saved under the removed "Who is eligible": byte for byte the same, and the same people refused;
 *  §5 who may save it: as for the setting beside it;
 *  §6 what gives days (Generate Entitlement, hiring, recalculation, the daily check) leaves the type out; a new type and a copy.
 *
 * That nothing changes for employees on the day of the release, case by case, is test/leave-entitlement-type-baseline-ea12f4c1
 * .test.ts, run on the code before the change and on this one. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { checkNoBalanceAction } from '../app/admin/leave-config/types/leave-type-check-actions';
import { archiveLeaveTypeAction, saveLeaveTypeTabAction, updateLeaveTypeAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { createLeaveType, duplicateLeaveType, setLeaveTypeRules, updateLeaveType } from '../core/admin';
import { setCompensation } from '../core/comp';
import { checkTenantEntitlementHealth } from '../core/entitlement-alarm';
import { createEntitlementTemplate } from '../core/entitlement-template';
import { adminCancelLeave, cancelOwnLeave, decideLeave, openLeaveYear, reprojectEntitlementForEmployment, requestLeave } from '../core/leave';
import { LeaveTypeNoBalanceError, noBalancePreview } from '../core/leave-no-balance';
import { hireEmployee } from '../core/org';
import { closeBatch, createBatch, generatePayslips } from '../core/payroll';
import { leaveTypeScreenIdentity, listEligibleLeaveTypesFor } from '../core/read';
import { NO_BALANCE_REFUSED_ROLES } from '../lib/leave-entitlement-type';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

// Judged on a fixed day: Monday 6 to Wednesday 8 July 2026.
const TODAY = '2026-06-15', MON = '2026-07-06', WED = '2026-07-08';
type TypeRow = typeof schema.leaveType.$inferInsert;
type Person = { personId: string; employmentId: string; ctx: SessionContext };
let b: Base, hr: SessionContext, other: { companyId: string; departmentId: string }, scoped: SessionContext;

const code = () => `FIC_${randomUUID().slice(0, 8).toUpperCase()}`;
const addType = async (over: Partial<TypeRow> = {}) =>
  (await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: code(), name: `Fictional ${randomUUID().slice(0, 6)}`, paid: false, counting: 'working_days', ...over })
    .returning({ id: schema.leaveType.id }))[0]!.id;
const row = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!;
/** Every column as Postgres writes it, so "unchanged" is byte for byte. */
const columns = async (id: string) => (await owner.db.execute<{ j: string }>(sql`select to_jsonb(t)::text as j from public.leave_type t where t.id = ${id}::uuid`))[0]!.j;
const give = (employmentId: string, leaveTypeId: string, days: number) => owner.db.insert(schema.leaveLedger).values({
  tenantId: b.tenantId, employmentId, leaveTypeId, entryType: days < 0 ? 'debit' : 'accrual', days: days.toFixed(2), effectiveOn: '2026-01-01' });
const ledger = () => owner.db.select().from(schema.leaveLedger).orderBy(asc(schema.leaveLedger.id));
const events = (id: string) => owner.db.select().from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.aggregateId, id), eq(schema.domainEvent.eventType, 'leave-type.updated'))).orderBy(desc(schema.domainEvent.sequence));

/** What the Basic Information card posts: the name and code with it, and how many employees HR was told about. */
async function identityCard(id: string, type?: 'none' | 'balance', confirmed?: number, over: Record<string, string> = {}): Promise<{ kind: 'type'; entries: [string, string][] }> {
  const lt = await row(id);
  const fields = { id, identity: '1', visual: '1', code: lt.code, icon: '', color: '', name: lt.name, ...over };
  return { kind: 'type', entries: [...Object.entries(fields), ...(type ? [['entitlementType', type], ['noBalanceEmployees', confirmed == null ? '' : String(confirmed)]] : [])] as [string, string][] };
}
const save = (id: string, ...cards: LeaveTypeTabCard[]) => saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'identity', cards });
const choose = async (id: string, type: 'none' | 'balance', confirmed?: number) => save(id, await identityCard(id, type, confirmed));

async function hire(name: string, role: 'employee' | 'manager' = 'employee', at = { companyId: b.companyId, departmentId: b.deptA }, over: Record<string, unknown> = {}): Promise<Person> {
  const e = await hireEmployee(hr, { person: { fullName: name, primaryEmail: `fic_${randomUUID().slice(0, 8)}@fixture.test` }, ...at, employmentType: 'full_time', hiredOn: '2024-01-01', ...over });
  return { ...e, ctx: { tenantId: b.tenantId, personId: e.personId, roles: [role], userId: await createAppUser(b.tenantId, e.personId, role), entitlements: harnessSnapshot(b.tenantId) } };
}
const apply = (who: Person, leaveTypeId: string, over: Partial<Parameters<typeof requestLeave>[1]> = {}) =>
  requestLeave(who.ctx, { employmentId: who.employmentId, leaveTypeId, startDate: MON, endDate: WED, reason: 'Fictional reason', today: TODAY, ...over });
const request = async (id: string) => (await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)))[0]!;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  hr = adminCtx(b);
  state.session = hr;
  const [company] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Second Company' }).returning({ id: schema.company.id });
  const [department] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: company!.id, name: 'Fictional Second Department' }).returning({ id: schema.department.id });
  other = { companyId: company!.id, departmentId: department!.id };
  // An HR administrator of the first company only.
  const [user] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}` }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: user!.id, role: 'hr_admin', companyId: b.companyId });
  scoped = { tenantId: b.tenantId, userId: user!.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: b.companyId }], entitlements: harnessSnapshot(b.tenantId) };
});

describe('§1 · the leave types that must stay Balance-Based (D5)', () => {
  /** The type for a role: the seeded base already holds Annual Leave, and only one may be active. */
  const typeFor = async (role: (typeof NO_BALANCE_REFUSED_ROLES)[number], over: Partial<TypeRow>) => {
    if (role !== 'annual') return addType(over);
    await owner.db.update(schema.leaveType).set(over).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    return b.annualLeaveTypeId;
  };
  async function refused(id: string, reason: string) {
    const before = await columns(id);
    const answer = await choose(id, 'none');
    expect(answer).toMatchObject({ ok: false, errors: [{ index: 0, code: reason }] });
    expect(JSON.stringify(answer)).toContain(`admin.leaveConfigTypes.entitlementType.refused.${reason}`);
    expect(await checkNoBalanceAction(id), 'the screen is told before HR saves').toMatchObject({ ok: false });
    expect(await columns(id)).toBe(before);
    expect(await events(id)).toEqual([]);
  }

  it.each(NO_BALANCE_REFUSED_ROLES)('%s, by its recorded role, whatever its code', async (role) => {
    await refused(await typeFor(role, { role, code: `CUTI_${role.slice(0, 6).toUpperCase()}` }), 'statutory');
  });
  it.each(NO_BALANCE_REFUSED_ROLES)('%s, by its seeded code when no role is recorded', async (role) => {
    await refused(await typeFor(role, { role: null, code: role.toUpperCase() }), 'statutory');
  });
  it('the recorded role decides over the code; a renamed code without a role is an ordinary leave type', async () => {
    // Marriage Leave under a code that once was Maternity's: what it IS allows No Balance.
    const marriage = await addType({ role: 'marriage', code: 'MATERNITY' });
    expect(await choose(marriage, 'none')).toEqual({ ok: true, saved: 1 });
    // The limit of lib/leave-type-role.ts, everywhere in the product: without a role, only the seeded code says what a type is.
    const unclassified = await addType({ role: null, code: 'CUTI_BERSALIN' });
    expect(await choose(unclassified, 'none')).toEqual({ ok: true, saved: 1 });
  });
  it('a leave type whose days another one uses, whoever that is, and one that follows Replacement Credit', async () => {
    const lender = await addType({ paid: true });
    const borrower = await addType({ balanceSourceTypeId: lender, name: 'Fictional Borrower', archivedAt: new Date('2026-01-01T00:00:00Z') });
    await refused(lender, 'balance_used');
    expect(JSON.stringify(await choose(lender, 'none'))).toContain('Fictional Borrower');
    await owner.db.update(schema.leaveType).set({ balanceSourceTypeId: null }).where(eq(schema.leaveType.id, borrower));
    expect(await choose(lender, 'none')).toEqual({ ok: true, saved: 1 });

    await refused(await addType({ role: 'replacement', code: 'RL_FIC', followReplacementCredit: true }), 'follows_credit');
  });
  it('the other way round: a No Balance type cannot become one of them or lend its days, and an old page cannot mark it as paid', async () => {
    const id = await addType({ entitlementType: 'none', name: 'Fictional Unpaid Leave' }), before = await columns(id);
    // The code of one of the seven is never given to another type, and the Annual Leave switch is refused by both of its writers.
    expect(await save(id, await identityCard(id, undefined, undefined, { code: 'MATERNITY' }))).toMatchObject({ ok: false, errors: [{ index: 0 }] });
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date('2026-01-01T00:00:00Z') }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    for (const write of [() => updateLeaveType(hr, { id, name: 'Fictional Unpaid Leave', isAnnualLeave: true }), () => setLeaveTypeRules(hr, { id, isAnnualLeave: true })])
      await expect(write()).rejects.toMatchObject({ name: 'LeaveTypeNoBalanceError', reason: 'statutory' });
    expect(await save(id, { kind: 'type', entries: [['id', id], ['name', 'Fictional Unpaid Leave'], ['paidSetting', '1']] })).toMatchObject({ ok: false, errors: [{ code: 'page_changed' }] });
    const borrower = await addType({ name: 'Fictional Borrower' });
    // 54667f1a: no screen sets it any more; the service still refuses it.
    await expect(updateLeaveType(hr, { id: borrower, name: 'Fictional Borrower', balanceSourceTypeId: id })).rejects.toMatchObject({ name: 'LeaveTypeNoBalanceError', reason: 'source_has_no_balance' });
    expect(await columns(id)).toBe(before);
    expect((await row(borrower)).balanceSourceTypeId).toBeNull();
  });
});

describe('§2 · what the save writes', () => {
  it('Allow Unpaid Leave stays as it was: the type and Paid together, recorded once; going back keeps it', async () => {
    const id = await addType({ paid: true, allowUnpaidLeave: true });
    const { entitlementType: _e, paid: _p, ruleVersion: _v, ...rest } = await row(id) as Record<string, unknown>;
    expect(await choose(id, 'none')).toEqual({ ok: true, saved: 1 });
    const { entitlementType, paid, ruleVersion: _w, ...after } = await row(id) as Record<string, unknown>;
    expect([entitlementType, paid], 'ticked: every day is unpaid').toEqual(['none', false]);
    expect(after, 'nothing else moves').toEqual(rest);
    const [saved, ...more] = await events(id);
    expect(more).toEqual([]);
    expect(saved!.payload).toMatchObject({ before: { entitlementType: 'balance', paid: true }, after: { entitlementType: 'none', paid: false } });

    // Saved again unchanged, or by a card that does not carry the field: nothing about it is written.
    expect(await choose(id, 'none')).toEqual({ ok: true, saved: 1 });
    expect(await save(id, await identityCard(id))).toEqual({ ok: true, saved: 1 });
    expect((await row(id)).entitlementType).toBe('none');
    expect(JSON.stringify((await events(id))[0]!.payload)).not.toContain('entitlementType');

    expect(await choose(id, 'balance')).toEqual({ ok: true, saved: 1 });
    expect(await row(id), 'still ticked: only the days above the balance').toMatchObject({ entitlementType: 'balance', paid: true, allowUnpaidLeave: true });
    expect((await events(id))[0]!.payload).toMatchObject({ before: { entitlementType: 'none', paid: false }, after: { entitlementType: 'balance', paid: true } });
  });

  it('not ticked, it is paid leave in both types; the older unpaid kind that keeps a balance stays unpaid', async () => {
    const columnsOf = async (id: string) => { const r = await row(id); return [r.entitlementType, r.paid, r.allowUnpaidLeave]; };
    const paid = await addType({ paid: true });
    expect(await choose(paid, 'none')).toEqual({ ok: true, saved: 1 });
    expect(await columnsOf(paid)).toEqual(['none', true, false]);
    expect(await choose(paid, 'balance')).toEqual({ ok: true, saved: 1 });
    expect(await columnsOf(paid)).toEqual(['balance', true, false]);

    const older = await addType({ paid: false });
    expect(await choose(older, 'none')).toEqual({ ok: true, saved: 1 });
    expect(await columnsOf(older), 'the box is ticked for it').toEqual(['none', false, true]);
  });

  it('a value that is not one of the two is not an answer, and the service refuses it', async () => {
    const id = await addType();
    const card = await identityCard(id);
    for (const forged of ['', 'NONE', 'unpaid'])
      expect(await save(id, { ...card, entries: [...card.entries, ['entitlementType', forged]] })).toEqual({ ok: true, saved: 1 });
    expect((await row(id)).entitlementType).toBe('balance');
    await expect(updateLeaveType(hr, { id, name: 'Fictional', entitlementType: 'NONE' as never })).rejects.toThrow('Entitlement Type must be Balance-Based or No Balance.');
  });

  it('a closed payroll that counted its days refuses it, and nothing on the tab is saved', async () => {
    const who = await hire('Aina Closed');
    await setCompensation(hr, { employmentId: who.employmentId, basicSalary: 3100, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
    await setStatutoryProfileMY(hr, { personId: who.personId, icNumber: '900101015201' });
    const id = await addType({ paid: true, allowUnpaidLeave: true });
    await give(who.employmentId, id, 5);
    const { leaveRequestId } = await apply(who, id);
    await decideLeave(hr, { leaveRequestId, decision: 'approved' });
    const { batchId } = await createBatch(hr, { companyId: b.companyId, payPeriod: '2026-07', scope: { employmentIds: [who.employmentId] } });
    await generatePayslips(hr, { batchId });
    await closeBatch(hr, { batchId });

    const before = await columns(id), name = (await row(id)).name, recorded = (await events(id)).length;
    const perDate: LeaveTypeTabCard = { kind: 'type', entries: [['id', id], ['name', name], ['partialApproval', '1'], ['perDateApproval', 'on']] };
    const answer = await save(id, perDate, await identityCard(id, 'none', 1, { name: `${name} renamed` }));
    expect(answer).toMatchObject({ ok: false, errors: [{ index: 1 }] });
    expect(await columns(id), 'neither the type, Paid, the name nor the other card').toBe(before);
    expect(await events(id)).toHaveLength(recorded);
    // The other card alone still saves: it was the closed payroll that refused.
    expect(await save(id, perDate)).toEqual({ ok: true, saved: 1 });
    expect(await row(id)).toMatchObject({ perDateApproval: true, paid: true, entitlementType: 'balance' });
    // d5444f97 revision 5 — with Allow Unpaid Leave cleared the leave stays paid, so the closed payroll has nothing to say.
    await updateLeaveType(hr, { id, name, allowUnpaidLeave: false });
    expect(await choose(id, 'none', 1)).toEqual({ ok: true, saved: 1 });
    expect(await row(id)).toMatchObject({ paid: true, entitlementType: 'none' });
  });

  it('employees who hold days: HR is told how many, confirms that number, and the ledger is not touched', async () => {
    const id = await addType();
    const [aina, bakri, citra, dewi, evan] = [await hire('Aina Held'), await hire('Bakri Held'), await hire('Citra Used'), await hire('Dewi Second', 'employee', other), await hire('Evan Left')];
    await give(aina.employmentId, id, 4);
    await give(bakri.employmentId, id, -1.5);
    await give(citra.employmentId, id, 2);
    await give(citra.employmentId, id, -2);
    await give(dewi.employmentId, id, 3);
    await give(evan.employmentId, id, 3);
    await owner.db.update(schema.employment).set({ terminatedOn: '2025-01-31' }).where(eq(schema.employment.id, evan.employmentId));
    const before = await ledger();

    // Above or below zero counts; a balance used up, and somebody who left, do not.
    expect(await checkNoBalanceAction(id)).toEqual({ ok: true, employees: 3 });
    expect(await noBalancePreview(scoped, { leaveTypeId: id }), 'one company, one company\'s number').toEqual({ employees: 2 });
    for (const confirmed of [undefined, 0, 2]) {
      const answer = await choose(id, 'none', confirmed);
      expect(answer, String(confirmed)).toMatchObject({ ok: false, errors: [{ index: 0, code: 'balance_held' }] });
      expect(JSON.stringify(answer)).toContain('3');
      expect((await row(id)).entitlementType).toBe('balance');
    }
    expect(await choose(id, 'none', 3)).toEqual({ ok: true, saved: 1 });
    expect((await row(id)).entitlementType).toBe('none');
    expect(await ledger()).toEqual(before);
    // Back and forth: the days are still there and are asked about again.
    expect(await choose(id, 'balance')).toEqual({ ok: true, saved: 1 });
    expect(await checkNoBalanceAction(id)).toEqual({ ok: true, employees: 3 });
  });

  it('No Balance is switched on without the earning and balance rules it does not have; its Application Rules are still checked', async () => {
    const id = await addType({ entitlementType: 'none', archivedAt: new Date('2026-01-01T00:00:00Z'), yearCycleOverride: null, accrualMethod: 'earned_monthly',
      roundingMethod: 'custom', roundingBands: [{ from: '0.50', to: '0.20', roundTo: 'up' }] as never, minDaysPerApplication: '3.00', maxConsecutiveDays: '2.00', maxConsecutiveUnit: 'calendar_days' });
    const post = (archived: 'true' | 'false') => { const f = new FormData(); f.set('id', id); f.set('archived', archived); return archiveLeaveTypeAction(f); };
    const stopped = await post('false');
    expect(stopped).toMatchObject({ ok: false });
    expect(JSON.stringify(stopped)).toContain('minDaysAboveMaxConsecutive');
    expect(JSON.stringify(stopped)).not.toMatch(/roundingInvalid|earnedMethodNotAnnual/);
    await owner.db.update(schema.leaveType).set({ maxConsecutiveDays: '3.00' }).where(eq(schema.leaveType.id, id));
    expect(await post('false')).toEqual({ ok: true });
    // d5444f97 — its Leave Policy has one thing to settle, the pay item of its unpaid days. It never kept the type from being switched on.
    const steps = async () => (await leaveTypeScreenIdentity(hr, { leaveTypeId: id }))!;
    expect(await steps()).toMatchObject({ noBalance: true, completedSteps: { basic: true, policy: false, application: true, tables: true } });
    const [item] = await owner.db.insert(schema.payComponent).values({ tenantId: b.tenantId, code: 'FUPL', name: 'Fictional unpaid leave', kind: 'deduction' } as typeof schema.payComponent.$inferInsert)
      .returning({ id: schema.payComponent.id });
    await owner.db.update(schema.leaveType).set({ unpaidPayItemId: item!.id }).where(eq(schema.leaveType.id, id));
    expect((await steps()).completedSteps).toEqual({ basic: true, policy: true, application: true, tables: true });
  });
});

describe('§3 · what No Balance ignores, and what comes back with Balance-Based', () => {
  const RULE = (action: 'block' | 'split_unpaid') => [{ trigger: 'insufficient_balance', action, enabled: true }] as never;
  /** One application, what it was charged or why it was refused; withdrawn again. */
  async function outcome(who: Person, id: string, over: Partial<Parameters<typeof requestLeave>[1]> = {}) {
    try {
      const { leaveRequestId } = await apply(who, id, over);
      const r = await request(leaveRequestId);
      await cancelOwnLeave(who.ctx, { leaveRequestId });
      return [r.days, r.unpaidDays];
    } catch (e) {
      return (e as Error).name;
    }
  }

  it.each<[string, Partial<TypeRow> | 'source' | 'table', number, unknown]>([
    ['no days and no setting', {}, 0, 'InsufficientLeaveBalanceOnSubmitError'],
    ['days enough for it', {}, 10, ['3.00', null]],
    ['a part of the days, unpaid after', { allowUnpaidLeave: true }, 1, ['3.00', '2.00']],
    ['a negative floor', { allowNegativeBalance: true, maxNegativeBalance: '5' }, 0, ['3.00', null]],
    ['a rule that blocks', { overrideRules: RULE('block'), allowUnpaidLeave: true }, 1, 'InsufficientLeaveBalanceOnSubmitError'],
    ['a quota for each event', { yearCycleOverride: 'event', eventDaysPerEvent: '1' }, 0, 'EventLeaveQuotaExceededError'],
    ['days taken from another leave type', 'source', 2, 'InsufficientLeaveBalanceOnSubmitError'],
    ['a table that gives days', 'table', 0, 'InsufficientLeaveBalanceOnSubmitError'],
  ])('%s', async (_name, setting, days, balanceBased) => {
    const who = await hire('Aina Before');
    const id = await addType({ paid: true, ...(typeof setting === 'object' ? setting : setting === 'source' ? { balanceSourceTypeId: b.annualLeaveTypeId } : {}) });
    if (setting === 'table') await createEntitlementTemplate(hr, { leaveTypeId: id, name: 'Fictional Table', serviceBands: [{ fromYears: 0, toYears: null, days: 9 }], validFrom: '2026-01-01' });
    if (days) await give(who.employmentId, setting === 'source' ? b.annualLeaveTypeId : id, days);
    const over = typeof setting === 'object' && 'eventDaysPerEvent' in setting ? { eventDate: MON } : {};
    const first = await outcome(who, id, over), kept = await ledger();
    expect(first).toEqual(balanceBased);

    expect(await choose(id, 'none', 1)).toEqual({ ok: true, saved: 1 });
    // d5444f97 revision 5 — unpaid where Allow Unpaid Leave is ticked, paid (a recorded 0) where it is not. No event date is asked for
    // either: nothing is measured.
    const unpaidDays = typeof setting === 'object' && setting.allowUnpaidLeave ? '3.00' : '0.00';
    const { leaveRequestId } = await apply(who, id);
    expect(await request(leaveRequestId)).toMatchObject({ days: '3.00', unpaidDays, eventDate: null });
    await decideLeave(hr, { leaveRequestId, decision: 'approved' });
    expect(await request(leaveRequestId)).toMatchObject({ status: 'approved', days: '3.00', unpaidDays });
    const added = (await ledger()).filter((l) => !kept.some((k) => k.id === l.id));
    expect(added.map((l) => [l.leaveTypeId, l.entryType, Number(l.days)]), 'the usual line of a leave without a balance, on its own ledger, of no days').toEqual([[id, 'debit', 0]]);
    expect((await adminCancelLeave(hr, { leaveRequestId, reason: 'Fictional' })).restoredDays).toBe(0);

    expect(await choose(id, 'balance')).toEqual({ ok: true, saved: 1 });
    expect(await outcome(who, id, over), 'every setting answers as it did').toEqual(first);
  });

  it.each([[true, '3.00'], [false, '0.00']] as const)('Allow Unpaid Leave %s: an application filed on days before the change follows it once approved after it; one approved before gives its days back', async (allowUnpaidLeave, unpaidDays) => {
    const who = await hire('Aina Pending');
    const id = await addType({ paid: true, allowUnpaidLeave });
    await give(who.employmentId, id, 10);
    const taken = await apply(who, id, { startDate: '2026-07-13', endDate: '2026-07-14' });
    await decideLeave(hr, { leaveRequestId: taken.leaveRequestId, decision: 'approved' });
    const waiting = await apply(who, id);
    expect((await request(waiting.leaveRequestId)).unpaidDays).toBeNull();
    expect(await choose(id, 'none', 1)).toEqual({ ok: true, saved: 1 });
    await decideLeave(hr, { leaveRequestId: waiting.leaveRequestId, decision: 'approved' });
    expect(await request(waiting.leaveRequestId)).toMatchObject({ status: 'approved', unpaidDays });
    const sum = async () => (await ledger()).filter((l) => l.leaveTypeId === id).reduce((n, l) => n + Number(l.days), 0);
    expect(await sum(), '10 given, 2 taken before').toBe(8);
    expect((await adminCancelLeave(hr, { leaveRequestId: taken.leaveRequestId, reason: 'Fictional' })).restoredDays).toBe(2);
    expect(await sum()).toBe(10);
  });
});

describe('§4 · the conditions saved under "Who is eligible"', () => {
  // The key order, the inner spaces and the unknown key are kept: the value is never read and written back.
  const CONDITIONS = '{"probationNote": "kept", "minServiceUnit": "months", "gender": ["female"], "minServiceMonths": 24, "maritalStatus": ["married"]}';
  const conditions = async (id: string) => (await owner.db.execute<{ e: string; p: string | null }>(sql`select eligibility::text as e, probation_eligibility as p from leave_type where id = ${id}::uuid`))[0]!;

  it('stay byte for byte through every save of Basic Information, and refuse the same people, Balance-Based and No Balance', async () => {
    const [yes, no] = [await hire('Aina Chosen', 'employee', undefined, { hiredOn: '2020-01-01' }), await hire('Bakri Other', 'employee', undefined, { hiredOn: '2020-01-01' })];
    await owner.db.update(schema.person).set({ gender: 'female', maritalStatus: 'married' }).where(eq(schema.person.id, yes.personId));
    await owner.db.update(schema.person).set({ gender: 'male', maritalStatus: 'married' }).where(eq(schema.person.id, no.personId));
    const id = await addType({ allowUnpaidLeave: true, probationEligibility: 'confirmed_only' });
    await owner.db.execute(sql`update leave_type set eligibility = ${CONDITIONS}::jsonb where id = ${id}::uuid`);
    const stored = await conditions(id);
    const answers = async () => {
      const seen = [];
      for (const who of [yes, no]) {
        const offered = (await listEligibleLeaveTypesFor(who.ctx, who.employmentId)).some((t) => t.id === id);
        const sent = await apply(who, id).then((r) => cancelOwnLeave(who.ctx, r).then(() => 'sent'), (e: Error) => `${e.name}: ${e.message}`);
        seen.push([offered, sent]);
      }
      return seen;
    };
    const before = await answers();
    expect(before[1]![0], 'the conditions leave somebody out').toBe(false);
    expect(before[1]![1]).not.toBe('sent');

    for (const card of [await identityCard(id, undefined, undefined, { name: 'Fictional Renamed' }), await identityCard(id, 'none'), await identityCard(id, 'none', 0, { code: 'FIC_RENAMED' })]) {
      expect(await save(id, card)).toEqual({ ok: true, saved: 1 });
      expect(await conditions(id)).toEqual(stored);
    }
    expect((await row(id)).entitlementType).toBe('none');
    expect(await answers()).toEqual(before);
    expect(await choose(id, 'balance')).toEqual({ ok: true, saved: 1 });
    expect(await answers()).toEqual(before);
    expect(await conditions(id)).toEqual(stored);
  });

  it('a page opened before the section was removed: its post is refused with a word about it, and clears nothing', async () => {
    const id = await addType({ probationEligibility: 'confirmed_only' });
    await owner.db.execute(sql`update leave_type set eligibility = ${CONDITIONS}::jsonb where id = ${id}::uuid`);
    const before = await columns(id), name = (await row(id)).name;
    // The old card with every choice emptied: read as an answer it would open the type to everybody.
    const old: [string, string][] = [['id', id], ['name', name], ['eligibility', '1'], ['minServiceMonths', ''], ['minServiceUnit', 'months'], ['probation', '']];
    expect(await save(id, await identityCard(id, undefined, undefined, { name: 'Fictional Renamed' }), { kind: 'type', entries: old })).toEqual({
      ok: false, errors: [{ index: 1, error: 'admin.leaveConfigTypes.saveBar.eligibilityRemoved', code: 'eligibilityRemoved' }] });
    const f = new FormData();
    for (const [k, v] of old) f.append(k, v);
    await expect(updateLeaveTypeAction(f)).rejects.toThrow(/NEXT_REDIRECT .*eligibilityRemoved/);
    expect(await columns(id)).toBe(before);
    expect(await events(id)).toEqual([]);
  });
});

describe('§5 · who may save it', () => {
  it('the action turns a manager and an employee away; the service answers everybody as it does for the setting beside it', async () => {
    const [manager, employee] = [await hire('Bakri Manager', 'manager'), await hire('Aina Employee')];
    const people: [string, SessionContext][] = [['HR administrator', hr], ['administrator of one company', scoped], ['manager', manager.ctx], ['employee', employee.ctx]];
    const answers: Record<string, unknown[]> = {};
    for (const [who, ctx] of people) {
      const attempt = async (change: Partial<Parameters<typeof updateLeaveType>[1]>) => {
        const id = await addType({ paid: true }), before = await columns(id), name = (await row(id)).name;
        const answer = await updateLeaveType(ctx, { id, name, ...change }).then(() => 'saved', (e: Error) => e.name);
        return [answer, (await columns(id)) === before ? 'unchanged' : 'changed'];
      };
      answers[who] = [await attempt({ entitlementType: 'none' }), await attempt({ paid: false })];
      expect(answers[who]![0], `${who}: as for "Unpaid leave"`).toEqual(answers[who]![1]);

      const id = await addType({ paid: true }), card = await identityCard(id, 'none');
      state.session = ctx;
      const posted = await save(id, card).then((r) => (r.ok ? 'saved' : 'refused'), (e: Error) => e.message);
      const asked = await checkNoBalanceAction(id).then((r) => (r.ok ? 'answered' : 'refused'), (e: Error) => e.message);
      if (who.includes('dministrator')) expect([posted, asked], who).toEqual(['saved', 'answered']);
      else {
        expect([posted, asked], who).toEqual([expect.stringMatching(/^NEXT_REDIRECT /), expect.stringMatching(/^NEXT_REDIRECT /)]);
        expect((await row(id)).entitlementType).toBe('balance');
        await expect(noBalancePreview(ctx, { leaveTypeId: id }), who).rejects.toThrow('Only an HR administrator');
      }
      state.session = hr;
    }
    console.info(`ENTITLEMENT_TYPE_PERMISSIONS ${JSON.stringify(answers)}`);
    expect(answers['HR administrator']![0]).toEqual(['saved', 'changed']);
  });

  it('another account\'s leave type is not there', async () => {
    const away = await seedBase();
    const [theirs] = await owner.db.insert(schema.leaveType).values({ tenantId: away.tenantId, code: 'FIC_THEIRS', name: 'Fictional Theirs' }).returning({ id: schema.leaveType.id });
    const before = await columns(theirs!.id);
    expect(await save(theirs!.id, await identityCard(theirs!.id, 'none'))).toMatchObject({ ok: false });
    expect(await checkNoBalanceAction(theirs!.id)).toMatchObject({ ok: false });
    expect(await columns(theirs!.id)).toBe(before);
  });
});

describe('§6 · what gives days leaves it out', () => {
  it('Generate Entitlement, a new employee, a recalculation and the daily check, whatever table it kept', async () => {
    const who = await hire('Aina Years');
    const id = await addType();
    await createEntitlementTemplate(hr, { leaveTypeId: id, name: 'Fictional Table', serviceBands: [{ fromYears: 0, toYears: null, days: 9 }], validFrom: '2024-01-01' });
    const outcomes = async (scope?: string[]) => [...new Set((await openLeaveYear(hr, { year: 2026, dryRun: true, ...(scope ? { leaveTypeIds: scope } : {}) })).rows.filter((r) => r.leaveTypeId === id).map((r) => r.outcome))];
    expect(await outcomes(), 'Balance-Based, the table gives days').toEqual(['granted']);
    expect(await choose(id, 'none')).toEqual({ ok: true, saved: 1 });
    expect(await outcomes()).toEqual(['no_balance']);
    expect(await outcomes([id])).toEqual(['no_balance']);
    await openLeaveYear(hr, { year: 2026, leaveTypeIds: [id] });
    await reprojectEntitlementForEmployment(hr, { employmentId: who.employmentId, asOf: '2026-06-15', trigger: 'fictional' });
    await hire('Farah New', 'employee', undefined, { hiredOn: '2026-03-01', grantLeaveTypes: [{ id, code: 'FIC' }] });
    expect((await ledger()).filter((l) => l.leaveTypeId === id)).toEqual([]);
    const health = await checkTenantEntitlementHealth({ ...hr }, '2026-06-15');
    expect(health.alarms.filter((a) => a.leaveTypeId === id)).toEqual([]);
    expect(await choose(id, 'balance')).toEqual({ ok: true, saved: 1 });
    expect(await outcomes()).toEqual(['granted']);
  });

  it('a new leave type starts Balance-Based on the calendar year; made No Balance it is open to everybody, and a copy keeps it with its conditions', async () => {
    const who = await hire('Aina New');
    const { id } = await createLeaveType(hr, { counting: 'calendar_days', code: 'FIC_NEW', name: 'Fictional New Leave' });
    expect(await row(id)).toMatchObject({ entitlementType: 'balance', yearCycleOverride: 'c2c', eligibility: null, probationEligibility: null });
    expect(await choose(id, 'none')).toEqual({ ok: true, saved: 1 });
    expect((await listEligibleLeaveTypesFor(who.ctx, who.employmentId)).map((t) => t.id)).toContain(id);
    // The yearly limit is counted in that calendar year, with no balance behind it.
    await owner.db.update(schema.leaveType).set({ maxDaysPerLeaveYear: '4' }).where(eq(schema.leaveType.id, id));
    await apply(who, id);
    await expect(apply(who, id, { startDate: '2026-12-07', endDate: '2026-12-08' })).rejects.toThrow();
    await apply(who, id, { startDate: '2026-12-07', endDate: '2026-12-07' });

    // Made unpaid for the copy (d5444f97): Allow Unpaid Leave is copied with it.
    expect(await row(id)).toMatchObject({ paid: true, allowUnpaidLeave: false });
    await updateLeaveType(hr, { id, name: 'Fictional New Leave', allowUnpaid: { ticked: true, under: 'none' } });
    await owner.db.update(schema.leaveType).set({ eligibility: { gender: ['female'] } as never, probationEligibility: 'confirmed_only' }).where(eq(schema.leaveType.id, id));
    const copy = await duplicateLeaveType(hr, { sourceId: id, code: 'FIC_COPY', name: 'Fictional Copy' });
    expect(await row(copy.id)).toMatchObject({ entitlementType: 'none', paid: false, allowUnpaidLeave: true, eligibility: { gender: ['female'] }, probationEligibility: 'confirmed_only', maxDaysPerLeaveYear: '4.00' });
    // Under the code of a leave type that must give days (D5), the copy starts Balance-Based, its box still ticked.
    const maternity = await duplicateLeaveType(hr, { sourceId: id, code: 'MATERNITY', name: 'Fictional Second Copy' });
    expect(await row(maternity.id)).toMatchObject({ entitlementType: 'balance', paid: true, allowUnpaidLeave: true });
  });

  it('the service names its refusals with a closed reason', async () => {
    const id = await addType({ role: 'maternity' });
    await expect(updateLeaveType(hr, { id, name: 'Fictional', entitlementType: 'none' })).rejects.toBeInstanceOf(LeaveTypeNoBalanceError);
    await expect(noBalancePreview(hr, { leaveTypeId: randomUUID() })).rejects.toThrow('Leave type not found.');
  });
});
