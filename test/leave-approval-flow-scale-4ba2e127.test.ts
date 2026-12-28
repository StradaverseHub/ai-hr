/**
 * Board 4ba2e127 — Request on Behalf's "who will approve" at group scale (ADR 0181; docs/SCALE-AND-RELEASE-RULES.md): the
 * fictional 71-company group with 3,000 employments, asked by the group's administrator, an administrator given all 71
 * companies one by one, and the administrator of one company. The statements do not grow with what the caller may see, no
 * single statement is slow, and nothing waits for or takes a lock. The time in the database is printed as
 * `LEAVE_APPROVAL_FLOW_SCALE {json}`. All names are invented.
 */
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-pathname': '/leave/on-behalf/request' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en', getTranslations: async () => (key: string) => key }));
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), redirect: vi.fn() }));
vi.mock('../lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session, getBrowserCommandSession: async () => state.session }));

import * as schema from '../db/schema';
import { previewLeaveOnBehalfApprovalFlowAction } from '../app/leave/on-behalf/actions';
import { setReportingLine } from '../core/org';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { explainStatements, observeStatements } from './helpers/statement-observer';

let b: Base, fixture: ScaleFixture, subject: string, superior: string;
beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 3000, events: 200 });
  const personaPeople = Object.values(fixture.personas).map((persona) => persona.personId);
  const staff = (await owner.db.select({ id: schema.employment.id, personId: schema.employment.personId }).from(schema.employment)
    .where(and(eq(schema.employment.tenantId, b.tenantId), eq(schema.employment.companyId, fixture.singleCompanyId))).orderBy(schema.employment.id))
    .filter((row) => fixture.activeEmploymentIds.includes(row.id) && !personaPeople.includes(row.personId));
  expect(staff.length, 'the one-company administrator has staff').toBeGreaterThan(1);
  [subject, superior] = [staff[0]!.id, staff[1]!.id];
  await setReportingLine(adminCtx(b), { subordinateEmploymentId: subject, managerEmploymentId: superior, lineType: 'administrative', validFrom: '2024-01-01' });
  await owner.db.execute(sql`analyze public.employment, public.person, public.company, public.assignment, public.reporting_line, public.leave_approval_template, public.leave_approval_policy, public.app_user, public.role_assignment`);
}, 600_000); // 3,000 employments
afterAll(closeAll);

describe('Request on Behalf at group scale', () => {
  it('the same answer and the same statements for 71 companies as for one, each statement quick', async () => {
    const [named] = await owner.db.select({ name: schema.person.fullName }).from(schema.employment).innerJoin(schema.person, eq(schema.person.id, schema.employment.personId)).where(eq(schema.employment.id, superior));
    const counts: number[] = [];
    for (const persona of ['group', 'multi', 'single'] as const) {
      state.session = { ...fixture.personas[persona] };
      const ask = () => previewLeaveOnBehalfApprovalFlowAction({ employmentId: subject, leaveTypeId: b.annualLeaveTypeId, days: 2, durationType: 'full_day' });
      await ask(); // the first call of a process also reads what is kept for later calls
      const observed = await observeStatements(ask);
      expect(observed.result).toMatchObject({ state: 'flow', parts: [{ levels: [{ approvers: [{ type: 'person', name: named!.name }] }, { approvers: [{ type: 'role', role: 'hr_admin' }] }] }] });
      expect(observed.transactions).toBe(1);
      const explained = await explainStatements(observed.statements);
      const times = explained.map((e) => e.executionMs ?? 0);
      console.info(`LEAVE_APPROVAL_FLOW_SCALE ${JSON.stringify({ persona, statements: observed.statements.length, databaseMs: Math.round(times.reduce((sum, ms) => sum + ms, 0)), slowestMs: Math.max(...times), slowest: explained[times.indexOf(Math.max(...times))]?.sql.slice(0, 120) })}`);
      expect(explained.filter((e) => e.error && e.error !== 'not a read')).toEqual([]);
      expect(Math.max(...times), 'no statement reads the whole group').toBeLessThan(250);
      counts.push(observed.statements.length);
    }
    expect(new Set(counts).size, `statements per persona: ${counts.join(', ')}`).toBe(1);
  }, 300_000); // three personas over 3,000 employments
});
