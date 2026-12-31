/**
 * Board dea9ee30: THE SETTINGS OF THE AUTOMATIC ENTITLEMENT SCHEDULER, on a real database and through the action the tab posts to.
 *
 *  - The tab's one Save writes the section with an audit event that has both sides, once, and never a ledger row, however often it
 *    is saved. The same settings again write nothing, and a run that is due is not put off by them.
 *  - 80f9d462: the section never stops Save for a missing employee group: on without one is stored as off.
 *  - The server decides: an hour that is not on the list, a leave type that cannot be on a schedule, another
 *    tenant's leave type and a forged post are refused with their reason, and the card beside it is not saved either.
 *  - Whoever is not an HR administrator is sent away by the action, refused by the service and stopped by the table itself.
 *  - The schedule stops by itself, with its reason, when the leave type can no longer be on one. It does not start again by itself.
 *    A leave type without a schedule costs none of these saves a statement.
 *  - Duplicate does not copy it. What the section shows is what is stored: the last execution, and the next one only while the
 *    scheduler has been heard from.
 * The real action with the posts a browser makes; the messages are the real English ones. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { readFileSync: readText } = await import('node:fs');
  const messages = JSON.parse(readText('messages/en.json', 'utf8'));
  const translate = (namespace?: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never });
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translate(typeof arg === 'string' ? arg : arg?.namespace) };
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

import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { archiveLeaveType, deleteLeaveType, duplicateLeaveType, setLeaveTypeRules, updateLeaveType } from '../core/admin';
import { hireEmployee } from '../core/org';
import { leaveTypeScheduleView, LeaveTypeScheduleError, saveLeaveTypeSchedule } from '../core/leave-type-schedule';
import { listLeaveTypeApplicationRules } from '../core/read';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { adminCtx, closeAll, createAppUser, entitledCtx, eventTypesFor, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';

let b: Base;
let hr: SessionContext;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  hr = await entitledCtx(b);
  state.session = hr;
});
afterAll(closeAll);

type TypeRow = typeof schema.leaveType.$inferInsert;
const addType = async (over: Partial<TypeRow> = {}, tenantId = b.tenantId) =>
  (await owner.db.insert(schema.leaveType).values({ tenantId, code: `FIC_${randomUUID().slice(0, 8).toUpperCase()}`, name: `Fictional ${randomUUID().slice(0, 6)}`, paid: true, accrualMethod: 'grant_on_hire_prorated', ...over })
    .returning({ id: schema.leaveType.id }))[0]!.id;
const type = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!;
const stored = async (id: string) => (await owner.db.select().from(schema.leaveTypeSchedule).where(eq(schema.leaveTypeSchedule.leaveTypeId, id)))[0];
const hire = (fullName: string) => hireEmployee(adminCtx(b), { person: { fullName, primaryEmail: `s_${randomUUID().slice(0, 8)}@t.local` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2023-01-02', gradeId: null, grantLeaveTypes: [] });
const ledgerRows = async () => (await owner.client<{ n: number }[]>`select count(*)::int as n from leave_ledger`)[0]!.n;

type Posted = { enabled?: string; hour?: string; existing?: string; newJoiners?: string };
/** The section's fields as the browser posts them. */
const card = (id: string, p: Posted = {}): LeaveTypeTabCard => ({ kind: 'schedule', entries: [['id', id], ['scheduleEnabled', p.enabled ?? '1'], ['scheduleHour', p.hour ?? '0'], ['scheduleExisting', p.existing ?? '1'], ['scheduleNewJoiners', p.newJoiners ?? '1']] });
const save = (id: string, ...cards: LeaveTypeTabCard[]) => saveLeaveTypeTabAction({ leaveTypeId: id, cards, tab: 'identity' });
const on = (id: string) => saveLeaveTypeSchedule(hr, { leaveTypeId: id, enabled: true, hour: 0, existing: true, newJoiners: true });
const shown = async (id: string, now?: Date, ctx = hr) => {
  const rule = (await listLeaveTypeApplicationRules(ctx, { scheduleFor: id })).find((r) => r.id === id)!;
  return leaveTypeScheduleView(ctx, await type(id), rule.schedule, now);
};

