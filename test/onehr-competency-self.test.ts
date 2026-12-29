import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee, setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { getCompetencySelf, saveCompetencyAnswers, saveCompetencyRemark, submitCompetencySelf } from '../packs/performance/onehr/competency-self-service';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

const year = Number(todayInKualaLumpur().slice(0, 4));
const WORDS = 'I run the weekly review and want to grow in planning.';

describe("the employee's own competency self-assessment, with real row security", () => {
  let self: SessionContext, mgr: SessionContext, peer: SessionContext, cycleId: string, reviewId: string;
  const stored = async () => (await owner.db.select().from(schema.onehrReview).where(eq(schema.onehrReview.reviewId, reviewId)))[0];
  const events = async () => (await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId, reviewId), eq(schema.domainEvent.eventType, 'onehr.competencies-submitted')))).length;

  beforeEach(async () => {
    await resetDb();
    const b = await seedBase();
    await setModule(b.tenantId, 'performance', 'active');
    const a = await entitledCtx(b);
    const hire = (name: string) => hireEmployee(adminCtx(b), { person: { fullName: name, primaryEmail: `${randomUUID()}@onehr.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
    const ctx = async (personId: string, role: 'employee' | 'manager'): Promise<SessionContext> => ({ ...a, userId: await createAppUser(b.tenantId, personId, role), personId, roles: [role], grants: undefined });
    const subject = await hire('Employee One'), manager = await hire('Manager One'), other = await hire('Employee Two');
    self = await ctx(subject.personId, 'employee'); mgr = await ctx(manager.personId, 'manager'); peer = await ctx(other.personId, 'employee');
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
    for (const e of [subject, manager, other]) await owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.id, e.employmentId));
    for (const e of [subject, other]) await setReportingLine(a, { subordinateEmploymentId: e.employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: `${year - 2}-01-01` });
    ({ cycleId } = await perf.createCycle(a, { name: 'Year end', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }));
    const policy = defaultPolicy(framework);
    policy.profiles = [{ id: randomUUID(), companyId: b.companyId, grade: '12', name: 'Role One', competencies: [
      { id: 'a-now', principle: 'Technical', text: 'Does the work.', future: false, skillTitle: 'Skill A' }, { id: 'a-next', principle: 'Technical', text: 'Leads the work.', future: true, skillTitle: 'Skill A' }] }];
    await perf.configureOnehrCycle(a, cycleId, null, policy);
    await perf.openCycle(a, { cycleId });
    [{ id: reviewId }] = await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId, cycleId), eq(schema.performanceReview.employmentId, subject.employmentId)));
  });
  afterAll(closeAll);

  it('goes from first tick to locked, and the row says the same', async () => {
    expect(await getCompetencySelf(self, reviewId)).toMatchObject({ firstName: 'Employee', window: null, card: { total: 2, answered: 0, editable: true, focusId: 'a-now' } });
    expect(await saveCompetencyAnswers(self, reviewId, { 'a-now': 'yes' })).toMatchObject({ ok: true, refused: [], data: { answered: 1, focusId: 'a-next' } });
    expect(await submitCompetencySelf(self, reviewId)).toMatchObject({ ok: false });
    expect(await saveCompetencyAnswers(self, reviewId, { 'a-next': 'no' })).toMatchObject({ ok: true });
    expect(await submitCompetencySelf(self, reviewId)).toMatchObject({ ok: false, error: expect.stringContaining('overall remark') });
    expect(await saveCompetencyRemark(self, reviewId, `  ${WORDS} `)).toEqual({ ok: true });
    expect([(await stored()).competencyStatus, await events()]).toEqual(['pending', 0]);
    expect(await submitCompetencySelf(self, reviewId)).toEqual({ ok: true });
    expect(await stored()).toMatchObject({ competencyStatus: 'submitted', competencySelfRemark: WORDS, competencies: [{ id: 'a-now', self: 'yes' }, { id: 'a-next', self: 'no' }] });
    expect((await getCompetencySelf(self, reviewId))!.card).toMatchObject({ status: 'submitted', editable: false });
  });

  it('locks after submitting: no answer, no remark, and a second Confirm writes nothing', async () => {
    await saveCompetencyAnswers(self, reviewId, { 'a-now': 'yes', 'a-next': 'no' });
    await saveCompetencyRemark(self, reviewId, WORDS);
    await submitCompetencySelf(self, reviewId);
    const before = await stored();
    expect(await saveCompetencyAnswers(self, reviewId, { 'a-now': 'no' })).toMatchObject({ ok: false });
    expect(await saveCompetencyRemark(self, reviewId, 'Other words')).toEqual({ ok: false, error: "Your self-assessment is submitted, so the remark can't change." });
    expect(await submitCompetencySelf(self, reviewId)).toEqual({ ok: true });
    expect(await stored()).toEqual(before);
    expect(await events()).toBe(1);
  });

  it("is nobody else's: not the manager's, not a colleague's", async () => {
    for (const who of [mgr, peer]) {
      await expect(getCompetencySelf(who, reviewId)).rejects.toThrow();
      await expect(saveCompetencyAnswers(who, reviewId, { 'a-now': 'yes' })).rejects.toThrow();
      await expect(saveCompetencyRemark(who, reviewId, WORDS)).rejects.toThrow();
      await expect(submitCompetencySelf(who, reviewId)).rejects.toThrow();
    }
    expect((await stored()).competencies).toMatchObject([{ self: null }, { self: null }]);
  });

  it('refuses a competency not on their list and keeps the rest', async () => {
    expect(await saveCompetencyAnswers(self, reviewId, { 'a-now': 'yes', 'not-mine': 'yes' })).toMatchObject({ ok: true, refused: ['not-mine'], data: { answered: 1 } });
    await expect(saveCompetencyAnswers(self, reviewId, { 'a-now': 'maybe' })).rejects.toThrow();
  });

  it('refuses a remark over 300 words whole, never trimmed', async () => {
    expect(await saveCompetencyRemark(self, reviewId, 'word '.repeat(300))).toEqual({ ok: true });
    expect(await saveCompetencyRemark(self, reviewId, 'word '.repeat(301))).toMatchObject({ ok: false, error: expect.stringContaining('301 words') });
    expect((await stored()).competencySelfRemark.split(' ')).toHaveLength(300);
  });

  it('writes nothing once the date has passed, and says when', async () => {
    const [cycle] = await owner.db.select().from(schema.onehrCycle).where(eq(schema.onehrCycle.cycleId, cycleId));
    const policy = cycle.policy as { windows: Record<string, unknown> };
    await owner.db.update(schema.onehrCycle).set({ policy: { ...policy, windows: { ...policy.windows, tc_self: { opensAt: null, closesAt: new Date(Date.now() - 60_000).toISOString() } } } }).where(eq(schema.onehrCycle.cycleId, cycleId));
    const shut = { ok: false, error: expect.stringMatching(/^The competency self-assessment closed on /) };
    expect(await saveCompetencyAnswers(self, reviewId, { 'a-now': 'yes' })).toEqual(shut);
    expect(await saveCompetencyRemark(self, reviewId, WORDS)).toEqual(shut);
    expect(await submitCompetencySelf(self, reviewId)).toEqual(shut);
    expect((await getCompetencySelf(self, reviewId))!).toMatchObject({ window: { state: 'closed' }, card: { editable: false } });
  });
});
