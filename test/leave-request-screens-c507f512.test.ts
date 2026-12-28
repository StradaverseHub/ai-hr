/**
 * c507f512 — the two screens themselves, rendered by their own pages for real people in the database: where the
 * Request Credit button is and is not, what the browser is handed, whose application `?request=` opens, and that every
 * retired address still arrives without a loop. All names are invented.
 * 12fbab87 — the Apply Leave button is on the My Leave Balance heading, once, whatever the balances read answers.
 * c7655244 — the list is on Leave › Approval Status (/leave/approval-status): own rows only, its empty states, and the
 * addresses that asked Leave Request for the list.
 */
import { randomUUID } from 'node:crypto';
import { isValidElement } from 'react';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, dashboard: 'real' as 'real' | 'fail' | 'empty', noEligible: false }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
    getFormatter: async () => ({ dateTime: (v: Date) => new Date(v).toISOString(), number: (v: number) => String(v), list: (v: string[]) => v.join(', ') }),
  };
});
vi.mock('next/navigation', async (importOriginal) => {
  const go = (url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); };
  return {
    ...(await importOriginal<typeof import('next/navigation')>()),
    redirect: vi.fn(go), permanentRedirect: vi.fn(go),
    notFound: vi.fn(() => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }); }),
  };
});
// 12fbab87 — the balances read, failing or with no cards, and a person who qualifies for no leave type: each switched on
// by one case and off again; otherwise the real reads answer.
vi.mock('../core/my-leave', async (importOriginal) => {
  const real = await importOriginal<typeof import('../core/my-leave')>();
  return {
    ...real,
    myLeaveDashboard: async (...args: Parameters<typeof real.myLeaveDashboard>) => {
      if (state.dashboard === 'fail') throw new Error('fictional balances outage');
      const got = await real.myLeaveDashboard(...args);
      return state.dashboard === 'empty' ? { ...got, cards: [] } : got;
    },
  };
});
vi.mock('../core/read', async (importOriginal) => {
  const real = await importOriginal<typeof import('../core/read')>();
  return {
    ...real,
    listEligibleLeaveTypesFor: async (...args: Parameters<typeof real.listEligibleLeaveTypesFor>) =>
      state.noEligible ? [] : real.listEligibleLeaveTypesFor(...args),
  };
});
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee, setReportingLine } from '../core/org';
import { setCompensation } from '../core/comp';
import { setRestDay } from '../core/roster';
import { grantLeaveCredit, setToilPolicy } from '../core/toil';
import { todayInKualaLumpur } from '../lib/hr-date';
import LeavePage from '../app/leave/page';
import ApprovalStatusPage from '../app/leave/approval-status/page';
import CreditPage from '../app/leave/credit/page';
import HistoryPage from '../app/leave/history/page';
import CreditDetailsPage from '../app/leave/credit-details/page';
import { addDays } from './helpers/leave-booking-frame';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

