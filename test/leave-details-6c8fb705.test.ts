/**
 * 6c8fb705 — Mine > Leave Details on a real database, through the page's own loader and the page itself.
 *
 *  1. THE FIGURES ARE HR'S for the same person and date, and the Excel file's. Only Taken also has the leave of earlier leave years, which the
 *     sum in View Details names; HR's counts the leave year shown.
 *  2. THE SUM in View Details ends on the row's Available, with every part named, whatever happened to the leave.
 *  3. REPLACEMENT LEAVE: each credit once, a request waiting for approval never, and the summary equals the balance.
 *  4. LEAVE BOOKED LATER is named, not deducted, and moves to Taken when its date comes.
 *  5. OWN RECORDS ONLY, for every kind of login and whatever the address says.
 *  6. The leave year, per-event leave and the years on offer.
 *
 * Mocked: the request's session, and next-intl's request catalogue, which resolves the shipping English messages (a missing
 * key throws). Everything else is the code that ships. Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { sessionHolder } = vi.hoisted(() => ({ sessionHolder: { s: null as unknown } }));
vi.mock('@/lib/session', () => ({ getSession: vi.fn(async () => sessionHolder.s) }));
vi.mock('@/lib/scope', () => ({ scopedSession: vi.fn(async () => ({ s: sessionHolder.s, scopeIds: [], allowedCount: 1 })) }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return {
    getTranslations: async (ns?: string) => createTranslator({ locale: 'en', messages, namespace: ns as never, onError: (e: Error) => { throw e; } }),
    getLocale: async () => 'en',
  };
});

import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { setCompensation } from '../core/comp';
import { adminCancelLeave, decideLeave, requestLeave } from '../core/leave';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { hireEmployee, setReportingLine } from '../core/org';
import { grantLeaveCredit, reverseLeaveCredit, runToilExpiry, setToilPolicy } from '../core/toil';
import { todayInKualaLumpur } from '../lib/hr-date';
import { spacedDate } from '../lib/leave-details';
import { employeeBalanceRows } from '../app/leave/balance-rows/rows';
import { LEAVE_DETAILS_FIGURES, loadLeaveDetails, loadLeaveDetailsScreen, type LeaveDetailsScreen } from '../app/leave/details/data';
import LeaveDetailsPage from '../app/leave/details/page';
import { addDays, leaveBookingFrame } from './helpers/leave-booking-frame';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

const TODAY = todayInKualaLumpur();
const Y = Number(TODAY.slice(0, 4));
const d = (n: number) => addDays(TODAY, n);
/** The n-th Sunday before today: a rest day, so work on it can earn a replacement credit. */
const sunday = (n: number) => addDays(TODAY, -(new Date(`${TODAY}T00:00:00Z`).getUTCDay() || 7) - 7 * (n - 1));
const noonKL = (iso: string) => new Date(`${iso}T04:00:00Z`);

let b: Base, admin: SessionContext;
type Person = { personId: string; employmentId: string; ctx: SessionContext };

const leaveType = async (code: string, over: Partial<typeof schema.leaveType.$inferInsert> = {}, base = b) =>
  (await owner.db.insert(schema.leaveType).values({ tenantId: base.tenantId, code, name: `Fictional ${code}`, paid: true, counting: 'calendar_days', allowNegativeBalance: true, ...over }).returning({ id: schema.leaveType.id }))[0].id;
const entry = async (employmentId: string, leaveTypeId: string, days: number, effectiveOn: string, over: Partial<typeof schema.leaveLedger.$inferInsert> = {}, base = b) =>
  void (await owner.db.insert(schema.leaveLedger).values({ tenantId: base.tenantId, employmentId, leaveTypeId, entryType: 'accrual', days: days.toFixed(2), effectiveOn, ...over }));
