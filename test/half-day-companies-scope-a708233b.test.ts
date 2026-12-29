/**
 * Board a708233b: Half-day deduction, the company setting, now that its only place is Leave Configuration, on Application Rules
 * (54667f1a: in Leave Duration Calculation). Against the database, with the real page and the real action:
 *   · Application Rules offers each administrator the companies they manage, on or off as stored, and no other; the leave type's
 *     other steps read what they read before and are offered none;
 *   · what is offered is exactly what a save can change, for a group administrator and for an administrator of one company;
 *   · an administrator of one company who sends an empty choice, or somebody else's company, changes no company but their own;
 *   · an employee and a manager who post the form themselves are sent away, and nothing changes;
 *   · the stored value is the one boolean it always was, one audit entry for each company that moved, and none ticked turns it
 *     off in every company of the administrator;
 *   · the save answers with a value: it opens no other page and draws nothing again by itself;
 *   · the two addresses that used to hold these settings open their new page without one read.
 * What the setting does to a deduction is unchanged: test/half-day-schedule-leave.test.ts, test/leave-half-day-edge.test.ts and
 * test/half-shift-full-deduction-c3d7050f.test.ts. Module mocks as in test/half-shift-setting-c3d7050f.test.ts. All names are
 * invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { isValidElement } from 'react';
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

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { setLeaveHalfDayFullDeductionCompaniesAction } from '../app/admin/actions';
import CompanyRulesPage from '../app/admin/leave-config/company-rules/page';
import SpecialSettingPage from '../app/admin/leave-config/special-setting/page';
import type { HalfDayCompany } from '../app/admin/leave-config/types/half-day-companies';
import LeaveConfigTypesPage from '../app/admin/leave-config/types/page';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';

let b: Base;
let north: string, south: string, closed: string, elsewhere: Base;

const newCompany = async (legalName: string, values: Partial<typeof schema.company.$inferInsert> = {}) =>
  (await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName, ...values }).returning({ id: schema.company.id }))[0].id;
/** Which companies have the setting on, as stored: of both customers, archived ones included. */
const storedOn = async () => (await owner.db.select({ id: schema.company.id }).from(schema.company).where(eq(schema.company.leaveHalfDayFullDeduction, true))).map((c) => c.id).sort();
const entries = async (companyId: string) =>
  (await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent)
    .where(and(eq(schema.domainEvent.aggregateId, companyId), eq(schema.domainEvent.eventType, 'company.leave-half-day-deduction.changed')))).map((e) => e.payload);