type Search = Record<string, string | string[] | undefined>;
type Page = (p: { searchParams: Promise<never> }) => Promise<unknown>;
const TODAY = todayInKualaLumpur();
const PAGES: Record<string, Page> = {
  '/leave': LeavePage as unknown as Page, '/leave/approval-status': ApprovalStatusPage as unknown as Page, '/leave/credit': CreditPage as unknown as Page,
  '/leave/history': HistoryPage as unknown as Page, '/leave/credit-details': CreditDetailsPage as unknown as Page,
};
/** Render a page as its server render does, as data. */
const render = async (page: string, who: SessionContext, sp: Search = {}) => {
  state.session = who;
  return JSON.stringify(await serverTreeSnapshot(await PAGES[page]({ searchParams: Promise.resolve(sp) as never })));
};
const redirectOf = async (page: string, sp: Search): Promise<string | null> => {
  try { await PAGES[page]({ searchParams: Promise.resolve(sp) as never }); } catch (e) {
    const digest = (e as { digest?: string }).digest ?? '';
    if (digest.startsWith('NEXT_REDIRECT;replace;')) return digest.slice('NEXT_REDIRECT;replace;'.length);
    throw e;
  }
  return null;
};
const searchOf = (url: string): Search => {
  const out: Search = {};
  for (const [k, v] of new URL(url, 'https://x.test').searchParams) out[k] = v;
  return out;
};
type Part = { name: string; props: Record<string, unknown> };
const AsyncFunction = (async () => {}).constructor;
/** Every component a page draws, in order, with the props it was handed. A client component is a leaf. */
async function partsOf(node: unknown, out: Part[] = []): Promise<Part[]> {
  if (Array.isArray(node)) { for (const child of node) await partsOf(child, out); return out; }
  if (!isValidElement(node)) return out;
  const { type, props } = node as { type: unknown; props: Record<string, unknown> };
  if (typeof type === 'function') {
    out.push({ name: type.name, props });
    if (type instanceof AsyncFunction) return partsOf(await (type as (p: unknown) => Promise<unknown>)(props), out);
    let drawn: unknown, leaf = false;
    try { drawn = (type as (p: unknown) => unknown)(props); } catch { leaf = true; }
    if (!leaf) return partsOf(drawn, out);
  }
  for (const value of Object.values(props)) await partsOf(value, out);
  return out;
}
const parts = async (page: string, who: SessionContext, sp: Search = {}) => {
  state.session = who;
  return partsOf(await PAGES[page]({ searchParams: Promise.resolve(sp) as never }));
};
const FORM = 'ReplacementLeaveRequestDialog', NOTICE = 'ReplacementAvailabilityNotice';
/** What /leave/credit offers this person: the form's props, and what the notice is told, or null for each. */
const offered = async (who: SessionContext, sp: Search = {}) => {
  const all = await parts('/leave/credit', who, sp);
  const one = (name: string) => all.find((p) => p.name === name)?.props ?? null;
  return { form: one(FORM), notice: (one(NOTICE)?.availability ?? null) as { allowed: boolean; reason?: string; requiresFirstScheduleConsent?: boolean } | null, table: one('CreditRequestTable') };
};

let b: Base, admin: SessionContext;
let emp: SessionContext, consent: SessionContext, protectedByLaw: SessionContext, manager: SessionContext, hr: SessionContext, elsewhere: SessionContext, hrWithoutAddOn: SessionContext;
let empEmployment: string, managerEmployment: string, hrEmployment: string, reportRequest: string;

const policy = (companyId: string, over: Record<string, unknown> = {}) => ({
  companyId, enabled: true, accrualBasis: 'hours_worked' as const, expiryDays: 90, onExpiry: 'lapse' as const, allowFirstScheduleEligible: true,
  autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true, ...over,
});
async function hire(name: string, role: 'employee' | 'manager' | 'hr_admin', salary: number, companyId = b.companyId, departmentId = b.deptA) {
  const e = await hireEmployee(admin, { person: { fullName: name, primaryEmail: `scr_${randomUUID().slice(0, 8)}@t.local` }, companyId, departmentId, employmentType: 'full_time', hiredOn: '2024-01-01' });
  await setCompensation(admin, { employmentId: e.employmentId, basicSalary: salary, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  const ctx: SessionContext = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, e.personId, role), personId: e.personId, roles: [role], entitlements: admin.entitlements };
  return { ...e, ctx };
}

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  admin = await entitledCtx(b);
  await setToilPolicy(admin, policy(b.companyId));
  const [other] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Fern Sdn Bhd' }).returning({ id: schema.company.id });
  const [dept] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: other.id, name: 'Fern Ops' }).returning({ id: schema.department.id });
  await setToilPolicy(admin, policy(other.id, { allowFirstScheduleEligible: false }));
  const e = await hire('Ena Employee', 'employee', 8000); emp = e.ctx; empEmployment = e.employmentId;
  consent = (await hire('Cik Consent', 'employee', 2000)).ctx;
  protectedByLaw = (await hire('Pia Protected', 'employee', 2000, other.id, dept.id)).ctx;
  const m = await hire('Mo Manager', 'manager', 9000); manager = m.ctx; managerEmployment = m.employmentId;
  await setReportingLine(admin, { subordinateEmploymentId: empEmployment, managerEmploymentId: m.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
  const h = await hire('Hawa HR', 'hr_admin', 9000); hr = h.ctx; hrEmployment = h.employmentId;
  await setModule(b.tenantId, 'toil', 'disabled');
  elsewhere = { ...emp, entitlements: (await entitledCtx(b)).entitlements };
  hrWithoutAddOn = { ...hr, entitlements: elsewhere.entitlements };
  await setModule(b.tenantId, 'toil', 'active');

  // Written as stored: how a claim's hours are established is the form's own subject, not this screen's.
  const [claim] = await owner.db.insert(schema.replacementLeaveRequest)
    .values({ tenantId: b.tenantId, employmentId: empEmployment, unit: 'day', totalDays: '2.00', reason: 'Fictional stock count', submittedOn: TODAY }).returning({ id: schema.replacementLeaveRequest.id });
  await owner.db.insert(schema.replacementLeaveRequestDate).values([-9, -8].map((n) => ({ tenantId: b.tenantId, requestId: claim.id, subjectEmploymentId: empEmployment, workedDate: addDays(TODAY, n), days: '1.00', workedDayKind: 'rest_day' as const })));
  await setRestDay(admin, { employmentId: empEmployment, shiftDate: addDays(TODAY, -20) });
  await grantLeaveCredit(admin, { employmentId: empEmployment, workedDate: addDays(TODAY, -20), days: 1, reason: 'Fictional site opening' });
  [{ id: reportRequest }] = await owner.db.insert(schema.leaveRequest)
    .values({ tenantId: b.tenantId, employmentId: empEmployment, leaveTypeId: b.annualLeaveTypeId, startDate: addDays(TODAY, 30), endDate: addDays(TODAY, 30), days: '1.00', reason: 'Fictional family matter' })
    .returning({ id: schema.leaveRequest.id });
}, 240_000);
afterAll(async () => { await closeAll(); });

