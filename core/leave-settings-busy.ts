/**
 * 0daeb440 — what keeps the leave settings busy, read after a save waited its turn and did not get it
 * (`lockLeaveDependencyConfigurationWaitTx`, core/leave-dependency-lock.ts).
 *
 * Only what the administrator may know: their own background work (row security shows nobody else's). Work that has not started
 * holds nothing, so a queued job is not named. One statement, on the refusal path alone.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import type { LeaveSettingsBusy } from '../lib/leave-settings-busy';
import type { BulkJobRow } from './bulk-job';
import { LEAVE_A2C_JOB_KIND, LEAVE_ACCRUAL_JOB_KIND, LEAVE_GENERATION_JOB_KIND, LEAVE_RECALC_JOB_KIND, leaveCohortJobProgress } from './leave-cohort-job';

export async function readLeaveSettingsBusy(ctx: SessionContext): Promise<LeaveSettingsBusy> {
  if (!ctx.userId) return { work: 'other' };
  const [row] = await withTenant(ctx, (tx) =>
    tx.execute<BulkJobRow>(sql`select * from bulk_job
      where tenant_id = ${ctx.tenantId}::uuid and created_by = ${ctx.userId}::uuid
        and kind in (${LEAVE_RECALC_JOB_KIND}, ${LEAVE_A2C_JOB_KIND}, ${LEAVE_GENERATION_JOB_KIND}, ${LEAVE_ACCRUAL_JOB_KIND})
        and state in ('preparing', 'running', 'finalizing')
      order by updated_at desc, id limit 1`),
  );
  if (!row) return { work: 'other' };
  const { kind, done, total } = leaveCohortJobProgress(row);
  return { work: kind === LEAVE_RECALC_JOB_KIND || kind === LEAVE_A2C_JOB_KIND ? 'recalculating' : 'adding', done, total };
}
