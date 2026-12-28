/**
 * c507f512 revision 5 — the days beside each leave type ARE what the submission checks, proved by submitting.
 *
 * For every kind of leave type the list has words for, one employee's real figure is read the way the page reads it
 * (app/leave/own-leave-offers.ts), then a real application for one day more is refused and one for exactly those days is
 * accepted. The credits behind Replacement Leave are checked against the balance and the approval that spends them.
 * Then the page itself: what it hands the browser, for an employee and for an HR administrator, and that a figure HR hides
 * is in no part of it, the order included. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { isValidElement } from 'react';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave' }),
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
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));
// bcf3c0ce took the switches away, so today every line is visible. The stored choice is honoured here, as it was before and
// would be again if the switches came back: the page must not depend on them staying away.
const essViewAsked = vi.hoisted(() => ({ hidden: 0 }));
vi.mock('../core/ess-view', async (importOriginal) => {
  const real = await importOriginal<typeof import('../core/ess-view')>();
  return {
    ...real,
    resolveEssView: (stored?: Record<string, boolean> | null) => {
      if (stored?.available !== false) return real.resolveEssView(stored);
      essViewAsked.hidden += 1;
      return { ...real.resolveEssView(stored), available: false };
    },
  };
});

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setRestDay } from '../core/roster';
import { grantLeaveCredit, setToilPolicy } from '../core/toil';
import { decideLeave, editLeaveRequest, leaveTypeApplySummary, previewLeaveDeduction, requestLeave } from '../core/leave';
import { listEligibleLeaveTypesFor, listLeaveTypes } from '../core/read';
import { leaveTypeOffer, leaveTypeEditOffer, type LeaveTypeOffer } from '../lib/leave-type-offer';
import { leaveOfferFacts, ownLeaveOffers, readLeaveTypePositions } from '../app/leave/own-leave-offers';
import LeavePage from '../app/leave/page';
import ApprovalStatusPage from '../app/leave/approval-status/page';
import { addDays } from './helpers/leave-booking-frame';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { observeStatements } from './helpers/statement-observer';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

/** The clock stands on a day early in a leave year: an employee may not apply for days of the next one, and nothing here
 *  depends on the real date. */
const TODAY = '2026-02-16';
type Person = { employmentId: string; personId: string; ctx: SessionContext };
let b: Base, admin: SessionContext;
const types: Record<string, string> = {};

