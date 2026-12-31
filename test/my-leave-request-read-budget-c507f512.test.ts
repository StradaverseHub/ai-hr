/**
 * c507f512, c7655244 — read budgets of the employee's own leave screens on the fictional group of 71 companies and 1,000
 * employments: Leave Request (/leave), Approval Status (/leave/approval-status) with the application history c7655244 moved
 * there from Leave Request, Replacement Credit Request (/leave/credit), and the two retired addresses, which read nothing.
 *
 * What it proves, besides the recorded ceilings (BUDGETS, first measured on CI; they only go down):
 *  - c7655244: Leave Request no longer reads the history at all (it costs the same for one application as for sixty), and
 *    falls below the 23 transactions and 91 statements it was allowed while the history stood on it;
 *  - the history, on Approval Status, costs the same reads for one application as for sixty: 20 rows a page, each fact
 *    read once as a set, beside the leave types, the eligible types and the days beside them;
 *  - a line manager with forty reports who hold 200 applications pays no more than an employee with none, and sees none
 *    of theirs;
 *  - revision 5: an HR administrator's own page costs no more than an employee's, on the same 1,000 employments, and the
 *    days beside the leave types and the credits behind Replacement Leave cost the same for 5 records as for 250;
 *  - 2af612d5: the credit screen costs the same for 5 records as for 250 (requests, credits HR added and took back,
 *    older adjustments), names of who acted included;
 *  - no page writes or takes the exclusive access lock.
 * Each measurement is printed as `LEAVE_REQUEST_BUDGET {json}`. All names are invented. */
import { randomUUID } from 'node:crypto';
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
import ApprovalStatusPage from '../app/leave/approval-status/page';
import CreditDetailsPage from '../app/leave/credit-details/page';
import { buildScaleFixture } from './helpers/ai-centre-scale-fixture';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { observeStatements } from './helpers/statement-observer';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

/** Ceilings for one whole page, its streamed list included. Measured on CI on 23 December 2026: Leave Request 21
 *  transactions and 78 statements with sixty applications (19 and 74 with one), Replacement Credit Request 6 and 14. The
 *  room above that is one more holiday-calendar year, which a leave period across 31 December reads.
 *  2af612d5 raised Replacement Credit Request on purpose, from 17 to 23 statements in the same 6 transactions: the screen now
 *  also lists the credits and changes that did not come from a request. Measured: 16 when there are none, 23 when HR added
 *  credits and took some back (who added them, who took them back, and the days first asked for are each one read of a
 *  whole set), and the same 23 for 5 records as for 250.
 *  c507f512 revision 5 raised Leave Request once, on purpose, from 22 and 84: the list of leave types says the days beside
 *  each one, one read of seven statements for every type together. Measured on 26 December 2026: 22 transactions and 85
 *  statements with sixty applications (20 and 80 with one), and the same for 5 credit records as for 250. The room above
 *  that is again the one more holiday-calendar year. */
/*  c7655244 moved the history to Approval Status, and Leave Request must stay below what it was allowed with the history on
 *  it (BEFORE_C7655244). Measured on CI on 28 December 2026 (focused run 52250135363):
 *   - Leave Request: 16 transactions and 60 statements for one application and for sixty, and for a manager of forty (14 and
 *     56 for an HR administrator, who gets no employee list); 18 and 72 with credits behind Replacement Leave, for 5 records
 *     as for 250.
 *   - Approval Status: 9 and 35 with one approved application, 12 and 42 with a full page of sixty (and for an HR
 *     administrator with as many). The three more transactions are the cancelled and rejected rows' sets (one each) and the
 *     Edit form's leave reasons, read once when a row on the page can still be edited. Leave Request used to read the reasons
 *     for its apply form and hand them to the list; on a screen of its own the list reads them itself, and only then.
 *  8c6b510b LOWERED Leave Request from 19 and 78: the balances, the days beside each leave type and the shared groups come from
 *  one read, and the settings of the page from another. Measured on 31 December 2026: 8 and 21 for one application, for sixty and
 *  for a manager of forty (6 and 17 for an HR administrator); 8 and 26 with credits behind Replacement Leave, for 5 records as for
 *  250. Approval Status and Replacement Credit Request do not use these reads and cost what they did.
 *  Each ceiling is the highest measured plus the same room as before: one more holiday-calendar year, which a leave period
 *  across 31 December reads (one transaction, six statements). */
