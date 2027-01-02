/**
 * Board a32e894e Stage 1 (owner-approved plan) — WHAT THE NEW SCREENS' POSTS WRITE, against the real server actions.
 *
 * The rendered forms are pinned in test/a32e894e-leave-type-list.dom.test.tsx and test/leave-config-types-tabs.test.ts; this file sends exactly the FormData those forms now submit and asserts the
 * stored result:
 *
 *  §1 Paid left Basic Information (d5444f97: Allow Unpaid Leave on Leave Policy, which for a leave type without a balance says
 *     whether every day is unpaid). Ticked, payroll's unpaidDaysByEmployment counts the approved days of the applications sent
 *     from then on. The Basic Information save posts neither Paid nor Description, so it leaves both exactly as stored.
 *  §2 "+ Add Leave" posts no category: the database trigger leave_type_category_fill fills it.
 *  §3 Delete on a type with records is refused, history is never erased (revision 4: test/a32e894e-leave-type-delete-rule
 *     .test.ts has the whole rule); the switch makes it inactive and keeps the records, and brings it back; the
 *     one-Annual-Leave rule still refuses a second active Annual Leave.
 *
 * Module mocks mirror test/5dce39eb-leave-type-identity-save.test.ts. Fictional data only.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let actionCtx: import('../db/client').SessionContext | null = null;
class RedirectError extends Error {
  constructor(public path: string) {
    super(`NEXT_REDIRECT:${path}`);
  }
}
vi.mock('../lib/session', () => ({ getSession: vi.fn(async () => actionCtx) }));
vi.mock('../lib/authz', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  requireAdmin: vi.fn(async () => actionCtx),
}));
vi.mock('next/navigation', () => ({
  redirect: (p: string): never => {
    throw new RedirectError(p);
  },
  notFound: vi.fn(() => undefined),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('next-intl/server', () => ({ getTranslations: async () => (k: string) => k }));

import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { decideLeave, requestLeave } from '../core/leave';
import { unpaidLeaveDaysForPeriod } from '../core/payroll';
import { deleteLeaveType } from '../core/admin';
import { isLeaveCategory } from '../lib/leave-category';
import { leaveTypeScreenHref } from '../lib/leave-configuration-tabs';
import {
  archiveLeaveTypeAction,
  createLeaveTypeAction,
  updateLeaveTypeAction,
} from '../app/admin/actions';
import type { SessionContext } from '../db/client';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;

/** Run an action that ends in redirect(); return the address. */
const redirectOf = async (fn: () => Promise<unknown>): Promise<string> => {
  try {
    await fn();
  } catch (e) {
    if (e instanceof RedirectError) return e.path;
    throw e;
  }
  throw new Error('the action did not redirect');
};
const run = async (fn: () => Promise<unknown>): Promise<string> => {
  const to = await redirectOf(fn);
  expect(to, 'the save was refused').not.toContain('error=');
  return to;
};

const fd = (fields: [string, string][]): FormData => {
  const f = new FormData();
  for (const [k, v] of fields) f.append(k, v);
  return f;
};
const uniq = (p: string) => `${p}_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`;

async function row(id: string) {
  const [r] = await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id));
  return r;
}

/** A calendar-counted type (1 calendar day == 1 leave day), created through the owner connection. */
async function leaveType(paid: boolean, extra: Partial<typeof schema.leaveType.$inferInsert> = {}): Promise<string> {
  const [r] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: uniq('FIC'), name: uniq('Fictional'), paid, counting: 'calendar_days', ...extra })
    .returning({ id: schema.leaveType.id });
  return r.id;
}

async function hireEmployeeCtx(): Promise<{ ctx: SessionContext; employmentId: string }> {
  const { employmentId, personId } = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Fictional Employee', primaryEmail: `fic_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
  const userId = await createAppUser(b.tenantId, personId, 'employee');
  return { ctx: { tenantId: b.tenantId, userId, roles: ['employee'], personId }, employmentId };
}

async function grant(employmentId: string, leaveTypeId: string, days: number) {
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId,
    employmentId,
    leaveTypeId,
    entryType: 'accrual',
    days: days.toFixed(2),
    effectiveOn: '2020-01-01',
  });
}

/** What the Unpaid Leave card of a No Balance leave type posts. */
const unpaidCard = (id: string, name: string, unpaid: boolean): FormData =>
  fd([['id', id], ['name', name], ['allowUnpaidUnder', 'none'], ['allowUnpaid', unpaid ? 'yes' : 'no']]);

/** Exactly what the Basic Information identity card posts now: no Paid, no Description. */
const identityCard = (id: string, code: string, name: string): FormData =>
  fd([['id', id], ['identity', '1'], ['visual', '1'], ['code', code], ['icon', ''], ['color', ''], ['name', name]]);

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(async () => {
  await closeAll();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  actionCtx = adminCtx(b);
});

