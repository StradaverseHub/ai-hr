/**
 * Board a32e894e revision 4, plan point 12 — NOBODY CAN APPLY FOR AN INACTIVE LEAVE TYPE.
 *
 * The apply menus already leave an inactive type out, but a form that was open before HR switched the type off still
 * posts it, and requestLeave accepted that post. This file sends such a post through every caller of requestLeave:
 *
 *  §1 the service: the employee's own application, HR's on behalf, Emergency Leave (which splits before the ordinary
 *     path), and the reviewed own-leave command. Nothing is written, and the same post is accepted once the type is
 *     active again;
 *  §2 the Leave page's action, the /me action, the phone route and the assistant's leave.apply step;
 *  §3 what an inactive type does NOT stop: a waiting application is still edited in its own type, approved, rejected
 *     and withdrawn. It cannot be moved INTO another inactive type.
 *  §4 the Leave Request page (/leave), rendered for the employee: the Edit form of a waiting application still offers
 *     its own inactive type and no other, saving it unchanged keeps the type, and the apply form and the balances leave
 *     inactive types out. HR's filter on Application History lists inactive types after the active ones.
 *
 * Fictional data only. Days come from the HR date owner (test/helpers/leave-year-days.ts), never from a fixed date.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { createTranslator } from 'next-intl';
import { isValidElement } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let caller: import('../db/client').SessionContext | null = null;
class RedirectError extends Error {
  constructor(public path: string) {
    super(`NEXT_REDIRECT:${path}`);
  }
}
vi.mock('../lib/session', async (orig) => ({
  ...(await orig<typeof import('../lib/session')>()),
  getSession: vi.fn(async () => caller),
  getMobileSession: vi.fn(async () => caller),
}));
vi.mock('../lib/scope', async (orig) => ({
  ...(await orig<typeof import('../lib/scope')>()),
  scopedSession: vi.fn(async () => ({ s: caller, scopeIds: [], allowedCount: 1 })),
  scopedAdmin: vi.fn(async () => ({ s: caller, scopeIds: [b.companyId], allowedCompanyIds: [b.companyId] })),
}));
vi.mock('next/navigation', () => ({
  redirect: (p: string): never => {
    throw new RedirectError(p);
  },
  notFound: vi.fn(() => undefined),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('next-intl/server', async () => {
  const messages = (await import('../messages/en.json')).default;
  return {
    getLocale: async () => 'en',
    getTranslations: async (namespace?: string) => createTranslator({ locale: 'en', messages: messages as never, namespace: namespace as never }),
  };
});

import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { archiveLeaveType } from '../core/admin';
import { cancelOwnLeave, decideLeave, editLeaveRequest, requestLeave } from '../core/leave';
import { hireEmployee } from '../core/org';
import { leaveRequestsFor, listLeaveTypes } from '../core/read';
import { requestLeaveAction } from '../app/leave/actions';
import { myRequestLeave } from '../app/me/actions';
import LeavePage from '../app/leave/page';
import ApplicationStatusPage from '../app/leave/application-status/page';
import ApprovalStatusPage from '../app/leave/approval-status/page';
import { EditLeaveDialog, type EditLeaveTypeOption } from '../components/leave/edit-leave-dialog';
import { ApplicationStatusFilters } from '../components/leave/application-status-filters';
import { MyLeaveDashboard } from '../components/leave/my-leave-dashboard';
import { OwnLeaveHistory } from '../components/leave/own-leave-history';
import { OwnListFilter } from '../components/leave/own-list-filter';
import { RequestLeaveDialog } from '../components/leave/request-leave-dialog';
import { APPLY_STEPS } from '../packs/leave/changes';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';
import { bookableWeekdays } from './helpers/leave-year-days';

/** The sentence the plan fixes, in English (the source catalogue). */
const NOT_OFFERED = 'This leave type is no longer offered.';

let b: Base;
let employee: { ctx: SessionContext; employmentId: string };
const [DAY, OTHER_DAY] = bookableWeekdays(2);

const uniq = (p: string) => `${p}_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`;