/** An HR administrator of ONE company: the scope the database reads is the grant (see test/half-day-deduction-company-set.test.ts). */
async function scopedAdmin(companyId: string): Promise<SessionContext> {
  const [user] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}` }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: user.id, companyId, role: 'hr_admin' });
  return { ...adminCtx(b), userId: user.id, grants: [{ role: 'hr_admin', companyId }] };
}

/** What the page hands the leave type's tabs, for whoever is signed in. */
type Mounted = { halfDayCompanies?: HalfDayCompany[]; saveHalfDayCompaniesAction?: unknown };
function mounted(node: unknown): Mounted | null {
  if (Array.isArray(node)) { for (const child of node) { const found = mounted(child); if (found) return found; } return null; }
  if (!isValidElement(node)) return null;
  const props = node.props as Record<string, unknown>;
  return 'saveHalfDayCompaniesAction' in props ? (props as Mounted) : mounted(props.children);
}
async function offered(as: SessionContext, view?: 'application' | 'payroll'): Promise<HalfDayCompany[] | undefined> {
  state.session = as;
  const tabs = mounted(await LeaveConfigTypesPage({ searchParams: Promise.resolve({ leaveType: b.annualLeaveTypeId, ...(view ? { view } : {}) }) }));
  expect(tabs, 'the leave type is drawn').not.toBeNull();
  expect(tabs!.saveHalfDayCompaniesAction).toBe(setLeaveHalfDayFullDeductionCompaniesAction);
  return tabs!.halfDayCompanies;
}
/** The post the dialog makes (half-day-companies.tsx). */
const save = (as: SessionContext, companyIds: string[]) => {
  state.session = as;
  const form = new FormData();
  for (const id of companyIds) form.append('companyIds', id);
  return setLeaveHalfDayFullDeductionCompaniesAction(form);
};

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await owner.db.update(schema.company).set({ legalName: 'Fictional Main Sdn Bhd' }).where(eq(schema.company.id, b.companyId));
  south = await newCompany('Fictional South Sdn Bhd', { leaveHalfDayFullDeduction: true });
  north = await newCompany('Fictional North Sdn Bhd', { leaveHalfDayFullDeduction: true });
  closed = await newCompany('Fictional Closed Sdn Bhd', { leaveHalfDayFullDeduction: true, archivedAt: new Date('2026-01-01T00:00:00Z') });
  elsewhere = await seedBase();
  await owner.db.update(schema.company).set({ leaveHalfDayFullDeduction: true }).where(eq(schema.company.id, elsewhere.companyId));
  vi.mocked(revalidatePath).mockClear();
  vi.mocked(redirect).mockClear();
});

describe('a708233b · which companies the page offers', () => {
  it('a group administrator: every open company of the customer, A to Z, on or off as stored', async () => {
    expect(await offered(adminCtx(b), 'application')).toEqual([
      { id: b.companyId, name: 'Fictional Main Sdn Bhd', on: false },
      { id: north, name: 'Fictional North Sdn Bhd', on: true },
      { id: south, name: 'Fictional South Sdn Bhd', on: true },
    ]);
  });

  it('an administrator of one company: that company, and nothing about another', async () => {
    expect(await offered(await scopedAdmin(north), 'application')).toEqual([{ id: north, name: 'Fictional North Sdn Bhd', on: true }]);
    expect(await offered(await scopedAdmin(b.companyId), 'application')).toEqual([{ id: b.companyId, name: 'Fictional Main Sdn Bhd', on: false }]);
  });

  it('with none switched on anywhere, the companies are still offered: this is the only place to switch it on', async () => {
    await owner.db.update(schema.company).set({ leaveHalfDayFullDeduction: false }).where(eq(schema.company.tenantId, b.tenantId));
    expect((await offered(adminCtx(b), 'application'))!.map((c) => c.on)).toEqual([false, false, false]);
  });

  it('the other steps of the leave type are offered no company', async () => {
    expect(await offered(adminCtx(b))).toBeUndefined();
    expect(await offered(adminCtx(b), 'payroll')).toBeUndefined();
  });
});

describe('a708233b · the two old addresses', () => {
  it.each([
    ['Company Rules', CompanyRulesPage, '/admin/leave-config/settings'],
    ['Special Setting', SpecialSettingPage, '/admin/leave-config/types'],
  ] as const)('%s is sent on without one read: the page it opens checks who asks', async (_name, page, to) => {
    state.session = undefined;
    const sentOn = await observeStatements(() => page({ searchParams: Promise.resolve({}) }).then(() => 'drawn', (error: unknown) => String(error)));
    expect(sentOn.result).toBe(`Error: NEXT_REDIRECT ${to}`);
    expect([sentOn.transactions, sentOn.statements.length]).toEqual([0, 0]);
  });
});

describe('a708233b · what a save changes', () => {
  it('a group administrator: the ticked companies on, the others off, one audit entry for each that moved', async () => {
    expect(await save(adminCtx(b), [b.companyId, north])).toEqual({ ok: true });
    expect(await storedOn()).toEqual([b.companyId, north, closed, elsewhere.companyId].sort());
    expect(await entries(b.companyId)).toEqual([{ before: false, after: true }]);
    expect(await entries(south)).toEqual([{ before: true, after: false }]);
    expect(await entries(north), 'it did not move').toEqual([]);
    expect((await offered(adminCtx(b), 'application'))!.filter((c) => c.on).map((c) => c.id)).toEqual([b.companyId, north]);
    // It answers; it opens nothing and draws nothing again by itself.
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('none ticked turns it off in every company of the administrator, and in no other', async () => {
    expect(await save(adminCtx(b), [])).toEqual({ ok: true });
    expect(await storedOn()).toEqual([closed, elsewhere.companyId].sort());
  });

  it('an administrator of one company cannot switch another off by leaving it out, nor on by naming it', async () => {
    const admin = await scopedAdmin(north);
    expect(await save(admin, [])).toEqual({ ok: true });
    expect(await storedOn(), 'south was left out, and is not theirs').toEqual([south, closed, elsewhere.companyId].sort());
    expect(await entries(south)).toEqual([]);

    expect(await save(admin, [north, b.companyId, elsewhere.companyId, randomUUID()])).toEqual({ ok: true });
    expect(await storedOn()).toEqual([north, south, closed, elsewhere.companyId].sort());
    expect(await entries(b.companyId)).toEqual([]);
    expect(await entries(elsewhere.companyId)).toEqual([]);
  });

  it('what is offered is what a save can change, for each administrator', async () => {
    for (const admin of [adminCtx(b), await scopedAdmin(north), await scopedAdmin(south)]) {
      const ids = (await offered(admin, 'application'))!.map((c) => c.id).sort();
      await save(admin, []);
      const off = await storedOn();
      await save(admin, [b.companyId, north, south, closed, elsewhere.companyId]);
      const on = await storedOn();
      expect(on.filter((id) => !off.includes(id))).toEqual(ids);
    }
  });

  it.each(['employee', 'manager'] as const)('a post made by an %s is sent away, and nothing changes', async (role) => {
    const [person] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional Farid', primaryEmail: `${randomUUID().slice(0, 8)}@half-day.test` }).returning({ id: schema.person.id });
    const ctx: SessionContext = { ...adminCtx(b), userId: await createAppUser(b.tenantId, person.id, role), personId: person.id, roles: [role] };
    const before = await storedOn();
    await expect(save(ctx, [b.companyId])).rejects.toThrow('NEXT_REDIRECT /');
    await expect(save(ctx, [])).rejects.toThrow('NEXT_REDIRECT /');
    expect(await storedOn()).toEqual(before);
    for (const id of [b.companyId, north, south]) expect(await entries(id)).toEqual([]);
    // The page itself sends them away too.
    state.session = ctx;
    await expect(LeaveConfigTypesPage({ searchParams: Promise.resolve({ leaveType: b.annualLeaveTypeId, view: 'application' }) })).rejects.toThrow('NEXT_REDIRECT /');
  });
});
