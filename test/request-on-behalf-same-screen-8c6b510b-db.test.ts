/**
 * Board 8c6b510b, Request on Behalf — the page for a chosen employee IS that employee's own Leave Request screen.
 *
 * Both pages are rendered over one database: Leave Request for the employee, Request on Behalf for somebody who may apply for
 * them. What each hands its balance cards, its Apply Leave form and its Upcoming Leave must be the same, for this leave year and
 * the last. Then what is said about the employee instead of "my" and "you", a balance HR hides, a caller without an employee
 * record, a caller who may apply but not read leave, that nothing of the caller's own is read or shown, that a missing or
 * forbidden employee is not found, and what the page costs with 200 applications. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { isValidElement } from 'react';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave/on-behalf/request' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    // A sentence with a link: its words, then the link itself.
    const rich = (key: string, values: Record<string, unknown> = {}) => {
      const { link, ...said } = values;
      return [t(key, said), typeof link === 'function' ? link(String(said.screen ?? '')) : null];
    };
    return Object.assign(t, { rich, markup: t, raw: (key: string) => key, has: () => true });
  };
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
    getFormatter: async () => ({ dateTime: (v: Date) => new Date(v).toISOString(), number: (v: number) => String(v), list: (v: string[]) => v.join(', ') }),
  };
});
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));
// bcf3c0ce took the switches away, so today every line is visible. The stored choice is honoured here, as it was before.
const essViewAsked = vi.hoisted(() => ({ hidden: 0 }));
vi.mock('../core/ess-view', async (importOriginal) => {
  const real = await importOriginal<typeof import('../core/ess-view')>();
  return {
    ...real,
    resolveEssView: (stored?: Record<string, boolean> | null) => {
      if (stored?.available !== false) return real.resolveEssView(stored);
      essViewAsked.hidden += 1;
      return { ...real.resolveEssView(stored), available: false };
    },
  };
});

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { updateLeaveType } from '../core/admin';
import { createEligibilityRule, createEntitlementTemplate } from '../core/entitlement-template';
import { hireEmployee, setReportingLine } from '../core/org';
import { setCompensation } from '../core/comp';
import { setRestDay } from '../core/roster';
import { grantLeaveCredit, setToilPolicy } from '../core/toil';
import { decideLeave, requestLeave } from '../core/leave';
import LeavePage from '../app/leave/page';
import RequestOnBehalfPage from '../app/leave/on-behalf/request/page';
import { leaveApplySummaryAction, previewLeaveApprovalFlowAction, previewLeaveDeductionAction } from '../app/leave/actions';
import { previewLeaveOnBehalfApprovalFlowAction, requestLeaveOnBehalfAction } from '../app/leave/on-behalf/actions';
import { addDays } from './helpers/leave-booking-frame';
import { observeStatements } from './helpers/statement-observer';
import { closeAll, entitledCtx, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

/** The clock stands on a day early in a leave year, so nothing here depends on the real date. */
const TODAY = '2026-02-16';
type Person = { employmentId: string; personId: string; name: string; code: string; ctx: SessionContext };
type Role = 'employee' | 'manager' | 'hr_admin' | 'payroll_partner';
let b: Base, admin: SessionContext, companyB: string, deptB: string;
let aina: Person, bala: Person, busy: Person, boss: Person, hana: Person, outsider: Person;
let unlinkedHr: SessionContext, companyHr: SessionContext, partner: SessionContext;
const types: Record<string, string> = {};
let familyReason: string;
/** Figures and names that belong to the caller alone: none may appear on the page of the chosen employee. */
const CALLERS_OWN = { name: 'Hana Holder', days: 37.25 };

async function login(personId: string | null, role: Role, companyId: string | null = null): Promise<SessionContext> {
  const [user] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: user!.id, companyId, role });
  return { tenantId: b.tenantId, userId: user!.id, personId, roles: [role], grants: [{ role, companyId }], entitlements: admin.entitlements } as SessionContext;
}
async function hire(name: string, role: Role, place = { companyId: b.companyId, departmentId: b.deptA }): Promise<Person> {
  const e = await hireEmployee(admin, { person: { fullName: name, primaryEmail: `rob_${randomUUID().slice(0, 8)}@t.local` }, ...place, employmentType: 'full_time', hiredOn: '2024-01-01' });
  await setCompensation(admin, { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  const code = `ROB${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`;
  await owner.db.update(schema.employment).set({ employeeCode: code }).where(eq(schema.employment.id, e.employmentId));
  return { ...e, name, code, ctx: await login(e.personId, role) };
}
async function leaveType(key: string, name: string, values: Partial<typeof schema.leaveType.$inferInsert> = {}) {
  const [row] = await owner.db.insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: `T_${key.toUpperCase()}`, name, paid: true, counting: 'calendar_days', allowNegativeBalance: false, ...values }).returning({ id: schema.leaveType.id });
  types[key] = row!.id;
}
const grant = (who: Person, key: string, days: number, effectiveOn = '2025-01-01') => owner.db.insert(schema.leaveLedger)
  .values({ tenantId: b.tenantId, employmentId: who.employmentId, leaveTypeId: types[key]!, entryType: 'accrual', days: days.toFixed(2), effectiveOn });
