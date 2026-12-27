/**
 * ADR 0181 access-rule timing for migration 10700 (db/migrations/10700_leave_benefit_date.sql, board 7ee0135e revision 3), on the
 * fictional 71-company / 1,000-employment group fixture (buildScaleFixture), with a live date and an ended one for EVERY
 * employment, which is far more than an installation will hold.
 *
 * 10700 creates one new table with new rules and changes no existing table or rule, so there is no old text to compare: the new
 * text is timed alone with EXPLAIN ANALYZE, for the group administrator, the administrator granted all 71 companies one by one and
 * an administrator of one company:
 *   read    the engines' own statement (countingLeaveBenefitDatesTx) for the whole group at once;
 *   end     the UPDATE that ends every live row the session may end;
 *   insert  a live row for every employment the session administers.
 * Each finds exactly the rows an independent owner count expects (a reader's own employment included), and the helpers behind the rules run once per statement, never
 * once per row. The last test counts the statements the entitlement resolver sends for 1,000 employees: one more than before when
 * nobody has a date, and one more again when somebody has. Every measurement is one `POLICY_TIMING_10700 {json}` line. All names
 * are invented.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import '../core/movement';
import { countingLeaveBenefitDatesTx } from '../core/leave-benefit-date-row';
import { buildTemplateEntitlementResolver } from '../core/entitlement-template';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { explainStatements, isIdentityStatement, observeStatements } from './helpers/statement-observer';
import { grade, table } from './helpers/leave-benefit-date-fixture';
import {measureAgainWhenSlow} from './helpers/timing-retake';

const LIMITS = { readMs: 400, writeMs: 1500, planningMs: 400 };
const PERSONAS = ['group', 'multi', 'single'] as const;
type PlanNode = { 'Node Type': string; 'Parent Relationship'?: string; 'Subplan Name'?: string; 'Actual Rows'?: number; 'Actual Loops'?: number; Plans?: PlanNode[] };
const ROLLBACK = new Error('rolled back on purpose');
let b: Base;
let fixture: ScaleFixture;
let jg1: string;
let jg2: string;
/** Employments the persona administers, counted by the owner. */
const expected = {} as Record<(typeof PERSONAS)[number], number>;
/** Employments whose date the persona may read: the same ones and their own, which the fixture keeps in the group company. */
const readable = {} as Record<(typeof PERSONAS)[number], number>;