describe('§1 a32e894e · Unpaid leave still drives payroll’s unpaid days', () => {
  it('ticking Allow Unpaid Leave stores paid=false and payroll counts the days applied for from then on; what was sent before stays as it was', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    const lt = await leaveType(true, { entitlementType: 'none' });
    const { name, code } = await row(lt);
    const taken = async (startDate: string, endDate: string) => {
      const { leaveRequestId } = await requestLeave(ctx, { employmentId, leaveTypeId: lt, startDate, endDate, today: '2026-06-01' });
      await decideLeave(adminCtx(b), { leaveRequestId, decision: 'approved' });
    };
    await taken('2026-06-01', '2026-06-03');
    const unpaidDays = async () =>
      (await unpaidLeaveDaysForPeriod(adminCtx(b), '2026-06-01', '2026-06-30')).get(employmentId) ?? 0;
    expect(await unpaidDays(), 'a paid type contributes nothing').toBe(0);

    await run(() => updateLeaveTypeAction(unpaidCard(lt, name, true)));
    expect(await row(lt)).toMatchObject({ paid: false, allowUnpaidLeave: true });
    expect(await unpaidDays(), 'the employee was told it is paid').toBe(0);
    await taken('2026-06-08', '2026-06-10');
    expect(await unpaidDays(), 'the whole 3-day span is unpaid').toBe(3);

    // The Basic Information save carries no Paid any more: it must leave the stored "unpaid" alone.
    await run(() => updateLeaveTypeAction(identityCard(lt, code, name)));
    expect((await row(lt)).paid).toBe(false);
    expect(await unpaidDays()).toBe(3);

    await run(() => updateLeaveTypeAction(unpaidCard(lt, name, false)));
    expect(await row(lt)).toMatchObject({ paid: true, allowUnpaidLeave: false });
    expect(await unpaidDays(), 'and those stay unpaid').toBe(3);
    await taken('2026-06-15', '2026-06-16');
    expect(await unpaidDays()).toBe(3);
  });

  it('a save of any other card never touches Paid', async () => {
    const lt = await leaveType(false);
    const { name } = await row(lt);
    await run(() => updateLeaveTypeAction(fd([['id', lt], ['name', name], ['partialApproval', '1'], ['perDateApproval', 'on']])));
    expect(await row(lt)).toMatchObject({ paid: false, perDateApproval: true });
  });

  it('the Basic Information save keeps a stored Description exactly as it was', async () => {
    const lt = await leaveType(true, { description: 'Kept for the record (fictional).' });
    const { code } = await row(lt);
    await run(() => updateLeaveTypeAction(identityCard(lt, code, 'Renamed Leave (fictional)')));
    const r = await row(lt);
    expect(r.name).toBe('Renamed Leave (fictional)');
    expect(r.description).toBe('Kept for the record (fictional).');
    expect(r.paid).toBe(true);
  });
});

describe('§2 a32e894e · "+ Add Leave" asks for no category', () => {
  it('creates the type with the category the database rule gives it, and keeps it paid', async () => {
    const c = uniq('FIC');
    const to = await run(() =>
      createLeaveTypeAction(fd([['code', c], ['name', 'Study Leave (fictional)'], ['active', 'active'], ['paid', 'on'], ['counting', 'calendar_days']])),
    );
    const [created] = await owner.db
      .select({ id: schema.leaveType.id, paid: schema.leaveType.paid, category: schema.leaveType.category })
      .from(schema.leaveType)
      .where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, c)));
    expect(created, 'the type was created').toBeTruthy();
    // ef42c78b: a new leave type opens on the screens every leave type has. The set-up of its own is retired.
    expect(to).toBe(leaveTypeScreenHref(created.id));
    expect(created.paid).toBe(true);
    expect(isLeaveCategory(created.category), `category ${String(created.category)}`).toBe(true);
  });
});

describe('§3 a32e894e · Delete keeps history; the switch respects the one Annual Leave', () => {
  it('a type with records cannot be deleted; made inactive, its records stay', async () => {
    const { ctx, employmentId } = await hireEmployeeCtx();
    const lt = await leaveType(true);
    await grant(employmentId, lt, 5);
    const { leaveRequestId } = await requestLeave(ctx, {
      employmentId,
      leaveTypeId: lt,
      startDate: '2026-06-01',
      endDate: '2026-06-01',
      today: '2026-06-01',
    });
    await expect(deleteLeaveType(adminCtx(b), { id: lt })).rejects.toThrow();
    expect(await archiveLeaveTypeAction(fd([['id', lt], ['archived', 'true']]))).toEqual({ ok: true });
    expect((await row(lt)).archivedAt).not.toBeNull();
    const [req] = await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, leaveRequestId));
    expect(req, 'the application is kept for audit and payroll').toBeTruthy();
    // …and the switch brings it back.
    expect(await archiveLeaveTypeAction(fd([['id', lt], ['archived', 'false']]))).toEqual({ ok: true });
    expect((await row(lt)).archivedAt).toBeNull();
  });

  it('a type with no records is removed by Delete', async () => {
    const lt = await leaveType(true);
    await deleteLeaveType(adminCtx(b), { id: lt });
    expect(await row(lt)).toBeUndefined();
  });

  it('switching an Annual Leave back on is refused while another Annual Leave is active', async () => {
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date() }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    await leaveType(true, { code: 'AL_FIC', name: '*Annual Leave (fictional)', role: 'annual' });
    const refused = await archiveLeaveTypeAction(fd([['id', b.annualLeaveTypeId], ['archived', 'false']]));
    expect(refused).toMatchObject({ ok: false, error: expect.stringMatching(/\S/) });
    expect((await row(b.annualLeaveTypeId)).archivedAt).not.toBeNull();
  });
});
