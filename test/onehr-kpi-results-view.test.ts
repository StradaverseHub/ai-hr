import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy, type KPI, type Scoring } from '../packs/performance/onehr/model';
import { getKpiResultsView, kpiResults } from '../packs/performance/onehr/results-view';
import framework from '../packs/performance/onehr/framework.json';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { createOnehrServiceFixtures, year } from './onehr-service-fixture';

const rating: Scoring = { mechanism: 'A', method: 'more', rates: [10, 20, 30, 40, 50] };
const percent: Scoring = { mechanism: 'B', method: 'less', variant: 'base', threshold: 150, target: 100, multiple: 1, excellence: null };
const SECRET = 'Invented private note';
const kpi = (over: Partial<KPI> = {}): KPI => ({
  id: randomUUID(), title: 'Invented units', description: '', weightBp: 10000, unit: 'units', scoring: rating, moderatorEmploymentId: null,
  setting: 'approved', settingRemark: '', actual: 30, note: '', approvedActual: null, moderationRemark: '', locked: false, ...over,
});

describe('KPI results, worked out by the server', () => {
  const companyId = randomUUID();
  const bands = { aBands: [1, 1.51, 2.51, 3.51, 4.51], bBands: [{ companyId, variant: 'base', minima: [0, 80, 90, 105, 115] }] } as unknown as Parameters<typeof kpiResults>[1];

  it('scores each line and weighs them, on both ways of scoring', () => {
    const card = kpiResults([kpi({ weightBp: 2500, actual: 50 }), kpi({ weightBp: 7500, actual: 30 })], bands, companyId);
    expect(card.lines.map(l => l.score)).toEqual([5, 3]);
    expect(card).toMatchObject({ overall: { mechanism: 'A', score: 3.5, band: 'ME' }, blocked: null });
    // OneHR's floating-point answer, a last digit under the ME band's start, which still earns ME.
    expect(kpiResults([kpi({ scoring: percent, actual: 110 })], bands, companyId).overall).toEqual({ mechanism: 'B', score: 89.99999999999999, band: 'ME' });
    // A stored ladder out of order still scores, as OneHR and the rating record score it.
    const unordered = kpi({ scoring: { mechanism: 'A', method: 'more', rates: [10, 30, 20, 40, 50] }, actual: 25 });
    expect(kpiResults([unordered], bands, companyId)).toMatchObject({ overall: { score: 3, band: 'ME' }, blocked: null });
  });
  it('gives no overall while a result is missing, and never a partial one', () => {
    const card = kpiResults([kpi({ weightBp: 5000 }), kpi({ weightBp: 5000, actual: null })], bands, companyId);
    expect(card.lines.map(l => l.score)).toEqual([3, null]);
    expect(card).toMatchObject({ overall: { score: null, band: null }, blocked: '1 of 2 KPIs has no result yet.' });
  });
  it('opens, and says what is wrong, on a card that cannot be totalled', () => {
    const blocked = (kpis: KPI[], company = companyId) => { const c = kpiResults(kpis, bands, company); return [c.overall.score, c.overall.band, c.blocked]; };
    expect(blocked([])).toEqual([null, null, 'No KPI is set yet.']);
    expect(blocked([kpi(), kpi({ scoring: percent })])).toEqual([null, null, 'The KPIs use two ways of scoring, so they have no overall.']);
    expect(blocked([kpi({ scoring: { mechanism: 'A', method: 'more', rates: [10, 20, null, 40, 50] } })])).toEqual([null, null, "'Invented units': its scale is incomplete."]);
    expect(blocked([kpi({ weightBp: 0 })])).toEqual([null, null, 'The KPIs have no weight yet.']);
    expect(blocked([kpi({ scoring: percent, actual: 100 })], randomUUID())).toEqual([100, null, 'The achievement bands are not set for this company.']);
  });
  it('uses the person\'s own figure, never the approver\'s, and does not carry the approver\'s out', () => {
    const card = kpiResults([kpi({ actual: 30, approvedActual: 50, moderationRemark: SECRET, locked: true })], bands, companyId);
    expect(card.lines[0].score).toBe(3);
    expect(JSON.stringify(card)).not.toMatch(/approvedActual|moderationRemark|Invented private note/);
  });
  it('has no way to write', () => {
    expect(readFileSync('packs/performance/onehr/results-view.ts', 'utf8')).not.toMatch(/\.(insert|update|delete|execute)\(|touchReview|writable/);
  });
});

describe('KPI results: who is served', () => {
  let b: Base, a: SessionContext, reviewId: string, kpiId: string, revision: number;
  let self: SessionContext, manager: SessionContext, moderator: SessionContext, peer: SessionContext;
  const { hire } = createOnehrServiceFixtures({ get b() { return b; }, get a() { return a; } } as unknown as Parameters<typeof createOnehrServiceFixtures>[0]);

  beforeEach(async () => {
    await resetDb();
    b = await seedBase();
    a = adminCtx(b);
    await setModule(b.tenantId, 'performance', 'active');
    a = await entitledCtx(b);
    const [subject, boss, second, other] = [await hire('Invented subject'), await hire('Invented manager'), await hire('Invented matrix manager'), await hire('Invented colleague')];
    const ctx = async (personId: string, role: 'employee' | 'manager'): Promise<SessionContext> =>
      ({ ...a, userId: await createAppUser(b.tenantId, personId, role), personId, roles: [role], grants: undefined });
    self = await ctx(subject.personId, 'employee');
    manager = await ctx(boss.personId, 'manager');
    moderator = await ctx(second.personId, 'manager');
    peer = await ctx(other.personId, 'employee');
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
    for (const e of [subject, boss, second, other]) await owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.id, e.employmentId));
    await setReportingLine(a, { subordinateEmploymentId: subject.employmentId, managerEmploymentId: boss.employmentId, lineType: 'administrative', validFrom: `${year - 2}-01-01` });
    const { cycleId } = await perf.createCycle(a, { name: 'Invented annual cycle', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` });
    const policy = defaultPolicy(framework);
    policy.profiles = [{ id: randomUUID(), companyId: b.companyId, grade: '12', name: 'Engineering', competencies: [{ id: 'skill-1', principle: 'Technical', text: 'Current skill', future: false }] }];
    await perf.configureOnehrCycle(a, cycleId, null, policy);
    await perf.openCycle(a, { cycleId });
    const [r] = await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId, cycleId), eq(schema.performanceReview.employmentId, subject.employmentId)));
    reviewId = r.id;
    kpiId = randomUUID();
    // The line as HR sets it, with the matrix manager as its moderator: the database takes that from HR alone, and no answer with it.
    const [row] = await withTenant(a, tx => tx.update(schema.onehrReview)
      .set({ kpis: [kpi({ id: kpiId, actual: null, moderatorEmploymentId: second.employmentId, moderatorSource: 'matrix' })] })
      .where(eq(schema.onehrReview.reviewId, reviewId)).returning());
    revision = row.revision;
  });
  afterAll(closeAll);

  it('serves the person their own card, before and after they submit', async () => {
    expect(await getKpiResultsView(self, reviewId)).toMatchObject({ viewer: 'self', available: true, submittedAt: null, remark: '', lines: [{ id: kpiId, actual: null, score: null }], overall: { score: null, band: null }, blocked: '1 of 1 KPIs has no result yet.' });
    await perf.submitOnehrResults(self, reviewId, revision, [{ id: kpiId, actual: 30, note: SECRET }], SECRET);
    expect(await getKpiResultsView(self, reviewId)).toMatchObject({ viewer: 'self', available: true, submittedAt: expect.any(Date), remark: SECRET, lines: [{ id: kpiId, actual: 30, score: 3, note: SECRET }], overall: { score: 3, band: 'ME' } });
  });
  it('has the database refuse an unsubmitted answer on the row the manager can read', async () => {
    const write = (ctx: SessionContext, set: Partial<typeof schema.onehrReview.$inferInsert>) =>
      withTenant(ctx, tx => tx.update(schema.onehrReview).set(set).where(eq(schema.onehrReview.reviewId, reviewId)).returning());
    const said = { cause: expect.objectContaining({ message: expect.stringMatching(/filed only with their submission/) }) };
    await expect(write(self, { selfRemark: SECRET })).rejects.toMatchObject(said);
    await expect(write(a, { selfRemark: SECRET })).rejects.toMatchObject(said);
  });
  it('gives the manager nothing of it before it is submitted, and the card after', async () => {
    const before = await getKpiResultsView(manager, reviewId);
    expect(before).toEqual({ reviewId, name: 'Invented subject', viewer: 'manager', submittedAt: null, remark: '', available: false });
    await perf.submitOnehrResults(self, reviewId, revision, [{ id: kpiId, actual: 40, note: 'Invented result' }], 'Invented remark');
    expect(await getKpiResultsView(manager, reviewId)).toMatchObject({ viewer: 'manager', available: true, submittedAt: expect.any(Date), remark: 'Invented remark', lines: [{ actual: 40, score: 4 }], overall: { score: 4, band: 'AE' } });
  });
  it('refuses a colleague, a matrix manager and HR, before and after', async () => {
    const refusedToAll = async () => { for (const ctx of [peer, moderator, a]) await expect(getKpiResultsView(ctx, reviewId)).rejects.toThrow(/not open to you|not found|not assigned/); };
    await refusedToAll();
    await perf.submitOnehrResults(self, reviewId, revision, [{ id: kpiId, actual: 40, note: 'Invented result' }], 'Invented remark');
    await refusedToAll();
  });
});
