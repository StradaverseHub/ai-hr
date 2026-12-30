/**
 * The database's own rules on who reviews whom and on when a competency review may change (migrations 12090 and 12100),
 * asked by SQL on the restricted role, and the service rules beside them. Each refusal has a passing twin. Fixture: as
 * in onehr-competency-team.test.ts (C, R and F report to M1, who reports to M2; `a` administers the cycle).
 */
import { eq, sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import * as perf from '../packs/performance/service';
import { saveCompetencyAnswers, saveCompetencyRemark as saveOwnRemark, submitCompetencySelf } from '../packs/performance/onehr/competency-self-service';
import { approveCompetencyReview } from '../packs/performance/onehr/competency-team-service';
import { closeAll, owner } from './harness';
import { buildFixture, kpiLine, refusal, reviewOf, revisionOf, setKpis, type Fixture } from './performance-unit-exclusion-fixture';

const REFLECTION = 'I led two projects and want to coach others.';

let f: Fixture;
let C: string;
beforeEach(async () => {
  f = await buildFixture();
  C = await reviewOf(f.cycleId, f.P.C);
  await setKpis(f.a, C, [kpiLine({ title: 'Shared project', moderator: f.P.A.employmentId, source: 'matrix' })]);
});
afterAll(closeAll);

type Item = { self?: string | null; selfRemark?: string; manager?: string | null; managerRemark?: string };
const stored = async (review = C) => {
  const [row] = await owner.db.select().from(schema.onehrReview).where(eq(schema.onehrReview.reviewId, review));
  return { ...row, competencies: row.competencies as Item[] };
};
const guarded = async (review = C) => {
  const { competencies, competencyStatus, competencySelfRemark, competencyManagerRemark } = await stored(review);
  return { competencies, competencyStatus, competencySelfRemark, competencyManagerRemark };
};
/** One UPDATE as the persona; the number of rows it reached (0: row security hides the row from them). */
const direct = (ctx: SessionContext, set: SQL, review = C) => withTenant(ctx, async (tx) =>
  (await tx.execute(sql`update performance_onehr_review set ${set} where review_id=${review}::uuid returning review_id`)).length);
/** Refused by the guard's own words, and the row is as it was. */
async function refused(ctx: SessionContext, set: SQL, why: RegExp, review = C) {
  const before = await guarded(review);
  expect(await refusal(direct(ctx, set, review))).toMatch(why);
  expect(await guarded(review)).toEqual(before);
}
const put = (index: number, field: string, value: string) => sql`competencies=jsonb_set(competencies, ${`{${index},${field}}`}::text[], to_jsonb(${value}::text))`;
async function answerAll(ctx = f.U.C, review = C) {
  expect(await saveCompetencyAnswers(ctx, review, { 'skill-1': 'yes', 'skill-2': 'no' })).toMatchObject({ ok: true });
  expect(await saveOwnRemark(ctx, review, REFLECTION)).toMatchObject({ ok: true });
}
async function submitSelf(ctx = f.U.C, review = C) {
  await answerAll(ctx, review);
  expect(await submitCompetencySelf(ctx, review)).toMatchObject({ ok: true });
}

describe('who a review belongs to and who reviews it', () => {
  const HR_ONLY = /Only HR can set who a review belongs to or who reviews it/;
  const base = async () => (await owner.db.select().from(schema.performanceReview).where(eq(schema.performanceReview.id, C)))[0];
  const change = (ctx: SessionContext, set: SQL) => withTenant(ctx, async (tx) =>
    (await tx.execute(sql`update performance_review set ${set} where id=${C}::uuid returning id`)).length);
  const reviewer = (id: string | null) => sql`reviewer_employment_id=${id}::uuid`;

  it('stays as HR set it for everyone else', async () => {
    await submitSelf();
    const before = await base();
    const tries: [SessionContext, SQL][] = [
      [f.U.M2, reviewer(f.P.M2.employmentId)], [f.U.C, reviewer(f.P.R.employmentId)], [f.U.M1, reviewer(f.P.M2.employmentId)],
      [f.U.M1, reviewer(null)], [f.U.M2, sql`employment_id=${f.P.R.employmentId}::uuid`],
    ];
    for (const [ctx, set] of tries) expect(await refusal(change(ctx, set))).toMatch(HR_ONLY);
    expect(await base()).toEqual(before);
    expect(await change(f.U.M1, sql`closed_at=closed_at`)).toBe(1);
    expect(await approveCompetencyReview(f.U.M1, C)).toEqual({ ok: true });
  });

  it('is changed by HR, on the screen and directly', async () => {
    await perf.reassignOnehrReviewer(f.a, C, await revisionOf(C), f.P.M2.employmentId);
    expect((await base()).reviewerEmploymentId).toBe(f.P.M2.employmentId);
    expect(await change(f.a, reviewer(f.P.M1.employmentId))).toBe(1);
    expect((await base()).reviewerEmploymentId).toBe(f.P.M1.employmentId);
  });

  it('is added by HR only', async () => {
    const joiner = await f.hire('Person New', f.b.companyId, f.dept.Y);
    await f.line(joiner, f.P.M1);
    const add = (ctx: SessionContext) => withTenant(ctx, async (tx) => (await tx.execute(sql`insert into performance_review
      (tenant_id, cycle_id, employment_id, reviewer_employment_id) values
      (${f.b.tenantId}::uuid, ${f.cycleId}::uuid, ${joiner.employmentId}::uuid, ${f.P.M1.employmentId}::uuid) returning id`)).length);
    expect(await refusal(add(f.U.M1))).toMatch(HR_ONLY);
    expect(await add(f.a)).toBe(1);
  });

  it('moves between people only by HR of both', async () => {
    const before = await base();
    const otherHr = await f.scoped(f.P.M1, 'hr_admin', f.companyB);
    const move = sql`employment_id=${f.P.E2.employmentId}::uuid, reviewer_employment_id=null`;
    expect(await change(otherHr, sql`closed_at=closed_at`)).toBe(1);
    expect(await refusal(change(otherHr, move))).toMatch(HR_ONLY);
    expect(await base()).toEqual(before);
  });

  it('needs a signed-in user', async () => {
    const nobody = { tenantId: f.a.tenantId } as SessionContext;
    expect(await change(nobody, reviewer(null)).catch(() => 0)).toBe(0);
    expect((await base()).reviewerEmploymentId).toBe(f.P.M1.employmentId);
  });
});

describe('when a competency review may change', () => {
  const NOT_NOW = /This competency review is not open for changes/;
  const setCycle = (s: string) => owner.db.execute(sql`update review_cycle set status=${s} where id=${f.cycleId}::uuid`);
  const fullCalls = sql`competencies=(select jsonb_agg(s||'{"manager":"yes"}'::jsonb) from jsonb_array_elements(competencies) s)`;
  const lockSql = sql`${fullCalls}, competency_status='reviewed'`;
  const submitSql = sql`competencies=(select jsonb_agg(s||'{"self":"yes"}'::jsonb) from jsonb_array_elements(competencies) s), competency_status='submitted'`;

  it('not once the review itself is closed', async () => {
    await submitSelf();
    await owner.db.execute(sql`update performance_review set closed_at=now() where id=${C}::uuid`);
    await refused(f.U.M1, lockSql, NOT_NOW);
    await owner.db.execute(sql`update performance_review set closed_at=null where id=${C}::uuid`);
    expect(await direct(f.U.M1, lockSql)).toBe(1);
  });

  it('not outside an open cycle', async () => {
    await setCycle('closed');
    await refused(f.U.C, submitSql, /not open for changes|archived assessment is read-only/);
    await setCycle('open');
    expect(await direct(f.U.C, submitSql)).toBe(1);
  });

  it('not while the competency part is off', async () => {
    const tm = (on: boolean) => owner.db.execute(sql`update performance_onehr_cycle set policy=jsonb_set(policy,'{modules,tm}',${String(on)}::jsonb) where cycle_id=${f.cycleId}::uuid`);
    await tm(false);
    await refused(f.U.C, submitSql, NOT_NOW);
    await tm(true);
    expect(await direct(f.U.C, submitSql)).toBe(1);
  });

  it('not for someone taken out of the cycle', async () => {
    const part = (o: string | null) => owner.db.execute(sql`update performance_assessment_participation set override=${o} where cycle_id=${f.cycleId}::uuid and employment_id=${f.P.C.employmentId}::uuid`);
    await submitSelf();
    await part('remove');
    await refused(f.U.M1, lockSql, NOT_NOW);
    await part('add');
    expect(await direct(f.U.M1, lockSql)).toBe(1);
  });

  it('is submitted and locked only when every competency has an answer', async () => {
    const WHOLE = /Every competency needs a rating first/;
    await refused(f.U.C, sql`competency_status='submitted'`, WHOLE);
    await refused(f.U.C, sql`${put(0, 'self', 'yes')}, competency_status='submitted'`, WHOLE);
    await submitSelf();
    await refused(f.U.M1, sql`competency_status='reviewed'`, WHOLE);
    await refused(f.U.M1, sql`${put(0, 'manager', 'yes')}, competency_status='reviewed'`, WHOLE);
    expect(await direct(f.U.M1, lockSql)).toBe(1);
  });

  it('waits for a competency added after they submitted', async () => {
    // No path adds one yet, so the state is planted.
    const flag = (set: SQL) => owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`update performance_onehr_review set competencies=${set} where review_id=${C}::uuid`);
    });
    await submitSelf();
    await flag(sql`jsonb_set(competencies,'{1,addedOpen}','true')`);
    await refused(f.U.M1, lockSql, /Every competency needs a rating first/);
    const before = await guarded();
    expect(await approveCompetencyReview(f.U.M1, C)).toMatchObject({ ok: false, error: expect.stringMatching(/Group People added after they submitted/) });
    expect(await refusal(perf.submitOnehrCompetencies(f.U.M1, C, await revisionOf(C), { 'skill-1': { answer: 'yes', remark: '' }, 'skill-2': { answer: 'no', remark: '' } }, true, 'A remark.')))
      .toMatch(/Group People added after they submitted/);
    expect(await guarded()).toEqual(before);
    await flag(sql`competencies #- '{1,addedOpen}'`);
    expect(await direct(f.U.M1, lockSql)).toBe(1);
  });

  it('keeps calls in the draft until the lock', async () => {
    await submitSelf();
    await refused(f.U.M1, put(0, 'manager', 'no'), /recorded when the review is locked/);
    await refused(f.U.M1, sql`competency_manager_remark='A remark on its own.'`, /recorded when the review is locked/);
    expect(await approveCompetencyReview(f.U.M1, C)).toEqual({ ok: true });
  });

  it('needs a signed-in user', async () => {
    const before = await guarded();
    expect(await direct({ tenantId: f.a.tenantId } as SessionContext, submitSql).catch(() => 0)).toBe(0);
    expect(await guarded()).toEqual(before);
  });

  it('starts blank', async () => {
    const [row] = (await owner.db.execute(sql`delete from performance_onehr_review where review_id=${await reviewOf(f.cycleId, f.P.F)}::uuid returning *`)) as unknown as Record<string, unknown>[];
    const add = (patch: Record<string, unknown>) => withTenant(f.a, async (tx) => (await tx.execute(sql`insert into performance_onehr_review
      select * from jsonb_populate_record(null::performance_onehr_review, ${JSON.stringify({ ...row, ...patch })}::jsonb) returning review_id`)).length);
    const list = row.competencies as Item[];
    for (const patch of [{ competency_status: 'submitted' }, { competency_status: 'reviewed' }, { competency_manager_remark: 'Early.' }, { competency_self_remark: 'Early.' },
      { competencies: list.map((c) => ({ ...c, manager: 'yes' })) }, { competencies: list.map((c) => ({ ...c, self: 'yes' })) }])
      expect(await refusal(add(patch))).toMatch(/A competency review starts blank/);
    expect(await add({})).toBe(1);
  });
});
