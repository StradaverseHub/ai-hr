/**
 * Board ef42c78b — WHAT THE COVERAGE READS COST (docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3, ADR 0181), on the fictional
 * group of 71 companies at 5,000 employments, with the access configuration staging runs pinned for the file (as
 * entitlement-selection-10040-policy-timing.test.ts explains) and put back afterwards:
 *  - statements and transactions of each read, the same for one company as for 71, and for one selection as for twelve;
 *  - time, measured on the CI runner and printed as `COVERAGE_EF42C78B {json}`, with a ceiling against a regression;
 *  - employment read once per call;
 *  - the total of the list stops at 10,000 and says so (the group grown to 10,200).
 * Every name is invented.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, type SessionContext } from '../db/client';
import { publishWorkforceCapabilities } from '../deploy/access/publish-workforce-capabilities';
import { entitlementCoverageDetail, entitlementCoveragePage, entitlementCoverageSummary } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { COVERAGE_DAY, addCoverageDetails, leaveTypeWith, type CoverageType } from './helpers/entitlement-coverage-fixture';
import { isIdentityStatement, observeStatements, type Captured } from './helpers/statement-observer';

const asOf = COVERAGE_DAY;
const PERSONAS = ['group', 'multi', 'single'] as const;
type Persona = (typeof PERSONAS)[number];
type Read = 'summary' | 'page' | 'detail';
/** Identity, leave type, tables, selections, coverage. Budgets only go down. */
const BUDGET = { transactions: 1, statements: 5 };
/** Ceilings on the CI runner for the whole call, warm. The summary's is the plan's own line, below which the page may wait for
 *  it. Measured on 26 December 2026, the slowest administrator and the twelve selections: 163, 206 and 41 ms. */
const CEILING_MS: Record<Read, number> = { summary: 500, page: 800, detail: 300 };

let b: Base;
let fixture: ScaleFixture;
let twelve: CoverageType;
let one: CoverageType;
const ctxOf = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 5000, events: 200 });
  const { executive, clerk, finance, stores, positions } = await addCoverageDetails(b, fixture.companyIds);
  const everyThird = fixture.employmentIds.filter((_, i) => i % 3 === 0);
  // Twelve selections that between them filter by every kind of detail: assignment, employment, person, status and name.
  twelve = await leaveTypeWith(b, 'Twelve Selections Leave', [
    { name: 'By name', rules: [{ name: 'Every third', criteria: { companyIds: [...fixture.companyIds] }, named: everyThird }] },
    { name: 'Executives', rules: [{ name: 'Executives in finance', criteria: { gradeIds: [executive], departmentIds: finance } }, { name: 'Executives in stores', criteria: { gradeIds: [executive], departmentIds: stores } }] },
    { name: 'Clerks', rules: [{ name: 'Clerks', criteria: { gradeIds: [clerk], employmentTypes: ['full_time', 'part_time'] } }] },
    { name: 'Officers', rules: [{ name: 'Officers', criteria: { positionIds: positions } }] },
    { name: 'Head office', rules: [{ name: 'Head office', criteria: { orgBranch: ['Head Office'] } }, { name: 'North', criteria: { orgBranch: ['Fictional North'], genders: ['female'] } }] },
    { name: 'Women', rules: [{ name: 'Women', criteria: { genders: ['female'], nationalities: ['Malaysian'] } }] },
    { name: 'Long service', rules: [{ name: 'Ten years', criteria: { minYearsOfService: 10 } }] },
    { name: 'Probation', rules: [{ name: 'On probation', criteria: { confirmationStatuses: ['probation'] } }] },
    { name: 'First companies', rules: [{ name: 'First 30', criteria: { companyIds: fixture.companyIds.slice(0, 30), employmentStatuses: ['active'] } }] },
    { name: 'Everyone else', isDefault: true },
  ]);
  one = await leaveTypeWith(b, 'One Selection Leave', [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] } }] }, { name: 'Everyone else', isDefault: true }]);
  await pinStagingAccess();
  await owner.client.unsafe('analyze public.entitlement_eligibility_member, public.entitlement_eligibility_rule, public.entitlement_template, public.leave_type');
}, 600_000);
afterAll(async () => {
  try {
    await restoreAccess();
  } finally {
    await closeAll();
  }
});

// ── The access configuration staging runs ────────────────────────────────────────────────────────────────────────────
const STAGING_STEPS: Record<string, 'legacy' | 'shadow' | 'precomputed'> = {
  p1_tax_reader_guards: 'precomputed', p2_admin_companies: 'precomputed', p3_own_payslips: 'precomputed', p4_history_filter: 'precomputed',
  f_history_summary: 'precomputed', employment_admin_companies: 'precomputed', person_admin_companies: 'precomputed',
  audit_filter_anchors: 'precomputed', workforce_company_access: 'precomputed', admin_scope_memo: 'shadow',
};
const CAPABILITIES = ['workforce.view', 'workforce.maintain', 'profile.review'];
type Trust = { tenant_id: string; step: string; trusted: boolean; last_compared_at: Date | null; last_users: number; last_difference_count: string };
let prior: { capabilities: { id: string; supported: boolean; bindings: unknown }[]; steps: { step: string; mode: string }[]; precompute: string; trust: Trust[] } | undefined;

