/**
 * ADR 0181 timing evidence for migration 11050 (db/migrations/11050_work_email_generator.sql, board 59c30760): the rules of its
 * three new tables and app.work_emails_taken, timed with EXPLAIN (ANALYZE, BUFFERS) on the fictional 71-company group fixture
 * (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts) with 60,000 more people and as many drafts: with a few thousand
 * drafts reading the whole table is the cheaper plan, and the index would not be tried.
 *
 * THE RULES (the tables are new, so there is no old text). Every one asks `tenant_id = (SELECT app.current_tenant_id())` and:
 *  - work_email_template, read: `(SELECT app.is_group_admin())`, an all-companies row and `(SELECT app.is_admin())`, or its id is
 *    in one array, the templates that name a company of `(SELECT app.admin_company_ids())`;
 *  - its insert, update and delete: no agent, and a group administrator, or not for all companies and not in one array, the
 *    templates that name somebody else's company (app.work_email_shared_templates, asked once with the caller's companies);
 *  - work_email_template_company: read by an administrator, written for a company of the caller's under the same array;
 *  - work_email_setting: read by an administrator, written by a group administrator.
 * No answer takes a column of the row, so each runs once per statement as an InitPlan, never once per template.
 *
 * THE CONFIGURATION: each of the 71 companies has one active template of its own and nine inactive ones that also name the next
 * company; 30 are for all companies. The statements timed are the ones the services run, captured with observeStatements under
 * each session's own identity statement and re-run in the application role in a rolled-back transaction:
 *  1. one page of the list, its count and one template (readWorkEmailSettings);
 *  2. the permission of a create with the company's template in it, and the question of a save that activates a template;
 *  3. the writes of a new template and of an edit;
 *  4. the 61 addresses of one Generate (app.work_emails_taken), and the text inside that function, which must use both indexes.
 *
 * ACCESS CONFIGURATION, as test/entitlement-selection-10040-policy-timing.test.ts explains it: the access steps staging runs
 * are pinned before anything is timed and put back afterwards, so the numbers are those of an installation.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { createEmployeeDraftWithReservedCode } from '../core/employee-draft';
import {
  createWorkEmailTemplate, readWorkEmailSettings, setWorkEmailGeneratorEnabled, suggestWorkEmail, updateWorkEmailTemplate, type WorkEmailTemplateInput,
} from '../core/work-email-generator';
import { publishWorkforceCapabilities } from '../deploy/access/publish-workforce-capabilities';
import { pgSqlState } from '../lib/db-error';
import { parseKeysetPageQuery } from '../lib/pagination';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { isIdentityStatement, observeStatements, type Captured } from './helpers/statement-observer';
import { explainSteady } from './helpers/steady-explain';

const MIGRATION = '11050_work_email_generator.sql';
const PER_COMPANY = 10;
const FOR_ALL = 30;
const PEOPLE = 60_000;
const DRAFTS = 60_000;
/** Ceilings per statement on the CI runner, EXPLAIN ANALYZE overhead included; buffers are of the whole statement. Set from the
 *  first run (29 December 2026): the most of any administrator was 12.9 ms and 1,063 buffers for a list, 16.8 ms and 1,889 for one
 *  template, 43.1 ms and 4,211 for a write, 8.1 ms and 1,453 for the lookup, planning below 0.6 ms. Nearly all of it is the
 *  caller's own companies being worked out, once for a statement. Buffers do not vary from run to run and get a little room; a
 *  shared runner's clock does and gets more. */
const PLAN_LIMITS = {
  list: { executionMs: 60, planningMs: 25, buffers: 1_300 },
  one: { executionMs: 80, planningMs: 25, buffers: 2_300 },
  write: { executionMs: 150, planningMs: 25, buffers: 5_000 },
  taken: { executionMs: 50, planningMs: 25, buffers: 1_900 },
} as const;

