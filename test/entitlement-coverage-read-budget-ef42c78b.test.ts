/**
 * Board ef42c78b — WHAT THE EMPLOYEE COVERAGE LIST, THE EMPLOYEE PANEL AND THE LOOK-UP COST, AND WHOM THEY ANSWER: the four
 * server actions of app/admin/leave-config/entitlement-tables/coverage-actions.ts, called as the browser calls them (ADR 0181
 * read budgets; docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3).
 *
 * On the fictional 71-company group fixture at 5,000 employments, for the group administrator, the administrator granted all
 * 71 companies one by one, and an administrator of one company:
 *  - budget: no call exceeds BUDGETS, and 71 companies cost no more statements than one. Budgets only go down;
 *  - the answers: the list, the panel, the rules behind the answer and the look-up name the same table for one employee;
 *  - leakage: an administrator of one company is told nothing about anybody of another, by any of the four (non-vacuous: the
 *    group administrator is); an employee without the role is refused; a forged id, date or filter reads nothing.
 * The reader itself is test/entitlement-coverage-ef42c78b.test.ts, and its time test/entitlement-coverage-scale-ef42c78b.test.ts.
 * Every measurement is printed as one `COVERAGE_ACTIONS_EF42C78B {json}` line. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/entitlement-tables' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en', getTranslations: async (namespace: string) => (key: string) => `${namespace}.${key}` }));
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

import type { SessionContext } from '../db/client';
import {
  explainEntitlementCoverageAction,
  listEntitlementCoverageAction,
  readEmployeeTablesAction,
  readEntitlementCoverageAction,
  type CoverageAnswer,
} from '../app/admin/leave-config/entitlement-tables/coverage-actions';
import { entitlementTableHref } from '../lib/leave-configuration-tabs';
import { closeAll, migrateTestDb, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { COVERAGE_DAY, addCoverageDetails, leaveTypeWith, type CoverageType } from './helpers/entitlement-coverage-fixture';
import { observeStatements } from './helpers/statement-observer';

const asOf = COVERAGE_DAY;
/** Largest (transactions, statements) of one call, as measured in CI run 51947622667. The rules behind an answer are asked only when
 * somebody opens them: who may be asked about, `explainEntitlementEligibilityFor` as Employee Assignment ran it (one employee; a few
 * statements for each rule of this leave type that does not match, to name the field), and the facts of the sentence. */
const BUDGETS = {
  listEntitlementCoverageAction: { transactions: 1, statements: 5 },
  readEntitlementCoverageAction: { transactions: 1, statements: 5 },
  explainEntitlementCoverageAction: { transactions: 3, statements: 29 },
  readEmployeeTablesAction: { transactions: 2, statements: 12 },
} as const;
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: Persona[] = ['group', 'multi', 'single'];
/** The database driver asks once per connection which array types there are. */
const driverSetUp = (text: string) => /^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);
let b: Base;
let fixture: ScaleFixture;
let type: CoverageType;

const as = (persona: Persona) => {
  state.session = { ...fixture.personas[persona] } satisfies SessionContext;
};
beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 5000, events: 200 });
  const { executive, clerk, finance } = await addCoverageDetails(b, fixture.companyIds);
  type = await leaveTypeWith(b, 'Coverage Actions Leave', [
    { name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] } }, { name: 'Executives in finance', criteria: { gradeIds: [executive], departmentIds: finance } }] },
    { name: 'Clerks', rules: [{ name: 'Clerks', criteria: { gradeIds: [clerk], employmentTypes: ['full_time'] } }] },
    { name: 'One company', rules: [{ name: 'One company', criteria: { companyIds: [fixture.singleCompanyId] } }] },
  ]);
}, 600_000);
afterAll(closeAll);