async function pinStagingAccess() {
  prior = {
    capabilities: await owner.client<{ id: string; supported: boolean; bindings: unknown }[]>`select id,supported,bindings from access_capability where id=any(${CAPABILITIES}::text[]) order by id`,
    steps: await owner.client<{ step: string; mode: string }[]>`select step,mode from payroll_read_access_control order by step`,
    precompute: (await owner.client<{ mode: string }[]>`select mode from access_precompute_control where singleton`)[0].mode,
    trust: await owner.client<Trust[]>`select tenant_id::text,step,trusted,last_compared_at,last_users,last_difference_count from payroll_read_access_tenant where tenant_id=${b.tenantId}::uuid`,
  };
  await owner.client`update access_capability set supported=false,bindings='[]'::jsonb where id=any(${CAPABILITIES}::text[])`;
  await publishWorkforceCapabilities(owner.client);
  await owner.client`select app.access_precompute_set_mode('precomputed')`;
  const [verified] = await owner.client<Record<string, unknown>[]>`select * from app.access_effective_company_verify(${b.tenantId}::uuid)`;
  expect(verified, 'the stored company access is clean').toMatchObject({ closure_missing: 0, closure_extra: 0, rows_missing: 0, rows_extra: 0, trusted: true });
  for (const [step, mode] of Object.entries(STAGING_STEPS)) await owner.client`select app.payroll_read_access_set_mode(${step},${mode})`;
  const [compared] = await owner.client<{ r: Record<string, unknown> }[]>`select app.payroll_read_access_compare('workforce_company_access',${b.tenantId}::uuid) as r`;
  expect(compared.r, 'workforce_company_access compares clean, so it serves the tenant').toMatchObject({ valuesDiffer: 0, raisesDiffer: 0, storedDiffer: 0, trusted: true });
  const steps = await owner.client<{ step: string; mode: string }[]>`select step,mode from payroll_read_access_control order by step`;
  expect(Object.fromEntries(steps.map((r) => [r.step, r.mode])), 'every read step in its staging mode').toEqual(STAGING_STEPS);
}
/** Exactly the state before, so later files in this worker are unaffected. */
async function restoreAccess() {
  if (!prior) return;
  const p = prior;
  prior = undefined;
  for (const c of p.capabilities) await owner.client`update access_capability set supported=${c.supported},bindings=${JSON.stringify(c.bindings)}::text::jsonb where id=${c.id}`;
  for (const s of p.steps) await owner.client`select app.payroll_read_access_set_mode(${s.step},${s.mode})`;
  await owner.client`select app.access_precompute_set_mode(${p.precompute})`;
  await owner.client`delete from payroll_read_access_tenant where tenant_id=${b.tenantId}::uuid`;
  for (const t of p.trust)
    await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at,last_users,last_difference_count)
      values(${t.tenant_id}::uuid,${t.step},${t.trusted},${t.last_compared_at},${t.last_users},${t.last_difference_count})`;
}

// ── Measuring ────────────────────────────────────────────────────────────────────────────────────────────────────────
type Node = { 'Node Type': string; 'Relation Name'?: string; 'CTE Name'?: string; 'Subplan Name'?: string; 'Plan Rows': number; 'Actual Rows': number; 'Actual Loops': number; 'Actual Total Time': number; Plans?: Node[] };
/** The captured statement again under its own identity, and the plan nodes that took the most time themselves. */
async function whereTheTimeWent(identity: Captured, statement: Captured) {
  let answer: { executionMs: number; planningMs: number; nodes: string[] } | undefined;
  await client.begin(async (tx) => {
    await tx.unsafe(identity.sql, identity.params as never[]);
    const [row] = await tx.unsafe(`explain (analyze, buffers, format json) ${statement.sql}`, statement.params as never[]);
    const [plan] = (row as Record<string, unknown>)['QUERY PLAN'] as [{ Plan: Node; 'Execution Time': number; 'Planning Time': number }];
    const found: { own: number; text: string }[] = [];
    const walk = (node: Node, under: string) => {
      const name = node['Subplan Name'] ?? under;
      const total = node['Actual Total Time'] * node['Actual Loops'];
      const own = total - (node.Plans ?? []).filter((c) => !c['Subplan Name']?.startsWith('CTE')).reduce((sum, c) => sum + c['Actual Total Time'] * c['Actual Loops'], 0);
      found.push({ own, text: `${Math.round(own)}ms ${node['Node Type']} ${node['Relation Name'] ?? node['CTE Name'] ?? ''} in ${name}: rows ${node['Actual Rows']} (planned ${node['Plan Rows']}) x${node['Actual Loops']}` });
      for (const c of node.Plans ?? []) walk(c, name);
    };
    walk(plan.Plan, 'statement');
    answer = { executionMs: Math.round(plan['Execution Time']), planningMs: Math.round(plan['Planning Time']), nodes: found.sort((x, y) => y.own - x.own).slice(0, 10).map((f) => f.text) };
  });
  return answer!;
}
/** The call once cold and three times warm: the median warm time, its statements, and where the coverage statement's time went. */
async function measure<T>(read: Read, label: string, persona: Persona, work: (ctx: SessionContext) => Promise<T>) {
  const ctx = ctxOf(persona);
  const cold = await observeStatements(() => work(ctx));
  const warm = [];
  for (let i = 0; i < 3; i++) warm.push(await observeStatements(() => work(ctx)));
  const observed = warm.sort((x, y) => x.ms - y.ms)[1];
  const coverage = observed.statements.filter((s) => /^with emp as materialized/i.test(s.sql.trim()));
  expect(coverage, `${label}, ${persona}: one coverage statement`).toHaveLength(1);
  expect(coverage[0].sql.match(/from employment\s+(join person|left join employment_leave_benefit_date|where)/g), `${label}, ${persona}: employment is read once`).toHaveLength(1);
  const identity = observed.statements.find((s) => isIdentityStatement(s.sql))!;
  const plan = await whereTheTimeWent(identity, coverage[0]);
  console.log('COVERAGE_EF42C78B ' + JSON.stringify({
    read, label, persona, coldMs: Math.round(cold.ms), warmMs: Math.round(observed.ms), transactions: observed.transactions, statements: observed.statements.length,
    ...plan,
  }));
  expect(observed.transactions, `${label}, ${persona}: transactions`).toBe(BUDGET.transactions);
  expect(observed.statements.length, `${label}, ${persona}: statements`).toBeLessThanOrEqual(BUDGET.statements);
  expect(observed.ms, `${label}, ${persona}: ms`).toBeLessThan(CEILING_MS[read]);
  return observed.result;
}
async function activeIn(companyId: string | null) {
  const [{ n }] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from employment where tenant_id = ${b.tenantId}::uuid
    and hired_on <= ${asOf}::date and (terminated_on is null or terminated_on >= ${asOf}::date) and (${companyId}::uuid is null or company_id = ${companyId}::uuid)`);
  return n;
}

