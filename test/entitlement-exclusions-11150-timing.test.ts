/** Board 1472380d — the employees HR took out of an entitlement table, at group scale: ADR 0181 access-rule timing evidence for
 * migration 11150 (db/migrations/11150_entitlement_selection_exclusions.sql), on the fictional 71-company group fixture
 * (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts) with 5,000 employments.
 *
 * THE RULES (the table is new, so there is no old text):
 *  - read:           `tenant_id = (SELECT app.current_tenant_id())`;
 *  - insert, delete: the same AND `(SELECT app.is_admin())`. No update rule and no UPDATE grant.
 * No answer takes a column of the row, so each runs once per statement as an InitPlan, never once per row.
 *
 * THE DATA: one leave type with three tables ("Everybody" by group, "Every third" by name, and one for the first forty companies but
 * the single administrator's). Every third employee and the employees of those companies were taken out of "Everybody" (more than
 * 2,000 rows), and a second tenant has as many rows, written as the owner.
 *
 * For the group administrator, an administrator granted all 71 companies one by one, and a company-scoped administrator, the
 * statements of the service on the table are captured and re-run in the application role under the persona's own identity statement in
 * a rolled-back transaction with explain (analyze, buffers): the entitlement resolver's read, the counts of the lists, and what
 * Follow This Table and Save Selection write. Exact answers, no per-row `app.` call on the table, every InitPlan of its rules once,
 * execution, planning and buffers within PLAN_LIMITS. Every plan is printed as `POLICY_TIMING_11150 {json}`. All names are invented. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTemplateEntitlementResolver } from '../core/entitlement-template';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { todayInKualaLumpur } from '../lib/hr-date';
import { resolveEntitlementOverlap, saveEntitlementTableSelection, searchEntitlementOverlap, searchEntitlementSelection, takenOutOfSelections, type SelectionInput, type SelectionOp } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { leaveTypeWith, type CoverageType } from './helpers/entitlement-coverage-fixture';
import { isIdentityStatement, observeStatements, type Captured } from './helpers/statement-observer';
import { explainSteady } from './helpers/steady-explain';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole statement). The counts
 * join every row to its employee under employment's own access rule, as every directory read does; the writes check two keys a row. */
const PLAN_LIMITS: Record<'read' | 'counts' | 'write', { executionMs: number; planningMs: number; buffers: number }> = {
  read: { executionMs: 200, planningMs: 100, buffers: 20_000 },
  counts: { executionMs: 1_500, planningMs: 300, buffers: 150_000 },
  write: { executionMs: 1_500, planningMs: 100, buffers: 150_000 },
};
const TABLE = 'entitlement_eligibility_exclusion';
const TODAY = todayInKualaLumpur();
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: readonly Persona[] = ['group', 'multi', 'single'];