describe('the tab\'s one Save', () => {
  it('writes the section with both sides in the audit event; the same again writes nothing; no save touches the ledger', async () => {
    const id = await addType();
    const { employmentId } = await hire('Fictional Aina');
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId, leaveTypeId: id, entryType: 'accrual', days: '3', effectiveOn: '2026-01-01' });
    const before = await ledgerRows();
    expect(await stored(id), 'nothing is stored until HR saves it (D4)').toBeUndefined();
    expect(await save(id, card(id, { hour: '5', newJoiners: '0' }))).toEqual({ ok: true, saved: 1 });
    expect(await stored(id)).toMatchObject({ tenantId: b.tenantId, enabled: true, runHour: 5, includeExisting: true, includeNewJoiners: false, newJoinersSince: null, stoppedReason: null, savedBy: hr.userId, checkedAt: null });
    expect(await latestEventPayload(b.tenantId, id, 'leave-type.schedule-set')).toEqual({ before: null, after: { enabled: true, hour: 5, existing: true, newJoiners: false } });

    const first = await stored(id);
    for (let i = 0; i < 3; i += 1) expect(await save(id, card(id, { hour: '5', newJoiners: '0' }))).toEqual({ ok: true, saved: 1 });
    expect(await stored(id), 'the moment the settings count from stays').toEqual(first);
    expect((await eventTypesFor(b.tenantId, id)).filter((t) => t.startsWith('leave-type.schedule'))).toEqual(['leave-type.schedule-set']);

    expect(await save(id, card(id, { hour: '23' }))).toEqual({ ok: true, saved: 1 });
    expect(await latestEventPayload(b.tenantId, id, 'leave-type.schedule-set')).toEqual({ before: { enabled: true, hour: 5, existing: true, newJoiners: false }, after: { enabled: true, hour: 23, existing: true, newJoiners: true } });
    expect((await stored(id))!.existingSince, 'a group that stays on keeps the day it was switched on').toEqual(first!.existingSince);
    expect(await save(id, card(id, { enabled: '0', hour: '23' }))).toEqual({ ok: true, saved: 1 });
    expect(await stored(id)).toMatchObject({ enabled: false, runHour: 23, includeExisting: true, includeNewJoiners: true, existingSince: null, newJoinersSince: null });
    expect(await ledgerRows()).toBe(before);
  });

  it('is one with the card beside it: when one is refused, neither is saved', async () => {
    const id = await addType();
    const { name } = await type(id);
    const details: LeaveTypeTabCard = { kind: 'type', entries: [['id', id], ['name', name], ['backdating', '1'], ['backdatingLimitDays', '9']] };
    expect(await save(id, details, card(id, { hour: '24' }))).toEqual({ ok: false, errors: [{ index: 1, error: 'Choose a time from the list.', code: 'hour' }] });
    expect([(await type(id)).backdatingLimitDays, await stored(id)]).toEqual([null, undefined]);
    expect(await save(id, details, card(id))).toEqual({ ok: true, saved: 2 });
    expect([(await type(id)).backdatingLimitDays, (await stored(id))!.enabled]).toEqual([9, true]);
  });

  it('80f9d462: on without an employee group is saved as off, with the card beside it; the last group taken away turns the schedule off', async () => {
    const id = await addType();
    const { name } = await type(id);
    const details: LeaveTypeTabCard = { kind: 'type', entries: [['id', id], ['name', name], ['backdating', '1'], ['backdatingLimitDays', '9']] };
    expect(await save(id, details, card(id, { existing: '0', newJoiners: '0' }))).toEqual({ ok: true, saved: 2 });
    expect((await type(id)).backdatingLimitDays).toBe(9);
    expect(await stored(id)).toMatchObject({ enabled: false, existingSince: null, newJoinersSince: null, stoppedReason: null });
    await on(id);
    expect((await stored(id))!.enabled).toBe(true);
    expect(await save(id, card(id, { hour: '6', existing: '0', newJoiners: '0' }))).toEqual({ ok: true, saved: 1 });
    expect(await stored(id)).toMatchObject({ enabled: false, runHour: 6, includeExisting: false, includeNewJoiners: false, existingSince: null, newJoinersSince: null });
    expect(await latestEventPayload(b.tenantId, id, 'leave-type.schedule-set')).toMatchObject({ before: { enabled: true }, after: { enabled: false } });
  });

  it.each(['', '24', '-1', '7.5', '07:00', 'x'])('refuses "%s" as a time, on or off', async (hour) => {
    const id = await addType();
    for (const enabled of ['1', '0']) expect(await save(id, card(id, { hour, enabled }))).toEqual({ ok: false, errors: [{ index: 0, error: 'Choose a time from the list.', code: 'hour' }] });
    expect(await stored(id)).toBeUndefined();
  });

  it('reads anything but a plain yes as no: a forged switch turns nothing on', async () => {
    const id = await addType();
    expect(await save(id, card(id, { enabled: 'true', existing: 'on', newJoiners: '2' }))).toEqual({ ok: true, saved: 1 });
    expect(await stored(id)).toMatchObject({ enabled: false, includeExisting: false, includeNewJoiners: false });
  });
});

