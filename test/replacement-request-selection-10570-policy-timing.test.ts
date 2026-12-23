/**
 * ADR 0181 access-rule timing evidence for migration 10570 (db/migrations/10570_replacement_request_selection.sql, board
 * cc6006e7 stage 1): the rules of the new table toil_request_member, timed with EXPLAIN (ANALYZE, BUFFERS) on the fictional
 * 71-company group fixture at 5,000 employments (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts).
 *
 * THE RULES (the table is new, so there is no old text):
 *  - read:   `tenant_id = (SELECT app.current_tenant_id())`;
 *  - insert, update, delete: the same AND `policy_id = ANY (ARRAY(SELECT p.id FROM toil_policy p WHERE p.company_id = ANY
 *    ((SELECT app.admin_company_ids())::uuid[])))`.
 * No answer takes a column of the row, so each runs once per statement as an InitPlan, never once per member.
 *
 * THE CONFIGURATION: all 71 companies have settings. The largest company and the company-scoped administrator's company each
 * chose their employees by name, every active one. The statements timed are the ones the services run, captured with
 * observeStatements under each session's own identity statement and re-run in the application role in a rolled-back
 * transaction:
 *  1. the number on the page (replacementRequestOverview), counting whom the list lets ask;
 *  2. one page of the panel (searchReplacementRequestSelection), its ticks read from the member table;
 *  3. Save Selection's member insert (saveReplacementRequestSelection), after deleting the list in the same transaction;
 *  4. the gate (replacementRequestAvailability) as the employee it is about.
 *
 * ACCESS CONFIGURATION, as test/entitlement-selection-10040-policy-timing.test.ts explains it: the access steps staging runs
 * are pinned before anything is timed and put back afterwards, so the numbers are those of an installation.
 */
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { replacementRequestOverview, saveReplacementRequestSelection, searchReplacementRequestSelection } from '../core/replacement-credit-settings';
import { replacementRequestAvailability } from '../core/replacement-request';
import { publishWorkforceCapabilities } from '../deploy/access/publish-workforce-capabilities';
import { todayInKualaLumpur } from '../lib/hr-date';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { isIdentityStatement, observeStatements, type Captured } from './helpers/statement-observer';

const MIGRATION = '10570_replacement_request_selection.sql';
const MEMBER = 'toil_request_member';
/** Ceilings per statement on the CI runner, EXPLAIN ANALYZE overhead included; buffers are of the whole statement. */
const PLAN_LIMITS = {
  number: { executionMs: 1_000, planningMs: 500, buffers: 100_000 },
  search: { executionMs: 1_000, planningMs: 500, buffers: 100_000 },
  insert: { executionMs: 1_000, planningMs: 300, buffers: 60_000 },
  gate: { executionMs: 100, planningMs: 300, buffers: 5_000 },
} as const;
const TODAY = todayInKualaLumpur();

let b: Base;
let fixture: ScaleFixture;
let largest = '';
let single = '';
const active: Record<string, string[]> = {};
const policyIds: Record<string, string> = {};

const activeIn = async (companyId: string) =>
  Array.from(await owner.db.execute<{ id: string }>(sql`select id from employment where company_id = ${companyId}::uuid and hired_on <= ${TODAY}::date
    and (terminated_on is null or terminated_on >= ${TODAY}::date) order by id`)).map((r) => r.id);

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  fixture = await buildScaleFixture(b, { employments: 5000, events: 200 });
  [largest, single] = [b.companyId, fixture.singleCompanyId];
  const policies = await owner.db
    .insert(schema.toilPolicy)
    .values(fixture.companyIds.map((companyId) => ({
      tenantId: b.tenantId, companyId, enabled: true, employeeRequestEnabled: true, allowFirstScheduleEligible: true,
      requestSelectionMode: companyId === largest || companyId === single ? ('named' as const) : null,
    })))
    .returning({ id: schema.toilPolicy.id, companyId: schema.toilPolicy.companyId });
  for (const companyId of [largest, single]) {
    policyIds[companyId] = policies.find((p) => p.companyId === companyId)!.id;
    active[companyId] = await activeIn(companyId);
    for (let i = 0; i < active[companyId].length; i += 1000)
      await owner.db.insert(schema.toilRequestMember).values(active[companyId].slice(i, i + 1000).map((employmentId) => ({ tenantId: b.tenantId, policyId: policyIds[companyId], employmentId })));
  }
  await pinAccess();
  await owner.client.unsafe('analyze public.toil_request_member, public.toil_policy, public.employment, public.person, public.company');
}, 600_000);
afterAll(async () => {
  try { await restoreAccess(); } finally { await closeAll(); }
});