let b: Base;
let fixture: ScaleFixture;
let type: CoverageType;
let out: string[];

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 5000, events: 200 });
  const everybody = { companyIds: [...fixture.companyIds] };
  // Without the single administrator's own company, so that somebody there is still in the table: only a third of it is taken out.
  const forty = new Set(fixture.companyIds.slice(0, 40).filter((id) => id !== fixture.singleCompanyId));
  const companyOf = new Map((await owner.db.select({ id: schema.employment.id, companyId: schema.employment.companyId }).from(schema.employment)).map((e) => [e.id, e.companyId]));
  const third = fixture.activeEmploymentIds.filter((_, i) => i % 3 === 0);
  out = [...new Set([...third, ...fixture.activeEmploymentIds.filter((id) => forty.has(companyOf.get(id)!))])];
  expect(out.length).toBeGreaterThan(2000);
  type = await leaveTypeWith(b, 'Taken Out Timing Leave', [
    { name: 'Everybody', rules: [{ name: 'Everybody', criteria: everybody, takenOut: [{ employmentIds: out }] }] },
    { name: 'Every third', rules: [{ name: 'Every third', criteria: everybody, named: third }] },
    { name: 'First forty companies', rules: [{ name: 'First forty companies', criteria: { companyIds: [...forty] } }] },
  ]);
  // Another customer, with as many rows of its own.
  const other = await seedBase();
  await owner.client.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into entitlement_eligibility_exclusion (tenant_id, rule_id, employment_id, valid_from)
      select ${other.tenantId}::uuid, gen_random_uuid(), gen_random_uuid(), '2026-01-01' from generate_series(1, 4000)`;
  });
  await owner.client.unsafe(`analyze public.${TABLE}, public.entitlement_eligibility_member, public.entitlement_eligibility_rule, public.entitlement_template, public.employment, public.person, public.company`);
}, 600_000);
afterAll(closeAll);

const ctxOf = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });
type PlanNode = { 'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; 'Subplan Name'?: string; 'Actual Rows'?: number; 'Actual Loops'?: number; 'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number; Filter?: string; 'Index Cond'?: string; Plans?: PlanNode[] };
const nodes = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(nodes)];

function statementOf(observed: { statements: Captured[] }, match: RegExp): { identity: Captured; statement: Captured } {
  const index = observed.statements.findIndex((s) => match.test(s.sql));
  expect(index, `a statement matching ${match}`).toBeGreaterThan(0);
  const identity = [...observed.statements.slice(0, index)].reverse().find((s) => isIdentityStatement(s.sql));
  expect(identity, 'its identity statement').toBeTruthy();
  return { identity: identity!, statement: observed.statements[index] };
}
async function expectBounded(label: string, kind: keyof typeof PLAN_LIMITS, captured: { identity: Captured; statement: Captured }, before?: Captured) {
  const explained = await explainSteady<PlanNode>(captured.identity, captured.statement, before);
  expect(explained.profile, `${label} runs as the application role under row security`).toEqual({ role: 'ai_hr_app', bypass: false, rowSecurity: 'on', jit: 'off' });
  const all = nodes(explained.plan);
  const own = all.filter((n) => n['Relation Name'] === TABLE || (n['Index Name'] ?? '').startsWith(TABLE));
  const initPlans = all.filter((n) => /^InitPlan/.test(n['Subplan Name'] ?? ''));
  const buffers = (explained.plan['Shared Hit Blocks'] ?? 0) + (explained.plan['Shared Read Blocks'] ?? 0);
  console.log(
    'POLICY_TIMING_11150 ' +
      JSON.stringify({
        label,
        executionMs: Math.round(explained.executionMs * 100) / 100,
        planningMs: Math.round(explained.planningMs * 100) / 100,
        buffers,
        nodes: all.map((n) => ({ node: n['Node Type'], relation: n['Relation Name'] ?? n['Index Name'] ?? null, subplan: n['Subplan Name'] ?? null, rows: n['Actual Rows'] ?? 0, loops: n['Actual Loops'] ?? 0, filter: n.Filter ? n.Filter.slice(0, 240) : null })),
      }),
  );
  expect(own.length, `${label}: the plan touches ${TABLE}`).toBeGreaterThan(0);
  for (const n of own) expect(`${n.Filter ?? ''} ${n['Index Cond'] ?? ''}`, `${label}: no per-row authority call on ${TABLE}`).not.toMatch(/\bapp\.\w+\(/);
  expect(initPlans.length, `${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(1);
  expect(Math.max(...initPlans.map((n) => n['Actual Loops'] ?? 0)), `${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
  expect(explained.executionMs, `${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
  expect(explained.planningMs, `${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
  expect(buffers, `${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
}
const INSERT = new RegExp(`insert into ${TABLE}`, 'i');

describe('11150 entitlement_eligibility_exclusion at group scale (71 companies, 5,000 employments)', () => {
  it('the resolver reads who was taken out of every active employment in one bounded statement', async () => {
    const ids = [...fixture.activeEmploymentIds];
    const gone = new Set(out);
    for (const persona of PERSONAS) {
      const observed = await observeStatements(() =>
        withTenant(ctxOf(persona), async (tx) => {
          const resolver = await buildTemplateEntitlementResolver(tx, { employmentIds: ids, leaveTypeIds: [type.id], asOf: TODAY });
          return ids.filter((id) => resolver.winnerFor(id, type.id)?.templateLineageId === type.tables.Everybody);
        }),
      );
      expect(observed.result.length, `${persona}: non-vacuous`).toBeGreaterThan(0);
      if (persona !== 'single') expect(observed.result.length).toBe(ids.length - out.length);
      expect(observed.result.some((id) => gone.has(id)), `${persona}: nobody who was taken out`).toBe(false);
      const reads = observed.statements.filter((s) => new RegExp(`from "${TABLE}"`, 'i').test(s.sql));
      expect(reads, `${persona}: one statement`).toHaveLength(1);
      await expectBounded(`resolver read | ${persona}`, 'read', statementOf(observed, new RegExp(`from "${TABLE}"`, 'i')));
    }
  }, 600_000);

  it('the counts of the lists are one bounded statement over the rows of this customer', async () => {
    for (const persona of PERSONAS) {
      const observed = await observeStatements(() => takenOutOfSelections(ctxOf(persona)));
      expect(observed.result).toHaveLength(1);
      if (persona !== 'single') expect(observed.result[0].employees).toBe(out.length);
      else expect(observed.result[0].employees).toBeLessThan(out.length);
      await expectBounded(`counts | ${persona}`, 'counts', statementOf(observed, new RegExp(`from ${TABLE} x`, 'i')));
    }
  }, 600_000);

  it('Follow This Table and a saved group write their rows in one bounded insert each, the write rule answered once', async () => {
    const everybody: SelectionOp[] = [{ kind: 'addFiltered', filter: { search: '', criteria: {} } }];
    const today = TODAY;
    for (const persona of ['group', 'multi'] as const) {
      const ctx = ctxOf(persona);
      const made = await leaveTypeWith(b, `Written By ${persona}`, [
        { name: 'Wide', rules: [{ name: 'Wide', criteria: { companyIds: [...fixture.companyIds] } }] },
        { name: 'Half', rules: [{ name: 'Half', criteria: { companyIds: fixture.companyIds.slice(0, 35) } }] },
      ]);
      const ask = { leaveTypeId: made.id, asOf: today, keepLineageId: made.tables.Half, ops: everybody };
      const { overview } = await searchEntitlementOverlap(ctx, ask);
      expect(overview!.selected).toBeGreaterThan(1000);
      const moved = await observeStatements(() => resolveEntitlementOverlap(ctx, { ...ask, basis: overview!.basis }));
      expect(moved.statements.filter((s) => INSERT.test(s.sql))).toHaveLength(1);
      const wide = [...made.rules].find(([, name]) => name === 'Wide')![0];
      const count = async () => Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from entitlement_eligibility_exclusion x join entitlement_eligibility_rule r on r.id = x.rule_id where r.template_lineage_id = ${made.tables.Wide}::uuid and r.valid_to is null`))[0].n;
      expect(await count()).toBe(overview!.selected);
      const clear = (ruleId: string): Captured => ({ sql: `delete from ${TABLE} where rule_id = $1::uuid`, params: [ruleId] });
      await expectBounded(`follow, insert | ${persona}`, 'write', statementOf(moved, INSERT), clear(wide));

      // A wider group saved over it keeps them out: the rows of the version it replaces, copied in one insert.
      const selection: SelectionInput = { mode: 'criteria', criteria: { companyIds: [...fixture.companyIds], employmentTypes: [] } };
      const page = await searchEntitlementSelection(ctx, { templateLineageId: made.tables.Wide, selection });
      const saved = await observeStatements(() => saveEntitlementTableSelection(ctx, { templateLineageId: made.tables.Wide, selection, basis: page.check!.basis }));
      expect(await count(), 'they stay out').toBe(overview!.selected);
      const [open] = Array.from(await owner.db.execute<{ id: string }>(sql`select id from entitlement_eligibility_rule where template_lineage_id = ${made.tables.Wide}::uuid and valid_to is null`));
      await expectBounded(`kept, insert | ${persona}`, 'write', statementOf(saved, INSERT), clear(open.id));
    }
  }, 600_000);
});