describe('what cannot be on a schedule', () => {
  const cases: [string, Partial<TypeRow>, string][] = [
    ['event', { yearCycleOverride: 'event', eventDaysPerEvent: '3' }, 'This leave type is given for each event, so there is no yearly leave to add.'],
    ['no_balance', { entitlementType: 'none' }, 'This leave type has no balance, so there is no leave to add.'],
    ['replacement_credit', { code: 'REPLACEMENT', role: 'replacement', followReplacementCredit: true }, 'The days of this leave type come from Replacement Credit, so there is no leave to add.'],
    ['inactive', { archivedAt: new Date('2026-01-05T00:00:00Z') }, 'This leave type is inactive. Make it active first.'],
    ['no_method', { accrualUnconfigured: new Date('2026-01-05T00:00:00Z') }, 'Choose the earning method first. Without it the system cannot tell how much leave to add.'],
    ['no_method', { accrualMethod: 'earned_monthly' }, 'Choose the earning method first. Without it the system cannot tell how much leave to add.'],
  ];
  it.each(cases)('%s: refused with the reason, whatever the page showed; saving it as Disabled is accepted', async (reason, values, error) => {
    await setModule(b.tenantId, 'toil', 'active');
    hr = await entitledCtx(b);
    state.session = hr;
    if (values.role) await owner.db.delete(schema.leaveType).where(eq(schema.leaveType.code, 'REPLACEMENT'));
    const id = await addType(values);
    expect((await shown(id)).block).toBe(reason);
    expect(await save(id, card(id))).toEqual({ ok: false, errors: [{ index: 0, error, code: reason }] });
    expect(await stored(id)).toBeUndefined();
    expect(await save(id, card(id, { enabled: '0' }))).toEqual({ ok: true, saved: 1 });
    expect((await stored(id))!.enabled).toBe(false);
  });

  it('another tenant\'s leave type, and one that is gone', async () => {
    const other = await seedBase();
    const theirs = await addType({}, other.tenantId);
    for (const id of [theirs, randomUUID()]) {
      expect(await save(id, card(id))).toMatchObject({ ok: false, errors: [{ index: -1 }] });
      await expect(saveLeaveTypeSchedule(hr, { leaveTypeId: id, enabled: true, hour: 0, existing: true, newJoiners: true })).rejects.toMatchObject({ reason: 'missing' });
    }
    // The id a card carries is never used: it is the tab's leave type that is saved.
    const mine = await addType();
    expect(await save(mine, card(theirs))).toEqual({ ok: true, saved: 1 });
    expect([(await stored(mine))!.enabled, await stored(theirs)]).toEqual([true, undefined]);
  });
});