/** The read steps' modes as staging runs them. */
const STAGING_STEPS: Record<string, 'legacy' | 'shadow' | 'precomputed'> = {
  p1_tax_reader_guards: 'precomputed', p2_admin_companies: 'precomputed', p3_own_payslips: 'precomputed', p4_history_filter: 'precomputed',
  f_history_summary: 'precomputed', employment_admin_companies: 'precomputed', person_admin_companies: 'precomputed',
  audit_filter_anchors: 'precomputed', workforce_company_access: 'precomputed', admin_scope_memo: 'shadow',
};
const CAPABILITIES = ['workforce.view', 'workforce.maintain', 'profile.review'];
type Trust = { tenant_id: string; step: string; trusted: boolean; last_compared_at: Date | null; last_users: number; last_difference_count: string };
let prior: { capabilities: { id: string; supported: boolean; bindings: unknown }[]; steps: { step: string; mode: string }[]; precompute: string; trust: Trust[] } | undefined;

async function pinAccess() {
  prior = {
    capabilities: await owner.client<{ id: string; supported: boolean; bindings: unknown }[]>`select id,supported,bindings from access_capability where id=any(${CAPABILITIES}::text[]) order by id`,
    steps: await owner.client<{ step: string; mode: string }[]>`select step,mode from payroll_read_access_control order by step`,
    precompute: (await owner.client<{ mode: string }[]>`select mode from access_precompute_control where singleton`)[0].mode,
    trust: await owner.client<Trust[]>`select tenant_id::text,step,trusted,last_compared_at,last_users,last_difference_count from payroll_read_access_tenant where tenant_id=${b.tenantId}::uuid`,
  };
  await owner.client`update access_capability set supported=false,bindings='[]'::jsonb where id=any(${CAPABILITIES}::text[])`;
  await publishWorkforceCapabilities(owner.client);
  await owner.client`select app.access_precompute_set_mode('precomputed')`;
  const verified = await owner.client<Record<string, unknown>[]>`select * from app.access_effective_company_verify(${b.tenantId}::uuid)`;
  expect(verified[0], 'the stored company access is clean').toMatchObject({ closure_missing: 0, closure_extra: 0, rows_missing: 0, rows_extra: 0, trusted: true });
  for (const [step, mode] of Object.entries(STAGING_STEPS)) await owner.client`select app.payroll_read_access_set_mode(${step},${mode})`;
  const [compared] = await owner.client<{ r: Record<string, unknown> }[]>`select app.payroll_read_access_compare('workforce_company_access',${b.tenantId}::uuid) as r`;
  expect(compared.r, 'workforce_company_access compares clean, so it serves the tenant').toMatchObject({ valuesDiffer: 0, raisesDiffer: 0, storedDiffer: 0, trusted: true });
  const steps = await owner.client<{ step: string; mode: string }[]>`select step,mode from payroll_read_access_control order by step`;
  expect(Object.fromEntries(steps.map((r) => [r.step, r.mode])), 'every read step in its staging mode').toEqual(STAGING_STEPS);
}
/** Exactly the state before pinAccess, so later files in this worker are unaffected. */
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

type PlanNode = {
  'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; 'Subplan Name'?: string; 'Actual Rows'?: number; 'Actual Loops'?: number;
  'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number; Filter?: string; 'Index Cond'?: string; Plans?: PlanNode[];
};
type Explained = { plan: PlanNode; executionMs: number; planningMs: number; profile: { role: string; bypass: boolean; rowSecurity: string; jit: string } };
const nodes = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(nodes)];
const ROLLBACK = new Error('rolled back on purpose');

