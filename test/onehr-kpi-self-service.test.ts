import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy, type KPI, type Scoring } from '../packs/performance/onehr/model';
import { addOnehrEvidence } from '../packs/performance/onehr/service';
import { getKpiSelf, saveKpiSelf, submitKpiSelf } from '../packs/performance/onehr/kpi-self-service';
import framework from '../packs/performance/onehr/framework.json';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { createOnehrServiceFixtures, year } from './onehr-service-fixture';

const rating: Scoring = { mechanism: 'A', method: 'more', rates: [10, 20, 30, 40, 50] };
const kpi = (over: Partial<KPI> = {}): KPI => ({
  id: randomUUID(), title: 'Invented units', description: '', weightBp: 10000, unit: 'units', scoring: rating, moderatorEmploymentId: null,
  setting: 'approved', settingRemark: '', actual: 30, note: '', approvedActual: null, moderationRemark: '', locked: false, ...over,
});

describe('KPI results: the person fills in their own', () => {
  let cycleId: string; let b: Base, a: SessionContext, reviewId: string, kpiId: string, revision: number;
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
    ({ cycleId } = await perf.createCycle(a, { name: 'Invented annual cycle', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }));
    const policy = defaultPolicy(framework);
    policy.modules.evidence = true;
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

  const line = (actual: number | null, note = '') => [{ id: kpiId, actual, note }];
  const open = async () => { const s = await getKpiSelf(self, reviewId); if (!s) throw Error('No card.'); return s; };
  const save = async (actual: number | null, remark = '', note = '') => {
    const s = await open();
    return saveKpiSelf(self, reviewId, { revision: s.revision, draftRevision: s.draftRevision }, { lines: line(actual, note), remark });
  };
  const submit = async () => { const s = await open(); return submitKpiSelf(self, reviewId, { revision: s.revision, draftRevision: s.draftRevision }); };

  it('opens an empty card with the person\'s first name', async () => {
    expect(await open()).toMatchObject({ firstName: 'Invented', window: null, draftRevision: null, files: [], card: { editable: true, lines: [{ id: kpiId, actual: null, score: null }] } });
  });
  it('keeps what is typed and scores it on the server', async () => {
    expect(await save(30, 'Invented remark', 'Invented note')).toMatchObject({ ok: true, data: { card: { remark: 'Invented remark', lines: [{ actual: 30, score: 3, band: 'ME', note: 'Invented note' }] } } });
    expect((await open()).card).toMatchObject({ remark: 'Invented remark', lines: [{ actual: 30, score: 3 }], overall: { score: 3, band: 'ME' } });
  });
  it('refuses a save over a newer one', async () => {
    const stale = await open();
    await save(30);
    expect(await saveKpiSelf(self, reviewId, { revision: stale.revision, draftRevision: stale.draftRevision }, { lines: line(10), remark: '' })).toEqual({ ok: false, error: expect.stringMatching(/changed. Reload before saving/) });
  });
  it('names the lines still to key, then the missing remark, and submits once', async () => {
    expect(await submit()).toEqual({ ok: false, error: 'Still to key: Invented units.' });
    await save(30);
    expect(await submit()).toEqual({ ok: false, error: 'Add your overall remark before submitting.' });
    await save(30, 'Invented remark');
    expect(await submit()).toMatchObject({ ok: true, data: { card: { editable: false, lines: [{ actual: 30, score: 3 }] } } });
    expect((await open()).card.editable).toBe(false);
    expect((await submit()).ok).toBe(false);
  });
  it('asks a supporting file for a standout line, by name', async () => {
    await save(40, 'Invented remark');
    expect((await open()).card.lines[0].needsFile).toBe(true);
    expect(await submit()).toEqual({ ok: false, error: 'Attach a supporting file to every Above Expectation or Outstanding KPI before submitting: Invented units.' });
  });
  it('says the check-in is closed, in OneHR\'s words, and takes nothing', async () => {
    const [cfg] = await owner.db.select().from(schema.onehrCycle).where(eq(schema.onehrCycle.cycleId, cycleId));
    const policy = cfg.policy as ReturnType<typeof defaultPolicy>;
    await owner.db.update(schema.onehrCycle).set({ policy: { ...policy, windows: { ...policy.windows, pm_results: { opensAt: '2020-02-01T00:00:00.000Z', closesAt: '2020-03-05T16:00:00.000Z' } } } }).where(eq(schema.onehrCycle.cycleId, cycleId));
    const said = /^The results check-in closed on .*2020.*\.$/;
    const s = await open();
    expect(s.window?.note).toMatch(said);
    expect(s.card.editable).toBe(false);
    for (const out of [await save(30), await submit()]) expect(out).toEqual({ ok: false, error: expect.stringMatching(said) });
  });
  it('keeps the saved draft when a file is added, and then submits', async () => {
    await save(40, 'Invented remark', 'Invented note');
    await perf.addPerformanceAttachment(self, { reviewId, kpiId, stageKind: null, fileName: 'delivery.txt', mimeType: 'text/plain', content: Buffer.from('Invented delivery note.') });
    expect((await open()).card).toMatchObject({ remark: 'Invented remark', lines: [{ actual: 40, note: 'Invented note', needsFile: false }] });
    expect(await submit()).toMatchObject({ ok: true, data: { card: { editable: false } } });
  });
  const attach = (fileName: string, content: Buffer, evidenceId?: string) =>
    perf.addPerformanceAttachment(self, { reviewId, ...(evidenceId ? { evidenceId } : { kpiId }), stageKind: null, fileName, mimeType: 'application/octet-stream', content });
  const pdf = (bytes: number) => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(bytes, 32)]);
  it('takes a supporting file of up to 5 MB and refuses one that is not what its name says', async () => {
    await expect(attach('invented.pdf', Buffer.from('Invented note, not a PDF.'))).rejects.toThrow("That file isn't the PDF its name says.");
    await expect(attach('invented.docx', Buffer.from('Invented note, not a Word file.'))).rejects.toThrow("That file isn't the Word file its name says.");
    await expect(attach('invented.pdf', pdf(5 * 1024 * 1024))).rejects.toThrow('That file is too large -- 5 MB is the limit.');
    await attach('invented.pdf', pdf(3 * 1024 * 1024));
    expect((await open()).files).toHaveLength(1);
  });
  it('holds a KPI to four files however many evidence entries carry them', async () => {
    const file = (n: number) => attach(`invented-${n}.txt`, Buffer.from('Invented delivery note.'));
    await file(1); await file(2);
    // A newer example linked to the same KPI takes the next files, so the count cannot be per entry.
    await addOnehrEvidence(self, reviewId, { kind: 'recognition', body: 'Invented example', occurredOn: `${year}-01-15`, state: 'shared', supersedesId: null, links: [{ kind: 'kpi', id: kpiId }] });
    await file(3); await file(4);
    await expect(file(5)).rejects.toThrow("That's the limit -- up to 4 files each; remove one to add another.");
  });
  it('never asks the person for a company line', async () => {
    const company = kpi({ title: 'Invented company measure', weightBp: 5000, actual: null, hrOwned: true });
    await withTenant(a, tx => tx.update(schema.onehrReview).set({ kpis: [kpi({ id: kpiId, weightBp: 5000, actual: null }), company] }).where(eq(schema.onehrReview.reviewId, reviewId)));
    await save(30, 'Invented remark');
    expect(await submit()).toMatchObject({ ok: true, data: { card: { editable: false } } });
  });
  it('is the person\'s alone', async () => {
    const { revision: at } = await open();
    for (const ctx of [manager, moderator, peer, a]) {
      const guard = { revision: at, draftRevision: null };
      await expect(getKpiSelf(ctx, reviewId)).rejects.toThrow(/not assigned|not found/);
      await expect(saveKpiSelf(ctx, reviewId, guard, { lines: line(10), remark: '' })).rejects.toThrow(/not assigned|not found/);
      await expect(submitKpiSelf(ctx, reviewId, guard)).rejects.toThrow(/not assigned|not found/);
    }
    expect((await open()).card.lines[0].actual).toBeNull();
  });
});
