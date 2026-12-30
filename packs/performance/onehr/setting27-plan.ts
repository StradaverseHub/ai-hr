/** The plan a person reads once their one-way KPI setting is Done; their line manager reads the same. No score. */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '../../../db/client';
import { onehrCycle, onehrReview, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { KPI } from './model';
import { isManager, isSelf, loadCycle, loadReview } from './review-access';
import { settingDone } from './setting27-model';

export type KpiPlanLine = {
  id: string; title: string; weightBp: number; method: KPI['scoring']['method']; unit: string;
  /** Null where the line has no figure for that half. */
  midTarget: number | null; yearEndTarget: number | null;
};
/** Before Done there is nothing to read but the year: the page says the waiting words and no more. */
export type KpiPlan =
  | { done: false; year: number }
  | { done: true; year: number; own: boolean; name: string; lines: KpiPlanLine[]; totalBp: number; remark: string; setOn: string | null };

const figure = (s: KPI['scoring'] | undefined) => !s ? null : s.mechanism === 'A' ? s.target ?? s.rates[2] ?? null : s.target;
// TODO(2027): where the cycle is an Early Year (isEarlyYearCycle, another branch) the plan's year comes from that switch.
const planYear = (periodEnd: string) => Number(periodEnd.slice(0, 4));

/** Null means nothing to show: not this viewer's to read, or not a one-way cycle. */
export async function getKpiPlan(ctx: SessionContext, reviewId: string): Promise<KpiPlan | null> {
  if (!z.uuid().safeParse(reviewId).success) return null;
  return withPerformanceTenant(ctx, async tx => {
    const [exists] = await tx.select({ id: onehrReview.reviewId }).from(onehrReview).where(eq(onehrReview.reviewId, reviewId));
    if (!exists) return null;
    const r = await loadReview(tx, reviewId);
    if (!r.cycle.policy.kpiOneWay || !r.cycle.policy.modules.pm) return null;
    // The person and their line manager only: administrators and other leaders are not given this page.
    const own = await isSelf(tx, r.row.employmentId);
    if (!own && !await isManager(tx, reviewId)) return null;
    const year = planYear(r.cycle.native.periodEnd);
    if (!settingDone(r.kpis)) return own ? { done: false as const, year } : null;
    return {
      done: true as const, year, own, name: r.native.name ?? '',
      lines: r.kpis.map(k => ({
        id: k.id, title: k.title, weightBp: k.weightBp, method: k.scoring.method, unit: k.unit,
        midTarget: figure(k.mid), yearEndTarget: figure(k.scoring),
      })),
      totalBp: r.kpis.reduce((sum, k) => sum + k.weightBp, 0),
      remark: r.row.settingRemark,
      setOn: r.row.settingDoneAt?.toISOString() ?? null,
    };
  });
}

/** The viewer's own one-way cycles still running: what their dashboard offers. */
export async function listOwnKpiPlans(ctx: SessionContext): Promise<{ reviewId: string; year: number; done: boolean }[]> {
  return withPerformanceTenant(ctx, async tx => {
    const rows = await tx.select({ reviewId: onehrReview.reviewId, cycleId: onehrReview.cycleId, employmentId: onehrReview.employmentId, kpis: onehrReview.kpis })
      .from(onehrReview)
      .innerJoin(reviewCycle, eq(reviewCycle.id, onehrReview.cycleId))
      .innerJoin(onehrCycle, eq(onehrCycle.cycleId, onehrReview.cycleId))
      .where(and(inArray(reviewCycle.status, ['open', 'calibration']), sql`exists(select 1 from employment e join app_user u on u.person_id=e.person_id and u.tenant_id=e.tenant_id where e.id=${onehrReview.employmentId} and e.tenant_id=app.current_tenant_id() and u.id=app.current_user_id())`));
    const out: { reviewId: string; year: number; done: boolean }[] = [];
    for (const cycleId of new Set(rows.map(r => r.cycleId))) {
      const cycle = await loadCycle(tx, cycleId);
      if (!cycle.policy.kpiOneWay || !cycle.policy.modules.pm) continue;
      for (const r of rows.filter(x => x.cycleId === cycleId)) {
        if (await isSelf(tx, r.employmentId)) out.push({ reviewId: r.reviewId, year: planYear(cycle.native.periodEnd), done: settingDone(r.kpis as KPI[]) });
      }
    }
    return out.sort((a, b) => b.year - a.year);
  });
}
