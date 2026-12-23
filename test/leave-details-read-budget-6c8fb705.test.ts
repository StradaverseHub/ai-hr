/**
 * 6c8fb705 — the read budget of Mine > Leave Details (/leave/details) on the fictional group of 71 companies and 1,000
 * employments, through the page itself:
 *  - the page costs the same reads for one application as for 500;
 *  - beside the shared balance rows, which read each leave type's breakdown (as before, on HR's screens too), the page adds a
 *    fixed few reads whether there are two leave types or thirty-one, in far fewer transactions than those rows took alone;
 *  - opening View Details is a fixed number of reads more, whatever stands behind the balance: 500 applications, 200 credits;
 *  - a manager of forty people and an HR administrator pay no more than an employee, and see their own row only;
 *  - it writes nothing and never takes the exclusive access lock.
 * Each measurement is printed as `LEAVE_DETAILS_BUDGET {json}`. All names are invented. */
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave/details' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return { getLocale: async () => 'en', getTranslations: async (ns?: string) => createTranslator({ locale: 'en', messages, namespace: ns as never }) };
});
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { setReportingLine } from '../core/org';
import { loadLeaveDetails } from '../app/leave/details/data';
import LeaveDetailsPage from '../app/leave/details/page';
import { todayInKualaLumpur } from '../lib/hr-date';
import { buildScaleFixture } from './helpers/ai-centre-scale-fixture';
import { addDays } from './helpers/leave-booking-frame';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { observeStatements } from './helpers/statement-observer';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

/** Ceilings for one whole page with 31 leave types. They only go down. */
const BUDGETS = {
  page: { transactions: 4, statements: 260 },
  panel: { transactions: 4, statements: 262 },
  replacement: { transactions: 4, statements: 268 },
};

const TODAY = todayInKualaLumpur();
const day = (n: number) => addDays(TODAY, n);
let b: Base, RL: string, types: string[];
const who: Record<'few' | 'many' | 'manager' | 'hr', SessionContext> = {} as never;
const idOf: Partial<Record<keyof typeof who, string>> = {};
let reports: string[] = [];

const inParts = async <T,>(rows: T[], insert: (part: T[]) => Promise<unknown>) => { for (let i = 0; i < rows.length; i += 200) await insert(rows.slice(i, i + 200)); };
/** `n` approved applications of one leave type, each with the deduction its approval made. */
const applications = async (employmentId: string, leaveTypeId: string, n: number) => {
  const rows = Array.from({ length: n }, (_, i) => ({ id: randomUUID(), tenantId: b.tenantId, employmentId, leaveTypeId, startDate: day(-3 * i), endDate: day(-3 * i), days: '1.00', status: 'approved' as const }));
  await inParts(rows, (part) => owner.db.insert(schema.leaveRequest).values(part));
  await inParts(rows, (part) => owner.db.insert(schema.leaveLedger).values(part.map((r) => ({ tenantId: b.tenantId, employmentId, leaveTypeId, entryType: 'debit' as const, days: '-1.00', effectiveOn: r.startDate, sourceRequestId: r.id }))));
};
const credits = async (employmentId: string, n: number) => {
  const rows = Array.from({ length: n }, (_, i) => ({ ledger: randomUUID(), workedDate: day(-2 - 3 * i) }));
  await owner.db.insert(schema.leaveLedger).values(rows.map((r) => ({ id: r.ledger, tenantId: b.tenantId, employmentId, leaveTypeId: RL, entryType: 'in_lieu_accrual' as const, days: '1.00', effectiveOn: r.workedDate })));
  await owner.db.insert(schema.toilAccrual).values(rows.map((r) => ({ tenantId: b.tenantId, employmentId, workedDate: r.workedDate, otMinutes: 480, daysCredited: '1.00', accrualBasis: 'hours_worked' as const, dayType: 'rest_day' as const,
    source: 'hr_manual_grant' as const, approvedOn: new Date(`${r.workedDate}T04:00:00Z`), expiresOn: day(300), ledgerEntryId: r.ledger })));
};
const entitle = (employmentId: string, ids: string[]) =>
  owner.db.insert(schema.leaveLedger).values(ids.map((leaveTypeId) => ({ tenantId: b.tenantId, employmentId, leaveTypeId, entryType: 'accrual' as const, days: '14.00', effectiveOn: `${TODAY.slice(0, 4)}-01-01` })));

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  const admin = await entitledCtx(b);
  const fixture = await buildScaleFixture(b, { events: 100 });
  const people = await owner.db.select({ id: schema.employment.id, personId: schema.employment.personId }).from(schema.employment).where(inArray(schema.employment.id, fixture.activeEmploymentIds.slice(200, 244)));
  for (const [i, [name, role]] of ([['few', 'employee'], ['many', 'employee'], ['manager', 'manager'], ['hr', 'hr_admin']] as const).entries()) {
    idOf[name] = people[i].id;
    who[name] = { tenantId: b.tenantId, userId: await createAppUser(b.tenantId, people[i].personId, role), personId: people[i].personId, roles: [role], entitlements: admin.entitlements };
  }
  reports = people.slice(4).map((p) => p.id);
  for (const subordinateEmploymentId of reports) await setReportingLine(admin, { subordinateEmploymentId, managerEmploymentId: idOf.manager!, lineType: 'administrative', validFrom: '2024-01-01' });

  types = (await owner.db.insert(schema.leaveType).values(Array.from({ length: 30 }, (_, i) => ({ tenantId: b.tenantId, code: `FX${String(i).padStart(2, '0')}`, name: `Fictional Leave ${i}`, paid: true, counting: 'calendar_days' as const, allowNegativeBalance: true }))).returning({ id: schema.leaveType.id })).map((t) => t.id);
  [{ id: RL }] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'REPLACEMENT', name: 'Replacement Leave', paid: true, counting: 'working_days', allowNegativeBalance: true }).returning({ id: schema.leaveType.id });
  for (const [name, own, n] of [['few', types, 1], ['many', types, 500], ['manager', types.slice(0, 1), 1], ['hr', types.slice(0, 1), 1]] as const) {
    await entitle(idOf[name]!, [...own]);
    await applications(idOf[name]!, types[0], n);
  }
  await credits(idOf.few!, 1);
  await credits(idOf.many!, 200);
  for (const id of reports) { await entitle(id, types.slice(0, 1)); await applications(id, types[0], 5); }
}, 300_000);
const measured: Record<string, { transactions: number; statements: number }> = {};
afterAll(async () => { console.log('LEAVE_DETAILS_BUDGET_SUMMARY ' + JSON.stringify(measured)); await closeAll(); });