let b: Base;
let fixture: ScaleFixture;
/** The active template of each company, in the order of fixture.companyIds. */
let own: string[];

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  const T = schema.workEmailTemplate, L = schema.workEmailTemplateCompany;
  const row = (over: Partial<typeof T.$inferInsert>) => ({ id: randomUUID(), tenantId: b.tenantId, name: 'Fictional template', allCompanies: false, usernameRule: 'initials' as const, whenTaken: 'number' as const, domain: 'example.com', active: false, ...over });
  const templates: ReturnType<typeof row>[] = [], links: (typeof L.$inferInsert)[] = [];
  own = fixture.companyIds.map((companyId, c) => {
    for (let i = 0; i < PER_COMPANY; i++) {
      const template = row({ name: `Fictional template ${String(c).padStart(2, '0')}-${i}`, active: i === 0 });
      templates.push(template);
      for (const named of i === 0 ? [companyId] : [companyId, fixture.companyIds[(c + 1) % fixture.companyIds.length]]) links.push({ templateId: template.id, tenantId: b.tenantId, companyId: named, active: i === 0 });
    }
    return templates[templates.length - PER_COMPANY].id;
  });
  for (let i = 0; i < FOR_ALL; i++) templates.push(row({ name: `Fictional group template ${String(i).padStart(2, '0')}`, allCompanies: true, active: i === 0 }));
  await owner.db.insert(T).values(templates);
  await owner.db.insert(L).values(links);
  // A large tenant. The row triggers have nothing to do for people without an employment, and are left out to save minutes.
  await owner.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    await tx.execute(sql`insert into person (tenant_id, full_name, primary_email) select ${b.tenantId}::uuid, 'Fictional Person ' || i,
      case when i = 0 then 'lyw' when i <= 40 then 'LYW' || i else 'many.' || i end || '@example.com' from generate_series(0, ${PEOPLE - 1}::int) i`);
    await tx.execute(sql`insert into employee_draft (tenant_id, company_id, label, data) select ${b.tenantId}::uuid, ${b.companyId}::uuid, 'Fictional draft ' || i,
      jsonb_build_object('profile', jsonb_build_object('fullName', 'Fictional Draft', 'primaryEmail', case when i <= 45 then 'lyw' || i else 'draft.' || i end || '@example.com')) from generate_series(41, ${DRAFTS + 40}::int) i`);
  });
  await pinAccess();
  await setWorkEmailGeneratorEnabled(fixture.personas.group, { enabled: true });
  await owner.client.unsafe('analyze public.work_email_template, public.work_email_template_company, public.work_email_setting, public.person, public.employee_draft, public.company, public.employment, public.domain_event');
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
const blocks = (n: PlanNode) => (n['Shared Hit Blocks'] ?? 0) + (n['Shared Read Blocks'] ?? 0);

