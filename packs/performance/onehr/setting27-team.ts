/** The line manager's one-way KPI setting team: their reports in open cycles, with where each stands. */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { onehrCycle, onehrReview, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { KPI } from './model';
import { loadCycle } from './review-access';
import { settingState, type SettingState } from './setting27-model';

export type SettingTeamRow = { reviewId: string; name: string; state: SettingState; started: boolean; year: number; cycleId: string };

/** One query for the people (the database says who is a report) and one per cycle for its policy. */
export async function listKpiSettingTeam(ctx: SessionContext): Promise<SettingTeamRow[]> {
  return withPerformanceTenant(ctx, async tx => {
    const rows = await tx.select({
      reviewId: onehrReview.reviewId, cycleId: onehrReview.cycleId, kpis: onehrReview.kpis,
      name: sql<string>`app.onehr_review_header(${onehrReview.reviewId})->>'name'`,
    }).from(onehrReview)
      .innerJoin(reviewCycle, eq(reviewCycle.id, onehrReview.cycleId))
      .innerJoin(onehrCycle, eq(onehrCycle.cycleId, onehrReview.cycleId))
      .where(and(inArray(reviewCycle.status, ['open', 'calibration']), sql`app.onehr_manager(${onehrReview.reviewId})`));
    const out: SettingTeamRow[] = [];
    for (const cycleId of new Set(rows.map(r => r.cycleId))) {
      const cycle = await loadCycle(tx, cycleId);
      if (!cycle.policy.kpiOneWay || !cycle.policy.modules.pm) continue;
      for (const r of rows.filter(x => x.cycleId === cycleId)) {
        const kpis = r.kpis as KPI[];
        out.push({ reviewId: r.reviewId, cycleId, name: r.name ?? '', state: settingState(kpis), started: kpis.length > 0, year: Number(cycle.native.periodEnd.slice(0, 4)) });
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  });
}