async function leaveType(extra: Partial<typeof schema.leaveType.$inferInsert> = {}): Promise<string> {
  const [r] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: uniq('FIC'), name: uniq('Fictional'), paid: true, counting: 'calendar_days', allowNegativeBalance: true, ...extra })
    .returning({ id: schema.leaveType.id });
  return r.id;
}
const makeInactive = (id: string) => archiveLeaveType(adminCtx(b), { id, archived: true });
const makeActive = (id: string) => archiveLeaveType(adminCtx(b), { id, archived: false });
const requests = (leaveTypeId?: string) =>
  owner.db
    .select()
    .from(schema.leaveRequest)
    .where(and(eq(schema.leaveRequest.tenantId, b.tenantId), leaveTypeId ? eq(schema.leaveRequest.leaveTypeId, leaveTypeId) : undefined));
const refusal = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => {
      throw new Error('expected the application to be refused, and it was accepted');
    },
    (e: unknown) => e,
  );
const expectNotOffered = async (work: Promise<unknown>, typeName: string) => {
  const e = await refusal(work);
  expect(e).toMatchObject({ name: 'LeaveTypeNotOfferedError', message: NOT_OFFERED, typeName });
};
const nameOf = async (id: string) =>
  (await owner.db.select({ name: schema.leaveType.name }).from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0].name;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  const { employmentId, personId } = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Fictional Applicant', primaryEmail: `fic_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
  const userId = await createAppUser(b.tenantId, personId, 'employee');
  employee = {
    employmentId,
    ctx: { tenantId: b.tenantId, userId, personId, roles: ['employee'], grants: [{ role: 'employee', companyId: null }], entitlements: harnessSnapshot(b.tenantId) },
  };
  caller = employee.ctx;
});

const apply = (ctx: SessionContext, leaveTypeId: string, day = DAY) =>
  requestLeave(ctx, { employmentId: employee.employmentId, leaveTypeId, startDate: day, endDate: day });

describe('§1 requestLeave refuses an inactive leave type', () => {
  it('the employee: accepted while active, refused once inactive with nothing written, accepted when active again', async () => {
    const id = await leaveType();
    await apply(employee.ctx, id);
    expect(await requests(id)).toHaveLength(1);

    await makeInactive(id);
    await expectNotOffered(apply(employee.ctx, id, OTHER_DAY), await nameOf(id));
    expect(await requests(id), 'the refused application left a row').toHaveLength(1);

    await makeActive(id);
    await apply(employee.ctx, id, OTHER_DAY);
    expect(await requests(id)).toHaveLength(2);
  });

  it('the ordinary Annual Leave path, which submits under a shared lock', async () => {
    await makeInactive(b.annualLeaveTypeId);
    await expectNotOffered(apply(employee.ctx, b.annualLeaveTypeId), 'Annual Leave');
    expect(await requests()).toHaveLength(0);
  });

  it('HR applying on behalf of an employee', async () => {
    const id = await leaveType();
    await makeInactive(id);
    await expectNotOffered(apply(adminCtx(b), id), await nameOf(id));
    expect(await requests()).toHaveLength(0);
  });

  it('Emergency Leave, before it is split into other leave types', async () => {
    await leaveType({ code: 'UNPAID', name: 'Fictional Unpaid', paid: false });
    const emergency = await leaveType({ code: 'EMERGENCY', name: 'Fictional Emergency', role: 'emergency' });
    await makeInactive(emergency);
    await expectNotOffered(
      requestLeave(employee.ctx, { employmentId: employee.employmentId, leaveTypeId: emergency, startDate: DAY, endDate: DAY, unpaidConsent: true }),
      'Fictional Emergency',
    );
    expect(await requests(), 'the split wrote Annual or Unpaid children').toHaveLength(0);
  });

  it('the reviewed own-leave command keeps its own refusal', async () => {
    await makeInactive(b.annualLeaveTypeId);
    const reviewed = {
      employmentId: employee.employmentId, companyId: b.companyId, leaveTypeId: b.annualLeaveTypeId, date: DAY, days: 1, availableBalance: 5, holidayWarnings: [],
    };
    const e = await refusal(
      withTenant(employee.ctx, (tx) =>
        requestLeave(employee.ctx, { employmentId: employee.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: DAY, endDate: DAY }, tx, reviewed),
      ),
    );
    expect(e).toMatchObject({ name: 'LeaveReviewedEffectError', reason: 'unsupported' });
    expect(await requests()).toHaveLength(0);
  });
});

