/**
 * The closed-window mark on worklist items, from the real workspace service under real RLS. The chat reads
 * `shut` to stop offering work that would be refused, so the mark must follow each item's own window:
 * a review part's cell, the 360 card's cell, and a calibration tab's axis.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee, setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy, policySchema, type WindowCell } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

const year = Number(todayInKualaLumpur().slice(0, 4));
const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

describe('closed windows on the performance worklist (real RLS)', () => {
  let b: Base, a: SessionContext, self: SessionContext, mgr: SessionContext, rater: SessionContext, reviewer: SessionContext;
  let cycleId: string, reviewId: string;
  const hire = (name: string) => hireEmployee(a, { person: { fullName: name, primaryEmail: `${randomUUID()}@onehr.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
  const ctx = async (personId: string, role: 'employee' | 'manager'): Promise<SessionContext> => ({ ...a, userId: await createAppUser(b.tenantId, personId, role), personId, roles: [role], grants: undefined });
  const revision = async (who: SessionContext) => { const v = await perf.getOnehrReview(who, reviewId); if (!v) throw Error('Missing view'); return v.revision; };
  const setWindows = async (windows: Partial<Record<WindowCell, { opensAt: string | null; closesAt: string | null }>>) => {
    const [row] = await owner.db.select({ policy: schema.onehrCycle.policy }).from(schema.onehrCycle).where(eq(schema.onehrCycle.cycleId, cycleId));
    await owner.db.update(schema.onehrCycle).set({ policy: { ...policySchema.parse(row.policy), windows } }).where(eq(schema.onehrCycle.cycleId, cycleId));
  };
  const closed = { opensAt: daysFromNow(-30), closesAt: daysFromNow(-1) }, upcoming = { opensAt: daysFromNow(1), closesAt: daysFromNow(30) }, open = { opensAt: daysFromNow(-1), closesAt: daysFromNow(30) };
  /** Every item the service returns for one person, as "module/stage", split by the mark. */
  const marks = async (who: SessionContext) => {
    const items = await perf.performanceWorkspace(who), names = (shut: boolean) => items.filter(i => (i.shut === true) === shut).map(i => `${i.module}/${i.stage}`).sort();
    return { shut: names(true), open: names(false) };
  };

  beforeEach(async () => {
    await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active'); a = await entitledCtx(b);
    const subject = await hire('Window subject'), manager = await hire('Window manager');
    self = await ctx(subject.personId, 'employee'); mgr = await ctx(manager.personId, 'manager');
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
    const setGrade = (employmentId: string) => owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.id, employmentId));
    for (const e of [subject, manager]) await setGrade(e.employmentId);
    await setReportingLine(a, { subordinateEmploymentId: subject.employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: `${year - 2}-01-01` });
    ({ cycleId } = await perf.createCycle(a, { name: 'Window annual assessment', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` }));
    const policy = defaultPolicy(framework);
    policy.profiles = [{ id: randomUUID(), companyId: b.companyId, grade: '12', name: 'Engineering', competencies: [{ id: 'skill-1', principle: 'Technical', text: 'Current skill', future: false }] }];
    await perf.configureOnehrCycle(a, cycleId, null, policy); await perf.openCycle(a, { cycleId });
    const [r] = await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId, cycleId), eq(schema.performanceReview.employmentId, subject.employmentId)));
    reviewId = r.id;
    await perf.saveOnehrKpis(self, reviewId, await revision(self), [{ id: randomUUID(), title: 'Deliver agreed outcomes', description: '', weightBp: 10000, unit: 'units', scoring: { mechanism: 'A', method: 'more', rates: [0, 50, 100, 150, 200] }, moderatorEmploymentId: manager.employmentId }], true);
    await perf.approveOnehrScorecard(mgr, reviewId, await revision(mgr), true, 'Agreed objectives');
    // Hired after the cycle opened: the 360 card is the rater's only work, and calibration the reviewer's.
    const raters = [];
    for (let i = 0; i < 4; i++) { const peer = await hire(`Window peer rater ${i}`); await setGrade(peer.employmentId); raters.push(peer); }
    rater = await ctx(raters[0].personId, 'employee');
    await perf.assignOnehrPanel(mgr, reviewId, await revision(mgr), raters.map(p => ({ employmentId: p.employmentId, relationship: 'peer' as const })));
    reviewer = await ctx((await hire('Window calibration reviewer')).personId, 'employee');
    await perf.createOnehrCalibration(a, cycleId, { name: 'Window BU calibration', companyId: b.companyId, tier: 'bu', reviewerUserIds: [reviewer.userId!], reviewIds: [reviewId], pbtAchievement: 100, mode: 'after' });
  });
  afterAll(closeAll);

  it('marks nothing while every window is open or unset', async () => {
    for (const windows of [{}, { pm_results: open, tc_self: open, f360: open, pm_buceo: open, pot_buceo: open }]) {
      await setWindows(windows);
      const mine = await marks(self), feedback = await marks(rater), calibration = await marks(reviewer);
      expect([mine.shut, feedback.shut, calibration.shut]).toEqual([[], [], []]);
      expect(mine.open).toEqual(expect.arrayContaining(['pm/results', 'tm/competency']));
      expect(feedback.open).toEqual(['tm/feedback']);
      expect(calibration.open.length).toBeGreaterThan(1);
    }
  });

  it('marks a review part by its own window, before it opens and after it closes', async () => {
    const all = (await marks(self)).open;
    for (const [cell, name] of [['pm_results', 'pm/results'], ['tc_self', 'tm/competency']] as const) for (const window of [closed, upcoming]) {
      await setWindows({ [cell]: window });
      expect(await marks(self)).toEqual({ shut: [name], open: all.filter(n => n !== name) });
    }
  });

  it('marks the 360 card by the 360 window only', async () => {
    await setWindows({ f360: closed });
    expect(await marks(rater)).toEqual({ shut: ['tm/feedback'], open: [] });
    expect((await marks(self)).shut).toEqual([]);
    await setWindows({ pm_results: closed, tc_self: closed });
    expect(await marks(rater)).toEqual({ shut: [], open: ['tm/feedback'] });
  });

  it('marks a calibration tab by its axis, and a Talent Box only once both windows are shut', async () => {
    const byAxis = async () => Object.fromEntries((await perf.performanceWorkspace(reviewer)).map(i => [i.axis, i.shut === true]));
    await setWindows({ pm_buceo: closed });
    expect(await byAxis()).toEqual({ performance: true, potential: false, both: false });
    await setWindows({ pot_buceo: closed });
    expect(await byAxis()).toEqual({ performance: false, potential: true, both: false });
    await setWindows({ pm_buceo: closed, pot_buceo: closed });
    expect(await byAxis()).toEqual({ performance: true, potential: true, both: true });
  });
});