async function hire(name: string, role: 'employee' | 'hr_admin' = 'employee'): Promise<Person> {
  const e = await hireEmployee(admin, { person: { fullName: name, primaryEmail: `offer_${randomUUID().slice(0, 8)}@t.local` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' });
  await setCompensation(admin, { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  return { ...e, ctx: { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, e.personId, role), personId: e.personId, roles: [role], entitlements: admin.entitlements } };
}
async function leaveType(key: string, name: string, values: Partial<typeof schema.leaveType.$inferInsert> = {}) {
  const [row] = await owner.db.insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: `T_${key.toUpperCase()}`, name, paid: true, counting: 'calendar_days', allowNegativeBalance: false, ...values }).returning({ id: schema.leaveType.id });
  types[key] = row!.id;
}
const grant = (who: Person, key: string, days: number) => owner.db.insert(schema.leaveLedger)
  .values({ tenantId: b.tenantId, employmentId: who.employmentId, leaveTypeId: types[key]!, entryType: 'accrual', days: days.toFixed(2), effectiveOn: '2025-01-01' });

/** Every application stands on dates of its own, so no rule about the same dates answers instead of the balance. */
let next = 40;
const apply = (who: Person, key: string, days: number, extra: Partial<Parameters<typeof requestLeave>[1]> = {}) => {
  const startDate = addDays(TODAY, next); next += Math.ceil(days) + 1;
  return requestLeave(who.ctx, { employmentId: who.employmentId, leaveTypeId: types[key]!, startDate, endDate: addDays(startDate, Math.ceil(days) - 1), today: TODAY, ...extra });
};
const catalogue = async () => (await listLeaveTypes(admin)).filter((type) => type.archivedAt == null);
const factsOf = async (who: Person) => {
  const all = await catalogue();
  return leaveOfferFacts(all, await readLeaveTypePositions(who.ctx, who.employmentId, all.map((type) => type.id)));
};
const offerOf = async (who: Person, key: string): Promise<LeaveTypeOffer> => leaveTypeOffer((await factsOf(who)).get(types[key]!)!);
const SPLIT = (action: 'split_unpaid' | 'block') => [{ trigger: 'insufficient_balance', action, enabled: true }] as never;

type Part = { name: string; props: Record<string, unknown> };
const AsyncFunction = (async () => {}).constructor;
async function partsOf(node: unknown, out: Part[] = []): Promise<Part[]> {
  if (Array.isArray(node)) { for (const child of node) await partsOf(child, out); return out; }
  if (!isValidElement(node)) {
    // A row handed to a client list holds its buttons among its own fields.
    if (node && typeof node === 'object' && Object.getPrototypeOf(node) === Object.prototype) for (const value of Object.values(node)) await partsOf(value, out);
    return out;
  }
  const { type, props } = node as { type: unknown; props: Record<string, unknown> };
  if (typeof type === 'function') {
    out.push({ name: type.name, props });
    if (type instanceof AsyncFunction) return partsOf(await (type as (p: unknown) => Promise<unknown>)(props), out);
    let drawn: unknown, leaf = false;
    try { drawn = (type as (p: unknown) => unknown)(props); } catch { leaf = true; }
    if (!leaf) return partsOf(drawn, out);
  }
  for (const value of Object.values(props)) await partsOf(value, out);
  return out;
}
/** The person's two own leave screens, as one list of parts: Leave Request (the apply form, the balances) and, since c7655244,
 *  Approval Status (the applications, each with its Edit form). */
const page = async (who: Person) => {
  state.session = who.ctx;
  const request = await partsOf(await LeavePage({ searchParams: Promise.resolve({}) as never }));
  return partsOf(await ApprovalStatusPage({ searchParams: Promise.resolve({}) as never }), request);
};
type FormProps = { types: { id: string; label: string; offer: LeaveTypeOffer | null }[]; employeeOptions?: unknown; replacementCredits: { credits: unknown[]; otherDays: number; waitingDays: number } | null };
const applyForm = async (who: Person) => (await page(who)).find((part) => part.name === 'RequestLeaveDialog')!.props as unknown as FormProps;

beforeAll(async () => {
  vi.useFakeTimers({ now: new Date(`${TODAY}T02:00:00Z`), toFake: ['Date'] });
  await migrateTestDb(); await resetDb(); b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  admin = await entitledCtx(b);
  await setToilPolicy(admin, { companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'lapse', allowFirstScheduleEligible: true, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true } as never);
  const [replacement] = await owner.db.select({ id: schema.leaveType.id }).from(schema.leaveType).where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'REPLACEMENT')));
  types.replacement = replacement!.id;
  await owner.db.update(schema.leaveType).set({ counting: 'calendar_days', allowNegativeBalance: false }).where(eq(schema.leaveType.id, types.replacement));
  await leaveType('own', 'Birthday Leave');
  await leaveType('source', 'Family Leave');
  await leaveType('borrower', 'School Leave', { balanceSourceTypeId: types.source });
  await leaveType('event', 'Marriage Leave', { yearCycleOverride: 'event', eventDaysPerEvent: '3.00', eventMaxEvents: 2 });
  await leaveType('floor', 'Travel Leave', { allowNegativeBalance: true, maxNegativeBalance: '2.00' });
  await leaveType('nofloor', 'Study Leave', { allowNegativeBalance: true });
  await leaveType('unpaid', 'Unpaid Leave', { paid: false, allowUnpaidLeave: true });
  await leaveType('paidunpaid', 'Garden Leave', { allowUnpaidLeave: true });
  await leaveType('split', 'Hobby Leave', { overrideRules: SPLIT('split_unpaid') });
  await leaveType('block', 'Concert Leave', { allowNegativeBalance: true, maxNegativeBalance: '5.00', overrideRules: SPLIT('block') });
  await leaveType('emergency', 'Emergency Leave', { code: 'EMERGENCY', role: 'emergency' });
  await leaveType('medical', 'Medical Leave', { role: 'sick' });
  await leaveType('hospital', 'Hospitalisation Leave', { role: 'hospitalization' });
  await leaveType('maternity', 'Maternity Leave');
}, 240_000);
afterAll(async () => { vi.useRealTimers(); await closeAll(); });

