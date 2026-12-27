/**
 * ADR 0181 access-rule timing for migration 10710 (db/migrations/10710_performance_core_record.sql, PR 718), on the fictional
 * 71-company / 1,000-employment group fixture (buildScaleFixture), with three KPI lines, a plan and a result for EVERY employment.
 *
 * 10710 creates four new tables with new rules and changes no existing table or rule, so there is no old text to time beside the
 * new one. What is compared is WHO: the rule finds the performance and compensation partner's people once per statement
 * (app.onehr_core_partner_employment_ids), where performance_goal asks app.can_admin_perfcomp_employment for every row. For each
 * session below the two must name exactly the same people, and a payroll partner must gain nobody. Each read and the super
 * admin's correction then stays inside its limit, with the access answers asked once and never per row. Every measurement is one
 * `POLICY_TIMING_10710 {json}` line. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as s from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';

const LIMITS = { readMs: 400, writeMs: 1500, planningMs: 400 };
type Role = 'hr_admin' | 'super_admin' | 'performance_comp_partner' | 'performance_partner' | 'payroll_partner' | 'employee';
type PlanNode = { 'Node Type': string; 'Parent Relationship'?: string; 'Subplan Name'?: string; 'Actual Rows'?: number; 'Actual Loops'?: number; Plans?: PlanNode[] };
const ROLLBACK = new Error('rolled back on purpose');
const READS = ['onehr_kpi_line', 'onehr_kpi_plan', 'onehr_result_history'] as const;
let b: Base;
let fixture: ScaleFixture;
const sessions: Record<string, SessionContext> = {};
let everyone = 0;
let inOne = 0;

/** A login of its own with one stored role, and the session that role gives. Its employment is in the group company. */
async function login(name: string, role: Role, companyId: string | null): Promise<SessionContext> {
  const [person] = await owner.db.insert(s.person).values({ tenantId: b.tenantId, fullName: `Fictional ${name}`, primaryEmail: `${randomUUID()}@fixture.test` }).returning({ id: s.person.id });
  await owner.db.insert(s.employment).values({ tenantId: b.tenantId, personId: person.id, companyId: b.companyId, employeeCode: `PC-${name}`, hiredOn: '2020-01-01' });
  const [user] = await owner.db.insert(s.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId: person.id }).returning({ id: s.appUser.id });
  await owner.db.insert(s.roleAssignment).values({ tenantId: b.tenantId, appUserId: user.id, role, companyId });
  return { ...fixture.personas.group, userId: user.id, personId: person.id, roles: [role], grants: [{ role, companyId }] };
}
const count = async (query: ReturnType<typeof sql>) => Number(Array.from(await owner.db.execute<{ n: number }>(query))[0].n);
const walk = (node: PlanNode, out: PlanNode[] = []): PlanNode[] => { out.push(node); for (const child of node.Plans ?? []) walk(child, out); return out; };

