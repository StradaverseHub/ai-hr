/**
 * ADR 0181 read budget for board 08baa4ba (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read cost"): what attendance holds
 * for the dates of Add Replacement Credit, asked in one question (readReplacementCreditDatesAction).
 *
 * On the fictional 71-company group fixture at 5,000 employments (test/helpers/ai-centre-scale-fixture.ts), called as the browser
 * calls it (real modules; only the session is mocked) for the group administrator, the administrator granted all 71 companies one
 * by one and a company-scoped administrator, with observeStatements counting. No measurement exceeds BUDGET (it only goes down);
 * 71 managed companies cost no more than one, and forty dates no more than one; and the read takes no lock. All names are invented.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import { readReplacementCreditDatesAction } from '../app/admin/leave-config/leave-credit/actions';
import * as schema from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';

/** The largest (transactions, statements) allowed over every administrator. */
const BUDGET = { transactions: 1, statements: 5 };
const PERSONAS = ['group', 'multi', 'single'] as const;
const DATES = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2026, 5, 1 + i)).toISOString().slice(0, 10));
let b: Base;
let fixture: ScaleFixture;
let person = '';
/** The driver's own array-type lookup, sent once on each connection the pool newly opens. */
const driverSetUp = (text: string) => /^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  fixture = await buildScaleFixture(b, { employments: 5000, events: 200 });
  const [someone] = await owner.db.select({ id: schema.employment.id }).from(schema.employment)
    .where(and(eq(schema.employment.companyId, fixture.singleCompanyId), isNull(schema.employment.terminatedOn))).limit(1);
  person = someone.id;
  await owner.db.insert(schema.attendance).values(DATES.map((attendanceDate) => ({ tenantId: b.tenantId, employmentId: person, attendanceDate, checkInAt: '08:00:00', checkOutAt: '17:30:00' })));
  await owner.client.unsafe('analyze public.employment, public.person, public.company, public.attendance');
}, 600_000);
afterAll(closeAll);

it('one question for any number of dates, at one cost whoever asks', async () => {
  const costs: string[] = [];
  for (const persona of PERSONAS)
    for (const dates of [DATES.slice(0, 1), DATES]) {
      state.session = { ...fixture.personas[persona] };
      const observed = await observeStatements(() => readReplacementCreditDatesAction(dates, person));
      const sent = observed.statements.filter((s) => !driverSetUp(s.sql));
      console.log('C08BAA4BA_BUDGET ' + JSON.stringify({ persona, dates: dates.length, transactions: observed.transactions, statements: sent.length, ms: Math.round(observed.ms) }));
      expect(observed.result).toEqual(dates.map((workedDate) => ({ workedDate, read: true, clockIn: '08:00:00', clockOut: '17:30:00', overtime: 'none', overtimeClaimed: false })));
      expect(observed.transactions).toBeGreaterThan(0);
      expect(observed.transactions, `${persona} transactions`).toBeLessThanOrEqual(BUDGET.transactions);
      expect(sent.length, `${persona} statements`).toBeLessThanOrEqual(BUDGET.statements);
      expect(sent.filter((s) => /pg_advisory|for update/i.test(s.sql)), 'a read takes no lock').toEqual([]);
      costs.push(`${observed.transactions}/${sent.length}`);
    }
  expect(new Set(costs).size, costs.join(', ')).toBe(1);
}, 300_000);
