/**
 * 80f9d462 — what every engine reads to know whether an employee gets only a part of the year's leave (lib/leave-proration.ts
 * decides it, `leaveYearShare` in core/leave.ts asks it).
 *
 * Two pieces of a select, so the answer costs no statement of its own: the rules ride along with the leave type
 * (`leaveTypeRuleColumns`), and the last day of the employment with the employee. A select without them does not compile where
 * the question is asked. HR's own save is core/leave-type-proration.ts.
 */
import { sql } from 'drizzle-orm';
import { employment } from '../db/schema';
import { payrollEmploymentEnd } from '../packs/payroll/service';
import type { LeaveProrationRule } from '../lib/leave-proration';

/** Every rule of a leave type, for a statement over `leave_type` under its own name. */
export const leaveProrationRulesSql = sql<LeaveProrationRule[]>`coalesce((select jsonb_agg(jsonb_build_object('cycle', own.cycle, 'joiners', own.prorate_joiners, 'leavers', own.prorate_leavers, 'keepsFullDays', own.keeps_full_days, 'effectiveFrom', own.effective_from, 'savedAt', own.saved_at) order by own.saved_at)
  from leave_type_proration_rule own where own.leave_type_id = leave_type.id and own.tenant_id = leave_type.tenant_id), '[]'::jsonb)`;

/**
 * The last day of an employment and when it was recorded, for a statement over `employment` under its own name. The day is
 * payroll's (`payrollEmploymentEnd`, owner decision D3): the earlier of the termination date and the Resignation Date, and the
 * Last Working Day where both are empty. There is no second definition here.
 *
 * A function, not a constant: this file and the payroll pack load each other.
 */
export const leaveEmploymentEndColumns = () => ({
  employmentEnd: sql<string | null>`(${payrollEmploymentEnd})::text`,
  endRecordedAt: employment.endRecordedAt,
});
