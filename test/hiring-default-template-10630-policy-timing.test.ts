/**
 * ADR 0181 access-rule timing evidence for migration 10630 (db/migrations/10630_hiring_default_template.sql, board
 * 85115f2d): the rules of its two new tables, timed with EXPLAIN (ANALYZE, BUFFERS) on the fictional
 * 71-company group fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts).
 *
 * THE RULES OF hiring_default_template (the table is new, so there is no old text). Every one asks `tenant_id = (SELECT app.current_tenant_id())` and:
 *  - read:   the row's company is in `(SELECT app.admin_company_ids())`, or the row is for all companies and
 *    `(SELECT app.is_admin())`;
 *  - insert, update, delete: no agent, and the row's company is in `(SELECT app.admin_company_ids())`, or the row is for all
 *    companies and `(SELECT app.is_group_admin())`.
 * No answer takes a column of the row, so each runs once per statement as an InitPlan, never once per template.
 *
 * THE RULES OF employee_draft_hiring_template (new as well): the line is seen where its draft is, and written for a template of
 * the draft's company or of all. Both look up one draft, and one template, by key: the application only ever reads or writes
 * the line of ONE draft.
 *
 * THE CONFIGURATION: 10 templates in each of the 71 companies and 40 for all companies, every one with choices to check. The
 * statements timed are the ones the services run, captured with observeStatements under each session's own identity statement
 * and re-run in the application role in a rolled-back transaction:
 *  1. one page of the list (listHiringTemplates);
 *  2. the create form's dropdown, every active template in scope (listHiringTemplateChoices);
 *  3. one template (getHiringTemplate);
 *  4. a save's insert and update (createHiringTemplate, updateHiringTemplate);
 *  5. a draft with its line (getEmployeeDraft) and the line written by Create, among 3,000 drafts that have one.
 *
 * ACCESS CONFIGURATION, as test/entitlement-selection-10040-policy-timing.test.ts explains it: the access steps staging runs
 * are pinned before anything is timed and put back afterwards, so the numbers are those of an installation.
 */
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { createEmployeeDraftWithReservedCode, getEmployeeDraft } from '../core/employee-draft';
import { createHiringTemplate, getHiringTemplate, HIRING_TEMPLATES_SETTING, listHiringTemplateChoices, listHiringTemplates, updateHiringTemplate } from '../core/hiring-templates';
import { publishWorkforceCapabilities } from '../deploy/access/publish-workforce-capabilities';
import { parseKeysetPageQuery } from '../lib/pagination';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setSetting, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { isIdentityStatement, observeStatements, type Captured } from './helpers/statement-observer';

const MIGRATION = '10630_hiring_default_template.sql';
const TABLE = 'hiring_default_template';
const PER_COMPANY = 10;
const FOR_ALL = 40;
const DRAFTS = 3000;
/** Ceilings per statement on the CI runner, EXPLAIN ANALYZE overhead included; buffers are of the whole statement. */
const PLAN_LIMITS = {
  list: { executionMs: 300, planningMs: 300, buffers: 20_000 },
  choices: { executionMs: 300, planningMs: 300, buffers: 20_000 },
  one: { executionMs: 100, planningMs: 300, buffers: 5_000 },
  write: { executionMs: 100, planningMs: 300, buffers: 5_000 },
} as const;

let b: Base;
let fixture: ScaleFixture;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setSetting(b.tenantId, HIRING_TEMPLATES_SETTING, true);
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  const data = { employment: { employmentType: 'full_time', departmentId: b.deptA, orgBranch: 'Head Office', hiredOn: '2027-01-04' }, profile: { nationality: 'Malaysian' }, payroll: { basicSalary: '3000' } };
  await owner.db.insert(schema.hiringDefaultTemplate).values([
    ...fixture.companyIds.flatMap((companyId) => Array.from({ length: PER_COMPANY }, (_, i) => ({ tenantId: b.tenantId, companyId, name: `Fictional template ${String(i).padStart(2, '0')}`, data }))),
    ...Array.from({ length: FOR_ALL }, (_, i) => ({ tenantId: b.tenantId, companyId: null, name: `Fictional group template ${String(i).padStart(2, '0')}`, data })),
  ]);
  await pinAccess();
  // Drafts across every company, each filled in from a template of its company.
  await owner.db.execute(sql`with t as (select id, company_id, name, row_number() over (order by company_id, name) - 1 as n from hiring_default_template where company_id is not null),
    d as (insert into employee_draft (tenant_id, company_id, label, data) select ${b.tenantId}::uuid, t.company_id, 'Fictional draft ' || i, '{}'::jsonb
      from generate_series(0, ${DRAFTS - 1}::int) i join t on t.n = i % ${fixture.companyIds.length * PER_COMPANY}::int returning id, tenant_id, company_id)
    insert into employee_draft_hiring_template (draft_id, tenant_id, hiring_template_id, template_name)
      select d.id, d.tenant_id, x.id, x.name from d cross join lateral (select t.id, t.name from t where t.company_id = d.company_id order by t.name limit 1) x`);
  await owner.client.unsafe('analyze public.hiring_default_template, public.employee_draft, public.employee_draft_hiring_template, public.company, public.employment, public.domain_event');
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