describe('who may', () => {
  it('nobody but an HR administrator: the action sends them away, the service refuses, the table refuses', async () => {
    const id = await addType();
    await on(id);
    const before = await stored(id);
    const userId = await createAppUser(b.tenantId, (await hire('Fictional Employee')).personId, 'employee');
    const manager = await createAppUser(b.tenantId, null, 'manager');
    for (const [role, user] of [['employee', userId], ['manager', manager]] as const) {
      const ctx = { ...adminCtx(b), userId: user, roles: [role], grants: [{ role, companyId: null }] } as SessionContext;
      state.session = ctx;
      await expect(save(id, card(id, { enabled: '0' })), role).rejects.toThrow('NEXT_REDIRECT');
      await expect(saveLeaveTypeSchedule(ctx, { leaveTypeId: id, enabled: false, hour: 0, existing: true, newJoiners: true }), role).rejects.toThrow('Only an HR administrator');
      expect(() => leaveTypeScheduleView(ctx, before as never, null), role).toThrow('Only an HR administrator');
      expect(await withTenant(ctx, (tx) => tx.update(schema.leaveTypeSchedule).set({ enabled: false, existingSince: null, newJoinersSince: null }).returning({ id: schema.leaveTypeSchedule.leaveTypeId })), role).toEqual([]);
    }
    expect(await stored(id)).toEqual(before);
  });

  it('another tenant neither sees nor changes a row, and nobody deletes one', async () => {
    const id = await addType();
    await on(id);
    const theirs = adminCtx(await seedBase());
    expect(await withTenant(theirs, (tx) => tx.select().from(schema.leaveTypeSchedule))).toEqual([]);
    expect(await withTenant(theirs, (tx) => tx.update(schema.leaveTypeSchedule).set({ runHour: 3 }).returning())).toEqual([]);
    await expect(withTenant(hr, (tx) => tx.delete(schema.leaveTypeSchedule).where(eq(schema.leaveTypeSchedule.leaveTypeId, id)))).rejects.toThrow();
    expect(await stored(id)).toMatchObject({ enabled: true, runHour: 0 });
  });

  it('the database holds the rules on its own: a group while it is on, an hour of the day, a reason only while it is off', async () => {
    const id = await addType();
    const code = (set: string) => owner.client.unsafe(`insert into leave_type_schedule (leave_type_id, tenant_id, enabled, run_hour, include_existing, include_new_joiners, existing_since, stopped_reason) values ('${id}', '${b.tenantId}', ${set})`)
      .then(() => 'ok', (e: { constraint_name?: string }) => e.constraint_name);
    expect(await code('true, 0, false, false, null, null')).toBe('leave_type_schedule_groups_ck');
    expect(await code('true, 24, true, false, now(), null')).toBe('leave_type_schedule_hour_ck');
    expect(await code('true, 0, true, false, null, null')).toBe('leave_type_schedule_since_ck');
    expect(await code("true, 0, true, false, now(), 'event'")).toBe('leave_type_schedule_stopped_ck');
    expect(await code('false, 0, false, false, null, null')).toBe('ok');
  });
});

