/**
 * Board 54667f1a, part 1: WHAT THE LEAVE TYPE SAVE ACCEPTS, against a real database and through the action the Leave Policy tab posts to.
 *
 *  §1 (owner decision D1) event-based leave, No Balance, leave that follows Replacement Credit and leave that uses another type's
 *     balance cannot earn over the year, in both directions, and nothing is written when a save is refused;
 *  §2 (owner decision D2) Medical, Hospitalization, Maternity and Paternity Leave ask HR to confirm, and the service knows whether
 *     it was confirmed, for which method, and from which page;
 *  §3 Duplicate keeps the method, activation refuses one that is not in use, and an ordinary save records what it always recorded.
 * All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { and, desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/policy' }),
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

import * as schema from '../db/schema';
import { archiveLeaveType, duplicateLeaveType, setLeaveTypeRules, updateLeaveType } from '../core/admin';
import { accrueEarnedLeave } from '../core/leave';
import { LeavePolicyActivationError } from '../core/leave-policy-review';
import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { LeaveTypeEarningError, earningNotInUse, earningRefusedFor, type EarningRefusal } from '../lib/leave-earning';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

let b: Base;
let hr: Awaited<ReturnType<typeof entitledCtx>>;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  hr = await entitledCtx(b);
  state.session = hr;
});

type TypeRow = typeof schema.leaveType.$inferInsert;
const UP_FRONT = 'grant_on_hire_prorated';
const METHODS = ['earned_monthly', 'earned_daily', 'earned_yearly_end'] as const;
const addType = async (over: Partial<TypeRow> = {}) =>
  (await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: `FIC_${randomUUID().slice(0, 8).toUpperCase()}`, name: `Fictional ${randomUUID().slice(0, 6)}`, paid: true, accrualMethod: UP_FRONT, ...over })
    .returning({ id: schema.leaveType.id }))[0]!.id;
const row = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!;
/** Every column as Postgres writes it, so "unchanged" is byte for byte. */
const columns = async (id: string) => JSON.stringify((await owner.db.execute<{ j: unknown }>(sql`select to_jsonb(t) as j from public.leave_type t where t.id = ${id}::uuid`))[0]!.j);
const lastEvent = async (id: string, eventType: string) =>
  (await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent)
    .where(and(eq(schema.domainEvent.aggregateId, id), eq(schema.domainEvent.eventType, eventType))).orderBy(desc(schema.domainEvent.sequence)).limit(1))[0]?.payload as Record<string, unknown> | undefined;
const refusal = async (work: Promise<unknown>): Promise<LeaveTypeEarningError> => {
  const e = await work.then(() => { throw new Error('expected the save to be refused, and it was accepted'); }, (x: unknown) => x);
  expect(e, String(e)).toBeInstanceOf(LeaveTypeEarningError);
  return e as LeaveTypeEarningError;
};
const choose = (id: string, accrualMethod: string, over: Partial<Parameters<typeof setLeaveTypeRules>[1]> = {}) =>
  setLeaveTypeRules(hr, { id, accrualMethod, accrualDay: accrualMethod === 'earned_monthly' ? 1 : null, startEarning: true, ...over });
const update = async (id: string, over: Partial<Parameters<typeof updateLeaveType>[1]>) => updateLeaveType(hr, { id, name: (await row(id)).name, ...over });

const typeCard = async (id: string, entries: [string, string][]): Promise<LeaveTypeTabCard> => ({ kind: 'type', entries: [['id', id], ['name', (await row(id)).name], ...entries] });
const earningCard = (id: string, method: string, entries: [string, string][] = []): LeaveTypeTabCard => ({
  kind: 'rules', entries: [['leaveTypeId', id], ['earningRendered', '1'], ['method', method], ...(method === 'earned_monthly' ? [['accrualDay', '1'] as [string, string]] : []), ...entries],
});
const eventCard = (id: string) => typeCard(id, [['yearCycle', '1'], ['yearCycleValue', 'event'], ['eventDaysPerEvent', '3']]);
const save = (id: string, cards: LeaveTypeTabCard[]) => saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'policy', cards });

