/** ADR 0181 access-rule timing evidence for migration 11060 (db/migrations/11060_leave_workflow_order.sql, board 86f2a191): the rules of
 * the three new tables and the three RESTRICTIVE write rules added to leave_approval_template, timed with explain (analyze, buffers) on
 * the fictional 71-company / 1,000-employment group fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts), with fifty
 * active workflows and twenty archived ones: some for all companies, some naming all 71, most naming one or two.
 *
 * THE RULES
 *  - reading any of the three tables is `tenant_id = app.current_tenant_id()`: the resolver of every session reads them;
 *  - writing a workflow or its companies asks whether every company of the workflow is the administrator's. The administrator's
 *    companies are `(SELECT app.admin_company_ids())`, which takes no column of the row, so it runs once per statement; a workflow's own
 *    companies are found by the primary key of leave_approval_template_company.
 * No SELECT rule of a table that existed before is touched, so no read of leave_approval_template costs more than it did.
 *
 * Every statement is sent by its own user in the application role and rolled back. For each it asserts the rows are exactly the
 * authorised ones (from the fixture's own record, not from the database's answer), that nothing which takes no column of the row runs
 * more than once, that a workflow's companies are looked up at most once per row, and that execution, planning and shared buffers stay
 * within PLAN_LIMITS. Every plan is printed as one `POLICY_TIMING_11060 {json}` line. All names are invented. */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { uuidArrayParam } from '../db/sql-arrays';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { isIdentityStatement, observeStatements, type Captured } from './helpers/statement-observer';
import { explainSteady } from './helpers/steady-explain';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole statement), from the first
 * CI measurement (focused run 52505422925) with room for variance: 38 ms, 0.8 ms and 2,325 buffers at most, and 4,904 for Save Order.
 * Save Order is the one that asks for the administrator's companies four times, of the old row and of the new one, each for "all
 * companies" and for named ones. Each is answered once per statement, in about 850 buffers for an administrator with 71 grants. */
const PLAN_LIMITS = { executionMs: 150, planningMs: 50, buffers: 3000 };
const ORDER_SAVE_BUFFERS = 6000;
const ACTIVE = 50, ARCHIVED = 20;

type Workflow = { id: string; active: boolean; allCompanies: boolean; companyIds: readonly string[] };
let b: Base, fixture: ScaleFixture, workflows: Workflow[], blank: string;

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  const { companyIds: all, singleCompanyId: single } = fixture, others = all.filter((id) => id !== single);
  // 0–9 all companies, 10–14 all 71 by name, 15–17 the one company, then one or two of the others; the archived ones the same way.
  const companiesOf = (i: number): readonly string[] => i < 10 ? [] : i < 15 ? all : i < 18 ? [single] : i % 5 === 0 ? [single, others[i]] : i % 2 ? [others[i]] : [others[i], others[i + 1]];
  const plan = [...Array.from({ length: ACTIVE }, (_, i) => ({ active: true, i })), ...Array.from({ length: ARCHIVED }, (_, i) => ({ active: false, i }))];
  workflows = plan.map(({ active, i }) => ({ id: randomUUID(), active, allCompanies: i < 10, companyIds: companiesOf(i) }));
  await owner.db.insert(schema.leaveApprovalTemplate).values(workflows.map((w, n) => ({
    id: w.id, tenantId: b.tenantId, name: `Fictional Workflow ${n + 1}`, levels: ['direct_manager', 'hr_admin'], active: w.active, code: `WF-${n + 1}`, priority: w.active ? n + 1 : null,
    allCompanies: w.allCompanies, eligibility: n % 3 ? {} : { groups: [{ departmentIds: [b.deptA] }] } })));
  await owner.db.insert(schema.leaveApprovalTemplateCompany).values(workflows.flatMap((w) => w.companyIds.map((companyId) => ({ templateId: w.id, companyId, tenantId: b.tenantId }))));
  await owner.db.insert(schema.leaveApprovalWorkflowOrder).values({ tenantId: b.tenantId });
  // One that names no company yet, as between the two writes that add a workflow.
  blank = (await owner.db.insert(schema.leaveApprovalTemplate).values({ tenantId: b.tenantId, name: 'Fictional Blank', levels: ['hr_admin'], code: 'BLANK', priority: 900 })
    .returning({ id: schema.leaveApprovalTemplate.id }))[0]!.id;
  await owner.client.unsafe('analyze public.leave_approval_template, public.leave_approval_template_company, public.leave_approval_workflow_order, public.company, public.app_user, public.role_assignment');
}, 300_000);
afterAll(closeAll);