describe('Leave Request has no replacement credit button, for anyone', () => {
  it('not for an employee who may ask, one who may not, a manager or an HR administrator', async () => {
    for (const [who, ctx] of Object.entries({ emp, consent, protectedByLaw, manager, hr, elsewhere })) {
      const html = await render('/leave', ctx);
      expect(html, who).toContain('leave.myAbsenceTitle');
      expect(html, who).not.toContain('ReplacementLeaveRequestDialog');
      expect(html, who).not.toContain('ReplacementAvailabilityNotice');
    }
  });

  it('has Apply Leave, the balances and Upcoming Leave in that order, and not the list (12fbab87, c7655244)', async () => {
    const wanted = ['RequestLeaveDialog', 'MyLeaveDashboard', 'UpcomingLeave'];
    const all = await parts('/leave', emp);
    expect(all.map((p) => p.name).filter((n) => wanted.includes(n))).toEqual(wanted);
    expect(all.filter((p) => p.name === 'RequestLeaveDialog'), 'exactly one apply button').toHaveLength(1);
    expect(all.find((p) => p.name === 'RequestLeaveDialog')!.props.triggerLabel).toBe('leave.applyLeaveButton');
    expect(all.map((p) => p.name)).not.toContain('OwnListFilter');
    expect(all.map((p) => p.name)).not.toContain('LeaveHistoryCards');
    // The days left on each credit are still in the Replacement Leave balance card, and nowhere else.
    const cards = all.find((p) => p.name === 'MyLeaveDashboard')!.props.cards as { replacement?: { rows: unknown[] } }[];
    expect(cards.flatMap((c) => c.replacement?.rows ?? [])).toEqual([expect.objectContaining({ workedDate: addDays(TODAY, -20), remaining: 1 })]);
  });
});

describe('12fbab87 · the Apply Leave button does not wait for the balances', () => {
  const names = async () => (await parts('/leave', emp)).map((p) => p.name);
  it('is on the heading when the balances read fails, with a line where the cards would be', async () => {
    state.dashboard = 'fail';
    try {
      expect((await names()).filter((n) => n === 'RequestLeaveDialog')).toHaveLength(1);
      expect(await names()).not.toContain('MyLeaveDashboard');
      const html = await render('/leave', emp);
      expect(html).toContain('leave-balance-heading');
      expect(html).toContain('leave.myLeave.dashboardUnavailable');
      expect(html).toContain('leave-approval-status-line');
    } finally { state.dashboard = 'real'; }
  });

  it('is on the heading when there are no balance cards', async () => {
    state.dashboard = 'empty';
    try {
      const all = await parts('/leave', emp);
      expect(all.filter((p) => p.name === 'RequestLeaveDialog')).toHaveLength(1);
      expect(all.find((p) => p.name === 'MyLeaveDashboard')!.props.cards).toEqual([]);
    } finally { state.dashboard = 'real'; }
  });

  it('is absent for a person who qualifies for no leave type; the heading stays', async () => {
    state.noEligible = true;
    try {
      expect(await names()).not.toContain('RequestLeaveDialog');
      expect(await render('/leave', emp)).toContain('leave-balance-heading');
    } finally { state.noEligible = false; }
  });

  it('?apply=1 stays on Leave Request, which draws the one button, even beside a list parameter', async () => {
    state.session = emp;
    expect(await redirectOf('/leave', { apply: '1' })).toBeNull();
    expect(await redirectOf('/leave', { apply: '1', hStatus: 'approved' })).toBeNull();
    expect((await parts('/leave', emp, { apply: '1' })).filter((p) => p.name === 'RequestLeaveDialog')).toHaveLength(1);
  });
});

