/**
 * ADR 0181 access-rule timing for migrations 10720, 10730 and 10740 (Performance Year-End), on the fictional 71-company / 1,000-employment
 * group fixture (buildScaleFixture), with one Year-End row or more for EVERY employment.
 *
 * They create new tables with new rules and change no existing table or rule, so there is no old text to time beside the new one. Two rules
 * exist: an administrator with no company (app.onehr_admin(NULL)), and the tenant-wide super admin (app.onehr_ye_super()). What is checked
 * is WHO gets the rows, that each read of the whole tenant stays inside its limit, and that the access answers are asked once per
 * statement, never per row. 10740's queue has no application policy at all: its one door, app.onehr_ye_repin_ask, is timed with
 * everyone in one call. Every measurement is one `POLICY_TIMING_10720 {json}` line. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as s from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';

const LIMITS = { readMs: 400, writeMs: 1500, planningMs: 400 };
type Role = 'hr_admin' | 'super_admin' | 'employee';
type PlanNode = { 'Node Type': string; 'Parent Relationship'?: string; 'Subplan Name'?: string; 'Actual Rows'?: number; 'Actual Loops'?: number; Plans?: PlanNode[] };
const ROLLBACK = new Error('rolled back on purpose');
/** Rows per employment. The first four are the administrator's to read, the rest the super admin's alone. */
const ADMIN_READS = { onehr_ye_person: 1, onehr_ye_kpi_target: 3, onehr_ye_result_release: 1, onehr_ye_cycle_participant: 1 } as const;
const SUPER_READS = { onehr_ye_result_pin: 1, onehr_ye_kpi_result: 3, onehr_ye_response: 5 } as const;
let b: Base;
let fixture: ScaleFixture;
const sessions: Record<string, SessionContext> = {};
let people = 0;

async function login(name: string, role: Role, companyId: string | null): Promise<SessionContext> {
  const [person] = await owner.db.insert(s.person).values({ tenantId: b.tenantId, fullName: `Fictional ${name}`, primaryEmail: `${randomUUID()}@fixture.test` }).returning({ id: s.person.id });
  await owner.db.insert(s.employment).values({ tenantId: b.tenantId, personId: person.id, companyId: b.companyId, employeeCode: `YE-${name}`, hiredOn: '2020-01-01' });
  const [user] = await owner.db.insert(s.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId: person.id }).returning({ id: s.appUser.id });
  await owner.db.insert(s.roleAssignment).values({ tenantId: b.tenantId, appUserId: user.id, role, companyId });
  return { ...fixture.personas.group, userId: user.id, personId: person.id, roles: [role], grants: [{ role, companyId }] };
}
const walk = (node: PlanNode, out: PlanNode[] = []): PlanNode[] => { out.push(node); for (const child of node.Plans ?? []) walk(child, out); return out; };

