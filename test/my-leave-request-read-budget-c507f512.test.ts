/**
 * c507f512 — read budgets of the employee's own leave screens on the fictional group of 71 companies and 1,000
 * employments: Leave Request (/leave) with the application history on it, Replacement Credit Request (/leave/credit),
 * and the two retired addresses, which read nothing.
 *
 * What it proves, besides the recorded ceilings (BUDGETS, first measured on CI; they only go down):
 *  - the history costs the same reads for one application as for sixty: 20 rows a page, each fact read once as a set;
 *  - a line manager with forty reports who hold 200 applications pays no more than an employee with none;
 *  - no page writes or takes the exclusive access lock.
 * Each measurement is printed as `LEAVE_REQUEST_BUDGET {json}`. All names are invented. */
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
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
  return { ...(await importOriginal<typeof import('next/navigation')>()), redirect: vi.fn(go), permanentRedirect: vi.fn(go) };
});
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { setReportingLine } from '../core/org';
import LeavePage from '../app/leave/page';
import CreditPage from '../app/leave/credit/page';
import HistoryPage from '../app/leave/history/page';
import CreditDetailsPage from '../app/leave/credit-details/page';
import { buildScaleFixture } from './helpers/ai-centre-scale-fixture';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { observeStatements } from './helpers/statement-observer';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

/** Ceilings for one whole page, its streamed list included. Measured on CI on 23 December 2026: Leave Request 21
 *  transactions and 78 statements with sixty applications (19 and 74 with one), Replacement Credit Request 6 and 14. The
 *  room above that is one more holiday-calendar year, which a leave period across 31 December reads. */
const BUDGETS = {
  leave: { transactions: 22, statements: 84 },
  credit: { transactions: 7, statements: 17 },
};

let b: Base;
let one: SessionContext, many: SessionContext, manager: SessionContext;
let reports: string[] = [];
const measured: Record<string, { transactions: number; statements: number }> = {};
const page = { leave: LeavePage as unknown as Page, credit: CreditPage as unknown as Page, history: HistoryPage as unknown as Page, details: CreditDetailsPage as unknown as Page };
type Page = (p: { searchParams: Promise<never> }) => Promise<unknown>;

const measure = async (name: string, which: keyof typeof page, who: SessionContext, sp: Record<string, string> = {}) => {
  state.session = who;
  const run = () => page[which]({ searchParams: Promise.resolve(sp) as never }).then((tree) => serverTreeSnapshot(tree));
  await run(); // the first render of a process prepares statements and caches; the second is what a visit costs
  const seen = await observeStatements(run);
  const text = seen.statements.map((s) => s.sql);
  expect(text.filter((s) => /^\s*(insert|update|delete)\b/i.test(s)), `${name}: a page load writes nothing`).toEqual([]);
  expect(text.filter((s) => /pg_advisory_xact_lock\(|pg_advisory_lock\(/i.test(s)), `${name}: no exclusive lock`).toEqual([]);
  measured[name] = { transactions: seen.transactions, statements: seen.statements.length };
  console.log('LEAVE_REQUEST_BUDGET ' + JSON.stringify({ name, ...measured[name], ms: Math.round(seen.ms) }));
  return { html: JSON.stringify(seen.result), ...measured[name] };
};

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  const { entitlements } = await entitledCtx(b);
  const fixture = await buildScaleFixture(b, { events: 100 });
  const people = await owner.db.select({ id: schema.employment.id, personId: schema.employment.personId }).from(schema.employment)
    .where(inArray(schema.employment.id, fixture.activeEmploymentIds.slice(200, 243)));
  const login = async (p: (typeof people)[number], role: 'employee' | 'manager'): Promise<SessionContext> =>
    ({ tenantId: b.tenantId, userId: await createAppUser(b.tenantId, p.personId, role), personId: p.personId, roles: [role], entitlements });
  const [first, second, boss, ...rest] = people;
  [one, many, manager] = [await login(first, 'employee'), await login(second, 'employee'), await login(boss, 'manager')];
  reports = rest.map((r) => r.id);
  for (const subordinateEmploymentId of reports)
    await setReportingLine(await entitledCtx(b), { subordinateEmploymentId, managerEmploymentId: boss.id, lineType: 'administrative', validFrom: '2024-01-01' });

  const [other] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'FXSTUDY', name: 'Fictional Study Leave', paid: true, counting: 'calendar_days' }).returning({ id: schema.leaveType.id });
  const STATUS = ['approved', 'rejected', 'cancelled', 'pending'] as const;
  const applications = (employmentId: string, count: number) => Array.from({ length: count }, (_, i) => {
    const day = new Date(Date.UTC(2025, 0, 6 + i * 5)).toISOString().slice(0, 10);
    return { tenantId: b.tenantId, employmentId, leaveTypeId: i % 2 ? other.id : b.annualLeaveTypeId, startDate: day, endDate: day, days: '1.00', status: STATUS[i % 4], createdAt: new Date(Date.UTC(2025, 0, 1, 0, i)) };
  });
  const rows = [...applications(first.id, 1), ...applications(second.id, 60), ...applications(boss.id, 1), ...reports.flatMap((id) => applications(id, 5))];
  for (let i = 0; i < rows.length; i += 100) await owner.db.insert(schema.leaveRequest).values(rows.slice(i, i + 100));
}, 300_000);
afterAll(async () => { console.log('LEAVE_REQUEST_BUDGET_SUMMARY ' + JSON.stringify(measured)); await closeAll(); });

