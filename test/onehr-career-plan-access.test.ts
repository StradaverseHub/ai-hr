/**
 * The two access rules every OneHR area checks for itself, for the Career Plan, through the
 * database as ai_hr_app. 1: nobody but the person fills in or submits their answers. 2: nobody but the person
 * reads them before they are submitted, and what was submitted cannot change.
 * Migration 12280 states who writes a plan and who reads it at each stage. Migration 12320: an administrator of the
 * cycle and the company reads a draft plan and its career answers, and writes neither.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import { appendEvent } from '../db/events';
import * as schema from '../db/schema';
import { createCompany, createDepartment } from '../core/admin';
import { verifyTenantChain } from '../core/audit-chain';
import { hireEmployee, setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

const year = Number(todayInKualaLumpur().slice(0, 4));
type Hired = { employmentId: string; personId: string };

/** The refusal's own text through drizzle's `cause` chain, so a refusal cannot pass on an unrelated error. */
async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const parts: string[] = [];
    let cur: unknown = e;
    while (cur instanceof Error) {
      parts.push(cur.message);
      cur = (cur as { cause?: unknown }).cause;
    }
    return parts.join(' | ');
  }
  throw new Error('expected the operation to be refused, but it succeeded');
}

describe('Career Plan: whose answers they are', () => {
  let b: Base, a: SessionContext;
  let subject: Hired, subject2: Hired, manager: Hired, skip: Hired, hod: Hired, hodReport: Hired, approver: Hired, partnerPerson: Hired, otherEmployee: Hired;
  let self: SessionContext, self2: SessionContext, mgr: SessionContext, skipCtx: SessionContext, hodCtx: SessionContext, approverCtx: SessionContext, starter: SessionContext;
  let partner: SessionContext, partnerOther: SessionContext, hrOther: SessionContext, hrHere: SessionContext;
  let coB: string, cycleId: string, reviewId: string, review2Id: string, sharedPlanId: string, draftPlanId: string;
  const planYear = year + 1; // year-end cycle: the plan belongs to the following year

  async function userCtx(personId: string, role: 'employee' | 'manager'): Promise<SessionContext> {
    return { ...a, userId: await createAppUser(b.tenantId, personId, role), personId, roles: [role], grants: undefined };
  }
  async function grantCtx(role: 'performance_partner' | 'performance_comp_partner' | 'hr_admin' | 'super_admin', companyId: string | null, personId: string | null): Promise<SessionContext> {
    const [u] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId }).returning({ id: schema.appUser.id });
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: u.id, companyId, role });
    return { tenantId: b.tenantId, userId: u.id, personId, roles: [role], grants: [{ role, companyId }], entitlements: a.entitlements };
  }
  const hire = (name: string, companyId: string, departmentId: string) =>
    hireEmployee(a, { person: { fullName: name, primaryEmail: `${randomUUID()}@plan-scope.test` }, companyId, departmentId, employmentType: 'full_time', hiredOn: `${year - 3}-01-01` });
  const line = (sub: Hired, mgrE: Hired) =>
    setReportingLine(a, { subordinateEmploymentId: sub.employmentId, managerEmploymentId: mgrE.employmentId, lineType: 'administrative', validFrom: `${year - 2}-01-01` });
  const reviewOf = async (cycle: string, e: Hired) => {
    const [r] = await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId, cycle), eq(schema.performanceReview.employmentId, e.employmentId)));
    expect(r, 'the cycle opened a review for the employee').toBeDefined();
    return r.id;
  };
  /** Plan rows (with content) the actor can read through RLS. */
  const plansAs = (ctx: SessionContext) =>
    withTenant(ctx, (tx) => tx.select({ id: schema.onehrPlan.id, status: schema.onehrPlan.status, career: schema.onehrPlan.career, goals: schema.onehrPlan.goals }).from(schema.onehrPlan).orderBy(asc(schema.onehrPlan.id)));
  const idsAs = async (ctx: SessionContext) => (await plansAs(ctx)).map((p) => p.id).sort();
  const career = (aspiration: string) => ({ aspiration, mobility: 'stay', mobilityNote: '', targetProfileId: null });
  const goal = (area: string) => ({ id: randomUUID(), area, dueOn: '', onJob: `Practise ${area}`, fromOthers: '', formalLearning: '', status: 'not_started' as const });
  /** A raw UPDATE of a non-guarded column: RLS alone decides (USING filters the row, WITH CHECK refuses). */
  const touch = (ctx: SessionContext, planId: string, conversation: string) =>
    withTenant(ctx, (tx) => tx.update(schema.onehrPlan).set({ conversation }).where(eq(schema.onehrPlan.id, planId)).returning({ id: schema.onehrPlan.id }));
  /** A raw INSERT of a plan for the subject in a plan year that has none, so only RLS can refuse it. A
   * 'shared' row, so the old visibility arm also admits it for RETURNING (a draft would be refused by the
   * SELECT policy on RETURNING alone, before and after 0640, which would make a refusal vacuous). */
  const insertFor = (ctx: SessionContext, e: Hired, review: string, offset: number, status: 'draft' | 'shared' = 'shared') =>
    withTenant(ctx, (tx) => tx.insert(schema.onehrPlan).values({ tenantId: b.tenantId, employmentId: e.employmentId, reviewId: review, planYear: planYear + offset, status, goals: [] }).returning({ id: schema.onehrPlan.id }));

  beforeEach(async () => {
    await resetDb();
    b = await seedBase();
    await setModule(b.tenantId, 'performance', 'active');
    a = await entitledCtx(b);
    subject = await hire('Plan subject', b.companyId, b.deptA);
    subject2 = await hire('Draft subject', b.companyId, b.deptA);
    manager = await hire('Line manager', b.companyId, b.deptA);
    skip = await hire('Skip-level manager', b.companyId, b.deptB);
    hod = await hire('Department head', b.companyId, b.deptA);
    hodReport = await hire('Department head report', b.companyId, b.deptA);
    approver = await hire('KPI approver', b.companyId, b.deptB);
    partnerPerson = await hire('Performance partner', b.companyId, b.deptB);
    ({ id: coB } = await createCompany(a, { legalName: 'Other Plan Co' }));
    const deptB2 = await createDepartment(a, { companyId: coB, name: 'Other dept' });
    otherEmployee = await hire('Other company person', coB, deptB2.id);
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
    await owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.tenantId, b.tenantId));
    for (const e of [subject, subject2]) await line(e, manager);
    await line(manager, skip);
    await line(hodReport, hod);

    self = await userCtx(subject.personId, 'employee');
    self2 = await userCtx(subject2.personId, 'employee');
    mgr = await userCtx(manager.personId, 'manager');
    skipCtx = await userCtx(skip.personId, 'manager');
    hodCtx = await userCtx(hod.personId, 'manager');
    approverCtx = await userCtx(approver.personId, 'employee');
    partner = await grantCtx('performance_partner', b.companyId, partnerPerson.personId);
    partnerOther = await grantCtx('performance_partner', coB, null);
    hrOther = await grantCtx('hr_admin', coB, null);
    hrHere = await grantCtx('hr_admin', b.companyId, null);

    // Only the super admin starts a cycle.
    starter = await grantCtx('super_admin', null, null);
    ({ cycleId } = await perf.createCycle(starter, { name: 'Plan scope cycle', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }));
    await perf.configureOnehrCycle(starter, cycleId, null, defaultPolicy(framework));
    await perf.openCycle(starter, { cycleId });
    reviewId = await reviewOf(cycleId, subject);
    review2Id = await reviewOf(cycleId, subject2);

    // The subject's KPI line carries a matrix approver (a reviewer who is not the line manager).
    const kpiId = randomUUID();
    const rev = async (ctx: SessionContext) => (await perf.getOnehrReview(ctx, reviewId))!.revision;
    await perf.saveOnehrKpis(self, reviewId, await rev(self), [{ id: kpiId, title: 'Delivery', description: '', weightBp: 10000, unit: 'units', scoring: { mechanism: 'A', method: 'more', rates: [0, 50, 100, 150, 200] }, moderatorEmploymentId: manager.employmentId }]);
    await perf.assignAssessmentKpiModerator(a, reviewId, await rev(a), kpiId, approver.employmentId);

    await perf.saveOnehrPlan(self, reviewId, null, { career: career('Lead the regional team'), goals: [goal('Facilitation')] }, true);
    await perf.saveOnehrPlan(self2, review2Id, null, { career: career('Private draft aspiration'), goals: [goal('Negotiation')] });
    const rev2 = async (ctx: SessionContext) => (await perf.getOnehrReview(ctx, review2Id))!.revision;
    const kpi2 = randomUUID();
    await perf.saveOnehrKpis(self2, review2Id, await rev2(self2), [{ id: kpi2, title: 'Delivery', description: '', weightBp: 10000, unit: 'units', scoring: { mechanism: 'A', method: 'more', rates: [0, 50, 100, 150, 200] }, moderatorEmploymentId: manager.employmentId }]);
    await perf.assignAssessmentKpiModerator(a, review2Id, await rev2(a), kpi2, approver.employmentId);
    const plans = await owner.db.select().from(schema.onehrPlan).orderBy(asc(schema.onehrPlan.createdAt));
    sharedPlanId = plans.find((p) => p.employmentId === subject.employmentId)!.id;
    draftPlanId = plans.find((p) => p.employmentId === subject2.employmentId)!.id;
    expect(plans.find((p) => p.id === sharedPlanId)!.status).toBe('shared');
    expect(plans.find((p) => p.id === draftPlanId)!.status).toBe('draft');
  });
  afterAll(closeAll);

  const profile = schema.assessmentCareerProfile;
  const planRow = async (id: string) => (await owner.db.select().from(schema.onehrPlan).where(eq(schema.onehrPlan.id, id)))[0];
  const aspirationOf = async (e: Hired) => ((await owner.db.select().from(profile).where(eq(profile.employmentId, e.employmentId)))[0].career as { aspiration: string }).aspiration;
  const submit = (ctx: SessionContext, id: string) =>
    withTenant(ctx, (tx) => tx.update(schema.onehrPlan).set({ status: 'shared' }).where(eq(schema.onehrPlan.id, id)).returning({ id: schema.onehrPlan.id }));
  const rewrite = (ctx: SessionContext, e: Hired) =>
    withTenant(ctx, (tx) => tx.update(profile).set({ career: career('Written by someone else') }).where(eq(profile.employmentId, e.employmentId)).returning({ id: profile.employmentId }));
  const profileAs = async (ctx: SessionContext, e: Hired) =>
    (await withTenant(ctx, (tx) => tx.select({ career: profile.career }).from(profile).where(eq(profile.employmentId, e.employmentId)))).map((r) => (r.career as { aspiration: string }).aspiration);
  const outcome = (p: Promise<unknown[]>) => p.then((r) => `rows:${r.length}`, () => 'refused');

  it('line manager and matrix approver cannot read, fill in or submit a draft plan', async () => {
    for (const ctx of [mgr, approverCtx]) {
      expect(await idsAs(ctx)).not.toContain(draftPlanId);
      expect(await touch(ctx, draftPlanId, 'Not mine')).toEqual([]);
      expect(await submit(ctx, draftPlanId)).toEqual([]);
      expect(await refusal(withTenant(ctx, (tx) => tx.insert(schema.onehrPlan).values({ tenantId: b.tenantId, employmentId: subject2.employmentId, reviewId: review2Id, planYear: planYear + 4, status: 'draft', goals: [] })))).toMatch(/Only the employee may write their development plan|row-level security/);
    }
    expect(await planRow(draftPlanId)).toMatchObject({ status: 'draft', conversation: '' });
  });

  it('line manager and matrix approver cannot change the career answers', async () => {
    for (const ctx of [mgr, approverCtx]) {
      expect(await outcome(rewrite(ctx, subject2))).not.toBe('rows:1');
      expect(await outcome(rewrite(ctx, subject))).not.toBe('rows:1');
    }
    expect(await aspirationOf(subject2)).toBe('Private draft aspiration');
    expect(await aspirationOf(subject)).toBe('Lead the regional team');
  });

  it('a shared plan keeps its career and goals against the manager and the administrator', async () => {
    for (const ctx of [mgr, a, partner]) {
      expect(await refusal(withTenant(ctx, (tx) => tx.update(schema.onehrPlan).set({ goals: [goal('Swapped')] }).where(eq(schema.onehrPlan.id, sharedPlanId))))).toMatch(/shared|cannot|only|remark|immutable|read-only/i);
    }
    expect((await planRow(sharedPlanId)).goals).toMatchObject([{ area: 'Facilitation' }]);
  });

  it('nobody but the person and their administrators reads the career answers before the plan is shared; the plan\'s reviewers read them after', async () => {
    for (const ctx of [mgr, approverCtx, skipCtx, hodCtx, partnerOther, hrOther, self]) expect(await profileAs(ctx, subject2)).toEqual([]);
    for (const ctx of [self2, a, partner, hrHere]) expect(await profileAs(ctx, subject2)).toEqual(['Private draft aspiration']);
    expect(await submit(self2, draftPlanId)).toEqual([{ id: draftPlanId }]);
    expect(await profileAs(mgr, subject2)).toEqual(['Private draft aspiration']);
    for (const ctx of [skipCtx, hodCtx, partnerOther, hrOther, self]) expect(await profileAs(ctx, subject2)).toEqual([]);
  });

  it('an administrator of the cycle and the company reads a draft, and cannot write or submit it; nobody else reads it', async () => {
    const draftWords = (ctx: SessionContext) => withTenant(ctx, async (tx) => JSON.stringify(await tx.select({ career: schema.onehrPlan.career, goals: schema.onehrPlan.goals }).from(schema.onehrPlan).where(eq(schema.onehrPlan.id, draftPlanId))));
    for (const ctx of [mgr, approverCtx, skipCtx, hodCtx, partnerOther, hrOther, self]) {
      expect(await idsAs(ctx)).not.toContain(draftPlanId);
      expect(await draftWords(ctx)).toBe('[]');
    }
    const mine = await draftWords(self2);
    expect(mine).not.toBe('[]');
    for (const ctx of [a, partner, hrHere]) {
      expect(await idsAs(ctx)).toContain(draftPlanId);
      expect(await draftWords(ctx)).toBe(mine);
      expect(await touch(ctx, draftPlanId, 'Written by HR')).toEqual([]);
      expect(await submit(ctx, draftPlanId)).toEqual([]);
      const rows = (await withTenant(ctx, (tx) => tx.execute(sql`select * from app.onehr_plan_status_for_admin(${subject2.employmentId}::uuid)`))) as unknown as Record<string, unknown>[];
      expect(rows).toHaveLength(1);
      expect(Object.keys(rows[0]).sort()).toEqual(['id', 'plan_year', 'revision', 'status']);
      expect(rows[0]).toMatchObject({ id: draftPlanId, status: 'draft' });
    }
    for (const ctx of [mgr, approverCtx, partnerOther, hrOther, self])
      expect([...(await withTenant(ctx, (tx) => tx.execute(sql`select * from app.onehr_plan_status_for_admin(${subject2.employmentId}::uuid)`)))]).toEqual([]);
    expect(await planRow(draftPlanId)).toMatchObject({ status: 'draft', conversation: '' });
  });

  it('a cycle administrator never rewrites the career answers, before or after sharing', async () => {
    for (const ctx of [a, partner, hrHere]) for (const e of [subject, subject2]) expect(await outcome(rewrite(ctx, e))).not.toBe('rows:1');
    expect(await refusal(perf.saveAssessmentCareerProfile(a, review2Id, 1, career('Corrected by HR') as never))).toBeTruthy();
    expect(await aspirationOf(subject)).toBe('Lead the regional team');
    expect(await aspirationOf(subject2)).toBe('Private draft aspiration');
  });

  it('after sharing the person records goal progress only, the manager only their own part, and a closed plan is final', async () => {
    const goals = (await planRow(sharedPlanId)).goals as unknown as Record<string, unknown>[];
    const set = (ctx: SessionContext, values: Record<string, unknown>) =>
      withTenant(ctx, (tx) => tx.update(schema.onehrPlan).set(values as never).where(eq(schema.onehrPlan.id, sharedPlanId)).returning({ id: schema.onehrPlan.id }));
    expect(await refusal(set(self, { career: career('Changed my mind') }))).toMatch(/locked|immutable/);
    expect(await refusal(set(self, { status: 'draft' }))).toMatch(/Only scoped HR may reopen|only through the reopen action|immutable/);
    expect(await refusal(set(self, { conversation: 'We talked' }))).toMatch(/may only record progress|Only the plan reviewer/);
    expect(await refusal(set(mgr, { goals: goals.map((g) => ({ ...g, status: 'done' })) }))).toMatch(/Only the employee may record progress/);
    expect(await refusal(set(mgr, { status: 'draft' }))).toMatch(/Only scoped HR may reopen/);
    // An administrator passes the older rule; only the audited action takes a plan back.
    expect(await refusal(set(a, { status: 'draft' }))).toMatch(/only through the reopen action/);
    expect(await set(self, { goals: goals.map((g) => ({ ...g, status: 'in_progress' })) })).toHaveLength(1);
    // This person's KPIs have an approver, so the overall remark is the approver's; the manager records the talk and closes.
    const at = async () => (await planRow(sharedPlanId)).revision;
    await expect(perf.reviewOnehrPlan(mgr, sharedPlanId, await at(), '', 'We talked', true)).rejects.toThrow('Write the overall remark');
    await perf.reviewOnehrPlan(approverCtx, sharedPlanId, await at(), 'Agreed', '', false);
    await perf.reviewOnehrPlan(mgr, sharedPlanId, await at(), 'Agreed', 'We talked', true);
    expect((await planRow(sharedPlanId)).status).toBe('closed');
    // What was agreed is final. A later talk may still be recorded by the reviewer, never by an administrator.
    for (const values of [{ status: 'shared' }, { goals: goals.map((g) => ({ ...g, onJob: 'Rewritten' })) }]) expect(await refusal(set(mgr, values))).toMatch(/A closed plan is final|immutable/);
    expect(await refusal(set(a, { conversation: 'Rewritten' }))).toMatch(/Only the employee or the plan reviewer/);
    expect(await refusal(set(a, { status: 'shared' }))).toMatch(/Only the employee or the plan reviewer|immutable/);
  });

  it('a plan goes back only through the audited reopen: scoped admin, a reason, a running cycle, before release, never one\'s own', async () => {
    const reopen = (ctx: SessionContext, revision: number, reason: string) =>
      withTenant(ctx, (tx) => tx.execute(sql`select app.onehr_reopen_plan(${sharedPlanId}::uuid,${revision}::integer,${reason})`));
    const { revision } = await planRow(sharedPlanId);
    for (const ctx of [self, mgr, approverCtx, partnerOther, hrOther]) expect(await refusal(reopen(ctx, revision, 'Wrong goal'))).toContain('Only a scoped Performance administrator');
    for (const reason of ['', '  ', 'x'.repeat(501)]) expect(await refusal(reopen(a, revision, reason))).toContain('Give a reason of up to 500 characters.');
    expect(await refusal(reopen(a, revision + 1, 'Wrong goal'))).toContain('This plan changed.');
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: self.userId!, companyId: b.companyId, role: 'hr_admin' });
    expect(await refusal(reopen({ ...self, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: b.companyId }] }, revision, 'Wrong goal'))).toContain('Ask another administrator to reopen your plan.');
    await owner.db.update(schema.reviewCycle).set({ status: 'closed' }).where(eq(schema.reviewCycle.id, cycleId));
    expect(await refusal(reopen(a, revision, 'Wrong goal'))).toContain('reopens only while its cycle is running');
    await owner.db.update(schema.reviewCycle).set({ status: 'open' }).where(eq(schema.reviewCycle.id, cycleId));
    // Closing froze any rating record for good, which also counts as released.
    await owner.db.execute(sql`delete from performance_assessment_rating_record where review_id = ${reviewId}::uuid`);
    await owner.db.insert(schema.assessmentRelease).values({ tenantId: b.tenantId, reviewId, performanceLeaderReleasedAt: new Date() });
    expect(await refusal(reopen(a, revision, 'Wrong goal'))).toContain('Results are already released, so the plan cannot be reopened.');
    await owner.db.delete(schema.assessmentRelease).where(eq(schema.assessmentRelease.reviewId, reviewId));

    await perf.reopenAssessmentPlan(a, sharedPlanId, revision, 'Wrong goal');
    expect(await planRow(sharedPlanId)).toMatchObject({ status: 'draft', revision: revision + 1 });
    for (const ctx of [mgr, approverCtx, hrOther]) {
      expect(await idsAs(ctx)).not.toContain(sharedPlanId);
      expect(await profileAs(ctx, subject)).toEqual([]);
    }
    for (const ctx of [a, hrHere]) expect(await idsAs(ctx)).toContain(sharedPlanId);
    const events = await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId, sharedPlanId), eq(schema.domainEvent.eventType, 'onehr.plan-reopened')));
    expect(events.map((e) => [e.actorId, (e.payload as { reason: string }).reason])).toEqual([[a.userId, 'Wrong goal']]);
    expect(await submit(self, sharedPlanId)).toEqual([{ id: sharedPlanId }]);
  });

  it('gives a compensation partner the plan and career answers of their own company, and no other', async () => {
    const here = await grantCtx('performance_comp_partner', b.companyId, null), other = await grantCtx('performance_comp_partner', coB, null);
    expect(await idsAs(here)).toEqual(expect.arrayContaining([sharedPlanId, draftPlanId]));
    expect(await profileAs(here, subject2)).toEqual(['Private draft aspiration']);
    expect(await idsAs(other)).toEqual([]);
    for (const e of [subject, subject2]) expect(await profileAs(other, e)).toEqual([]);
  });

  it('an administrator of the company the person moved to reads neither the plan nor the career answers of a cycle run elsewhere', async () => {
    await owner.db.update(schema.employment).set({ companyId: coB }).where(eq(schema.employment.id, subject2.employmentId));
    const reads = async (ctx: SessionContext) => (await withTenant(ctx, (tx) => tx.execute<{ person: boolean; cycle: boolean }>(sql`select app.onehr_admin(${coB}::uuid) person, app.onehr_cycle_admin(${cycleId}::uuid) cycle`)))[0];
    expect(await reads(hrOther), 'administers the person, not the cycle').toMatchObject({ person: true, cycle: false });
    expect.soft(await idsAs(hrOther)).toEqual([]);
    expect.soft(await profileAs(hrOther, subject2)).toEqual([]);
    expect(await profileAs(a, subject2), 'the group administrator still does').toEqual(['Private draft aspiration']);
  });

  it('still lets the plan reviewer and the KPI approver edit a goal of a shared plan, and nobody else', async () => {
    const { goals, revision } = await planRow(sharedPlanId), goalId = (goals as { id: string }[])[0].id;
    const patch = { area: 'Facilitation', dueOn: '', onJob: 'Run the monthly review', fromOthers: '', formalLearning: '', managerComment: 'Start small' };
    const edit = (ctx: SessionContext, rev: number) => perf.editAssessmentDevelopmentGoal(ctx, reviewId, sharedPlanId, rev, goalId, patch);
    for (const ctx of [self, skipCtx, partner]) await expect(edit(ctx, revision)).rejects.toThrow();
    await edit(approverCtx, revision);
    const saved = await planRow(sharedPlanId);
    expect(saved).toMatchObject({ status: 'shared', revision: revision + 1, career: career('Lead the regional team') });
    expect((saved.goals as unknown[])[0]).toMatchObject({ id: goalId, onJob: 'Run the monthly review', managerComment: 'Start small' });
    // The log says which goal and which fields changed, never what was written.
    const events = await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId, sharedPlanId), eq(schema.domainEvent.eventType, 'onehr.development-goal-reviewed')));
    expect(events.map((e) => [e.actorId, e.payload])).toEqual([[approverCtx.userId, { reviewId, goalId, fields: ['onJob', 'managerComment'] }]]);
    const [draft] = (await planRow(draftPlanId)).goals as { id: string }[];
    await expect(perf.editAssessmentDevelopmentGoal(approverCtx, review2Id, draftPlanId, (await planRow(draftPlanId)).revision, draft.id, patch)).rejects.toThrow();
  });

  // The tests above accept any layer's refusal. These name the guard's own message, so each one fails if its guard is removed.
  const setPlan = (ctx: SessionContext, id: string, values: Record<string, unknown>) =>
    withTenant(ctx, (tx) => tx.update(schema.onehrPlan).set(values as never).where(eq(schema.onehrPlan.id, id)).returning({ id: schema.onehrPlan.id }));
  const insertPlan = (ctx: SessionContext, values: Record<string, unknown> = {}) =>
    withTenant(ctx, (tx) => tx.insert(schema.onehrPlan).values({ tenantId: b.tenantId, employmentId: subject2.employmentId, reviewId: review2Id, planYear: planYear + 4, status: 'draft', goals: [], ...values } as never));
  const setProfile = (ctx: SessionContext, e: Hired, values: Record<string, unknown>) =>
    withTenant(ctx, (tx) => tx.update(profile).set(values as never).where(eq(profile.employmentId, e.employmentId)).returning({ id: profile.employmentId }));

  it('the plan guard refuses each wrong write of a draft with its own reason', async () => {
    const goals = (await planRow(draftPlanId)).goals as unknown as Record<string, unknown>[];
    expect.soft(await refusal(insertPlan({ ...self2, userId: null as never }))).toContain('A signed-in user is required to change a development plan');
    for (const ctx of [mgr, approverCtx, a, partner]) expect.soft(await refusal(insertPlan(ctx))).toContain('Only the employee may write their development plan');
    expect.soft(await refusal(insertPlan(self2, { goals: [{ ...goal('Praise'), managerComment: 'Well done' }] }))).toContain("holds the employee's own words only");
    expect.soft(await refusal(setPlan(self2, draftPlanId, { planYear: planYear + 5 }))).toMatch(/Development plan identity is immutable|The development plan year is immutable/);
    expect.soft(await refusal(setPlan(self2, draftPlanId, { status: 'closed' }))).toContain('The employee may only save or share their own draft');
    expect.soft(await refusal(setPlan(self2, draftPlanId, { goals: goals.map((g) => ({ ...g, managerComment: 'Well done' })) }))).toContain('Only the plan reviewer may write a goal comment');
    expect.soft(await refusal(withTenant(self2, (tx) => tx.delete(schema.onehrPlan).where(eq(schema.onehrPlan.id, draftPlanId))))).toMatch(/A development plan is never deleted|permission denied/);
    expect(await planRow(draftPlanId)).toMatchObject({ status: 'draft', planYear, goals: [{ area: 'Negotiation' }] });
  });

  // An older trigger may answer first on these rows; either exact refusal is right.
  it('the plan guard refuses each wrong write of a shared or closed plan with its own reason', async () => {
    const goals = (await planRow(sharedPlanId)).goals as unknown as Record<string, unknown>[];
    expect.soft(await refusal(setPlan(self, sharedPlanId, { career: career('Changed my mind') }))).toMatch(/The shared career plan is locked|Shared development plan definitions are immutable/);
    for (const ctx of [self, mgr]) expect.soft(await refusal(setPlan(ctx, sharedPlanId, { goals: [...goals, goal('Extra')] }))).toMatch(/Shared development goals cannot be added or removed|Shared goal identities are immutable/);
    expect.soft(await refusal(setPlan(self, sharedPlanId, { acknowledgedAt: new Date() }))).toContain('Only a closed plan can be acknowledged');
    expect.soft(await refusal(setPlan(mgr, sharedPlanId, { acknowledgedAt: new Date() }))).toContain('Only the employee may acknowledge their plan');
    await perf.reviewOnehrPlan(approverCtx, sharedPlanId, (await planRow(sharedPlanId)).revision, 'Agreed', '', false);
    await perf.reviewOnehrPlan(mgr, sharedPlanId, (await planRow(sharedPlanId)).revision, 'Agreed', 'We talked', true);
    expect.soft(await refusal(setPlan(mgr, sharedPlanId, { goals: goals.map((g) => ({ ...g, onJob: 'Rewritten' })) }))).toMatch(/A closed plan is final|(Closed plan definitions and remarks|Shared development plan definitions) are immutable/);
    expect.soft(await refusal(setPlan(mgr, sharedPlanId, { status: 'shared' }))).toMatch(/A closed plan is final|(Closed plan definitions and remarks|Shared development plan definitions) are immutable/);
    expect(await planRow(sharedPlanId)).toMatchObject({ status: 'closed', acknowledgedAt: null });
  });

  it('the plan reopen refuses a caller who is not signed in and a plan that is already a draft', async () => {
    const reopen = async (ctx: SessionContext, id: string) => {
      const { revision } = await planRow(id);
      return refusal(withTenant(ctx, (tx) => tx.execute(sql`select app.onehr_reopen_plan(${id}::uuid,${revision}::integer,'Wrong goal')`)));
    };
    expect.soft(await reopen({ ...a, userId: null as never }, sharedPlanId)).toContain('A signed-in administrator is required to reopen a plan');
    expect.soft(await reopen(a, draftPlanId)).toContain('This plan is already a draft');
  });

  it('the career guard refuses each wrong write with its own reason', async () => {
    const empty = { aspiration: '', mobility: null, mobilityNote: '', targetProfileId: null, selfProfileId: null };
    expect.soft(await refusal(setProfile(self2, subject2, { reviewId: randomUUID() }))).toContain('Invalid career profile reference');
    expect.soft(await refusal(setProfile(self, subject, { employmentId: hodReport.employmentId, reviewId: await reviewOf(cycleId, hodReport) }))).toContain('Career profile identity is immutable');
    for (const ctx of [mgr, approverCtx]) expect.soft(await refusal(setProfile(ctx, subject, { career: career('Written by someone else') }))).toContain('Only the employee may change their career aspirations');
    expect.soft(await refusal(setProfile(self, subject, { career: career('Changed my mind') }))).toContain('The shared career plan is locked');
    for (const ctx of [a, partner]) expect.soft(await refusal(setProfile(ctx, subject, { managerComment: 'From HR', managerUserId: ctx.userId, managerCommentAt: new Date() }))).toContain('Only the employee or the assigned manager may change a career profile');
    expect.soft(await refusal(setProfile(mgr, subject, { managerComment: 'As someone else', managerUserId: a.userId, managerCommentAt: new Date() }))).toContain('Only the assigned manager may comment on a career profile');
    expect.soft(await refusal(setProfile(self, subject, { managerComment: 'My own praise', managerUserId: self.userId, managerCommentAt: new Date() }))).toContain('Only the assigned manager may comment on a career profile');
    await owner.db.update(schema.reviewCycle).set({ status: 'closed' }).where(eq(schema.reviewCycle.id, cycleId));
    expect.soft(await refusal(setProfile(self2, subject2, { career: career('Too late') }))).toContain('This career period is read-only');
    await owner.db.update(schema.reviewCycle).set({ status: 'open' }).where(eq(schema.reviewCycle.id, cycleId));
    await owner.db.delete(profile).where(eq(profile.employmentId, subject2.employmentId));
    expect.soft(await refusal(withTenant(mgr, (tx) => tx.insert(profile).values({ tenantId: b.tenantId, employmentId: subject2.employmentId, reviewId: review2Id, career: empty } as never)))).toContain('The employee must share the plan first');
    expect(await aspirationOf(subject)).toBe('Lead the regional team');
  });

  it('a shared career profile does not move back to an earlier year', async () => {
    const { cycleId: earlier } = await perf.createCycle(starter, { name: 'Earlier cycle', companyId: b.companyId, periodStart: `${year - 1}-01-01`, periodEnd: `${year - 1}-12-31` });
    await perf.configureOnehrCycle(starter, earlier, null, defaultPolicy(framework));
    await openBeside(earlier);
    const earlierReview = await reviewOf(earlier, subject);
    expect(await refusal(setProfile(self, subject, { reviewId: earlierReview }))).toContain('A career profile cannot move to an earlier plan');
    // Through the service: an older plan keeps its own words, other or the same, and leaves the profile where it is.
    const [before] = await owner.db.select().from(profile).where(eq(profile.employmentId, subject.employmentId));
    await perf.saveOnehrPlan(self, earlierReview, null, { career: career('Something else'), goals: [goal('Coaching')] });
    expect((await owner.db.select().from(profile).where(eq(profile.employmentId, subject.employmentId)))[0]).toEqual(before);
    const [older] = await owner.db.select().from(schema.onehrPlan).where(and(eq(schema.onehrPlan.employmentId, subject.employmentId), eq(schema.onehrPlan.planYear, year)));
    expect(older.career).toMatchObject({ aspiration: 'Something else' });
    await perf.saveOnehrPlan(self, earlierReview, older.revision, { career: career(await aspirationOf(subject)), goals: [goal('Coaching')] }, true);
    expect((await owner.db.select().from(profile).where(eq(profile.employmentId, subject.employmentId)))[0]).toEqual(before);
  });

  it('the plan status and the picked job profile answer only a scoped administrator, never about oneself for the status', async () => {
    const picked = randomUUID();
    await owner.db.execute(sql`alter table performance_assessment_career_profile disable trigger assessment_career_validate`);
    await owner.db.update(profile).set({ career: { ...career('Private draft aspiration'), selfProfileId: picked } as never }).where(eq(profile.employmentId, subject2.employmentId));
    await owner.db.execute(sql`alter table performance_assessment_career_profile enable trigger assessment_career_validate`);
    const pickedAs = async (ctx: SessionContext) => ((await withTenant(ctx, (tx) => tx.execute(sql`select app.onehr_career_self_profile(${subject2.employmentId}::uuid) id`))) as unknown as { id: string | null }[])[0].id;
    for (const ctx of [self2, a, partner]) expect.soft(await pickedAs(ctx)).toBe(picked);
    for (const ctx of [mgr, approverCtx, self, hrOther, partnerOther]) expect.soft(await pickedAs(ctx)).toBeNull();

    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: self2.userId!, companyId: b.companyId, role: 'hr_admin' });
    const own: SessionContext = { ...self2, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: b.companyId }] };
    const statusOf = async (e: Hired) => [...(await withTenant(own, (tx) => tx.execute(sql`select id from app.onehr_plan_status_for_admin(${e.employmentId}::uuid)`)))];
    expect(await statusOf(subject)).toEqual([{ id: sharedPlanId }]);
    expect(await statusOf(subject2)).toEqual([]);
  });

  /** The next cycle, with the subject's plan for its year still a draft. */
  /** Opens a cycle while the others stay open: starting one is refused while another is active, so they are closed for that step only. */
  async function openBeside(id: string): Promise<void> {
    const held = await owner.db.update(schema.reviewCycle).set({ status: 'closed' }).where(eq(schema.reviewCycle.status, 'open')).returning({ id: schema.reviewCycle.id });
    await perf.openCycle(starter, { cycleId: id });
    for (const c of held) await owner.db.update(schema.reviewCycle).set({ status: 'open' }).where(eq(schema.reviewCycle.id, c.id));
  }
  async function laterDraft(): Promise<string> {
    const { cycleId: later } = await perf.createCycle(starter, { name: 'Later cycle', companyId: b.companyId, periodStart: `${year + 1}-01-01`, periodEnd: `${year + 1}-12-31` });
    await perf.configureOnehrCycle(starter, later, null, defaultPolicy(framework));
    await openBeside(later);
    const laterReview = await reviewOf(later, subject);
    await perf.saveOnehrPlan(self, laterReview, null, { career: career('Words of the later draft'), goals: [goal('Coaching')] });
    expect(await aspirationOf(subject)).toBe('Words of the later draft');
    return laterReview;
  }
  /** A business group's calibration session over the subject's first review. */
  async function bgSession(ctx: SessionContext): Promise<string> {
    return withTenant(a, async (tx) => {
      const [s] = (await tx.execute(sql`insert into performance_onehr_calibration(tenant_id,cycle_id,company_id,name,tier,reviewer_user_ids) values(${b.tenantId}::uuid,${cycleId}::uuid,${b.companyId}::uuid,'Group session','bg',array[${ctx.userId}::uuid]) returning id`)) as unknown as { id: string }[];
      await tx.execute(sql`insert into performance_onehr_calibration_entry(tenant_id,session_id,review_id,employment_id) values(${b.tenantId}::uuid,${s.id}::uuid,${reviewId}::uuid,${subject.employmentId}::uuid)`);
      return s.id;
    });
  }
  type Source = { career?: { aspiration: string } | null; plan?: { career: { aspiration: string } } | null } | null;
  const idpSource = async (ctx: SessionContext, review: string, session: string | null = null) =>
    ((await withTenant(ctx, (tx) => tx.execute(sql`select app.assessment_idp_source(${review}::uuid,${session}::uuid) source`))) as unknown as { source: Source }[])[0].source;
  const talentSource = async (ctx: SessionContext, review: string, session: string) =>
    ((await withTenant(ctx, (tx) => tx.execute(sql`select app.assessment_talent_source(${review}::uuid,${session}::uuid) source`))) as unknown as { source: Source }[])[0].source;

  /** An earlier cycle of the same person: a year-end one for the subject's shared plan year minus one, or a mid-year one that looks at the shared plan. */
  async function otherReview(name: string, of: number, kind: 'year_end' | 'mid_year'): Promise<string> {
    const { cycleId: other } = await perf.createCycle(starter, { name, companyId: b.companyId, periodStart: `${of}-01-01`, periodEnd: `${of}-12-31` });
    await perf.configureOnehrCycle(starter, other, null, { ...defaultPolicy(framework), kind });
    await openBeside(other);
    return reviewOf(other, subject);
  }
  const rowOf = async (hired: Hired) => (await owner.db.select().from(profile).where(eq(profile.employmentId, hired.employmentId)))[0];
  const onlyDraftWords = 'Words of the later draft';
  /** No manager reads the later draft's words, by the table, the plan summary source or a page. An administrator reads
   * them in the table, and never on a review of an older plan year. */
  async function laterDraftStaysPrivate(...reviews: string[]) {
    for (const ctx of [partner, a]) {
      expect.soft(await profileAs(ctx, subject)).toEqual([onlyDraftWords]);
      expect.soft(JSON.stringify(await perf.getOnehrReview(ctx, reviewId))).not.toContain(onlyDraftWords);
    }
    for (const ctx of [mgr, skipCtx]) {
      expect.soft(await withTenant(ctx, (tx) => tx.select().from(profile).where(eq(profile.employmentId, subject.employmentId)))).toEqual([]);
      for (const id of reviews) {
        const page = await perf.getOnehrReview(ctx, id).catch((e: unknown) => String(e));
        expect.soft(JSON.stringify(page)).not.toContain(onlyDraftWords);
      }
    }
    for (const id of reviews) expect.soft(JSON.stringify(await idpSource(mgr, id))).not.toContain(onlyDraftWords);
  }

  it('the same words saved from an older review leave a later draft private', async () => {
    const laterReview = await laterDraft();
    const before = await rowOf(subject);
    await expect.soft(perf.saveAssessmentCareerProfile(self, reviewId, before.revision, before.career)).rejects.toThrow(/belong to a later plan/);
    expect.soft(await rowOf(subject)).toEqual(before);
    // The table refuses the same move, whether the later plan is a draft or shared.
    expect.soft(await refusal(setProfile(self, subject, { reviewId }))).toContain('A career profile cannot move to an earlier plan');
    expect.soft(await rowOf(subject)).toEqual(before);
    await laterDraftStaysPrivate(reviewId, laterReview);
  });

  it('a review of an older plan year shows that year and never offers the later draft for saving', async () => {
    const laterReview = await laterDraft();
    const midYear = await otherReview('Mid-year of the shared plan', year + 1, 'mid_year');
    for (const id of [reviewId, midYear]) {
      const page = (await perf.getOnehrReview(self, id))!;
      expect.soft(page.careerProfile?.career.aspiration).toBe('Lead the regional team');
      expect.soft(page.careerInLaterPlan).toBe(true);
      expect.soft(JSON.stringify(page)).not.toContain(onlyDraftWords);
    }
    const later = (await perf.getOnehrReview(self, laterReview))!;
    expect.soft(later.careerProfile?.career.aspiration).toBe(onlyDraftWords);
    expect.soft(later.careerInLaterPlan).toBe(false);
    // The save button of the older page, pressed with what the page held.
    const before = await rowOf(subject), shown = (await perf.getOnehrReview(self, midYear))!.careerProfile!;
    await expect.soft(perf.saveAssessmentCareerProfile(self, midYear, shown.revision, shown.career)).rejects.toThrow(/belong to a later plan/);
    expect.soft(await rowOf(subject)).toEqual(before);
    await laterDraftStaysPrivate(reviewId, midYear, laterReview);
  });

  it('what the pages hide is what the save refuses: an older year-end draft, and a later year with no plan', async () => {
    // A later year's review with no plan of its own still reads the older shared words, and takes no comment.
    const noPlan = await otherReview('Later cycle with no plan', year + 1, 'year_end');
    const page = (await perf.getOnehrReview(mgr, noPlan))!;
    expect.soft([page.careerProfile?.career.aspiration, page.careerInLaterPlan, page.plans]).toEqual(['Lead the regional team', false, []]);
    await expect.soft(perf.commentAssessmentCareerProfile(mgr, noPlan, page.careerProfile!.revision, 'No plan this year')).rejects.toSatisfy(
      async (e) => (await refusal(Promise.reject(e))).includes('The employee must share the plan first'),
    );
    // An older year-end draft once a later plan is started: the plan stays editable, the career profile does not.
    const older = await otherReview('Older cycle', year - 1, 'year_end');
    await perf.saveOnehrPlan(self, older, null, { career: career('Words of the older plan'), careerRevision: null, goals: [goal('Coaching')] });
    await laterDraft();
    const own = (await perf.getOnehrReview(self, older))!;
    expect.soft([own.careerInLaterPlan, own.plans[0].status]).toEqual([true, 'draft']);
    await expect.soft(perf.saveAssessmentCareerProfile(self, older, (await rowOf(subject)).revision, own.careerProfile!.career)).rejects.toThrow(/belong to a later plan/);
  });

  it('sharing an older plan keeps its words on that plan and the later draft as it was', async () => {
    const laterReview = await laterDraft();
    const older = await otherReview('Older cycle', year - 1, 'year_end');
    const before = await rowOf(subject);
    await perf.saveOnehrPlan(self, older, null, { career: career('Words of the older plan'), careerRevision: null, goals: [goal('Coaching')] }, true);
    expect.soft(await rowOf(subject)).toEqual(before);
    expect.soft((await perf.getOnehrReview(self, older))!.careerProfile?.career.aspiration).toBe('Words of the older plan');
    const later = (await perf.getOnehrReview(self, laterReview))!;
    expect.soft(later.careerProfile?.career.aspiration).toBe(onlyDraftWords);
    expect.soft((later.plans[0].career as { aspiration: string }).aspiration).toBe(onlyDraftWords);
    expect.soft((await idpSource(mgr, older))!.career!.aspiration).toBe('Words of the older plan');
    await laterDraftStaysPrivate(older, reviewId, laterReview);
  });

  it('a manager comment on an older plan never pulls the career profile back from a later shared plan', async () => {
    const laterReview = await laterDraft();
    await expect.soft(perf.commentAssessmentCareerProfile(mgr, reviewId, null, 'Too early')).rejects.toThrow(/must share the plan first/);
    const laterPlan = (await owner.db.select().from(schema.onehrPlan).where(eq(schema.onehrPlan.reviewId, laterReview)))[0];
    await submit(self, laterPlan.id);
    const before = await rowOf(subject);
    await expect.soft(perf.commentAssessmentCareerProfile(mgr, reviewId, before.revision, 'On the older plan')).rejects.toThrow(/belong to a later plan/);
    expect.soft(await rowOf(subject)).toEqual(before);
    await perf.commentAssessmentCareerProfile(mgr, laterReview, before.revision, 'On this plan');
    expect.soft((await rowOf(subject)).managerComment).toBe('On this plan');
    expect.soft(JSON.stringify(await perf.getOnehrReview(mgr, reviewId))).not.toContain('On this plan');
  });

  it('the plan summary source gives a reviewer the career words of the plan year asked for', async () => {
    const session = await bgSession(skipCtx);
    expect((await idpSource(mgr, reviewId))!.career!.aspiration).toBe('Lead the regional team');
    const laterReview = await laterDraft();
    expect.soft((await idpSource(mgr, reviewId))!.career!.aspiration).toBe('Lead the regional team');
    expect.soft((await idpSource(skipCtx, reviewId, session))!.career!.aspiration).toBe('Lead the regional team');
    expect.soft((await idpSource(mgr, laterReview))!.career).toBeNull();
    // Once shared, the later year gives its own words and the earlier year keeps its own.
    const laterPlan = (await owner.db.select().from(schema.onehrPlan).where(eq(schema.onehrPlan.reviewId, laterReview)))[0];
    await submit(self, laterPlan.id);
    expect.soft((await idpSource(mgr, laterReview))!.career!.aspiration).toBe('Words of the later draft');
    expect.soft((await idpSource(mgr, reviewId))!.career!.aspiration).toBe('Lead the regional team');
  });

  it('the talent summary source gives a calibrator the career words of the plan year asked for', async () => {
    const session = await bgSession(skipCtx);
    expect((await talentSource(skipCtx, reviewId, session))!.plan!.career.aspiration).toBe('Lead the regional team');
    await laterDraft();
    expect((await talentSource(skipCtx, reviewId, session))!.plan!.career.aspiration).toBe('Lead the regional team');
  });

  it('earlier events that hold plan or KPI words are read by the group super admin alone', async () => {
    const superCtx = async (companyId: string | null): Promise<SessionContext> => {
      const [u] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}` }).returning({ id: schema.appUser.id });
      // The table refuses a super admin of one company; the session still carries the grant, and the rule must not count it.
      if (!companyId) await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: u.id, companyId, role: 'super_admin' });
      return { tenantId: b.tenantId, userId: u.id, roles: ['super_admin'], grants: [{ role: 'super_admin', companyId }], entitlements: a.entitlements };
    };
    const groupSuper = await superCtx(null), companySuper = await superCtx(b.companyId), companyHr = await grantCtx('hr_admin', b.companyId, null);
    const marker = randomUUID();
    const kpi = { id: 'k1', title: 'Audits on time', target: '4', actual: '', note: '' };
    const file = (event: string, payload: Record<string, unknown>) =>
      withTenant(a, (tx) => appendEvent(tx, { tenantId: b.tenantId, aggregateType: 'onehr', aggregateId: marker, eventType: `onehr.${event}`, actor: { type: 'user', id: a.userId }, payload }));
    // As the earlier code wrote them, with the words inside.
    await file('career-profile-saved', { previous: null, next: career('Earlier private words') });
    await file('company-kpi-filled', { previous: { ...kpi, actual: '3', note: 'Earlier note' }, next: kpi });
    await file('kpis-imported', { previous: [{ ...kpi, actual: '3' }], next: [kpi] });
    await file('kpis-imported', { previous: [{ ...kpi, actual: 3 }], next: [kpi] });
    await file('kpis-imported', { previous: [{ ...kpi, note: 'Earlier note' }], next: [kpi] });
    // The answers a KPI line also carried: check-in, remarks, an approver's remark, and values that are no plain text.
    for (const words of [{ checkIn: { note: 'Earlier check-in' } }, { moderationRemark: 'Earlier remark' }, { remark: 'Earlier remark' }, { approvalChain: [{ remark: 'Earlier remark' }] }, { actual: true }, { actual: { value: '3' } }, { note: '\n' }])
      await file('kpis-imported', { previous: [{ ...kpi, ...words }], next: [kpi] });
    await file('evidence-draft-edited', { previous: { kind: 'delivery', body: 'Earlier note' }, next: { kind: 'delivery', body: 'Earlier note, edited' } });
    const at = new Date().toISOString(), goalId = randomUUID();
    await file('reviewer-remark-saved', { previous: '', next: 'Earlier remark' });
    await file('kpi-checkin-saved', { kpiId: 'k1', previous: null, next: { answer: 'at_risk', note: 'Earlier check-in', at, userId: a.userId } });
    await file('talent-overall-remark-saved', { reviewId, previous: 'Earlier remark', next: '' });
    await file('goal-progress-updated', { goalId, previous: 'not_started', status: 'done', note: 'Earlier note', reviewId });
    await file('evidence-cited', { previous: null, citation: { userId: a.userId, stance: 'Earlier stance', decisionKind: 'moderation', at }, reviewId });
    await file('evidence-response-recorded', { previous: [], next: { userId: a.userId, stance: 'dispute', note: 'Earlier note', at } });
    await file('development-goal-reviewed', { reviewId, goalId, previous: { id: goalId, area: 'Earlier goal' }, next: { id: goalId, area: 'Earlier goal' } });
    // As the code writes them now: ids only.
    await file('reviewer-remark-saved', { fields: ['remark'] });
    await file('kpi-checkin-saved', { kpiId: 'k1', fields: ['answer', 'note'] });
    await file('talent-overall-remark-saved', { reviewId, fields: ['remark'] });
    await file('goal-progress-updated', { goalId, reviewId, fields: ['status', 'progressNote'] });
    await file('evidence-cited', { reviewId, fields: ['stance'] });
    await file('evidence-response-recorded', { fields: ['stance', 'note'] });
    await file('development-goal-reviewed', { reviewId, goalId, fields: ['onJob'] });
    await file('evidence-draft-edited', {});
    await file('career-profile-saved', { byAdmin: false });
    await file('company-kpi-filled', { employmentId: subject.employmentId, kpiIds: ['k1'], count: 1 });
    await file('kpis-imported', { employmentId: subject.employmentId, kpiIds: ['k1'], count: 1 });
    const read = async (ctx: SessionContext) =>
      (await withTenant(ctx, (tx) => tx.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId, marker)))).map((e) => JSON.stringify(e.payload));
    const groupAdmin = await read(a);
    expect.soft(groupAdmin.filter((p) => /Earlier|"actual": ?"?3/.test(p)), 'group administrator').toEqual([]);
    // Assessment events are the super admin's to read.
    expect.soft(groupAdmin, 'group administrator, any of these events').toHaveLength(0);
    for (const [who, ctx] of [['company HR', companyHr], ['other company HR', hrOther], ['one-company super admin', companySuper], ['manager', mgr]] as const)
      expect.soft((await read(ctx)).filter((p) => /Earlier|"actual": ?"?3/.test(p)), who).toEqual([]);
    expect(await read(groupSuper), 'group super admin').toHaveLength(31);
    // The chain covers the hidden events, for the administrator who can't read them too.
    const chain = await verifyTenantChain(a), bySuper = await verifyTenantChain(groupSuper);
    expect(chain.valid).toBe(true);
    expect(chain.checked).toBe(bySuper.checked);
    expect(await read(a), 'reading the chain leaves nothing open').toHaveLength(0);

    // No setting a session can make opens those events: the check reads the chain inside one function.
    const withSetting = (ctx: SessionContext) => withTenant(ctx, async (tx) => {
      await tx.execute(sql`select set_config('app.audit_chain_verification','on',true)`);
      return (await tx.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId, marker))).map((e) => JSON.stringify(e.payload));
    });
    for (const [who, ctx] of [['group administrator', a], ['company HR', companyHr], ['one-company super admin', companySuper], ['manager', mgr], ['no user', { ...a, userId: undefined, personId: undefined }]] as [string, SessionContext][])
      expect.soft((await withSetting(ctx)).filter((p) => /Earlier|"actual": ?"?3/.test(p)), `${who}, with the setting on`).toEqual([]);
  });

  it('the audit chain check answers a whole-tenant administrator with counts and positions only', async () => {
    const check = async (ctx: SessionContext) =>
      (await withTenant(ctx, (tx) => tx.execute<{ r: Record<string, unknown> | null }>(sql`select app.verify_audit_chain() as r`)))[0].r;
    const gate = process.env.AUDIT_HASH_CHAIN_ENABLED;
    process.env.AUDIT_HASH_CHAIN_ENABLED = 'true';
    try {
      await withTenant(a, async (tx) => {
        for (const n of [1, 2, 3]) await appendEvent(tx, { tenantId: b.tenantId, aggregateType: 'test', aggregateId: randomUUID(), eventType: 'test.chained', actor: { type: 'user', id: a.userId }, payload: { n } });
      });
    } finally {
      if (gate === undefined) delete process.env.AUDIT_HASH_CHAIN_ENABLED; else process.env.AUDIT_HASH_CHAIN_ENABLED = gate;
    }
    const found = (await check(a))!;
    expect(Object.keys(found).sort()).toEqual(['checked', 'issues', 'unchained', 'unchainedInsideChain']);
    expect(found.issues).toEqual([]);
    expect(Number(found.checked)).toBeGreaterThan(0);
    const refused: [string, SessionContext][] = [['the person', self], ['manager', mgr], ['company HR', await grantCtx('hr_admin', b.companyId, null)], ['other company HR', hrOther]];
    for (const [who, ctx] of refused) expect.soft(await check(ctx), who).toBeNull();
    // Another tenant's administrator gets that tenant's own (empty) answer or none, never this one's counts.
    const elsewhere = await check({ ...a, tenantId: randomUUID() });
    expect(elsewhere === null || Number(elsewhere.checked) === 0, 'another tenant').toBe(true);
    // A changed event is named by its position, without its words.
    const [event] = await owner.client<{ id: string; chain_seq: string; payload: unknown }[]>`select id,chain_seq,payload from domain_event
      where tenant_id=${b.tenantId} and chain_seq is not null order by chain_seq desc limit 1`;
    await owner.client`alter table domain_event disable trigger user`;
    try {
      await owner.client`update domain_event set payload='{"note":"Invented change"}' where id=${event.id}`;
      const broken = await verifyTenantChain(a);
      expect(broken.valid).toBe(false);
      expect(broken.issues).toEqual([{ chainSeq: Number(event.chain_seq), problem: 'mutated' }]);
      expect(JSON.stringify(await check(a))).not.toContain('Invented');
    } finally {
      await owner.client`update domain_event set payload=${JSON.stringify(event.payload)}::text::jsonb where id=${event.id}`;
      await owner.client`alter table domain_event enable trigger user`;
    }
    expect((await verifyTenantChain(a)).valid).toBe(true);
    // If its owner ever stopped seeing every row, it refuses instead of reporting false gaps.
    const [{ keeper }] = await owner.client<{ keeper: string }[]>`select proowner::regrole::text as keeper from pg_proc where oid='app.verify_audit_chain()'::regprocedure`;
    await owner.client`alter function app.verify_audit_chain() owner to ai_hr_app`;
    try {
      const refusal = await check(a).then(() => null, (error: { cause?: { message?: string }; message: string }) => error.cause?.message ?? error.message);
      expect(refusal).toMatch(/its reader does not see every event/);
    } finally {
      await owner.client.unsafe(`alter function app.verify_audit_chain() owner to ${keeper}; grant execute on function app.verify_audit_chain() to ai_hr_app`);
    }
    expect((await verifyTenantChain(a)).valid).toBe(true);
  });

  it('writing and editing a draft evidence note leaves none of its words in the audit log', async () => {
    await owner.client`update performance_onehr_cycle set policy=jsonb_set(policy,'{modules,evidence}','true') where cycle_id=${cycleId}`;
    const note = (body: string) => ({ kind: 'delivery', body, occurredOn: `${year}-01-01`, state: 'draft', supersedesId: null, links: [] });
    const id = await perf.addOnehrEvidence(self, reviewId, note('Invented first wording'));
    const [saved] = await owner.db.select().from(schema.onehrEvidence).where(eq(schema.onehrEvidence.id, id));
    await perf.editAssessmentEvidence(self, id, saved.revision, { body: 'Invented second wording' });
    const [edited] = await owner.db.select().from(schema.onehrEvidence).where(eq(schema.onehrEvidence.id, id));
    expect([edited.state, edited.body]).toEqual(['draft', 'Invented second wording']);
    // The log still says which note, what happened and who did it.
    const events = await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId, id));
    expect(events.map((e) => e.eventType).sort()).toEqual(['onehr.evidence-added', 'onehr.evidence-draft-edited']);
    expect(events.map((e) => e.actorId)).toEqual([self.userId, self.userId]);
    expect(await owner.client`select id from domain_event where payload::text like '%Invented % wording%'`).toHaveLength(0);
  });

  it('gives a stand-in for the manager no plan, no career words and no answers in progress', async () => {
    const standIn = await userCtx(hodReport.personId, 'employee');
    const mayDecide = async () => (await withTenant(standIn, (tx) => tx.execute<{ ok: boolean }>(sql`select app.can_decide_via_delegation(${subject.employmentId}::uuid, null, null) ok`)))[0].ok;
    expect(await mayDecide()).toBe(false);
    await owner.db.insert(schema.reportingLine).values({ tenantId: b.tenantId, subordinateEmploymentId: manager.employmentId, managerEmploymentId: hodReport.employmentId, lineType: 'delegate', validFrom: `${year - 1}-01-01`, reason: 'Invented leave' });
    expect(await mayDecide(), 'the delegation is in force').toBe(true);
    await owner.db.insert(schema.assessmentDraft).values({ tenantId: b.tenantId, reviewId, actorUserId: self.userId!, kind: 'results', contextId: reviewId, payload: { kind: 'results', lines: [], remark: 'Invented answer in progress' } as never, reviewRevision: 1 });

    // The manager reads the shared plan; the stand-in reads nothing, shared or not.
    expect(await idsAs(mgr)).toEqual([sharedPlanId]);
    expect(await plansAs(standIn)).toEqual([]);
    for (const e of [subject, subject2]) expect(await profileAs(standIn, e)).toEqual([]);
    expect(await idpSource(standIn, reviewId)).toBeNull();
    for (const id of [sharedPlanId, draftPlanId]) expect(await touch(standIn, id, 'By the stand-in')).toEqual([]);
    for (const ctx of [standIn, mgr]) expect(await withTenant(ctx, (tx) => tx.select().from(schema.assessmentDraft).where(eq(schema.assessmentDraft.reviewId, reviewId)))).toEqual([]);
  });

  /** What the scheduled reminder job runs as: the tenant, nobody signed in. */
  const systemCtx = (): SessionContext => ({ ...a, userId: undefined, personId: undefined });
  type PendingReview = { id: string; facts: { planStatus: string | null } };
  const pendingAs = async (ctx: SessionContext) => (await withTenant(ctx, async (tx) => (await tx.execute<{ value: { reviews: PendingReview[] } | null }>(sql`select app.assessment_pending_work(${cycleId}::uuid) as value`))[0].value))!;
  const planStates = async (ctx: SessionContext) => {
    const pending = await pendingAs(ctx);
    expect(JSON.stringify(pending)).not.toMatch(/Lead the regional team|Facilitation|Private draft aspiration|Negotiation/);
    return Object.fromEntries(pending.reviews.filter((r) => [reviewId, review2Id].includes(r.id)).map((r) => [r.id, r.facts.planStatus]));
  };

  it('the reminder job reads no plan, and still finds every unfinished one by its status', async () => {
    const system = systemCtx();
    expect.soft(await plansAs(system), 'plans the job reads itself').toEqual([]);
    expect(await planStates(system)).toEqual({ [reviewId]: 'shared', [review2Id]: 'draft' });
    expect(await planStates(a)).toEqual({ [reviewId]: 'shared', [review2Id]: 'draft' });

    const status = (ctx: SessionContext, e: Hired | null = null) =>
      withTenant(ctx, (tx) => tx.execute<Record<string, unknown>>(sql`select * from app.onehr_plan_reminder_status(${cycleId}::uuid,${e?.employmentId ?? null}::uuid)`));
    const rows = await status(system);
    expect(Object.keys(rows[0]).sort()).toEqual(['acknowledged_at', 'conversation_held_on', 'created_at', 'employment_id', 'status']);
    expect(rows.map((r) => r.employment_id).sort()).toEqual([subject.employmentId, subject2.employmentId].sort());
    expect((await status(system, subject2)).map((r) => r.status)).toEqual(['draft']);
    for (const ctx of [self, mgr, approverCtx, hodCtx, partnerOther, hrOther]) expect([...(await status(ctx))]).toEqual([]);
    // Another tenant's job gets nothing.
    expect([...(await status({ ...system, tenantId: randomUUID() }))]).toEqual([]);
  });

  it('the reminder job reads no review, and gets only the facts a notice needs', async () => {
    const system = systemCtx(), secret = 'Invented review wording';
    await owner.client`update performance_onehr_review set kpis=(select coalesce(jsonb_agg(k||${JSON.stringify({ note: secret, actual: '12345.678', remark: secret, checkIn: { note: secret } })}::text::jsonb),'[]'::jsonb) from jsonb_array_elements(kpis) k) where review_id=${reviewId}`;
    const [{ n }] = await owner.client`select jsonb_array_length(kpis) n from performance_onehr_review where review_id=${reviewId}`;
    expect(n, 'the review has KPI lines to hide').toBeGreaterThan(0);
    const reviewsAs = (ctx: SessionContext) => withTenant(ctx, (tx) => tx.select({ id: schema.onehrReview.reviewId }).from(schema.onehrReview));
    expect.soft(await reviewsAs(system), 'reviews the job reads itself').toEqual([]);
    expect(JSON.stringify(await pendingAs(system))).not.toMatch(/Invented review wording|12345/);

    const factsAs = async (ctx: SessionContext, id: string = reviewId) => [...(await withTenant(ctx, (tx) => tx.execute<Record<string, unknown>>(sql`select * from app.onehr_review_task_facts(${id}::uuid)`)))];
    const [facts] = await factsAs(system);
    expect(Object.keys(facts).sort()).toEqual(['competencies_assigned', 'competency_status', 'cycle_id', 'employment_id', 'kpis', 'manager_rated', 'results_submitted']);
    expect(JSON.stringify(facts)).not.toMatch(/Invented review wording|12345/);
    const kpis = facts.kpis as Record<string, unknown>[];
    expect(kpis).toHaveLength(n);
    for (const k of kpis) {
      expect(Object.keys(k).sort()).toEqual(['addedOpen', 'approvalChain', 'checkIn', 'hrOwned', 'locked', 'moderatorEmploymentId', 'setting', 'settingApprovals']);
      expect(k.checkIn).toBe(true);
      expect(typeof k.addedOpen, 'a flag, never words').toBe('boolean');
    }
    expect(await factsAs(a), 'the cycle administrator').toHaveLength(1);
    for (const [who, ctx] of [['self', self], ['manager', mgr], ['approver', approverCtx], ['HOD', hodCtx], ['other partner', partnerOther], ['other company HR', hrOther]] as const)
      expect(await factsAs(ctx), who).toEqual([]);
    expect(await factsAs({ ...system, tenantId: randomUUID() }), 'another tenant').toEqual([]);
    // Nobody signed in and no administrator's grant: nothing.
    expect(await factsAs({ ...system, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] }), 'no grant').toEqual([]);
  });

  it('every review notice reaches the same people from the job as from the administrator', async () => {
    const seen: Record<string, string[]> = {};
    for (const task of ['setting', 'results', 'competencies', 'plan'] as const) {
      const [job, admin] = [await withTenant(systemCtx(), (tx) => perf.assessmentReviewTaskRecipientsTx(tx, reviewId, task)), await withTenant(a, (tx) => perf.assessmentReviewTaskRecipientsTx(tx, reviewId, task))];
      expect(job, task).toEqual(admin);
      seen[task] = job;
    }
    expect(Object.values(seen).flat().length).toBeGreaterThan(0);
  });

  it('a plan notice reaches the manager only while the plan waits for them, whoever sends it', async () => {
    const recipients = (ctx: SessionContext, id: string) => withTenant(ctx, (tx) => perf.assessmentReviewTaskRecipientsTx(tx, id, 'plan'));
    // The KPI approver works on a shared plan's goals too, so the notice has always gone to both.
    const both = [manager.employmentId, approver.employmentId].sort();
    for (const ctx of [systemCtx(), a]) {
      expect(await recipients(ctx, reviewId)).toEqual(both);
      expect(await recipients(ctx, review2Id)).toEqual([]);
    }
    await submit(self2, draftPlanId);
    expect(await recipients(systemCtx(), review2Id)).toEqual(both);
    await owner.db.update(schema.onehrPlan).set({ status: 'closed' }).where(eq(schema.onehrPlan.id, sharedPlanId));
    expect(await recipients(systemCtx(), reviewId)).toEqual([]);
  });

  it('the plan status function works for a table owner that row security binds', async () => {
    const role = `plan_owner_${randomUUID().replaceAll('-', '')}`, fn = 'app.onehr_plan_reminder_status(uuid,uuid)';
    const tables = ['performance_onehr_plan', 'performance_onehr_review', 'performance_onehr_cycle', 'review_cycle'];
    const [initial] = await owner.client`select pg_get_userbyid(relowner) as name from pg_class where oid='performance_onehr_plan'::regclass`;
    expect(initial.name).toMatch(/^[a-zA-Z_][a-zA-Z0-9_]*$/);
    await owner.client.unsafe(`CREATE ROLE "${role}" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
    try {
      await owner.client.unsafe(`GRANT USAGE,CREATE ON SCHEMA public,app TO "${role}"`);
      await owner.client.unsafe(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO "${role}"`);
      await owner.client.unsafe(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO "${role}"`);
      for (const t of tables) await owner.client.unsafe(`ALTER TABLE ${t} OWNER TO "${role}"`);
      await owner.client.unsafe(`ALTER FUNCTION ${fn} OWNER TO "${role}"`);
      const [flags] = await owner.client`select r.rolsuper,r.rolbypassrls,p.prosecdef from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=${fn}::regprocedure`;
      expect(flags).toEqual({ rolsuper: false, rolbypassrls: false, prosecdef: true });
      expect(await planStates(systemCtx())).toEqual({ [reviewId]: 'shared', [review2Id]: 'draft' });
      expect(await plansAs(systemCtx())).toEqual([]);
    } finally {
      await owner.client.unsafe(`ALTER FUNCTION ${fn} OWNER TO "${initial.name}"`);
      for (const t of tables) await owner.client.unsafe(`ALTER TABLE ${t} OWNER TO "${initial.name}"`);
      await owner.client.unsafe(`DROP OWNED BY "${role}"`);
      await owner.client.unsafe(`DROP ROLE "${role}"`);
    }
  });

  it('a career edit waits for a plan that is being shared, then finds it locked', async () => {
    let edit: Promise<string> | undefined, settled = false;
    await withTenant(self2, async (tx) => {
      await tx.update(schema.onehrPlan).set({ status: 'shared' }).where(eq(schema.onehrPlan.id, draftPlanId));
      edit = setProfile(self2, subject2, { career: career('Slipped in') }).then(() => 'saved', (e: unknown) => refusal(Promise.reject(e))).finally(() => { settled = true; });
      await new Promise((done) => setTimeout(done, 700));
      expect.soft(settled).toBe(false);
    });
    expect(await edit).toContain('The shared career plan is locked');
    expect(await aspirationOf(subject2)).toBe('Private draft aspiration');
  });

  it('a refused career save from an older plan files no event', async () => {
    const { cycleId: earlier } = await perf.createCycle(starter, { name: 'Earlier cycle', companyId: b.companyId, periodStart: `${year - 1}-01-01`, periodEnd: `${year - 1}-12-31` });
    await perf.configureOnehrCycle(starter, earlier, null, defaultPolicy(framework));
    await openBeside(earlier);
    const [held] = await owner.db.select().from(profile).where(eq(profile.employmentId, subject.employmentId));
    const saved = async () => (await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.eventType, 'onehr.career-profile-saved'))).length;
    const before = await saved();
    await expect(perf.saveAssessmentCareerProfile(self, await reviewOf(earlier, subject), held.revision, held.career)).rejects.toThrow(/belong to a later plan/);
    expect(await saved()).toBe(before);
  });
});