async function timed(label: string, ctx: SessionContext, statement: ReturnType<typeof sql>, rows: number, limit: number) {
  let read: { Plan: PlanNode; 'Execution Time': number; 'Planning Time': number } | null = null;
  await withTenant(ctx, async (tx) => {
    const [row] = Array.from(await tx.execute<{ 'QUERY PLAN': [NonNullable<typeof read>] }>(sql`explain (analyze, buffers, format json) ${statement}`));
    read = row['QUERY PLAN'][0];
    throw ROLLBACK;
  }).catch((error) => { if (error !== ROLLBACK) throw error; });
  const plan = read as unknown as { Plan: PlanNode; 'Execution Time': number; 'Planning Time': number };
  const nodes = walk(plan.Plan);
  const top = nodes[0]['Node Type'] === 'ModifyTable' ? nodes[0].Plans!.filter((node) => node['Parent Relationship'] === 'Outer') : [nodes[0]];
  const found = top.reduce((sum, node) => sum + (node['Actual Rows'] ?? 0) * (node['Actual Loops'] ?? 1), 0);
  console.log('POLICY_TIMING_10710 ' + JSON.stringify({ label, rows: found, executionMs: plan['Execution Time'], planningMs: plan['Planning Time'] }));
  expect(found, `${label}: rows`).toBe(rows);
  expect(plan['Execution Time'], `${label}: execution ms`).toBeLessThanOrEqual(limit);
  expect(plan['Planning Time'], `${label}: planning ms`).toBeLessThanOrEqual(LIMITS.planningMs);
  const once = nodes.filter((node) => node['Subplan Name']?.startsWith('InitPlan'));
  expect(once.length, `${label}: the access answers are asked per statement`).toBeGreaterThan(0);
  expect(once.filter((node) => (node['Actual Loops'] ?? 0) > 1), `${label}: and never per row`).toEqual([]);
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  const unit = fixture.singleCompanyId;
  Object.assign(sessions, {
    groupAdmin: fixture.personas.group, manyCompanyAdmin: fixture.personas.multi, companyAdmin: fixture.personas.single,
    superAdmin: await login('super', 'super_admin', null),
    partnerOfOne: await login('partner-one', 'performance_comp_partner', unit),
    partnerOfAll: await login('partner-all', 'performance_comp_partner', null),
    partnerFromAbove: await login('partner-top', 'performance_comp_partner', b.companyId),
    otherPartner: await login('partner-pt', 'performance_partner', unit),
    payrollPartner: await login('payroll', 'payroll_partner', unit),
    staff: await login('staff', 'employee', null),
  });
  await owner.db.execute(sql`insert into onehr_kpi_line (tenant_id, employment_id, year, position, kpi_name, method, weight, source_ref)
    select e.tenant_id, e.id, 2027, p, 'Fictional KPI ' || p, 'more', 30, 'fixture:' || p from employment e cross join generate_series(1, 3) p where e.tenant_id = ${b.tenantId}::uuid`);
  await owner.db.execute(sql`insert into onehr_kpi_plan (tenant_id, employment_id, year, experience_70, source_ref) select tenant_id, id, 2027, 'Fictional plan', 'fixture' from employment where tenant_id = ${b.tenantId}::uuid`);
  await owner.db.execute(sql`insert into onehr_result_history (tenant_id, employment_id, cycle_label, kind, band, source_ref) select tenant_id, id, '2026 Year-End', 'pm', 'ME', 'fixture' from employment where tenant_id = ${b.tenantId}::uuid`);
  await owner.db.execute(sql`analyze public.employment, public.onehr_kpi_line, public.onehr_kpi_plan, public.onehr_result_history`);
  everyone = await count(sql`select count(*)::int as n from employment where tenant_id = ${b.tenantId}::uuid`);
  inOne = await count(sql`select count(*)::int as n from employment where tenant_id = ${b.tenantId}::uuid and company_id = ${unit}::uuid`);
  expect(everyone).toBeGreaterThan(1000);
  expect(inOne).toBeGreaterThan(0);
  expect(inOne).toBeLessThan(everyone / 2);
}, 300_000);
afterAll(closeAll);

describe('10710: the Performance Core rules at group scale', () => {
  it('names exactly the people the per-row rule of performance_goal names, for every kind of session', async () => {
    const ids = Array.from(await owner.db.execute<{ id: string }>(sql`select id from employment where tenant_id = ${b.tenantId}::uuid`)).map((row) => row.id);
    const seen: Record<string, number> = {};
    for (const [name, ctx] of Object.entries(sessions)) {
      const { now, before } = await withTenant(ctx, async (tx) => ({
        now: Array.from(await tx.execute<{ id: string }>(sql`select employment_id as id from onehr_kpi_plan order by 1`)).map((row) => row.id),
        before: Array.from(await tx.execute<{ id: string }>(sql`select id from unnest(${sql.param(ids)}::uuid[]) as t(id)
          where id = any ((select app.visible_employment_ids())::uuid[]) or app.can_admin_perfcomp_employment(id) order by 1`)).map((row) => row.id),
      }));
      expect(now, name).toEqual(before);
      seen[name] = now.length;
    }
    // Counted by the owner, not by either rule. A session outside the company it holds also reads its own record.
    expect(seen).toEqual({
      groupAdmin: everyone, manyCompanyAdmin: everyone, companyAdmin: inOne + 1, superAdmin: everyone,
      partnerOfOne: inOne + 1, partnerOfAll: everyone, partnerFromAbove: everyone, otherPartner: 1, payrollPartner: 1, staff: 1,
    });
  }, 300_000);

  it('read: every table for the whole reach in one bounded statement', async () => {
    const people: Record<string, number> = { groupAdmin: everyone, manyCompanyAdmin: everyone, companyAdmin: inOne + 1, partnerOfOne: inOne + 1, partnerOfAll: everyone, staff: 1 };
    for (const [name, rows] of Object.entries(people))
      for (const table of READS) await timed(`read ${table} ${name}`, sessions[name], sql`select * from ${sql.identifier(table)}`, table === 'onehr_kpi_line' ? rows * 3 : rows, LIMITS.readMs);
  }, 300_000);

  it('correct: the super admin reaches every line, and nobody else reaches one', async () => {
    const change = sql`update onehr_kpi_line set weight = 40, updated_at = now()`;
    await timed('correct superAdmin', sessions.superAdmin, change, everyone * 3, LIMITS.writeMs);
    for (const name of ['groupAdmin', 'companyAdmin', 'partnerOfAll', 'payrollPartner', 'staff'])
      expect(Array.from(await withTenant(sessions[name], (tx) => tx.execute(sql`${change} returning id`))), name).toEqual([]);
  }, 300_000);
});