const measure = async (name: string, session: SessionContext, sp: Record<string, string> = {}) => {
  state.session = session;
  const run = () => LeaveDetailsPage({ searchParams: Promise.resolve(sp) }).then((tree) => serverTreeSnapshot(tree));
  await run(); // the first render of a process prepares statements and caches; the second is what a visit costs
  const seen = await observeStatements(run);
  const text = seen.statements.map((s) => s.sql);
  expect(text.filter((s) => /^\s*(insert|update|delete)\b/i.test(s)), `${name}: a page load writes nothing`).toEqual([]);
  expect(text.filter((s) => /pg_advisory_xact_lock\(|pg_advisory_lock\(/i.test(s)), `${name}: no exclusive lock`).toEqual([]);
  const cost = measured[name] = { transactions: seen.transactions, statements: seen.statements.length };
  console.log('LEAVE_DETAILS_BUDGET ' + JSON.stringify({ name, ...cost, ms: Math.round(seen.ms) }));
  const html = JSON.stringify(seen.result);
  return { cost, count: (what: string) => html.split(`"${what}":`).length - 1, rows: html.split('"leave-details-row"').length - 1, html };
};
const within = (cost: { transactions: number; statements: number }, budget: { transactions: number; statements: number }, name: string) => {
  expect(cost.transactions, name).toBeLessThanOrEqual(budget.transactions);
  expect(cost.statements, name).toBeLessThanOrEqual(budget.statements);
};

it('the page costs the same for 500 applications as for one, and no more for a manager or HR', async () => {
  const few = await measure('page, 1 application', who.few);
  const many = await measure('page, 500 applications', who.many);
  expect([few.rows, many.rows]).toEqual([31, 31]);
  expect(many.cost).toEqual(few.cost);
  within(many.cost, BUDGETS.page, 'page');
  for (const name of ['manager', 'hr'] as const) {
    const own = await measure(`page, ${name}, 1 leave type`, who[name]);
    expect(own.rows, `${name} sees their own row only`).toBe(1);
    expect(own.cost.transactions).toBeLessThanOrEqual(few.cost.transactions);
    expect(own.cost.statements, 'one leave type').toBeLessThan(few.cost.statements);
  }
  expect(await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(inArray(schema.leaveRequest.employmentId, reports))).toHaveLength(200);
});

it('beside the shared balance rows the page adds a fixed few reads, whatever the number of leave types', async () => {
  const added: number[] = [];
  for (const [name, count] of [['manager', 1], ['many', 31]] as const) {
    await loadLeaveDetails(who[name], {}, 'en');
    const rows = await observeStatements(() => loadLeaveDetails(who[name], {}, 'en'));
    const page = await measure(`page, ${count} leave type(s)`, who[name]);
    expect([rows.result.rows.length, page.rows]).toEqual([count, count]);
    // Each transaction starts with one statement of its own, which is not a read.
    added.push(page.cost.statements - page.cost.transactions - (rows.statements.length - rows.transactions));
    console.log('LEAVE_DETAILS_BUDGET ' + JSON.stringify({ name: `shared rows, ${count} leave type(s)`, transactions: rows.transactions, statements: rows.statements.length, added: added.at(-1) }));
    expect(page.cost.transactions).toBeLessThanOrEqual(BUDGETS.page.transactions);
  }
  expect(added[0]).toBeLessThanOrEqual(6);
  expect(added[1], 'the same for 31 leave types as for one').toBeLessThanOrEqual(added[0]);
});

it('View Details is a fixed number of reads for 500 applications, and for every record shown', async () => {
  const few = await measure('panel, 1 application', who.few, { type: types[0] });
  const many = await measure('panel, 500 applications', who.many, { type: types[0] });
  const all = await measure('panel, 500 applications, all shown', who.many, { type: types[0], show: '500' });
  expect([few, many, all].map((m) => m.count('data-record'))).toEqual([1, 50, 500]);
  expect(many.html).toContain('Showing 50 of 500');
  expect(all.html).not.toContain('Showing ');
  expect(many.cost).toEqual(few.cost);
  expect(all.cost).toEqual(few.cost);
  within(many.cost, BUDGETS.panel, 'panel');
});

it('Replacement Leave costs the same for 200 credits as for one', async () => {
  const few = await measure('replacement panel, 1 credit', who.few, { type: RL });
  const many = await measure('replacement panel, 200 credits', who.many, { type: RL, show: '200' });
  expect([few, many].map((m) => m.count('data-credit'))).toEqual([1, 200]);
  expect(many.cost).toEqual(few.cost);
  within(many.cost, BUDGETS.replacement, 'replacement');
});

it('the fixture is the size it claims', async () => {
  expect((await owner.db.select({ id: schema.employment.id }).from(schema.employment).where(eq(schema.employment.tenantId, b.tenantId))).length).toBeGreaterThanOrEqual(1000);
});