const BEFORE_C7655244 = { leave: { transactions: 23, statements: 91 } };
const BUDGETS = {
  leave: { transactions: 9, statements: 32 },
  status: { transactions: 13, statements: 48 },
  credit: { transactions: 7, statements: 23 },
};

let b: Base;
let one: SessionContext, many: SessionContext, manager: SessionContext, administrator: SessionContext, fewCredits: SessionContext, manyCredits: SessionContext;
let creditHolders: string[] = [];
let reports: string[] = [];
const measured: Record<string, { transactions: number; statements: number }> = {};
const page = { leave: LeavePage as unknown as Page, status: ApprovalStatusPage as unknown as Page, credit: CreditPage as unknown as Page, history: HistoryPage as unknown as Page, details: CreditDetailsPage as unknown as Page };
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
    .where(inArray(schema.employment.id, fixture.activeEmploymentIds.slice(200, 246)));
  const login = async (p: (typeof people)[number], role: 'employee' | 'manager' | 'hr_admin'): Promise<SessionContext> =>
    ({ tenantId: b.tenantId, userId: await createAppUser(b.tenantId, p.personId, role), personId: p.personId, roles: [role], entitlements });
  const [first, second, boss, creditFew, creditMany, hr, ...rest] = people;
  [one, many, manager, administrator] = [await login(first, 'employee'), await login(second, 'employee'), await login(boss, 'manager'), await login(hr, 'hr_admin')];
  [fewCredits, manyCredits] = [await login(creditFew, 'employee'), await login(creditMany, 'employee')];
  creditHolders = [creditFew.id, creditMany.id];
  reports = rest.map((r) => r.id);
  for (const subordinateEmploymentId of reports)
    await setReportingLine(await entitledCtx(b), { subordinateEmploymentId, managerEmploymentId: boss.id, lineType: 'administrative', validFrom: '2024-01-01' });

  const [other] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'FXSTUDY', name: 'Fictional Study Leave', paid: true, counting: 'calendar_days' }).returning({ id: schema.leaveType.id });
  const STATUS = ['approved', 'rejected', 'cancelled', 'pending'] as const;
  const applications = (employmentId: string, count: number) => Array.from({ length: count }, (_, i) => {
    const day = new Date(Date.UTC(2025, 0, 6 + i * 5)).toISOString().slice(0, 10);
    return { tenantId: b.tenantId, employmentId, leaveTypeId: i % 2 ? other.id : b.annualLeaveTypeId, startDate: day, endDate: day, days: '1.00', status: STATUS[i % 4], createdAt: new Date(Date.UTC(2025, 0, 1, 0, i)) };
  });
  const rows = [...applications(first.id, 1), ...applications(second.id, 60), ...applications(boss.id, 1), ...applications(hr.id, 60), ...reports.flatMap((id) => applications(id, 5))];
  for (let i = 0; i < rows.length; i += 100) await owner.db.insert(schema.leaveRequest).values(rows.slice(i, i + 100));
}, 300_000);

/** `n` of each kind of record the credit screen lists, five rows per n: an approved request, a pending one, a credit HR
 *  added and took back (two rows), and an older adjustment. Written as stored; how each comes about is not this file's subject. */