async function explainRolledBack(identity: Captured, statement: Captured): Promise<Explained> {
  let out: Explained | undefined;
  await client
    .begin(async (tx) => {
      await tx.unsafe(identity.sql, identity.params as never[]);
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
async function explainWarm(identity: Captured, statement: Captured) {
  await explainRolledBack(identity, statement);
  return explainRolledBack(identity, statement);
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
  const own = all.filter((n) => n['Relation Name'] === TABLE || (n['Index Name'] ?? '').startsWith(TABLE));
  const initPlans = all.filter((n) => /^InitPlan/.test(n['Subplan Name'] ?? ''));
  const buffers = (explained.plan['Shared Hit Blocks'] ?? 0) + (explained.plan['Shared Read Blocks'] ?? 0);
  console.log('POLICY_TIMING_10630 ' + JSON.stringify({
    label, executionMs: Math.round(explained.executionMs * 100) / 100, planningMs: Math.round(explained.planningMs * 100) / 100, buffers,
    nodes: all.map((n) => ({ node: n['Node Type'], relation: n['Relation Name'] ?? n['Index Name'] ?? null, subplan: n['Subplan Name'] ?? null, rows: n['Actual Rows'] ?? 0, loops: n['Actual Loops'] ?? 0, filter: n.Filter ? n.Filter.slice(0, 200) : null })),
  }));
  expect(own.length, `${label}: the plan reads or writes ${TABLE}`).toBeGreaterThan(0);
  for (const n of own) expect(`${n.Filter ?? ''} ${n['Index Cond'] ?? ''}`, `${label}: no authority call per template`).not.toMatch(/\bapp\.\w+\(/);
  expect(initPlans.length, `${label}: the rule's answers are InitPlans`).toBeGreaterThan(0);
  expect(Math.max(...initPlans.map((n) => n['Actual Loops'] ?? 0)), `${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
  expect(explained.executionMs, `${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
  expect(explained.planningMs, `${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
  expect(buffers, `${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
}

/** Each administrator, how many templates they may read, and a company whose templates they write. */
const personas = (): [string, SessionContext, number, string][] => [
  ['group administrator', fixture.personas.group, fixture.companyIds.length * PER_COMPANY + FOR_ALL, b.companyId],
  ['administrator granted all 71 companies', fixture.personas.multi, fixture.companyIds.length * PER_COMPANY + FOR_ALL, b.companyId],
  ['company-scoped administrator', fixture.personas.single, PER_COMPANY + FOR_ALL, fixture.singleCompanyId],
];
const firstPage = parseKeysetPageQuery({});

describe(`${MIGRATION}: the rules of ${TABLE} at group scale (71 companies, 750 templates)`, () => {
  it('the table: grants to the application only, row security on and forced, four rules', async () => {
    const [shape] = Array.from(await owner.db.execute<Record<string, unknown>>(sql`select
      c.relrowsecurity as rls, c.relforcerowsecurity as forced,
      has_table_privilege('ai_hr_app','public.hiring_default_template','select, insert, update, delete') as granted,
      has_table_privilege('ai_hr_app','public.hiring_default_template','truncate') as truncate,
      (select count(*)::int from information_schema.role_table_grants g where g.table_schema='public' and g.table_name='hiring_default_template' and g.grantee='PUBLIC') as public_grants,
      (select count(*)::int from pg_policies where schemaname='public' and tablename='hiring_default_template') as policies
      from pg_class c where c.oid='public.hiring_default_template'::regclass`));
    expect(shape).toEqual({ rls: true, forced: true, granted: true, truncate: false, public_grants: 0, policies: 4 });
  });

  it('one page of the list, for every administrator', async () => {
    for (const [label, ctx, readable] of personas()) {
      const observed = await observeStatements(() => listHiringTemplates(ctx, { page: firstPage }));
      expect(observed.result.rows).toHaveLength(25);
      expect(observed.result.total).toEqual({ count: readable, capped: false });
      const { identity, statement } = statementOf(observed, /as choices/);
      expectBounded(`list | ${label}`, 'list', await explainWarm(identity, statement));
    }
  }, 300_000);

  it('the dropdown of the create form, every active template in scope', async () => {
    for (const [label, ctx, readable] of personas()) {
      const observed = await observeStatements(() => listHiringTemplateChoices(ctx));
      expect(observed.result).toHaveLength(readable);
      const { identity, statement } = statementOf(observed, /as "hiredOn"/);
      expectBounded(`choices | ${label}`, 'choices', await explainWarm(identity, statement));
    }
  }, 300_000);

  it('one template by its id, and the two writes', async () => {
    for (const [label, ctx, , companyId] of personas()) {
      const created = await observeStatements(() => createHiringTemplate(ctx, { name: `Timed ${label}`, companyId, data: { employment: { employmentType: 'intern' } } }));
      const insert = statementOf(created, /insert into "hiring_default_template"/i);
      const id = created.result.id;
      const read = await observeStatements(() => getHiringTemplate(ctx, id));
      expect(read.result).toMatchObject({ id, companyId, editable: true, data: { employment: { employmentType: 'intern' } } });
      const one = statementOf(read, /from "hiring_default_template"/i);
      expectBounded(`one | ${label}`, 'one', await explainWarm(one.identity, one.statement));
      const updated = await observeStatements(() => updateHiringTemplate(ctx, { id, version: 1, name: `Timed ${label}`, data: { employment: { employmentType: 'contract' } } }));
      const update = statementOf(updated, /update "hiring_default_template"/i);
      // The save stands, so its own version no longer matches; time the statement against the row as it was.
      await owner.db.update(schema.hiringDefaultTemplate).set({ version: 1 }).where(eq(schema.hiringDefaultTemplate.id, id));
      expectBounded(`update | ${label}`, 'write', await explainWarm(update.identity, update.statement));
      await owner.db.delete(schema.hiringDefaultTemplate).where(eq(schema.hiringDefaultTemplate.id, id));
      expectBounded(`insert | ${label}`, 'write', await explainWarm(insert.identity, insert.statement));
    }
  }, 300_000);

  it('the line beside a draft: read with its draft and written by Create, by key among 3,000', async () => {
    const LINE = 'employee_draft_hiring_template';
    const [shape] = Array.from(await owner.db.execute<Record<string, unknown>>(sql`select
      c.relrowsecurity as rls, c.relforcerowsecurity as forced,
      has_table_privilege('ai_hr_app','public.employee_draft_hiring_template','select') and has_table_privilege('ai_hr_app','public.employee_draft_hiring_template','insert') as granted,
      has_table_privilege('ai_hr_app','public.employee_draft_hiring_template','update, delete, truncate') or has_any_column_privilege('ai_hr_app','public.employee_draft_hiring_template','update') as "changes",
      (select count(*)::int from information_schema.role_table_grants g where g.table_schema='public' and g.table_name='employee_draft_hiring_template' and g.grantee='PUBLIC') as public_grants,
      (select count(*)::int from pg_policies where schemaname='public' and tablename='employee_draft_hiring_template') as policies
      from pg_class c where c.oid='public.employee_draft_hiring_template'::regclass`));
    expect(shape).toEqual({ rls: true, forced: true, granted: true, changes: false, public_grants: 0, policies: 2 });
    expect(await owner.db.$count(schema.employeeDraftHiringTemplate)).toBe(DRAFTS);

    const timed = (label: string, explained: Explained) => {
      expect(explained.profile, `${label} runs as the application role under row security`).toEqual({ role: 'ai_hr_app', bypass: false, rowSecurity: 'on', jit: 'off' });
      const all = nodes(explained.plan);
      const buffers = (explained.plan['Shared Hit Blocks'] ?? 0) + (explained.plan['Shared Read Blocks'] ?? 0);
      const read = all.filter((n) => ['employee_draft', LINE, TABLE].includes(n['Relation Name'] ?? '') && /Scan/.test(n['Node Type']));
      console.log('POLICY_TIMING_10630 ' + JSON.stringify({ label, executionMs: explained.executionMs, planningMs: explained.planningMs, buffers, scans: read.map((n) => `${n['Node Type']} ${n['Relation Name']} rows ${n['Actual Rows']} loops ${n['Actual Loops']}`) }));
      expect(read.length, `${label}: it looks the draft up`).toBeGreaterThan(0);
      for (const n of read) expect((n['Actual Rows'] ?? 0) * (n['Actual Loops'] ?? 0), `${label}: ${n['Relation Name']} by key, never the whole table`).toBeLessThanOrEqual(2);
      expect(explained.executionMs, `${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS.one.executionMs);
      expect(explained.planningMs, `${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS.one.planningMs);
      expect(buffers, `${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS.one.buffers);
    };
    for (const [n, [label, ctx, , companyId]] of personas().entries()) {
      const [template] = await owner.db.select({ id: schema.hiringDefaultTemplate.id, name: schema.hiringDefaultTemplate.name }).from(schema.hiringDefaultTemplate).where(eq(schema.hiringDefaultTemplate.companyId, companyId)).limit(1);
      const made = await observeStatements(() => createEmployeeDraftWithReservedCode(ctx, { companyId, fullName: 'Fictional Timed Hire', primaryEmail: `timed.${n}@fixture.invalid`, employeeIdMode: 'manual', employeeCode: `TIMED${n}`, hiringTemplateId: template.id }));
      const id = made.result.id;
      const read = await observeStatements(() => getEmployeeDraft(ctx, id));
      expect(read.result?.hiringTemplate?.name).toBe(template.name);
      const one = statementOf(read, /left join "employee_draft_hiring_template"/i);
      timed(`draft with its line | ${label}`, await explainWarm(one.identity, one.statement));
      const insert = statementOf(made, /insert into "employee_draft_hiring_template"/i);
      await owner.db.delete(schema.employeeDraftHiringTemplate).where(eq(schema.employeeDraftHiringTemplate.draftId, id));
      timed(`line written | ${label}`, await explainWarm(insert.identity, insert.statement));
      await owner.db.delete(schema.employeeDraft).where(eq(schema.employeeDraft.id, id));
    }
  }, 300_000);

  it('at the database itself: another company, an all-companies row and another tenant are out of reach', async () => {
    const T = schema.hiringDefaultTemplate;
    const own = fixture.singleCompanyId;
    const [foreign] = await owner.db.select({ id: T.id }).from(T).where(eq(T.companyId, b.companyId)).limit(1);
    const [shared] = await owner.db.select({ id: T.id }).from(T).where(sql`${T.companyId} is null`).limit(1);
    const single = fixture.personas.single;
    const values = (companyId: string | null, tenantId = b.tenantId) => ({ tenantId, companyId, name: 'Out of reach', data: {} });
    // Another company's template is neither read nor written; an all-companies one is read, never written.
    expect(await withTenant(single, (tx) => tx.select({ id: T.id }).from(T).where(eq(T.id, foreign.id)))).toEqual([]);
    expect(await withTenant(single, (tx) => tx.select({ id: T.id }).from(T).where(eq(T.id, shared.id)))).toHaveLength(1);
    for (const id of [foreign.id, shared.id]) {
      expect(await withTenant(single, (tx) => tx.update(T).set({ name: 'Taken over' }).where(eq(T.id, id)).returning({ id: T.id }))).toEqual([]);
      expect(await withTenant(single, (tx) => tx.delete(T).where(eq(T.id, id)).returning({ id: T.id }))).toEqual([]);
    }
    for (const companyId of [b.companyId, null])
      await expect(withTenant(single, (tx) => tx.insert(T).values(values(companyId)))).rejects.toMatchObject({ cause: { code: '42501' } });
    // Nor can a template of their own be handed to another company, or to all of them.
    for (const companyId of [b.companyId, null])
      await expect(withTenant(single, (tx) => tx.update(T).set({ companyId }).where(eq(T.companyId, own)))).rejects.toMatchObject({ cause: { code: '42501' } });
    // An employee reads nothing, and another tenant reads and writes nothing.
    const employee: SessionContext = { ...(await entitledCtx(b, ['employee'])), userId: await createAppUser(b.tenantId, null, 'employee'), roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
    expect(await withTenant(employee, (tx) => tx.select({ id: T.id }).from(T))).toEqual([]);
    const other = await seedBase();
    const elsewhere = await entitledCtx(other);
    expect(await withTenant(elsewhere, (tx) => tx.select({ id: T.id }).from(T))).toEqual([]);
    await expect(withTenant(elsewhere, (tx) => tx.insert(T).values(values(b.companyId)))).rejects.toMatchObject({ cause: { code: '42501' } });
    // A template of one tenant can never name a company of another, even written by the owner of the database.
    await expect(owner.db.insert(T).values(values(other.companyId))).rejects.toMatchObject({ cause: { code: '23503' } });
    expect(await owner.db.$count(T), 'nothing changed').toBe(fixture.companyIds.length * PER_COMPANY + FOR_ALL);
  }, 120_000);
});