const apply = (who: Person, key: string, startDate: string, days: number) =>
  requestLeave(who.ctx, { employmentId: who.employmentId, leaveTypeId: types[key]!, startDate, endDate: addDays(startDate, days - 1), today: TODAY });

// ── What a page hands its parts ─────────────────────────────────────────────────────────────────────────────────────
type Part = { name: string; props: Record<string, unknown> };
type Page = { parts: Part[]; text: string };
const AsyncFunction = (async () => {}).constructor;
async function collect(node: unknown, parts: Part[], said: string[]): Promise<void> {
  if (node == null || typeof node === 'boolean' || typeof node === 'function') return;
  if (typeof node === 'string' || typeof node === 'number') { said.push(String(node)); return; }
  if (node instanceof Date) { said.push(node.toISOString()); return; }
  if (Array.isArray(node)) { for (const child of node) await collect(child, parts, said); return; }
  if (typeof (node as { then?: unknown }).then === 'function') return collect(await (node as Promise<unknown>), parts, said);
  if (!isValidElement(node)) { for (const [key, value] of Object.entries(node as object)) { said.push(key); await collect(value, parts, said); } return; }
  const { type, props } = node as { type: unknown; props: Record<string, unknown> };
  parts.push({ name: typeof type === 'function' ? type.name : String(type), props });
  if (typeof type === 'function') {
    if (type instanceof AsyncFunction) return collect(await (type as (p: unknown) => Promise<unknown>)(props), parts, said);
    let drawn: unknown, leaf = false;
    try { drawn = (type as (p: unknown) => unknown)(props); } catch { leaf = true; }
    if (!leaf) return collect(drawn, parts, said);
  }
  for (const value of Object.values(props)) await collect(value, parts, said);
}
async function draw(tree: Promise<unknown>): Promise<Page> {
  const parts: Part[] = [], said: string[] = [];
  await collect(await tree, parts, said);
  return { parts, text: said.join('\n') };
}
const ownPage = (who: Person, sp: Record<string, string> = {}) => { state.session = who.ctx; return draw(LeavePage({ searchParams: Promise.resolve(sp) as never })); };
const onBehalfPage = (caller: SessionContext, employee: string | string[], sp: Record<string, string> = {}) => {
  state.session = caller;
  return draw(RequestOnBehalfPage({ searchParams: Promise.resolve({ employee, ...sp }) }));
};
const partOf = (page: Page, name: string) => {
  const found = page.parts.filter((part) => part.name === name);
  expect(found, `one ${name}`).toHaveLength(1);
  return found[0]!.props;
};
type Offered = { id: string; label: string; offer: { kind: string; days?: number } | null; groupName: string | null };
/** The three parts of the screen, as the browser gets them. */
function screenOf(page: Page) {
  const dashboard = partOf(page, 'MyLeaveDashboard'), form = partOf(page, 'RequestLeaveDialog'), upcoming = partOf(page, 'UpcomingLeave');
  return {
    cards: dashboard.cards as { leaveTypeId: string; leaveType: string; canApplyFor: number | null; taken: number; pending: number }[],
    sharedGroups: dashboard.sharedGroups as unknown[],
    years: (page.parts.find((part) => part.name === 'select' && part.props.name === 'leaveYear')!.props.children as { props: { value: string } }[]).map((option) => option.props.value),
    types: form.types as Offered[],
    replacementCredits: form.replacementCredits as { credits: { workedDate: string; remaining: number }[]; waitingDays: number } | null,
    reasons: form.reasons as unknown[],
    rows: upcoming.rows as { leaveType: string; startDate: string; endDate: string; days: number; statusKey: string }[],
  };
}
const offerOf = (types_: Offered[], key: string) => types_.find((type) => type.id === types[key])!.offer;

