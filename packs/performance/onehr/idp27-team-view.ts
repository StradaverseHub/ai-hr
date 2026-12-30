// The line manager's list of people and where each one's 70-20-10 stands.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { onehrCycle, onehrIdp27Plan, onehrReview, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadAccess } from './access-store';
import { loadCycle } from './review-access';

export type PlanStanding = 'Not started' | 'Draft' | 'Final';

/** The latest running cycle with the development plan on; null when there is none. */
export async function idp27Cycle(session: SessionContext): Promise<string | null> {
  return withPerformanceTenant(session, async (tx) => {
    const rows = await tx.select({ id: reviewCycle.id }).from(reviewCycle)
      .innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
      .where(inArray(reviewCycle.status, ['open', 'calibration']))
      .orderBy(desc(reviewCycle.periodEnd));
    for (const row of rows) {
      const { policy } = await loadCycle(tx, row.id);
      if (policy.modules.pm && policy.modules.idp && policy.modules.review !== false) return row.id;
    }
    return null;
  });
}

/** Only the people whose line manager is the caller now. */
export async function listIdp27Team(session: SessionContext, cycleId: string) {
  return withPerformanceTenant(session, async (tx) => {
    const cycle = await loadCycle(tx, cycleId);
    const access = await loadAccess(tx, session);
    const leader = { name: cycle.native.name, unitOut: null };
    const reports = access.link.reports().filter((p) => access.relations(p.employmentId).has('lm')
      && access.leaderMay('lm.plan', p.employmentId, leader));
    if (!reports.length) return [];
    const ids = reports.map((p) => p.employmentId);
    const taking = new Set((await tx.select({ employmentId: onehrReview.employmentId }).from(onehrReview)
      .where(and(eq(onehrReview.cycleId, cycleId), inArray(onehrReview.employmentId, ids),
        sql`app.assessment_review_participates(${onehrReview.reviewId})`))).map((r) => r.employmentId));
    const plans = new Map((await tx.select({ employmentId: onehrIdp27Plan.employmentId, savedAt: onehrIdp27Plan.savedAt })
      .from(onehrIdp27Plan)
      .where(and(eq(onehrIdp27Plan.cycleId, cycleId), inArray(onehrIdp27Plan.employmentId, ids))))
      .map((r) => [r.employmentId, r.savedAt]));
    return reports.filter((p) => taking.has(p.employmentId)).map((p) => ({
      employmentId: p.employmentId, employeeNo: p.employeeNo, name: p.name, department: p.department,
      standing: (!plans.has(p.employmentId) ? 'Not started'
        : plans.get(p.employmentId) ? 'Final' : 'Draft') as PlanStanding,
    }));
  });
}
