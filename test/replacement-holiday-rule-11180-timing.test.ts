/** Board 274894d1 — one replacement public holiday rule for every company, at group scale: ADR 0181 access-rule timing evidence for
 * migration 11180 (db/migrations/11180_replacement_holiday_organisation_rule.sql), on the fictional 71-company group fixture
 * (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts) with 5,000 employments.
 *
 * THE RULES (two are new, none is replaced):
 *  - replacement_holiday_policy_organisation_read: the version without a company, for whoever administers anybody. Its answer takes
 *    no column but company_id and runs once per statement as an InitPlan;
 *  - zz_replacement_holiday_definer_read: the set-based functions of 11180, which run as the owner, read the cases without the
 *    per-row question of the table's own rules. ai_hr_app gets nothing from it.
 *
 * WHAT IS MEASURED, for the group administrator, an administrator granted all 71 companies one by one and an administrator of one
 * company, in the application role under explain (analyze, buffers): the versions a page reads, the cases of 1,000 employees, a page
 * of the list (first, searched, last), the assigned days from a date, leave on a replacement public holiday, the progress of the
 * check, and the payroll runs that hold a day. Then, by the clock: how long saving the rule holds the Access lock with 5,000
 * employees to queue, and how many of them one pass of the minute runner checks. Every figure is printed as `POLICY_TIMING_11180`,
 * `RULE_SAVE_11180` or `FIRST_CHECK_11180`, then json. All names are invented. */
import { eq, sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listReplacementHolidayPolicies, reconcileReplacementHolidays } from '../core/holiday-replacements';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { runProvisionPass } from '../scripts/provision-runner';
import { REPLACEMENT_SWEEP_BUDGET_MS, sweepReplacementHolidayQueue } from '../scripts/replacement-holiday-sweep';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { on } from './helpers/replacement-holiday-dates';
import { saveRule, scaleAssignments, weekShift } from './helpers/replacement-holiday-fixture';
import { explainStatements, isIdentityStatement, observeStatements, type Captured } from './helpers/statement-observer';
import { explainSteady } from './helpers/steady-explain';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole statement). */
const PLAN_LIMITS: Record<'versions' | 'cases' | 'page' | 'payroll', { executionMs: number; planningMs: number; buffers: number }> = {
  versions: { executionMs: 200, planningMs: 100, buffers: 5_000 },
  cases: { executionMs: 500, planningMs: 100, buffers: 60_000 },
  page: { executionMs: 900, planningMs: 100, buffers: 120_000 },
  // Every payslip of 1,000 employees over two years.
  payroll: { executionMs: 500, planningMs: 100, buffers: 250_000 },
};
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: readonly Persona[] = ['group', 'multi', 'single'];
const HOLIDAYS = [on('2026-08-30'), on('2026-11-08')];

let b: Base;
let fixture: ScaleFixture;
let companyOf: Map<string, string>;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 5000, events: 200 });
  const shiftId = await weekShift(b);
  await owner.client.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await scaleAssignments(tx, b.tenantId);
    await tx`update employment set default_shift_id = ${shiftId}::uuid where tenant_id = ${b.tenantId}::uuid`;
    // The group company's calendar, which every company below it takes over.
    for (const day of HOLIDAYS) await tx`insert into holiday (tenant_id, country, company_id, holiday_date, name) values (${b.tenantId}::uuid, 'MY', ${b.companyId}::uuid, ${day}, 'Fictional Holiday')`;
    // Ten processed months with a payslip for everybody in six companies: the days that payroll holds.
    await tx`insert into payslip (tenant_id, batch_id, employment_id, basic_salary, gross_pay, total_deductions, net_pay, employer_cost, statutory)
      select b.tenant_id, b.id, e.id, 5000, 5000, 500, 4500, 5600, '{"epfEmployee":500,"epfEmployer":600}'::jsonb from payroll_batch b join employment e on e.company_id = b.company_id where b.tenant_id = ${b.tenantId}::uuid`;
    await tx`insert into replacement_holiday_queue (tenant_id, employment_id) select tenant_id, id from employment where tenant_id = ${b.tenantId}::uuid on conflict do nothing`;
  });
  companyOf = new Map((await owner.db.select({ id: schema.employment.id, companyId: schema.employment.companyId }).from(schema.employment).where(eq(schema.employment.tenantId, b.tenantId))).map((e) => [e.id, e.companyId]));
  await owner.client.unsafe('analyze');
}, 600_000);
afterAll(closeAll);