describe('the figure beside a type is the one the submission refuses by', () => {
  it('its own balance, less what is already waiting for approval', async () => {
    const who = await hire('Oni Own');
    await grant(who, 'own', 5);
    await apply(who, 'own', 2);
    expect(await offerOf(who, 'own')).toEqual({ kind: 'days', days: 3 });
    await expect(apply(who, 'own', 4)).rejects.toThrow(/balance/i);
    await expect(apply(who, 'own', 3)).resolves.toMatchObject({ days: 3 });
    expect(await offerOf(who, 'own')).toEqual({ kind: 'none', days: 0 });
    await expect(apply(who, 'own', 1)).rejects.toThrow(/balance/i);
  });

  it('a half day left is a half day, never rounded', async () => {
    const who = await hire('Hal Half');
    await grant(who, 'own', 1.5);
    expect(await offerOf(who, 'own')).toEqual({ kind: 'days', days: 1.5 });
    await expect(apply(who, 'own', 2)).rejects.toThrow(/balance/i);
    await expect(apply(who, 'own', 1)).resolves.toMatchObject({ days: 1 });
    expect(await offerOf(who, 'own')).toEqual({ kind: 'days', days: 0.5 });
  });

  it('a borrowed balance: both types show what is left of the one they share', async () => {
    const who = await hire('Bo Borrow');
    await grant(who, 'source', 6);
    await apply(who, 'source', 1);
    expect([await offerOf(who, 'source'), await offerOf(who, 'borrower')]).toEqual([{ kind: 'days', days: 5 }, { kind: 'days', days: 5 }]);
    await expect(apply(who, 'borrower', 6)).rejects.toThrow(/balance/i);
    await expect(apply(who, 'borrower', 5)).resolves.toMatchObject({ days: 5 });
    expect([await offerOf(who, 'source'), await offerOf(who, 'borrower')]).toEqual([{ kind: 'none', days: 0 }, { kind: 'none', days: 0 }]);
  });

  it('an event quota: the days of one event', async () => {
    const who = await hire('Eva Event');
    expect(await offerOf(who, 'event')).toEqual({ kind: 'days', days: 3 });
    const eventDate = addDays(TODAY, 30);
    await expect(apply(who, 'event', 4, { eventDate })).rejects.toThrow();
    await expect(apply(who, 'event', 3, { eventDate })).resolves.toMatchObject({ days: 3 });
  });

  it('below zero with a floor: the days that can be taken in advance, to the last one', async () => {
    const who = await hire('Flo Floor');
    expect(await offerOf(who, 'floor')).toEqual({ kind: 'advance', days: 2 });
    await expect(apply(who, 'floor', 3)).rejects.toThrow(/negative/i);
    await expect(apply(who, 'floor', 2)).resolves.toMatchObject({ days: 2 });
    expect(await offerOf(who, 'floor')).toEqual({ kind: 'none', days: -2 });
    await expect(apply(who, 'floor', 1)).rejects.toThrow(/negative/i);
  });

  it('below zero with no floor is not promised: the application is taken and its approval refuses', async () => {
    const who = await hire('Noor Nofloor');
    expect(await offerOf(who, 'nofloor')).toEqual({ kind: 'none', days: 0 });
    const { leaveRequestId } = await apply(who, 'nofloor', 1);
    await expect(decideLeave(admin, { leaveRequestId, decision: 'approved' })).rejects.toThrow(/balance/i);
  });

  it('unpaid leave needs no balance, and a paid type that allows it says its days become unpaid', async () => {
    const who = await hire('Una Unpaid');
    expect([await offerOf(who, 'unpaid'), await offerOf(who, 'paidunpaid')]).toEqual([{ kind: 'unpaid', paid: false }, { kind: 'unpaid', paid: true }]);
    for (const key of ['unpaid', 'paidunpaid']) {
      const { leaveRequestId } = await apply(who, key, 2);
      const [row] = await owner.db.select({ days: schema.leaveRequest.days, unpaidDays: schema.leaveRequest.unpaidDays }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, leaveRequestId));
      expect([Number(row!.days), Number(row!.unpaidDays)], key).toEqual([2, 2]);
    }
  });

  it('a rule for a balance that does not cover it: split says unpaid, block says none even where a floor is set', async () => {
    const who = await hire('Rui Rule');
    expect([await offerOf(who, 'split'), await offerOf(who, 'block')]).toEqual([{ kind: 'unpaid', paid: true }, { kind: 'none', days: 0 }]);
    await expect(apply(who, 'block', 1)).rejects.toThrow(/balance/i);
    await expect(apply(who, 'split', 1), 'the employee has to agree first').rejects.toThrow();
    await expect(apply(who, 'split', 1, { overrideConsent: 'insufficient_balance:split_unpaid' })).resolves.toMatchObject({ days: 1 });
  });

  it('Emergency Leave has no balance of its own', async () => {
    const who = await hire('Emi Emergency');
    await grant(who, 'emergency', 4);
    expect(await offerOf(who, 'emergency')).toEqual({ kind: 'other_leave' });
  });

  it('every type together costs the reads of one', async () => {
    const who = await hire('Cos Cost');
    const all = await catalogue();
    expect(all.length).toBeGreaterThan(12);
    const cost = async (ids: string[]) => (await observeStatements(() => readLeaveTypePositions(who.ctx, who.employmentId, ids))).statements.length;
    expect(await cost(all.map((type) => type.id))).toBeLessThanOrEqual((await cost([types.replacement!])) + 1);
    const together = await readLeaveTypePositions(who.ctx, who.employmentId, all.map((type) => type.id));
    for (const type of all) expect(together!.get(type.id), type.name).toEqual(await leaveTypeApplySummary(who.ctx, { employmentId: who.employmentId, leaveTypeId: type.id }));
  });
});

