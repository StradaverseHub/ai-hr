/**
 * Board 8c6b510b — the employee's leave rows are read ONCE for every figure of My Leave and Request on Behalf, and not one
 * figure moved.
 *
 *   (1) For every employee, viewer, leave year and day below, the loader of both pages returns exactly what it returned while
 *       each figure read for itself (test/fixtures/8c6b510b-my-leave-data-before.ts), to the byte. The viewers are the employee,
 *       HR of the group, HR of one company, the employee's manager, HR of another company and a colleague: what row security
 *       hides from each stays hidden.
 *       So are the leave types, the ones offered and the reasons, which are one snapshot of their own.
 *   (2) The rows are read in one statement, once a page, whatever stands in the shared groups; 30 more leave types add no
 *       statement and no transaction; nothing is read for a caller who may not read the employee's leave.
 *
 * The configurations: earlier leave years and what was carried from them; rows dated after the leave year; approved, waiting,
 * half-day and part-unpaid leave; No Balance; Replacement Leave that follows Replacement Credit, with credits and a claim; a type
 * that borrows Annual Leave's balance; Event Quota; an anniversary leave year; an inactive type and one for women only, both with
 * days; shared groups shown and hidden; a benefit effective date with the earlier Job Grade's tables kept, before it, on it and
 * in the next leave year; two employments of one person; nobody's days at all. Fictional people only.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const clock = vi.hoisted(() => ({ at: new Date('2026-08-15T12:00:00+08:00') }));
vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => real.todayInKualaLumpur(at ?? clock.at) };
});
vi.mock('../lib/session', () => ({ getSession: async () => undefined }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en', getTranslations: async () => (key: string) => key }));

import * as schema from '../db/schema';
import { withIndependentTransactions, type SessionContext } from '../db/client';
import '../core/movement';
import { loadMyLeave } from '../app/leave/my-leave-data';
import { loadOwnUpcomingLeave } from '../components/leave/own-leave-history';
import { updateLeaveType } from '../core/admin';
import { setCompensation } from '../core/comp';
import { withStagedHomeReads } from '../core/calendar-window-inputs';
import { createEntitlementTemplate } from '../core/entitlement-template';
import { openLeaveYear } from '../core/leave';
import { createLeaveReason, listActiveLeaveReasons, setLeaveReasonActive } from '../core/leave-reason';
import { myLeaveDashboard } from '../core/my-leave';
import { hireEmployee, setReportingLine } from '../core/org';
import { listEligibleLeaveTypesFor } from '../core/read';
import { saveReplacementRequestSelection } from '../core/replacement-credit-settings';
import { setRestDay } from '../core/roster';
import { grantLeaveCredit, setToilPolicy } from '../core/toil';
import { beforeOneRead, loadMyLeaveBefore } from './fixtures/8c6b510b-my-leave-data-before';
import { BENEFIT_ON, hire, type World } from './helpers/leave-benefit-date-fixture';
import { SAVED_ON, personOf, seedTwoTypes, sessionOf, waiting } from './helpers/leave-benefit-date-waiting';
import { observeStatements } from './helpers/statement-observer';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, setModule } from './harness';

const on = (day: string) => { clock.at = new Date(`${day}T12:00:00+08:00`); };
const sharedReads = (statements: readonly { sql: string }[]) => statements.filter((s) => /jsonb_build_object\(\s*'types'/.test(s.sql)).length;
const leaveReads = (statements: readonly { sql: string }[]) => statements.filter((s) => /leave_ledger|leave_request\b|toil_accrual/.test(s.sql));

let w: World;
type Name = 'rich' | 'waiting' | 'rehired' | 'left' | 'none';
const id = {} as Record<Name, string>;
const self = {} as Record<Name, SessionContext>;
let groupHr: SessionContext, companyHr: SessionContext, otherHr: SessionContext, manager: SessionContext, colleague: SessionContext;
const types: Record<string, string> = {};
const groups: Record<string, string> = {};

/** A login whose role holds in one company only, stored that way: row security reads the stored role, not the session. */
const companyLogin = async (employmentId: string, companyId: string): Promise<SessionContext> => {
  const session = await sessionOf(w, employmentId, 'hr_admin', companyId);
  await owner.db.update(schema.roleAssignment).set({ companyId }).where(eq(schema.roleAssignment.appUserId, session.userId!));
  return session;
};
const leaveType = async (key: string, name: string, values: Partial<typeof schema.leaveType.$inferInsert> = {}) => {
  const [row] = await owner.db.insert(schema.leaveType)
    .values({ tenantId: w.b.tenantId, code: `T_${key.toUpperCase()}`, name, paid: true, counting: 'calendar_days', ...values }).returning({ id: schema.leaveType.id });
  types[key] = row!.id;
};
const row = (employmentId: string, key: string, entryType: 'accrual' | 'debit' | 'adjustment' | 'in_lieu_accrual', days: string, effectiveOn: string, over: { reason?: string; sourceRequestId?: string } = {}) =>
  owner.db.insert(schema.leaveLedger).values({ tenantId: w.b.tenantId, employmentId, leaveTypeId: types[key]!, entryType, days, effectiveOn, ...over });