beforeAll(async () => {
  vi.useFakeTimers({ now: new Date(`${TODAY}T02:00:00Z`), toFake: ['Date'] });
  await migrateTestDb(); await resetDb(); b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  admin = await entitledCtx(b);
  await setToilPolicy(admin, { companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'lapse', allowFirstScheduleEligible: true, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true } as never);
  const seeded = await owner.db.select({ id: schema.leaveType.id, code: schema.leaveType.code }).from(schema.leaveType).where(eq(schema.leaveType.tenantId, b.tenantId));
  types.replacement = seeded.find((type) => type.code === 'REPLACEMENT')!.id;
  types.annual = b.annualLeaveTypeId;
  await owner.db.update(schema.leaveType).set({ counting: 'calendar_days', allowNegativeBalance: false }).where(eq(schema.leaveType.tenantId, b.tenantId));
  await leaveType('birthday', 'Birthday Leave');
  await leaveType('family', 'Family Leave');
  await leaveType('concealed', 'Concealed Leave', { essViewConfig: { available: false } as never });
  await leaveType('women', 'Maternity Leave', { eligibility: { gender: ['female'] } as never });
  const [reason] = await owner.db.insert(schema.leaveReason).values({ tenantId: b.tenantId, name: 'Family matter' } as never).returning({ id: schema.leaveReason.id });
  familyReason = reason!.id;
  const [group] = await owner.db.insert(schema.leaveSharedGroup).values({ tenantId: b.tenantId, name: 'Home days', totalLimitDays: '8.00', essPlacement: 'primary' }).returning({ id: schema.leaveSharedGroup.id });
  await owner.db.insert(schema.leaveSharedGroupMember).values(['birthday', 'family'].map((key) => ({ tenantId: b.tenantId, groupId: group!.id, leaveTypeId: types[key]! })));
  [{ id: companyB }] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Orchid Sdn Bhd' }).returning({ id: schema.company.id });
  [{ id: deptB }] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: companyB, name: 'Fictional Orchid Ops' }).returning({ id: schema.department.id });

  aina = await hire('Aina Applicant', 'employee');
  bala = await hire('Bala Blank', 'employee');
  busy = await hire('Busu Busy', 'employee');
  boss = await hire('Dev Director', 'manager');
  hana = await hire(CALLERS_OWN.name, 'hr_admin');
  outsider = await hire('Olga Orchid', 'employee', { companyId: companyB, departmentId: deptB });
  unlinkedHr = await login(null, 'hr_admin');
  companyHr = await login(null, 'hr_admin', companyB);
  partner = await login(null, 'payroll_partner');
  for (const who of [aina, busy]) await setReportingLine(admin, { subordinateEmploymentId: who.employmentId, managerEmploymentId: boss.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });

  // Aina: days of several types, one of last year's, two credits and one waiting, leave approved and leave waiting.
  await grant(aina, 'annual', 14, '2025-01-01'); await grant(aina, 'annual', 16, '2026-01-01');
  await grant(aina, 'birthday', 5); await grant(aina, 'family', 3); await grant(aina, 'concealed', 41);
  for (const daysAgo of [30, 10]) {
    const workedDate = addDays(TODAY, -daysAgo);
    await setRestDay(admin, { employmentId: aina.employmentId, shiftDate: workedDate });
    await grantLeaveCredit(admin, { employmentId: aina.employmentId, workedDate, days: 1, reason: 'Fictional stock count' });
  }
  await owner.db.insert(schema.replacementLeaveRequest).values({ tenantId: b.tenantId, employmentId: aina.employmentId, unit: 'day', totalDays: '1.00', submittedOn: TODAY, status: 'pending' } as never);
  const booked = await apply(aina, 'annual', '2026-03-02', 2);
  // Her manager, then HR.
  for (const approver of [boss.ctx, admin]) await decideLeave(approver, { leaveRequestId: booked.leaveRequestId, decision: 'approved' });
  await apply(aina, 'birthday', '2026-04-06', 1);

  // Hana, who applies for others, has leave of her own: days nobody else has, an application of her own, and one that waits for her.
  await grant(hana, 'birthday', CALLERS_OWN.days);
  await apply(hana, 'birthday', '2026-05-11', 3);
  await grant(boss, 'family', CALLERS_OWN.days);
  await apply(boss, 'family', '2026-05-18', 2);
}, 300_000);
const measured: Record<string, unknown> = {};
afterAll(async () => { console.log('REQUEST_ON_BEHALF_8C6B510B_BUDGET ' + JSON.stringify(measured)); vi.useRealTimers(); await closeAll(); });

