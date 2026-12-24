/**
 * ADR 0181 read budgets for board 3f49a779 stage 1 (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read cost"): the Add
 * Replacement Credit page, one date's day type (readReplacementCreditDayAction) and one date's attendance records
 * (readReplacementCreditAttendanceAction).
 *
 * On the fictional 71-company group fixture at 5,000 employments (test/helpers/ai-centre-scale-fixture.ts), each is called as
 * the browser calls it (real modules; session and translations mocked at the Next.js edge only) for the group administrator, the
 * administrator granted all 71 companies one by one and a company-scoped administrator, and its statements and transactions are
 * counted with observeStatements. No measurement exceeds BUDGETS (they only go down); 71 managed companies cost no more
 * statements than one; and neither read takes the exclusive access lock. All names are invented.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { ReactElement, ReactNode } from 'react';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/leave-credit/new' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string) => `${namespace ? namespace + '.' : ''}${key}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import { readReplacementCreditAttendanceAction, readReplacementCreditDayAction } from '../app/admin/leave-config/leave-credit/actions';
import AddReplacementCreditPage from '../app/admin/leave-config/leave-credit/new/page';
import type { LeaveCreditGrantEmployee } from '../components/leave/leave-credit-grant-form';
import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import { ensureReplacementLeaveTypeForSweepTx } from '../core/toil';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';

type Key = 'page' | 'day' | 'records';
/** The largest (transactions, statements) allowed over every administrator. */
const BUDGETS: Record<Key, { transactions: number; statements: number }> = {
  page: { transactions: 3, statements: 6 },
  day: { transactions: 1, statements: 19 },
  records: { transactions: 1, statements: 21 },
};
const PERSONAS = ['group', 'multi', 'single'] as const;
const DATE = '2026-07-05';
let b: Base;
let fixture: ScaleFixture;
let person = '';
const measured: Record<string, { transactions: number; statements: number }> = {};
/** The driver's own array-type lookup, sent once on each connection the pool newly opens. */
const driverSetUp = (text: string) => /^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  fixture = await buildScaleFixture(b, { employments: 5000, events: 200 });
  await withTenant(fixture.personas.group, (tx) => ensureReplacementLeaveTypeForSweepTx(tx, fixture.personas.group));
  // One person of the company every administrator here may read, with a day of twenty clock records.
  const [someone] = await owner.db.select({ id: schema.employment.id }).from(schema.employment)
    .where(and(eq(schema.employment.companyId, fixture.singleCompanyId), isNull(schema.employment.terminatedOn))).limit(1);
  person = someone.id;
  const [day] = await owner.db.insert(schema.attendance).values({ tenantId: b.tenantId, employmentId: person, attendanceDate: DATE, checkInAt: '08:00:00', checkOutAt: '17:30:00' }).returning({ id: schema.attendance.id });
  await owner.db.insert(schema.attendancePunch).values(Array.from({ length: 20 }, (_, i) => ({
    tenantId: b.tenantId, attendanceId: day.id, employmentId: person, attendanceDate: DATE, direction: i % 2 === 0 ? ('in' as const) : ('out' as const),
    punchAt: `${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 === 0 ? '00' : '30'}:00`,
  })));
  await owner.client.unsafe('analyze public.employment, public.person, public.company, public.attendance, public.attendance_punch');
}, 600_000);
afterAll(async () => {
  console.log('C3F49A779_BUDGET_SUMMARY ' + JSON.stringify(measured));
  await closeAll();
});

/** Each administrator in turn: within the budget, and at one cost whoever asks. */
async function everyone<T>(key: Key, work: () => Promise<T>, check: (value: T, persona: (typeof PERSONAS)[number]) => void) {
  const costs: string[] = [];
  for (const persona of PERSONAS) {
    state.session = { ...fixture.personas[persona] };
    const observed = await observeStatements(work);
    const sent = observed.statements.filter((s) => !driverSetUp(s.sql));
    const cost = { transactions: observed.transactions, statements: sent.length };
    measured[`${key}|${persona}`] = cost;
    console.log('C3F49A779_BUDGET ' + JSON.stringify({ key, persona, ...cost, ms: Math.round(observed.ms) }));
    check(observed.result, persona);
    expect(cost.transactions, `${key} ${persona} transactions`).toBeGreaterThan(0);
    expect(cost.transactions, `${key} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
    expect(cost.statements, `${key} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
    expect(sent.filter((s) => /pg_advisory_xact_lock\(|for update/i.test(s.sql)), 'a read takes no lock').toEqual([]);
    costs.push(`${cost.transactions}/${cost.statements}`);
  }
  expect(new Set(costs).size, `${key}: one cost for one company or 71: ${costs.join(', ')}`).toBe(1);
}

it('the page costs the same for one company as for 71, and offers only the administrator’s own', async () => {
  await everyone('page', async () => (await AddReplacementCreditPage()) as ReactElement<{ children: ReactNode[] }>, (page, persona) => {
    const form = page.props.children[1] as ReactElement<{ employees: LeaveCreditGrantEmployee[]; replacementType: { id: string } }>;
    const { employees, replacementType } = form.props;
    expect(replacementType.id).not.toBe('');
    expect(new Set(employees.map((e) => e.id)).size).toBe(employees.length);
    // Their own record is in the group company, where they administer nobody: it is listed, and picking it is refused.
    if (persona === 'single') expect(employees.filter((e) => e.company !== employees.find((x) => x.id === person)!.company).map((e) => e.name)).toEqual(['Fictional Single Company Administrator SGL1']);
    else expect(employees.length).toBeGreaterThan(4000);
    expect(employees.some((e) => e.id === person)).toBe(true);
  });
}, 300_000);

it('one date’s day type, and its records, each cost the same whoever asks and however many records it has', async () => {
  await everyone('day', () => readReplacementCreditDayAction(DATE, person), (day) => expect(day.alreadyCredited).toBe(false));
  await everyone('records', () => readReplacementCreditAttendanceAction(DATE, person), (day) => expect(day.records).toHaveLength(20));
}, 300_000);