describe('§2 every screen that applies for leave says so', () => {
  const form = (leaveTypeId: string, extra: Record<string, string> = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ leaveTypeId, startDate: DAY, endDate: DAY, durationType: 'full_day', ...extra })) f.set(k, v);
    return f;
  };
  const redirectOf = async (work: () => Promise<unknown>): Promise<URL> => {
    try {
      await work();
    } catch (e) {
      if (e instanceof RedirectError) return new URL(e.path, 'https://hr.example.com');
      throw e;
    }
    throw new Error('the action did not redirect');
  };

  it('the Leave page: a form opened before the switch, with and without a document', async () => {
    const id = await leaveType();
    const opened = form(id);
    const withFile = form(id);
    withFile.set('document', new File([new Uint8Array([37, 80, 68, 70])], 'fictional.pdf', { type: 'application/pdf' }));
    await makeInactive(id);

    expect(await requestLeaveAction(opened, true)).toEqual({ error: NOT_OFFERED });
    expect(await requestLeaveAction(withFile, true)).toEqual({ error: NOT_OFFERED });
    expect((await redirectOf(() => requestLeaveAction(form(id)))).searchParams.get('error')).toBe(NOT_OFFERED);
    expect(await requests()).toHaveLength(0);
  });

  it('the Leave page: HR on behalf of an employee', async () => {
    const id = await leaveType();
    await makeInactive(id);
    caller = adminCtx(b);
    expect(await requestLeaveAction(form(id, { employmentId: employee.employmentId }), true)).toEqual({ error: NOT_OFFERED });
    expect(await requests()).toHaveLength(0);
  });

  it('the employee home (/me)', async () => {
    const id = await leaveType();
    await makeInactive(id);
    const to = await redirectOf(() => myRequestLeave(form(id)));
    expect(to.pathname).toBe('/me');
    expect(to.searchParams.get('error')).toBe(NOT_OFFERED);
    expect(await requests()).toHaveLength(0);
  });

  it('the phone: a refusal it can show, not a broken request', async () => {
    const id = await leaveType();
    const route = await import('../app/api/mobile/v1/leave-requests/route');
    const submit = async () => {
      const f = new FormData();
      f.set('command', JSON.stringify({ requestId: randomUUID(), leaveTypeId: id, startDate: DAY, endDate: DAY, durationType: 'full_day', reason: 'Fictional reason' }));
      const r = await route.POST(new Request('https://hr.example.com/api/mobile/v1/leave-requests', { method: 'POST', body: f }));
      return { status: r.status, body: await r.json() };
    };
    await makeInactive(id);
    expect(await submit()).toEqual({ status: 200, body: { outcome: 'refused', code: 'leave_refused', message: NOT_OFFERED } });
    expect(await requests()).toHaveLength(0);
    await makeActive(id);
    expect((await submit()).body).toMatchObject({ outcome: 'accepted' });
  });

  it('the assistant: the card is refused, and so is a card drawn before the switch', async () => {
    const id = await leaveType();
    await makeInactive(id);
    const input = { employmentId: employee.employmentId, leaveTypeId: id, startDate: DAY, endDate: DAY };
    const preview = await withTenant(employee.ctx, (tx) => APPLY_STEPS.preview(tx, employee.ctx, input));
    expect(preview).toMatchObject({ allowed: false, code: 'leave_type_unavailable' });
    await expectNotOffered(
      withTenant(employee.ctx, (tx) => APPLY_STEPS.commit(tx, employee.ctx, input, { review: { days: 1 }, reviewedDigest: 'fictional' } as never)),
      await nameOf(id),
    );
    expect(await requests()).toHaveLength(0);
  });
});