describe('Leave Request with its application history', () => {
  it('stays within its budget, and costs the same for sixty applications as for the statuses on one page', async () => {
    const few = await measure('leave, one application', 'leave', one, { hStatus: 'all' });
    const full = await measure('leave, sixty applications', 'leave', many, { hStatus: 'all' });
    const next = await measure('leave, sixty applications, oldest first', 'leave', many, { hStatus: 'all', hSort: 'oldest' });
    expect((full.html.match(/"applicationId"/g) ?? []).length, 'a page of 20 was drawn').toBeGreaterThanOrEqual(20);
    expect({ transactions: next.transactions, statements: next.statements }).toEqual({ transactions: full.transactions, statements: full.statements });
    for (const m of [few, full]) {
      expect(m.transactions).toBeLessThanOrEqual(BUDGETS.leave.transactions);
      expect(m.statements).toBeLessThanOrEqual(BUDGETS.leave.statements);
    }
    // The one application is approved; a full page also has cancelled and rejected ones, each one more read of its set.
    expect(full.transactions - few.transactions).toBeLessThanOrEqual(2);
  });

  it('a manager pays nothing for the applications of forty reports, and sees none of them', async () => {
    const own = await measure('leave, manager of forty', 'leave', manager, { hStatus: 'all' });
    expect((await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(inArray(schema.leaveRequest.employmentId, reports))).length).toBe(200);
    expect(own.html.match(/"applicationId":/g)).toHaveLength(1);
    expect(own.transactions).toBeLessThanOrEqual(measured['leave, one application'].transactions + 1);
    expect(own.statements).toBeLessThanOrEqual(BUDGETS.leave.statements);
  });
});

describe('Replacement Credit Request', () => {
  it('stays within its budget for an employee and for a manager', async () => {
    for (const [name, who] of [['credit, employee', one], ['credit, manager of forty', manager]] as const) {
      const m = await measure(name, 'credit', who);
      expect(m.transactions).toBeLessThanOrEqual(BUDGETS.credit.transactions);
      expect(m.statements).toBeLessThanOrEqual(BUDGETS.credit.statements);
    }
  });
});

describe('the two retired addresses', () => {
  it.each(['history', 'details'] as const)('%s reads nothing: it only says where to go', async (which) => {
    state.session = one;
    const seen = await observeStatements(async () => {
      await expect(page[which]({ searchParams: Promise.resolve({}) as never })).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT') });
    });
    expect(seen.statements).toEqual([]);
  });

  it('the fixture is the size it claims', async () => {
    expect((await owner.db.select({ id: schema.employment.id }).from(schema.employment).where(eq(schema.employment.tenantId, b.tenantId))).length).toBeGreaterThanOrEqual(1000);
  });
});