/** An application as an approval leaves it: the request, and the deduction dated on its first day (none for imported history). */
const application = async (employmentId: string, leaveTypeId: string, startDate: string, days: number, o: { status?: 'pending' | 'approved' | 'cancelled'; unpaid?: number; withoutBalance?: true; deducted?: boolean; from?: string; base?: Base } = {}) => {
  const base = o.base ?? b, status = o.status ?? 'approved';
  const [r] = await owner.db.insert(schema.leaveRequest).values({
    tenantId: base.tenantId, employmentId, leaveTypeId, startDate, endDate: addDays(startDate, Math.max(0, Math.ceil(days) - 1)), days: days.toFixed(2), status,
    // Empty when no day is unpaid, as an approval leaves it: a recorded 0 says paid without a balance (d5444f97).
    unpaidDays: o.withoutBalance ? '0.00' : o.unpaid ? o.unpaid.toFixed(2) : null, createdAt: noonKL(addDays(startDate, -20)),
  }).returning({ id: schema.leaveRequest.id });
  if (status === 'approved' && o.deducted !== false) await entry(employmentId, o.from ?? leaveTypeId, o.withoutBalance ? 0 : (o.unpaid ?? 0) - days, startDate, { entryType: 'debit', sourceRequestId: r.id }, base);
  return r.id;
};
const hire = async (name: string, role: 'employee' | 'manager' | 'hr_admin' = 'employee', hiredOn = '2020-01-01', base = b, companyId = base.companyId, departmentId = base.deptA): Promise<Person> => {
  const e = await hireEmployee(adminCtx(base), { person: { fullName: name, primaryEmail: `${randomUUID()}@details.test` }, companyId, departmentId, employmentType: 'full_time', hiredOn });
  const ctx: SessionContext = { tenantId: base.tenantId, userId: await createAppUser(base.tenantId, e.personId, role), personId: e.personId, roles: [role], entitlements: (await entitledCtx(base)).entitlements };
  return { personId: e.personId, employmentId: e.employmentId, ctx };
};
const open = (who: Person, input: Record<string, string> = {}) => loadLeaveDetailsScreen(who.ctx, input, 'en');
const rowOf = (screen: LeaveDetailsScreen, id: string) => screen.rows.find((r) => r.leaveTypeId === id)!;
/** The parts of the sum, checked to end on the row's Available with nothing left over. */
const sumOf = async (who: Person, type: string, input: Record<string, string> = {}) => {
  const screen = await open(who, { ...input, type });
  const line = screen.panel!.line!;
  expect(screen.panel!.row.leaveTypeId).toBe(type);
  expect(line.available, 'the sum ends on the row’s Available').toBe(rowOf(screen, type).available);
  expect(Math.round(line.terms.reduce((n, t) => n + t.days, 0) * 100), 'the parts add up to it').toBe(Math.round(line.available * 100));
  expect(line.unexplained, 'every part is named').toBe(0);
  return { screen, panel: screen.panel!, terms: Object.fromEntries(line.terms.map((t) => [t.key, t.days])) };
};

type Node = { type?: string; props?: Record<string, unknown>; rendered?: unknown };
const walk = (node: unknown, visit: (n: Node) => void): void => {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  if (!node || typeof node !== 'object') return;
  visit(node as Node);
  Object.values(node).forEach((n) => walk(n, visit));
};
/** The words under a node of the rendered page, as a reader meets them. */
const words = (node: unknown): string => {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(words).join('');
  const n = node as Node | null;
  return n && typeof n === 'object' ? words(n.rendered ?? n.props?.children ?? '') : '';
};
const render = async (who: { ctx: SessionContext }, input: Record<string, string> = {}) => {
  sessionHolder.s = who.ctx;
  const tree = await serverTreeSnapshot(await LeaveDetailsPage({ searchParams: Promise.resolve(input) }));
  const all = (testId: string) => { const found: Node[] = []; walk(tree, (n) => { if (n.props?.['data-testid'] === testId) found.push(n); }); return found; };
  return { text: JSON.stringify(tree), all, one: (testId: string) => words(all(testId)[0]) };
};

beforeAll(async () => { await migrateTestDb(); });
afterAll(async () => { await closeAll(); });
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  admin = await entitledCtx(b);
});

/** Annual Leave with every part a balance can have, a type that borrows from it, and per-event leave. */
async function annualWorld() {
  const AL = await leaveType('FXAL', { role: 'annual' }), EL = await leaveType('FXEL', { balanceSourceTypeId: AL });
  const SL = await leaveType('FXSL');
  const ML = await leaveType('FXML', { yearCycleOverride: 'event', eventDaysPerEvent: '3.00', eventMaxEvents: 1 });
  const nurul = await hire('Nurul Aina');
  const e = nurul.employmentId;
  await entry(e, AL, 12, `${Y - 1}-01-01`);
  await application(e, AL, `${Y - 1}-05-04`, 4); // an earlier leave year
  await entry(e, AL, 14, `${Y}-01-01`);
  await entry(e, AL, 1.5, `${Y}-01-05`, { entryType: 'adjustment', reason: 'Fictional long service days' });
  await entry(e, AL, -0.5, `${Y}-01-06`, { entryType: 'adjustment', reason: 'Fictional correction' });
  const taken = await application(e, AL, `${Y}-01-07`, 3);
  await application(e, AL, `${Y}-01-12`, 2, { unpaid: 1 });
  await application(e, EL, `${Y}-01-14`, 1, { from: AL }); // borrowed
  await application(e, AL, `${Y}-01-15`, 2, { status: 'pending' });
  await application(e, EL, `${Y}-01-16`, 0.5, { status: 'pending' });
  await application(e, AL, `${Y}-01-17`, 5, { status: 'cancelled' });
  const imported = await application(e, AL, `${Y}-01-18`, 2, { deducted: false });
  await entry(e, SL, 2, `${Y}-01-01`);
  await application(e, SL, `${Y}-01-20`, 0.5);
  await application(e, ML, `${Y}-01-22`, 3, { status: 'pending' });
  return { AL, EL, SL, ML, nurul, taken, imported };
}
/** A date every record above is on or before. In the first weeks of January it is ahead of today. */
const AS_OF = TODAY > `${Y}-01-31` ? TODAY : `${Y}-01-31`;