const live = sql`insert into employment_leave_benefit_date (tenant_id, employment_id, grade_id, kept_grade_id, grade_started_on, benefit_on)`;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  const ctx = fixture.personas.group;
  [jg1, jg2] = [await grade({ b }, 'JG1'), await grade({ b }, 'JG2')];
  await table({ ctx }, 'Fictional JG1 Standard', b.annualLeaveTypeId, 14, { gradeIds: [jg1] });
  await table({ ctx }, 'Fictional JG2 Standard', b.annualLeaveTypeId, 18, { gradeIds: [jg2] });
  await owner.db.execute(sql`update employment set grade_id = ${jg2}::uuid where tenant_id = ${b.tenantId}::uuid`);
  const count = async (where: ReturnType<typeof sql>) => Number(Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from employment where tenant_id = ${b.tenantId}::uuid and ${where}`))[0].n);
  expected.group = await count(sql`true`);
  expected.multi = expected.group;
  expected.single = await count(sql`company_id = ${fixture.singleCompanyId}::uuid`);
  readable.group = readable.multi = expected.group;
  readable.single = await count(sql`(company_id = ${fixture.singleCompanyId}::uuid or person_id = ${fixture.personas.single.personId}::uuid)`);
  expect(readable.single).toBe(expected.single + 1);
  expect(expected.group).toBeGreaterThanOrEqual(1000);
  expect(expected.single).toBeGreaterThan(0);
}, 300_000);
afterAll(closeAll);

const everyEmployee = async () => Array.from(await owner.db.execute<{ id: string }>(sql`select id from employment where tenant_id = ${b.tenantId}::uuid order by id`)).map((row) => row.id);

const walk = (node: PlanNode, out: PlanNode[] = []): PlanNode[] => { out.push(node); for (const child of node.Plans ?? []) walk(child, out); return out; };
/** One write under EXPLAIN ANALYZE as the persona, undone afterwards. */
async function write(label: string, ctx: SessionContext, statement: ReturnType<typeof sql>, rows: number, before?: (tx: Tx) => Promise<unknown>) {
  let read: { Plan: PlanNode; 'Execution Time': number; 'Planning Time': number } | null = null;
  await withTenant(ctx, async (tx) => {
    await before?.(tx);
    const [row] = Array.from(await tx.execute<{ 'QUERY PLAN': [NonNullable<typeof read>] }>(sql`explain (analyze, buffers, format json) ${statement}`));
    read = row['QUERY PLAN'][0];
    throw ROLLBACK;
  }).catch((error) => { if (error !== ROLLBACK) throw error; });
  const plan = read as unknown as { Plan: PlanNode; 'Execution Time': number; 'Planning Time': number };
  const nodes = walk(plan.Plan);
  const written = nodes.find((node) => node['Node Type'] === 'ModifyTable')!.Plans!.filter((node) => node['Parent Relationship'] === 'Outer').reduce((sum, node) => sum + (node['Actual Rows'] ?? 0) * (node['Actual Loops'] ?? 1), 0);
  console.log('POLICY_TIMING_10700 ' + JSON.stringify({ label, rows: written, executionMs: plan['Execution Time'], planningMs: plan['Planning Time'] }));
  expect(written, `${label}: rows`).toBe(rows);
  expect(plan['Execution Time'], `${label}: execution ms`).toBeLessThanOrEqual(LIMITS.writeMs);
  expect(plan['Planning Time'], `${label}: planning ms`).toBeLessThanOrEqual(LIMITS.planningMs);
  const once = nodes.filter((node) => node['Subplan Name']?.startsWith('InitPlan'));
  expect(once.length, `${label}: the access answers are asked per statement`).toBeGreaterThan(0);
  expect(once.filter((node) => (node['Actual Loops'] ?? 0) > 1), `${label}: and never per row`).toEqual([]);
}

describe('10700: the leave benefit date rules at group scale', () => {
  it('statements: one more for 1,000 employees without a date, and one more again when dates exist', async () => {
    const ctx = fixture.personas.group;
    const ids = await everyEmployee();
    const resolve = (benefitDates: 'live' | 'none') =>
      observeStatements(() => withTenant(ctx, (tx) => buildTemplateEntitlementResolver(tx, { employmentIds: ids, leaveTypeIds: [b.annualLeaveTypeId], asOf: '2026-12-01', benefitDates })));
    const without = await resolve('none');
    const nobody = await resolve('live');
    await owner.db.execute(sql`${live} select tenant_id, id, ${jg2}::uuid, ${jg1}::uuid, '2026-07-01', '2026-10-01' from employment where tenant_id = ${b.tenantId}::uuid`);
    const everybody = await resolve('live');
    console.log('POLICY_TIMING_10700 ' + JSON.stringify({ label: 'resolver', employees: ids.length, without: without.statements.length, nobody: nobody.statements.length, everybody: everybody.statements.length, ms: [without.ms, nobody.ms, everybody.ms].map(Math.round) }));
    expect(without.statements.length).toBeGreaterThan(0);
    expect(nobody.statements.length).toBe(without.statements.length + 1);
    expect(everybody.statements.length).toBe(without.statements.length + 2);
    // An ended date beside every live one, for the reads below.
    await owner.db.execute(sql`insert into employment_leave_benefit_date (tenant_id, employment_id, grade_id, kept_grade_id, grade_started_on, benefit_on, ended_at, ended_kind)
      select tenant_id, id, ${jg2}::uuid, ${jg1}::uuid, '2026-07-01', '2026-09-01', now(), 'replaced' from employment where tenant_id = ${b.tenantId}::uuid`);
    await owner.db.execute(sql`analyze public.employment_leave_benefit_date, public.employment`);
  }, 300_000);

  it('read: the live dates of the whole group in one bounded statement', async () => {
    const ids = await everyEmployee();
    for (const persona of PERSONAS) {
      const ctx: SessionContext = { ...fixture.personas[persona] };
      const run = await observeStatements(() => withTenant(ctx, (tx) => countingLeaveBenefitDatesTx(tx, ids)));
      expect(run.result.length, persona).toBe(readable[persona]);
      expect(run.result.every((row) => row.benefitOn === '2026-10-01'), persona).toBe(true);
      await measureAgainWhenSlow(`read ${persona}`, async (within) => {
        const reads = await explainStatements(run.statements.filter((s) => isIdentityStatement(s.sql) || /from "employment_leave_benefit_date"/.test(s.sql)));
        expect(reads, `${persona}: the statements timed`).toHaveLength(1);
        const [timed] = reads;
        console.log('POLICY_TIMING_10700 ' + JSON.stringify({ label: `read ${persona}`, rows: run.result.length, executionMs: timed.executionMs, planningMs: timed.planningMs, hotspots: timed.hotspots.slice(0, 4) }));
        expect(timed.error, persona).toBeUndefined();
        expect(timed.executionMs, persona).not.toBeNull();
        within(`${persona}: execution ms`, timed.executionMs!, LIMITS.readMs);
        within(`${persona}: planning ms`, timed.planningMs!, LIMITS.planningMs);
        expect(timed.hotspots.filter((spot) => spot.subplan?.startsWith('InitPlan') && spot.loops > 1), `${persona}: the access answers are asked once`).toEqual([]);
      });
    }
  }, 300_000);

  it('write: ending and setting a date for everybody the session administers', async () => {
    for (const persona of PERSONAS) {
      const ctx: SessionContext = { ...fixture.personas[persona] };
      const end = sql`update employment_leave_benefit_date set ended_at = now(), ended_kind = 'unticked' where ended_at is null`;
      await write(`end ${persona}`, ctx, end, expected[persona]);
      await write(
        `insert ${persona}`, ctx,
        sql`${live} select tenant_id, id, ${jg2}::uuid, ${jg1}::uuid, '2026-07-01', '2026-11-01' from employment where company_id = any ((select app.admin_company_ids())::uuid[])`,
        expected[persona], (tx) => tx.execute(end),
      );
    }
  }, 300_000);
});
