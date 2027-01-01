/**
 * Board 80f9d462, revision 5: SAVING THE TICKS NEW JOINERS AND RESIGNEES, on a real database.
 *
 *  - A save adds one row that counts from today, with both sides in the audit event. The same ticks again write nothing, and no save
 *    touches the ledger (owner decision D6).
 *  - The database keeps the rest itself: every new leave type starts with both ticks on (D2), a legal minimum is marked once (D1),
 *    and a change of the Leave Cycle keeps the ticks.
 *  - Rows are only ever added, by an administrator of the same tenant.
 *
 * The real action with the posts a browser makes. What the ticks do is test/leave-proration-engines-80f9d462-db.test.ts, the screen
 * test/leave-allow-proration-80f9d462.dom.test.tsx. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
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
import { deleteLeaveType, duplicateLeaveType, updateLeaveType } from '../core/admin';
import { saveLeaveTypeProration } from '../core/leave-type-proration';
import { listLeaveTypeApplicationRules } from '../core/read';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { adminCtx, closeAll, createAppUser, entitledCtx, eventTypesFor, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';

let b: Base;
let hr: SessionContext;
let today: string;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  hr = await entitledCtx(b);
  state.session = hr;
  today = (await owner.client<{ d: string }[]>`select ((now() at time zone 'Asia/Kuala_Lumpur')::date)::text as d`)[0]!.d;
});
afterAll(closeAll);

const rules = schema.leaveTypeProrationRule;
type TypeRow = typeof schema.leaveType.$inferInsert;
const addType = async (over: Partial<TypeRow> = {}, tenantId = b.tenantId) =>
  (await owner.db.insert(schema.leaveType).values({ tenantId, code: `FIC_${randomUUID().slice(0, 8).toUpperCase()}`, name: `Fictional ${randomUUID().slice(0, 6)}`, paid: true, accrualMethod: 'grant_on_hire_prorated', ...over })
    .returning({ id: schema.leaveType.id }))[0]!.id;
const typeOf = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!;
const rowsOf = (id: string) => owner.db.select().from(rules).where(eq(rules.leaveTypeId, id)).orderBy(asc(rules.effectiveFrom), asc(rules.savedAt));
/** "leave cycle, New Joiners, Resignees, legal minimum" of every row, the oldest first. */
const history = async (id: string) => (await rowsOf(id)).map((r) => [r.cycle, r.prorateJoiners, r.prorateLeavers, r.keepsFullDays]);
const ledgerRows = async () => (await owner.client<{ n: number }[]>`select count(*)::int as n from leave_ledger`)[0]!.n;
const card = (id: string, joiners: string, leavers: string): LeaveTypeTabCard => ({ kind: 'proration', entries: [['id', id], ['prorateJoiners', joiners], ['prorateLeavers', leavers]] });
const save = (id: string, ...cards: LeaveTypeTabCard[]) => saveLeaveTypeTabAction({ leaveTypeId: id, cards, tab: 'policy' });
const shown = async (id: string, ctx = hr) => (await listLeaveTypeApplicationRules(ctx, { scheduleFor: id })).find((r) => r.id === id)?.proration;