describe('1 · the figures', () => {
  it('are HR’s row for the same person and date, and the Excel file’s; only per-event zeros are shown as not applicable', async () => {
    const w = await annualWorld();
    let compared = 0;
    for (const asOf of [AS_OF, `${Y}-01-10`, `${Y - 1}-12-31`]) {
      const hr = new Map((await employeeBalanceRows(admin, w.nurul.employmentId, asOf, 'en')).map((r) => [r.leaveTypeId, r]));
      const file = await loadLeaveDetails(w.nurul.ctx, { asOf }, 'en');
      const screen = await open(w.nurul, { asOf });
      expect(screen.rows.map((r) => r.leaveTypeId), 'the same rows in the same order as the file').toEqual(file.rows.map((r) => r.leaveTypeId));
      for (const r of screen.rows) for (const figure of LEAVE_DETAILS_FIGURES) {
        // The 4 days of Annual Leave taken the year before.
        const earlier = figure === 'taken' && r.leaveTypeId === w.AL && asOf >= `${Y}-01-01` ? 4 : 0;
        const inHrsRow = hr.get(r.leaveTypeId)![figure], theirs = earlier ? inHrsRow! + earlier : inHrsRow;
        expect(file.rows.find((f) => f.leaveTypeId === r.leaveTypeId)![figure], `${asOf} ${r.code} ${figure}: the file`).toBe(theirs);
        if (r.leaveTypeId === w.ML && r[figure] === null) expect([0, 3, -3, null], `${asOf} ${figure}: only a per-event zero, or what a pending application does to it`).toContain(theirs);
        else expect(r[figure], `${asOf} ${r.code} ${figure}`).toBe(theirs);
        compared++;
      }
    }
    expect(compared, 'non-vacuity').toBeGreaterThan(5 * LEAVE_DETAILS_FIGURES.length);
    const now = await open(w.nurul, { asOf: AS_OF });
    expect(rowOf(now, w.AL)).toMatchObject({ taken: 9, share: 1, pending: 2, pendingShare: 0.5 });
    expect(rowOf(now, w.EL)).toMatchObject({ taken: 0, share: 1, pendingShare: 0.5 });
    expect(rowOf(now, w.ML), 'an application for an event is not an overdrawn balance').toMatchObject({ pending: 3, taken: 0, available: null, overutilized: null, balance: null, fullEntitlement: null, period: { kind: 'event', perEvent: 3, maxEvents: 1, maxTotalDays: null } });
  });
});