const ctxOf = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });
type PlanNode = { 'Node Type': string; 'Relation Name'?: string; 'Function Name'?: string; 'Subplan Name'?: string; 'Actual Rows'?: number; 'Actual Loops'?: number; 'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number; Plans?: PlanNode[] };

async function expectBounded(label: string, kind: keyof typeof PLAN_LIMITS, statements: readonly Captured[], match: RegExp) {
  const index = statements.findIndex((s) => match.test(s.sql));
  expect(index, `${label}: a statement matching ${match}`).toBeGreaterThan(0);
  const identity = [...statements.slice(0, index)].reverse().find((s) => isIdentityStatement(s.sql));
  expect(identity, `${label}: its identity statement`).toBeTruthy();
  const explained = await explainSteady<PlanNode>(identity!, statements[index]);
  expect(explained.profile, `${label} runs as the application role under row security`).toEqual({ role: 'ai_hr_app', bypass: false, rowSecurity: 'on', jit: 'off' });
  const buffers = (explained.plan['Shared Hit Blocks'] ?? 0) + (explained.plan['Shared Read Blocks'] ?? 0);
  console.log('POLICY_TIMING_11180 ' + JSON.stringify({ label, executionMs: Math.round(explained.executionMs * 100) / 100, planningMs: Math.round(explained.planningMs * 100) / 100, buffers, rows: explained.plan['Actual Rows'] }));
  expect(explained.executionMs, `${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
  expect(explained.planningMs, `${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
  expect(buffers, `${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
}
async function ask<T extends Record<string, unknown>>(persona: Persona, statement: SQL) {
  const observed = await observeStatements(() => withTenant(ctxOf(persona), async (tx) => [...(await tx.execute<T>(statement))]));
  return { rows: observed.result as T[], statements: observed.statements };
}

describe('11180 at group scale (71 companies, 5,000 employments)', () => {
  it('saving the rule holds the Access lock for about a second, and one pass of the minute runner stays inside its time', async () => {
    const save = async (label: string, over: Parameters<typeof saveRule>[1]) => {
      const started = performance.now();
      await saveRule(b, over);
      const ms = Math.round(performance.now() - started);
      const queued = (await owner.client`select count(*)::int as n from replacement_holiday_queue where tenant_id = ${b.tenantId}::uuid and reconciled_at is null and claimed_at is null`)[0].n as number;
      console.log('RULE_SAVE_11180 ' + JSON.stringify({ label, ms, queued }));
      return ms;
    };
    // The exclusive lock is the transaction's first statement: the whole call is the longest it can be held.
    const saves = [await save('all companies, first version', {}), await save('all companies, next version', { effectiveFrom: on('2026-02-01') }), await save('one company', { companyId: fixture.singleCompanyId })];
    for (const ms of saves) expect(ms).toBeLessThanOrEqual(2_500);

    // What one employee costs, statement by statement: a new one, and the same one again when nothing changed.
    const [one] = companyOf.keys();
    for (const label of ['first', 'again']) {
      const observed = await observeStatements(() => reconcileReplacementHolidays(ctxOf('group'), one));
      const slowest = (await explainStatements(observed.statements)).filter((s) => s.executionMs !== null).sort((x, y) => y.executionMs! + y.planningMs! - x.executionMs! - x.planningMs!);
      console.log('FIRST_CHECK_ONE_11180 ' + JSON.stringify({ label, ms: Math.round(observed.ms), statements: observed.statements.length, changed: observed.result.changed, readMs: Math.round(slowest.reduce((sum, s) => sum + s.executionMs! + s.planningMs!, 0)) }));
      for (const s of slowest.slice(0, 8)) console.log('FIRST_CHECK_SLOW_11180 ' + JSON.stringify({ label, ordinal: s.ordinal, sql: s.sql.replace(/\s+/g, ' ').slice(0, 160), executionMs: s.executionMs, planningMs: s.planningMs, buffers: s.buffers, hot: s.hotspots.slice(0, 3).map((h) => [h.node, h.relation, h.rows, h.loops, h.totalMs]) }));
    }
    const started = performance.now();
    const pass = await sweepReplacementHolidayQueue(owner);
    const ms = performance.now() - started;
    console.log('FIRST_CHECK_11180 ' + JSON.stringify({ ...pass, ms: Math.round(ms), employees: companyOf.size, msPerEmployee: Math.round((ms / Math.max(1, pass.processed)) * 10) / 10 }));
    expect(pass.failed).toBe(0);
    expect(pass.processed).toBeGreaterThan(50);
    expect(ms).toBeLessThanOrEqual(REPLACEMENT_SWEEP_BUDGET_MS + 5_000);
    expect((await owner.client`select count(*)::int as n from replacement_holiday_queue where claimed_at is not null`)[0].n, 'nobody stays claimed').toBe(0);
    // The whole minute pass while thousands still wait: provisioning and the reports first, then this check until its time is up.
    const passStarted = performance.now();
    expect(await runProvisionPass(owner)).toBe(0);
    const passMs = Math.round(performance.now() - passStarted);
    const waiting = (await owner.client`select count(*)::int as n from replacement_holiday_queue where tenant_id = ${b.tenantId}::uuid and reconciled_at is null`)[0].n as number;
    console.log('MINUTE_PASS_11180 ' + JSON.stringify({ ms: passMs, otherStagesMs: passMs - REPLACEMENT_SWEEP_BUDGET_MS, waiting }));
    expect(waiting, 'the queue was full to the end of the pass').toBeGreaterThan(1_000);
    expect(passMs).toBeLessThanOrEqual(REPLACEMENT_SWEEP_BUDGET_MS + 10_000);
  }, 300_000);

  it('the reads of the page and of the question on screen are set-based and bounded for every administrator', async () => {
    // The rest of the first check, written in one statement as it would leave them; and as many cases of another customer.
    const other = await seedBase();
    await owner.client.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into replacement_holiday (tenant_id, employment_id, company_id, source_holiday_id, source_date, source_name, policy_id, input_digest, status, replacement_date, reason)
        select e.tenant_id, e.id, e.company_id, h.id, h.holiday_date, h.name, (select p.id from replacement_holiday_policy p where p.tenant_id = e.tenant_id and p.company_id is null limit 1), 'fixture', 'allocated', h.holiday_date + 1, 'public_holiday_on_rest'
        from employment e join holiday h on h.company_id = ${b.companyId}::uuid and h.tenant_id = e.tenant_id where e.tenant_id = ${b.tenantId}::uuid on conflict do nothing`;
      await tx`insert into replacement_holiday_revision (tenant_id, allocation_id, employment_id, company_id, snapshot, created_by)
        select r.tenant_id, r.id, r.employment_id, r.company_id, jsonb_build_object('before', null, 'after', jsonb_build_object('replacementDate', r.replacement_date)), 'fixture' from replacement_holiday r
        where r.tenant_id = ${b.tenantId}::uuid and not exists (select 1 from replacement_holiday_revision v where v.allocation_id = r.id)`;
      await tx`insert into replacement_holiday (tenant_id, employment_id, company_id, source_holiday_id, source_date, source_name, input_digest, status, reason)
        select ${other.tenantId}::uuid, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), '2026-11-08', 'Other customer', 'fixture', 'review', 'policy_unconfirmed' from generate_series(1, 5000)`;
      // Three versions for every company beside the organisation's.
      await tx`insert into replacement_holiday_policy (tenant_id, company_id, effective_from, regime, confirmed, rest_mode, half_eligible, search_days, reason, created_by)
        select c.tenant_id, c.id, d.day::date, 'company_confirmed', true, 'scheduled_rest', true, 366, 'Fictional basis', 'fixture' from company c, (values ('2025-02-01'), ('2025-03-01'), ('2025-04-01')) d(day) where c.tenant_id = ${b.tenantId}::uuid`;
    });
    await owner.client.unsafe('analyze public.replacement_holiday, public.replacement_holiday_revision, public.replacement_holiday_policy, public.replacement_holiday_queue');
    const thousand = [...companyOf.keys()].slice(0, 1000);
    const array = (ids: readonly string[]) => sql`${`{${ids.join(',')}}`}::uuid[]`;
    const page = (over: { search?: string; from?: string; result?: string; back?: boolean; anchor?: string | null; limit?: number | null }) =>
      sql`select id, employment_id from app.replacement_holiday_cases(${over.search ?? null}, null, ${over.result ?? null}, ${over.from ?? on('2026-01-01')}::date, ${on('2026-12-31')}::date, ${over.anchor ?? null}::uuid, ${over.back ?? false}, ${over.limit === undefined ? 26 : over.limit}::integer)`;
    for (const persona of PERSONAS) {
      const mine = persona === 'single' ? [...companyOf].filter(([, company]) => company === fixture.singleCompanyId).map(([id]) => id) : [...companyOf.keys()];
      expect(mine.length).toBeGreaterThan(persona === 'single' ? 0 : 4900);

      const versions = await observeStatements(() => listReplacementHolidayPolicies(ctxOf(persona), fixture.companyIds));
      expect(versions.result.filter((row) => row.companyId === null)).toHaveLength(2);
      expect(new Set(versions.result.flatMap((row) => row.companyId ?? [])).size).toBe(persona === 'single' ? 1 : fixture.companyIds.length);
      await expectBounded(`versions | ${persona}`, 'versions', versions.statements, /from "replacement_holiday_policy"/i);

      const asked = persona === 'single' ? mine : thousand;
      const rows = await ask<{ employment_id: string }>(persona, sql`select employment_id from app.replacement_holiday_rows(${array([...new Set([...asked, ...thousand])])})`);
      expect(new Set(rows.rows.map((row) => row.employment_id)), `${persona}: exactly the administered employees`).toEqual(new Set(asked));
      await expectBounded(`cases of 1,000 employees | ${persona}`, 'cases', rows.statements, /replacement_holiday_rows/);

      const first = await ask<{ id: string }>(persona, page({}));
      expect(first.rows).toHaveLength(26);
      await expectBounded(`first page | ${persona}`, 'page', first.statements, /replacement_holiday_cases/);
      const next = await ask<{ id: string }>(persona, page({ anchor: first.rows[24].id }));
      expect(next.rows[0].id, `${persona}: the next page starts after the last row`).toBe(first.rows[25].id);
      const found = await ask<{ id: string }>(persona, page({ search: 'fx-00' }));
      await expectBounded(`searched page | ${persona}`, 'page', found.statements, /replacement_holiday_cases/);
      const last = await ask<{ id: string }>(persona, page({ back: true }));
      expect(last.rows.length).toBe(26);
      await expectBounded(`last page | ${persona}`, 'page', last.statements, /replacement_holiday_cases/);
      const assigned = await ask<{ n: number }>(persona, sql`select count(*)::int as n from (${page({ result: 'assigned', from: on('2026-11-01'), limit: null })}) x`);
      expect(assigned.rows[0].n).toBeGreaterThan(0);
      expect(assigned.rows[0].n).toBeLessThanOrEqual(mine.length);
      await expectBounded(`assigned from a date | ${persona}`, 'page', assigned.statements, /replacement_holiday_cases/);

      const leave = await ask(persona, sql`select allocation_id from app.replacement_holiday_leave(null)`);
      await expectBounded(`leave on the day | ${persona}`, 'page', leave.statements, /replacement_holiday_leave/);
      const progress = await ask<{ employees: number; checked: number }>(persona, sql`select employees, checked from app.replacement_holiday_check_progress()`);
      expect(progress.rows[0].employees).toBe(mine.length);
      await expectBounded(`progress | ${persona}`, 'cases', progress.statements, /check_progress/);
      const held = await ask(persona, sql`select employment_id from app.attendance_payroll_protection_read(${array(thousand)}, '2026-01-01', '2027-12-31')`);
      if (persona !== 'single') expect(held.rows.length).toBeGreaterThan(1000);
      await expectBounded(`payroll that holds a day, 1,000 employees | ${persona}`, 'payroll', held.statements, /protection_read/);
    }
  }, 600_000);
});