describe('§3 a waiting application of an inactive type is still handled', () => {
  const statusOf = async (id: string) => (await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)))[0].status;

  it('the employee edits it in its own type, but cannot move it into another inactive type', async () => {
    const own = await leaveType();
    const other = await leaveType();
    // c507f512 revision 5 — the types with days left stand first, so Annual Leave is what a form without the application's own
    // type would fall back to; the active type with none left stands after them.
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: employee.employmentId, leaveTypeId: b.annualLeaveTypeId, entryType: 'accrual', days: '5.00', effectiveOn: todayInKualaLumpur() });
    const { leaveRequestId } = await apply(employee.ctx, own);
    await makeInactive(own);
    await makeInactive(other);

    await editLeaveRequest(employee.ctx, { leaveRequestId, leaveTypeId: own, startDate: OTHER_DAY, endDate: OTHER_DAY });
    let [row] = await requests();
    expect(row).toMatchObject({ leaveTypeId: own, startDate: OTHER_DAY, status: 'pending' });

    await expectNotOffered(
      editLeaveRequest(employee.ctx, { leaveRequestId, leaveTypeId: other, startDate: OTHER_DAY, endDate: OTHER_DAY }),
      await nameOf(other),
    );
    [row] = await requests();
    expect(row.leaveTypeId).toBe(own);
  });

  it('HR approves one, rejects one, and the employee withdraws one', async () => {
    const id = await leaveType();
    await owner.db.insert(schema.leaveLedger).values({
      tenantId: b.tenantId, employmentId: employee.employmentId, leaveTypeId: id, entryType: 'accrual', days: '10', effectiveOn: '2020-01-01',
    });
    const days = bookableWeekdays(3);
    const ids: string[] = [];
    for (const day of days) ids.push((await apply(employee.ctx, id, day)).leaveRequestId);
    await makeInactive(id);

    await decideLeave(adminCtx(b), { leaveRequestId: ids[0], decision: 'approved' });
    await decideLeave(adminCtx(b), { leaveRequestId: ids[1], decision: 'rejected', rejectReason: 'Fictional reason' });
    await cancelOwnLeave(employee.ctx, { leaveRequestId: ids[2] });
    expect(await Promise.all(ids.map(statusOf))).toEqual(['approved', 'rejected', 'cancelled']);

    const history = await leaveRequestsFor(employee.ctx, employee.employmentId);
    expect(history.map((r) => r.id).sort(), 'the history lost applications of the inactive type').toEqual([...ids].sort());
  });
});