async function explainRolledBack(identity: Captured, statement: Captured, before?: Captured): Promise<Explained> {
  let out: Explained | undefined;
  await client
    .begin(async (tx) => {
      await tx.unsafe(identity.sql, identity.params as never[]);
      if (before) await tx.unsafe(before.sql, before.params as never[]);
      const [profile] = (await tx.unsafe(`select current_user as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass,
        current_setting('row_security') as "rowSecurity",current_setting('jit') as jit`)) as unknown as Explained['profile'][];
      const rows = await tx.unsafe(`explain (analyze, buffers, format json) ${statement.sql}`, statement.params as never[]);
      const plan = (rows[0] as Record<string, unknown>)['QUERY PLAN'] as [{ Plan: PlanNode; 'Execution Time': number; 'Planning Time': number }];
      out = { plan: plan[0].Plan, executionMs: plan[0]['Execution Time'], planningMs: plan[0]['Planning Time'], profile };
      throw ROLLBACK;
    })
    .catch((error) => { if (error !== ROLLBACK) throw error; });
  return out!;
}
/** The second run: the first fills the cache. */
async function explainWarm(identity: Captured, statement: Captured, before?: Captured) {
  await explainRolledBack(identity, statement, before);
  return explainRolledBack(identity, statement, before);
}
function statementOf(observed: { statements: Captured[] }, match: RegExp): { identity: Captured; statement: Captured } {
  const index = observed.statements.findIndex((s) => match.test(s.sql));
  expect(index, `a statement matching ${match}`).toBeGreaterThan(0);
  const identity = [...observed.statements.slice(0, index)].reverse().find((s) => isIdentityStatement(s.sql));
  expect(identity, 'its identity statement').toBeTruthy();
  return { identity: identity!, statement: observed.statements[index] };
}
function expectBounded(label: string, kind: keyof typeof PLAN_LIMITS, explained: Explained) {
  expect(explained.profile, `${label} runs as the application role under row security`).toEqual({ role: 'ai_hr_app', bypass: false, rowSecurity: 'on', jit: 'off' });
  const all = nodes(explained.plan);
  const memberNodes = all.filter((n) => n['Relation Name'] === MEMBER || (n['Index Name'] ?? '').startsWith(MEMBER));
  const initPlans = all.filter((n) => /^InitPlan/.test(n['Subplan Name'] ?? ''));
  const buffers = (explained.plan['Shared Hit Blocks'] ?? 0) + (explained.plan['Shared Read Blocks'] ?? 0);
  console.log('POLICY_TIMING_10570 ' + JSON.stringify({
    label, executionMs: Math.round(explained.executionMs * 100) / 100, planningMs: Math.round(explained.planningMs * 100) / 100, buffers,
    nodes: all.map((n) => ({ node: n['Node Type'], relation: n['Relation Name'] ?? n['Index Name'] ?? null, subplan: n['Subplan Name'] ?? null, rows: n['Actual Rows'] ?? 0, loops: n['Actual Loops'] ?? 0, filter: n.Filter ? n.Filter.slice(0, 200) : null })),
  }));
  expect(memberNodes.length, `${label}: the plan reads or writes ${MEMBER}`).toBeGreaterThan(0);
  for (const n of memberNodes) expect(`${n.Filter ?? ''} ${n['Index Cond'] ?? ''}`, `${label}: no authority call per member`).not.toMatch(/\bapp\.\w+\(/);
  expect(initPlans.length, `${label}: the rule's answers are InitPlans`).toBeGreaterThan(0);
  expect(Math.max(...initPlans.map((n) => n['Actual Loops'] ?? 0)), `${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
  expect(explained.executionMs, `${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
  expect(explained.planningMs, `${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
  expect(buffers, `${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
}
/** Each administrator with a company they manage: the largest one for the two who manage all 71. */
const personas = (): [string, SessionContext, string][] => [
  ['group administrator', fixture.personas.group, largest],
  ['administrator granted all 71 companies', fixture.personas.multi, largest],
  ['company-scoped administrator', fixture.personas.single, single],
];

describe(`${MIGRATION}: the rules of ${MEMBER} at group scale (71 companies, 5,000 employments)`, () => {
  it('the table: grants, row security on and not forced, four rules, and every earlier row without a new choice', async () => {
    const [shape] = Array.from(await owner.db.execute<Record<string, unknown>>(sql`select
      c.relrowsecurity as rls, c.relforcerowsecurity as forced,
      has_table_privilege('ai_hr_app','public.toil_request_member','select, insert, update, delete') as granted,
      (select count(*)::int from pg_policies where schemaname='public' and tablename='toil_request_member') as policies
      from pg_class c where c.oid='public.toil_request_member'::regclass`));
    expect(shape).toEqual({ rls: true, forced: false, granted: true, policies: 4 });
    expect(active[largest].length, 'the largest company is large').toBeGreaterThan(300);
    expect(active[single].length).toBeGreaterThan(20);
  });

  it('the number on the page reads the whole list in one bounded statement', async () => {
    for (const [label, ctx, companyId] of personas()) {
      const observed = await observeStatements(() => replacementRequestOverview(ctx, { companyId, today: TODAY }));
      expect(observed.result).toMatchObject({ mayAsk: active[companyId].length, active: active[companyId].length, selection: { mode: 'named', namedCount: active[companyId].length } });
      const { identity, statement } = statementOf(observed, /as may_ask/);
      expectBounded(`number | ${label}`, 'number', await explainWarm(identity, statement));
    }
  }, 300_000);

  it('a page of the panel reads its ticks from the list, bounded, for every administrator', async () => {
    for (const [label, ctx, companyId] of personas()) {
      const observed = await observeStatements(() => searchReplacementRequestSelection(ctx, { companyId, filter: {}, ops: [], today: TODAY }));
      expect(observed.result).toMatchObject({ matching: active[companyId].length, selected: active[companyId].length });
      expect(observed.result.rows.every((r) => r.selected)).toBe(true);
      const { identity, statement } = statementOf(observed, /order by rp\.full_name/i);
      expectBounded(`search page | ${label}`, 'search', await explainWarm(identity, statement));
    }
  }, 300_000);

  it('Save Selection writes the whole list in one insert, the write rule answered once', async () => {
    for (const [label, ctx, companyId] of personas()) {
      const clear = () => owner.db.delete(schema.toilRequestMember).where(eq(schema.toilRequestMember.policyId, policyIds[companyId]));
      await clear();
      const observed = await observeStatements(() => saveReplacementRequestSelection(ctx, {
        companyId, today: TODAY, selection: { mode: 'named', ops: [{ kind: 'clear' }, { kind: 'addFiltered', filter: { criteria: {} } }] },
      }));
      expect(observed.result.memberCount).toBe(active[companyId].length);
      const { identity, statement } = statementOf(observed, new RegExp(`insert into ${MEMBER}`, 'i'));
      const clearFirst: Captured = { sql: `delete from ${MEMBER} where policy_id = $1::uuid`, params: [policyIds[companyId]] };
      expectBounded(`member insert | ${label}`, 'insert', await explainWarm(identity, statement, clearFirst));
      expect(await owner.db.$count(schema.toilRequestMember, eq(schema.toilRequestMember.policyId, policyIds[companyId])), 'the timing was rolled back; the save stands').toBe(active[companyId].length);
    }
  }, 300_000);

  it('the gate, asked by the employee, finds one member by index', async () => {
    const [employmentId] = active[largest];
    const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, employmentId));
    const own: SessionContext = { ...(await entitledCtx(b, ['employee'])), userId: await createAppUser(b.tenantId, personId, 'employee'), personId, roles: ['employee'], grants: [{ role: 'employee', companyId: largest }] };
    const observed = await observeStatements(() => replacementRequestAvailability(own, employmentId, TODAY));
    expect(observed.result, 'the list lets them ask').not.toMatchObject({ reason: 'not_eligible' });
    const { identity, statement } = statementOf(observed, /select 1 from employment where employment\.id/i);
    expectBounded('gate | the employee', 'gate', await explainWarm(identity, statement));
  }, 120_000);

  it('one tenant never reads or writes another tenant\'s list', async () => {
    const other = await seedBase();
    const elsewhere = await entitledCtx(other);
    expect(await withTenant(elsewhere, (tx) => tx.select().from(schema.toilRequestMember))).toEqual([]);
    expect(await withTenant(elsewhere, (tx) => tx.delete(schema.toilRequestMember).returning({ id: schema.toilRequestMember.id }))).toEqual([]);
    await expect(withTenant(elsewhere, (tx) => tx.insert(schema.toilRequestMember).values({ tenantId: b.tenantId, policyId: policyIds[single], employmentId: active[largest][0] })))
      .rejects.toMatchObject({ cause: { code: '42501' } });
    expect(await owner.db.$count(schema.toilRequestMember), 'every member is still there').toBe(active[largest].length + active[single].length);
  }, 120_000);
});
