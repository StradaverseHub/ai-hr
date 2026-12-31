/**
 * Board c3d7050f: "Allow Full-Day Deduction for Half-Day Shifts", THE SETTING: who may save it, what a save of its card
 * writes, its audit entry, and what the leave type's page reads for it. Real actions, driven with the posts of the page
 * (app/admin/leave-config/types/leave-type-tabs.tsx; 54667f1a: a form of its own in Leave Duration Calculation, where it shared
 * one with Allowed Durations, which is gone); what it does to a deduction is in test/half-shift-full-deduction-c3d7050f.test.ts.
 *
 *   · the box has a marker of its own (`halfShift=1`): a card that does not send it (the box hidden, as calendar days count, or a page
 *     opened before the box existed, which also names the tab `policy`) keeps the stored choice, also when how days are counted is
 *     changed and changed back;
 *   · an employee, a manager and another customer's administrator cannot change it;
 *   · the page reads each leave type's choice in the one statement it already made, and nothing about a company (54667f1a);
 *   · employee screens, the mobile app and the AI do not receive the choice (listLeaveTypes does not carry it).
 * Module mocks mirror test/3ac01b97-leave-type-tab-save.test.ts. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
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
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` });
  }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { duplicateLeaveType, updateLeaveType } from '../core/admin';
import { listLeaveTypeApplicationRules, listLeaveTypes } from '../core/read';
import { adminCtx, closeAll, createAppUser, eventTypesFor, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';

let b: Base;
const NAME = 'Fictional Study Leave';
async function newType(values: Partial<typeof schema.leaveType.$inferInsert> = {}) {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: `F${randomUUID().slice(0, 7).toUpperCase()}`, name: NAME, paid: true, counting: 'working_days', durations: ['full_day'], ...values })
    .returning({ id: schema.leaveType.id });
  return row.id;
}
async function columnsOf(id: string) {
  const [row] = await owner.db.execute<{ j: Record<string, unknown> }>(sql`select to_jsonb(t) as j from public.leave_type t where t.id = ${id}::uuid`);
  return row.j;
}
/** What the card posts, with the day types that count beside it: `box` undefined is a card whose box is hidden. */
const card = (id: string, box?: boolean, dayTypes: string[] = []): LeaveTypeTabCard => ({
  kind: 'type',
  entries: [
    ['id', id], ['name', NAME], ['dayTypeInclusion', '1'], ...dayTypes.map((d): [string, string] => [`dayType_${d}`, 'on']),
    ...(box === undefined ? [] : [['halfShift', '1'] as [string, string]]),
    ...(box ? [['halfShiftFullDeduction', 'on'] as [string, string]] : []),
  ],
});
const save = (id: string, sent: LeaveTypeTabCard, tab = 'application') => saveLeaveTypeTabAction({ leaveTypeId: id, cards: [sent], tab });
const newCompany = async (legalName: string, values: Partial<typeof schema.company.$inferInsert> = {}) =>
  (await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName, ...values }).returning({ id: schema.company.id }))[0].id;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  state.session = adminCtx(b);
});

describe('c3d7050f · saving the box', () => {
  it('ticks and unticks, changes nothing else, and records before and after', async () => {
    const id = await newType();
    const start = await columnsOf(id);
    expect(start.half_shift_full_deduction, 'off by default').toBe(false);
    expect(await save(id, card(id, true, ['restDay']))).toEqual({ ok: true, saved: 1 });
    const ticked = await columnsOf(id);
    // rule_version counts every save of the type.
    expect(ticked).toEqual({ ...start, half_shift_full_deduction: true, day_type_inclusion: ticked.day_type_inclusion, rule_version: ticked.rule_version });
    expect(ticked.day_type_inclusion).toMatchObject({ restDay: true });
    expect(await latestEventPayload(b.tenantId, id, 'leave-type.updated')).toMatchObject({ before: { halfShiftFullDeduction: false }, after: { halfShiftFullDeduction: true } });
    expect(await save(id, card(id, false, ['restDay']))).toEqual({ ok: true, saved: 1 });
    expect((await columnsOf(id)).half_shift_full_deduction).toBe(false);
    expect(await latestEventPayload(b.tenantId, id, 'leave-type.updated')).toMatchObject({ before: { halfShiftFullDeduction: true }, after: { halfShiftFullDeduction: false } });
  });

  it.each(['application', 'policy'])('a card without the marker, sent as the tab %s, keeps the stored choice and says nothing about it', async (tab) => {
    const id = await newType({ halfShiftFullDeduction: true });
    expect(await save(id, card(id, undefined, ['offDay']), tab)).toEqual({ ok: true, saved: 1 });
    const after = await columnsOf(id);
    expect(after.half_shift_full_deduction).toBe(true);
    expect(after.day_type_inclusion).toMatchObject({ offDay: true });
    expect(JSON.stringify(await latestEventPayload(b.tenantId, id, 'leave-type.updated'))).not.toContain('halfShiftFullDeduction');
  });

  it('54667f1a · changing how days are counted, and back again, keeps the stored tick', async () => {
    for (const stored of [true, false]) {
      const id = await newType({ halfShiftFullDeduction: stored });
      for (const counting of ['calendar_days', 'working_days']) {
        const sent: LeaveTypeTabCard = { kind: 'type', entries: [['id', id], ['name', NAME], ['counting', '1'], ['countingValue', counting]] };
        expect(await save(id, sent)).toEqual({ ok: true, saved: 1 });
        expect(await columnsOf(id)).toMatchObject({ counting, half_shift_full_deduction: stored });
      }
    }
  });

  it('a leave type that counts calendar days: saving its card, without the hidden box, keeps what is stored', async () => {
    for (const stored of [true, false]) {
      const id = await newType({ counting: 'calendar_days', halfShiftFullDeduction: stored });
      await save(id, card(id, undefined, ['restDay']));
      expect((await columnsOf(id)).half_shift_full_deduction).toBe(stored);
    }
  });

  it('a duplicated leave type starts with the same choice', async () => {
    const id = await newType({ halfShiftFullDeduction: true });
    const copy = await duplicateLeaveType(adminCtx(b), { sourceId: id, code: 'FICT_COPY', name: 'Fictional Copy' });
    expect((await columnsOf(copy.id)).half_shift_full_deduction).toBe(true);
  });
});