describe('2 · View Details adds up', () => {
  it('names earlier years, unpaid days, adjustments, days another type used and pending days, and lists the records behind them', async () => {
    const w = await annualWorld();
    const { panel, terms } = await sumOf(w.nurul, w.AL, { asOf: AS_OF });
    expect(terms).toMatchObject({ adjustment: 1, taken: -9, share: -1, unpaid: 1, earlierYears: 4, pending: -2, pendingShare: -0.5 });
    expect(panel.records!.taken).toMatchObject({ count: 4, days: 9 });
    expect(panel.records!.taken.rows.map((r) => [r.startDate, r.days, r.notDeducted]), 'newest first; imported history says it was not deducted').toEqual([
      [`${Y}-01-18`, 0, 2], [`${Y}-01-12`, 2, 0], [`${Y}-01-07`, 3, 0], [`${Y - 1}-05-04`, 4, 0],
    ]);
    expect(panel.records!.taken.rows[2]).toMatchObject({ id: w.taken, appliedOn: addDays(`${Y}-01-07`, -20), endDate: `${Y}-01-09` });
    expect(panel.records!.pending).toMatchObject({ count: 1, days: 2 });
    expect(panel.records!.booked).toMatchObject({ count: 0, days: 0, rows: [] });
    const earlier = await sumOf(w.nurul, w.AL, { asOf: `${Y - 1}-12-31` });
    expect(earlier.terms, 'as at the end of last year').toEqual({ earned: 12, taken: -4 });
    expect((await sumOf(w.nurul, w.SL, { asOf: AS_OF })).terms).toEqual({ earned: 2, taken: -0.5 });

    const page = await render(w.nurul, { asOf: AS_OF, type: w.AL });
    expect(page.one('leave-details-sum')).toMatch(/− 9\.00 taken− 1\.00 used by other leave types\+ 1\.00 taken as unpaid\+ 4\.00 taken in earlier leave years− 2\.00 pending− 0\.50 pending in other leave types= /);
    expect(page.one('leave-details-taken')).toContain('Leave taken · 9.00 days');
    expect(page.one('leave-details-taken')).toContain('2.00 days, not deducted from this balance');
    expect(page.one('leave-details-pending')).toMatch(/Pending leave · 2\.00 days.*Waiting for approval/);
    expect(page.one('leave-details-adjustments')).toMatch(/Adjustments · \+1\.00 day.*−0\.50Fictional correction.*\+1\.50Fictional long service days/);
    expect(page.all('leave-details-booked'), 'a list with nothing in it is not shown').toHaveLength(0);
  });

  it('a type that uses another type’s balance says so and shows no sum of its own; per-event leave shows neither a sum nor 0.00 left', async () => {
    const w = await annualWorld();
    const borrowed = (await open(w.nurul, { asOf: AS_OF, type: w.EL })).panel!;
    expect(borrowed.line).toBeNull();
    expect(borrowed.records!.taken).toMatchObject({ count: 1, days: 1 });
    expect(borrowed.records!.pending).toMatchObject({ count: 1, days: 0.5 });
    const page = await render(w.nurul, { asOf: AS_OF, type: w.EL });
    expect(page.one('leave-details-panel')).toContain('This leave uses your Fictional FXAL balance.');
    expect(page.one('leave-details-panel')).toContain('Taken from Fictional FXAL1.00');
    const event = (await open(w.nurul, { asOf: AS_OF, type: w.ML })).panel!;
    expect(event.line).toBeNull();
    const shown = await render(w.nurul, { asOf: AS_OF, type: w.ML });
    expect(shown.one('leave-details-event-note')).toContain('Given per event: up to 3.00 day(s) for each event. At most 1 event(s) over your service.');
    expect(shown.all('leave-details-sum')).toHaveLength(0);
    walk(JSON.parse(shown.text), (n) => { if (n.props?.['data-figure']) expect(n.props['data-figure'], 'Taken is the only figure').toBe('taken'); });
  });

  // d5444f97 — a No Balance leave type with Allow Unpaid Leave not ticked: its days are Taken, were paid, and came off no balance.
  it('days that were paid without a balance are named apart from unpaid ones', async () => {
    const NB = await leaveType('FXNB', { entitlementType: 'none' }), UP = await leaveType('FXUP', { entitlementType: 'none', paid: false, allowUnpaidLeave: true });
    const who = await hire('Priya Fictional'), e = who.employmentId;
    await application(e, NB, `${Y}-01-07`, 2, { withoutBalance: true });
    await application(e, UP, `${Y}-01-12`, 3, { unpaid: 3 });
    const paid = await sumOf(who, NB, { asOf: AS_OF }), unpaid = await sumOf(who, UP, { asOf: AS_OF });
    expect(paid.terms).toMatchObject({ taken: -2, withoutBalance: 2 });
    expect(paid.terms).not.toHaveProperty('unpaid');
    expect(unpaid.terms).toMatchObject({ taken: -3, unpaid: 3 });
    expect(unpaid.terms).not.toHaveProperty('withoutBalance');
    expect(paid.panel.records!.taken).toMatchObject({ count: 1, days: 2 });
    expect(rowOf(paid.screen, NB)).toMatchObject({ taken: 2, available: 0 });
    const hr = new Map((await employeeBalanceRows(admin, e, AS_OF, 'en')).map((r) => [r.leaveTypeId, r]));
    expect([hr.get(NB)!.taken, hr.get(UP)!.taken], 'HR sees the same').toEqual([2, 3]);
    expect((await render(who, { asOf: AS_OF, type: NB })).one('leave-details-sum')).toMatch(/− 2\.00 taken\+ 2\.00 taken without using a balance= /);
  });

  it('a deduction no application made is named; what nothing explains is shown as other changes and reported', async () => {
    const AL = await leaveType('FXAL'), who = await hire('Daniel Lim');
    await entry(who.employmentId, AL, 10, `${Y}-01-01`);
    await entry(who.employmentId, AL, -2, `${Y}-01-01`, { entryType: 'debit', reason: 'Fictional opening deduction' });
    const { terms } = await sumOf(who, AL, { asOf: AS_OF });
    expect(terms).toEqual({ earned: 10, taken: -2 });
    expect((await render(who, { asOf: AS_OF, type: AL })).one('leave-details-taken')).toContain('Other deductions, not from a leave application2.00');
  });
});

