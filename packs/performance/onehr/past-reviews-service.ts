import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { onehrCycle, onehrReview, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { SessionContext } from '../../../db/client';
import { policySchema } from './model';
import { ownReleasedBands } from './yearend-released-host';

/** The reader's own reviews whose performance result has been released, newest first. Names and dates only: no rating,
 *  potential or talent standing is given to the list. The record page it links to applies its own release rules.
 *  Where Year-End holds the cycle its own release decides, by the same reader as the record; elsewhere the platform's stamp. */
export async function myPastReviews(ctx: SessionContext) {
  return withPerformanceTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: onehrReview.reviewId,
        cycle: reviewCycle.name,
        periodEnd: reviewCycle.periodEnd,
        policy: onehrCycle.policy,
        stamped: sql<boolean>`app.onehr_result_card(${onehrReview.reviewId})->>'performanceReleasedAt' is not null`,
      })
      .from(onehrReview)
      .innerJoin(reviewCycle, eq(reviewCycle.id, onehrReview.cycleId))
      .innerJoin(onehrCycle, eq(onehrCycle.cycleId, onehrReview.cycleId))
      .where(and(sql`exists(select 1 from employment e where e.id=${onehrReview.employmentId} and app.is_self_person(e.person_id))`))
      .orderBy(desc(reviewCycle.periodEnd), asc(onehrReview.reviewId));
    const yearEnd = await ownReleasedBands(tx, ctx, rows.map((r) => ({ key: r.id, periodEnd: r.periodEnd, kind: policySchema.parse(r.policy).kind })));
    return rows
      .filter((r) => { const held = yearEnd.get(r.id); return held ? held.performance !== null : r.stamped; })
      .map(({ id, cycle, periodEnd }) => ({ id, cycle, periodEnd }));
  });
}
