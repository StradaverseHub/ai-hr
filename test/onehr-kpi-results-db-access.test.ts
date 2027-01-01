import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { createOnehrServiceFixtures, year } from './onehr-service-fixture';

// What the base tables let each person do with an employee's KPI results, asked straight
// at the database. The tests named GAP record what is allowed today and should not be:
// when a base migration closes one, that test fails and is turned into a refusal.
const reviews = schema.onehrReview;
const evidence = schema.onehrEvidence;

describe('KPI results: database access', () => {
  let b: Base, a: SessionContext, reviewId: string, subjectId: string;
  let self: SessionContext, manager: SessionContext, matrix: SessionContext, peer: SessionContext;
  const { hire } = createOnehrServiceFixtures({ get b() { return b; }, get a() { return a; } } as unknown as Parameters<typeof createOnehrServiceFixtures>[0]);
  const line = { id: randomUUID(), title: 'Invented units', actual: 1 };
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
    const { cycleId } = await perf.createCycle(a, { name: 'Invented annual cycle', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` });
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

  it('GAP: the manager, matrix manager and cycle admin read answers before they are submitted', async () => {
    for (const ctx of [manager, matrix, a]) {
      const [row] = await read(ctx);
      expect(row.resultsSubmittedAt).toBeNull();
      expect(row.kpis).toHaveLength(1);
    }
  });

  it('GAP: the manager, matrix manager and cycle admin fill in and submit for the person', async () => {
    for (const ctx of [manager, matrix, a]) {
      const [row] = await read(self);
      expect(await write(ctx, { kpis: row.kpis, resultsSubmittedAt: new Date() })).toHaveLength(1);
    }
  });

  it('GAP: submitted results can still be changed directly, by the person and by the manager', async () => {
    for (const ctx of [self, manager]) {
      const [row] = await read(self);
      expect(row.resultsSubmittedAt).not.toBeNull();
      const changed = (row.kpis as unknown as Record<string, unknown>[]).map(k => ({ ...k, actual: ctx === self ? 2 : 3 }));
      expect(await write(ctx, { kpis: changed as never })).toHaveLength(1);
    }
  });

  it('keeps a draft evidence note to its author, and refuses one written in the person\'s name', async () => {
    const note = { tenantId: b.tenantId, employmentId: subjectId, reviewId, kind: 'delivery' as const, body: 'Invented note', occurredOn: `${year}-02-01` };
    await withTenant(self, tx => tx.insert(evidence).values({ ...note, authorUserId: self.userId! }));
    for (const ctx of [manager, matrix, a, peer]) expect(await withTenant(ctx, tx => tx.select().from(evidence))).toHaveLength(0);
    await expect(withTenant(manager, tx => tx.insert(evidence).values({ ...note, authorUserId: self.userId! }))).rejects.toThrow();
  });
});