describe('it stops by itself', () => {
  const stopped = async (id: string) => {
    const s = await shown(id);
    return [s.enabled, s.stopped?.reason ?? null, s.next];
  };
  it('when the leave type is made inactive; making it active again does not start it', async () => {
    const id = await addType();
    await on(id);
    await archiveLeaveType(hr, { id, archived: true });
    expect(await stopped(id)).toEqual([false, 'inactive', null]);
    expect(await latestEventPayload(b.tenantId, id, 'leave-type.schedule-stopped')).toEqual({
      before: { enabled: true, hour: 0, existing: true, newJoiners: true }, after: { enabled: false, hour: 0, existing: true, newJoiners: true }, reason: 'inactive' });
    await owner.db.update(schema.leaveType).set({ archivedAt: null }).where(eq(schema.leaveType.id, id));
    expect(await stopped(id)).toEqual([false, 'inactive', null]);
    // HR turns it on again: the reason is gone.
    await on(id);
    expect((await stopped(id)).slice(0, 2)).toEqual([true, null]);
  });

  it('and a schedule saved at the same moment is not missed: the leave type stays active until that save has ended', async () => {
    const id = await addType();
    await withTenant(hr, async (tx) => {
      await saveLeaveTypeSchedule(hr, { leaveTypeId: id, enabled: true, hour: 0, existing: true, newJoiners: true }, tx);
      await expect(archiveLeaveType(hr, { id, archived: true })).rejects.toMatchObject({ name: 'LeaveDependencyUnavailable', reason: 'busy' });
    });
    expect([(await type(id)).archivedAt, (await stored(id))!.enabled]).toEqual([null, true]);
    await archiveLeaveType(hr, { id, archived: true });
    expect(await stopped(id)).toEqual([false, 'inactive', null]);
  });

  it('when it no longer has a yearly entitlement, in the same save', async () => {
    const changes: [string, Partial<Parameters<typeof updateLeaveType>[1]>][] = [
      ['event', { yearCycleOverride: 'event', eventDaysPerEvent: 3 }], ['no_balance', { entitlementType: 'none' }]];
    for (const [reason, change] of changes) {
      const id = await addType();
      await on(id);
      await updateLeaveType(hr, { id, name: (await type(id)).name, ...change });
      expect(await stopped(id), reason).toEqual([false, reason, null]);
    }
    // On screen: Entitlement Type or Leave Cycle and this section are on different tabs, so one Save never says both.
    const id = await addType();
    await on(id);
    const { name } = await type(id);
    expect(await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'policy', cards: [{ kind: 'type', entries: [['id', id], ['name', name], ['yearCycle', '1'], ['yearCycleValue', 'event'], ['eventDaysPerEvent', '3']] }] })).toEqual({ ok: true, saved: 1 });
    expect(await stopped(id)).toEqual([false, 'event', null]);
  });

  it('when its days come from Replacement Credit, and when nothing uses its earning method', async () => {
    await setModule(b.tenantId, 'toil', 'active');
    hr = await entitledCtx(b);
    await owner.db.delete(schema.leaveType).where(eq(schema.leaveType.code, 'REPLACEMENT'));
    const replacement = await addType({ code: 'REPLACEMENT', name: 'Replacement Leave', role: 'replacement' });
    await on(replacement);
    await updateLeaveType(hr, { id: replacement, name: 'Replacement Leave', followReplacementCredit: true });
    expect(await stopped(replacement)).toEqual([false, 'replacement_credit', null]);

    const id = await addType();
    await on(id);
    await owner.db.update(schema.leaveType).set({ accrualMethod: 'earned_monthly', earningChangedAt: null }).where(eq(schema.leaveType.id, id));
    await updateLeaveType(hr, { id, name: (await type(id)).name, backdatingLimitDays: 4 });
    expect(await stopped(id)).toEqual([false, 'no_method', null]);
  });

  /** The earning method as nothing uses it: stored, and never chosen. */
  const unused = (id: string) => owner.db.update(schema.leaveType).set({ accrualMethod: 'earned_monthly', earningChangedAt: null }).where(eq(schema.leaveType.id, id));
  const saves: [string, string, (id: string) => Promise<unknown>, (id: string) => Promise<unknown>][] = [
    ['a card of the leave type', 'event', async () => undefined, async (id) => updateLeaveType(hr, { id, name: (await type(id)).name, yearCycleOverride: 'event', eventDaysPerEvent: 3 })],
    ['the rules of the leave type', 'no_method', unused, (id) => setLeaveTypeRules(hr, { id, carryForwardMax: 5 })],
    ['making it inactive', 'inactive', async () => undefined, (id) => archiveLeaveType(hr, { id, archived: true })],
  ];
  it.each(saves)('%s: a leave type without a schedule sends no statement more; one with it is turned off, and says why', async (_, reason, arrange, save) => {
    const never = await addType(), off = await addType(), scheduled = await addType();
    await on(scheduled);
    await saveLeaveTypeSchedule(hr, { leaveTypeId: off, enabled: false, hour: 0, existing: true, newJoiners: true });
    /** What the save says to the table of the schedules: a question in a statement it sends anyway, or statements of their own. */
    const said = async (id: string) => {
      await arrange(id);
      const statements = (await observeStatements(() => save(id))).statements.map((x) => x.sql);
      const own = statements.filter((x) => x.includes('"leave_type_schedule"'));
      return { asks: statements.filter((x) => x.includes('from leave_type_schedule own') && x.includes('"leave_type"')).length, own: own.length, all: statements.length };
    };
    const without = await said(never);
    expect(without).toMatchObject({ asks: 1, own: 0 });
    expect(await said(off), 'nor does one whose schedule is off').toEqual(without);
    const withOne = await said(scheduled);
    expect(withOne, 'non-vacuous: one that is on is locked and turned off').toMatchObject({ asks: 1, own: 2 });
    expect(withOne.all).toBeGreaterThan(without.all);
    expect(await stopped(scheduled)).toEqual([false, reason, null]);
    expect([await stored(never), (await stored(off))!.stoppedReason]).toEqual([undefined, null]);
  });

  it('and an ordinary save of the leave type leaves it on', async () => {
    const id = await addType();
    await on(id);
    const before = await stored(id);
    await updateLeaveType(hr, { id, name: 'Fictional New Name', backdatingLimitDays: 4 });
    expect(await stored(id)).toEqual(before);
    expect(await eventTypesFor(b.tenantId, id)).not.toContain('leave-type.schedule-stopped');
  });
});