describe('8c6b510b: the page of a chosen employee is their own Leave Request screen', () => {
  it('has the same balance cards, leave types, days beside them, credits, reasons and upcoming leave', async () => {
    const own = screenOf(await ownPage(aina)), seen = screenOf(await onBehalfPage(hana.ctx, aina.employmentId));
    // Something of every kind is there to be compared.
    expect(own.cards.find((card) => card.leaveTypeId === types.annual)).toMatchObject({ taken: 2, pending: 0 });
    expect(own.cards.length).toBeGreaterThanOrEqual(4);
    expect(own.sharedGroups).toHaveLength(1);
    expect(offerOf(own.types, 'birthday')).toEqual({ kind: 'days', days: 4 });
    expect(own.types.find((type) => type.id === types.birthday)!.groupName).toBe('Home days');
    expect(own.replacementCredits!.credits.map((credit) => credit.remaining)).toEqual([1, 1]);
    expect(own.replacementCredits!.waitingDays).toBe(1);
    expect(own.reasons).toHaveLength(1);
    expect(own.rows.map((row) => [row.startDate, row.endDate, row.days, row.statusKey])).toEqual([['2026-03-02', '2026-03-03', 2, 'approved'], ['2026-04-06', '2026-04-06', 1, 'pending']]);
    expect(seen).toEqual(own);
    // Only what this employee can apply for: a type for others is not offered and has no card.
    expect(seen.types.map((type) => type.id)).not.toContain(types.women);
    expect(seen.cards.map((card) => card.leaveTypeId)).not.toContain(types.women);
  });

  it('shows the leave year that was chosen, and keeps the employee when another is', async () => {
    const own = await ownPage(aina, { leaveYear: '2025' }), page = await onBehalfPage(hana.ctx, aina.employmentId, { leaveYear: '2025' });
    const last = screenOf(page), now = screenOf(await onBehalfPage(hana.ctx, aina.employmentId));
    expect(last).toEqual(screenOf(own));
    expect(last.years).toEqual(expect.arrayContaining(['2025', '2026']));
    expect(last.cards.find((card) => card.leaveTypeId === types.annual)).not.toEqual(now.cards.find((card) => card.leaveTypeId === types.annual));
    const form = page.parts.find((part) => part.name === 'form' && part.props.method === 'GET')!.props;
    expect(form.action).toBe('/leave/on-behalf/request');
    expect(page.parts.filter((part) => part.name === 'input').map((part) => part.props)).toContainEqual({ type: 'hidden', name: 'employee', value: aina.employmentId });
  });

  it('is the same for a caller without an employee record, and for a manager who holds the permission', async () => {
    const own = screenOf(await ownPage(aina));
    expect(screenOf(await onBehalfPage(unlinkedHr, aina.employmentId))).toEqual(own);
    state.session = boss.ctx;
    expect((await draw(RequestOnBehalfPage({ searchParams: Promise.resolve({ employee: aina.employmentId }) }))).text).toContain('leaveOnBehalf.noPermission');
    const [held] = await owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: b.tenantId, permissionKey: 'leave.apply_on_behalf', role: 'manager', allowed: true }).returning({ id: schema.payrollPermissionGrant.id });
    try {
      const page = await onBehalfPage(boss.ctx, aina.employmentId);
      expect(screenOf(page)).toEqual(own);
      // Application Status is HR's screen: a manager is not sent there.
      expect(page.text).not.toContain('leaveOnBehalf.statusLine');
    } finally {
      await owner.db.delete(schema.payrollPermissionGrant).where(eq(schema.payrollPermissionGrant.id, held!.id));
    }
  });

  it('is there for an employee without any balance', async () => {
    const own = screenOf(await ownPage(bala)), page = await onBehalfPage(hana.ctx, bala.employmentId), seen = screenOf(page);
    expect(seen).toEqual(own);
    expect(seen.rows).toEqual([]);
    expect(offerOf(seen.types, 'birthday')).toEqual({ kind: 'none', days: 0 });
    expect(partOf(page, 'UpcomingLeave').emptyText).toBe('leaveOnBehalf.noUpcoming{"name":"Bala Blank"}');
  });

  it('hides the days beside a type whose balance HR hides from the employee', async () => {
    const before = essViewAsked.hidden;
    const page = await onBehalfPage(hana.ctx, aina.employmentId), seen = screenOf(page);
    expect(essViewAsked.hidden).toBeGreaterThan(before);
    expect(seen.types.find((type) => type.id === types.concealed), 'the type itself is offered').toBeTruthy();
    expect(offerOf(seen.types, 'concealed')).toMatchObject({ kind: 'hidden' });
    expect(JSON.stringify(offerOf(seen.types, 'concealed') ?? null)).not.toContain('41');
  });
});