describe('§1 where days are not earned over a year (D1)', () => {
  it('every earned method is refused on the four kinds of leave type, nothing is written, and leave given up front saves', async () => {
    const other = await addType();
    const kinds: [EarningRefusal, Partial<TypeRow>][] = [
      ['event', { yearCycleOverride: 'event', eventDaysPerEvent: '3' }],
      ['no_balance', { entitlementType: 'none' }],
      ['replacement_credit', { role: 'replacement', followReplacementCredit: true }],
      ['balance_source', { balanceSourceTypeId: other }],
    ];
    for (const [reason, values] of kinds) {
      const id = await addType(values), before = await columns(id);
      for (const method of METHODS) {
        expect(await refusal(choose(id, method)), `${reason}, ${method}`).toMatchObject({ reason, direction: 'method' });
        const saved = await save(id, [earningCard(id, method, [['earningChosen', '1']])]);
        expect(saved, `${reason}, ${method}: the page names the reason`).toEqual({ ok: false, errors: [{ index: 0, error: `admin.leave.subStep.earningRefused.${reason}`, code: reason }] });
      }
      expect(await columns(id), reason).toBe(before);
      await choose(id, UP_FRONT);
      expect((await row(id)).accrualMethod, reason).toBe(UP_FRONT);
    }
  });

  it('and none of the four can be switched on for a type that earns; after it is given up front it can', async () => {
    await setModule(b.tenantId, 'toil', 'active');
    hr = await entitledCtx(b);
    state.session = hr;
    const other = await addType();
    const switches: [EarningRefusal, Partial<TypeRow>, Partial<Parameters<typeof updateLeaveType>[1]>][] = [
      ['event', {}, { yearCycleOverride: 'event', eventDaysPerEvent: 3 }],
      ['no_balance', {}, { entitlementType: 'none' }],
      ['balance_source', {}, { balanceSourceTypeId: other }],
      ['replacement_credit', { code: 'REPLACEMENT', name: 'Replacement Leave', role: 'replacement' }, { followReplacementCredit: true }],
    ];
    for (const [reason, values, change] of switches) {
      const id = await addType(values);
      await choose(id, 'earned_monthly');
      const before = await columns(id);
      expect(await refusal(update(id, change)), reason).toMatchObject({ reason, direction: 'setting' });
      expect(await columns(id), reason).toBe(before);
      await choose(id, UP_FRONT);
      await update(id, change);
      expect(await columns(id), `${reason}: saved`).not.toBe(before);
    }
  });

  it('one Save that moves the method to the 1st day of the year and the cycle to a quota is accepted; the cycle alone is refused by its card', async () => {
    const id = await addType();
    await choose(id, 'earned_monthly');
    const refused = await save(id, [await eventCard(id)]);
    expect(refused).toMatchObject({ ok: false, errors: [{ index: 0, code: 'event' }] });
    expect(JSON.stringify(refused)).toContain('earningSettingRefused');
    expect((await row(id)).yearCycleOverride).toBeNull();
    // As on the screen: Leave Cycle stands above Earning Method.
    expect(await save(id, [await eventCard(id), earningCard(id, UP_FRONT)])).toEqual({ ok: true, saved: 2 });
    expect(await row(id)).toMatchObject({ yearCycleOverride: 'event', accrualMethod: UP_FRONT });
    // Back to a leave year and to Monthly Accrual, in one Save.
    expect(await save(id, [await typeCard(id, [['yearCycle', '1'], ['yearCycleValue', 'c2c']]), earningCard(id, 'earned_monthly', [['earningChosen', '1']])])).toEqual({ ok: true, saved: 2 });
    expect((await row(id)).earningChangedAt).not.toBeNull();
  });

  it('Annual Leave is asked none of this, and other leave needs no confirmation', async () => {
    await choose(b.annualLeaveTypeId, 'earned_monthly');
    expect((await row(b.annualLeaveTypeId)).accrualMethod).toBe('earned_monthly');
    for (const role of ['marriage', 'emergency', null] as const) {
      const id = await addType({ role });
      await choose(id, 'earned_daily');
      expect((await row(id)).accrualMethod, String(role)).toBe('earned_daily');
      expect(await lastEvent(id, 'leave-type.rules.updated'), String(role)).not.toHaveProperty('earningWarningConfirmed');
    }
  });
});