type PlanNode = { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; 'Subplan Name'?: string; 'Actual Rows'?: number; 'Actual Loops'?: number;
  'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number; Filter?: string; Plans?: PlanNode[] };
const nodes = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(nodes)];
const ROLLBACK = new Error('rolled back on purpose');
/** The SQLSTATE anywhere in an error's cause chain (drizzle wraps the driver's error). */
function sqlState(error: unknown): string | null {
  for (let depth = 0, value = error; depth < 8 && value && typeof value === 'object'; depth++) { const e = value as { code?: unknown; cause?: unknown }; if (typeof e.code === 'string') return e.code; value = e.cause; }
  return null;
}
type Persona = { label: string; ctx: SessionContext; companyIds: readonly string[] };
const personas = (): Persona[] => [
  { label: 'group administrator, all 71 companies', ctx: fixture.personas.group, companyIds: fixture.companyIds },
  { label: 'administrator granted all 71 companies', ctx: fixture.personas.multi, companyIds: fixture.companyIds },
  { label: 'company-scoped administrator, one company', ctx: fixture.personas.single, companyIds: [fixture.singleCompanyId] },
];
/** From the fixture's own record: every company of the workflow is theirs, and "all companies" is only for whoever has every one. */
const mineOf = (p: Persona) => (w: Workflow) => w.allCompanies ? p.companyIds.length === fixture.companyIds.length : w.companyIds.every((id) => p.companyIds.includes(id));

/** Sends one statement as this person, rolls it back, and answers what it returned and what it was. */
async function sent(ctx: SessionContext, statement: SQL): Promise<{ rows: Record<string, unknown>[]; identity: Captured; statement: Captured }> {
  let rows: Record<string, unknown>[] = [];
  const observed = await observeStatements(() => withTenant(ctx, async (tx) => { rows = Array.from(await tx.execute(statement)) as Record<string, unknown>[]; throw ROLLBACK; })
    .catch((error) => { if (error !== ROLLBACK) throw error; }));
  const identity = observed.statements.find((s) => isIdentityStatement(s.sql)), last = observed.statements.at(-1)!;
  expect(identity, 'its identity statement').toBeTruthy();
  expect(isIdentityStatement(last.sql)).toBe(false);
  return { rows, identity: identity!, statement: last };
}
async function timed(label: string, p: Persona, statement: SQL, expected: { table: string; rows: number; initPlans: number; buffers?: number }) {
  const one = await sent(p.ctx, statement);
  expect(one.rows.length, `${label} | ${p.label}: exactly the authorised rows`).toBe(expected.rows);
  const explained = await explainSteady<PlanNode>(one.identity, one.statement);
  const name = `${label} | ${p.label}`, all = nodes(explained.plan);
  const buffers = (explained.plan['Shared Hit Blocks'] ?? 0) + (explained.plan['Shared Read Blocks'] ?? 0);
  console.log('POLICY_TIMING_11060 ' + JSON.stringify({ label: name, executionMs: Math.round(explained.executionMs * 100) / 100, planningMs: Math.round(explained.planningMs * 100) / 100, buffers,
    nodes: all.map((n) => ({ node: n['Node Type'], relation: n['Relation Name'] ?? n['Index Name'] ?? null, subplan: n['Subplan Name'] ?? null, rows: n['Actual Rows'] ?? 0, loops: n['Actual Loops'] ?? 0, filter: n.Filter ? n.Filter.slice(0, 240) : null })) }));
  expect(explained.profile, `${name}: the application role under row security`).toEqual({ role: 'ai_hr_app', bypass: false, rowSecurity: 'on', jit: 'off' });
  expect(all.some((n) => n['Relation Name'] === expected.table), `${name}: the plan names ${expected.table}`).toBe(true);
  const loops = (of: PlanNode[]) => Math.max(0, ...of.map((n) => n['Actual Loops'] ?? 0));
  const initPlans = all.filter((n) => /^InitPlan/.test(n['Subplan Name'] ?? ''));
  expect(initPlans.length, `${name}: the administrator's companies are an InitPlan`).toBeGreaterThanOrEqual(expected.initPlans);
  expect(loops(initPlans), `${name}: every InitPlan runs once`).toBeLessThanOrEqual(1);
  expect(loops(all.filter((n) => n['Relation Name'] === 'company')), `${name}: the companies are read once`).toBeLessThanOrEqual(1);
  expect(loops(all), `${name}: at most one lookup per row`).toBeLessThanOrEqual(Math.max(1, ACTIVE + ARCHIVED + 1, fixture.companyIds.length));
  expect(explained.executionMs, `${name}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS.executionMs);
  expect(explained.planningMs, `${name}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS.planningMs);
  expect(buffers, `${name}: shared buffers`).toBeLessThanOrEqual(expected.buffers ?? PLAN_LIMITS.buffers);
  return one.rows;
}
const idsOf = (rows: Record<string, unknown>[]) => rows.map((row) => String(row.id)).sort();

