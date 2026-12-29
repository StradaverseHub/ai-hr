/**
 * 7ee0135e revision 3, stage 2 — THE MORNING A LEAVE BENEFIT DATE ARRIVES.
 *
 * HR may tick "Leave follows this benefit effective date" with a date still to come. Until that day the employee has the
 * entitlement table of the Job Grade they came from, and from it the table of today's Job Grade. Every reader and every
 * engine already answers by the day (`buildTemplateEntitlementResolver`, `splitEntitlement`). What has to HAPPEN on the day
 * is one correction: leave given in full, such as Medical Leave, steps from one table's days to the other's.
 *
 * Annual Leave needs nothing here, so it is left out: given up front, its split year was corrected when HR saved, and earned
 * through the year it is given by the accrual run. Recalculating it here would only post the accrual run's own days early,
 * under a reason that is not theirs.
 *
 * Runs inside scripts/review-sweep.ts, straight after the movements: a Job Grade that changes on the same morning has ended the
 * date by then (`setEmploymentGrade`), and an ended date never arrives.
 *
 * SAFE TO RUN TWICE, AND A MISSED NIGHT IS CAUGHT UP. The event log is the memory, as for movements: a live date that has come
 * and has no `employment.leave_benefit_date.reached` event is due, whatever night it is. The event is written in the
 * transaction that posts the correction, after the employee's leave lock and a second look, so two runs at once post it once.
 * A night missed across the turn of the year corrects the leave year of the night it runs; a year that has ended is never touched.
 *
 * ONE EMPLOYEE, ONE TRANSACTION, on the application's own connection like every other recalculation of the night, so row security
 * holds for all it reads. Only the list of who is due is read on the owner connection: one statement a page, and one statement
 * in all on a night when nothing is due. A failure is counted, logged without anybody's details, and due again the next night.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { leaveType } from '../db/schema';
import { todayInKualaLumpur } from '../lib/hr-date';
import { creditRunCovers } from '../lib/leave-earning';
import { leaveEarningColumns, reprojectEntitlementForEmployment } from '../packs/leave/service';
import { lockAccessConfigurationTx } from './access-configuration-lock';
import { LEAVE_BENEFIT_DATE_REACHED_EVENT, recordLeaveBenefitDateReachedTx } from './leave-benefit-date-row';
import { lockLeaveDependenciesWaitTx } from './leave-dependency-lock';
import { failureMessage } from './movement-apply';

/** The recalculation history's own reason (`people.detail.recalcReason`). */
const REACHED_TRIGGER = 'benefit_date_reached';
const PAGE_SIZE = 200;

export type ReachedLeaveBenefitDates = {
  /** Dates that arrived, and are now recorded as such. */
  reached: number;
  /** Of these, the employees whose balance changed. */
  corrected: number;
  /** Employees whose correction failed and was rolled back whole. */
  failed: number;
};

type Due = { id: string; employmentId: string; benefitOn: string };

/**
 * The dates that have come and are not recorded yet, one page by employment. A date counts only while its Job Grade is the
 * employee's own and an earlier grade's tables are kept for it (52307561), and only if the employee was still employed on the
 * day: a date after their last day never arrives.
 */
const dueTx = async (tx: Tx, tenantId: string, today: string, p: { employmentId?: string; after?: string; limit: number }): Promise<Due[]> => [
  ...(await tx.execute<Due>(sql`
    select d.id, d.employment_id as "employmentId", d.benefit_on::text as "benefitOn"
    from employment_leave_benefit_date d
    inner join employment e on e.id = d.employment_id and e.tenant_id = d.tenant_id and e.grade_id = d.grade_id
    where d.tenant_id = ${tenantId}::uuid and d.ended_at is null and d.kept_grade_id is not null and d.benefit_on <= ${today}::date
      and e.voided_at is null and (e.terminated_on is null or e.terminated_on >= d.benefit_on)
      ${p.employmentId ? sql`and d.employment_id = ${p.employmentId}::uuid` : sql``}
      ${p.after ? sql`and d.employment_id > ${p.after}::uuid` : sql``}
      and not exists (select 1 from domain_event r
        where r.tenant_id = d.tenant_id and r.aggregate_type = 'employment' and r.aggregate_id = d.employment_id
          and r.event_type = ${LEAVE_BENEFIT_DATE_REACHED_EVENT} and r.payload ->> 'leaveBenefitDateId' = d.id::text)
    order by d.employment_id
    limit ${p.limit}`)),
];

/** One nightly pass over a tenant. `today` is the HR date; `runTransaction` the owner connection's, for the list alone. */
export async function sweepReachedLeaveBenefitDates(
  ctx: SessionContext,
  opts: { today?: string; pageSize?: number } = {},
  runTransaction: typeof withTenant = withTenant,
): Promise<ReachedLeaveBenefitDates> {
  const today = opts.today ?? todayInKualaLumpur();
  const limit = opts.pageSize ?? PAGE_SIZE;
  const total: ReachedLeaveBenefitDates = { reached: 0, corrected: 0, failed: 0 };
  let steppingTypeIds: string[] | undefined;
  for (let after: string | undefined; ; ) {
    const page = await runTransaction(ctx, (tx) => dueTx(tx, ctx.tenantId, today, { after, limit }));
    if (!page.length) break;
    steppingTypeIds ??= await withTenant(ctx, (tx) => steppingLeaveTypeIdsTx(tx, ctx.tenantId));
    for (const { employmentId } of page) {
      try {
        const affected = await reachOne(ctx, employmentId, today, steppingTypeIds);
        if (affected === null) continue;
        total.reached += 1;
        if (affected > 0) total.corrected += 1;
      } catch (error) {
        total.failed += 1;
        console.warn(`leave-benefit-date: employment ${employmentId} — the date that arrived could not be applied: ${failureMessage(error)}`);
      }
    }
    if (page.length < limit) break;
    after = page[page.length - 1].employmentId;
  }
  return total;
}

/** The leave types whose figure steps on the date: every one but Annual Leave and the types that earn over the year
 *  (`splitEntitlement`). */
async function steppingLeaveTypeIdsTx(tx: Tx, tenantId: string): Promise<string[]> {
  const types = await tx
    .select({ id: leaveType.id, accrualMethod: leaveType.accrualMethod, ...leaveEarningColumns })
    .from(leaveType)
    .where(and(eq(leaveType.tenantId, tenantId), isNull(leaveType.archivedAt)));
  return types.filter((type) => !creditRunCovers(type)).map((type) => type.id);
}

/** How many balances changed; null = no longer due once the employee's leave was held still. */
function reachOne(ctx: SessionContext, employmentId: string, today: string, leaveTypeIds: readonly string[]): Promise<number | null> {
  return withTenant(ctx, async (tx) => {
    // The recalculation's own locks, in its order: the grade, the tables and the employee's leave hold still from here on.
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, []);
    await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, [employmentId]);
    const [due] = await dueTx(tx, ctx.tenantId, today, { employmentId, limit: 1 });
    if (!due) return null;
    const { affected, totalDelta } = await reprojectEntitlementForEmployment(
      ctx,
      { employmentId, asOf: today, trigger: REACHED_TRIGGER, changeEffectiveOn: due.benefitOn, leaveTypeIds },
      tx,
    );
    await recordLeaveBenefitDateReachedTx(tx, ctx, { ...due, today, corrected: affected, days: totalDelta });
    return affected;
  });
}