describe('§2 Medical, Hospitalization, Maternity and Paternity Leave (D2)', () => {
  const FOUR: [string, Partial<TypeRow>][] = [
    ['Medical by its role', { role: 'sick' }], ['Medical by its code', { code: 'SICK' }],
    ['Hospitalization by its role', { role: 'hospitalization' }], ['Hospitalization by its code', { code: 'HOSPITALIZATION' }],
    ['Maternity by its role', { role: 'maternity' }], ['Maternity by its code', { code: 'MATERNITY' }],
    ['Paternity by its role', { role: 'paternity' }], ['Paternity by its code', { code: 'PATERNITY' }],
  ];

  it('is refused until HR confirms the warning for the method being saved, and the record says that it was confirmed', async () => {
    for (const [name, values] of FOUR) {
      const id = await addType(values), before = await columns(id);
      for (const method of METHODS) {
        expect(await refusal(choose(id, method)), `${name}, ${method}`).toMatchObject({ reason: 'not_confirmed' });
        expect(await refusal(choose(id, method, { confirmedEarningMethod: METHODS.find((m) => m !== method) })), `${name}, another method confirmed`).toMatchObject({ reason: 'not_confirmed' });
      }
      expect(await columns(id), name).toBe(before);
      await choose(id, 'earned_monthly', { confirmedEarningMethod: 'earned_monthly' });
      expect(await row(id), name).toMatchObject({ accrualMethod: 'earned_monthly' });
      expect(await lastEvent(id, 'leave-type.rules.updated'), name).toMatchObject({ earningWarningConfirmed: true });
    }
  });

  it('a page opened before this update posts no confirmation: it is refused, and says what to do', async () => {
    const id = await addType({ role: 'sick' });
    expect(await save(id, [earningCard(id, 'earned_monthly')])).toEqual({ ok: false, errors: [{ index: 0, error: 'admin.leave.subStep.earningNotConfirmed', code: 'not_confirmed' }] });
    expect(await save(id, [earningCard(id, 'earned_monthly', [['earningChosen', '1'], ['earningConfirmed', 'earned_monthly']])])).toEqual({ ok: true, saved: 1 });
    // The rounding of a type that already earns is no new choice: nothing is asked again.
    expect(await save(id, [earningCard(id, 'earned_monthly', [['roundingMethodRendered', '1'], ['roundingMethod', 'up']])])).toEqual({ ok: true, saved: 1 });
    // Another method is.
    expect(await save(id, [earningCard(id, 'earned_daily')])).toMatchObject({ ok: false, errors: [{ code: 'not_confirmed' }] });
  });

  it('a method stored before it could be used is started only by HR’s own confirmed choice', async () => {
    const id = await addType({ role: 'sick', accrualMethod: 'earned_monthly' });
    await choose(id, 'earned_monthly', { startEarning: false });
    expect((await row(id)).earningChangedAt, 'posted back unchanged').toBeNull();
    expect((await accrueEarnedLeave(hr, { asOf: '2026-05-31', leaveTypeIds: [id], dryRun: true })).emptyReason?.kind).toBe('type_not_swept');
    expect(await refusal(choose(id, 'earned_monthly'))).toMatchObject({ reason: 'not_confirmed' });
    await choose(id, 'earned_monthly', { confirmedEarningMethod: 'earned_monthly' });
    expect((await row(id)).earningChangedAt).not.toBeNull();
    // Moving back to days given up front records that moment too: Generate Entitlement counts what was earned.
    const started = (await row(id)).earningChangedAt!;
    await choose(id, UP_FRONT);
    expect((await row(id)).earningChangedAt!.getTime()).toBeGreaterThan(started.getTime());
  });
});

