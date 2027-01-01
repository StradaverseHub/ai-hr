/** The two facts a 70-20-10 write needs. Each answers null when it can't be read, and a write is then refused. */
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { onehrCycle, onehrReview, reviewCycle } from '../../../db/schema';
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

/** Whether this person reports to the Executive Chairman while his Moderate tick is off. The tick is not in this line yet. */
export async function chairModerateOff(_tx: Tx, _employmentId: string): Promise<boolean | null> {
  return null;
}