async function creditRecords(employmentId: string, n: number, leaveTypeId: string, hrUserId: string) {
  const day = (k: number) => new Date(Date.UTC(2025, 0, 1 + k)).toISOString().slice(0, 10);
  const lot = (workedDate: string, source: 'employee_request' | 'hr_manual_grant') => ({ id: randomUUID(), tenantId: b.tenantId, employmentId, workedDate, otMinutes: 480, daysCredited: '1.00', accrualBasis: 'hours_worked' as const,
    dayType: 'rest_day' as const, source, approvedOn: new Date(`${workedDate}T04:00:00Z`), expiresOn: '2027-12-31' });
  const each = Array.from({ length: n }, (_, i) => i);
  const asked = each.map((i) => lot(day(i * 3), 'employee_request'));
  const takenBack = each.map((i) => ({ ...lot(day(i * 3 + 1), 'hr_manual_grant'), status: 'reversed' as const, reversedAt: new Date('2026-01-05T04:00:00Z'), reversalReason: 'Fictional wrong date' }));
  await owner.db.insert(schema.toilAccrual).values(asked);
  await owner.db.insert(schema.toilAccrual).values(takenBack);
  const request = (status: 'approved' | 'pending') => ({ id: randomUUID(), tenantId: b.tenantId, employmentId, unit: 'day' as const, totalDays: '1.00', submittedOn: '2026-01-02', status });
  const approved = each.map(() => request('approved')), pending = each.map(() => request('pending'));
  await owner.db.insert(schema.replacementLeaveRequest).values([...approved, ...pending]);
  const line = (requestId: string, workedDate: string, accrualId: string | null) => ({ tenantId: b.tenantId, requestId, subjectEmploymentId: employmentId, workedDate, days: '1.00', eligibleMinutes: 480, workedDayKind: 'rest_day' as const, accrualId });
  await owner.db.insert(schema.replacementLeaveRequestDate).values([...approved.map((r, i) => line(r.id, asked[i].workedDate, asked[i].id)), ...pending.map((r, i) => line(r.id, day(i * 3 + 2), null))]);
  const event = (aggregateType: string, aggregateId: string, eventType: string, payload: Record<string, unknown>, actorId: string | null) => ({ tenantId: b.tenantId, aggregateType, aggregateId, eventType, payload, actorType: 'user' as const, actorId, subjectEmploymentId: employmentId });
  await owner.db.insert(schema.domainEvent).values([
    ...approved.map((r) => event('replacement-leave-request', r.id, 'replacement-leave-request.submitted', { totalDays: 1 }, null)),
    ...takenBack.map((l) => event('toil-accrual', l.id, 'toil.reversed', { reason: 'Fictional wrong date' }, hrUserId)),
  ]);
  await owner.db.insert(schema.leaveLedger).values(each.map((i) => ({ tenantId: b.tenantId, employmentId, leaveTypeId, entryType: 'adjustment' as const, days: i % 2 ? '-1.00' : '1.00', effectiveOn: day(i), reason: 'Fictional correction' })));
}
/** The rows the page handed its table, from the rendered tree (a number there is its text). */
function tableRows(html: string): Record<string, string | null>[] {
  const found: Record<string, string | null>[][] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const { rows } = node as { rows?: unknown };
    if (Array.isArray(rows) && rows.some((r) => r?.rowId)) found.push(rows as Record<string, string | null>[]);
    Object.values(node).forEach(walk);
  };
  walk(JSON.parse(html));
  return found[0] ?? [];
}

afterAll(async () => { console.log('LEAVE_REQUEST_BUDGET_SUMMARY ' + JSON.stringify(measured)); await closeAll(); });