describe('c7655244 · Approval Status lists the signed-in person’s own applications', () => {
  beforeAll(async () => {
    await owner.db.insert(schema.leaveRequest).values([
      { tenantId: b.tenantId, employmentId: managerEmployment, leaveTypeId: b.annualLeaveTypeId, startDate: addDays(TODAY, 40), endDate: addDays(TODAY, 40), days: '1.00', reason: 'Fictional manager errand' },
      { tenantId: b.tenantId, employmentId: hrEmployment, leaveTypeId: b.annualLeaveTypeId, startDate: addDays(TODAY, 41), endDate: addDays(TODAY, 41), days: '1.00', reason: 'Fictional HR conference' },
    ]);
  });

  it('draws the filters and the list, and neither the apply form nor the balances', async () => {
    const names = (await parts('/leave/approval-status', emp)).map((p) => p.name);
    expect(names.filter((n) => ['OwnListFilter', 'LeaveHistoryCards'].includes(n))).toEqual(['OwnListFilter', 'LeaveHistoryCards']);
    expect(names).not.toContain('RequestLeaveDialog');
    expect(names).not.toContain('MyLeaveDashboard');
  });

  it('opens on every status: the pending application is listed with no status chosen', async () => {
    const cards = (await parts('/leave/approval-status', emp)).find((p) => p.name === 'LeaveHistoryCards')!.props.entries as Record<string, unknown>[];
    expect(cards.length).toBeGreaterThan(0);
    expect(JSON.stringify(cards)).toContain('Fictional family matter');
  });

  it.each([
    ['an employee', () => emp, 'Fictional family matter', ['Fictional manager errand', 'Fictional HR conference']],
    ['a manager', () => manager, 'Fictional manager errand', ['Fictional family matter', 'Fictional HR conference']],
    ['an HR administrator with their own employment', () => hr, 'Fictional HR conference', ['Fictional family matter', 'Fictional manager errand']],
  ] as const)('%s sees their own application and nobody else’s', async (_who, ctx, own, others) => {
    const html = await render('/leave/approval-status', ctx());
    expect(html).toContain(own);
    for (const other of others) expect(html).not.toContain(other);
  });

  it('with no applications at all: "No leave applications found." and the way to My Leave Balance', async () => {
    const html = await render('/leave/approval-status', consent);
    expect(html).toContain('leave.approvalStatus.empty');
    expect(html).toContain('leave-history-empty-balance');
    expect(html).not.toContain('leave-history-empty-clear');
  });

  it('when the filters hide every application: Clear filters, back to the opening view', async () => {
    for (const sp of [{ hStatus: 'rejected' }, { hFrom: addDays(TODAY, 400) }] as Search[]) {
      const html = await render('/leave/approval-status', emp, sp);
      expect(html, JSON.stringify(sp)).toContain('leave-history-empty-clear');
      expect(html, JSON.stringify(sp)).not.toContain('leave-history-empty-balance');
      expect(html, JSON.stringify(sp)).not.toContain('Fictional family matter');
    }
  });
});