describe('c3d7050f · who may save it', () => {
  it.each(['employee', 'manager'] as const)('a forged post from an %s is sent away, and the service refuses it as well', async (role) => {
    const id = await newType();
    const before = await columnsOf(id);
    const [person] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional Farid', primaryEmail: `${randomUUID().slice(0, 8)}@half-shift.test` }).returning({ id: schema.person.id });
    const ctx: SessionContext = { ...adminCtx(b), userId: await createAppUser(b.tenantId, person.id, role), personId: person.id, roles: [role] };
    state.session = ctx;
    await expect(save(id, card(id, true))).rejects.toThrow('NEXT_REDIRECT /');
    // Whether it is refused or finds no row it may change, nothing is stored.
    await updateLeaveType(ctx, { id, name: NAME, halfShiftFullDeduction: true }).catch(() => null);
    expect(await columnsOf(id)).toEqual(before);
  });

  it("another customer's leave type is refused as missing, and nothing of it changes", async () => {
    const other = await seedBase();
    const before = await columnsOf(other.annualLeaveTypeId);
    expect(await save(other.annualLeaveTypeId, card(other.annualLeaveTypeId, true))).toEqual({ ok: false, errors: [{ index: -1, error: 'admin.leaveConfigTypes.saveBar.notFound' }] });
    expect(await columnsOf(other.annualLeaveTypeId)).toEqual(before);
    expect(await eventTypesFor(other.tenantId, other.annualLeaveTypeId)).toEqual([]);
  });
});

describe('c3d7050f · what the leave type page reads', () => {
  it("each leave type's own choice, and nothing about a company", async () => {
    const ticked = await newType({ halfShiftFullDeduction: true });
    const plain = await newType();
    await newCompany('Fictional North Sdn Bhd', { leaveHalfDayFullDeduction: true });
    const rules = new Map((await listLeaveTypeApplicationRules(adminCtx(b))).map((r) => [r.id, r]));
    expect(rules.get(ticked)?.halfShiftFullDeduction).toBe(true);
    expect(rules.get(plain)?.halfShiftFullDeduction).toBe(false);
    expect(Object.keys(rules.get(plain)!).filter((key) => /compan/i.test(key))).toEqual([]);
  });

  it('is still one statement, whatever the number of companies', async () => {
    await newType();
    const cost = async () => (await observeStatements(() => listLeaveTypeApplicationRules(adminCtx(b)))).statements.length;
    await cost(); // a first call may open a connection
    const few = await cost();
    expect(few, 'who is asking, and the read').toBe(2);
    for (let i = 0; i < 12; i++) await newCompany(`Fictional Branch ${i} Sdn Bhd`, { leaveHalfDayFullDeduction: true });
    expect(await cost()).toBe(few);
  });

  it('the list that feeds employee screens, the mobile app and the AI does not carry the choice', async () => {
    const id = await newType({ halfShiftFullDeduction: true });
    const row = (await listLeaveTypes(adminCtx(b), {})).find((r) => r.id === id)!;
    expect(row.name).toBe(NAME);
    expect(Object.keys(row).filter((key) => /halfShift/i.test(key))).toEqual([]);
  });
});