it('Duplicate does not copy it, and a leave type nobody uses can still be deleted with it', async () => {
  const id = await addType();
  await on(id);
  const copy = await duplicateLeaveType(hr, { sourceId: id, code: 'FIC_COPY', name: 'Fictional Copy' });
  expect([await stored(copy.id), (await stored(id))!.enabled]).toEqual([undefined, true]);
  expect((await shown(copy.id))).toMatchObject({ enabled: false, hour: 0, existing: false, newJoiners: false, last: null, next: null, stopped: null });
  await deleteLeaveType(hr, { id: copy.id });
  await deleteLeaveType(hr, { id });
  expect(await owner.db.select().from(schema.leaveTypeSchedule)).toEqual([]);
});

describe('what the section shows', () => {
  it('before the first save, that the monthly run goes on, for a leave type it adds leave for; never after a save, on or off (D4)', async () => {
    const chosen = { accrualDay: 1, earningChangedAt: new Date('2026-01-05T00:00:00Z') };
    const builds = await addType({ accrualMethod: 'earned_monthly', ...chosen }), annual = await addType({ accrualMethod: 'earned_daily', role: 'annual' });
    // Annual Leave given up front is visited by that run, which has nothing to add for it.
    const others = [await addType(), await addType({ role: 'annual' }), await addType({ accrualMethod: 'earned_monthly' }), await addType({ accrualMethod: 'earned_monthly', ...chosen, archivedAt: new Date('2026-01-06T00:00:00Z') })];
    for (const id of [builds, annual]) expect(await shown(id)).toMatchObject({ enabled: false, monthlyRun: true });
    for (const id of others) expect((await shown(id)).monthlyRun).toBe(false);
    await save(builds, card(builds, { enabled: '0' }));
    await save(annual, card(annual));
    expect([await shown(builds), await shown(annual)].map((s) => [s.enabled, s.monthlyRun])).toEqual([[false, false], [true, false]]);
  });

  const kl = (at: string) => new Date(`${at}:00+08:00`);
  const heard = (id: string, saved: string, checked: string | null) => owner.client`update leave_type_schedule set saved_at = ${kl(saved).toISOString()}::timestamptz, existing_since = ${kl(saved).toISOString()}::timestamptz,
    checked_at = ${checked ? kl(checked).toISOString() : null}::timestamptz where leave_type_id = ${id}::uuid`;

  it('the next execution only while the scheduler was heard from; for this tenant any enabled leave type says so', async () => {
    const id = await addType(), other = await addType();
    await on(id);
    await on(other);
    await heard(id, '2026-11-01T09:00', null);
    await heard(other, '2026-11-01T09:00', null);
    expect((await shown(id, kl('2026-11-16T12:00'))).next, 'nobody ever looked').toBeNull();
    await heard(other, '2026-11-01T09:00', '2026-11-16T11:30');
    expect((await shown(id, kl('2026-11-16T12:00'))).next).toBe(kl('2026-11-17T00:00').toISOString());
    expect((await shown(id, kl('2026-11-16T13:31'))).next, 'two hours of silence').toBeNull();
  });

  const run = (id: string, slot: string, employeeGroup: 'existing' | 'new_joiner', over: Partial<typeof schema.leaveGenerationRun.$inferInsert> = {}) => owner.db.insert(schema.leaveGenerationRun).values({
    tenantId: b.tenantId, leaveYear: 2026, targetMode: 'criteria', leaveTypeIds: [id], executionType: 'scheduler', employeeGroup, slotAt: kl(slot), startedAt: kl(slot), status: 'completed', ...over });
  const totals = (id: string, added: number, failed: number, upToDate = 0) => ({ v: 1 as const, types: [{ leaveTypeId: id, added, days: added, upToDate, notGranted: {}, failed }], notGranted: {} });

  it('the last execution is the newest hour that held this leave type, both employee groups together, for this leave type only', async () => {
    const id = await addType(), other = await addType();
    await on(id);
    await run(id, '2026-11-15T00:00', 'existing', { summary: totals(id, 9, 0) });
    // The hour's run failed for another leave type; for this one 4 of 5 worked, and a joiner failed.
    await run(id, '2026-11-16T00:00', 'existing', { status: 'partial', leaveTypeIds: [id, other], summary: { v: 1, types: [...totals(id, 4, 0, 1).types, ...totals(other, 0, 5).types], notGranted: {} } });
    await run(id, '2026-11-16T00:00', 'new_joiner', { status: 'failed', summary: totals(id, 0, 1) });
    await run(other, '2026-11-17T00:00', 'existing', { summary: totals(other, 5, 0) });
    expect((await shown(id)).last).toEqual({ at: kl('2026-11-16T00:00').toISOString(), status: 'partial', added: 4, failed: 1 });
    expect((await shown(other)).last).toEqual({ at: kl('2026-11-17T00:00').toISOString(), status: 'completed', added: 5, failed: 0 });
    // A run by hand is in the records, and is no execution of the scheduler.
    await owner.db.insert(schema.leaveGenerationRun).values({ tenantId: b.tenantId, leaveYear: 2026, targetMode: 'criteria', leaveTypeIds: [id] });
    expect((await shown(id)).last!.at).toBe(kl('2026-11-16T00:00').toISOString());
  });

  it('one that is running, one that stopped before any employee, and no figures for an administrator of some companies', async () => {
    const id = await addType();
    await on(id);
    await run(id, '2026-11-15T00:00', 'existing', { summary: totals(id, 3, 0) });
    const scoped = { ...hr, userId: await createAppUser(b.tenantId, null, 'hr_admin'), grants: [{ role: 'hr_admin', companyId: b.companyId }] } as SessionContext;
    expect((await shown(id, undefined, scoped)).last).toEqual({ at: kl('2026-11-15T00:00').toISOString(), status: 'completed', added: null, failed: null });
    await run(id, '2026-11-16T00:00', 'existing', { status: 'failed', failureReason: 'engine_error' });
    expect((await shown(id)).last).toEqual({ at: kl('2026-11-16T00:00').toISOString(), status: 'failed', added: null, failed: null });
    await run(id, '2026-11-17T00:00', 'existing', { status: 'running', heartbeatAt: new Date(), claimToken: randomUUID() });
    expect((await shown(id)).last).toEqual({ at: kl('2026-11-17T00:00').toISOString(), status: 'running', added: null, failed: null });
  });
});

it('the refusal keeps its reason for the screen', () => {
  expect(new LeaveTypeScheduleError('no_method')).toMatchObject({ name: 'LeaveTypeScheduleError', reason: 'no_method' });
});
