/**
 * 0daeb440 — what keeps the leave settings busy, read after a save waited its turn and did not get it
 * (`lockLeaveDependencyConfigurationWaitTx`, core/leave-dependency-lock.ts).
 *
 * Only what the administrator may know: their own background work (row security shows nobody else's), and that an automatic
 * entitlement run is under way, which the leave type's own screen shows too. Work that has not started holds nothing, so a queued
 * job is not named; nor is a run a crash left. Two small statements at most, on the refusal path alone.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { CLAIM_STALE_MINUTES } from '../lib/leave-schedule';
import type { LeaveSettingsBusy } from '../lib/leave-settings-busy';
import type { BulkJobRow } from './bulk-job';
import { LEAVE_A2C_JOB_KIND, LEAVE_ACCRUAL_JOB_KIND, LEAVE_GENERATION_JOB_KIND, LEAVE_RECALC_JOB_KIND, leaveCohortJobProgress } from './leave-cohort-job';

export async function readLeaveSettingsBusy(ctx: SessionContext): Promise<LeaveSettingsBusy> {
  return withTenant(ctx, async (tx): Promise<LeaveSettingsBusy> => {
    const [own] = ctx.userId
      ? await tx.execute<BulkJobRow>(sql`select * from bulk_job
          where tenant_id = ${ctx.tenantId}::uuid and created_by = ${ctx.userId}::uuid
            and kind in (${LEAVE_RECALC_JOB_KIND}, ${LEAVE_A2C_JOB_KIND}, ${LEAVE_GENERATION_JOB_KIND}, ${LEAVE_ACCRUAL_JOB_KIND})
            and state in ('preparing', 'running', 'finalizing')
          order by updated_at desc, id limit 1`)
      : [];
    if (own) {
      const { kind, done, total } = leaveCohortJobProgress(own);
      return { work: kind === LEAVE_RECALC_JOB_KIND || kind === LEAVE_A2C_JOB_KIND ? 'recalculating' : 'adding', done, total };
    }
    const [{ automatic }] = await tx.execute<{ automatic: boolean }>(sql`select exists (select 1 from leave_generation_run
      where tenant_id = ${ctx.tenantId}::uuid and execution_type = 'scheduler' and status = 'running'
        and heartbeat_at > now() - make_interval(mins => ${CLAIM_STALE_MINUTES})) as automatic`);
    return { work: automatic ? 'automatic' : 'other' };
  });
}