const request = async (employmentId: string, key: string, startDate: string, endDate: string, days: string, status: 'approved' | 'pending' | 'rejected', over: Partial<typeof schema.leaveRequest.$inferInsert> = {}) => {
  const [made] = await owner.db.insert(schema.leaveRequest).values({ tenantId: w.b.tenantId, employmentId, leaveTypeId: types[key]!, startDate, endDate, days, status, ...over }).returning({ id: schema.leaveRequest.id });
  return made!.id;
};
/** Leave approved: the application and the days it took from a balance (another type's, where the type borrows one). */
const taken = async (employmentId: string, key: string, startDate: string, endDate: string, days: string, over: { from?: string; unpaid?: string } = {}) => {
  const requestId = await request(employmentId, key, startDate, endDate, days, 'approved', over.unpaid ? { unpaidDays: over.unpaid } : {});
  await row(employmentId, over.from ?? key, 'debit', (-(Number(days) - Number(over.unpaid ?? 0))).toFixed(2), startDate, { sourceRequestId: requestId });
};

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); on(SAVED_ON);
  w = await seedTwoTypes();
  await setModule(w.b.tenantId, 'toil', 'active');
  w.ctx = await entitledCtx(w.b);
  types.annual = w.b.annualLeaveTypeId; types.sick = w.sick;
  await owner.db.update(schema.leaveType).set({ role: 'annual', essPlacement: 'primary', carryForwardEnabled: true, carryForwardMax: '5.00' } as never).where(eq(schema.leaveType.id, types.annual));
  await leaveType('unpaid', 'Unpaid Leave', { paid: false, entitlementType: 'none' } as never);
  await leaveType('borrows', 'Emergency Leave', { balanceSourceTypeId: types.annual });
  await leaveType('yearly', 'Study Leave', { yearCycleOverride: 'a2a' });
  await leaveType('old', 'Retired Leave', { archivedAt: new Date('2025-06-01T00:00:00Z') });
  await leaveType('women', 'Maternity Leave', { eligibility: { gender: ['female'] } as never });
  await leaveType('event', 'Relocation Leave');
  await updateLeaveType(w.ctx, { id: types.event!, name: 'Relocation Leave', yearCycleOverride: 'event', eventDaysPerEvent: 3, eventMaxEvents: 2 });
  await leaveType('sole', 'Hospitalisation Leave');
  await createEntitlementTemplate(w.ctx, { leaveTypeId: types.sole!, name: 'Fictional hospital table', serviceBands: [{ fromYears: 0, toYears: null, days: 60 }], validFrom: '2020-01-01' });
  for (const [group, essPlacement, keys] of [['Home days', 'primary', ['birthday', 'family']], ['Quiet days', 'hidden', ['quiet']], ['Care days', 'secondary', ['care']]] as const) {
    const [made] = await owner.db.insert(schema.leaveSharedGroup).values({ tenantId: w.b.tenantId, name: group, totalLimitDays: '8.00', essPlacement }).returning({ id: schema.leaveSharedGroup.id });
    groups[group] = made!.id;
    for (const key of keys) {
      await leaveType(key, `${key[0]!.toUpperCase()}${key.slice(1)} Leave`);
      await owner.db.insert(schema.leaveSharedGroupMember).values({ tenantId: w.b.tenantId, groupId: made!.id, leaveTypeId: types[key]! });
    }
  }
  await setToilPolicy(w.ctx, { companyId: w.b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 365, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: true, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true });
  const [replacement] = await owner.db.select({ id: schema.leaveType.id, name: schema.leaveType.name }).from(schema.leaveType).where(and(eq(schema.leaveType.tenantId, w.b.tenantId), eq(schema.leaveType.code, 'REPLACEMENT')));
  // The type approved credits are added to exists once a company starts; the fixture adds it by the first credit's own rule.
  types.replacement = replacement?.id ?? (await owner.db.insert(schema.leaveType).values({ tenantId: w.b.tenantId, code: 'REPLACEMENT', name: 'Replacement Leave', paid: true, role: 'replacement' }).returning({ id: schema.leaveType.id }))[0]!.id;

  for (const name of ['Moving house', 'Exam', 'Withdrawn reason']) {
    const { id: reasonId } = await createLeaveReason(w.ctx, { name });
    if (name === 'Withdrawn reason') await setLeaveReasonActive(w.ctx, { id: reasonId, active: false });
  }

  // Rich: something of every kind.
  id.rich = await hire(w, 'RICH', { hiredOn: '2023-03-15' });
  await setCompensation(w.ctx, { employmentId: id.rich, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2023-03-15' });
  await row(id.rich, 'annual', 'accrual', '14.00', '2024-01-01'); await taken(id.rich, 'annual', '2024-05-06', '2024-05-08', '3.00');
  await row(id.rich, 'annual', 'accrual', '14.00', '2025-01-01'); await taken(id.rich, 'annual', '2025-03-10', '2025-03-13', '4.00');
  await row(id.rich, 'annual', 'adjustment', '3.00', '2026-01-01', { reason: 'Carry forward' });
  await row(id.rich, 'annual', 'accrual', '14.00', '2026-01-01');
  await row(id.rich, 'annual', 'adjustment', '0.32', '2026-03-01', { reason: 'sys:policy_recalc:fictional' });
  await row(id.rich, 'annual', 'adjustment', '-0.25', '2026-03-02', { reason: 'sys:profile_recalc:fictional' });
  await taken(id.rich, 'annual', '2026-05-04', '2026-05-05', '2.00');
  await taken(id.rich, 'annual', '2026-06-01', '2026-06-03', '3.00', { unpaid: '1.00' });
  await taken(id.rich, 'borrows', '2026-07-01', '2026-07-01', '1.00', { from: 'annual' });
  // Dated after this leave year: next year's days, leave booked in it, and an adjustment the year after.
  await row(id.rich, 'annual', 'accrual', '14.00', '2027-01-01'); await taken(id.rich, 'annual', '2027-01-04', '2027-01-05', '2.00');
  await row(id.rich, 'sick', 'accrual', '14.00', '2026-01-01'); await row(id.rich, 'sick', 'adjustment', '-1.00', '2028-02-01');
  await taken(id.rich, 'unpaid', '2026-04-01', '2026-04-02', '2.00', { unpaid: '2.00' });
  await row(id.rich, 'unpaid', 'debit', '-1.00', '2026-02-20'); // from before the type was No Balance
  await row(id.rich, 'yearly', 'accrual', '4.00', '2025-03-15'); await row(id.rich, 'yearly', 'accrual', '4.00', '2026-03-15');
  await row(id.rich, 'old', 'accrual', '2.00', '2025-01-01'); await row(id.rich, 'women', 'accrual', '98.00', '2025-01-01');
  await row(id.rich, 'sole', 'accrual', '60.00', '2026-01-01');
  await row(id.rich, 'birthday', 'accrual', '5.00', '2026-01-01'); await row(id.rich, 'family', 'accrual', '3.00', '2026-01-01');
  await row(id.rich, 'quiet', 'accrual', '6.00', '2026-01-01'); await row(id.rich, 'care', 'accrual', '4.00', '2026-01-01');
  await request(id.rich, 'annual', '2026-09-07', '2026-09-07', '0.50', 'pending', { durationType: 'half_day_am' } as never);
  await request(id.rich, 'borrows', '2026-10-12', '2026-10-13', '2.00', 'pending');
  await request(id.rich, 'birthday', '2026-09-21', '2026-09-21', '1.00', 'pending');
  await request(id.rich, 'sick', '2026-09-28', '2026-09-28', '1.00', 'rejected');
  await request(id.rich, 'event', '2026-02-02', '2026-02-03', '2.00', 'approved', { eventDate: '2026-02-01' } as never);
  for (const workedDate of ['2026-07-05', '2026-07-12']) {
    await setRestDay(w.ctx, { employmentId: id.rich, shiftDate: workedDate });
    await grantLeaveCredit(w.ctx, { employmentId: id.rich, workedDate, days: 1, reason: 'Fictional stock count', today: SAVED_ON });
  }
  await owner.db.insert(schema.replacementLeaveRequest).values({ tenantId: w.b.tenantId, employmentId: id.rich, unit: 'day', totalDays: '1.00', submittedOn: '2026-08-10', status: 'pending' } as never);
  await saveReplacementRequestSelection(w.ctx, { companyId: w.b.companyId, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: [id.rich] }] }, today: SAVED_ON });
  await updateLeaveType(w.ctx, { id: types.replacement!, name: 'Replacement Leave', followReplacementCredit: true });

  // A benefit effective date still to come, with the tables of the Job Grade she came from.
  id.waiting = await waiting(w);
  // One person, two employments that never overlap.
  id.left = await hire(w, 'FIRST', { hiredOn: '2022-02-01' });
  await row(id.left, 'annual', 'accrual', '10.00', '2024-01-01'); await taken(id.left, 'annual', '2025-02-03', '2025-02-04', '2.00');
  await owner.db.update(schema.employment).set({ terminatedOn: '2025-12-31' }).where(eq(schema.employment.id, id.left));
  const personId = await personOf(id.left);
  id.rehired = (await hireEmployee(w.ctx, { person: { id: personId }, companyId: w.b.companyId, departmentId: w.b.deptA, employmentType: 'full_time', hiredOn: '2026-01-01', employeeCode: 'SECOND', gradeId: w.jg2 } as Parameters<typeof hireEmployee>[1])).employmentId;
  await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id.rehired] });
  await request(id.rehired, 'sick', '2026-08-20', '2026-08-21', '2.00', 'pending');
  id.none = await hire(w, 'NONE', { hiredOn: '2026-08-01' });

  for (const name of ['rich', 'waiting', 'none', 'left'] as const) self[name] = await sessionOf(w, id[name], 'employee');
  self.rehired = self.left;
  groupHr = w.ctx;
  companyHr = await companyLogin(await hire(w, 'HRCO'), w.b.companyId);
  otherHr = await companyLogin(await hire(w, 'HROTHER', { companyId: w.company2 }), w.company2);
  const head = await hire(w, 'HEAD');
  manager = await sessionOf(w, head, 'manager');
  for (const name of ['rich', 'waiting'] as const) await setReportingLine(w.ctx, { subordinateEmploymentId: id[name], managerEmploymentId: head, lineType: 'administrative', validFrom: '2026-01-01' });
  colleague = await sessionOf(w, await hire(w, 'PEER'), 'employee');
}, 300_000);
afterAll(closeAll);