describe('ef42c78b: the coverage reads at 71 companies and 5,000 employments', () => {
  it.each(PERSONAS)('%s administrator', async (persona) => {
    const expected = await activeIn(persona === 'single' ? fixture.singleCompanyId : null);
    expect(expected).toBeGreaterThan(persona === 'single' ? 50 : 4800);
    for (const [label, type] of [['twelve selections', twelve], ['one selection', one]] as const) {
      const p = { leaveTypeId: type.id, asOf };
      const summary = await measure('summary', label, persona, (ctx) => entitlementCoverageSummary(ctx, p));
      expect(summary.covered + summary.uncovered + summary.review).toBe(expected);
      expect(summary.uncovered, 'a default table reaches everyone').toBe(0);
      const first = await measure('page', `${label}, first page`, persona, (ctx) => entitlementCoveragePage(ctx, { ...p, filter: {} }));
      expect(first).toMatchObject({ total: expected, totalIsCapped: false });
      const second = await measure('page', `${label}, second page`, persona, (ctx) => entitlementCoveragePage(ctx, { ...p, filter: {}, cursor: first.nextCursor }));
      expect(second.rows.some((r) => first.rows.some((x) => x.employmentId === r.employmentId))).toBe(false);
      const review = await measure('page', `${label}, requiring review, searched`, persona, (ctx) => entitlementCoveragePage(ctx, { ...p, filter: { q: 'Tan', statuses: ['review'] } }));
      expect(review.total).toBeGreaterThan(0);
      const detail = await measure('detail', label, persona, (ctx) => entitlementCoverageDetail(ctx, { ...p, employmentId: first.rows[0].employmentId }));
      expect(detail).toMatchObject(first.rows[0]);
    }
  }, 600_000);

  it('counts to 10,000 and says there are more', async () => {
    await owner.client.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`with people as (insert into person (tenant_id, full_name, primary_email)
          select ${b.tenantId}::uuid, 'Fictional Extra ' || i, 'extra-' || i || '@fixture.test' from generate_series(1, 5400) i returning id, full_name)
        insert into employment (tenant_id, person_id, company_id, employee_code, hired_on)
          select ${b.tenantId}::uuid, id, ${fixture.companyIds[1]}::uuid, 'EXTRA-' || right(full_name, -16), '2020-01-01'::date from people`;
    });
    const all = await activeIn(null);
    expect(all).toBeGreaterThan(10_000);
    const page = await entitlementCoveragePage(ctxOf('group'), { leaveTypeId: twelve.id, asOf, filter: {} });
    expect(page).toMatchObject({ total: 10_000, totalIsCapped: true });
    expect(page.rows).toHaveLength(50);
    const summary = await entitlementCoverageSummary(ctxOf('group'), { leaveTypeId: twelve.id, asOf });
    expect(summary.covered + summary.uncovered + summary.review, 'the counts are never capped').toBe(all);
  }, 300_000);
});