describe('Edit counts the application’s own days back', () => {
  it('the figure is what the change is checked against', async () => {
    const who = await hire('Ed Edit');
    await grant(who, 'own', 5);
    const { leaveRequestId } = await apply(who, 'own', 2);
    const facts = (await factsOf(who)).get(types.own!)!;
    expect(leaveTypeOffer(facts)).toEqual({ kind: 'days', days: 3 });
    expect(leaveTypeEditOffer(facts, { sourceTypeId: types.own!, days: 2, unpaidDays: null })).toEqual({ kind: 'days', days: 5 });
    const startDate = addDays(TODAY, 300);
    const change = (days: number) => editLeaveRequest(who.ctx, { leaveRequestId, leaveTypeId: types.own!, startDate, endDate: addDays(startDate, days - 1), today: TODAY });
    await expect(change(6)).rejects.toThrow(/balance/i);
    await expect(change(5)).resolves.toBeTruthy();
    // The page hands the Edit form the same figure.
    const edit = (await page(who)).find((part) => part.name === 'EditLeaveDialog')!.props as { types: { id: string; offer: LeaveTypeOffer | null }[] };
    expect(edit.types.find((type) => type.id === types.own)!.offer).toEqual({ kind: 'days', days: 5 });
  });
});

describe('the credits behind Replacement Leave', () => {
  it('add up to the figure, the first to expire first, and an approval spends that one', async () => {
    const who = await hire('Cy Credit');
    const credits: string[] = [];
    for (const daysAgo of [30, 10]) {
      const workedDate = addDays(TODAY, -daysAgo);
      await setRestDay(admin, { employmentId: who.employmentId, shiftDate: workedDate });
      await grantLeaveCredit(admin, { employmentId: who.employmentId, workedDate, days: 1, reason: 'Fictional stock count' });
      credits.push(workedDate);
    }
    await owner.db.insert(schema.replacementLeaveRequest).values({ tenantId: b.tenantId, employmentId: who.employmentId, unit: 'day', totalDays: '1.00', submittedOn: TODAY, status: 'pending' } as never);
    const offers = () => catalogue().then((all) => ownLeaveOffers(who.ctx, who.employmentId, all));
    const before = await offers();
    expect(before.offers.get(types.replacement!)).toEqual({ kind: 'days', days: 2 });
    expect(before.replacementCredits).toMatchObject({ leaveTypeId: types.replacement, otherDays: 0, waitingDays: 1 });
    expect(before.replacementCredits!.credits.map((credit) => [credit.workedDate, credit.remaining])).toEqual(credits.map((date) => [date, 1]));
    expect(before.replacementCredits!.credits.map((credit) => credit.expiresOn)).toEqual([...before.replacementCredits!.credits.map((credit) => credit.expiresOn)].sort());
    // Only what the line says is sent.
    expect(Object.keys(before.replacementCredits!.credits[0]!).sort()).toEqual(['expiresOn', 'remaining', 'workedDate']);

    // Leave waiting for approval is in the figure at once, and in the credits when it is approved.
    const { leaveRequestId } = await apply(who, 'replacement', 1);
    const waiting = await offers();
    expect(waiting.offers.get(types.replacement!)).toEqual({ kind: 'days', days: 1 });
    expect(waiting.replacementCredits!.credits).toHaveLength(2);
    await decideLeave(admin, { leaveRequestId, decision: 'approved' });
    const after = await offers();
    expect(after.offers.get(types.replacement!)).toEqual({ kind: 'days', days: 1 });
    expect(after.replacementCredits).toMatchObject({ otherDays: 0, credits: [{ workedDate: credits[1], remaining: 1 }] });
  });

  it('a credit that was used, taken back or has passed its date is not listed', async () => {
    const who = await hire('Les Lapsed');
    const lot = (daysAgo: number, over: Partial<typeof schema.toilAccrual.$inferInsert>) => ({ tenantId: b.tenantId, employmentId: who.employmentId, workedDate: addDays(TODAY, -daysAgo), otMinutes: 480, daysCredited: '1.00',
      accrualBasis: 'hours_worked' as const, dayType: 'rest_day' as const, source: 'hr_manual_grant' as const, approvedOn: new Date(), expiresOn: addDays(TODAY, 60), ...over });
    await owner.db.insert(schema.toilAccrual).values([
      lot(5, {}), lot(6, { daysTaken: '1.00', status: 'taken' }), lot(7, { status: 'reversed', reversedAt: new Date(), reversalReason: 'Fictional wrong date' }),
      lot(120, { status: 'lapsed', expiresOn: addDays(TODAY, -30) }), lot(100, { expiresOn: addDays(TODAY, -1) }),
    ]);
    await grant(who, 'replacement', 2);
    const { replacementCredits } = await ownLeaveOffers(who.ctx, who.employmentId, await catalogue());
    expect(replacementCredits!.credits.map((credit) => credit.workedDate)).toEqual([addDays(TODAY, -5)]);
    // The balance still holds the day of the credit the nightly run has not taken back yet, so the lines add up.
    expect(replacementCredits!.otherDays).toBe(1);
  });

  it('are not sent while the add-on is off, or where the person may not take Replacement Leave', async () => {
    const who = await hire('Otto Off');
    const all = await catalogue();
    expect((await ownLeaveOffers(who.ctx, who.employmentId, all)).replacementCredits).toMatchObject({ credits: [], otherDays: 0, waitingDays: 0 });
    expect((await ownLeaveOffers(who.ctx, who.employmentId, all.filter((type) => type.id !== types.replacement))).replacementCredits).toBeNull();
    await setModule(b.tenantId, 'toil', 'disabled');
    const off = { ...who.ctx, entitlements: (await entitledCtx(b)).entitlements };
    await setModule(b.tenantId, 'toil', 'active');
    expect((await ownLeaveOffers(off, who.employmentId, all)).replacementCredits).toBeNull();
  });
});

