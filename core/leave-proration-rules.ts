/**
 * 80f9d462 — the proration rules of a leave type, read with the leave type (lib/leave-proration.ts decides what they mean,
 * `leaveYearShare` in core/leave.ts asks). They ride in `leaveTypeRuleColumns`, so the answer costs no statement of its own and an
 * engine cannot forget them. HR's own save is core/leave-type-proration.ts.
 *
 * In a file without another import of the application: `leaveTypeRuleColumns` is built when core/leave.ts loads, and the modules
 * around it load each other.
 */
import { sql } from 'drizzle-orm';
import type { LeaveProrationRule } from '../lib/leave-proration';

/** Every rule of a leave type, for a statement over `leave_type` under its own name. */
export const leaveProrationRulesSql = sql<LeaveProrationRule[]>`coalesce((select jsonb_agg(jsonb_build_object('cycle', own.cycle, 'joiners', own.prorate_joiners, 'leavers', own.prorate_leavers, 'keepsFullDays', own.keeps_full_days, 'effectiveFrom', own.effective_from, 'savedAt', own.saved_at) order by own.saved_at)
  from leave_type_proration_rule own where own.leave_type_id = leave_type.id and own.tenant_id = leave_type.tenant_id), '[]'::jsonb)`;