const page = (session: SessionContext, employmentId: string, over: { leaveYear?: string; onBehalf?: { readable: boolean }; locale?: string } = {}) => ({
  session, scopeIds: [w.b.companyId], me: { employmentId }, sp: { leaveYear: over.leaveYear }, locale: over.locale ?? 'en',
  today: clock.at.toISOString().slice(0, 10), ownOnly: true, onBehalf: over.onBehalf,
});
/** Both loaders for one page, compared to the byte and by structure (Maps by their entries). */
async function bothWays(label: string, p: ReturnType<typeof page>) {
  const flat = <T extends { offerFacts: ReadonlyMap<string, unknown> }>(data: T) => ({ ...data, offerFacts: [...data.offerFacts] });
  const was = flat(await beforeOneRead(() => loadMyLeaveBefore(p))), { leaveReasons, ...is } = flat(await loadMyLeave(p));
  expect(JSON.stringify(is), label).toBe(JSON.stringify(was));
  expect(is, label).toStrictEqual(was);
  // The reasons came from a read of the page's own, after the loader.
  expect(leaveReasons, label).toStrictEqual(await withIndependentTransactions(() => listActiveLeaveReasons(p.session)));
  expect(leaveReasons.map((reason) => reason.name), label).toEqual(['Exam', 'Moving house']);
  return is;
}
const card = (data: Awaited<ReturnType<typeof bothWays>>, key: string) => data.dashboard!.cards.find((c) => c.leaveTypeId === types[key]);

