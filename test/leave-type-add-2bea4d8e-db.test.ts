/** Board 2bea4d8e, change 4 (owner decision D6) — how the days of a leave type are counted is stated when it is created and is never
 * assumed, against a real database and through the real server actions (session, translations and navigation mocked at the edge):
 *  §1 the service refuses a leave type without the choice, or with an unknown one, and writes nothing;
 *  §2 "+ Add Leave": each choice is stored and recorded in the event; a refusal comes back to the window and goes nowhere;
 *  §3 Application Rules refuses an empty or unknown choice as well (it took one for "calendar days" before);
 *  §4 a duplicate keeps the choice of its original, and the leave types of a new organisation state theirs.
 * The window itself is test/leave-type-add-2bea4d8e.dom.test.tsx. Fictional data only. */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let actionCtx: import('../db/client').SessionContext | null = null;
class RedirectError extends Error {
  constructor(public path: string) { super(`NEXT_REDIRECT:${path}`); }
}
vi.mock('../lib/session', () => ({ getSession: vi.fn(async () => actionCtx) }));
vi.mock('../lib/authz', async (orig) => ({ ...(await orig<Record<string, unknown>>()), requireAdmin: vi.fn(async () => actionCtx) }));
vi.mock('next/navigation', () => ({ redirect: (path: string): never => { throw new RedirectError(path); }, notFound: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));

import * as schema from '../db/schema';
import { createLeaveType, duplicateLeaveType, LeaveTypeRuleError } from '../core/admin';
import { createLeaveTypeAction, updateLeaveTypeAction } from '../app/admin/actions';
import { leaveTypeScreenHref } from '../lib/leave-configuration-tabs';
import { seedReferenceDataMY } from '../localization/my/provision';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); b = await seedBase(); actionCtx = adminCtx(b); });
afterAll(closeAll);

const CHOOSE = 'Choose how leave days are counted.';
const form = (fields: Record<string, string>) => { const data = new FormData(); for (const [name, value] of Object.entries(fields)) data.set(name, value); return data; };
const code = () => `FIC_${randomUUID().slice(0, 8).toUpperCase()}`;
const typesOf = (tenantId = b.tenantId) => owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.tenantId, tenantId));
const eventsOf = () => owner.db.select({ id: schema.domainEvent.id, type: schema.domainEvent.eventType, about: schema.domainEvent.aggregateId, payload: schema.domainEvent.payload })
  .from(schema.domainEvent).where(eq(schema.domainEvent.tenantId, b.tenantId)).orderBy(schema.domainEvent.id);
const WRONG: [string, string | undefined][] = [['nothing', undefined], ['an empty choice', ''], ['an unknown choice', 'weekends'], ['a choice in other letters', 'CALENDAR_DAYS']];

describe('§1 the service', () => {
  it.each(WRONG)('%s is refused, and nothing is written', async (_label, counting) => {
    const before = [await typesOf(), await eventsOf()];
    const error = await createLeaveType(adminCtx(b), { code: code(), name: 'Fictional Study Leave', counting: counting as 'calendar_days' }).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(LeaveTypeRuleError);
    expect((error as Error).message).toBe(CHOOSE);
    expect([await typesOf(), await eventsOf()]).toEqual(before);
  });

  it('who may not set up leave types may not create one, with or without the choice', async () => {
    const before = (await typesOf()).length;
    const employee = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, null, 'employee'), roles: ['employee' as const] };
    for (const counting of ['calendar_days', 'working_days', ''] as const) {
      await expect(createLeaveType(employee, { code: code(), name: 'Fictional Study Leave', counting: counting as 'calendar_days' }), counting).rejects.toThrow();
    }
    expect(await typesOf()).toHaveLength(before);
  });
});