describe('3 · Replacement Leave', () => {
  const POLICY = (over: Record<string, unknown> = {}) => ({
    companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked' as const, expiryDays: 90, onExpiry: 'lapse' as const, allowFirstScheduleEligible: false,
    autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true, ...over,
  });
  const replacementType = async () => (await owner.db.select({ id: schema.leaveType.id }).from(schema.leaveType).where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'REPLACEMENT'))))[0].id;
  const credit = (who: Person, workedDate: string, days: number, expiresOn: string, on = TODAY) =>
    grantLeaveCredit(admin, { employmentId: who.employmentId, workedDate, days, reason: 'Fictional stocktake', expiresOn, today: on, approvedOn: noonKL(on) });
  const { applyOn, monday } = leaveBookingFrame({ today: TODAY, leadDays: 14, lastOffset: 7 });

  it('counts each approved credit once and a waiting request never, through part use, a cancelled leave, expiry, pay and reversal', async () => {
    const who = await hire('Nurul Aina'), boss = await hire('Marcus Manager', 'manager');
    await setCompensation(admin, { employmentId: who.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2020-01-01' });
    await setReportingLine(admin, { subordinateEmploymentId: who.employmentId, managerEmploymentId: boss.employmentId, lineType: 'administrative', validFrom: '2020-01-01' });
    await setLeaveApprovalPolicy(admin, { companyId: b.companyId, levels: ['direct_manager'] });
    await setToilPolicy(admin, POLICY());
    const first = await credit(who, sunday(6), 2, d(200));
    const RL = await replacementType();
    const steps: Record<string, unknown> = {};
    const step = async (name: string, asOf = addDays(monday, 7)) => {
      const { panel, terms } = await sumOf(who, RL, { asOf });
      steps[name] = terms;
      return { panel, terms, by: Object.fromEntries(panel.replacement!.credits.map((c) => [c.workedDate, [c.approvedDays, c.used, c.left, c.status]])) };
    };

    expect((await step('approved')).by).toEqual({ [sunday(6)]: [2, 0, 2, 'available'] });

    // Used by one day of leave, given back when HR cancelled it, and used again.
    const book = async (startDate: string) => {
      const { leaveRequestId } = await requestLeave(who.ctx, { employmentId: who.employmentId, leaveTypeId: RL, startDate, endDate: startDate, reason: 'Fictional errand', today: applyOn });
      await decideLeave(boss.ctx, { leaveRequestId, decision: 'approved' });
      return leaveRequestId;
    };
    const gone = await book(monday);
    expect((await step('part used')).by[sunday(6)]).toEqual([2, 1, 1, 'partially_used']);
    expect((await sumOf(who, RL)).terms, 'today the booked leave is not deducted yet').toEqual({ approved: 2 });
    await adminCancelLeave(admin, { leaveRequestId: gone, reason: 'Fictional change of plan' });
    const back = await step('cancelled leave');
    expect([back.terms, back.by[sunday(6)], back.panel.records!.taken.count]).toEqual([{ approved: 2 }, [2, 0, 2, 'available'], 0]);
    await book(addDays(monday, 1));
    await book(addDays(monday, 2));
    expect((await step('used up')).by[sunday(6)]).toEqual([2, 2, 0, 'fully_used']);

    // Expired, paid out when it expired, and taken back by HR. Then one that is past its date but not processed yet.
    await credit(who, sunday(20), 0.37, d(-30), d(-120));
    await setToilPolicy(admin, POLICY({ onExpiry: 'convert_to_pay' }));
    await credit(who, sunday(21), 1.25, d(-31), d(-120));
    await setToilPolicy(admin, POLICY());
    await runToilExpiry(admin, { today: TODAY });
    const reversed = await credit(who, sunday(2), 0.5, d(100));
    await reverseLeaveCredit(admin, { accrualId: reversed.accrualId, reason: 'Fictional wrong date', today: TODAY });
    await credit(who, sunday(19), 0.75, d(-2), d(-120));
    await credit(who, sunday(1), 1.25, d(90));
    await entry(who.employmentId, RL, 1, d(-3), { entryType: 'adjustment', reason: 'Fictional opening credit' });
    // Never counted: a request that is waiting, and one that was refused.
    await owner.db.insert(schema.replacementLeaveRequest).values((['pending', 'pending', 'rejected'] as const).map((status) => ({ tenantId: b.tenantId, employmentId: who.employmentId, unit: 'day' as const, totalDays: '3.00', submittedOn: TODAY, status })));

    const all = await step('everything');
    expect(all.terms).toEqual({ approved: 6.12, used: -2, expired: -0.37, paidOut: -1.25, reversed: -0.5, adjustment: 1 });
    expect(all.by).toEqual({
      [sunday(1)]: [1.25, 0, 1.25, 'available'], [sunday(2)]: [0.5, 0, 0, 'reversed'], [sunday(6)]: [2, 2, 0, 'fully_used'],
      [sunday(19)]: [0.75, 0, 0, 'expired'], [sunday(20)]: [0.37, 0, 0, 'expired'], [sunday(21)]: [1.25, 0, 0, 'paid_out'],
    });
    expect(all.panel.replacement).toMatchObject({ expiredNotRemoved: 0.75, waitingRequests: 2, adjustments: [{ effectiveOn: d(-3), days: 1, reason: 'Fictional opening credit' }] });
    expect(all.panel.replacement!.credits[0].workedDate, 'the one that can be used is on top').toBe(sunday(1));
    expect(new Set(all.panel.replacement!.credits.map((c) => c.accrualId)).size).toBe(6);
    expect(first.accrualId).toBe(all.panel.replacement!.credits.find((c) => c.workedDate === sunday(6))!.accrualId);
    expect((await step('before the last credits', addDays(sunday(6), -1))).by, 'an earlier date has only the credits earned by then').not.toHaveProperty(sunday(6));

    const page = await render(who, { asOf: addDays(monday, 7), type: RL });
    expect(page.one('leave-details-sum')).toBe('6.12 approved− 2.00 used− 0.37 expired− 1.25 paid out− 0.50 reversed by HR+ 1.00 adjustment= 3.00');
    expect(rowOf(await open(who, { asOf: addDays(monday, 7) }), RL).taken, 'as on HR’s row, Taken also has what expired, was paid out and was taken back: 2 + 0.37 + 1.25 + 0.5').toBe(4.12);
    expect(page.one('leave-details-taken')).toContain('Leave taken with these credits · 2.00 days');
    expect(page.one('leave-details-taken'), 'an expired credit is not leave taken').not.toContain('Other deductions');
    expect(page.one('leave-details-waiting')).toBe('2 requests are waiting for approval and are not counted here. Open Replacement Credit Request');
    expect(page.one('leave-details-credits')).toContain(`Used, Left and Status are as they are today, ${spacedDate(TODAY)}.`);
    expect(page.text, 'no amount of money').not.toMatch(/RM\s?\d|amountOwed|valuation/i);
  });

  it('a rehired person sees the credits of the employment the balance is for, never the earlier one’s', async () => {
    await setToilPolicy(admin, POLICY());
    const who = await hire('Rehired Rina', 'employee', '2024-01-01');
    await setCompensation(admin, { employmentId: who.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
    await credit(who, sunday(1), 1, d(80));
    const RL = await replacementType();
    const [old] = await owner.db.insert(schema.employment).values({ tenantId: b.tenantId, personId: who.personId, companyId: b.companyId, hiredOn: '2018-01-01', terminatedOn: '2022-06-30', employeeCode: `OLD-${randomUUID().slice(0, 4)}` }).returning({ id: schema.employment.id });
    await owner.db.insert(schema.toilAccrual).values({ tenantId: b.tenantId, employmentId: old.id, workedDate: '2022-01-02', otMinutes: 480, daysCredited: '9.00', accrualBasis: 'hours_worked', dayType: 'rest_day', source: 'hr_manual_grant', approvedOn: noonKL('2022-01-03'), expiresOn: d(300) });
    await entry(old.id, RL, 9, '2022-01-02', { entryType: 'in_lieu_accrual' });
    await application(old.id, RL, '2022-02-01', 1);
    const { panel, terms } = await sumOf(who, RL);
    expect(terms).toEqual({ approved: 1 });
    expect(panel.replacement!.credits.map((c) => c.approvedDays)).toEqual([1]);
    expect(panel.records!.taken.count).toBe(0);
  });
});

describe('4 · leave booked after the date', () => {
  it('is named under the table and in the panel, not deducted, and moves into Taken when its date comes', async () => {
    const AL = await leaveType('FXAL'), SL = await leaveType('FXSL'), who = await hire('Nurul Aina');
    await entry(who.employmentId, AL, 14, `${Y}-01-01`);
    await entry(who.employmentId, SL, 5, `${Y}-01-01`);
    await application(who.employmentId, AL, d(1), 2);
    await application(who.employmentId, AL, d(10), 3, { status: 'pending' });
    const before = await open(who, { type: AL });
    expect(rowOf(before, AL)).toMatchObject({ taken: 0, available: 14, pending: 0, bookedAfter: 2 });
    expect(rowOf(before, SL).bookedAfter).toBe(0);
    expect(before.panel!.records!.booked).toMatchObject({ count: 1, days: 2 });
    const page = await render(who, { type: AL });
    expect(page.one('leave-details-booked-after')).toContain('Fictional FXAL: 2.00 days booked after this date, not deducted yet.');
    expect(page.one('leave-details-booked')).toContain('Booked after this date · 2.00 days, not deducted yet');
    const after = await open(who, { asOf: d(1), type: AL });
    expect(rowOf(after, AL)).toMatchObject({ taken: 2, available: 12, bookedAfter: 0 });
    expect(after.panel!.records!.booked.count).toBe(0);
  });

  it('for an earlier year looks only to the end of that leave year', async () => {
    const AL = await leaveType('FXAL'), who = await hire('Nurul Aina');
    await entry(who.employmentId, AL, 14, `${Y - 1}-01-01`);
    await application(who.employmentId, AL, `${Y - 1}-11-02`, 2);
    await application(who.employmentId, AL, `${Y}-01-04`, 1);
    expect(rowOf(await open(who, { asOf: `${Y - 1}-06-30` }), AL).bookedAfter).toBe(2);
    expect(rowOf(await open(who, { asOf: `${Y - 1}-12-31` }), AL).bookedAfter).toBe(0);
  });
});

describe('5 · own records only', () => {
  it('an employee, a manager and an HR administrator each see their own, whatever the address names; a person of another company or tenant is out of reach', async () => {
    const AL = await leaveType('FXAL');
    const nurul = await hire('Nurul Aina'), boss = await hire('Marcus Manager', 'manager'), hana = await hire('Hana Personnel', 'hr_admin');
    await setReportingLine(admin, { subordinateEmploymentId: nurul.employmentId, managerEmploymentId: boss.employmentId, lineType: 'administrative', validFrom: '2020-01-01' });
    const [second] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Contoh Logistics Sdn Bhd' }).returning({ id: schema.company.id });
    const [fleet] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: second.id, name: 'Fleet' }).returning({ id: schema.department.id });
    const daniel = await hire('Daniel Lim', 'employee', '2020-01-01', b, second.id, fleet.id);
    const b2 = await seedBase(), AL2 = await leaveType('FXAL', {}, b2), dina = await hire('Dina Elsewhere', 'employee', '2020-01-01', b2);
    const people = [[nurul, AL, 11, b], [boss, AL, 12, b], [hana, AL, 13, b], [daniel, AL, 14, b], [dina, AL2, 15, b2]] as const;
    const request = new Map<Person, string>();
    for (const [who, type, days, base] of people) {
      await entry(who.employmentId, type, days, `${Y}-01-01`, {}, base);
      request.set(who, await application(who.employmentId, type, `${Y}-01-07`, 1, { base }));
      await application(who.employmentId, type, addDays(AS_OF, 5), 1, { base });
    }
    // Both the manager and HR can read Nurul's application through row security, so it is the page that keeps to their own.
    for (const who of [boss, hana]) expect(await withTenant(who.ctx, (tx) => tx.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, request.get(nurul)!)))).toHaveLength(1);
    for (const [who, type, days] of people) for (const [other] of people) {
      if (other === who) continue;
      const screen = await open(who, { asOf: AS_OF, type, emp: other.employmentId, employmentId: other.employmentId, personId: other.personId, request: request.get(other)! });
      expect(screen.me!.employmentId).toBe(who.employmentId);
      expect(rowOf(screen, type)).toMatchObject({ balance: days - 1, bookedAfter: 1 });
      expect(screen.panel!.records!.taken.rows.map((r) => r.id)).toEqual([request.get(who)]);
      expect(JSON.stringify(screen)).not.toContain(other.employmentId);
      expect(JSON.stringify(screen)).not.toContain(request.get(other)!);
    }
  });

  it('opens nothing for a leave type that is not one of the rows: another tenant’s, one with no days, or nonsense', async () => {
    const AL = await leaveType('FXAL'), EMPTY = await leaveType('FXZZ'), who = await hire('Nurul Aina');
    await entry(who.employmentId, AL, 14, `${Y}-01-01`);
    const b2 = await seedBase(), theirs = await leaveType('FXAL', {}, b2);
    for (const type of [EMPTY, theirs, randomUUID(), 'x', '']) expect((await open(who, { type })).panel, type).toBeNull();
    expect((await open(who, { type: AL })).panel).not.toBeNull();
    expect((await open(who, { type: AL, q: 'nothing like it' })).panel, 'not when the search leaves it out').toBeNull();
    // An application id is not a leave type either.
    expect((await open(who, { type: await application(who.employmentId, AL, `${Y}-01-07`, 1) })).panel).toBeNull();
  });

  it('a login with no employee record sees that it is not linked, and nothing is read for it', async () => {
    const AL = await leaveType('FXAL');
    const nobody = { ctx: adminCtx(b) };
    expect(await loadLeaveDetailsScreen(nobody.ctx, { type: AL }, 'en')).toMatchObject({ me: null, rows: [], panel: null });
    expect((await render(nobody, { type: AL })).one('leave-details-not-linked')).not.toBe('');
  });
});

