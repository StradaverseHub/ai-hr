import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { onehrReview, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { SessionContext } from '../../../db/client';

/** The reader's own reviews whose performance result has been released, newest first. Names and dates only: no rating,
 *  potential or talent standing is read into the list. The record page it links to applies its own release rules. */
export async function myPastReviews(ctx: SessionContext) {
  return withPerformanceTenant(ctx, async (tx) =>
    tx
      .select({ id: onehrReview.reviewId, cycle: reviewCycle.name, periodEnd: reviewCycle.periodEnd })
      .from(onehrReview)
      .innerJoin(reviewCycle, eq(reviewCycle.id, onehrReview.cycleId))
      .where(
        and(
          sql`exists(select 1 from employment e where e.id=${onehrReview.employmentId} and app.is_self_person(e.person_id))`,
          sql`app.onehr_result_card(${onehrReview.reviewId})->>'performanceReleasedAt' is not null`,
        ),
      )
      .orderBy(desc(reviewCycle.periodEnd), asc(onehrReview.reviewId)),
  );
}