describe('11060 rules of the ordered workflows at group scale (71 companies, 70 workflows)', () => {
  it('everybody of the account reads the order and the companies of every workflow', async () => {
    const links = workflows.reduce((n, w) => n + w.companyIds.length, 0);
    expect(links).toBeGreaterThan(500);
    for (const p of personas()) {
      await timed('order read', p, sql`select tenant_id::text as id, version from public.leave_approval_workflow_order`, { table: 'leave_approval_workflow_order', rows: 1, initPlans: 0 });
      await timed('companies read', p, sql`select template_id::text as id, company_id::text from public.leave_approval_template_company`, { table: 'leave_approval_template_company', rows: links, initPlans: 0 });
    }
  }, 300_000);

  // The new places lie between the stored ones: one administrator's own rows must not meet a place that another workflow keeps.
  it('Save Order: an administrator numbers exactly the workflows whose companies are all theirs', async () => {
    for (const p of personas()) {
      const mine = workflows.filter((w) => w.active && mineOf(p)(w)).map((w) => w.id);
      expect(mine.length, `${p.label}: non-vacuous`).toBe(p.companyIds.length === 1 ? 3 : ACTIVE);
      const rows = await timed('order save', p, sql`update public.leave_approval_template set priority = moved.priority
        from (values ${sql.join(workflows.filter((w) => w.active).map((w, i) => sql`(${w.id}::uuid, ${ACTIVE - i + 0.5}::double precision)`), sql`, `)}) as moved(id, priority)
        where leave_approval_template.id = moved.id and leave_approval_template.active returning leave_approval_template.id::text`,
        { table: 'leave_approval_template', rows: mine.length, initPlans: 1, buffers: ORDER_SAVE_BUFFERS });
      expect(idsOf(rows), p.label).toEqual([...mine].sort());
      await timed('order version', p, sql`update public.leave_approval_workflow_order set version = version + 1, changed_at = now() returning tenant_id::text as id`, { table: 'leave_approval_workflow_order', rows: 1, initPlans: 1 });
    }
  }, 300_000);

  it('a workflow gets and loses only companies of its administrator', async () => {
    for (const p of personas()) {
      const values = sql.join(p.companyIds.map((id) => sql`(${blank}::uuid, ${id}::uuid, ${b.tenantId}::uuid)`), sql`, `);
      await timed('companies added', p, sql`insert into public.leave_approval_template_company (template_id, company_id, tenant_id) values ${values} returning company_id::text as id`,
        { table: 'leave_approval_template_company', rows: p.companyIds.length, initPlans: 1 });
      const mine = workflows.find((w) => !w.allCompanies && w.companyIds.length === p.companyIds.length && mineOf(p)(w))!;
      await timed('companies removed', p, sql`delete from public.leave_approval_template_company where template_id = ${mine.id}::uuid and company_id = any(${uuidArrayParam([...p.companyIds])}) returning company_id::text as id`,
        { table: 'leave_approval_template_company', rows: p.companyIds.length, initPlans: 1 });
    }
    // A workflow it shares with another company is not the one-company administrator's to change, and no company of others can be added.
    const single = personas()[2], shared = workflows.find((w) => w.companyIds.length === 2 && w.companyIds.includes(fixture.singleCompanyId))!;
    expect((await sent(single.ctx, sql`delete from public.leave_approval_template_company where template_id = ${shared.id}::uuid returning company_id`)).rows).toEqual([]);
    const add = (templateId: string, companyId: string) => sent(single.ctx, sql`insert into public.leave_approval_template_company (template_id, company_id, tenant_id) values (${templateId}::uuid, ${companyId}::uuid, ${b.tenantId}::uuid)`)
      .then(() => 'accepted', sqlState);
    expect(await add(blank, fixture.singleCompanyId)).toBe('accepted');
    expect(await add(blank, shared.companyIds.find((id) => id !== fixture.singleCompanyId)!)).toBe('42501');
    expect(await add(workflows[0].id, fixture.singleCompanyId), 'a workflow for all companies names none').toBe('42501');
  }, 300_000);

  it('adds one for all companies only for whoever has every company, and deletes only their own', async () => {
    const insert = (name: string, all: boolean) => sql`insert into public.leave_approval_template (tenant_id, name, levels, code, priority, all_companies)
      values (${b.tenantId}::uuid, ${name}, '["hr_admin"]'::jsonb, ${name}, 901, ${all}) returning id::text`;
    for (const p of personas()) {
      const every = p.companyIds.length === fixture.companyIds.length;
      await timed('workflow added', p, insert('added', every), { table: 'leave_approval_template', rows: 1, initPlans: 0 });
      if (!every) expect(await sent(p.ctx, insert('added', true)).then(() => 'accepted', sqlState), `${p.label}: for all companies`).toBe('42501');
      const mine = workflows.filter((w) => !w.active && mineOf(p)(w)).map((w) => w.id);
      expect(mine.length, `${p.label}: non-vacuous`).toBe(every ? ARCHIVED : 3);
      const rows = await timed('workflow deleted', p, sql`delete from public.leave_approval_template where not active returning id::text`, { table: 'leave_approval_template', rows: mine.length, initPlans: 1 });
      expect(idsOf(rows), p.label).toEqual([...mine].sort());
    }
    const [{ n }] = Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from public.leave_approval_template`));
    expect(n, 'every write was rolled back').toBe(workflows.length + 1);
  }, 300_000);
});