describe('what Leave Request hands the form', () => {
  it('types with days first, then those that need no balance, then those with none; none is left out', async () => {
    const who = await hire('Pia Page');
    await grant(who, 'own', 8.5);
    const { types: options } = await applyForm(who);
    const rank = (offer: LeaveTypeOffer | null) => (offer!.kind === 'days' ? 0 : offer!.kind === 'none' ? 2 : 1);
    expect(options.map((option) => rank(option.offer))).toEqual(options.map((option) => rank(option.offer)).sort());
    const offer = (key: string) => options.find((option) => option.id === types[key])?.offer;
    expect(offer('own')).toEqual({ kind: 'days', days: 8.5 });
    // A right given by law stays in the list with no days left (it was never hidden, and is not now).
    for (const key of ['medical', 'hospital', 'maternity']) expect(offer(key), key).toEqual({ kind: 'none', days: 0 });
    expect(options.map((option) => option.id).sort()).toEqual((await listEligibleLeaveTypesFor(who.ctx, who.employmentId)).map((type) => type.id).sort());
    // The label is the name and nothing else (5570c6a2).
    expect(options.find((option) => option.id === types.own)!.label).toBe('Birthday Leave');
  });

  it('a figure HR hides is in no part of it: the page is the same whatever the balance is', async () => {
    const who = await hire('Hia Hidden');
    const hide = (on: boolean) => owner.db.update(schema.leaveType).set({ essViewConfig: on ? { available: false } : null }).where(eq(schema.leaveType.tenantId, b.tenantId));
    await hide(true);
    try {
      const asked = essViewAsked.hidden;
      const forms = async () => JSON.stringify(await serverTreeSnapshot((await page(who)).filter((part) => ['RequestLeaveDialog', 'EditLeaveDialog'].includes(part.name)).map((part) => part.props)));
      const { leaveRequestId } = await requestLeave(admin, { employmentId: who.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: addDays(TODAY, 20), endDate: addDays(TODAY, 20), today: TODAY });
      expect(leaveRequestId).toBeTruthy();
      await grant(who, 'replacement', 1); // offered before and after: who may take it is not what is hidden
      const without = await forms();
      expect(essViewAsked.hidden, 'the switch was really asked').toBeGreaterThan(asked);
      await grant(who, 'own', 7.25);
      await grant(who, 'replacement', 7.25);
      await grant(who, 'nofloor', 7.25);
      const withDays = await forms();
      expect(withDays).toBe(without);
      expect(withDays).not.toContain('7.25');
      expect(withDays).toContain('"kind":"hidden"');
      expect((await applyForm(who)).replacementCredits).toBeNull();
      await hide(false);
      expect(await forms(), 'and shows it when it is not hidden').toContain('7.25');
    } finally { await hide(false); }
  });

  it('names without figures when they could not be read, and never a zero', async () => {
    const who = await hire('Fay Failed');
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { offers, replacementCredits } = await ownLeaveOffers(who.ctx, 'not-an-employment', await catalogue());
    expect(said).toHaveBeenCalled();
    said.mockRestore();
    expect(offers.size).toBe(0);
    expect(replacementCredits).toBeNull();
  });
});