describe('§4 the lists around it', () => {
  /** The props of every element of `type` in a server-rendered tree, wherever it is passed (children, lists, props). */
  function propsOf(node: unknown, type: unknown, seen = new Set<unknown>()): Record<string, unknown>[] {
    if (node === null || typeof node !== 'object' || seen.has(node)) return [];
    seen.add(node);
    const own = isValidElement(node) && node.type === type ? [node.props as Record<string, unknown>] : [];
    const inside = isValidElement(node) ? Object.values(node.props as Record<string, unknown>) : Object.values(node);
    return [...own, ...inside.flatMap((v) => propsOf(v, type, seen))];
  }

  /** The Leave Request page as the signed-in employee gets it, and the history Approval Status draws (c7655244 moved it
   *  there) with what it hands it. */
  async function leavePage() {
    const page = await LeavePage({ searchParams: Promise.resolve({}) });
    expect(propsOf(page, OwnLeaveHistory), 'Leave Request draws no history').toEqual([]);
    const status = await ApprovalStatusPage({ searchParams: Promise.resolve({}) });
    const [history, ...rest] = propsOf(status, OwnLeaveHistory);
    expect(rest, 'Approval Status draws one history').toEqual([]);
    return { page, history: await OwnLeaveHistory(history as Parameters<typeof OwnLeaveHistory>[0]) };
  }
  const only = (found: Record<string, unknown>[]) => {
    expect(found).toHaveLength(1);
    return found[0];
  };
  type EditProps = {
    leaveRequestId: string;
    types: EditLeaveTypeOption[];
    current: { leaveTypeId: string; durationType: string; startDate: string; endDate: string; reason?: string | null };
    submitAction: (fd: FormData) => Promise<void>;
    returnContext: string;
  };
  /**
   * What the Edit form posts when nothing in it was touched. A select whose value is not among its options shows, and
   * posts, the first one (test/a32e894e-inactive-leave-type-edit-form.dom.test.tsx renders the form and reads both).
   */
  const untouched = (p: EditProps) => {
    const f = new FormData();
    const shown = p.types.some((o) => o.id === p.current.leaveTypeId) ? p.current.leaveTypeId : p.types[0].id;
    const fields = {
      leaveRequestId: p.leaveRequestId, leaveOrigin: 'history', leaveContext: p.returnContext, leaveTypeId: shown,
      durationType: p.current.durationType, startDate: p.current.startDate, endDate: p.current.endDate, reason: p.current.reason ?? '', employeeRemark: '',
    };
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };

  it('the Edit form on Approval Status offers the application’s own inactive type and no other, and saving it unchanged keeps it', async () => {
    const own = await leaveType({ name: 'Fictional Own' });
    const other = await leaveType({ name: 'Fictional Other' });
    const active = await leaveType({ name: 'Aaa Fictional Active' });
    // c507f512 revision 5 — the types with days left stand first, so Annual Leave is what a form without the application's own
    // type would fall back to; the active type with none left stands after them.
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: employee.employmentId, leaveTypeId: b.annualLeaveTypeId, entryType: 'accrual', days: '5.00', effectiveOn: todayInKualaLumpur() });
    const { leaveRequestId } = await apply(employee.ctx, own);
    await makeInactive(own);
    await makeInactive(other);

    const { page, history } = await leavePage();
    const dialog = only(propsOf(history, EditLeaveDialog)) as unknown as EditProps;
    expect(dialog).toMatchObject({ leaveRequestId, current: { leaveTypeId: own } });
    const offered = dialog.types.map((o) => o.id);
    expect(offered[0], 'the first option is an active type').toBe(b.annualLeaveTypeId);
    expect(offered.indexOf(active)).toBeGreaterThan(offered.indexOf(own));
    expect(offered).toEqual(expect.arrayContaining([own, active, b.annualLeaveTypeId]));
    expect(offered).not.toContain(other);

    // The Leave Type filter lists what this employee applied for, inactive or not, and nothing else.
    const filter = only(propsOf(history, OwnListFilter)) as { fields: { name: string; options?: { value: string; label: string }[] }[] };
    expect(filter.fields.find((f) => f.name === 'hType')!.options!.slice(1)).toEqual([{ value: own, label: 'Fictional Own' }]);

    // What an employee chooses from, and what they see a balance of, has neither inactive type.
    const applyFor = (only(propsOf(page, RequestLeaveDialog)).types as { id: string }[]).map((o) => o.id);
    expect(applyFor).toEqual(expect.arrayContaining([active, b.annualLeaveTypeId]));
    const cards = (only(propsOf(page, MyLeaveDashboard)).cards as { leaveTypeId: string }[]).map((c) => c.leaveTypeId);
    expect(cards).toContain(b.annualLeaveTypeId);
    for (const id of [own, other]) for (const list of [applyFor, cards]) expect(list).not.toContain(id);

    const saved = await dialog.submitAction(untouched(dialog)).then(
      () => { throw new Error('the action did not redirect'); },
      (e: unknown) => { if (e instanceof RedirectError) return new URL(e.path, 'https://hr.example.com'); throw e; },
    );
    expect([saved.pathname, saved.searchParams.get('error'), saved.searchParams.get('toast')]).toEqual(['/leave/approval-status', null, 'Leave request updated.']);
    expect(await requests()).toMatchObject([{ id: leaveRequestId, leaveTypeId: own, status: 'pending', startDate: DAY, endDate: DAY }]);
  });

  it('HR’s filter on Application History lists the active types first, then the inactive ones, marked', async () => {
    const inactive = await leaveType({ code: 'AAA_FIC', name: 'Aaa Fictional' });
    const active = await leaveType({ code: 'ZZZ_FIC', name: 'Zzz Fictional' });
    await makeInactive(inactive);
    caller = adminCtx(b);
    const page = await ApplicationStatusPage({ searchParams: Promise.resolve({}) });
    expect(only(propsOf(page, ApplicationStatusFilters)).leaveTypes).toEqual([
      { id: b.annualLeaveTypeId, name: 'Annual Leave' }, { id: active, name: 'Zzz Fictional' }, { id: inactive, name: 'Aaa Fictional (inactive)' },
    ]);
  });
});