describe('8c6b510b: what the page says, and where its links go', () => {
  it('names the employee where their own page says "my" and "you"', async () => {
    const page = await onBehalfPage(hana.ctx, aina.employmentId), named = '{"name":"Aina Applicant"}';
    expect(page.text).toContain(`leaveOnBehalf.balanceTitle${named}`);
    expect(page.text).not.toContain('leave.myLeave.dashboardTitle');
    expect(partOf(page, 'MyLeaveDashboard').emptyText).toBe(`leaveOnBehalf.noBalances${named}`);
    expect(partOf(page, 'RequestLeaveDialog')).toMatchObject({ forEmployee: 'Aina Applicant', path: '/leave/on-behalf/request', ownEmploymentId: aina.employmentId });
    expect(partOf(page, 'RequestLeaveDialog').employeeOptions).toBeUndefined();
    expect(partOf(page, 'UpcomingLeave').headings).toBe(true);
    // The employee's own page says nothing new, and offers no other name.
    const own = await ownPage(aina);
    expect(partOf(own, 'RequestLeaveDialog').forEmployee).toBeUndefined();
    expect(partOf(own, 'UpcomingLeave')).toMatchObject({ headings: false });
    expect(own.text).not.toContain('leaveOnBehalf.');
  });

  it('opens "Why?" about the employee, on this page, without the Assistant', async () => {
    const closed = await onBehalfPage(hana.ctx, aina.employmentId, { leaveYear: '2026' });
    const links = (partOf(closed, 'MyLeaveDashboard').why as { links: Record<string, { href: string; label: string }> }).links;
    const link = links[types.annual!]!, address = new URL(link.href, 'https://hr.example');
    expect(address.pathname).toBe('/leave/on-behalf/request');
    expect(Object.fromEntries(address.searchParams)).toEqual({ leaveYear: '2026', employee: aina.employmentId, why: `leave:${types.annual}` });
    expect(link.label).toContain('leaveOnBehalf.why.linkLabel');
    const open = await onBehalfPage(hana.ctx, aina.employmentId, { why: `leave:${types.annual}` });
    expect(open.text).toContain('leaveOnBehalf.why.title');
    expect(open.text).toContain('"name":"Aina Applicant"');
    const panel = open.parts.find((part) => part.name === 'WhyPanel')!.props;
    expect(panel.ask).toBeNull();
    // Their own page still says "your" and offers the Assistant as before.
    const own = await ownPage(aina, { why: `leave:${types.annual}` });
    expect(own.text).not.toContain('leaveOnBehalf.why.title');
    expect(own.text).toMatch(/leave\.title\{/);
  });

  it('leads HR to that employee in Application Status, and never to the caller’s own list', async () => {
    const page = await onBehalfPage(hana.ctx, aina.employmentId);
    const hrefs = page.parts.map((part) => part.props.href).filter((href): href is string => typeof href === 'string');
    const [status] = hrefs.filter((href) => href.startsWith('/leave/application-status'));
    expect(Object.fromEntries(new URL(status!, 'https://hr.example').searchParams)).toEqual({ q: aina.code, company: b.companyId });
    for (const own of ['/leave', '/leave/approval-status', '/leave/credit']) expect(hrefs, own).not.toContain(own);
    expect(page.text).not.toContain('leave.approvalStatus.leaveRequestLine');
  });
});

describe('8c6b510b: nothing of the caller’s own, and nobody the caller may not apply for', () => {
  it('neither shows nor reads the caller’s own leave', async () => {
    // The caller has leave of their own to fall back to.
    const theirs = await ownPage(hana);
    expect(theirs.text).toMatch(/\b3[47]\.25\b/);
    expect(screenOf(theirs).rows).toHaveLength(1);
    let page!: Page;
    const seen = await observeStatements(async () => { page = await onBehalfPage(hana.ctx, aina.employmentId); });
    for (const own of [hana.employmentId, hana.name, hana.code, '37.25', '34.25', '2026-05-11', '2026-05-18']) expect(page.text, own).not.toContain(own);
    const reads = seen.statements.filter((statement) => JSON.stringify(statement.params).includes(aina.employmentId));
    expect(reads.length).toBeGreaterThan(10);
    expect(seen.statements.filter((statement) => JSON.stringify(statement.params).includes(hana.employmentId)).map((statement) => statement.sql.slice(0, 120))).toEqual([]);
  });

  it('does not find an employee who is missing, forbidden, gone or the caller, and reads no leave for it', async () => {
    const gone = await hire('Gil Gone', 'employee');
    await owner.db.update(schema.employment).set({ terminatedOn: '2026-01-31' }).where(eq(schema.employment.id, gone.employmentId));
    const cases: [string, SessionContext, string | string[]][] = [
      ['nobody', hana.ctx, randomUUID()], ['not an id', hana.ctx, 'aina'], ['two at once', hana.ctx, [aina.employmentId, bala.employmentId]],
      ['the caller', hana.ctx, hana.employmentId], ['somebody who left', hana.ctx, gone.employmentId], ['another company’s', companyHr, aina.employmentId],
    ];
    for (const [name, caller, employee] of cases) {
      const seen = await observeStatements(() => onBehalfPage(caller, employee).then(() => 'drawn', (error: { digest?: string }) => error.digest ?? String(error)));
      expect(seen.result, name).toContain('404');
      expect(seen.statements.filter((statement) => /leave_ledger|leave_request|leave_type/.test(statement.sql)), name).toEqual([]);
    }
    // The same caller finds the employee of the company they are HR for.
    expect((await onBehalfPage(companyHr, outsider.employmentId)).text).toContain('leaveOnBehalf.balanceTitle{"name":"Olga Orchid"}');
  });

  it('shows no figure to a caller who may apply for the employee but not read their leave', async () => {
    const [held] = await owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: b.tenantId, permissionKey: 'leave.apply_on_behalf', role: 'payroll_partner', allowed: true }).returning({ id: schema.payrollPermissionGrant.id });
    try {
      let page!: Page;
      const seen = await observeStatements(async () => { page = await onBehalfPage(partner, aina.employmentId); });
      expect(page.text).toContain('leaveOnBehalf.balanceNotVisible{"name":"Aina Applicant"}');
      for (const part of ['MyLeaveDashboard', 'UpcomingLeave']) expect(page.parts.map((p) => p.name), part).not.toContain(part);
      const form = partOf(page, 'RequestLeaveDialog');
      expect((form.types as Offered[]).length).toBeGreaterThan(0);
      expect((form.types as Offered[]).filter((type) => type.offer != null), 'a zero nobody measured').toEqual([]);
      expect(form.replacementCredits).toBeNull();
      expect(seen.statements.filter((statement) => /leave_ledger|leave_request\b|toil_accrual/.test(statement.sql))).toEqual([]);
      expect(seen.statements.filter((statement) => /jsonb_build_object\(\s*'types'/.test(statement.sql)), 'the read of the employee’s leave is not sent').toEqual([]);
      // What such a caller can file: nothing, as before this page showed balances.
      const count = async () => (await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, aina.employmentId))).length;
      const before = await count(), form2 = new FormData();
      for (const [key, value] of Object.entries({ employmentId: aina.employmentId, leaveTypeId: types.birthday!, startDate: '2026-06-01', endDate: '2026-06-01', durationType: 'full_day' })) form2.set(key, value);
      const answer = await requestLeaveOnBehalfAction(form2, true).then((result) => result, (error: Error) => ({ error: `thrown: ${error.message}` }));
      console.log('REQUEST_ON_BEHALF_8C6B510B_PARTNER ' + JSON.stringify(answer));
      expect(answer.error).toBeTruthy();
      expect(await count()).toBe(before);
    } finally {
      await owner.db.delete(schema.payrollPermissionGrant).where(eq(schema.payrollPermissionGrant.id, held!.id));
    }
  });
});