describe('6 · the leave year', () => {
  it('each type shows its own: calendar, anniversary, the first part year, per event, and the balance it borrows from', async () => {
    const [CAL, ANN, A2C] = [await leaveType('FXCAL'), await leaveType('FXANN', { yearCycleOverride: 'a2a' }), await leaveType('FXATC', { yearCycleOverride: 'a2c' })];
    const BOR = await leaveType('FXBOR', { balanceSourceTypeId: ANN });
    const who = await hire('Nurul Aina', 'employee', `${Y - 1}-03-15`);
    for (const type of [CAL, ANN, A2C]) for (const on of [`${Y - 1}-04-01`, `${Y}-04-01`]) await entry(who.employmentId, type, 5, on);
    await application(who.employmentId, BOR, `${Y}-04-02`, 1, { from: ANN });
    const page = async (asOf: string) => {
      const shown = await render(who, { asOf });
      return Object.fromEntries(shown.all('leave-details-row').map((r) => {
        const cells: Node[] = []; walk(r, (n) => { if (n.props?.['data-testid'] === 'leave-details-period') cells.push(n); });
        return [r.props!['data-leave-type'], words(cells[0])];
      }));
    };
    const feb = (y: number) => spacedDate(addDays(`${y}-03-01`, -1));
    expect(await page(`${Y}-06-30`)).toEqual({
      [CAL]: `01 Jan ${Y} – 31 Dec ${Y}Entitlement year ${Y}`, [A2C]: `01 Jan ${Y} – 31 Dec ${Y}Entitlement year ${Y}`,
      [ANN]: `01 Mar ${Y} – ${feb(Y + 1)}Entitlement year ${Y}`, [BOR]: `01 Mar ${Y} – ${feb(Y + 1)}Entitlement year ${Y}`,
    });
    expect(await page(`${Y - 1}-12-31`), 'the year they joined starts on the day they joined').toEqual({
      [CAL]: `15 Mar ${Y - 1} – 31 Dec ${Y - 1}Entitlement year ${Y - 1}`, [A2C]: `15 Mar ${Y - 1} – 31 Dec ${Y - 1}Entitlement year ${Y - 1}`,
      [ANN]: `15 Mar ${Y - 1} – ${feb(Y)}Entitlement year ${Y - 1}`, [BOR]: `15 Mar ${Y - 1} – ${feb(Y)}Entitlement year ${Y - 1}`,
    });
  });

  it('offers this year and the earlier years with records, whatever date or search is on screen; today is the default', async () => {
    const AL = await leaveType('FXAL'), SL = await leaveType('FXSL'), who = await hire('Nurul Aina', 'employee', '2015-01-01');
    await entry(who.employmentId, AL, 5, `${Y - 1}-01-01`);
    await entry(who.employmentId, SL, 5, `${Y - 3}-01-01`);
    const screen = await open(who);
    expect([screen.asOf, screen.years]).toEqual([TODAY, [Y, Y - 1, Y - 3]]);
    expect((await open(who, { asOf: `${Y - 3}-12-31`, q: 'fxal' })).years).toEqual([Y, Y - 1, Y - 3]);
    const page = await render(who);
    expect(page.one('leave-details-as-at')).toBe(`Balances as at ${spacedDate(TODAY)}`);
  });
});