describe('the tab\'s one Save', () => {
  it('adds one row that counts from today, with both sides in the audit event; the same again writes nothing, and the ledger stays', async () => {
    const id = await addType();
    const employment = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional Aina', primaryEmail: `p_${randomUUID().slice(0, 8)}@t.local` }).returning({ id: schema.person.id })
      .then(([p]) => owner.db.insert(schema.employment).values({ tenantId: b.tenantId, companyId: b.companyId, personId: p!.id, hiredOn: '2023-01-02', employeeCode: 'FIC-1' }).returning({ id: schema.employment.id }));
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: employment[0]!.id, leaveTypeId: id, entryType: 'accrual', days: '12', effectiveOn: '2026-01-01' });
    const before = await ledgerRows();
    expect(await save(id, card(id, '0', '1'))).toEqual({ ok: true, saved: 1 });
    expect(await history(id)).toEqual([[null, true, true, false], [null, false, true, false]]);
    expect((await rowsOf(id))[1]).toMatchObject({ tenantId: b.tenantId, effectiveFrom: today, savedBy: hr.userId });
    expect(await latestEventPayload(b.tenantId, id, 'leave-type.proration-set')).toEqual({ before: { joiners: true, leavers: true }, after: { joiners: false, leavers: true } });

    for (let i = 0; i < 2; i += 1) expect(await save(id, card(id, '0', '1'))).toEqual({ ok: true, saved: 1 });
    expect(await saveLeaveTypeProration(hr, { leaveTypeId: id, joiners: false, leavers: true })).toEqual({ changed: false });
    expect(await history(id)).toHaveLength(2);
    expect((await eventTypesFor(b.tenantId, id)).filter((t) => t === 'leave-type.proration-set')).toHaveLength(1);

    expect(await save(id, card(id, '1', '0'))).toEqual({ ok: true, saved: 1 });
    expect((await history(id)).at(-1)).toEqual([null, true, false, false]);
    expect(await shown(id)).toMatchObject({ joiners: true, leavers: false });
    expect(await ledgerRows(), 'nobody\'s days move (D6)').toBe(before);
  });

  it('a page that did not post both ticks saves none, and anything but a plain yes is a no', async () => {
    const id = await addType();
    for (const entries of [[['id', id]], [['id', id], ['prorateJoiners', '0']]] as [string, string][][]) expect(await save(id, { kind: 'proration', entries })).toMatchObject({ ok: false });
    expect(await history(id)).toHaveLength(1);
    expect(await save(id, card(id, 'true', 'on'))).toEqual({ ok: true, saved: 1 });
    expect((await history(id)).at(-1)).toEqual([null, false, false, false]);
  });

  it('with a new Leave Cycle in the same Save: the last row has both', async () => {
    const id = await addType();
    const { name } = await typeOf(id);
    const cycle: LeaveTypeTabCard = { kind: 'type', entries: [['id', id], ['name', name], ['yearCycle', '1'], ['yearCycleValue', 'c2c']] };
    expect(await save(id, cycle, card(id, '1', '0'))).toEqual({ ok: true, saved: 2 });
    expect(await history(id)).toEqual([[null, true, true, false], ['c2c', true, true, false], ['c2c', true, false, false]]);
    expect((await rowsOf(id)).map((r) => r.effectiveFrom)).toEqual([today, today, today]);
  });

  it('on the day of the release the first rule counts from the next day, and a change never counts before it', async () => {
    const id = await addType();
    const next = (await owner.client<{ d: string }[]>`select (${today}::date + 1)::text as d`)[0]!.d;
    await owner.db.update(rules).set({ effectiveFrom: next }).where(eq(rules.leaveTypeId, id));
    await save(id, card(id, '0', '0'));
    expect((await rowsOf(id)).map((r) => [r.effectiveFrom, r.prorateJoiners])).toEqual([[next, true], [next, false]]);
  });
});

describe('what the database keeps itself', () => {
  it('every new leave type starts with both ticks on; a legal minimum is marked by what it is, and Annual Leave never', async () => {
    const cases: [Partial<TypeRow>, boolean][] = [
      [{ name: 'Fictional Study Leave' }, false],
      [{ role: 'annual', name: 'Fictional Yearly Leave' }, false],
      [{ role: 'maternity', name: 'Fictional Birth Leave' }, true],
      [{ role: 'paternity', name: 'Fictional Father Leave' }, true],
    ];
    for (const [values, keeps] of cases) {
      if (values.role) await owner.db.update(schema.leaveType).set({ role: null }).where(eq(schema.leaveType.role, values.role));
      const id = await addType(values);
      expect(await history(id), values.name!).toEqual([[null, true, true, keeps]]);
      expect((await rowsOf(id))[0]!.effectiveFrom).toBe(today);
    }
    const keeps = async (role: string | null, name: string, code: string) => (await owner.client<{ v: boolean }[]>`select app.leave_type_keeps_full_days(${role}, ${name}, ${code}) as v`)[0]!.v;
    expect([await keeps('sick', 'Medical', 'SICK'), await keeps('hospitalization', 'Hospital', 'HOSP'), await keeps(null, 'Annual Leave', 'AL'), await keeps(null, 'Whatever', 'ANNUAL')]).toEqual([true, true, false, false]);
  });

  it('a later change of the name or the role does not change the mark: it is a stored fact', async () => {
    const id = await addType({ name: 'Fictional Study Leave' });
    await owner.db.update(schema.leaveType).set({ name: 'Maternity Leave' }).where(eq(schema.leaveType.id, id));
    expect(await history(id)).toEqual([[null, true, true, false]]);
    await save(id, card(id, '0', '1'));
    expect((await history(id)).at(-1)).toEqual([null, false, true, false]);
  });

  it('a change of the Leave Cycle keeps the ticks as HR left them; any other change writes nothing', async () => {
    const id = await addType();
    const { name } = await typeOf(id);
    await save(id, card(id, '0', '1'));
    await updateLeaveType(hr, { id, name, yearCycleOverride: 'a2a' });
    await updateLeaveType(hr, { id, name, yearCycleOverride: 'a2a' });
    await updateLeaveType(hr, { id, name: `${name} Two` });
    expect(await history(id)).toEqual([[null, true, true, false], [null, false, true, false], ['a2a', false, true, false]]);
    expect((await rowsOf(id)).at(-1)!.savedBy).toBe(hr.userId);
  });

  it('Duplicate starts like every new leave type, and a leave type nobody uses can still be deleted with its rules', async () => {
    const id = await addType();
    await save(id, card(id, '0', '0'));
    const copy = await duplicateLeaveType(hr, { sourceId: id, code: 'FIC_COPY', name: 'Fictional Copy' });
    expect(await history(copy.id)).toEqual([[null, true, true, false]]);
    await deleteLeaveType(hr, { id: copy.id });
    await deleteLeaveType(hr, { id });
    expect([await rowsOf(copy.id), await rowsOf(id)]).toEqual([[], []]);
  });
});