describe('8c6b510b: what the page costs', () => {
  const cost = async (name: string, run: () => Promise<Page>) => {
    await run(); // the first render of a process prepares statements and caches; the second is what a visit costs
    const seen = await observeStatements(run);
    const text = seen.statements.map((statement) => statement.sql);
    expect(text.filter((s) => /^\s*(insert|update|delete)\b/i.test(s)), `${name}: a page load writes nothing`).toEqual([]);
    expect(text.filter((s) => /pg_advisory_xact_lock\(|pg_advisory_lock\(/i.test(s)), `${name}: no exclusive lock`).toEqual([]);
    const row = { transactions: seen.transactions, statements: seen.statements.length };
    measured[name] = { ...row, ms: Math.round(seen.ms) };
    return { ...row, text, page: seen.result };
  };

  it('no more than the employee’s own page, and the same for more applications, credits and employees', async () => {
    const day = (i: number) => addDays('2026-03-01', i);
    await owner.db.insert(schema.leaveRequest).values(Array.from({ length: 200 }, (_, i) => ({ tenantId: b.tenantId, employmentId: busy.employmentId, leaveTypeId: types.birthday!, startDate: day(i), endDate: day(i), days: '1.00', status: 'pending' as const })));
    await owner.db.insert(schema.toilAccrual).values(Array.from({ length: 50 }, (_, i) => ({ tenantId: b.tenantId, employmentId: busy.employmentId, workedDate: addDays(TODAY, -i - 1), otMinutes: 480, daysCredited: '1.00',
      accrualBasis: 'hours_worked' as const, dayType: 'rest_day' as const, source: 'hr_manual_grant' as const, approvedOn: new Date(), expiresOn: addDays(TODAY, 60) })));
    const both = async (label: string, who: Person) => {
      const own = await cost(`own page, ${label}`, () => ownPage(who)), seen = await cost(`on behalf, ${label}`, () => onBehalfPage(hana.ctx, who.employmentId));
      expect(screenOf(seen.page), label).toEqual(screenOf(own.page));
      expect(seen.transactions, `${label}: transactions`).toBeLessThanOrEqual(own.transactions);
      expect(seen.statements, `${label}: statements`).toBeLessThanOrEqual(own.statements);
      return { ...seen, own, screen: screenOf(seen.page) };
    };
    const few = await both('a few', aina), many = await both('200 applications', busy);
    expect(many.screen.rows).toHaveLength(50);
    expect(many.screen.replacementCredits!.credits).toHaveLength(50);
    expect(many.statements, 'no read per application or credit').toBeLessThanOrEqual(few.statements);
    expect(many.transactions).toBeLessThanOrEqual(few.transactions);

    for (let i = 0; i < 5; i++) await hire(`Colleague ${i + 1}`, 'employee');
    const staffed = await both('5 more employees', busy);
    expect(staffed.statements, 'no read per employee').toBe(many.statements);
    expect(staffed.transactions).toBe(many.transactions);

    // Why no entitlement table reaches the employee is read for all their leave types together: the first such type costs the
    // statements printed here, and no other costs any.
    const table = async (key: string, name: string, ...rules: Parameters<typeof createEligibilityRule>[1]['criteria'][]) => {
      const { lineageId } = await createEntitlementTemplate(admin, { leaveTypeId: types[key]!, name, serviceBands: [{ fromYears: 0, toYears: null, days: 7 }], validFrom: '2020-01-01' });
      for (const [i, criteria] of rules.entries()) await createEligibilityRule(admin, { name: `${name}, rule ${i + 1}`, templateLineageId: lineageId, criteria, validFrom: '2020-01-01' });
    };
    await leaveType('unreached', 'Fictional Leave 0');
    await table('unreached', 'Fictional table 0', { employmentTypes: ['contract'] });
    const some = await both('a leave type whose table does not reach them', busy);
    const same = (page: typeof some, label: string) =>
      expect([page.transactions, page.statements, page.own.transactions, page.own.statements], label).toEqual([some.transactions, some.statements, some.own.transactions, some.own.statements]);

    const more = Array.from({ length: 30 }, (_, i) => `more${i}`);
    for (const [i, key] of more.entries()) { await leaveType(key, `Fictional Leave ${i + 1}`); await grant(busy, key, i + 1); }
    const wide = await both('30 more leave types', busy);
    expect(wide.screen.cards.length).toBe(some.screen.cards.length + 30);
    expect(offerOf(wide.screen.types, 'more29')).toEqual({ kind: 'days', days: 30 });
    same(wide, 'no read per leave type');
    // The same thirty with tables that do not reach the employee: one rule on twenty of them, two tables and three rules on ten.
    for (const [i, key] of more.entries()) {
      await table(key, `Fictional table ${i + 1}`, i % 2 ? { employmentTypes: ['contract'] } : { companyIds: [companyB] });
      if (i >= 20) await table(key, `Fictional second table ${i + 1}`, { employmentTypes: ['full_time'], departmentIds: [deptB] }, { hiredFrom: '2025-01-01' });
    }
    const unreached = await both('30 more leave types whose tables do not reach them', busy);
    expect(unreached.screen.cards.length).toBe(wide.screen.cards.length);
    same(unreached, 'no read per table or rule');
    // Who may be applied for is asked once: one transaction reads the permission, however the page goes on.
    expect(unreached.text.filter((sql) => /payroll_permission_grant/.test(sql))).toHaveLength(1);
  }, 300_000);

  it('reads no leave record before an employee is chosen', async () => {
    state.session = hana.ctx;
    const picker = await cost('nobody chosen', () => draw(RequestOnBehalfPage({ searchParams: Promise.resolve({}) })));
    expect(picker.page.text).toContain(aina.name);
    expect(picker.text.filter((sql) => /leave_ledger|leave_request|leave_type|toil_accrual/.test(sql))).toEqual([]);
  });
});

describe('8c6b510b: too little notice is Emergency Leave here too (559b2b0e)', () => {
  it('the form knows and is told what the employee’s own is, and what is filed is Emergency Leave', async () => {
    const nora = await hire('Nora Notice', 'employee');
    await setReportingLine(admin, { subordinateEmploymentId: nora.employmentId, managerEmploymentId: boss.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
    await grant(nora, 'annual', 12, '2026-01-01');
    await leaveType('emergency', 'Emergency Leave', { code: 'EMERGENCY', role: 'emergency', balanceSourceTypeId: types.annual });
    await updateLeaveType(admin, { id: types.annual!, name: 'Annual Leave', minAdvanceDays: 5, minAdvanceDayType: 'calendar_days', offerEmergencyLeave: true });

    type WithNotice = Offered & { shortNotice?: { days: number; workingDays: boolean; to: { id: string; label: string } | null } };
    const own = screenOf(await ownPage(nora)), page = await onBehalfPage(hana.ctx, nora.employmentId), seen = screenOf(page);
    expect(seen).toEqual(own);
    expect((seen.types as WithNotice[]).find((type) => type.id === types.annual)!.shortNotice).toMatchObject({ days: 5, workingDays: false, to: { id: types.emergency, label: 'Emergency Leave', takesFrom: { id: types.annual } } });

    // What the open form asks the server, by the employee and by HR for them: the same answers.
    const late = { leaveTypeId: types.annual!, startDate: '2026-02-18', endDate: '2026-02-18', durationType: 'full_day' as const };
    const asked = async (caller: SessionContext, flow: typeof previewLeaveApprovalFlowAction) => {
      state.session = caller;
      return { days: await previewLeaveDeductionAction({ employmentId: nora.employmentId, ...late }), flow: await flow({ employmentId: nora.employmentId, ...late, days: 1 }),
        balance: await leaveApplySummaryAction({ employmentId: nora.employmentId, leaveTypeId: types.emergency! }) };
    };
    const theirs = await asked(nora.ctx, previewLeaveApprovalFlowAction), onBehalf = await asked(hana.ctx, previewLeaveOnBehalfApprovalFlowAction);
    expect(theirs.days!.overrides).toEqual([expect.objectContaining({ action: 'convert_to_emergency', toTypeName: 'Emergency Leave', daysInAdvance: 2, minAdvanceDays: 5, needsConsent: false })]);
    expect(theirs.balance).toMatchObject({ available: 12 });
    expect(theirs.flow).toBeTruthy();
    expect(onBehalf).toEqual(theirs);

    // Filed for the employee: Emergency Leave, with the person who sent it, and without a question.
    const form = new FormData();
    for (const [key, value] of Object.entries({ employmentId: nora.employmentId, ...late, leaveReasonId: familyReason })) form.set(key, value);
    expect((await requestLeaveOnBehalfAction(form, true)).error).toBeUndefined();
    const filed = await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, nora.employmentId));
    expect(filed.map((row) => [row.leaveTypeId, row.startDate, row.status, row.submittedByUserId])).toEqual([[types.emergency, '2026-02-18', 'pending', hana.ctx.userId]]);
    expect(await latestEventPayload(b.tenantId, filed[0]!.id, 'leave-request.submitted')).toMatchObject({ convertedBy: 'rule', convertedFromLeaveTypeId: types.annual, daysInAdvance: 2, minAdvanceDays: 5, submittedOnBehalf: true });
    // The page then shows it as the employee's own page does.
    const after = screenOf(await onBehalfPage(hana.ctx, nora.employmentId));
    expect(after).toEqual(screenOf(await ownPage(nora)));
    expect(after.rows.map((row) => [row.leaveType, row.startDate, row.statusKey])).toEqual([['Emergency Leave', '2026-02-18', 'pending']]);
  });
});
