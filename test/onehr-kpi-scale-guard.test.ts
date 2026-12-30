import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { setReportingLine } from '../core/org';
import { toCsv } from '../lib/csv';
import * as perf from '../packs/performance/service';
import { defaultPolicy, type KPI, type Policy, type Scoring } from '../packs/performance/onehr/model';
import { kpiTargetImportHeaders } from '../packs/performance/onehr/import-model';
import framework from '../packs/performance/onehr/framework.json';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { createOnehrServiceFixtures, year } from './onehr-service-fixture';

// OneHR's rule (pm_scale_error): an out-of-order scale never gets in, whichever way it comes,
// and a card that already holds one can still be returned and corrected.
const reviews = schema.onehrReview;
const good: Scoring = { mechanism: 'A', method: 'more', rates: [10, 20, 30, 40, 50] };
const equalRates: Scoring = { mechanism: 'A', method: 'more', rates: [10, 20, 20, 40, 50] };
const percent = (over: Partial<Extract<Scoring, { mechanism: 'B' }>>): Scoring =>
  ({ mechanism: 'B', method: 'more', variant: 'base', threshold: 80, target: 100, multiple: 1, excellence: null, ...over });
const thresholdPastTarget = percent({ threshold: 120 });
const EQUAL = "Rate 3 can't be the same as Rate 2";
const THRESHOLD = 'The threshold must be below the target';
const EXCELLENCE = 'The excellence must be at or beyond the target';