describe('Replacement Credit Request offers the form exactly where Leave Request did', () => {
  it('to an employee who may ask, with no agreement needed', async () => {
    const { form, notice } = await offered(emp);
    expect(form).toMatchObject({ requiresFirstScheduleConsent: false, today: TODAY, prefill: null });
    expect(notice).toMatchObject({ allowed: true, requiresFirstScheduleConsent: false }); // the notice draws nothing for this
  });

  it('to one who has to agree first, saying so', async () => {
    const { form, notice } = await offered(consent);
    expect(form).toMatchObject({ requiresFirstScheduleConsent: true });
    expect(notice).toMatchObject({ allowed: true, requiresFirstScheduleConsent: true });
  });

  it('not to one the company may not credit: the reason stands there instead', async () => {
    const { form, notice } = await offered(protectedByLaw);
    expect(form).toBeNull();
    expect(notice).toMatchObject({ allowed: false, reason: 'first_schedule_protected' });
  });

  it('not when the add-on is off: the rows stay readable, with the reason', async () => {
    const { form, notice, table } = await offered(elsewhere);
    expect(form).toBeNull();
    expect(notice).toEqual({ allowed: false, reason: 'module_off' });
    expect((table!.rows as unknown[]).length).toBe(3);
  });

  it('to an HR administrator, for their own work, with the reason where they may not (revision 5, decision D1)', async () => {
    const { form, notice } = await offered(hr);
    expect(form).toMatchObject({ requiresFirstScheduleConsent: false, today: TODAY });
    expect(notice).toMatchObject({ allowed: true });
    expect(await offered(hrWithoutAddOn)).toMatchObject({ form: null, notice: { allowed: false, reason: 'module_off' } });
  });

  it('not when the company has no Replacement Leave type to credit, and the page says that (revision 5)', async () => {
    const isReplacement = and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'REPLACEMENT'));
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date() }).where(isReplacement);
    try {
      const { form, notice, table } = await offered(emp);
      expect(form).toBeNull();
      expect(notice).toEqual({ allowed: false, reason: 'no_leave_type' });
      expect((table!.rows as unknown[]).length).toBe(3);
      // What the service answers comes first: the reason that is about this employee, not the missing type.
      expect((await offered(protectedByLaw)).notice).toMatchObject({ allowed: false, reason: 'first_schedule_protected' });
    } finally {
      await owner.db.update(schema.leaveType).set({ archivedAt: null }).where(isReplacement);
    }
  });
});

describe('what the credit screen hands the browser', () => {
  it('each date worked of a request and the credit HR added, and no figure of what was used or is left', async () => {
    const { table } = await offered(emp);
    const rows = table!.rows as Record<string, unknown>[];
    expect(rows.map((r) => [r.workedDate, r.status, r.source, r.date, r.requestedDays, r.creditedDays])).toEqual([
      [addDays(TODAY, -8), 'pending', 'request', TODAY, 1, null], [addDays(TODAY, -9), 'pending', 'request', TODAY, 1, null], [addDays(TODAY, -20), null, 'hr', TODAY, null, 1]]);
    expect(rows[2]).toMatchObject({ kind: 'credit', reason: 'Fictional site opening' });
    expect(JSON.stringify(table)).not.toMatch(/"(?:used|remaining|usage|available|settled|taken|balance)"/i);
  });

  it('the tabs count and list requests, except All; each tab is an address that keeps the filters', async () => {
    const rows = async (sp: Search) => (((await offered(emp, sp)).table?.rows ?? []) as Record<string, unknown>[]).map((r) => r.workedDate);
    expect(await rows({ status: 'pending' })).toEqual([addDays(TODAY, -8), addDays(TODAY, -9)]);
    expect(await rows({ tab: 'pending' }), 'an address saved before').toEqual([addDays(TODAY, -8), addDays(TODAY, -9)]);
    expect(await rows({ status: 'approved' }), 'an HR credit is not an approval').toEqual([]);
    expect(await rows({ day: 'rest_day', year: addDays(TODAY, -20).slice(0, 4), from: addDays(TODAY, -20), to: addDays(TODAY, -20) })).toEqual([addDays(TODAY, -20)]);
    const html = await render('/leave/credit', emp, { status: 'pending', day: 'rest_day', size: '20', page: '4' });
    expect(html).toContain('/leave/credit?day=rest_day&size=20');
    expect(html).toContain('/leave/credit?day=rest_day&status=approved&size=20');
    expect(html).toContain('/leave/credit/export?day=rest_day&status=pending');
  });

  it('the name and code on the screen are the signed-in person’s, whoever the address names', async () => {
    const [mine] = await owner.db.select({ code: schema.employment.employeeCode }).from(schema.employment).where(eq(schema.employment.id, empEmployment));
    for (const sp of [{}, { employmentId: randomUUID(), employee: 'Mo Manager', personId: manager.personId! }] as Search[]) {
      const { table } = await offered(emp, sp);
      expect(table!.employee).toEqual({ name: 'Ena Employee', code: mine.code });
      expect((table!.rows as unknown[]).length).toBe(3);
    }
  });

  it('a manager and an HR administrator see their own rows only, which is none', async () => {
    for (const who of [manager, hr]) {
      expect((await offered(who)).table).toBeNull();
      const html = await render('/leave/credit', who);
      expect(html).toContain('lch-empty');
      expect(html).not.toContain('Fictional stock count');
      expect(html).not.toContain('Fictional site opening');
    }
  });
});