describe('8c6b510b: every figure is what it was', () => {
  it('the employee’s own page: this leave year, the ones before it, a year without rows and the next one', async () => {
    on(SAVED_ON);
    const now = await bothWays('rich', page(self.rich, id.rich));
    // The fixture carries what the header says.
    expect(card(now, 'annual')!.balanceIncludesLater).toMatchObject({ span: 'next', granted: 14, booked: 2, itemised: true });
    expect(card(now, 'annual')).toMatchObject({ pending: 2.5, hasEntitlement: true });
    expect(card(now, 'borrows')!.sharedBalance).not.toBeNull();
    expect(card(now, 'sick')!.balanceIncludesLater).toMatchObject({ span: 'later', itemised: false });
    expect(card(now, 'unpaid')).toMatchObject({ takenOnly: true, balance: null, taken: 1 });
    expect(card(now, 'replacement')).toMatchObject({ fromCredits: true, balance: 2 });
    expect(now.replacementLedger!.rows).toHaveLength(2);
    expect(now.replacementRequests).toHaveLength(1);
    expect(now.replacementCredits).toMatchObject({ waitingDays: 1 });
    expect(card(now, 'yearly')!.cycleStart).toBe('2026-03-15');
    expect(card(now, 'event')).toBeTruthy();
    expect([card(now, 'old'), card(now, 'women')]).toEqual([undefined, undefined]);
    expect(now.dashboard!.years).toEqual([2026, 2025, 2024]);
    expect(now.sharedGroupBalances.map((group) => group.name)).toEqual(['Care days', 'Home days']);
    expect(now.offerFacts.map(([leaveTypeId]) => leaveTypeId).sort(), 'a figure for each type offered, and for no other').toEqual(now.eligibleLeaveTypes.map((type) => type.id).sort());
    const balances = new Set<number | null>();
    for (const leaveYear of ['2026', '2025', '2024', '2019', '2027', '20x6'])
      balances.add(card(await bothWays(`rich, ${leaveYear}`, page(self.rich, id.rich, { leaveYear })), 'annual')!.balance);
    expect(balances.size, 'the years differ').toBeGreaterThanOrEqual(3);
    await bothWays('rich, in Malay', page(self.rich, id.rich, { locale: 'ms' }));
    on('2027-02-10');
    const next = await bothWays('rich, in the next leave year', page(self.rich, id.rich));
    expect(next.dashboard).toMatchObject({ selectedYear: 2027, years: [2027, 2026, 2025, 2024] });
  }, 180_000);

  it('a benefit effective date with the earlier Job Grade’s tables kept: before it, on it, and in the next leave year', async () => {
    const seen: unknown[] = [];
    for (const day of [SAVED_ON, '2026-09-30', BENEFIT_ON, '2027-02-10']) {
      on(day);
      for (const [viewer, session] of [['her own page', self.waiting], ['HR', groupHr]] as const) {
        const data = await bothWays(`waiting, ${day}, ${viewer}`, page(session, id.waiting, session === groupHr ? { onBehalf: { readable: true } } : {}));
        if (session === groupHr) seen.push([card(data, 'annual')!.entitlement, card(data, 'sick')!.entitlement]);
      }
      await bothWays(`waiting, ${day}, last year`, page(self.waiting, id.waiting, { leaveYear: '2025' }));
    }
    expect(new Set(seen.map((figures) => JSON.stringify(figures))).size, 'the date changes the figures').toBeGreaterThan(1);
  }, 180_000);

  it('two employments of one person, and an employee with no days at all', async () => {
    on(SAVED_ON);
    const second = await bothWays('rehired', page(self.rehired, id.rehired)), first = await bothWays('the employment that ended', page(self.left, id.left));
    expect(card(second, 'annual')!.balance).not.toBe(card(first, 'annual')!.balance);
    for (const [name, leaveYear] of [['rehired', '2025'], ['left', '2025'], ['none', undefined]] as const) await bothWays(`${name}, ${leaveYear}`, page(self[name], id[name], { leaveYear }));
    for (const name of ['rehired', 'left', 'none'] as const) await bothWays(`${name}, by HR`, page(groupHr, id[name], { onBehalf: { readable: true } }));
  }, 180_000);

  it('for somebody else, exactly what row security lets each caller read', async () => {
    on(SAVED_ON);
    const own = await bothWays('rich', page(self.rich, id.rich)), balance = async (label: string, session: SessionContext, leaveYear?: string) =>
      card(await bothWays(`${label}, ${leaveYear}`, page(session, id.rich, { onBehalf: { readable: true }, leaveYear })), 'annual')?.balance ?? null;
    for (const [label, session] of [['HR of the group', groupHr], ['HR of the company', companyHr]] as const) {
      expect(await balance(label, session), label).toBe(card(own, 'annual')!.balance);
      await balance(label, session, '2025');
    }
    // Their manager, HR of another company and a colleague: whatever each could read before, and no more.
    await balance('the manager', manager);
    for (const [label, session] of [['HR of another company', otherHr], ['a colleague', colleague]] as const) {
      expect([null, 0], label).toContain(await balance(label, session));
    }
  }, 180_000);

  it('shared groups: one shown, two shown, all hidden, none', async () => {
    on(SAVED_ON);
    const place = (name: string, essPlacement: 'primary' | 'secondary' | 'hidden') => owner.db.update(schema.leaveSharedGroup).set({ essPlacement }).where(eq(schema.leaveSharedGroup.id, groups[name]!));
    const states: [string, () => Promise<unknown>, string[]][] = [
      ['two shown, one hidden', async () => undefined, ['Care days', 'Home days']],
      ['one shown', () => place('Care days', 'hidden'), ['Home days']],
      ['all hidden', () => place('Home days', 'hidden'), []],
      ['the hidden one shown', () => place('Quiet days', 'primary'), ['Quiet days']],
    ];
    try {
      for (const [label, set, shown] of states) {
        await set();
        const data = await bothWays(label, page(self.rich, id.rich));
        expect(data.sharedGroupBalances.map((group) => group.name), label).toEqual(shown);
        await bothWays(`${label}, last year, by HR`, page(groupHr, id.rich, { onBehalf: { readable: true }, leaveYear: '2025' }));
        const seen = await observeStatements(() => loadMyLeave(page(self.rich, id.rich)));
        expect(sharedReads(seen.statements), `${label}: the rows are read once`).toBe(1);
      }
      expect((await bothWays('its days', page(self.rich, id.rich))).sharedGroupBalances[0]).toMatchObject({ available: 6, usedDays: 0 });
      // No leave type stands in two groups: the database keeps each in one.
      const second = await owner.db.insert(schema.leaveSharedGroupMember).values({ tenantId: w.b.tenantId, groupId: groups['Quiet days']!, leaveTypeId: types.birthday! })
        .then(() => 'accepted', (error: Error) => `${error.message} ${(error.cause as Error | undefined)?.message}`);
      expect(second).toContain('leave_shared_group_member_uq');
    } finally {
      await place('Home days', 'primary'); await place('Care days', 'secondary'); await place('Quiet days', 'hidden');
    }
  }, 180_000);

  it('the dashboard alone, as the phone and the explanations read it', async () => {
    on(SAVED_ON);
    for (const name of ['rich', 'waiting', 'rehired', 'left', 'none'] as const) for (const year of [undefined, '2025']) {
      const opts = { today: SAVED_ON, locale: 'en', year };
      const was = await withStagedHomeReads(() => myLeaveDashboard(self[name], id[name], opts)), is = await myLeaveDashboard(self[name], id[name], opts);
      expect(JSON.stringify(is), name).toBe(JSON.stringify(was));
      expect(is, name).toStrictEqual(was);
    }
  }, 180_000);
});

