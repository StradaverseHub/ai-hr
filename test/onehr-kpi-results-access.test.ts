import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, ne, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { createOnehrServiceFixtures, year } from './onehr-service-fixture';

// What the base tables let each person do with an employee's KPI results, asked straight at the
// database as the app's own restricted role. Migration 12280 (onehr_kpi_answer_guard) refuses each one.
/** The refusal's own text through drizzle's `cause` chain, so a refusal cannot pass on an unrelated error. */
async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const parts: string[] = [];
    for (let cur: unknown = e; cur instanceof Error; cur = (cur as { cause?: unknown }).cause) parts.push(cur.message);
    return parts.join(' | ');
  }
  throw new Error('expected the operation to be refused, but it succeeded');
}
const reviews = schema.onehrReview;
const evidence = schema.onehrEvidence;

describe('KPI results: database access', () => {
  let b: Base, a: SessionContext, reviewId: string, subjectId: string;
  let self: SessionContext, manager: SessionContext, matrix: SessionContext, peer: SessionContext;
  const { hire } = createOnehrServiceFixtures({ get b() { return b; }, get a() { return a; } } as unknown as Parameters<typeof createOnehrServiceFixtures>[0]);
  const line = { id: randomUUID(), title: 'Invented units' };
  let cycleId: string, matrixEmploymentId: string;
  type Line = Record<string, unknown>;
  const lineNow = async () => ((await read(self))[0].kpis as unknown[])[0] as Line;
  /** The row's one KPI with these fields changed, written straight to the table. */
  const change = async (ctx: SessionContext, fields: Line, row: Partial<typeof reviews.$inferInsert> = {}) => write(ctx, { kpis: [{ ...(await lineNow()), ...fields }] as never, ...row });
  /** The matrix manager's own approval, as the app records it. */
  const approval = () => ({ approvedActual: 1, moderationRemark: 'Checked', locked: true, approvalChain: [{ employmentId: matrixEmploymentId, actual: 1, remark: 'Checked', at: new Date().toISOString() }] });
  const draftsAs = (ctx: SessionContext) => withTenant(ctx, tx => tx.select().from(schema.assessmentDraft).where(eq(schema.assessmentDraft.reviewId, reviewId)));
  const reopen = (ctx: SessionContext, revision: number, reason: string) => withTenant(ctx, tx => tx.execute(sql`select app.onehr_reopen_kpi_results(${reviewId}::uuid,${revision}::integer,${reason})`));
  const read = (ctx: SessionContext) => withTenant(ctx, tx => tx.select().from(reviews).where(eq(reviews.reviewId, reviewId)));
  const write = (ctx: SessionContext, values: Partial<typeof reviews.$inferInsert>) =>
    withTenant(ctx, tx => tx.update(reviews).set(values).where(eq(reviews.reviewId, reviewId)).returning({ id: reviews.reviewId }));

  beforeAll(async () => {
    await resetDb();
    b = await seedBase();
    a = adminCtx(b);
    await setModule(b.tenantId, 'performance', 'active');
    a = await entitledCtx(b);
    const subject = await hire('Invented subject');
    const boss = await hire('Invented manager');
    const second = await hire('Invented matrix manager');
    const other = await hire('Invented colleague');
    subjectId = subject.employmentId;
    const ctx = async (personId: string, role: 'employee' | 'manager'): Promise<SessionContext> =>
      ({ ...a, userId: await createAppUser(b.tenantId, personId, role), personId, roles: [role], grants: undefined });
    self = await ctx(subject.personId, 'employee');
    manager = await ctx(boss.personId, 'manager');
    matrix = await ctx(second.personId, 'manager');
    peer = await ctx(other.personId, 'employee');
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
    for (const e of [subject, boss, second, other]) await owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.id, e.employmentId));
    await setReportingLine(a, { subordinateEmploymentId: subjectId, managerEmploymentId: boss.employmentId, lineType: 'administrative', validFrom: `${year - 2}-01-01` });
    matrixEmploymentId = second.employmentId;
    ({ cycleId } = await perf.createCycle(a, { name: 'Invented annual cycle', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }));
    const policy = defaultPolicy(framework);
    policy.modules.evidence = true;
    policy.profiles = [{ id: randomUUID(), companyId: b.companyId, grade: '12', name: 'Engineering', competencies: [{ id: 'skill-1', principle: 'Technical', text: 'Current skill', future: false }, { id: 'skill-2', principle: 'Technical', text: 'Future skill', future: true }] }];
    await perf.configureOnehrCycle(a, cycleId, null, policy);
    await perf.openCycle(a, { cycleId });
    const [r] = await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId, cycleId), eq(schema.performanceReview.employmentId, subjectId)));
    reviewId = r.id;
    // Only HR may name a matrix moderator (app.onehr_validate_links), so HR writes the line.
    expect(await write(a, { kpis: [{ ...line, moderatorEmploymentId: second.employmentId, moderatorSource: 'matrix' }] as never })).toHaveLength(1);
  });
  afterAll(closeAll);

  it('refuses a colleague any read or write of the results', async () => {
    expect(await read(peer)).toHaveLength(0);
    expect(await write(peer, { kpis: [] as never })).toHaveLength(0);
    expect(await write(peer, { resultsSubmittedAt: new Date() })).toHaveLength(0);
  });

  it('keeps answers in the person\'s own draft until they submit: nobody else reads them, and none sits on the shared row', async () => {
    await withTenant(self, tx => tx.insert(schema.assessmentDraft).values({ tenantId: b.tenantId, reviewId, actorUserId: self.userId!, kind: 'results', contextId: reviewId, reviewRevision: 1, payload: { kind: 'results', lines: [{ id: line.id, actual: 1, note: 'Private so far' }], remark: '' } }));
    expect(await draftsAs(self)).toHaveLength(1);
    for (const ctx of [manager, matrix, a, peer]) expect(await draftsAs(ctx)).toHaveLength(0);
    for (const fields of [{ actual: 1 }, { note: 'Too early' }]) expect(await refusal(change(self, fields))).toContain('KPI answers are filed with the submission and then final');
    expect(await refusal(write(self, { selfRemark: 'Too early' }))).toContain('filed only with their submission');
    expect(await lineNow()).not.toHaveProperty('actual');
  });

  it('refuses the manager, matrix manager and cycle admin every answer before submission', async () => {
    for (const ctx of [manager, matrix, a]) {
      expect(await refusal(change(ctx, { actual: 1 }))).toContain('Only the employee may answer their KPIs');
      expect(await refusal(change(ctx, { note: 'Not theirs' }))).toContain('Only the employee may answer their KPIs');
      expect(await refusal(change(ctx, { checkIn: { note: 'Not theirs' } }))).toContain('Only the employee may write their KPI check-in');
      expect(await refusal(write(ctx, { resultsSubmittedAt: new Date() }))).toContain('Only the employee may submit their KPI results');
      expect(await refusal(change(ctx, { actual: 1 }, { resultsSubmittedAt: new Date() }))).toContain('Only the employee may submit their KPI results');
      expect(await refusal(write(ctx, { selfRemark: 'Not theirs' }))).toContain('filed only with their submission');
      expect(await refusal(change(ctx, approval()))).toContain('moderated only after its results are submitted');
      expect(await refusal(write(ctx, { managerPerformance: 'AE' as never, managerScore: 2 as never }))).toContain('follows the last KPI approval');
    }
    expect((await read(self))[0]).toMatchObject({ resultsSubmittedAt: null, selfRemark: '', managerPerformance: null });
  });

  it('refuses to reopen results that are not submitted', async () => {
    expect(await refusal(reopen(a, (await read(self))[0].revision, 'Wrong figure'))).toContain('These KPI results are not submitted.');
  });

  it('lets the person submit, and then nobody changes, withdraws or redefines the answer', async () => {
    expect(await change(self, { actual: 1, note: 'Mine' }, { resultsSubmittedAt: new Date(), selfRemark: 'My year' })).toHaveLength(1);
    await withTenant(self, tx => tx.delete(schema.assessmentDraft).where(eq(schema.assessmentDraft.reviewId, reviewId)));
    for (const ctx of [self, manager, matrix, a]) {
      expect(await refusal(change(ctx, { actual: 2 }))).toContain(ctx === self ? 'filed with the submission and then final' : 'Only the employee may answer their KPIs');
      expect(await refusal(write(ctx, { resultsSubmittedAt: null }))).toContain('only through the reopen action');
      expect(await refusal(write(ctx, { selfRemark: 'Changed' }))).toContain('filed only with their submission');
      expect(await refusal(change(ctx, { title: 'Another target' }))).toContain('A submitted KPI cannot be redefined');
      expect(await refusal(write(ctx, { kpis: [] as never }))).toContain('cannot be added or removed once results are submitted');
    }
    expect(await lineNow()).toMatchObject({ actual: 1, note: 'Mine' });
  });

  it('refuses a reopen without a reason, by anyone but a scoped admin, for oneself, on an old copy, in a closed cycle and after release', async () => {
    const { revision } = (await read(self))[0];
    for (const reason of ['', '   ', 'x'.repeat(501)]) expect(await refusal(reopen(a, revision, reason))).toContain('Give a reason of up to 500 characters.');
    for (const ctx of [self, manager, matrix, peer]) expect(await refusal(reopen(ctx, revision, 'Wrong figure'))).toContain('Only a scoped Performance administrator');
    const [own] = await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: self.userId!, companyId: b.companyId, role: 'hr_admin' }).returning({ id: schema.roleAssignment.id });
    const both: SessionContext = { ...self, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: b.companyId }] };
    expect(await refusal(reopen(both, revision, 'Wrong figure'))).toContain('Ask another administrator to reopen your KPI results.');
    await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.id, own.id));
    expect(await refusal(reopen(a, revision + 1, 'Wrong figure'))).toContain('This review changed. Refresh and try again.');
    await owner.db.insert(schema.assessmentRelease).values({ tenantId: b.tenantId, reviewId, performanceLeaderReleasedAt: new Date() });
    expect(await refusal(perf.reopenOnehrKpiResults(a, reviewId, revision, 'Wrong figure'))).toContain('Results are already released, so they cannot be reopened.');
    await owner.db.delete(schema.assessmentRelease).where(eq(schema.assessmentRelease.reviewId, reviewId));
    for (const status of ['calibration', 'closed'] as const) {
      await owner.db.update(schema.reviewCycle).set({ status }).where(eq(schema.reviewCycle.id, cycleId));
      expect(await refusal(reopen(a, revision, 'Wrong figure'))).toContain('KPI results reopen only in an open cycle.');
    }
    await owner.db.update(schema.reviewCycle).set({ status: 'open' }).where(eq(schema.reviewCycle.id, cycleId));
    // Closing froze the rating record for good; the next tests need this review as it was.
    await owner.db.execute(sql`delete from performance_assessment_rating_record where review_id = ${reviewId}::uuid`);
    expect((await read(self))[0].resultsSubmittedAt).not.toBeNull();
  });

  it('lets only the KPI\'s own approver moderate it, and then the line is final', async () => {
    for (const ctx of [self, manager, a]) expect(await refusal(change(ctx, approval()))).toContain('Only the KPI\'s current approver may moderate it');
    expect(await refusal(change(matrix, { ...approval(), approvedActual: 9 }))).toContain('follows its latest approval step');
    expect(await refusal(change(matrix, { ...approval(), actual: 9 }))).toContain('Only the employee may answer their KPIs');
    expect(await change(matrix, approval())).toHaveLength(1);
    for (const ctx of [self, manager, matrix, a]) expect(await refusal(change(ctx, { moderationRemark: 'Again' }))).toContain('A locked KPI result is final');
  });

  it('returns the answers to the person\'s private draft on an audited reopen, and only the person submits again', async () => {
    const before = (await read(self))[0];
    const [stale] = await owner.db.insert(schema.assessmentDraft).values({ tenantId: b.tenantId, reviewId, actorUserId: self.userId!, kind: 'results', contextId: reviewId, payload: { kind: 'results', lines: [], remark: 'Older words' }, reviewRevision: before.revision }).returning();
    expect(await refusal(perf.reopenOnehrKpiResults(a, reviewId, before.revision, 'Wrong figure'))).toContain('An older unsent draft of these KPI results is still saved');
    expect((await read(self))[0]).toEqual(before);
    await owner.db.delete(schema.assessmentDraft).where(eq(schema.assessmentDraft.id, stale.id));
    await perf.reopenOnehrKpiResults(a, reviewId, before.revision, '  Wrong   figure ');
    const after = (await read(self))[0];
    expect(after).toMatchObject({ resultsSubmittedAt: null, selfRemark: '', managerPerformance: null, managerScore: null, revision: before.revision + 1 });
    expect((after.kpis as unknown[])[0]).toMatchObject({ actual: null, note: '', approvedActual: null, moderationRemark: '', locked: false });
    expect((await draftsAs(self)).map(d => d.payload)).toEqual([{ kind: 'results', lines: [{ id: line.id, actual: 1, note: 'Mine' }], remark: 'My year' }]);
    expect((await draftsAs(matrix)).map(d => d.kind)).toEqual(['moderation']);
    for (const ctx of [manager, a, peer]) expect(await draftsAs(ctx)).toHaveLength(0);
    const events = await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId, reviewId), eq(schema.domainEvent.eventType, 'onehr.results-reopened')));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorId: a.userId, subjectEmploymentId: subjectId, payload: { reason: 'Wrong figure' } });
    expect(JSON.stringify(events[0].payload)).not.toMatch(/Mine|My year/);
    for (const ctx of [manager, matrix, a]) expect(await refusal(change(ctx, { actual: 1 }, { resultsSubmittedAt: new Date() }))).toContain('Only the employee may submit their KPI results');
    expect(await change(self, { actual: 2, note: 'Corrected' }, { resultsSubmittedAt: new Date() })).toHaveLength(1);
  });

  it('keeps a draft evidence note to its author, and refuses one written in the person\'s name', async () => {
    const note = { tenantId: b.tenantId, employmentId: subjectId, reviewId, kind: 'delivery' as const, body: 'Invented note', occurredOn: `${year}-02-01` };
    await withTenant(self, tx => tx.insert(evidence).values({ ...note, authorUserId: self.userId! }));
    for (const ctx of [manager, matrix, a, peer]) expect(await withTenant(ctx, tx => tx.select().from(evidence))).toHaveLength(0);
    expect(await refusal(withTenant(manager, tx => tx.insert(evidence).values({ ...note, authorUserId: self.userId! })))).toContain('new row violates row-level security policy for table "performance_onehr_evidence"');
  });

  // Each test below starts from a line put in place by the table's owner, whom the guard leaves alone.
  const put = (kpis: Line[], row: Partial<typeof reviews.$inferInsert> = {}) => owner.db.update(reviews)
    .set({ kpis: kpis as never, resultsSubmittedAt: null, selfRemark: '', submittedProof: [], managerPerformance: null, managerScore: null, ...row }).where(eq(reviews.reviewId, reviewId));
  const ownLine = (fields: Line = {}): Line => ({ ...line, moderatorEmploymentId: matrixEmploymentId, moderatorSource: 'matrix', ...fields });
  const submitted = { resultsSubmittedAt: new Date(), selfRemark: 'My year' };
  const step = (employmentId: string, done = false) => done ? { employmentId, actual: 1, remark: 'Checked', at: new Date().toISOString() } : { employmentId, actual: null, remark: '', at: null };

  it('starts a review without answers, and keeps its lines whole before submission', async () => {
    const [row] = await owner.db.select().from(reviews).where(eq(reviews.reviewId, reviewId));
    for (const ctx of [self, a]) expect(await refusal(withTenant(ctx, tx => tx.insert(reviews).values({ ...row, kpis: [ownLine({ actual: 1 })] as never, resultsSubmittedAt: null })))).toContain('A new review holds no KPI answers');
    await put([ownLine()]);
    expect(await refusal(write(self, { kpis: [ownLine(), ownLine({ title: 'Same ID' })] as never }))).toContain('KPI lines need their own IDs');
    expect(await refusal(write(self, { kpis: [ownLine(), { id: randomUUID(), title: 'Added', actual: 4 }] as never }))).toContain('A new KPI holds no answer');
    await put([ownLine({ moderationRemark: 'Checked' })]);
    for (const ctx of [self, a]) expect(await refusal(write(ctx, { kpis: [] as never }))).toContain('A moderated KPI cannot be removed');
  });

  it('refuses a caller who is not signed in', async () => {
    const nobody = { ...a, userId: undefined } as unknown as SessionContext;
    const { revision } = (await read(self))[0];
    expect(await refusal(reopen(nobody, revision, 'Wrong figure'))).toContain('A signed-in administrator is required to reopen KPI results');
    const before = await read(self);
    await write(nobody, { kpis: [] as never }).catch(() => undefined);
    expect(await read(self)).toEqual(before);
  });

  it('holds an approver to their own step', async () => {
    const chain = [step(matrixEmploymentId), step(subjectId)];
    await put([ownLine({ actual: 1, note: 'Mine', approvalChain: chain })], submitted);
    const decide = (approvalChain: unknown[], more: Line = {}) => change(matrix, { approvedActual: 1, moderationRemark: 'Checked', locked: false, approvalChain, ...more });
    expect(await refusal(decide([step(matrixEmploymentId, true)]))).toContain('KPI approvers cannot change during moderation');
    expect(await refusal(decide([{ ...step(matrixEmploymentId, true), at: null }, step(subjectId)]))).toContain('KPI approval steps are taken in order');
    expect(await refusal(decide([step(matrixEmploymentId, true), step(subjectId, true)]))).toContain('KPI approval steps are taken in order');
    expect(await decide([step(matrixEmploymentId, true), step(subjectId)])).toHaveLength(1);
    await put([ownLine({ actual: 1, note: 'Mine' })], submitted);
    for (const ctx of [self, manager, matrix]) expect(await refusal(change(ctx, { moderatorEmploymentId: null, moderatorSource: null }))).toContain('Only an administrator may assign KPI approvers after submission');
  });

  it('lets only an approver confirm the rating, once', async () => {
    await put([ownLine({ actual: 1, note: 'Mine', ...approval() })], submitted);
    const rating = { managerPerformance: 'AE', managerScore: 2 } as never;
    for (const ctx of [self, a]) expect(await refusal(write(ctx, rating))).toContain('Only the assigned approvers may confirm a performance rating');
    expect(await write(matrix, rating)).toHaveLength(1);
    for (const ctx of [self, matrix, manager, a]) expect(await refusal(write(ctx, { managerScore: 5 as never }))).toContain('A confirmed performance rating is final');
  });

  it('does not reopen results for a person who has no active account', async () => {
    await put([ownLine({ actual: 1, note: 'Mine' })], submitted);
    await owner.db.delete(schema.assessmentDraft).where(eq(schema.assessmentDraft.reviewId, reviewId));
    const { revision } = (await read(self))[0], account = eq(schema.appUser.id, self.userId!);
    await owner.db.update(schema.appUser).set({ archivedAt: new Date() }).where(account);
    expect(await refusal(reopen(a, revision, 'Wrong figure'))).toContain('This person has no active account to return the results to.');
    await owner.db.update(schema.appUser).set({ archivedAt: null }).where(account);
  });

  it('lets Group People fill a company-owned KPI in one step, and never over the employee\'s own answer', async () => {
    const fill = { hrOwned: true, setting: 'approved', actual: 7, approvedActual: 7, note: 'Company result', moderationRemark: 'Company result', locked: true };
    const input = { companyId: b.companyId, title: line.title, actual: 7, note: 'Company result' };
    const full = { description: '', weightBp: 10000, unit: 'units', scoring: { mechanism: 'A', method: 'more', rates: [0, 50, 100, 150, 200] }, setting: 'approved', settingRemark: '', actual: null, note: '', approvedActual: null, moderationRemark: '', locked: false };
    await put([ownLine({ ...full, actual: 1, note: 'Mine' })], submitted);
    expect(await refusal(change(a, fill))).toContain('An employee\'s own KPI answer cannot be replaced');
    expect((await perf.fillAssessmentCompanyKpi(a, cycleId, input)).preview).toMatchObject([{ action: 'skip', reason: 'The employee has already answered this KPI.' }]);
    await put([ownLine(full)]);
    expect(await refusal(change(a, { ...fill, approvedActual: 8 }))).toContain('A company-owned KPI is filled with its figure and note only');
    for (const ctx of [self, manager, matrix]) expect(await refusal(change(ctx, fill))).toContain('HR assigns matrix moderators and company-owned KPI results');
    const { preview, token } = await perf.fillAssessmentCompanyKpi(a, cycleId, input);
    expect(preview).toMatchObject([{ action: 'fill' }]);
    expect(await perf.fillAssessmentCompanyKpi(a, cycleId, input, token)).toMatchObject({ applied: true });
    // Any administrator may read this event, so it says who, whose card and which lines, never a result, score or remark.
    const [filled] = await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId, reviewId), eq(schema.domainEvent.eventType, 'onehr.company-kpi-filled')));
    const [card] = await owner.db.select({ employmentId: reviews.employmentId }).from(reviews).where(eq(reviews.reviewId, reviewId));
    expect(filled.actorId).toBe(a.userId);
    expect(filled.payload).toEqual({ employmentId: card.employmentId, kpiIds: [line.id], count: 1 });
    expect(await lineNow()).toMatchObject({ hrOwned: true, actual: 7, approvedActual: 7, note: 'Company result', locked: true });
  });

  /** A starting state set past the row rules, so a case does not depend on the lines the one before it left. */
  const place = (kpis: Line[], row: Partial<typeof reviews.$inferInsert> = {}) => owner.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    await tx.update(reviews).set({ kpis: kpis as never, resultsSubmittedAt: null, selfRemark: '', submittedProof: [], managerPerformance: null, managerScore: null, ...row }).where(eq(reviews.reviewId, reviewId));
    await tx.delete(schema.assessmentDraft).where(eq(schema.assessmentDraft.reviewId, reviewId));
  });

  it('returns submitted results that hold no KPI lines', async () => {
    await place([], submitted);
    await reopen(a, (await read(self))[0].revision, 'Wrong card');
    expect((await read(self))[0]).toMatchObject({ kpis: [], resultsSubmittedAt: null, selfRemark: '' });
  });

  it('takes the submitted file list off the record on reopen and keeps it with the person', async () => {
    const proof = [{ attachmentId: randomUUID(), kpiId: line.id }];
    await place([ownLine({ actual: 1, note: 'Mine' })], { ...submitted, submittedProof: proof as never });
    for (const ctx of [self, manager, a]) expect(await refusal(write(ctx, { submittedProof: [] }))).toMatch(/KPI|proof|evidence/);
    await reopen(a, (await read(self))[0].revision, 'Wrong figure');
    for (const ctx of [manager, matrix, a]) expect((await read(ctx))[0]).toMatchObject({ resultsSubmittedAt: null, submittedProof: [] });
    expect((await draftsAs(self))[0].payload).toMatchObject({ kind: 'results', proof });
    for (const ctx of [manager, matrix, a]) expect(await draftsAs(ctx)).toEqual([]);
  });

  it('refuses a new review that starts with a check-in or a company-owned line', async () => {
    // A colleague's review, made again from the start.
    const [row] = await owner.db.select().from(reviews).where(ne(reviews.reviewId, reviewId)).limit(1);
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.delete(reviews).where(eq(reviews.reviewId, row.reviewId));
    });
    const start = (fields: Line) => withTenant(a, tx => tx.insert(reviews).values({ ...row, kpis: [{ ...line, ...fields }] as never }));
    expect(await refusal(start({ checkIn: { answer: 'on_track' } }))).toContain('A new review holds no KPI answers');
    expect(await refusal(start({ hrOwned: true }))).toMatch(/A new review holds no KPI answers|company-owned KPI results/);
    await start({});
  });
});