describe('KPI scales: refused on every way in, correctable once stored', () => {
  let b: Base, a: SessionContext, self: SessionContext, manager: SessionContext;
  let cycleId: string, reviewId: string, subjectId: string, bossId: string, policy: Policy;
  const { hire } = createOnehrServiceFixtures({ get b() { return b; }, get a() { return a; } } as unknown as Parameters<typeof createOnehrServiceFixtures>[0]);
  const stored = async () => {
    const [row] = await owner.db.select().from(reviews).where(eq(reviews.reviewId, reviewId));
    return { ...row, kpis: row.kpis as KPI[] };
  };
  const revision = async () => (await stored()).revision;
  const line = (scoring: Scoring, id = randomUUID()) =>
    ({ id, title: 'Invented units', description: '', weightBp: 10000, unit: 'units', scoring, moderatorEmploymentId: bossId });
  const save = async (kpis: ReturnType<typeof line>[], propose = false) => perf.saveOnehrKpis(self, reviewId, await revision(), kpis, propose);
  const decide = async (approve: boolean, remark: string) => perf.approveOnehrScorecard(manager, reviewId, await revision(), approve, remark);
  const direct = (ctx: SessionContext, kpis: unknown) =>
    withTenant(ctx, tx => tx.update(reviews).set({ kpis: kpis as never }).where(eq(reviews.reviewId, reviewId)).returning({ id: reviews.reviewId }));
  /** A card stored before the guard existed. Only the fixture may switch the guard off. */
  const storeLegacyScale = (scoring: Scoring) => owner.db.transaction(async tx => {
    await tx.execute(sql`alter table performance_onehr_review disable trigger onehr_scale_guard`);
    await tx.execute(sql`update performance_onehr_review set kpis=jsonb_set(kpis,'{0,scoring}',${JSON.stringify(scoring)}::text::jsonb) where review_id=${reviewId}`);
    await tx.execute(sql`alter table performance_onehr_review enable trigger onehr_scale_guard`);
  });
  /** Opens the cycle; the company scores by rating (A) unless it has a percentage table (B). */
  const open = async (variant?: 'base' | 'excellence') => {
    if (variant) policy.bBands = [{ companyId: b.companyId, variant, minima: [0, 80, 90, 105, 115] }];
    await perf.configureOnehrCycle(a, cycleId, null, policy);
    await perf.openCycle(a, { cycleId });
    const [r] = await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId, cycleId), eq(schema.performanceReview.employmentId, subjectId)));
    reviewId = r.id;
  };

  beforeEach(async () => {
    await resetDb();
    b = await seedBase();
    a = adminCtx(b);
    await setModule(b.tenantId, 'performance', 'active');
    a = await entitledCtx(b);
    const subject = await hire('Invented subject');
    const boss = await hire('Invented manager');
    subjectId = subject.employmentId;
    bossId = boss.employmentId;
    const ctx = async (personId: string, role: 'employee' | 'manager'): Promise<SessionContext> =>
      ({ ...a, userId: await createAppUser(b.tenantId, personId, role), personId, roles: [role], grants: undefined });
    self = await ctx(subject.personId, 'employee');
    manager = await ctx(boss.personId, 'manager');
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
    for (const e of [subject, boss]) await owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.id, e.employmentId));
    await setReportingLine(a, { subordinateEmploymentId: subjectId, managerEmploymentId: bossId, lineType: 'administrative', validFrom: `${year - 2}-01-01` });
    ({ cycleId } = await perf.createCycle(a, { name: 'Invented annual cycle', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }));
    policy = defaultPolicy(framework);
    policy.profiles = [{ id: randomUUID(), companyId: b.companyId, grade: '12', name: 'Engineering', competencies: [{ id: 'skill-1', principle: 'Technical', text: 'Current skill', future: false }] }];
  });
  afterAll(closeAll);

  it.each([['equal rates', undefined, good, equalRates, EQUAL], ['a threshold past the target', 'base', percent({}), thresholdPastTarget, THRESHOLD]] as const)(
    'returns a proposed card already holding %s, refuses to approve it, and takes the correction', async (_name, variant, right, bad, message) => {
      await open(variant);
      const id = randomUUID();
      await save([line(right, id)], true);
      await storeLegacyScale(bad);
      await expect(decide(true, 'Agreed')).rejects.toThrow(message);
      expect((await stored()).kpis[0].setting).toBe('proposed');

      await decide(false, 'Correct the figures');
      const returned = (await stored()).kpis[0];
      expect(returned.setting).toBe('returned');
      expect(returned.settingApprovals?.at(-1)).toMatchObject({ action: 'returned', remark: 'Correct the figures' });

      await expect(save([line(bad, id)], true)).rejects.toThrow(message);
      await save([line(right, id)], true);
      await decide(true, 'Agreed');
      expect((await stored()).kpis[0]).toMatchObject({ setting: 'approved', scoring: right });
    });

  it.each([
    ['equal rates', null, ['10', '20', '20', '40', '50', '', '', '', ''], EQUAL],
    ['a threshold past the target', 'base', ['', '', '', '', '', '120', '100', '1', ''], THRESHOLD],
    ['an excellence short of the target', 'excellence', ['', '', '', '', '', '50', '100', '1', '80'], EXCELLENCE],
  ] as const)('refuses an import row with %s and writes nothing', async (_name, variant, figures, message) => {
    await open(variant ?? undefined);
    const row = [subjectId, 'Invented import', '', '', 'units', '100', 'more', ...figures, ''];
    expect(row).toHaveLength(kpiTargetImportHeaders.length);
    const csv = toCsv([kpiTargetImportHeaders, row]);
    const preview = await perf.importAssessmentKpis(a, cycleId, csv, 'targets');
    expect(preview.errors).toHaveLength(1);
    expect(preview.errors[0]).toContain(message);
    await expect(perf.importAssessmentKpis(a, cycleId, csv, 'targets', preview.token)).rejects.toThrow('no changes applied');
    expect((await stored()).kpis).toEqual([]);
  });

  it('leaves a draft with a bad scale out of the company fill, and says why', async () => {
    await open('base');
    await save([line(thresholdPastTarget)]);
    const input = { companyId: b.companyId, title: 'Invented units', actual: 110, note: 'Company result' };
    const preview = await perf.fillAssessmentCompanyKpi(a, cycleId, input);
    expect(preview.preview).toHaveLength(1);
    expect(preview.preview[0]).toMatchObject({ action: 'skip', reason: expect.stringContaining(THRESHOLD) });
    await perf.fillAssessmentCompanyKpi(a, cycleId, input, preview.token).catch(() => undefined);
    const after = (await stored()).kpis[0];
    expect(after.setting).toBe('draft');
    expect(after.locked).toBeFalsy();
    expect(after.actual).toBeNull();
  });

  it('refuses a bad scale written straight to the table, whoever writes it', async () => {
    await open();
    await save([line(good)], true);
    await decide(true, 'Agreed');
    const [kpi] = (await stored()).kpis;
    for (const ctx of [self, manager, a]) for (const scoring of [equalRates, thresholdPastTarget])
      await expect(direct(ctx, [{ ...kpi, scoring }])).rejects.toMatchObject({ cause: expect.objectContaining({ code: 'P0001' }) });
    await expect(direct(a, [{ ...kpi, scoring: thresholdPastTarget }])).rejects.toMatchObject({ cause: expect.objectContaining({ message: expect.stringContaining('out of order') }) });
    expect((await stored()).kpis[0].scoring).toEqual(good);
  });

  it('still saves an actual on a stored KPI whose rates are equal', async () => {
    await open();
    const id = randomUUID();
    await save([line(good, id)], true);
    await decide(true, 'Agreed');
    await storeLegacyScale(equalRates);
    await perf.submitOnehrResults(self, reviewId, await revision(), [{ id, actual: 35, note: 'Invented result' }], 'Invented remark');
    expect((await stored()).kpis[0]).toMatchObject({ actual: 35, scoring: equalRates });
  });

  it('gives the band when only a floating-point tail keeps the total under it, as OneHR does', async () => {
    await open('base');
    const id = randomUUID();
    await save([line(percent({ method: 'less', threshold: 150 }), id)], true);
    await decide(true, 'Agreed');
    await perf.submitOnehrResults(self, reviewId, await revision(), [{ id, actual: 110, note: 'Invented result' }], 'Invented remark');
    const [record] = await owner.db.select().from(schema.assessmentRatingRecord).where(eq(schema.assessmentRatingRecord.reviewId, reviewId));
    expect(record.snapshot).toMatchObject({ selfScore: 89.99999999999999, selfBand: 'ME' });
  });
});