describe('8c6b510b: Upcoming Leave', () => {
  it('is the same list from one transaction: the employments, the applications and who decides them', async () => {
    on(SAVED_ON);
    const asks: [string, Parameters<typeof loadOwnUpcomingLeave>[0], number][] = [
      ['their own', { session: self.rich, me: { employmentId: id.rich } }, 3],
      ['two employments', { session: self.rehired, me: { employmentId: id.rehired } }, 3],
      ['nothing coming', { session: self.none, me: { employmentId: id.none } }, 2],
      ['for the employee, by HR', { session: groupHr, me: { employmentId: id.rich }, employmentIds: [id.rich] }, 2],
      ['for the employee, by HR of another company', { session: otherHr, me: { employmentId: id.rich }, employmentIds: [id.rich] }, 1],
    ];
    for (const [label, ask, transactions] of asks) {
      const was = await observeStatements(() => withIndependentTransactions(() => loadOwnUpcomingLeave(ask))), is = await observeStatements(() => loadOwnUpcomingLeave(ask));
      expect(is.result, label).toStrictEqual(was.result);
      expect([was.transactions, is.transactions], label).toEqual([transactions, 1]);
      expect(is.statements.length, label).toBe(was.statements.length - (transactions - 1));
    }
    expect((await loadOwnUpcomingLeave(asks[0]![1])).length).toBeGreaterThanOrEqual(4);
    expect((await loadOwnUpcomingLeave(asks[1]![1])).map((application) => application.leaveType)).toEqual(['Medical Leave']);
    expect(await loadOwnUpcomingLeave(asks[4]![1])).toEqual([]);
  }, 60_000);
});

