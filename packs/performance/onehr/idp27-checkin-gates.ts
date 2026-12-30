/** The facts a check-in needs from records kept elsewhere: the quarters' days, and which plan counts for the year. */
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { onehrCycle, onehrIdp27Plan, onehrPlan, reviewCycle } from '../../../db/schema';
import type { QuarterDates } from './idp27-checkin-model';

/**
 * The four quarters' opening and closing days for this cycle's plan: the standard days in the plan year, as `windows` in
 * onehr_idp27_checkin.py gives them. Its moved dates (saved for one cycle) have no store here yet.
 */
export async function idp27QuarterDates(_tx: Tx, _cycleId: string, planYear: number): Promise<readonly QuarterDates[]> {
  return [
    { q: 1, opens: `${planYear}-03-16`, due: `${planYear}-04-15` },
    { q: 2, opens: `${planYear}-06-16`, due: `${planYear}-07-15` },
    { q: 3, opens: `${planYear}-09-16`, due: `${planYear}-10-15` },
    { q: 4, opens: `${planYear}-12-16`, due: `${planYear + 1}-01-15` },
  ];
}

/** Live OneHR takes a check-in or feedback only while the cycle now running has the career plan module on. */
export async function idp27PageOn(tx: Tx): Promise<boolean> {
  const [row] = [...await tx.execute<{ on: boolean }>(sql`select app.onehr_idp27_page_on() as on`)];
  return row?.on === true;
}

/** The plan year of a cycle, as SQL: a Year-End cycle's plan is for the year after. */
export const planYearSql = sql<number>`extract(year from ${reviewCycle.periodEnd})::int + case when ${onehrCycle.policy}->>'kind' = 'year_end' then 1 else 0 end`;

/**
 * Whether the person's own development plan for this year was approved after their 70-20-10 became final, so that one
 * counts instead (`own_plan_later`: the one approved last counts, a tie keeps the 70-20-10). Null when it can't be read,
 * and a write is then refused.
 */
export async function ownPlanCountsInstead(tx: Tx, employmentId: string, planYear: number): Promise<boolean | null> {
  const [own] = await tx.select({ id: onehrPlan.id, reviewId: onehrPlan.reviewId, status: onehrPlan.status }).from(onehrPlan)
    .where(and(eq(onehrPlan.employmentId, employmentId), eq(onehrPlan.planYear, planYear)));
  if (!own || own.status === 'draft') return false;
  const [seventy] = await tx.select({ savedAt: sql<string | null>`max(${onehrIdp27Plan.savedAt})` }).from(onehrIdp27Plan)
    .innerJoin(reviewCycle, eq(reviewCycle.id, onehrIdp27Plan.cycleId))
    .innerJoin(onehrCycle, eq(onehrCycle.cycleId, onehrIdp27Plan.cycleId))
    .where(and(eq(onehrIdp27Plan.employmentId, employmentId), isNotNull(onehrIdp27Plan.savedAt), sql`${planYearSql} = ${planYear}`));
  if (!seventy?.savedAt) return null;
  // The plan row keeps no time, so the time is the approving (or sharing) event's.
  const closed = own.status === 'closed';
  const [last] = await tx.execute<{ later: boolean | null }>(sql`
    select max(e.occurred_at) > ${seventy.savedAt}::timestamptz as later from domain_event e
    where e.tenant_id = app.current_tenant_id() and e.aggregate_type = 'onehr'
      and e.aggregate_id = ${closed ? own.id : own.reviewId}::uuid
      and e.event_type = ${closed ? 'onehr.plan-closed' : 'onehr.plan-shared'}`);
  if (last?.later == null) return null;
  // Shared alone counts only where nobody reviews the plan, which this area can't read yet.
  return closed || !last.later ? last.later : null;
}