describe('§2 "+ Add Leave"', () => {
  it.each(['calendar_days', 'working_days'] as const)('%s is stored, recorded, and the new leave type opens', async (counting) => {
    const posted = code();
    const to = await createLeaveTypeAction(form({ code: posted, name: 'Fictional Study Leave', paid: 'on', active: 'active', counting }))
      .then(() => { throw new Error('it did not open the new leave type'); }, (e: unknown) => { if (e instanceof RedirectError) return e.path; throw e; });
    const [created] = await owner.db.select().from(schema.leaveType).where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, posted)));
    expect(created).toMatchObject({ name: 'Fictional Study Leave', counting, paid: true, archivedAt: null });
    expect(to).toBe(leaveTypeScreenHref(created!.id));
    const recorded = (await eventsOf()).filter((event) => event.about === created!.id && event.type === 'leave-type.created');
    expect(recorded.map((event) => [event.type, (event.payload as { counting?: string }).counting])).toEqual([['leave-type.created', counting]]);
  });

  it.each(WRONG)('%s: the reason comes back, nothing is created and nothing opens', async (_label, counting) => {
    const before = await typesOf();
    const answer = await createLeaveTypeAction(form({ code: code(), name: 'Fictional Study Leave', paid: 'on', active: 'active', ...(counting === undefined ? {} : { counting }) }));
    expect(answer).toEqual({ ok: false, error: CHOOSE });
    expect(await typesOf()).toEqual(before);
  });

  it('a code that is taken comes back with its reason too', async () => {
    const [taken] = await typesOf();
    const before = await typesOf();
    const answer = await createLeaveTypeAction(form({ code: taken!.code.toLowerCase(), name: 'Fictional Second Leave', paid: 'on', active: 'active', counting: 'working_days' }));
    expect(answer).toEqual({ ok: false, error: expect.stringContaining(taken!.code) });
    expect(await typesOf()).toEqual(before);
  });
});

describe('§3 Application Rules', () => {
  it.each([['an empty choice', ''], ['an unknown choice', 'weekends']])('%s is refused and the stored one stays; a real one is saved', async (_label, countingValue) => {
    const type = await createLeaveType(adminCtx(b), { counting: 'working_days', code: code(), name: 'Fictional Exam Leave' });
    const stored = async () => (await owner.db.select({ counting: schema.leaveType.counting }).from(schema.leaveType).where(eq(schema.leaveType.id, type.id)))[0]!.counting;
    const save = (value: string) => updateLeaveTypeAction(form({ id: type.id, name: 'Fictional Exam Leave', counting: '1', countingValue: value }))
      .then(() => '', (e: unknown) => { if (e instanceof RedirectError) return new URL(e.path, 'http://app.test').searchParams.get('error') ?? ''; throw e; });
    expect(await save(countingValue)).toBe('Leave duration calculation must be every calendar day or working days only.');
    expect(await stored()).toBe('working_days');
    expect(await save('calendar_days')).toBe('');
    expect(await stored()).toBe('calendar_days');
  });
});

describe('§4 the other ways a leave type is created', () => {
  it.each(['calendar_days', 'working_days'] as const)('a duplicate keeps %s', async (counting) => {
    const source = await createLeaveType(adminCtx(b), { counting, code: code(), name: 'Fictional Source Leave' });
    const copy = await duplicateLeaveType(adminCtx(b), { sourceId: source.id, code: code(), name: 'Fictional Copied Leave' });
    expect((await typesOf()).find((row) => row.id === copy.id)?.counting).toBe(counting);
  });

  it('the seven leave types of a new organisation state theirs', async () => {
    const [tenant] = await owner.db.insert(schema.tenant).values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional New Organisation' }).returning({ id: schema.tenant.id });
    await owner.db.transaction((tx) => seedReferenceDataMY(tx as never, tenant!.id));
    expect(Object.fromEntries((await typesOf(tenant!.id)).map((row) => [row.code, row.counting]))).toEqual({
      ANNUAL: 'working_days', SICK: 'calendar_days', HOSPITALIZATION: 'calendar_days', MATERNITY: 'calendar_days', PATERNITY: 'calendar_days', UNPAID: 'calendar_days', EMERGENCY: 'calendar_days',
    });
  });
});