describe('an HR administrator on Leave Request (decision D1)', () => {
  it('has their own leave and nobody else’s, applies for themselves only, and cannot approve it', async () => {
    const hr = await hire('Hawa HR', 'hr_admin');
    const other = await hire('Olly Other');
    await grant(hr, 'own', 4);
    await grant(other, 'own', 9);
    await apply(other, 'own', 1, { reason: 'Fictional private matter' });
    const { leaveRequestId } = await apply(hr, 'own', 1, { reason: 'Fictional graduation' });
    const shown = await page(hr);
    const html = JSON.stringify(await serverTreeSnapshot(shown.map((part) => part.props)));
    expect(html).toContain('Fictional graduation');
    expect(html).not.toContain('Fictional private matter');
    expect(html).not.toContain('Olly Other');
    expect(html).not.toContain(other.employmentId);
    const form = shown.find((part) => part.name === 'RequestLeaveDialog')!.props as unknown as FormProps & { ownEmploymentId: string };
    expect(form.employeeOptions).toBeUndefined();
    expect(form.ownEmploymentId).toBe(hr.employmentId);
    expect(form.types.find((type) => type.id === types.own)!.offer).toEqual({ kind: 'days', days: 3 });
    expect(shown.some((part) => part.name === 'MyLeaveDashboard')).toBe(true);
    // The line under the title leads to everybody else's.
    expect(html).toContain('leave.ownLeaveOnly');
    await expect(decideLeave(hr.ctx, { leaveRequestId, decision: 'approved' })).rejects.toThrow(/own/i);
    const [row] = await owner.db.select({ status: schema.leaveRequest.status }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, leaveRequestId));
    expect(row!.status).toBe('pending');
  });

  it('is asked to agree to unpaid days before sending, because the submission asks them too', async () => {
    const hr = await hire('Hema HR', 'hr_admin');
    const startDate = addDays(TODAY, 200);
    const asked = { employmentId: hr.employmentId, leaveTypeId: types.split!, startDate, endDate: startDate, today: TODAY };
    const preview = await previewLeaveDeduction(hr.ctx, asked);
    expect(preview.overrides).toMatchObject([{ trigger: 'insufficient_balance', action: 'split_unpaid', needsConsent: true, unpaidDays: 1 }]);
    await expect(requestLeave(hr.ctx, asked)).rejects.toThrow();
    await expect(requestLeave(hr.ctx, { ...asked, overrideConsent: preview.overrides![0]!.consentToken })).resolves.toMatchObject({ days: 1 });
  });
});