describe('an application named in the address', () => {
  it('opens for the person who made it, and shows a manager nothing of their report’s', async () => {
    const own = await render('/leave/approval-status', emp, { request: reportRequest });
    expect(own).toContain('Fictional family matter');
    const managers = await render('/leave/approval-status', manager, { request: reportRequest, hStatus: 'all' });
    expect(managers).not.toContain('Fictional family matter');
    expect(managers).not.toContain(reportRequest);
  });

  it('a value no link could have written is no filter, never an error', async () => {
    const html = await render('/leave/approval-status', emp, { hFrom: '2026-02-30', hTo: "x'--", hType: 'x', hStatus: 'gone', hAfter: '1', request: 'x' });
    expect(html).toContain('Fictional family matter');
  });

  it('a link to Leave Request with the application (a notification, a saved address) opens it on Approval Status', async () => {
    state.session = emp;
    const url = await redirectOf('/leave', { request: reportRequest });
    expect(url).toBe(`/leave/approval-status?request=${reportRequest}`);
    const parts_ = await parts('/leave/approval-status', emp, searchOf(url!));
    expect(parts_.find((p) => p.name === 'LeaveHistoryCards')!.props.openEntry, 'the panel opens').toBeTruthy();
    expect(JSON.stringify(parts_.find((p) => p.name === 'LeaveHistoryCards')!.props.openEntry)).toContain('Fictional family matter');
  });
});

describe('retired addresses', () => {
  const type = 'b1b2c3d4-0000-4000-8000-000000000001';
  it.each([
    // c7655244 — the list is on Approval Status; every address that asked for it goes there, its view kept.
    ['/leave/history', {}, '/leave/approval-status'],
    ['/leave/history', { hTab: 'approved', hFrom: '2026-01-01', hTo: '2026-01-31', hType: type }, `/leave/approval-status?hFrom=2026-01-01&hTo=2026-01-31&hStatus=approved&hType=${type}`],
    ['/leave/history', { hTab: 'pending' }, '/leave/approval-status?hStatus=pending'],
    ['/leave/history', { hType: [type, 'x'] }, `/leave/approval-status?hType=${type}`],
    ['/leave/history', { toast: 'cancellationRequested', leaveYear: '2025' }, '/leave/approval-status?toast=cancellationRequested'],
    ['/leave/history', { from: '2026-01-01', to: '2026-01-31', status: 'approved', type: 'x' }, '/leave/approval-status'],
    ['/leave', { hStatus: 'approved', hSort: 'oldest', leaveYear: '2025' }, '/leave/approval-status?hStatus=approved&hSort=oldest'],
    ['/leave', { hTab: 'cancelled', hFrom: '2026-01-01', hTo: '2026-01-31', hType: type }, `/leave/approval-status?hFrom=2026-01-01&hTo=2026-01-31&hStatus=cancelled&hType=${type}`],
    ['/leave', { hStatus: 'all', toast: 'x' }, '/leave/approval-status?toast=x'],
    ['/leave', { hAfter: type }, `/leave/approval-status?hAfter=${type}`],
    ['/leave', { leaveYear: '2025' }, null],
    ['/leave', { from: '2026-01-01', status: 'approved', type }, null],
    ['/leave/credit-details', {}, '/leave/credit'],
    ['/leave/credit-details', { status: 'used', from: '2026-01-01', page: '3' }, '/leave/credit?from=2026-01-01'],
    ['/leave/credit-details', { status: 'expired', year: '2025' }, '/leave/credit?year=2025'],
  ] as [string, Search, string | null][])('%s %j opens %s', async (page, sp, target) => {
    state.session = emp;
    expect(await redirectOf(page, sp)).toBe(target);
    if (target == null) return; // the page itself renders
    // One hop: the page it opens renders.
    state.session = emp;
    const to = new URL(target, 'https://x.test');
    expect(await redirectOf(to.pathname, searchOf(target))).toBeNull();
  });

  it('a chat card that opened the form on Leave Request opens it, filled in, on the credit screen', async () => {
    state.session = emp;
    const day = addDays(TODAY, -3);
    const url = await redirectOf('/leave', { credit: '1', creditDate: day, creditStart: '09:00', creditEnd: '13:00', hStatus: 'all', error: 'x' });
    expect(url).toBe(`/leave/credit?credit=1&creditDate=${day}&creditStart=09%3A00&creditEnd=13%3A00`);
    expect((await offered(emp, searchOf(url!))).form).toMatchObject({ prefill: { workedDate: day, claimStart: '09:00', claimEnd: '13:00' } });
  });
});
