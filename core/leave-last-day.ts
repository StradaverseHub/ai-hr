/**
 * 80f9d462 — LEAVE WHEN AN EMPLOYEE'S LAST DAY IS RECORDED, MOVED OR TAKEN BACK.
 *
 * The tick Resignees gives an employee who leaves the part of the year up to the last day (lib/leave-proration.ts), and leave
 * that is earned over the year stops on it. The days were mostly given before anybody knew the day, so they are corrected when it
 * is written, in the same transaction: the current leave year, and each later one that was already opened. Nothing here works out
 * a day. The writer is `reprojectEntitlementForEmployment`, as after any profile change, so a second run posts nothing.
 *
 * WHO CALLS IT. The three functions of core/org.ts through which every last day is written: `terminateEmploymentTx`,
 * `reverseTerminationTx` and `setEmploymentInfo`. A resignation, a termination now or with a date to come, its correction or
 * cancellation, a managed clearance and the movement import all end in them. They hold the employee's leave locks by then.
 *
 * WHAT IT LEAVES ALONE. A leave year that has ended, as every recalculation does. Leave that was taken or is waiting. Pay: a
 * balance below zero is shown, and a deduction for it stays a step HR takes by hand (owner decision D5).
 *
 * THE NIGHTLY PASS, `sweepLeaveForLastDays`, covers what the save cannot do itself: a movement the nightly job applies on the
 * owner's connection, where row security does not hold; a last day written by somebody who is not an HR administrator, who may
 * not write leave; and a leave year held for review after a corrected employment detail. It looks again at every last day of the
 * past weeks, so a missed night is caught up. It runs in scripts/review-sweep.ts, after the movements.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { leaveType } from '../db/schema';
import { todayInKualaLumpur } from '../lib/hr-date';
import { informationLeaveReviewEmploymentIdsTx, leaveYearsAheadTx, reprojectEntitlementForEmployment } from '../packs/leave/service';
import { lockAccessConfigurationTx } from './access-configuration-lock';
import { lockLeaveDependenciesWaitTx } from './leave-dependency-lock';
import { failureMessage } from './movement-apply';

/** The recalculation history's own reason (`people.detail.recalcReason`). */
const LAST_DAY_TRIGGER = 'last_day_changed';
/** How far back the nightly pass looks. */
const LOOK_BACK_DAYS = 35;
const PAGE_SIZE = 200;

/** What was corrected; null: not here, and the nightly pass will. */
type Correction = { affected: number };

/** The current leave year and each later one already opened. The caller holds the employee's leave locks. */
async function correctTx(tx: Tx, ctx: SessionContext, employmentId: string, lastDay: string | null, today: string): Promise<Correction | null> {
  const [may] = await tx.execute<{ ok: boolean }>(sql`select row_security_active('public.leave_type'::regclass) and app.is_admin() as ok`);
  if (may?.ok !== true) return null;
  if ((await informationLeaveReviewEmploymentIdsTx(tx, today, [employmentId])).length) return null;
  const types = await tx
    .select({ id: leaveType.id, accrualMethod: leaveType.accrualMethod })
    .from(leaveType)
    .where(and(eq(leaveType.tenantId, ctx.tenantId), isNull(leaveType.archivedAt)));
  const years: { asOf: string; leaveTypeIds?: string[] }[] = [{ asOf: today }, ...(await leaveYearsAheadTx(tx, employmentId, types, today))];
  let affected = 0;
  for (const year of years) {
    const done = await reprojectEntitlementForEmployment(ctx, {
      employmentId,
      asOf: year.asOf,
      trigger: LAST_DAY_TRIGGER,
      // The history names the day a change took effect. For a last day still to come, what is posted now takes effect now.
      changeEffectiveOn: lastDay !== null && lastDay <= today ? lastDay : null,
      leaveTypeIds: year.leaveTypeIds,
    }, tx);
    affected += done.affected;
  }
  return { affected };
}

/** After one of the three writers changed the last day, inside its transaction. The same day twice is no change. */
export async function correctLeaveForLastDayTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; before: string | null; after: string | null },
): Promise<void> {
  if (p.before === p.after) return;
  await correctTx(tx, ctx, p.employmentId, p.after, todayInKualaLumpur());
}

export type LastDaysLeave = {
  /** Employees whose last day was recorded, moved or taken back in the past weeks. */
  looked: number;
  /** Of these, the employees whose balance changed tonight. */
  corrected: number;
  /** Held for review, so looked at again the next night. */
  waiting: number;
  /** Employees whose correction failed and was rolled back whole. */
  failed: number;
};

/** One nightly pass over a tenant. `runTransaction`: the owner connection's, for the list alone. */
export async function sweepLeaveForLastDays(
  ctx: SessionContext,
  opts: { today?: string; pageSize?: number } = {},
  runTransaction: typeof withTenant = withTenant,
): Promise<LastDaysLeave> {
  const today = opts.today ?? todayInKualaLumpur();
  const limit = opts.pageSize ?? PAGE_SIZE;
  const total: LastDaysLeave = { looked: 0, corrected: 0, waiting: 0, failed: 0 };
  for (let after: string | null = null; ; ) {
    const page = [...(await runTransaction(ctx, (tx) => tx.execute<{ id: string; lastDay: string | null }>(sql`
      select e.id, coalesce(least(e.terminated_on, e.resignation_date), e.last_working_date)::text as "lastDay"
      from employment e
      where e.tenant_id = ${ctx.tenantId}::uuid and e.voided_at is null and e.end_recorded_at > now() - make_interval(days => ${LOOK_BACK_DAYS})
        and (${after}::uuid is null or e.id > ${after}::uuid)
      order by e.id
      limit ${limit}`)))];
    for (const { id, lastDay } of page) {
      total.looked += 1;
      try {
        const done = await withTenant(ctx, async (tx) => {
          // The recalculation's own locks, in its order.
          await lockAccessConfigurationTx(tx, ctx.tenantId);
          await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, []);
          await lockLeaveDependenciesWaitTx(tx, ctx.tenantId, [id]);
          return correctTx(tx, ctx, id, lastDay, today);
        });
        if (done === null) total.waiting += 1;
        else if (done.affected > 0) total.corrected += 1;
      } catch (error) {
        total.failed += 1;
        console.warn(`leave-last-day: employment ${id} — the leave could not be corrected: ${failureMessage(error)}`);
      }
    }
    if (page.length < limit) return total;
    after = page[page.length - 1].id;
  }
}
