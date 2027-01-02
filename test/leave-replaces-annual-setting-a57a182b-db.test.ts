/** Board a57a182b — "Replace approved Annual Leave on the same dates": who may change it, what is stored and recorded, which leave types
 * cannot have it, and which ones start with it (owner decision D1). Through the page's own save and the service, against a real
 * database. All names are invented. */
import { and, eq, gt, max } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const t = Object.assign((key: string) => key, { rich: (key: string) => key, markup: (key: string) => key, raw: (key: string) => key, has: () => true });
  return { getLocale: async () => 'en', getTranslations: async () => t };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { saveLeaveTypeTabAction } from '../app/admin/actions';
import { createLeaveType, updateLeaveType } from '../core/admin';
import { seedReferenceDataMY } from '../localization/my/provision';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base, hr: SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { await resetDb(); b = await seedBase(); hr = adminCtx(b); state.session = hr; });

type Values = typeof schema.leaveType.$inferInsert;
const add = async (values: Partial<Values> & { code: string; name: string }, tenantId = b.tenantId) =>
  (await owner.db.insert(schema.leaveType).values({ tenantId, counting: 'working_days', ...values } as Values).returning({ id: schema.leaveType.id }))[0]!.id;
const stored = async (id: string) => { const [row] = await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)); return row!; };
/** Not a column the application names; the database moves it. */
const ruleVersion = async (id: string) => Number((await owner.client`select rule_version from leave_type where id=${id}::uuid`)[0]!.rule_version);
const lastEvent = async () => (await owner.db.select({ at: max(schema.domainEvent.sequence) }).from(schema.domainEvent))[0]!.at ?? 0;
const eventsSince = async (id: string, at: number) => (await owner.db.select({ type: schema.domainEvent.eventType, payload: schema.domainEvent.payload }).from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.aggregateId, id), gt(schema.domainEvent.sequence, at)))) as { type: string; payload: { before?: Record<string, unknown>; after?: Record<string, unknown> } }[];
/** Application Limits as the page posts it: with the tick's own marker, and the tick only while it is on. */
const card = (row: { id: string; name: string }, tick: boolean | 'not drawn') => ({ kind: 'type' as const, entries: [
  ['id', row.id], ['name', row.name], ['minDays', '1'], ['minDaysDurations', '1'], ['maxConsecutive', '1'], ['applicationLimits', '1'],
  ['minDaysPerApplication', ''], ['maxConsecutiveDays', ''], ['maxDaysPerLeaveYear', ''],
  ...(tick === 'not drawn' ? [] : [['replacesAnnual', '1'], ...(tick ? [['replacesAnnualLeave', 'on']] : [])]),
] as [string, string][] });
const save = (row: { id: string; name: string }, tick: boolean | 'not drawn') => saveLeaveTypeTabAction({ leaveTypeId: row.id, tab: 'application', cards: [card(row, tick)] });

describe('the page’s save', () => {
  it('switches it on and off, and records what it was and who changed it', async () => {
    const id = await add({ code: 'FICTIONAL', name: 'Fictional Care Leave' }), before = await stored(id), version = await ruleVersion(id);
    expect(before.replacesAnnualLeave, 'off for every other leave type').toBe(false);
    let at = await lastEvent();
    expect(await save(before, true)).toMatchObject({ ok: true, saved: 1 });
    const on = await stored(id);
    expect(on.replacesAnnualLeave).toBe(true);
    // A preview made before the change is refused at the submission: every change of a leave type moves its version.
    expect(await ruleVersion(id)).toBeGreaterThan(version);
    let [event] = await eventsSince(id, at);
    expect([event!.payload.before?.replacesAnnualLeave, event!.payload.after?.replacesAnnualLeave]).toEqual([false, true]);
    at = await lastEvent();
    expect(await save(before, false)).toMatchObject({ ok: true });
    expect((await stored(id)).replacesAnnualLeave).toBe(false);
    [event] = await eventsSince(id, at);
    expect([event!.payload.before?.replacesAnnualLeave, event!.payload.after?.replacesAnnualLeave]).toEqual([true, false]);
  });
  it('a page that does not show it leaves it as it is', async () => {
    const id = await add({ code: 'MC', name: 'Medical Leave', replacesAnnualLeave: true });
    expect(await save(await stored(id), 'not drawn')).toMatchObject({ ok: true });
    expect((await stored(id)).replacesAnnualLeave).toBe(true);
  });
  it('is refused for Annual Leave, Emergency Leave and a No Balance leave type, and stores nothing', async () => {
    const refused: [string, string][] = [
      [b.annualLeaveTypeId, 'Annual Leave cannot replace itself.'],
      [await add({ code: 'EMERGENCY', name: 'Emergency Leave', role: 'emergency' }), 'Emergency Leave is split into other leave types. Set “Replace approved Annual Leave on the same dates” on those.'],
      [await add({ code: 'UNPAID', name: 'Unpaid Leave', entitlementType: 'none', paid: false }), 'A No Balance leave type cannot replace approved Annual Leave.'],
    ];
    for (const [id, sentence] of refused) {
      const before = await stored(id);
      expect(await save(before, true)).toMatchObject({ ok: false, errors: [{ error: sentence }] });
      expect(await stored(id)).toEqual(before);
    }
  });
});

describe('who may change it', () => {
  it('only an HR admin: not an employee, not a manager, not an admin of another customer', async () => {
    const id = await add({ code: 'FICTIONAL', name: 'Fictional Care Leave' }), before = await stored(id);
    const other = await seedBase();
    for (const [who, session] of Object.entries({
      employee: { ...hr, roles: ['employee'] }, manager: { ...hr, roles: ['manager'] }, 'another customer’s admin': adminCtx(other),
    })) {
      // Through the page, and past it. Row security holds the row back from another customer without an error, so the row itself is asked.
      state.session = session;
      await save(before, true).catch(() => null);
      await updateLeaveType(session, { id, name: before.name, replacesAnnualLeave: true }).catch(() => null);
      expect(await stored(id), who).toEqual(before);
    }
    await updateLeaveType(hr, { id, name: before.name, replacesAnnualLeave: true });
    expect((await stored(id)).replacesAnnualLeave).toBe(true);
  });
});

describe('which leave types start with it', () => {
  it('a new customer: Sick, Hospitalization and Maternity Leave, and no other', async () => {
    await owner.db.delete(schema.leaveType).where(eq(schema.leaveType.tenantId, b.tenantId));
    await withTenant(hr, (tx) => seedReferenceDataMY(tx, b.tenantId));
    const rows = await owner.db.select({ code: schema.leaveType.code, on: schema.leaveType.replacesAnnualLeave }).from(schema.leaveType).where(eq(schema.leaveType.tenantId, b.tenantId));
    expect(rows.length, 'the country’s catalogue').toBeGreaterThan(5);
    expect(rows.filter((row) => row.on).map((row) => row.code).sort()).toEqual(['HOSPITALIZATION', 'MATERNITY', 'SICK']);
  });
  it('a leave type HR adds: by its code', async () => {
    for (const [code, on] of [['MC', true], ['SICK', true], ['HOSPITALIZATION', true], ['MATERNITY', true], ['MC_FAMILY', false], ['SICK_CHILD', false], ['PATERNITY', false]] as const) {
      await createLeaveType(hr, { counting: 'calendar_days', code, name: `Fictional ${code}` });
      const [row] = await owner.db.select().from(schema.leaveType).where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, code)));
      expect(row!.replacesAnnualLeave, code).toBe(on);
    }
  });
});