describe('8c6b510b: what it costs', () => {
  it('nothing at all is read of the leave of an employee the caller may not read', async () => {
    on(SAVED_ON);
    const seen = await observeStatements(() => loadMyLeave(page(groupHr, id.rich, { onBehalf: { readable: false } })));
    expect(sharedReads(seen.statements), 'the shared read is not sent').toBe(0);
    // Which types the employee may apply for asks, as it did, who may use Replacement Leave that follows Replacement Credit.
    const offered = await observeStatements(() => listEligibleLeaveTypesFor(groupHr, id.rich, 'en'));
    expect(leaveReads(seen.statements).map((s) => s.sql)).toEqual(leaveReads(offered.statements).map((s) => s.sql));
    expect(seen.result).toMatchObject({ dashboard: null, sharedGroupBalances: [], upcoming: null, replacementCredits: null, replacementLedger: null });
    expect(seen.result.offerFacts.size, 'a zero nobody measured').toBe(0);
    expect(seen.result.eligibleLeaveTypes.length).toBeGreaterThan(5);
  });

  // Last: it adds leave types.
  it('30 more leave types add no statement and no transaction, for the employee and for HR', async () => {
    on(SAVED_ON);
    const cost = async (run: () => Promise<unknown>) => {
      await run();
      const seen = await observeStatements(run);
      expect(seen.statements.filter((s) => /^\s*(insert|update|delete)\b|pg_advisory_xact_lock\(/i.test(s.sql))).toEqual([]);
      return { transactions: seen.transactions, statements: seen.statements.length, sharedReads: sharedReads(seen.statements) };
    };
    const runs: [string, () => Promise<unknown>][] = [
      ['own', () => loadMyLeave(page(self.rich, id.rich))], ['HR', () => loadMyLeave(page(groupHr, id.rich, { onBehalf: { readable: true } }))],
      ['last year', () => loadMyLeave(page(self.rich, id.rich, { leaveYear: '2025' }))], ['dashboard', () => myLeaveDashboard(self.rich, id.rich, { today: SAVED_ON, locale: 'en' })],
      ['before', () => beforeOneRead(() => loadMyLeaveBefore(page(self.rich, id.rich)))],
    ];
    const measure = async () => {
      const out: Record<string, Awaited<ReturnType<typeof cost>>> = {};
      for (const [name, run] of runs) out[name] = await cost(run);
      return out;
    };
    const few = await measure();
    for (let i = 0; i < 30; i++) { await leaveType(`more${i}`, `Fictional Leave ${i + 1}`); await row(id.rich, `more${i}`, 'accrual', `${i + 1}.00`, '2026-01-01'); }
    const many = await measure();
    console.log('LEAVE_ONE_READ ' + JSON.stringify({ few, many }));
    const { before: fewBefore, ...fewNow } = few, { before: manyBefore, ...manyNow } = many;
    expect(manyNow).toEqual(fewNow);
    expect(Object.values(manyNow).map((c) => c.sharedReads)).toEqual([1, 1, 1, 1]);
    expect(manyBefore!.statements - fewBefore!.statements, 'before, each type cost four').toBe(120);
    expect(fewNow.own!.statements).toBeLessThan(fewBefore!.statements);
    const data = await bothWays('35 leave types', page(self.rich, id.rich));
    expect(card(data, 'more29')).toMatchObject({ balance: 30 });
    await bothWays('35 leave types, by HR', page(groupHr, id.rich, { onBehalf: { readable: true } }));
  }, 180_000);
});