describe('§3 duplicate, activation, the change record', () => {
  it('the count the decision record asks for before release finds exactly the types whose stored method is not in use', async () => {
    const adr = readFileSync(new URL('../docs/adr/2026-12-29-leave-earned-over-the-year.md', import.meta.url), 'utf8');
    const statement = adr.match(/```sql\n([\s\S]+?)```/)![1]!;
    expect(statement).not.toMatch(/\b(insert|update|delete|alter|create|drop)\b/i);
    const count = async () => (await owner.db.execute<{ active: number; archived: number }>(sql.raw(statement)))[0]!;
    expect(await count()).toEqual({ active: 0, archived: 0 });
    const gone = new Date('2026-01-05T00:00:00Z');
    const other = await addType({ accrualMethod: UP_FRONT });
    // Counted: by role, by code, archived, and a method that is no longer offered.
    await addType({ accrualMethod: 'earned_monthly' });
    await addType({ accrualMethod: 'earned_daily', role: 'sick', code: 'ANNUAL_NOT' });
    await addType({ accrualMethod: 'earned_quarterly', archivedAt: gone });
    // Not counted: Annual Leave by its role, and the four kinds whose days are not earned over a year (D1).
    await addType({ accrualMethod: 'earned_monthly', role: 'annual' });
    await addType({ accrualMethod: 'earned_monthly', yearCycleOverride: 'event', eventDaysPerEvent: '3' });
    await addType({ accrualMethod: 'earned_monthly', entitlementType: 'none' });
    await addType({ accrualMethod: 'earned_monthly', role: 'replacement', followReplacementCredit: true });
    await addType({ accrualMethod: 'earned_monthly', balanceSourceTypeId: other });
    expect(await count()).toEqual({ active: 2, archived: 1 });
    const rows = await owner.db.select().from(schema.leaveType);
    const same = rows.filter((t) => earningNotInUse(t) && earningRefusedFor(t) === null);
    expect([same.filter((t) => !t.archivedAt).length, same.filter((t) => t.archivedAt).length], 'as the application itself says').toEqual([2, 1]);
  });

  it('a copy keeps a method that is in use, Annual Leave’s included, and leaves one to choose that is not', async () => {
    const copy = async (sourceId: string, code: string) => {
      const { id, earnedMethodNotCopied } = await duplicateLeaveType(hr, { sourceId, code, name: `Fictional copy ${code}` });
      const { accrualMethod, accrualDay, accrualUnconfigured, earningChangedAt } = await row(id);
      return { accrualMethod, accrualDay, chosen: accrualUnconfigured === null, inUse: earningChangedAt !== null, told: earnedMethodNotCopied };
    };
    const study = await addType();
    await choose(study, 'earned_monthly', { accrualDay: 15 });
    await choose(b.annualLeaveTypeId, 'earned_daily');
    expect(await copy(study, 'COPY_STUDY')).toEqual({ accrualMethod: 'earned_monthly', accrualDay: 15, chosen: true, inUse: true, told: false });
    expect(await copy(b.annualLeaveTypeId, 'COPY_ANNUAL')).toEqual({ accrualMethod: 'earned_daily', accrualDay: null, chosen: true, inUse: true, told: false });
    const old = await addType({ accrualMethod: 'earned_monthly' });
    expect(await copy(old, 'COPY_OLD')).toMatchObject({ accrualMethod: null, chosen: false, inUse: false, told: true });
    // A code that makes the copy Medical Leave would start earning without the warning.
    expect(await copy(study, 'SICK')).toMatchObject({ accrualMethod: null, chosen: false, inUse: false, told: true });
    expect(await copy(await addType(), 'COPY_UP_FRONT')).toMatchObject({ accrualMethod: UP_FRONT, chosen: true, inUse: false, told: false });
  });

  it('activation names a method that is not in use, and nothing about one that is', async () => {
    const findings = async (over: Partial<TypeRow>) => {
      const id = await addType({ archivedAt: new Date('2026-01-05T00:00:00Z'), ...over });
      return archiveLeaveType(hr, { id, archived: false }).then(() => [] as string[], (e: unknown) => {
        if (!(e instanceof LeavePolicyActivationError)) throw e;
        return e.findings.map((f) => f.code as string);
      });
    };
    expect(await findings({ accrualMethod: 'earned_monthly' })).toContain('earnedMethodNotAnnual');
    expect(await findings({ accrualMethod: 'earned_monthly', earningChangedAt: new Date('2026-01-04T00:00:00Z') })).not.toContain('earnedMethodNotAnnual');
    expect(await findings({})).not.toContain('earnedMethodNotAnnual');
  });

  it('a save of the rules records the same facts as before: the new column is no part of them', async () => {
    const id = await addType();
    await choose(id, 'earned_monthly');
    const payload = (await lastEvent(id, 'leave-type.rules.updated'))!;
    expect(Object.keys(payload).sort()).toEqual(['after', 'before']);
    expect(JSON.stringify(payload)).not.toMatch(/earningChangedAt|earning_changed_at/);
    expect(payload).toMatchObject({ before: { accrualMethod: UP_FRONT }, after: { accrualMethod: 'earned_monthly' } });
  });
});
