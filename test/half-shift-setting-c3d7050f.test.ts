/**
 * Board c3d7050f: "Allow Full-Day Deduction for Half-Day Shifts", THE SETTING: who may save it, what a save of the Allowed
 * Durations card writes, its audit entry, and what the leave type's page reads for it. Real actions, driven with the posts the
 * card makes (app/admin/leave-config/types/leave-type-tabs.tsx); what it does to a deduction is in
 * test/half-shift-full-deduction-c3d7050f.test.ts.
 *
 *   · the box has a marker of its own (`halfShift=1`): a card that does not send it (the box greyed out, or a page opened
 *     before the box existed, which also names the tab `policy`) keeps the stored choice;
 *   · an employee, a manager and another customer's administrator cannot change it;
 *   · the note counts only the companies the administrator manages, in the one statement the page already made;
 *   · employee screens, the mobile app and the AI do not receive the choice (listLeaveTypes does not carry it).
 * Module mocks mirror test/3ac01b97-leave-type-tab-save.test.ts. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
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
/** What the Allowed Durations card posts: `box` undefined is a card whose box is greyed out, or an older page. */
const card = (id: string, box?: boolean, durations: string[] = []): LeaveTypeTabCard => ({
  kind: 'type',
  entries: [
    ['id', id], ['name', NAME], ['durations', '1'], ...durations.map((d): [string, string] => ['duration', d]),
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
    expect(await save(id, card(id, true, ['half_day_am']))).toEqual({ ok: true, saved: 1 });
    const ticked = await columnsOf(id);
    // rule_version counts every save of the type.
    expect(ticked).toEqual({ ...start, half_shift_full_deduction: true, durations: ticked.durations, rule_version: ticked.rule_version });
    expect(ticked.durations).toContain('half_day_am');
    expect(await latestEventPayload(b.tenantId, id, 'leave-type.updated')).toMatchObject({ before: { halfShiftFullDeduction: false }, after: { halfShiftFullDeduction: true } });
    expect(await save(id, card(id, false, ['half_day_am']))).toEqual({ ok: true, saved: 1 });
    expect((await columnsOf(id)).half_shift_full_deduction).toBe(false);
    expect(await latestEventPayload(b.tenantId, id, 'leave-type.updated')).toMatchObject({ before: { halfShiftFullDeduction: true }, after: { halfShiftFullDeduction: false } });
  });

  it.each(['application', 'policy'])('a card without the marker, sent as the tab %s, keeps the stored choice and says nothing about it', async (tab) => {
    const id = await newType({ halfShiftFullDeduction: true });
    expect(await save(id, card(id, undefined, ['hourly']), tab)).toEqual({ ok: true, saved: 1 });
    const after = await columnsOf(id);
    expect(after.half_shift_full_deduction).toBe(true);
    expect(after.durations).toContain('hourly');
    expect(JSON.stringify(await latestEventPayload(b.tenantId, id, 'leave-type.updated'))).not.toContain('halfShiftFullDeduction');
  });

  it('a leave type that counts calendar days: saving its greyed-out card keeps what is stored', async () => {
    for (const stored of [true, false]) {
      const id = await newType({ counting: 'calendar_days', halfShiftFullDeduction: stored });
      await save(id, card(id, undefined, ['half_day_pm']));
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
  it('each leave type\'s choice, and how many of the administrator\'s own companies have the company setting on', async () => {
    const ticked = await newType({ halfShiftFullDeduction: true });
    const plain = await newType();
    const read = async (ctx: SessionContext) => new Map((await listLeaveTypeApplicationRules(ctx)).map((r) => [r.id, r]));
    let rules = await read(adminCtx(b));
    expect(rules.get(ticked)).toMatchObject({ halfShiftFullDeduction: true, halfShiftFullCompanies: 0 });
    expect(rules.get(plain)).toMatchObject({ halfShiftFullDeduction: false, halfShiftFullCompanies: 0 });

    const north = await newCompany('Fictional North Sdn Bhd', { leaveHalfDayFullDeduction: true });
    await newCompany('Fictional South Sdn Bhd', { leaveHalfDayFullDeduction: true });
    await newCompany('Fictional East Sdn Bhd');
    await newCompany('Fictional Closed Sdn Bhd', { leaveHalfDayFullDeduction: true, archivedAt: new Date('2026-01-01T00:00:00Z') });
    const elsewhere = await seedBase();
    await owner.db.update(schema.company).set({ leaveHalfDayFullDeduction: true }).where(eq(schema.company.id, elsewhere.companyId));
    rules = await read(adminCtx(b));
    expect([...rules.values()].map((r) => r.halfShiftFullCompanies), 'the same count on every row').toEqual([...rules.values()].map(() => 2));

    // An administrator of one company sees that company only, as Special Setting does.
    const scoped = async (companyId: string): Promise<SessionContext> => {
      const [user] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}` }).returning({ id: schema.appUser.id });
      await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: user.id, companyId, role: 'hr_admin' });
      return { ...adminCtx(b), userId: user.id, grants: [{ role: 'hr_admin', companyId }] };
    };
    expect((await read(await scoped(north))).get(plain)?.halfShiftFullCompanies).toBe(1);
    expect((await read(await scoped(b.companyId))).get(plain)?.halfShiftFullCompanies).toBe(0);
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