describe('Leave Request, without the application history (c7655244)', () => {
  it('stays below what it was allowed with the history, and costs the same for one application as for sixty', async () => {
    const few = await measure('leave, one application', 'leave', one);
    const full = await measure('leave, sixty applications', 'leave', many);
    expect(full.html, 'no application is drawn on Leave Request').not.toContain('"applicationId"');
    expect({ transactions: full.transactions, statements: full.statements }).toEqual({ transactions: few.transactions, statements: few.statements });
    for (const m of [few, full]) {
      expect(m.transactions).toBeLessThan(BEFORE_C7655244.leave.transactions);
      expect(m.statements).toBeLessThan(BEFORE_C7655244.leave.statements);
      expect(m.transactions).toBeLessThanOrEqual(BUDGETS.leave.transactions);
      expect(m.statements).toBeLessThanOrEqual(BUDGETS.leave.statements);
    }
  });

  it('a manager of forty pays no more than an employee, and an HR administrator gets no list of employees', async () => {
    const boss = await measure('leave, manager of forty', 'leave', manager);
    expect(boss.transactions).toBeLessThanOrEqual(measured['leave, one application'].transactions + 1);
    expect(boss.statements).toBeLessThanOrEqual(BUDGETS.leave.statements);
    const own = await measure('leave, HR administrator', 'leave', administrator);
    expect(own.html, 'no employee list').toContain('"employeeOptions":null');
    expect(own.transactions).toBeLessThanOrEqual(measured['leave, sixty applications'].transactions);
    expect(own.statements).toBeLessThanOrEqual(measured['leave, sixty applications'].statements);
  });

  it('an address that still asks for the list is forwarded to Approval Status with its view, and ?apply=1 stays', async () => {
    state.session = one;
    await expect(page.leave({ searchParams: Promise.resolve({ hStatus: 'approved', hSort: 'oldest', leaveYear: '2025' }) as never }))
      .rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT;replace;/leave/approval-status?hStatus=approved&hSort=oldest') });
    // ?apply=1 is Leave Request's own (it opens the apply form there), even beside a list parameter.
    const stays = await page.leave({ searchParams: Promise.resolve({ apply: '1', hStatus: 'approved' }) as never }).then(async (tree) => JSON.stringify(await serverTreeSnapshot(tree)));
    expect(stays.split('"triggerLabel":"leave.applyLeaveButton"').length - 1, 'one Apply Leave button').toBe(1);
  });
});

describe('Approval Status, the application history (c7655244)', () => {
  it('stays within its budget, and costs the same for sixty applications as for the statuses on one page', async () => {
    const few = await measure('approval status, one application', 'status', one);
    const full = await measure('approval status, sixty applications', 'status', many);
    const next = await measure('approval status, sixty applications, oldest first', 'status', many, { hSort: 'oldest' });
    expect((few.html.match(/"applicationId":/g) ?? []).length, 'their one application').toBe(1);
    expect((full.html.match(/"applicationId"/g) ?? []).length, 'a page of 20 was drawn').toBeGreaterThanOrEqual(20);
    expect({ transactions: next.transactions, statements: next.statements }).toEqual({ transactions: full.transactions, statements: full.statements });
    for (const m of [few, full]) {
      expect(m.transactions).toBeLessThanOrEqual(BUDGETS.status.transactions);
      expect(m.statements).toBeLessThanOrEqual(BUDGETS.status.statements);
    }
    // The one application is approved; a full page also has cancelled and rejected ones, each one more read of its set, and
    // pending ones, which can be edited, so the Edit form's leave reasons are read once.
    expect(full.transactions - few.transactions).toBeLessThanOrEqual(3);
  });

  it('a manager sees their own application only, not the 200 of forty reports, and pays nothing for them', async () => {
    const own = await measure('approval status, manager of forty', 'status', manager);
    expect((await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(inArray(schema.leaveRequest.employmentId, reports))).length).toBe(200);
    expect(own.html.match(/"applicationId":/g)).toHaveLength(1);
    expect(own.transactions).toBeLessThanOrEqual(measured['approval status, one application'].transactions + 1);
    expect(own.statements).toBeLessThanOrEqual(BUDGETS.status.statements);
  });

  it('an HR administrator sees their own applications, at no more than an employee with as many', async () => {
    const own = await measure('approval status, HR administrator', 'status', administrator);
    expect((own.html.match(/"applicationId"/g) ?? []).length, 'their own applications are drawn').toBeGreaterThanOrEqual(20);
    expect(own.transactions).toBeLessThanOrEqual(measured['approval status, sixty applications'].transactions);
    expect(own.statements).toBeLessThanOrEqual(measured['approval status, sixty applications'].statements);
  });
});

