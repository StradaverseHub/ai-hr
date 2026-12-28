/** ADR 0181 read budget for board ba72bef2 (docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3): checkLeaveTypeWorkflowAction
 *  (app/admin/leave-config/types/leave-type-check-actions.ts), what the Approval Workflow field asks when HR saves a new choice.
 *
 * On the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts, 2,000 employments), as the browser calls it
 * (real modules; session and translations mocked at the Next.js edge only). It proves: nothing exceeds BUDGETS; the group's 71
 * companies, their assignments and their employees cost no more statements than an account where only one company has anything
 * assigned, so nothing is read per company, per assignment or per employee; no exclusive lock and nothing written; and somebody
 * who may not choose is refused before anything is read. Every measurement is one `WORKFLOWCHOICEBA72BEF2_BUDGET {json}` line. All
 * names are invented. */
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }) }));
vi.mock('../lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session, getBrowserCommandSession: async () => state.session }));

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { checkLeaveTypeWorkflowAction } from '../app/admin/leave-config/types/leave-type-check-actions';
import { createApprovalTemplate } from '../core/leave-approval-template';
import { convertLeaveApprovalRules } from '../core/leave-approval-rules';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';

/** One read of the comparison (at most seven statements inside it) and one of the names of the people its steps name. Budgets
 *  only go down; raising one needs an ADR note (ADR 0181 or ADR-0057). */
const BUDGET = { transactions: 2, statements: 16 };
let b: Base, fixture: ScaleFixture, chosen: string, assigned: string[], named: string;
const group = (): SessionContext => ({ ...fixture.personas.group });
const driverSetUp = (text: string) => /^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 2000, events: 200 });
  [{ id: named }] = await owner.db.select({ id: schema.employment.id }).from(schema.employment).where(eq(schema.employment.companyId, fixture.companyIds[1]!)).limit(1);
  const make = async (name: string, levels: unknown[]) => (await createApprovalTemplate(group(), { name, description: null, levels })).id;
  chosen = await make('Fictional chosen', ['direct_manager', 'department_head', { kind: 'specific_employee', employmentId: named }]);
  assigned = [await make('Fictional short', ['direct_manager']), await make('Fictional long', ['department_head', 'payroll'])];
}, 600_000);
afterAll(closeAll);

async function measure(label: string, choice: string | null) {
  state.session = group();
  const observed = await observeStatements(() => checkLeaveTypeWorkflowAction(b.annualLeaveTypeId, choice));
  const sent = observed.statements.filter((s) => !driverSetUp(s.sql));
  const row = { label, transactions: observed.transactions, statements: sent.length, ms: Math.round(observed.ms) };
  console.log('WORKFLOWCHOICEBA72BEF2_BUDGET ' + JSON.stringify(row));
  expect(row.transactions, label).toBeGreaterThan(0);
  expect.soft(row.transactions, label).toBeLessThanOrEqual(BUDGET.transactions);
  expect.soft(row.statements, label).toBeLessThanOrEqual(BUDGET.statements);
  expect(sent.filter((s) => /pg_(try_)?advisory|_lock\(|for update/i.test(s.sql)), `${label}: no lock`).toEqual([]);
  expect(sent.filter((s) => /^\s*(insert|update|delete)\b/i.test(s.sql)), `${label}: nothing written`).toEqual([]);
  if (!observed.result.ok) throw new Error(observed.result.error);
  return { ...observed.result, row };
}
/** Four assignments for each of these companies: two for everyone by number of days, one for a department, one for one leave type. */
const assignTo = (companyIds: string[]) => owner.db.insert(schema.leaveApprovalPolicy).values(companyIds.flatMap((companyId) => [
  { tenantId: b.tenantId, companyId, levels: [], templateId: assigned[0], maxDays: 2 },
  { tenantId: b.tenantId, companyId, levels: [], templateId: assigned[1], minDays: 3 },
  { tenantId: b.tenantId, companyId, levels: ['hr_admin'], employmentType: 'full_time' as const, minDays: 10 },
  { tenantId: b.tenantId, companyId, levels: [], templateId: assigned[0], leaveTypeId: b.annualLeaveTypeId, minDays: 20 },
]) as never);

describe('ba72bef2 at group scale (71 companies, 2,000 employments)', () => {
  it('the comparison costs the same for assignments in every company as in one, and says every company', async () => {
    await assignTo([fixture.companyIds[0]!]);
    const one = await measure('assignments in one company', chosen);
    await assignTo(fixture.companyIds.slice(1));
    const all = await measure('assignments in every company', chosen);
    expect(all.row.statements).toBeLessThanOrEqual(one.row.statements);
    expect(all.changed.flatMap((row) => row.companies).length + all.unchanged).toBe((await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from company where tenant_id=${b.tenantId}::uuid and archived_at is null`))[0]!.n);
    expect(all.unchanged).toBe(0);
    expect(all.changed.flatMap((row) => row.companies).length).toBeGreaterThan(60);
    expect(all.changed.some((row) => row.now.length > 1), 'non-vacuous: the assignments were asked').toBe(true);
  }, 300_000);

  it('somebody who may not choose is refused before anything is read', async () => {
    for (const persona of ['multi', 'single'] as const) {
      state.session = { ...fixture.personas[persona] };
      const observed = await observeStatements(() => checkLeaveTypeWorkflowAction(b.annualLeaveTypeId, chosen));
      expect(observed.result).toEqual({ ok: false, error: 'admin.leaveTypeWorkflow.refused.notAllowed' });
      expect(observed.statements.filter((s) => /leave_type|leave_approval/.test(s.sql))).toEqual([]);
    }
    state.session = { ...adminCtx(b), roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
    const observed = await observeStatements(() => checkLeaveTypeWorkflowAction(b.annualLeaveTypeId, chosen).catch((e: Error) => e.message));
    expect(observed.result).toMatch(/^NEXT_REDIRECT/);
    expect(observed.statements.filter((s) => /leave_type|leave_approval/.test(s.sql))).toEqual([]);
  });

  it('an account on priority rules is within the same budget', async () => {
    await owner.db.delete(schema.leaveApprovalPolicy).where(eq(schema.leaveApprovalPolicy.tenantId, b.tenantId));
    expect((await convertLeaveApprovalRules(group(), { apply: true })).applied).toBe(true);
    await measure('priority rules', chosen);
    await measure('no choice', null);
  }, 300_000);
});
