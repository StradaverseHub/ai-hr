import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { createCompany } from '../core/admin';
import { hireEmployee, setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { getCompetencySelf, saveCompetencyAnswers, saveCompetencyRemark, submitCompetencySelf } from '../packs/performance/onehr/competency-self-service';
import { getOnehrReview, saveAssessmentDraftTx } from '../packs/performance/onehr/service';
import { withPerformanceTenant } from '../core/module-gate';
import { startOnehrCycle } from './onehr-admin-role-fixture';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

// What the conversation read out of the person's words is stood in for; where those answers then go is real.
const talk = vi.hoisted(() => ({ sendReviewMessage: vi.fn() }));
vi.mock('../packs/performance/onehr/conversation', async (actual) => ({ ...await actual<object>(), ...talk }));
import { askCompetencyAgent } from '../packs/performance/onehr/competency-self-chat';

const year = Number(todayInKualaLumpur().slice(0, 4));
const WORDS = 'I run the weekly review and want to grow in planning.';

describe("the employee's own competency self-assessment, with real row security", () => {
  let b: Awaited<ReturnType<typeof seedBase>>, a: SessionContext;
  let self: SessionContext, mgr: SessionContext, peer: SessionContext, cycleId: string, reviewId: string;
  const stored = async () => (await owner.db.select().from(schema.onehrReview).where(eq(schema.onehrReview.reviewId, reviewId)))[0];
  const closeWindow = async () => {
    const [cycle] = await owner.db.select().from(schema.onehrCycle).where(eq(schema.onehrCycle.cycleId, cycleId));
    const policy = cycle.policy as { windows: Record<string, unknown> };
    await owner.db.update(schema.onehrCycle).set({ policy: { ...policy, windows: { ...policy.windows, tc_self: { opensAt: null, closesAt: new Date(Date.now() - 60_000).toISOString() } } } }).where(eq(schema.onehrCycle.cycleId, cycleId));
  };
  const events = async () => (await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId, reviewId), eq(schema.domainEvent.eventType, 'onehr.competencies-submitted')))).length;

  async function grantCtx(role: 'performance_partner' | 'hr_admin', companyId: string | null, personId: string | null): Promise<SessionContext> {
    const [u] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId }).returning({ id: schema.appUser.id });
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: u.id, companyId, role });
    return { tenantId: b.tenantId, userId: u.id, personId, roles: [role], grants: [{ role, companyId }], entitlements: a.entitlements };
  }

  beforeEach(async () => {
    await resetDb();
    b = await seedBase();
    await setModule(b.tenantId, 'performance', 'active');
    a = await entitledCtx(b);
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
    await startOnehrCycle(b, cycleId);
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
    // The manager can open the review but it is not theirs; a colleague cannot open it at all.
    for (const [who, why] of [[mgr, 'This action is not assigned to you.'], [peer, 'Assessment not found or access has been removed.']] as const) {
      await expect(getCompetencySelf(who, reviewId)).rejects.toThrow();
      await expect(saveCompetencyAnswers(who, reviewId, { 'a-now': 'yes' })).rejects.toThrow(why);
      await expect(saveCompetencyRemark(who, reviewId, WORDS)).rejects.toThrow(why);
      await expect(submitCompetencySelf(who, reviewId)).rejects.toThrow();
    }
    expect((await stored()).competencies).toMatchObject([{ self: null }, { self: null }]);
  });

  it('is read before it is sent by an administrator of that company, who still cannot write it', async () => {
    expect(await saveCompetencyAnswers(self, reviewId, { 'a-now': 'yes' })).toMatchObject({ ok: true });
    expect(await saveCompetencyRemark(self, reviewId, WORDS)).toEqual({ ok: true });
    expect((await stored()).competencyStatus).toBe('pending');
    const other = await createCompany(a, { legalName: 'Other Unit' });
    for (const who of [a, await grantCtx('hr_admin', b.companyId, null)]) {
      expect(await getOnehrReview(who, reviewId)).toMatchObject({ competencySelfRemark: WORDS, competencies: [{ id: 'a-now', self: 'yes' }, { id: 'a-next', self: null }] });
      await expect(saveCompetencyAnswers(who, reviewId, { 'a-now': 'no' })).rejects.toThrow();
      await expect(saveCompetencyRemark(who, reviewId, 'Changed')).rejects.toThrow();
    }
    for (const who of [await grantCtx('hr_admin', other.id, null), peer]) expect(await getOnehrReview(who, reviewId)).toBeNull();
    expect(await stored()).toMatchObject({ competencySelfRemark: WORDS, competencies: [{ self: 'yes' }, { self: null }] });
  });

  it('refuses a competency not on their list and keeps the rest', async () => {
    expect(await saveCompetencyAnswers(self, reviewId, { 'a-now': 'yes', 'not-mine': 'yes' })).toMatchObject({ ok: true, refused: ['not-mine'], data: { answered: 1 } });
    await expect(saveCompetencyAnswers(self, reviewId, { 'a-now': 'maybe' })).rejects.toThrow();
  });

  it('refuses a remark over 300 words whole, never trimmed', async () => {
    expect(await saveCompetencyRemark(self, reviewId, 'word '.repeat(300))).toEqual({ ok: true });
    expect(await saveCompetencyRemark(self, reviewId, 'word '.repeat(301))).toMatchObject({ ok: false, error: expect.stringContaining('301 words') });
    expect((await getCompetencySelf(self, reviewId))!.card.overallRemark.split(' ')).toHaveLength(300);
  });

  it('writes nothing once the date has passed, and says when', async () => {
    await closeWindow();
    const shut = { ok: false, error: expect.stringMatching(/^The competency self-assessment closed on /) };
    expect(await saveCompetencyAnswers(self, reviewId, { 'a-now': 'yes' })).toEqual(shut);
    expect(await saveCompetencyRemark(self, reviewId, WORDS)).toEqual(shut);
    expect(await submitCompetencySelf(self, reviewId)).toEqual(shut);
    expect((await getCompetencySelf(self, reviewId))!).toMatchObject({ window: { state: 'closed' }, card: { editable: false } });
  });

  describe('what they type to the agent', () => {
    const draft = (answers: Record<string, 'yes' | 'no' | null>, remark = '') => withPerformanceTenant(self, async (tx) => saveAssessmentDraftTx(tx, self, reviewId, (await stored()).revision, null, {
      kind: 'competency_self', sections: {}, remark, answers: Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, { answer, remark: '' }])) }));
    const drafts = async () => (await owner.db.select().from(schema.assessmentDraft).where(eq(schema.assessmentDraft.reviewId, reviewId))).length;
    const reply = { revision: 1, messages: [{ id: randomUUID(), role: 'assistant', text: 'Noted.', at: new Date().toISOString(), kind: 'update' }] };

    it('goes to their saved draft, the same answers the card shows, never the shared row, and never submits', async () => {
      talk.sendReviewMessage.mockImplementationOnce(async () => { await draft({ 'a-now': 'yes', 'a-next': null }); return { ...reply, draftUpdated: true }; });
      const said = await askCompetencyAgent(self, reviewId, null, 'Demonstrate for the first one');
      expect(said).toMatchObject({ ok: true, revision: 1, card: { answered: 1, status: 'pending' }, say: expect.stringContaining('Skill A') });
      expect([((await stored()).competencies as { self: unknown }[]).map((c) => c.self), await drafts()]).toEqual([[null, null], 1]);
    });
    it('leaves no draft behind when they had saved nothing and the reading answers nothing', async () => {
      talk.sendReviewMessage.mockImplementationOnce(async () => { await draft({ 'a-now': null, 'a-next': null }); return { ...reply, draftUpdated: true }; });
      expect(await askCompetencyAgent(self, reviewId, null, 'Tell me more')).toMatchObject({ ok: true, card: { answered: 0 } });
      expect(await drafts()).toBe(0);
    });
    it('leaves what they saved as it was when the words change nothing', async () => {
      await saveCompetencyRemark(self, reviewId, WORDS);
      await saveCompetencyAnswers(self, reviewId, { 'a-now': 'yes' });
      talk.sendReviewMessage.mockImplementationOnce(async () => ({ ...reply, draftUpdated: false }));
      const said = await askCompetencyAgent(self, reviewId, null, 'What is Skill A?');
      expect(said).toMatchObject({ ok: true, card: { answered: 1, overallRemark: WORDS } });
      expect(await stored()).toMatchObject({ competencySelfRemark: '', competencies: [{ self: null }, { self: null }] });
    });
    it('changes only what the words changed: a reading that drops an answer does not blank it', async () => {
      await saveCompetencyRemark(self, reviewId, WORDS);
      await saveCompetencyAnswers(self, reviewId, { 'a-now': 'yes' });
      talk.sendReviewMessage.mockImplementationOnce(async () => {
        await owner.db.update(schema.assessmentDraft).set({ payload: { kind: 'competency_self', sections: {}, remark: WORDS, answers: { 'a-now': { answer: null, remark: '' }, 'a-next': { answer: 'no', remark: '' } } } })
          .where(eq(schema.assessmentDraft.reviewId, reviewId));
        return { ...reply, draftUpdated: true };
      });
      const said = await askCompetencyAgent(self, reviewId, null, 'Not yet for the second one');
      expect(said).toMatchObject({ ok: true, card: { answered: 2, overallRemark: WORDS } });
    });
    it('keeps the reflection they said yes to, and says so', async () => {
      await saveCompetencyAnswers(self, reviewId, { 'a-now': 'yes' });
      const said = { ...reply.messages[0]!, text: 'Reflection saved in your private draft.', keptReflectionId: randomUUID() };
      talk.sendReviewMessage.mockImplementationOnce(async () => {
        await owner.db.update(schema.assessmentDraft).set({ payload: { kind: 'competency_self', sections: {}, remark: '', answers: { 'a-now': { answer: 'yes', remark: 'My own words.' }, 'a-next': { answer: null, remark: '' } } } })
          .where(eq(schema.assessmentDraft.reviewId, reviewId));
        return { revision: 1, messages: [said], draftUpdated: true, reflectionKept: true };
      });
      expect(await askCompetencyAgent(self, reviewId, null, 'Yes, confirm')).toMatchObject({ ok: true, say: said.text, openSignOff: false });
      const [kept] = await owner.db.select().from(schema.assessmentDraft).where(eq(schema.assessmentDraft.reviewId, reviewId));
      expect(kept.payload).toMatchObject({ answers: { 'a-now': { answer: 'yes', remark: 'My own words.' } } });
    });
    it("is not open to the manager, and sends nothing once the date has passed", async () => {
      talk.sendReviewMessage.mockClear();
      await expect(askCompetencyAgent(mgr, reviewId, null, 'Hello')).rejects.toThrow();
      await closeWindow();
      expect(await askCompetencyAgent(self, reviewId, null, 'Hello')).toEqual({ ok: false, error: expect.stringMatching(/closed on/) });
      expect(talk.sendReviewMessage).not.toHaveBeenCalled();
    });
  });
});