describe('what the section is told', () => {
  it('comes with the statement that reads the scheduler, for the leave type shown only', async () => {
    const id = await addType(), other = await addType();
    const seen = await observeStatements(() => listLeaveTypeApplicationRules(hr, { scheduleFor: id }));
    expect(seen.statements.filter((s) => /leave_type_proration_rule/.test(s.sql))).toHaveLength(1);
    expect(seen.result.find((r) => r.id === id)!.proration).toEqual({ joiners: true, leavers: true, keepsFullDays: false, companyCycle: 'calendar' });
    expect(seen.result.find((r) => r.id === other)!.proration).toBeNull();
    await owner.db.update(schema.company).set({ leaveCycle: 'anniversary' }).where(eq(schema.company.tenantId, b.tenantId));
    expect((await shown(id))!.companyCycle).toBe('anniversary');
  });
});

describe('who may', () => {
  it('nobody but an HR administrator: the action sends them away, the service refuses, the table refuses', async () => {
    const id = await addType();
    for (const role of ['employee', 'manager'] as const) {
      const ctx = { ...adminCtx(b), userId: await createAppUser(b.tenantId, null, role), roles: [role], grants: [{ role, companyId: null }] } as SessionContext;
      state.session = ctx;
      await expect(save(id, card(id, '0', '0')), role).rejects.toThrow('NEXT_REDIRECT');
      await expect(saveLeaveTypeProration(ctx, { leaveTypeId: id, joiners: false, leavers: false }), role).rejects.toThrow('Only an HR administrator');
      await expect(withTenant(ctx, (tx) => tx.insert(rules).values({ tenantId: b.tenantId, leaveTypeId: id, prorateJoiners: false, prorateLeavers: false, keepsFullDays: false, effectiveFrom: today })), role).rejects.toThrow();
      expect(await withTenant(ctx, (tx) => tx.select({ id: rules.leaveTypeId }).from(rules).where(eq(rules.leaveTypeId, id))), 'and reads it, because the own leave page works the days out').toHaveLength(1);
    }
    expect(await history(id)).toEqual([[null, true, true, false]]);
  });

  it('another tenant\'s leave type, and one that is gone, are not found; another tenant sees no row', async () => {
    const other = await seedBase();
    const theirs = await addType({}, other.tenantId);
    for (const id of [theirs, randomUUID()]) {
      expect(await save(id, card(id, '0', '0'))).toMatchObject({ ok: false, errors: [{ index: -1 }] });
      await expect(saveLeaveTypeProration(hr, { leaveTypeId: id, joiners: false, leavers: false })).rejects.toMatchObject({ reason: 'missing' });
    }
    // The id a card carries is never used: it is the tab's leave type that is saved.
    const mine = await addType();
    expect(await save(mine, card(theirs, '0', '0'))).toEqual({ ok: true, saved: 1 });
    expect([(await history(mine)).length, (await history(theirs)).length]).toEqual([2, 1]);
    expect(await withTenant(hr, (tx) => tx.select().from(rules).where(eq(rules.leaveTypeId, theirs)))).toEqual([]);
  });

  it('nobody changes or takes away a row', async () => {
    const id = await addType();
    await expect(withTenant(hr, (tx) => tx.update(rules).set({ prorateJoiners: false }).where(eq(rules.leaveTypeId, id)))).rejects.toThrow();
    await expect(withTenant(hr, (tx) => tx.delete(rules).where(eq(rules.leaveTypeId, id)))).rejects.toThrow();
    expect(await history(id)).toEqual([[null, true, true, false]]);
  });
});
