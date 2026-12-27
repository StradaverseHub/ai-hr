/**
 * 7ee0135e revision 3, stage 2 — EMPLOYEE COVERAGE WITH BENEFIT EFFECTIVE DATES, on the fictional group of 71 companies and 1,000
 * employments: for every employee, and every way a table is chosen, the answer is `buildTemplateEntitlementResolver`'s own on the
 * same day. Every employee with a Job Grade has a row here: a date to come, one that has arrived, an ended one or one of a grade
 * that is not theirs, and each keeps the OTHER grade's table until the date.
 *  A. the page, the counts and one opened employee agree with the resolver before the date, on it and after it;
 *  B. at least one employee really changes table on the day, one gains one and one loses one, so A says something;
 *  C. a leave type nobody's Job Grade decides sends the statement it always sent, and no read takes a statement more.
 * Every name is invented.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTemplateEntitlementResolver } from '../core/entitlement-template';
import { withTenant, type SessionContext } from '../db/client';
import { serviceYearsAt } from '../lib/completed-years';
import type { EntitlementCoverageRow } from '../lib/entitlement-coverage';
import { entitlementCoverageDetail, entitlementCoveragePage, entitlementCoverageSummary } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { COVERAGE_DAY, addCoverageDetails, leaveTypeWith, type CoverageType } from './helpers/entitlement-coverage-fixture';
import { observeStatements } from './helpers/statement-observer';

const BEFORE = '2026-11-30';
const AFTER = '2026-12-02';
let b: Base;
let fixture: ScaleFixture;
const types: Record<string, CoverageType> = {};
type Person = { id: string; company_id: string; hired_on: string; dated: boolean };
let everyone: Person[];

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  const { executive, clerk, finance, stores } = await addCoverageDetails(b, fixture.companyIds);
  const everySeventh = fixture.employmentIds.filter((_, i) => i % 7 === 0);
  types.grades = await leaveTypeWith(b, 'By Grade Leave', [
    { name: 'Executive table', bands: [{ fromYears: 0, toYears: 5, days: 18 }, { fromYears: 5, toYears: null, days: 22 }], rules: [{ name: 'Executives', criteria: { gradeIds: [executive] } }] },
    { name: 'Clerk table', bands: [{ fromYears: 0, toYears: null, days: 14 }], rules: [{ name: 'Clerks', criteria: { gradeIds: [clerk] } }] },
  ]);
  types.oneGrade = await leaveTypeWith(b, 'One Grade Leave', [{ name: 'Executive table', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] } }] }, { name: 'Unused' }]);
  types.fallback = await leaveTypeWith(b, 'Grade Or Default Leave', [
    { name: 'Clerks in stores', rules: [{ name: 'Clerks in stores', criteria: { gradeIds: [clerk], departmentIds: stores } }] },
    { name: 'Everyone else', isDefault: true, bands: [{ fromYears: 0, toYears: 10, days: 8 }, { fromYears: 10, toYears: null, days: 12 }] },
  ]);
  types.mixed = await leaveTypeWith(b, 'Mixed Leave', [
    { name: 'By name', rules: [{ name: 'Every seventh executive', criteria: { gradeIds: [executive] }, named: everySeventh }] },
    { name: 'Tie one', rules: [{ name: 'Same one', criteria: { gradeIds: [clerk], employmentTypes: ['full_time'] } }] },
    { name: 'Tie two', rules: [{ name: 'Same two', criteria: { gradeIds: [clerk], employmentTypes: ['full_time'] } }] },
    { name: 'Department', rules: [{ name: 'Finance', criteria: { departmentIds: finance } }] },
    { name: 'Women executives', rules: [{ name: 'Women executives', criteria: { gradeIds: [executive], genders: ['female'] } }] },
  ]);
  types.noGrade = await leaveTypeWith(b, 'No Grade Leave', [
    { name: 'Finance', rules: [{ name: 'Finance', criteria: { departmentIds: finance } }] },
    { name: 'Everyone else', isDefault: true },
  ]);
  types.sole = await leaveTypeWith(b, 'Only Table Leave', [{ name: 'The only table' }]);

  await owner.client.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    // n = the row's place in the list: 0-3 arrive on the day, 4-6 the day after, 7 is an ended one, 8 is of the other grade, 9 has none.
    await tx`insert into employment_leave_benefit_date (tenant_id, employment_id, grade_id, kept_grade_id, grade_started_on, benefit_on, ended_at, ended_kind)
      select tenant_id, id, case when n = 8 then other else grade_id end, case when n = 8 then grade_id else other end, '2026-07-01'::date,
        (case when n < 4 then ${COVERAGE_DAY} else ${AFTER} end)::date, case when n = 7 then now() end, case when n = 7 then 'unticked' end
      from (select e.tenant_id, e.id, e.grade_id, case when e.grade_id = ${executive}::uuid then ${clerk}::uuid else ${executive}::uuid end as other,
          (row_number() over (order by e.id)) % 10 as n
        from employment e where e.tenant_id = ${b.tenantId}::uuid and e.grade_id is not null) x
      where n < 9`;
  });
  await owner.client.unsafe('analyze public.employment_leave_benefit_date, public.entitlement_eligibility_rule, public.entitlement_template, public.leave_type');
  everyone = [...(await owner.db.execute<Person>(sql`select e.id, e.company_id, e.hired_on::text as hired_on,
      exists (select 1 from employment_leave_benefit_date d where d.employment_id = e.id and d.ended_at is null and d.grade_id = e.grade_id) as dated
    from employment e join person p on p.id = e.person_id
    where e.tenant_id = ${b.tenantId}::uuid and e.hired_on <= ${BEFORE}::date and (e.terminated_on is null or e.terminated_on >= ${AFTER}::date) order by p.full_name, e.id`))];
}, 600_000);
afterAll(closeAll);

async function allRows(ctx: SessionContext, leaveTypeId: string, asOf: string) {
  const rows: EntitlementCoverageRow[] = [];
  for (let cursor: string | null | undefined; cursor !== null; ) {
    const page: Awaited<ReturnType<typeof entitlementCoveragePage>> = await entitlementCoveragePage(ctx, { leaveTypeId, asOf, filter: {}, cursor: cursor ?? null });
    rows.push(...page.rows);
    cursor = page.nextCursor;
    expect(rows.length).toBeLessThan(2000);
  }
  return rows;
}
const expectedOn = async (ctx: SessionContext, people: Person[], leaveTypeId: string, asOf: string) => {
  const resolver = await withTenant(ctx, (tx) => buildTemplateEntitlementResolver(tx, { employmentIds: people.map((e) => e.id), leaveTypeIds: [leaveTypeId], asOf }));
  return people.map((e) => {
    const winner = resolver.winnerFor(e.id, leaveTypeId);
    const years = serviceYearsAt(e.hired_on, asOf);
    return { id: e.id, winner, table: winner?.templateName ?? null, days: resolver.bandFor(e.id, leaveTypeId, years)?.days ?? null };
  });
};

describe('7ee0135e: the coverage answer is the resolver\'s before, on and after the date', () => {
  it.each(['grades', 'oneGrade', 'fallback', 'mixed', 'noGrade', 'sole'] as const)('%s', async (key) => {
    const type = types[key];
    expect(everyone.filter((e) => e.dated).length).toBeGreaterThan(400);
    for (const persona of ['group', 'single'] as const) {
      const ctx = { ...fixture.personas[persona] };
      const people = persona === 'single' ? everyone.filter((e) => e.company_id === fixture.singleCompanyId) : everyone;
      for (const asOf of [BEFORE, COVERAGE_DAY, AFTER]) {
        const label = `${key}, ${persona}, ${asOf}`;
        const expected = await expectedOn(ctx, people, type.id, asOf);
        const rows = await allRows(ctx, type.id, asOf);
        expect(rows.map((r) => ({ id: r.employmentId, table: r.table?.name ?? null, days: r.entitledDays })), label).toEqual(expected.map(({ id, table, days }) => ({ id, table, days })));
        const summary = await entitlementCoverageSummary(ctx, { leaveTypeId: type.id, asOf });
        expect(summary.covered + summary.uncovered + summary.review, label).toBe(people.length);
        expect(summary.uncovered, label).toBe(expected.filter((e) => e.table === null).length);
        for (const t of summary.perTable) expect(t.employees, label).toBe(expected.filter((e) => e.winner?.templateLineageId === t.lineageId).length);
        for (const { id, winner } of expected.filter((_, i) => persona === 'single' || i % 61 === 0)) {
          const detail = (await entitlementCoverageDetail(ctx, { leaveTypeId: type.id, employmentId: id, asOf }))!;
          expect([detail.table?.name ?? null, detail.winReason, detail.matches.map((m) => type.rules.get(m.ruleId))], label)
            .toEqual([winner?.templateName ?? null, winner?.winReason ?? null, winner?.ruleName ? [winner.ruleName, ...winner.alsoMatched.map((m) => m.ruleName)] : []]);
        }
      }
    }
  }, 300_000);

  it('the day itself changes something for them: one table for another, one gained and one lost', async () => {
    const ctx = { ...fixture.personas.group };
    const change = async (key: string) => {
      const [before, after] = [await expectedOn(ctx, everyone, types[key].id, BEFORE), await expectedOn(ctx, everyone, types[key].id, AFTER)];
      return new Set(before.flatMap((row, i) => (row.table === after[i].table ? [] : [`${row.table} > ${after[i].table}`])));
    };
    expect([...(await change('grades'))].sort()).toEqual(['Clerk table > Executive table', 'Executive table > Clerk table']);
    // A grade without a table keeps the other one's answer until the date, and a table is lost when the date arrives.
    expect([...(await change('oneGrade'))]).toEqual(['Executive table > null']);
    expect([...(await change('noGrade')), ...(await change('sole'))]).toEqual([]);
  }, 120_000);

  it('no read sends a statement more, and one that no Job Grade decides does not look at the dates', async () => {
    const ctx = { ...fixture.personas.group };
    for (const key of ['grades', 'noGrade'] as const) {
      const p = { leaveTypeId: types[key].id, asOf: BEFORE };
      for (const read of [() => entitlementCoverageSummary(ctx, p), () => entitlementCoveragePage(ctx, { ...p, filter: {} }), () => entitlementCoverageDetail(ctx, { ...p, employmentId: everyone[0].id })]) {
        const run = await observeStatements<unknown>(read);
        expect(run.statements.length).toBeLessThanOrEqual(5);
        expect(run.transactions).toBe(1);
        expect(run.statements.filter((s) => /employment_leave_benefit_date/.test(s.sql)).length).toBe(key === 'grades' ? 1 : 0);
      }
    }
  });
});