describe('Replacement Credit Request', () => {
  it('stays within its budget for an employee and for a manager', async () => {
    for (const [name, who] of [['credit, employee', one], ['credit, manager of forty', manager]] as const) {
      const m = await measure(name, 'credit', who);
      expect(m.transactions).toBeLessThanOrEqual(BUDGETS.credit.transactions);
      expect(m.statements).toBeLessThanOrEqual(BUDGETS.credit.statements);
      expect(m.html, `${name} is offered no setting`).toContain('"setting":null');
    }
  });

  it('2af612d5: the link to the setting costs HR one read of the companies they manage, inside the same budget, and nobody else anything', async () => {
    // This group does not use Replacement Credit, so an administrator is offered the setting that starts it.
    const m = await measure('credit, HR administrator with the link', 'credit', administrator);
    expect(m.html).toMatch(/"href":"\/admin\/leave-config\/leave-credit\/rules\?company=[0-9a-f-]{36}"/);
    expect(m.transactions).toBeLessThanOrEqual(BUDGETS.credit.transactions);
    expect(m.statements).toBeLessThanOrEqual(BUDGETS.credit.statements);
    expect(m.transactions - measured['credit, employee'].transactions).toBeLessThanOrEqual(1);
  });
});

describe('Replacement Credit Request, by how much it lists', () => {
  beforeAll(async () => {
    const [replacement] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'REPLACEMENT', name: 'Replacement Leave', paid: true, counting: 'working_days' }).returning({ id: schema.leaveType.id });
    const [boss] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, reports[0]));
    const hrUserId = await createAppUser(b.tenantId, boss.personId, 'hr_admin');
    await creditRecords(creditHolders[0], 1, replacement.id, hrUserId);
    await creditRecords(creditHolders[1], 50, replacement.id, hrUserId);
  });

  it('five records and two hundred and fifty cost the same reads, within the budget', async () => {
    const few = await measure('credit, 5 rows', 'credit', fewCredits, { size: '50' });
    const full = await measure('credit, 250 rows', 'credit', manyCredits, { size: '50' });
    // Every kind was there to be read: the requests with the days asked for, the reversal with its name, the older one.
    expect(tableRows(few.html).map((r) => [r.kind, r.source, r.status, r.requestedDays, r.creditedDays]).sort()).toEqual([
      ['credit', 'hr', null, null, '1'], ['credit', 'hr', null, null, '1'], ['deduction', 'hr', null, null, '-1'], ['request', 'request', 'approved', '1', '1'], ['request', 'request', 'pending', '1', null],
    ]);
    const first = tableRows(full.html);
    expect(first).toHaveLength(50);
    expect(new Set(first.map((r) => r.kind)), 'the fifty reversals are the newest').toEqual(new Set(['deduction']));
    expect(first.every((r) => !!r.actedByName && r.reason === 'Fictional wrong date')).toBe(true);
    expect(tableRows((await measure('credit, 250 rows, approved', 'credit', manyCredits, { size: '50', status: 'approved' })).html)).toHaveLength(50);
    expect({ transactions: full.transactions, statements: full.statements }).toEqual({ transactions: few.transactions, statements: few.statements });
    expect(full.transactions).toBeLessThanOrEqual(BUDGETS.credit.transactions);
    expect(full.statements).toBeLessThanOrEqual(BUDGETS.credit.statements);
  });
});

describe('Leave Request with credits behind Replacement Leave (revision 5)', () => {
  it('lists the days of five records and of two hundred and fifty with the same reads, within the budget', async () => {
    const few = await measure('leave, 5 credit records', 'leave', fewCredits);
    const full = await measure('leave, 250 credit records', 'leave', manyCredits);
    const listed = (html: string) => (html.match(/"expiresOn":"2027-12-31"/g) ?? []).length;
    expect(listed(few.html)).toBeGreaterThan(0);
    expect(listed(full.html)).toBeGreaterThanOrEqual(50);
    expect({ transactions: full.transactions, statements: full.statements }).toEqual({ transactions: few.transactions, statements: few.statements });
    expect(full.transactions).toBeLessThanOrEqual(BUDGETS.leave.transactions);
    expect(full.statements).toBeLessThanOrEqual(BUDGETS.leave.statements);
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