const valueOf = <T,>(answer: CoverageAnswer<T>): T => {
  if (!answer.ok) throw new Error(`expected an answer, got “${answer.error}”`);
  return answer.value;
};
async function measure<T>(key: keyof typeof BUDGETS, label: string, persona: Persona, call: () => Promise<CoverageAnswer<T>>) {
  as(persona);
  const observed = await observeStatements(call);
  const row = { key, label, persona, transactions: observed.transactions, statements: observed.statements.filter((s) => !driverSetUp(s.sql)).length, ms: Math.round(observed.ms) };
  console.log('COVERAGE_ACTIONS_EF42C78B ' + JSON.stringify(row));
  expect(row.transactions, `${label}, ${persona}: transactions`).toBeGreaterThan(0);
  expect(row.transactions, `${label}, ${persona}: transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect(row.statements, `${label}, ${persona}: statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
  return { value: valueOf(observed.result), statements: row.statements };
}

describe('ef42c78b: the coverage actions at 71 companies and 5,000 employments', () => {
  it('cost the same over 71 companies as over one, and name the same table for one employee', async () => {
    const cost: Record<string, Partial<Record<Persona, number>>> = {};
    const note = (what: string, persona: Persona, statements: number) => ((cost[what] ??= {})[persona] = statements);
    // The same employees for all three: executives of the one company, who fit that company's own table as well.
    const asked = { q: 'Fictional', companyIds: [fixture.singleCompanyId], statuses: ['review' as const], tableLineageIds: [type.tables.Executives] };
    let same: unknown;
    for (const persona of PERSONAS) {
      const list = await measure('listEntitlementCoverageAction', 'first page', persona, () => listEntitlementCoverageAction({ leaveTypeId: type.id, asOf, filter: {} }));
      note('list', persona, list.statements);
      expect(list.value.total).toBeGreaterThan(50);
      const next = await measure('listEntitlementCoverageAction', 'next page', persona, () => listEntitlementCoverageAction({ leaveTypeId: type.id, asOf, filter: {}, cursor: list.value.nextCursor }));
      expect(next.value.rows[0].employmentId).not.toBe(list.value.rows[0].employmentId);
      const filtered = await measure('listEntitlementCoverageAction', 'filtered', persona, () => listEntitlementCoverageAction({ leaveTypeId: type.id, asOf, filter: asked }));
      expect(filtered.value.rows.length, 'non-vacuous').toBeGreaterThan(0);
      for (const r of filtered.value.rows) expect(r).toMatchObject({ status: 'review', table: { lineageId: type.tables.Executives } });
      expect(filtered.value.rows, 'the same employees, whoever asks').toEqual((same ??= filtered.value.rows));

      const row = filtered.value.rows[0];
      const p = { leaveTypeId: type.id, employmentId: row.employmentId, asOf };
      const detail = await measure('readEntitlementCoverageAction', 'one employee', persona, () => readEntitlementCoverageAction(p));
      note('detail', persona, detail.statements);
      expect(detail.value).toMatchObject({ ...row, via: 'rule' });
      const rules = await measure('explainEntitlementCoverageAction', 'every table checked', persona, () => explainEntitlementCoverageAction(p));
      note('rules', persona, rules.statements);
      expect(rules.value!.notice).toMatchObject({ verdict: 'resolved', winningTableName: 'Executives', daysAtService: row.entitledDays });
      expect(type.rules.get(rules.value!.winningRuleId!)).toMatch(/^Executives/);
      expect(rules.value!.notice.rules.map((r) => r.name).sort()).toEqual(['Clerks', 'Executives', 'Executives in finance', 'One company']);
      expect(rules.value!.notice.rules.find((r) => r.name === 'Clerks')!.href, 'a rule opens its table').toBe(entitlementTableHref(type.id, type.tables.Clerks));
      const tables = await measure('readEmployeeTablesAction', 'look-up', persona, () => readEmployeeTablesAction({ employmentId: row.employmentId, asOf }));
      note('look-up', persona, tables.statements);
      expect(tables.value!.employee).toMatchObject({ id: row.employmentId, name: row.employeeName, employeeCode: row.employeeCode });
      expect(tables.value!.rows.find((r) => r.leaveTypeId === type.id)).toMatchObject({ tableLineageId: type.tables.Executives, tableName: 'Executives' });
    }
    for (const [what, by] of Object.entries(cost)) {
      expect(by.group, `${what}: 71 companies cost no more than one`).toBeLessThanOrEqual(by.single!);
      expect(by.multi, `${what}: 71 grants cost no more than one`).toBeLessThanOrEqual(by.single!);
    }
  }, 600_000);

  it('an administrator of one company is told nothing about another company\'s employee', async () => {
    const elsewhere = fixture.companyIds.find((id) => id !== fixture.singleCompanyId && id !== b.companyId)!;
    as('group');
    const theirs = valueOf(await listEntitlementCoverageAction({ leaveTypeId: type.id, asOf, filter: { companyIds: [elsewhere] } }));
    expect(theirs.rows.length, 'non-vacuous').toBeGreaterThan(0);
    const p = { leaveTypeId: type.id, employmentId: theirs.rows[0].employmentId, asOf };
    expect(valueOf(await readEntitlementCoverageAction(p))).not.toBeNull();
    expect(valueOf(await explainEntitlementCoverageAction(p))).not.toBeNull();
    expect(valueOf(await readEmployeeTablesAction(p))).not.toBeNull();

    as('single');
    const mine = valueOf(await listEntitlementCoverageAction({ leaveTypeId: type.id, asOf, filter: { companyIds: [elsewhere] } }));
    expect({ rows: mine.rows, total: mine.total }, 'a posted company adds nobody').toEqual({ rows: [], total: 0 });
    expect(valueOf(await listEntitlementCoverageAction({ leaveTypeId: type.id, asOf, filter: { q: theirs.rows[0].employeeCode! } })).total).toBe(0);
    expect(valueOf(await listEntitlementCoverageAction({ leaveTypeId: type.id, asOf, filter: {}, cursor: p.employmentId })).rows, 'their id as a cursor is the first page').toEqual(
      valueOf(await listEntitlementCoverageAction({ leaveTypeId: type.id, asOf, filter: {} })).rows,
    );
    expect(await readEntitlementCoverageAction(p)).toEqual({ ok: true, value: null });
    expect(await explainEntitlementCoverageAction(p)).toEqual({ ok: true, value: null });
    expect(await readEmployeeTablesAction(p)).toEqual({ ok: true, value: null });
  }, 300_000);

  it('refuses somebody who is no administrator, and reads nothing for a forged value', async () => {
    as('group');
    const { rows } = valueOf(await listEntitlementCoverageAction({ leaveTypeId: type.id, asOf, filter: {} }));
    const p = { leaveTypeId: type.id, employmentId: rows[0].employmentId, asOf };

    state.session = { ...fixture.personas.group, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
    for (const call of [
      () => listEntitlementCoverageAction({ leaveTypeId: type.id, filter: {} }),
      () => readEntitlementCoverageAction(p),
      () => explainEntitlementCoverageAction(p),
      () => readEmployeeTablesAction(p),
    ]) {
      const refused = await observeStatements(() => call().then(() => 'answered', (e: Error) => e.message));
      expect(refused.result).toBe('NEXT_REDIRECT /');
      expect(refused.statements, 'nothing was read').toEqual([]);
    }

    as('group');
    const forged = async (call: () => Promise<CoverageAnswer<unknown>>) => {
      const seen = await observeStatements(call);
      expect(seen.statements, 'nothing was read').toEqual([]);
      return seen.result;
    };
    const invalid = { ok: false, error: 'admin.entitlementSelection.errorInvalid' };
    for (const leaveTypeId of ['', 'x', "' or 1=1 --", null as never]) {
      expect(await forged(() => listEntitlementCoverageAction({ leaveTypeId, filter: {} }))).toEqual(invalid);
      expect(await forged(() => readEntitlementCoverageAction({ ...p, leaveTypeId }))).toEqual(invalid);
      expect(await forged(() => explainEntitlementCoverageAction({ ...p, leaveTypeId }))).toEqual(invalid);
      expect(await forged(() => readEntitlementCoverageAction({ ...p, employmentId: leaveTypeId }))).toEqual(invalid);
      expect(await forged(() => readEmployeeTablesAction({ employmentId: leaveTypeId }))).toEqual({ ok: true, value: null });
    }
    expect(await forged(() => listEntitlementCoverageAction({ leaveTypeId: type.id, asOf: '2026-13-45', filter: {} }))).toEqual(invalid);
    expect(await forged(() => listEntitlementCoverageAction({ leaveTypeId: type.id, filter: { statuses: ['paid' as never] } }))).toEqual(invalid);
    expect(await forged(() => listEntitlementCoverageAction({ leaveTypeId: type.id, filter: { gradeIds: ['x'] } }))).toEqual(invalid);
    expect(await forged(() => (listEntitlementCoverageAction as (p?: unknown) => Promise<CoverageAnswer<unknown>>)())).toEqual(invalid);
    // Well-formed ids of nothing.
    expect(await listEntitlementCoverageAction({ leaveTypeId: randomUUID(), filter: {} })).toEqual(invalid);
    expect(await readEntitlementCoverageAction({ ...p, employmentId: randomUUID() })).toEqual({ ok: true, value: null });
    expect(await readEmployeeTablesAction({ employmentId: randomUUID() })).toEqual({ ok: true, value: null });
  }, 300_000);
});