/** The second run: the first fills the cache. */
const explainWarm = (at: { identity: Captured; statement: Captured }) => explainSteady<PlanNode>(at.identity, at.statement);
function statementOf(observed: { statements: Captured[] }, match: RegExp): { identity: Captured; statement: Captured } {
  const index = observed.statements.findIndex((s) => match.test(s.sql));
  expect(index, `a statement matching ${match}`).toBeGreaterThan(0);
  const identity = [...observed.statements.slice(0, index)].reverse().find((s) => isIdentityStatement(s.sql));
  expect(identity, 'its identity statement').toBeTruthy();
  return { identity: identity!, statement: observed.statements[index] };
}
function expectWithin(label: string, kind: keyof typeof PLAN_LIMITS, explained: Explained) {
  expect(explained.profile, `${label} runs as the application role under row security`).toEqual({ role: 'ai_hr_app', bypass: false, rowSecurity: 'on', jit: 'off' });
  const all = nodes(explained.plan), buffers = blocks(explained.plan);
  console.log('POLICY_TIMING_11050 ' + JSON.stringify({
    label, executionMs: Math.round(explained.executionMs * 100) / 100, planningMs: Math.round(explained.planningMs * 100) / 100, buffers,
    nodes: all.map((n) => ({ node: n['Node Type'], relation: n['Relation Name'] ?? n['Index Name'] ?? null, subplan: n['Subplan Name'] ?? null, rows: n['Actual Rows'] ?? 0, loops: n['Actual Loops'] ?? 0, filter: n.Filter ? n.Filter.slice(0, 200) : null })),
  }));
  expect(explained.executionMs, `${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
  expect(explained.planningMs, `${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
  expect(buffers, `${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
  return all;
}
function expectBounded(label: string, kind: keyof typeof PLAN_LIMITS, explained: Explained) {
  const all = expectWithin(label, kind, explained);
  const rules = all.filter((n) => (n['Relation Name'] ?? n['Index Name'] ?? '').startsWith('work_email_'));
  const initPlans = all.filter((n) => /^InitPlan/.test(n['Subplan Name'] ?? ''));
  expect(rules.length, `${label}: the plan reads or writes the new tables`).toBeGreaterThan(0);
  for (const n of rules) expect(`${n.Filter ?? ''} ${n['Index Cond'] ?? ''}`, `${label}: no authority call per row`).not.toMatch(/\bapp\.\w+\(/);
  expect(initPlans.length, `${label}: the rule's answers are InitPlans`).toBeGreaterThan(0);
  expect(Math.max(...initPlans.map((n) => n['Actual Loops'] ?? 0)), `${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
}

/** Each administrator, how many templates they may read, and a company whose templates they write. */
const personas = (): [string, SessionContext, number, string][] => [
  ['group administrator', fixture.personas.group, fixture.companyIds.length * PER_COMPANY + FOR_ALL, b.companyId],
  ['administrator granted all 71 companies', fixture.personas.multi, fixture.companyIds.length * PER_COMPANY + FOR_ALL, b.companyId],
  // Their own ten, the nine of the company before that name theirs as well, and those for all.
  ['company-scoped administrator', fixture.personas.single, PER_COMPANY + PER_COMPANY - 1 + FOR_ALL, fixture.singleCompanyId],
];
const page = parseKeysetPageQuery({});
const input = (over: Partial<WorkEmailTemplateInput>): WorkEmailTemplateInput => ({ name: 'Fictional timed', allCompanies: false, companyIds: [], rule: 'initials', whenTaken: 'number', domain: 'example.com', active: false, ...over });

describe(`${MIGRATION}: rules and lookup at group scale (71 companies, 740 templates, 61,000 people)`, () => {
  it('the tables: grants to the application only, row security on and forced; the indexes are not unique', async () => {
    const shape = Array.from(await owner.db.execute<Record<string, unknown>>(sql`select c.relname as name, c.relrowsecurity and c.relforcerowsecurity as forced,
      (select string_agg(p, ',' order by p) from unnest(array['select','insert','update','delete','truncate']) p where has_table_privilege('ai_hr_app', c.oid, p)) as grants,
      (select count(*)::int from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = c.relname and g.grantee = 'PUBLIC') as "publicGrants",
      (select count(*)::int from pg_policies where schemaname = 'public' and tablename = c.relname) as policies
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('work_email_template', 'work_email_template_company', 'work_email_setting') order by 1`), (row) => ({ ...row }));
    expect(shape).toEqual([
      { name: 'work_email_setting', forced: true, grants: 'insert,select,update', publicGrants: 0, policies: 3 },
      { name: 'work_email_template', forced: true, grants: 'delete,insert,select,update', publicGrants: 0, policies: 4 },
      { name: 'work_email_template_company', forced: true, grants: 'delete,insert,select', publicGrants: 0, policies: 3 },
    ]);
    const indexes = Array.from(await owner.db.execute<Record<string, unknown>>(sql`select i.indexrelid::regclass::text as name, i.indisunique as "unique", i.indisvalid as valid from pg_index i
      where i.indexrelid::regclass::text in ('person_tenant_work_email_idx', 'employee_draft_tenant_work_email_idx') order by 1`), (row) => ({ ...row }));
    expect(indexes).toEqual([{ name: 'employee_draft_tenant_work_email_idx', unique: false, valid: true }, { name: 'person_tenant_work_email_idx', unique: false, valid: true }]);
  });

  it('the settings page: one page of the list, its count and the open template, for every administrator', async () => {
    for (const [label, ctx, readable, companyId] of personas()) {
      const templateId = own[fixture.companyIds.indexOf(companyId)];
      const observed = await observeStatements(() => readWorkEmailSettings(ctx, { page, templateId }));
      expect(observed.result.list.rows).toHaveLength(25);
      expect(observed.result.list.total).toEqual({ count: readable, capped: false });
      expect(observed.result.template).toMatchObject({ id: templateId, companyIds: [companyId], editable: true });
      expectBounded(`list | ${label}`, 'list', await explainWarm(statementOf(observed, /as company_names/)));
      expectBounded(`count | ${label}`, 'list', await explainWarm(statementOf(observed, /as n, [\s\S]* as enabled/)));
      expectBounded(`one | ${label}`, 'one', await explainWarm(statementOf(observed, /x\.version/)));
    }
  }, 300_000);

  it('the template of a company with the permission of a create, and the question before a template becomes active', async () => {
    for (const [n, [label, ctx, , companyId]] of personas().entries()) {
      const made = await observeStatements(() => createEmployeeDraftWithReservedCode(ctx, { companyId, fullName: 'Fictional Timed Hire', primaryEmail: `timed.${n}@example.com`, employeeIdMode: 'manual', employeeCode: `TIMED${n}` }));
      expectBounded(`permission and template | ${label}`, 'one', await explainWarm(statementOf(made, /as allowed,[\s\S]* as extra/)));
      const refused = await observeStatements(async () => { try { await createWorkEmailTemplate(ctx, input({ companyIds: [companyId], active: true })); return 'saved'; } catch (e) { return (e as { problem?: string }).problem; } });
      expect(refused.result).toBe('company_has_template');
      expectBounded(`which company has one | ${label}`, 'one', await explainWarm(statementOf(refused, /as company, x\.name as template/)));
    }
  }, 300_000);

  it('the writes of a new template and of an edit', async () => {
    const T = schema.workEmailTemplate, L = schema.workEmailTemplateCompany;
    for (const [label, ctx, , companyId] of personas()) {
      const created = await observeStatements(() => createWorkEmailTemplate(ctx, input({ name: `Timed ${label}`, companyIds: [companyId] })));
      const id = created.result.id;
      const updated = await observeStatements(() => updateWorkEmailTemplate(ctx, { id, version: 1, ...input({ name: `Timed again ${label}`, companyIds: [companyId] }) }));
      // The save stands, so its own version no longer matches; time the statement against the row as it was.
      await owner.db.update(T).set({ version: 1 }).where(eq(T.id, id));
      expectBounded(`update | ${label}`, 'write', await explainWarm(statementOf(updated, /update "work_email_template"/i)));
      await owner.db.delete(L).where(eq(L.templateId, id));
      expectBounded(`company added | ${label}`, 'write', await explainWarm(statementOf(created, /insert into "work_email_template_company"/i)));
      await owner.db.delete(T).where(eq(T.id, id));
      expectBounded(`insert | ${label}`, 'write', await explainWarm(statementOf(created, /insert into "work_email_template" /i)));
    }
  }, 300_000);

  it('the 61 addresses of one Generate, in one statement that reads only them', async () => {
    let taken: Captured | undefined;
    for (const [label, ctx, , companyId] of personas()) {
      const observed = await observeStatements(() => suggestWorkEmail(ctx, { companyId, fullName: 'Law Yi Wei' }));
      // lyw and 1 to 40 are people, most of them in capital letters; 41 to 45 are drafts.
      expect(observed.result).toMatchObject({ ok: true, email: 'lyw46@example.com', taken: 'lyw@example.com' });
      expect(observed.statements.filter((s) => s.sql.includes('app.work_emails_taken'))).toHaveLength(1);
      const at = statementOf(observed, /app\.work_emails_taken/);
      expectWithin(`61 addresses | ${label}`, 'taken', await explainWarm(at));
      taken = at.statement;
    }
    // EXPLAIN of a call does not show the plan inside the function, so its own text is explained with the same list.
    const [{ body }] = await owner.db.execute<{ body: string }>(sql`select prosrc as body from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'work_emails_taken'`);
    const query = /RETURN QUERY([\s\S]*?);\s*END;/.exec(body)?.[1];
    expect(query, 'the function still answers with one query').toBeTruthy();
    const list = String(taken!.params[0]);
    expect(list).toMatch(/^\{"lyw@example\.com",/);
    const text = query!.replaceAll('p_emails', `'${list}'::text[]`).replaceAll('v_tenant', `'${b.tenantId}'::uuid`).replaceAll('p_except_person', 'null::uuid').replaceAll('p_except_draft', 'null::uuid');
    const rows = await owner.client.unsafe(`explain (analyze, buffers, format json) ${text}`);
    const plan = (rows[0] as unknown as Record<string, [{ Plan: PlanNode; 'Execution Time': number }]>)['QUERY PLAN'][0];
    const all = nodes(plan.Plan);
    console.log('WORK_EMAILS_TAKEN_PLAN ' + JSON.stringify({ executionMs: plan['Execution Time'], buffers: blocks(plan.Plan), nodes: all.map((n) => `${n['Node Type']} ${n['Index Name'] ?? n['Relation Name'] ?? ''} rows ${n['Actual Rows']} loops ${n['Actual Loops']}`) }));
    for (const index of ['person_tenant_work_email_idx', 'employee_draft_tenant_work_email_idx']) expect(all.some((n) => n['Index Name'] === index), `${index} is used`).toBe(true);
    for (const table of ['person', 'employee_draft']) expect(all.filter((n) => n['Node Type'] === 'Seq Scan' && n['Relation Name'] === table), `${table} is never read whole`).toEqual([]);
  }, 300_000);

  it('at the database itself: another company, an all-companies row, the switch and another tenant are out of reach', async () => {
    const T = schema.workEmailTemplate, L = schema.workEmailTemplateCompany, S = schema.workEmailSetting;
    const single = fixture.personas.single, mine = fixture.singleCompanyId, place = fixture.companyIds.indexOf(mine);
    const foreign = own[(place + 5) % own.length];
    const [shared] = await owner.db.select({ id: T.id }).from(T).where(eq(T.allCompanies, true)).limit(1);
    // An inactive one of theirs also names the next company.
    const [withNext] = await owner.db.select({ id: T.id }).from(T).innerJoin(L, eq(L.templateId, T.id)).where(and(eq(L.companyId, mine), eq(T.active, false), eq(T.name, `Fictional template ${String(place).padStart(2, '0')}-1`))).limit(1);
    const values = (over: Partial<typeof T.$inferInsert> = {}) => ({ id: randomUUID(), tenantId: b.tenantId, name: 'Out of reach', allCompanies: false, usernameRule: 'initials' as const, whenTaken: 'number' as const, domain: 'example.com', active: false, ...over });
    const code = async (work: Promise<unknown>) => { try { await work; } catch (e) { return pgSqlState(e); } return 'nothing was refused'; };
    const before = [await owner.db.$count(T), await owner.db.$count(L)];

    expect(await withTenant(single, (tx) => tx.select({ id: T.id }).from(T).where(eq(T.id, foreign)))).toEqual([]);
    for (const id of [shared.id, withNext.id]) expect(await withTenant(single, (tx) => tx.select({ id: T.id }).from(T).where(eq(T.id, id)))).toHaveLength(1);
    for (const id of [foreign, shared.id, withNext.id]) {
      expect(await withTenant(single, (tx) => tx.update(T).set({ domain: 'taken.example.com' }).where(eq(T.id, id)).returning({ id: T.id }))).toEqual([]);
      expect(await withTenant(single, (tx) => tx.delete(T).where(eq(T.id, id)).returning({ id: T.id }))).toEqual([]);
      expect(await withTenant(single, (tx) => tx.delete(L).where(eq(L.templateId, id)).returning({ id: L.templateId }))).toEqual([]);
    }
    expect(await code(withTenant(single, (tx) => tx.insert(T).values(values({ allCompanies: true }))))).toBe('42501');
    expect(await code(withTenant(single, (tx) => tx.update(T).set({ allCompanies: true }).where(eq(T.id, own[place]))))).toBe('42501');
    // A company they do not administer cannot be named, neither in a new template nor in their own, and their company cannot join somebody else's.
    const other = fixture.companyIds[(place + 5) % own.length];
    expect(await code(withTenant(single, async (tx) => { const row = values(); await tx.insert(T).values(row); await tx.insert(L).values({ templateId: row.id, tenantId: b.tenantId, companyId: other, active: false }); }))).toBe('42501');
    expect(await code(withTenant(single, (tx) => tx.insert(L).values({ templateId: own[place], tenantId: b.tenantId, companyId: other, active: true })))).toBe('42501');
    expect(await code(withTenant(single, (tx) => tx.insert(L).values({ templateId: foreign, tenantId: b.tenantId, companyId: mine, active: true })))).toBe('42501');
    // Nobody writes the copy of the status on a company's row, not even its own administrator.
    expect(await code(withTenant(fixture.personas.group, (tx) => tx.update(L).set({ active: true }).where(eq(L.templateId, withNext.id))))).toBe('42501');
    // The switch.
    expect(await withTenant(single, (tx) => tx.update(S).set({ enabled: false }).returning({ enabled: S.enabled }))).toEqual([]);
    expect(await code(withTenant(single, (tx) => tx.insert(S).values({ tenantId: b.tenantId, enabled: false }).onConflictDoNothing()))).toBe('42501');
    expect(await withTenant(single, (tx) => tx.select({ enabled: S.enabled }).from(S))).toEqual([{ enabled: true }]);

    // An employee reads nothing, and another tenant reads and writes nothing.
    const employee: SessionContext = { ...(await entitledCtx(b, ['employee'])), userId: await createAppUser(b.tenantId, null, 'employee'), roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
    const stranger = await seedBase(), elsewhere = await entitledCtx(stranger);
    for (const ctx of [employee, elsewhere]) {
      expect(await withTenant(ctx, (tx) => tx.select({ id: T.id }).from(T))).toEqual([]);
      expect(await withTenant(ctx, (tx) => tx.select({ id: L.templateId }).from(L))).toEqual([]);
      expect(await withTenant(ctx, (tx) => tx.select({ enabled: S.enabled }).from(S))).toEqual([]);
      expect(await code(withTenant(ctx, (tx) => tx.insert(T).values(values())))).toBe('42501');
      expect(await code(withTenant(ctx, (tx) => tx.insert(S).values({ tenantId: b.tenantId, enabled: true })))).toBe('42501');
    }
    // Even the owner of the database cannot name a company of another tenant, a status the template does not have, or a second active one.
    expect(await code(owner.db.insert(L).values({ templateId: withNext.id, tenantId: b.tenantId, companyId: stranger.companyId, active: false }))).toBe('23503');
    expect(await code(owner.db.insert(L).values({ templateId: own[place], tenantId: b.tenantId, companyId: other, active: false }))).toBe('23503');
    expect(await code(owner.db.update(T).set({ active: true }).where(eq(T.id, withNext.id)))).toBe('23505');
    expect(await code(owner.db.insert(T).values(values({ allCompanies: true, active: true })))).toBe('23505');
    expect([await owner.db.$count(T), await owner.db.$count(L)], 'nothing changed').toEqual(before);
  }, 120_000);
});
