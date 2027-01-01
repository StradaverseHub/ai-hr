/** The two facts a 70-20-10 write needs. A KPI setting that can't be read answers null, and the write is then refused. */
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { onehrCycle, onehrReview, performanceReview, reviewCycle } from '../../../db/schema';
import { chairLeavesUnmoderated } from './chair-model';
import { chairState } from './chair-state';
import { planYearSql } from './idp27-checkin-gates';
import type { KPI } from './model';
import { settingDone } from './setting27-model';

/** Whether this person's one-way KPI setting for the plan year is already final. */
export async function kpiSettingFinal(tx: Tx, employmentId: string, planYear: number): Promise<boolean | null> {
  const rows = await tx.select({ kpis: onehrReview.kpis }).from(onehrReview)
    .innerJoin(reviewCycle, eq(reviewCycle.id, onehrReview.cycleId))
    .innerJoin(onehrCycle, eq(onehrCycle.cycleId, onehrReview.cycleId))
    .where(and(eq(onehrReview.employmentId, employmentId), sql`${onehrCycle.policy}->>'kpiOneWay' = 'true'`,
      sql`${planYearSql} = ${planYear}`));
  return rows.length ? rows.some((r) => settingDone(r.kpis as KPI[])) : null;
}

/** `_pm_chair_unmoderated`: this person reports to the Executive Chairman while his Moderate switch is off. */
export async function chairModerateOff(tx: Tx, cycleId: string, employmentId: string): Promise<boolean> {
  const seat = await chairState(tx);
  if (!seat.chair || seat.moderate) return false;
  const [row] = await tx.select({ manager: performanceReview.reviewerEmploymentId }).from(onehrReview)
    .innerJoin(performanceReview, eq(performanceReview.id, onehrReview.reviewId))
    .where(and(eq(onehrReview.cycleId, cycleId), eq(onehrReview.employmentId, employmentId)));
  return !!row && chairLeavesUnmoderated(seat, employmentId, row.manager);
}
