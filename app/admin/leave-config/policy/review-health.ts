/**
 * 4a310717 — THE WARNINGS REVIEW & ACTIVATE TAKES FROM THE LEAVE CONFIGURATION HEALTH DERIVATION
 * (`leaveTypeConfigHealth`, lib/leave-config-health.ts), which Leave Balance Health lists for every active leave type and
 * which Leave Policy drew as a strip before its tables moved to the Entitlement Table step. The one that matters most is
 * `rule_expired`: a selection ended, and a whole organisation read 0.00 for six days with nothing on any screen to say why.
 *
 * NOTHING IS JUDGED HERE. The derivation decides what is wrong and names it; this says which of its findings the page shows
 * and which it says already. The switch has no default, so a finding added to the derivation does not compile until somebody
 * decides about it. For display only: these are no `LeavePolicyFinding`, so `leavePolicyMayActivate` and the guard in
 * `archiveLeaveType` never see them.
 */
import type { LeaveConfigFinding, LeaveConfigHealth } from '@/lib/leave-config-health';

/** Said on the page already, by core/leave-policy-review.ts's own checks: no table in force, employees in two tables, an
 *  Earned Accrual method that is not the Annual Leave's, no earning method chosen. */
type SaidAlready = 'no_entitlement_table' | 'employees_in_several_tables' | 'earned_method_not_annual_leave' | 'no_earning_method';

export type ReviewHealthWarning = {
  /** The derivation's own code. The words are `review.healthTitle.<code>` and `review.healthText.<code>`. */
  code: Exclude<LeaveConfigFinding, SaidAlready>;
  /** What it is about, by name: tables, employee selections (with the day from which they cover nobody) or job grades. */
  about: { name: string; from?: string }[];
};

/**
 * @param p.tableMaximumsUsed false when the leave type has rules of its own: the engine then reads the leave type's maximum
 *   balance and never a table's (`applyLeaveTypeRules`; the Entitlement Table step says "Not used yet" beside it), so a 0
 *   stored in a table takes nothing away and is not reported as if it did.
 */
export function reviewHealthWarnings(health: LeaveConfigHealth, p: { tableMaximumsUsed: boolean }): ReviewHealthWarning[] {
  const named = (names: readonly string[]) => names.map((name) => ({ name }));
  return health.findings.flatMap((code): ReviewHealthWarning[] => {
    switch (code) {
      // "Nobody is selected for any table" and "nobody is selected for this one" name the same tables: said once.
      case 'no_rule_in_force':
        return [{ code, about: named(health.tablesWithoutRule) }];
      case 'table_without_rule':
        return health.findings.includes('no_rule_in_force') ? [] : [{ code, about: named(health.tablesWithoutRule) }];
      case 'rule_expired':
        return [{ code, about: health.expiredRules.map((r) => ({ name: r.name, from: r.endedOn })) }];
      case 'rule_expiring':
        return [{ code, about: health.expiringRules.map((r) => ({ name: r.name, from: r.endsOn })) }];
      case 'grades_without_table':
        return [{ code, about: named(health.gradesWithoutTable) }];
      case 'max_balance_zero':
        return p.tableMaximumsUsed ? [{ code, about: named(health.zeroMaxBalanceTables) }] : [];
      case 'replacement_leave_has_entitlement_table':
        return [{ code, about: named(health.leaveCreditTables) }];
      case 'no_company_uses_replacement_credit':
        return [{ code, about: [] }];
      // The page's own checks say these: noTableInForce, employeesInTwoTables, earnedMethodNotAnnual, earningNotChosen. The
      // derivation also reports a leave type with no method stored and no "not configured" mark; the engine gives that one
      // its year's days up front (`isAccrualUnconfigured`, core/leave.ts), and the Leave Policy summary says so.
      case 'no_entitlement_table':
      case 'employees_in_several_tables':
      case 'earned_method_not_annual_leave':
      case 'no_earning_method':
        return [];
    }
  });
}