async function timed(label: string, ctx: SessionContext, statement: ReturnType<typeof sql>, rows: number, limit: number, ruled = true) {
  let read: { Plan: PlanNode; 'Execution Time': number; 'Planning Time': number } | null = null;
  await withTenant(ctx, async (tx) => {
    const [row] = Array.from(await tx.execute<{ 'QUERY PLAN': [NonNullable<typeof read>] }>(sql`explain (analyze, buffers, format json) ${statement}`));
    read = row['QUERY PLAN'][0];
    throw ROLLBACK;
  }).catch((error) => { if (error !== ROLLBACK) throw error; });
  const plan = read as unknown as { Plan: PlanNode; 'Execution Time': number; 'Planning Time': number };
  const nodes = walk(plan.Plan);
  const found = (nodes[0]['Actual Rows'] ?? 0) * (nodes[0]['Actual Loops'] ?? 1);
  console.log('POLICY_TIMING_10720 ' + JSON.stringify({ label, rows: found, executionMs: plan['Execution Time'], planningMs: plan['Planning Time'] }));
  expect(found, `${label}: rows`).toBe(rows);
  expect(plan['Execution Time'], `${label}: execution ms`).toBeLessThanOrEqual(limit);
  expect(plan['Planning Time'], `${label}: planning ms`).toBeLessThanOrEqual(LIMITS.planningMs);
  if (!ruled) return;
  const once = nodes.filter((node) => node['Subplan Name']?.startsWith('InitPlan'));
  expect(once.length, `${label}: the access answers are asked per statement`).toBeGreaterThan(0);
  expect(once.filter((node) => (node['Actual Loops'] ?? 0) > 1), `${label}: and never per row`).toEqual([]);
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  Object.assign(sessions, {
    superAdmin: await login('super', 'super_admin', null), groupAdmin: await login('admin', 'hr_admin', null),
    companyAdmin: await login('unit', 'hr_admin', fixture.singleCompanyId), staff: await login('staff', 'employee', null),
  });
  const t = sql`${b.tenantId}::uuid`;
  await owner.db.execute(sql`insert into onehr_ye_person (tenant_id, id, employment_id, role, full_name, business_group, company)
    select tenant_id, row_number() over (order by id), id, 'user', 'Fictional person', 'Fictional group', 'Fictional unit' from employment where tenant_id = ${t}`);
  await owner.db.execute(sql`insert into onehr_ye_cycle (tenant_id, id, name, is_active, year, half) values (${t}, 1, 'Fictional Year-End', 1, 2030, 2)`);
  await owner.db.execute(sql`insert into onehr_ye_cycle_participant (tenant_id, cycle_id, subject_id, mode) select tenant_id, 1, id, 'add' from onehr_ye_person where tenant_id = ${t}`);
  await owner.db.execute(sql`insert into onehr_ye_result_release (tenant_id, cycle_id, subject_id, kind) select tenant_id, 1, id, 'pm' from onehr_ye_person where tenant_id = ${t}`);
  await owner.db.execute(sql`insert into onehr_ye_result_pin (tenant_id, cycle_id, subject_id, kind, band) select tenant_id, 1, id, 'pm', 'ME' from onehr_ye_person where tenant_id = ${t}`);
  await owner.db.execute(sql`insert into onehr_ye_kpi_target (tenant_id, id, cycle_id, subject_id, business_group, weightage, method) select tenant_id, id * 10 + p, 1, id, 'Fictional group', 30, 'more' from onehr_ye_person cross join generate_series(1, 3) p where tenant_id = ${t}`);
  await owner.db.execute(sql`insert into onehr_ye_kpi_result (tenant_id, kpi_target_id, actual_value) select tenant_id, id, 1 from onehr_ye_kpi_target where tenant_id = ${t}`);
  await owner.db.execute(sql`insert into onehr_ye_response (tenant_id, assignment_id, statement_id, answer) select tenant_id, id, p, 'yes' from onehr_ye_person cross join generate_series(1, 5) p where tenant_id = ${t}`);
  await owner.db.execute(sql.raw(`analyze ${[...Object.keys(ADMIN_READS), ...Object.keys(SUPER_READS), 'onehr_ye_cycle'].join(', ')}`));
  people = Number(Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from onehr_ye_person where tenant_id = ${t}`))[0].n);
  expect(people).toBeGreaterThan(1000);
}, 300_000);
afterAll(closeAll);

describe('10720 and 10730: the Year-End rules at group scale', () => {
  it('gives the whole tenant to an administrator with no company, and what holds a result to the super admin alone', async () => {
    const seen: Record<string, number[]> = {};
    for (const [name, ctx] of Object.entries(sessions)) {
      seen[name] = await withTenant(ctx, async (tx) => {
        const out: number[] = [];
        for (const table of ['onehr_ye_person', 'onehr_ye_result_pin']) out.push(Number(Array.from(await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(table)}`))[0].n));
        return out;
      });
    }
    expect(seen).toEqual({ superAdmin: [people, people], groupAdmin: [people, 0], companyAdmin: [0, 0], staff: [0, 0] });
  }, 300_000);

  it('read: every table for the whole tenant in one bounded statement', async () => {
    for (const [table, each] of Object.entries(ADMIN_READS))
      for (const name of ['superAdmin', 'groupAdmin']) await timed(`read ${table} ${name}`, sessions[name], sql`select * from ${sql.identifier(table)}`, people * each, LIMITS.readMs);
    for (const [table, each] of Object.entries(SUPER_READS)) await timed(`read ${table} superAdmin`, sessions.superAdmin, sql`select * from ${sql.identifier(table)}`, people * each, LIMITS.readMs);
  }, 300_000);

  it('write: releasing the whole tenant checks the rule once', async () => {
    await timed('release superAdmin', sessions.superAdmin, sql`insert into onehr_ye_result_release (tenant_id, cycle_id, subject_id, kind) select tenant_id, 1, id, 'pot' from onehr_ye_person returning subject_id`, people, LIMITS.writeMs);
  }, 300_000);
});

describe('10740: asking for a re-pin', () => {
  it('is closed to the application, and its one door stays inside its limit for everyone at once', async () => {
    await expect(withTenant(sessions.superAdmin, (tx) => tx.execute(sql`select * from onehr_ye_repin_queue`))).rejects.toThrow();
    await timed('ask superAdmin', sessions.superAdmin, sql`select app.onehr_ye_repin_ask(1, (select array_agg(id) from onehr_ye_person), 'pm_final_band', null, 1)`, 1, LIMITS.writeMs, false);
  }, 300_000);
});
